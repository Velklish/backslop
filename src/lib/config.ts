import { existsSync, lstatSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CliError, escapeRe, readJson, readJsonOrNull, statOrNull, toPosix } from './util.js';
import { TOOL_VERSION, normalizeVersion } from './version.js';
import { insideProject } from './mdwalk.js';
import { msg } from './i18n.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export type Gate = string | { command: string; when?: string[] };

export interface Config {
  prefix: string;
  docs: string;
  cli: string;
  lang: string;
  gates: Gate[];
  workflow?: string;
  completionRules?: string[];
  version?: string;
  source?: string;
  probe?: string;
  writer?: Record<string, string[]>;
  lint?: { maxDocBytes?: number; allowAssets?: string[] };
  agents?: { stepOverrides?: Record<string, string> };
  [key: string]: unknown;
}

export type Project = ReturnType<typeof loadProject>;
export type Layout = ReturnType<typeof layout>;
export type Pin = NonNullable<ReturnType<typeof parseCli>>;

export const CONFIG_FILE = 'backslop.json';

// Status directories inside docs/backlog: a task file lies in exactly one of them.
export const STATUSES = ['triage', 'queue', 'active', 'deferred', 'minor'] as const;

// Where releases come from: an npm spec for a git repository on GitHub.
export const SOURCE = 'github:Velklish/backslop';
export const LANGS = ['ru', 'en'];
export const DOCS_ONLY = 'docs-only';
export const WORKFLOWS = ['recommended', 'tracker', DOCS_ONLY];
export const COMPLETION_RULES = Object.freeze(['require-criterion-responses', 'require-supported-criteria']);

const LINE_BREAK_RE = /[\r\n\u2028\u2029]/;
// The marks of the managed block: one spelling per tool. Their wrappers differ (an html comment in
// markdown, `#` in .gitignore), so the ban catches the mark itself and is built from them.
export const BLOCK_MARKERS = ['backslop:start', 'backslop:end'];
export const [BLOCK_START, BLOCK_END] = BLOCK_MARKERS.map((marker) => `<!-- ${marker} -->`);
const BLOCK_MARKER_RE = new RegExp(BLOCK_MARKERS.join('|'));

// How to call backslop without an installation: npx pinned to the tag of the version that made the
// layout. Without a pin every run would pull the branch HEAD (ADR-048).
function defaultCli() {
  return `npx --yes ${SOURCE}#v${TOOL_VERSION}`;
}

export function defaults() {
  const cli = defaultCli();
  return { prefix: 'BS', docs: 'docs', cli, lang: 'en' };
}

// A prefix is capital Latin letters and digits, 2–6 characters: it goes into file names, headings
// and commits, and the gates' regex is built for exactly that form.
export const PREFIX_RE = /^[A-Z][A-Z0-9]{1,5}$/;

// `cli`: `npx [flags] github:owner/repo[#vX.Y.Z]` or `npx [flags] backslop[@X.Y.Z|@latest]`;
// Without an exact pin it has `pin: null`; `npx --no-install backslop` is not a release form.
const NPX_GITHUB = /^npx((?:\s+-{1,2}[\w-]+(?:=\S+)?)*)\s+(github:([\w.-]+)\/([\w.-]+?))(?:\.git)?(?:#v?(\d+\.\d+\.\d+))?\s*$/;
const NPX_NPM = /^npx((?:\s+-{1,2}[\w-]+(?:=\S+)?)*)\s+(backslop)(?:@(latest|\d+\.\d+\.\d+))?\s*$/;

export function parseCli(cli: string) {
  const value = String(cli ?? '');
  if (value.trim() === 'npx --no-install backslop') return null;
  const github = value.match(NPX_GITHUB);
  const npm = value.match(NPX_NPM);
  const match = github ?? npm;
  if (!match) return null;
  const flags = match[1].trim();
  const spec = match[2];
  const rawPin = github ? github[5] : match[3];
  const pin = rawPin && rawPin !== 'latest' ? normalizeVersion(rawPin) : null;
  return {
    spec,
    repoUrl: github ? `https://github.com/${github[3]}/${github[4]}.git` : null,
    pin,
    withPin: (version: string) => `npx ${flags ? `${flags} ` : ''}${spec}${github ? '#v' : '@'}${normalizeVersion(version)}`,
  };
}

// The separator between a spec and its pin: `#v` for a github spec, `@` for an npm one.
export function pinSep(form: Pin) {
  return form.repoUrl ? '#v' : '@';
}

// A pin with a tail (`#v0.1.0x`, `#v0.1.0-rc.1`, `#v0.1.0.1`) is another pin and does not match.
export function pinRe(form: Pin) {
  const spec = escapeRe(form.spec);
  const sep = form.repoUrl ? '(?:\\.git)?#v?' : '@';
  return new RegExp(`${spec}${sep}(\\d+\\.\\d+\\.\\d+)(?![\\w-]|\\.\\d)`, 'g');
}

// A pin with a tail, which `pinRe` leaves alone: `lint` reports it, `upgrade` does not move it.
export function pinTailRe(form: Pin) {
  const spec = escapeRe(form.spec);
  const sep = form.repoUrl ? '(?:\\.git)?#v?' : '@';
  return new RegExp(`${spec}${sep}(\\d+\\.\\d+\\.\\d+)(?!\\d)((?:[\\w-]|\\.\\d)(?:[\\w-]|\\.(?=[\\w-]))*)`, 'g');
}

// The project root is the nearest directory with backslop.json, going up from the start one.
export function findRoot(start: string) {
  let dir = path.resolve(start);
  for (;;) {
    if (existsSync(path.join(dir, CONFIG_FILE))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// Message language and cli without validating the config: a broken one gives `ru` and the default
// cli, no project gives `null`.
export function projectHintsOrNull(cwd: string) {
  const root = findRoot(cwd);
  if (!root) return null;
  const value = readJsonOrNull(path.join(root, CONFIG_FILE));
  const raw = isRecord(value) ? value : null;
  const cli = typeof raw?.cli === 'string' && raw.cli.trim() ? raw.cli : defaultCli();
  return { lang: raw?.lang === 'en' ? 'en' : 'ru', cli };
}

// The project name for templates: package.json `name` without its npm scope, else the directory.
export function projectName(root: string) {
  const pkg = readJsonOrNull(path.join(root, 'package.json'));
  const name = isRecord(pkg) ? pkg.name : undefined;
  if (typeof name === 'string' && name) return name.replace(/^@[^/]+\//, '');
  return path.basename(root);
}

function requireRoot(cwd: string) {
  const root = findRoot(cwd);
  if (!root) throw new CliError(msg(null, '{config} was not found in {cwd} or its parents — run backslop init first', { config: CONFIG_FILE, cwd }));
  return root;
}

export function loadConfig(root: string): Config {
  const raw = readJson(path.join(root, CONFIG_FILE));
  if (!isRecord(raw)) {
    throw new CliError(`${CONFIG_FILE}: ${msg(null, 'top level must be an object')}`);
  }
  const lang = raw.lang === 'en' ? 'en' : 'ru';
  const base = defaults();
  // The version stamp is not filled in: its absence is a signal for lint and upgrade. The default
  // gates come from the project's cli, not the default one: a foreign command in gates is a defect.
  const cfg: Record<string, unknown> = { prefix: base.prefix, docs: base.docs, cli: base.cli, ...raw };
  if (cfg.gates === undefined) cfg.gates = [`${cfg.cli} lint`];
  validateConfig(cfg, lang);
  return cfg;
}

// One rule set for a loaded config and for the one a first init is about to write.
export function validateConfig(cfg: Record<string, unknown>, lang: string | null): asserts cfg is Config {
  if (typeof cfg.prefix !== 'string' || !PREFIX_RE.test(cfg.prefix)) {
    const shown = typeof cfg.prefix === 'string' ? cfg.prefix : JSON.stringify(cfg.prefix);
    throw new CliError(msg(lang, '{config}: prefix “{shown}” — expected 2–6 uppercase Latin letters or digits, starting with a letter', { config: CONFIG_FILE, shown }));
  }
  if (!isProjectPath(cfg.docs)) {
    throw new CliError(msg(lang, '{config}: docs “{docs}” — expected a relative path inside the project', { config: CONFIG_FILE, docs: String(cfg.docs) }));
  }
  validateBlockValue(cfg.docs, `${CONFIG_FILE}: docs`, lang);
  if (typeof cfg.cli !== 'string' || !cfg.cli.trim()) throw new CliError(msg(lang, '{config}: cli must be a non-empty command string', { config: CONFIG_FILE }));
  validateBlockValue(cfg.cli, `${CONFIG_FILE}: cli`, lang);
  validateGates(cfg, lang);
  if (cfg.workflow !== undefined && (typeof cfg.workflow !== 'string' || !WORKFLOWS.includes(cfg.workflow))) {
    throw new CliError(msg(lang, '{config}: workflow must be recommended, tracker or docs-only', { config: CONFIG_FILE }));
  }
  if (cfg.completionRules !== undefined && (!Array.isArray(cfg.completionRules)
    || cfg.completionRules.some((rule) => !COMPLETION_RULES.includes(rule))
    || new Set(cfg.completionRules).size !== cfg.completionRules.length)) {
    throw new CliError(msg(lang,
      '{config}: completionRules must be an array of distinct rule names: {rules}; use [] for no rules', { config: CONFIG_FILE, rules: COMPLETION_RULES.join(', ') }));
  }
  if (cfg.workflow === DOCS_ONLY && cfg.completionRules?.length) {
    throw new CliError(msg(lang, '{config}: docs-only cannot enable completionRules; they apply only with task tracking', { config: CONFIG_FILE }));
  }
  if (cfg.lang === undefined) throw missingField('lang', (l) => msg(l, 'must be ru or en'), null);
  if (typeof cfg.lang !== 'string' || !LANGS.includes(cfg.lang)) {
    throw new CliError(`${CONFIG_FILE}: lang «${cfg.lang}» — ${msg(null, 'must be ru or en')}`);
  }
  if (cfg.lint !== undefined) validateLintConfig(cfg, lang);
  if (cfg.version !== undefined) {
    const v = normalizeVersion(cfg.version);
    if (v === null) throw new CliError(msg(lang, '{config}: version “{version}” — expected X.Y.Z', { config: CONFIG_FILE, version: String(cfg.version) }));
    cfg.version = v;
  }
  if (cfg.source !== undefined && (typeof cfg.source !== 'string' || !cfg.source.trim())) {
    throw new CliError(msg(lang, '{config}: source must be a git URL or repository path containing release tags', { config: CONFIG_FILE }));
  }
  validateProbe(cfg, lang);
  validateWriterConfig(cfg, lang);
  validateAgentsConfig(cfg, lang);
}

function validateLintConfig(cfg: Record<string, unknown>, lang: string | null) {
  if (!isRecord(cfg.lint)) {
    throw new CliError(msg(lang, '{config}: lint must be an object', { config: CONFIG_FILE }));
  }
  for (const key of Object.keys(cfg.lint)) {
    if (!['maxDocBytes', 'allowAssets'].includes(key)) throw new CliError(msg(lang, '{config}: lint.{field} is unknown', { config: CONFIG_FILE, field: key }));
  }
  if (cfg.lint.maxDocBytes !== undefined && (typeof cfg.lint.maxDocBytes !== 'number' || !Number.isSafeInteger(cfg.lint.maxDocBytes) || cfg.lint.maxDocBytes <= 0)) {
    throw new CliError(msg(lang, '{config}: lint.maxDocBytes must be a positive integer', { config: CONFIG_FILE }));
  }
  if (cfg.lint.allowAssets !== undefined && (!Array.isArray(cfg.lint.allowAssets) || cfg.lint.allowAssets.some((value) => typeof value !== 'string' || !value.trim()))) {
    throw new CliError(msg(lang, '{config}: lint.allowAssets must be an array of non-empty strings', { config: CONFIG_FILE }));
  }
}

// init reads the config before it writes one, so it cannot add a missing field.
function missingField(field: string, reason: (lang: string | null) => string, lang: string | null) {
  const text = (l: string | null) => msg(l, '{field} is missing — {reason}; add it to {config} by hand: init reads the config first and cannot add the field', { field, reason: reason(l), config: CONFIG_FILE });
  return new CliError(`${CONFIG_FILE}: ${text(lang)}`);
}

// Inside the project on every OS: `\` splits like `/`; drive and UNC forms are absolute.
export function isProjectPath(p: unknown): p is string {
  if (typeof p !== 'string' || /^[\\/]|^[A-Za-z]:/.test(p)) return false;
  const parts = p.split(/[\\/]/);
  return !parts.includes('..') && parts.some((part) => part && part !== '.');
}

// One shape check for every field that lands in the managed block; `prefix` is held by PREFIX_RE
// (docs/reference/01-layout.md § Values that land in the block).
export function validateBlockValue(value: string, label: string, lang: string | null) {
  assertSingleLine(value, label, lang);
  if (value.includes('`')) {
    throw new CliError(msg(lang, '{label} must not contain a backtick: the template puts it in a code span, and a backtick inside closes it', { label }));
  }
  if (BLOCK_MARKER_RE.test(value)) {
    throw new CliError(msg(lang, '{label} must not contain the backslop:start or backslop:end markers: it sits inside the block, and a marker there would copy a block boundary into the block text', { label }));
  }
}

// Every value that lands in the managed block: `label` names the field in the refusal.
function assertSingleLine(value: string, label: string, lang: string | null) {
  if (!LINE_BREAK_RE.test(value)) return;
  throw new CliError(msg(lang, '{label} must be a single-line value without line breaks: a second line becomes a separate paragraph inside the block', { label }));
}

// A `gates` entry is a string or `{ command, when }`; both forms read as one, so the runner and
// the brief do not parse the type themselves (ADR-045).
export function gateEntry(gate: Gate) {
  if (typeof gate === 'string') return { command: gate, when: null };
  return { command: gate.command, when: gate.when ?? null };
}

function validateGates(cfg: Record<string, unknown>, lang: string | null) {
  if (!Array.isArray(cfg.gates)) {
    throw new CliError(msg(lang, '{config}: gates must be an array of commands: a string or { command, when }', { config: CONFIG_FILE }));
  }
  cfg.gates.forEach((gate, i) => {
    const at = `${CONFIG_FILE}: gates[${i}]`;
    if (typeof gate === 'string') {
      if (!gate.trim()) throw new CliError(msg(lang, '{at} must be a non-empty command string', { at }));
      return;
    }
    if (!isRecord(gate)) {
      throw new CliError(msg(lang, '{at} — expected a command string or a { command, when } object', { at }));
    }
    if (typeof gate.command !== 'string' || !gate.command.trim()) {
      throw new CliError(msg(lang, '{at}.command must be a non-empty command string', { at }));
    }
    // An empty list is rejected: a scope without patterns matches no paths, so the command would
    // never run: a silent zero coverage instead of a declared check.
    if (gate.when !== undefined && (!Array.isArray(gate.when) || !gate.when.length || gate.when.some((g) => typeof g !== 'string' || !g.trim()))) {
      throw new CliError(msg(lang, '{at}.when must be a non-empty array of non-empty glob patterns; a scope with no patterns would never run the command', { at }));
    }
  });
}

function validateProbe(cfg: Record<string, unknown>, lang: string | null) {
  if (cfg.probe === undefined) return;
  if (typeof cfg.probe !== 'string' || !cfg.probe.trim()) {
    throw new CliError(msg(lang, '{config}: probe must be a command string that runs the project\'s mutation probe', { config: CONFIG_FILE }));
  }
  validateBlockValue(cfg.probe, `${CONFIG_FILE}: probe`, lang);
}

function validateWriterConfig(cfg: Record<string, unknown>, lang: string | null) {
  if (cfg.writer === undefined) return;
  if (!isRecord(cfg.writer)) {
    throw new CliError(msg(lang,
      '{config}: writer must be an object with optional style and currency arrays', { config: CONFIG_FILE }));
  }
  const allowed = new Set(['style', 'currency']);
  for (const key of Object.keys(cfg.writer)) {
    if (!allowed.has(key)) {
      throw new CliError(msg(lang,
        '{config}: writer.{field} is unknown; expected style or currency', { config: CONFIG_FILE, field: key }));
    }
  }
  for (const field of allowed) {
    const globs = cfg.writer[field];
    if (globs === undefined) continue;
    if (!Array.isArray(globs)) {
      throw new CliError(msg(lang,
        '{config}: writer.{field} must be an array of glob strings', { config: CONFIG_FILE, field }));
    }
    globs.forEach((glob, i) => {
      if (typeof glob !== 'string' || !glob.trim()) {
        throw new CliError(msg(lang,
          '{config}: writer.{field}[{i}] must be a non-empty glob string', { config: CONFIG_FILE, field, i }));
      }
    });
  }
}

function validateAgentsConfig(cfg: Record<string, unknown>, lang: string | null) {
  if (cfg.agents === undefined) return;
  if (!isRecord(cfg.agents)) {
    throw new CliError(msg(lang,
      '{config}: agents must be an AGENTS.md block configuration object', { config: CONFIG_FILE }));
  }
  const overrides = cfg.agents.stepOverrides;
  if (overrides === undefined) return;
  if (!isRecord(overrides)) {
    throw new CliError(msg(lang,
      '{config}: agents.stepOverrides must be an object keyed by step numbers', { config: CONFIG_FILE }));
  }
  for (const [step, text] of Object.entries(overrides)) {
    if (!/^[1-7]$/.test(step)) {
      throw new CliError(msg(lang,
        '{config}: agents.stepOverrides[{step}] — expected a step number from 1 to 7', { config: CONFIG_FILE, step: JSON.stringify(step) }));
    }
    if (typeof text !== 'string' || !text.trim()) {
      throw new CliError(msg(lang,
        '{config}: agents.stepOverrides[{step}] — expected non-empty text', { config: CONFIG_FILE, step: JSON.stringify(step) }));
    }
    assertSingleLine(text, `${CONFIG_FILE}: agents.stepOverrides[${JSON.stringify(step)}]`, lang);
    if (text.includes('<')) {
      throw new CliError(msg(lang,
        '{config}: agents.stepOverrides[{step}] — inline text without markup: the “<” character is not allowed', { config: CONFIG_FILE, step: JSON.stringify(step) }));
    }
  }
}

function refuseExternalLink(root: string, file: string, lang: string | null) {
  if (insideProject(root, file)) return;
  const rel = toPosix(path.relative(root, file));
  throw new CliError(msg(lang, '{rel}: symlink must resolve inside the project', { rel }));
}

export function expectProjectFile(root: string, file: string, lang: string | null) {
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) refuseExternalLink(root, file, lang);
}

// Writing the config: known keys in a fixed order, foreign ones follow as they were.
export function saveConfig(root: string, cfg: Config) {
  const file = path.join(root, CONFIG_FILE);
  expectProjectFile(root, file, cfg.lang);
  const order = ['prefix', 'docs', 'cli', 'gates', 'completionRules', 'probe', 'writer', 'lint', 'version', 'source', 'lang', 'workflow', 'agents'];
  const out: Record<string, unknown> = {};
  for (const key of order) if (cfg[key] !== undefined) out[key] = cfg[key];
  for (const key of Object.keys(cfg)) if (!(key in out) && key !== 'tools' && key !== 'hooks') out[key] = cfg[key];
  writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);
}

// Layout paths from the root: one source for all commands and gates.
export function layout(root: string, cfg: Config) {
  const docs = path.join(root, cfg.docs);
  const backlog = path.join(docs, 'backlog');
  return {
    docs,
    backlog,
    statusDir: Object.fromEntries(STATUSES.map((s) => [s, path.join(backlog, s)])),
    archive: path.join(docs, 'archive'),
    adr: path.join(docs, 'adr'),
    reference: path.join(docs, 'reference'),
    docsReadme: path.join(docs, 'README.md'),
  };
}

// Every existing component from the root down to `dir` is a directory; a missing tail is fine.
export function expectDirectory(root: string, dir: string, lang: string | null) {
  let at = root;
  for (const part of path.relative(root, dir).split(path.sep).filter(Boolean)) {
    at = path.join(at, part);
    let stat;
    try { stat = lstatSync(at); } catch { return; }
    if (stat.isDirectory()) continue;
    if (stat.isSymbolicLink() && statOrNull(at)?.isDirectory()) {
      refuseExternalLink(root, at, lang);
      continue;
    }
    const rel = toPosix(path.relative(root, at));
    throw new CliError(msg(lang, '{rel} is a file, expected a directory', { rel }));
  }
}

// Over the 255-byte file system limit the write fails after `new --queue` renumbered the queue.
export function expectNameFits(name: string, lang: string | null) {
  const bytes = Buffer.byteLength(name);
  if (bytes <= 255) return;
  throw new CliError(msg(lang, 'slug is too long: the file name is {bytes} bytes, the file system limit is 255', { bytes }));
}

export function loadProject(cwd: string) {
  const root = requireRoot(cwd);
  const cfg = loadConfig(root);
  return { root, cfg, dirs: layout(root, cfg) };
}

export function requireTracker({ cfg }: Project, command: string) {
  if (cfg.workflow !== DOCS_ONLY) return;
  throw new CliError(msg(cfg.lang, '{command} requires task tracking; this project uses docs-only. To opt in, run {cli} init --workflow tracker', { command, cli: cfg.cli }));
}

export function loadTrackerProject(cwd: string, command: string) {
  const project = loadProject(cwd);
  requireTracker(project, command);
  return project;
}

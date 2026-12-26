// Layout into a project: config, docs skeleton, the AGENTS.md block — idempotent; the
// re-run rules are in docs/reference/01-layout.md § Re-run init.
import type { CommandContext } from './util.js';
import type { Config } from './config.js';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  BLOCK_END, BLOCK_START, CONFIG_FILE, DOCS_ONLY, LANGS, PREFIX_RE, STATUSES, WORKFLOWS, defaults, expectDirectory, expectProjectFile, findRoot, isProjectPath, layout, loadConfig, parseCli, projectName, saveConfig, validateBlockValue, validateConfig,
} from './config.js';
import { readDirEntries, srcFiles, wordUnreadable } from './mdwalk.js';
import { DOCS_INDEX_FILES, checkDocsOnlyLayout, checkWorkflowPath, isTrackerTemplate, linksRoles, planLogRefresh, planWorkflowGuides } from './rules-docs.js';
import { TEMPLATES_DIR, isOwnRoles, isToolRepo, probeSlots, renderProjectTemplate, templateRel } from './templates.js';
import { formatAdrNumber, scanAdrs } from './adr-scan.js';
import { isDirectory } from './tasks.js';
import { CliError, info, ok, parseCommandArgs, readText, today, toPosix, warn, writeText } from './util.js';
import { TOOL_VERSION, compareVersions, stampNewerHead } from './version.js';
import { RU, msg } from './i18n.js';
import { eolOf } from './text.js';

const STEP_RE = /^([1-7])\. /;
// All ASCII punctuation of CommonMark: 32 characters, from `!` to `~`. Why the list is complete
// and why the caveats of the spec do not reach practice — ADR-052.
const MD_PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/g;
const WORKER_BOUNDARY_RE = new RegExp(`^(?:${RU.parserWords.workerBoundaries}|Worker boundaries):`);

export async function run(argv: string[], { cwd, lang }: CommandContext) {
  const { values } = parseCommandArgs(argv, {
    dir: { type: 'string' },
    prefix: { type: 'string' },
    cli: { type: 'string' },
    lang: { type: 'string' },
    workflow: { type: 'string', multiple: true },
  }, { positionals: 0, lang });
  const root = path.resolve(cwd);
  const existingRoot = findRoot(root);
  if (existingRoot && existingRoot !== root) {
    throw new CliError(msg(lang, 'project is already initialized above at {existingRoot}; run init there or create a separate {config}', { existingRoot, config: CONFIG_FILE }));
  }

  let cfg;
  let freshConfig = false;
  const created = [];
  const skipped = [];
  const notes = [];
  const requestedLang = values.lang;
  if (requestedLang !== undefined && !LANGS.includes(requestedLang)) {
    throw new CliError(`--lang «${requestedLang}»: ${msg(lang, 'must be ru or en')}`);
  }
  // The flag errors below speak --lang or the existing config's language; unknown means English.
  const knownLang = requestedLang ?? lang;
  const workflows = values.workflow ?? [];
  const workflow = workflows.at(-1);
  if (workflows.includes(DOCS_ONLY) && new Set(workflows).size > 1) {
    throw new CliError(msg(knownLang, '--workflow docs-only cannot be combined with another workflow'));
  }
  if (workflow !== undefined && !WORKFLOWS.includes(workflow)) {
    throw new CliError(msg(knownLang, '--workflow “{workflow}”: expected recommended, tracker or docs-only', { workflow }));
  }
  const normDir = (p: string) => toPosix(path.normalize(p)).replace(/\/+$/, '');
  if (values.dir !== undefined && !isProjectPath(values.dir)) {
    throw new CliError(msg(knownLang, '--dir “{dir}”: expected a relative path inside the project', { dir: values.dir }));
  }
  const dir = values.dir === undefined ? undefined : normDir(values.dir);
  const configFile = path.join(root, CONFIG_FILE);
  expectProjectFile(root, configFile, knownLang);
  let wasDocsOnly = false;
  if (existsSync(configFile)) {
    cfg = loadConfig(root);
    wasDocsOnly = cfg.workflow === DOCS_ONLY;
    // A layout made by an older version would overwrite the stamp of a newer one:
    // a downgrade is not init.
    if (cfg.version && compareVersions(cfg.version, TOOL_VERSION, cfg.lang) > 0) {
      throw new CliError(msg(cfg.lang, '{head}; an older tool cannot generate this layout', { head: stampNewerHead(cfg.version, cfg.lang) }));
    }
    const given = { ...values, dir };
    const stored = { ...cfg, docs: normDir(cfg.docs) };
    for (const [flag, key] of [['dir', 'docs'], ['prefix', 'prefix'], ['cli', 'cli']] as const) {
      if (given[flag] !== undefined && given[flag] !== stored[key]) {
        throw new CliError(msg(cfg.lang, '{config} already sets {key} = “{value}”; change it in the config, not with this flag', { config: CONFIG_FILE, key, value: cfg[key] }));
      }
    }
    if (requestedLang !== undefined) cfg.lang = requestedLang;
    if (workflow !== undefined) cfg.workflow = workflow;
    skipped.push(CONFIG_FILE);
  } else {
    const base = defaults();
    const prefix = values.prefix ?? base.prefix;
    if (!PREFIX_RE.test(prefix)) throw new CliError(msg(knownLang, '--prefix “{prefix}”: expected 2–6 uppercase Latin letters or digits, starting with a letter', { prefix }));
    const docs = dir ?? base.docs;
    const cli = values.cli ?? base.cli;
    if (values.cli !== undefined && !values.cli.trim()) throw new CliError(msg(knownLang, '--cli must be a non-empty command string'));
    if (values.cli !== undefined) validateBlockValue(values.cli, '--cli', knownLang);
    if (dir !== undefined) validateBlockValue(dir, '--dir', knownLang);
    cfg = {
      prefix, docs, cli, gates: [`${cli} lint`], version: TOOL_VERSION,
      lang: requestedLang ?? base.lang,
      ...(workflow !== undefined && { workflow }),
    };
    freshConfig = true;
  }

  const docsOnly = cfg.workflow === DOCS_ONLY;
  const tracker = cfg.workflow === 'tracker';
  const recommended = !tracker && !docsOnly;
  const dirs = layout(root, cfg);
  expectDirectory(root, dirs.docs, cfg.lang);
  if (docsOnly || wasDocsOnly) {
    checkDocsOnlyLayout({ root, cfg, dirs });
    if (docsOnly && !freshConfig && !wasDocsOnly) {
      throw new CliError(msg(cfg.lang, 'docs-only is a fresh setup option; init will not disable task tracking in an existing project'));
    }
    checkWorkflowPath(root, dirs.adr, cfg.lang);
    for (const rel of DOCS_INDEX_FILES) checkDocumentationFile(root, path.join(dirs.docs, rel), cfg.lang);
  }
  validateConfig(cfg, cfg.lang);

  const checkWorkflow = workflow !== undefined || !recommended;
  const trackerDirs = docsOnly ? [] : [dirs.backlog, dirs.archive, ...Object.values(dirs.statusDir)];
  for (const dir of [dirs.adr, dirs.reference, ...trackerDirs]) expectDirectory(root, dir, cfg.lang);
  const unreadable = msg(cfg.lang, 'init cannot lay out the skeleton in it');
  for (const dir of [dirs.docs, dirs.adr, dirs.reference, ...trackerDirs]) {
    wordUnreadable(root, cfg.lang, unreadable, () => isDirectory(root, dir) && readDirEntries(dir));
  }
  expectProjectFile(root, dirs.docsReadme, cfg.lang);
  if (existsSync(dirs.docsReadme) && !statSync(dirs.docsReadme).isFile()) {
    const rel = toPosix(path.relative(root, dirs.docsReadme));
    throw new CliError(msg(cfg.lang, '{rel} is not a file: init reads it as the documentation index', { rel }));
  }
  const agentsFile = path.join(root, 'AGENTS.md');
  expectProjectFile(root, agentsFile, cfg.lang);
  if (checkWorkflow) {
    for (const file of [CONFIG_FILE, 'AGENTS.md']) {
      checkWorkflowPath(root, path.join(root, file), cfg.lang);
    }
  }
  const agents = readManaged(agentsFile, [BLOCK_START, BLOCK_END], cfg.lang);

  // The process ADR is 001 or the next free number, or a second `adr-001-*` would hit the gate; a
  // process ADR already there (any number) is not touched by a repeated init.
  const existingAdrs = scanAdrs(dirs.adr);
  const processAdr = existingAdrs.find((a) => a.slug === 'process');
  const adrNumber = processAdr ? formatAdrNumber(processAdr.number) : formatAdrNumber((existingAdrs.at(-1)?.number ?? 0) + 1);
  const adrRel = `adr/adr-${adrNumber}-process.md`;
  if (docsOnly || wasDocsOnly) checkDocumentationFile(root, path.join(dirs.docs, adrRel), cfg.lang);
  const vars = {
    prefix: cfg.prefix,
    docs: cfg.docs,
    cli: cfg.cli,
    project: projectName(root),
    date: today(),
    adrNumber,
    ...probeSlots(cfg),
  };

  const docsTemplates = path.join(TEMPLATES_DIR, ...templateRel(cfg.lang, 'docs').split('/'));
  const targets = [];
  for (const [tplRel] of srcFiles(docsTemplates, '', ['.md'])) {
    if (docsOnly && isTrackerTemplate(tplRel)) continue;
    const rel = tplRel === 'adr/adr-001-process.md' ? adrRel : tplRel;
    const target = path.join(dirs.docs, ...rel.split('/'));
    expectProjectFile(root, target, cfg.lang);
    targets.push({ tplRel, target });
  }
  const keeps = docsOnly ? [] : STATUSES.map((status) => path.join(dirs.statusDir[status], '.gitkeep'));
  for (const file of keeps) expectProjectFile(root, file, cfg.lang);

  const guides = docsOnly ? [] : planWorkflowGuides({ root, cfg, dirs }, vars, { strict: checkWorkflow });
  if (wasDocsOnly && !docsOnly && existsSync(dirs.docsReadme)) {
    const file = dirs.docsReadme;
    const current = readText(file);
    const template = 'docs/README.md';
    const normalized = current.replaceAll('\r\n', '\n');
    if (LANGS.some((lang) => normalized === renderProjectTemplate({ ...cfg, workflow: DOCS_ONLY, lang }, template, vars))) {
      const text = renderProjectTemplate(cfg, template, vars).replaceAll('\n', eolOf(current));
      guides.push({ file, out: toPosix(path.relative(root, file)), text });
    } else if (!linksRoles({ root, cfg, dirs }, current)) {
      notes.push(msg(cfg.lang, 'link ROLES.md from {docs}/README.md so lint can reach it', { docs: toPosix(cfg.docs) }));
    }
  }
  const logPlan = planLogRefresh(root, cfg, dirs, vars, checkWorkflow);
  if (logPlan) guides.push(logPlan);
  const render = renderProjectTemplate(cfg, 'agents-section.md', vars).trimEnd();
  const block = recommended ? applyStepOverrides(render, cfg) : render;
  if (freshConfig) {
    saveConfig(root, cfg);
    created.push(CONFIG_FILE);
  }
  if (recommended && !cfg.probe) {
    notes.push(msg(cfg.lang,
      'probe is not declared in {config}: the managed block carries no mutation-probe command — declare the command in probe or describe the probe in a section of your own outside the block', { config: CONFIG_FILE }));
  }

  // The docs skeleton: each template file once; an existing one is not touched.
  let foreignRoles = null;
  for (const { tplRel, target } of targets) {
    if (existsSync(target)) {
      if (guides.some(({ file }) => file === target)) continue;
      skipped.push(toPosix(path.relative(root, target)));
      if (tplRel === 'ROLES.md' && statSync(target).isFile() && !isOwnRoles(readText(target), vars)) foreignRoles = skipped.at(-1);
      continue;
    }
    writeText(target, renderProjectTemplate(cfg, `docs/${tplRel}`, vars));
    created.push(toPosix(path.relative(root, target)));
  }
  for (const { file, text } of guides) writeText(file, text);
  // Status directories do not live empty in git: .gitkeep holds them in a clone.
  for (const keep of keeps) {
    if (existsSync(keep)) continue;
    writeText(keep, '');
    created.push(toPosix(path.relative(root, keep)));
  }

  // The block in AGENTS.md between the markers: replaced if present, appended at the end if not.
  const agentsState = upsertBlock(agentsFile, agents, block, cfg.lang);

  // The docs index was there already, and the first ADR was just created: a person adds the table
  // row, or lint turns red right after init without saying why.
  const adrCreated = created.includes(toPosix(path.relative(root, path.join(dirs.docs, ...adrRel.split('/')))));
  if (adrCreated && existsSync(dirs.docsReadme) && !readFileSync(dirs.docsReadme, 'utf8').includes(adrRel)) {
    notes.push(msg(cfg.lang,
      '{docs}/README.md already existed: link {adrRel} from it (a row in its table is the usual place), otherwise lint fails', { docs: cfg.docs, adrRel }));
  }

  // The version stamp: this version of the tool made the layout. The pin in cli is not touched:
  // upgrade moves it; a mismatch is named aloud.
  if (cfg.version !== TOOL_VERSION) {
    notes.push(cfg.version
      ? msg(cfg.lang, 'version stamp: v{from} → v{version}', { from: cfg.version, version: TOOL_VERSION })
      : msg(cfg.lang, 'version stamp: missing → v{version}', { version: TOOL_VERSION }));
    cfg.version = TOOL_VERSION;
  }
  // A repeated init saves the new stamp and the --lang value it was given.
  saveConfig(root, cfg);
  const form = parseCli(cfg.cli);
  const pin = form?.pin ?? null;
  const pinMismatch = pin !== null && pin !== TOOL_VERSION;
  const unpinned = form !== null && pin === null;

  ok(msg(cfg.lang,
    'init: {docs}/ (prefix {prefix}), files created {created}, left unchanged {skipped}', { docs: cfg.docs, prefix: cfg.prefix, created: created.length, skipped: skipped.length }));
  if (guides.length) info(msg(cfg.lang, 'workflow guides rewritten: {files}', { files: guides.map(({ out }) => out).join(', ') }));
  info(msg(cfg.lang, 'AGENTS.md: backslop block {agentsState}', { agentsState }));
  if (foreignRoles) warn(msg(cfg.lang, '{foreign}: a file of your own sits where backslop lays its roles document, and the block and the backlog README point to it — rename it, fix the links to it and run {cli} init', { foreign: foreignRoles, cli: cfg.cli }));
  for (const note of notes) info(note);
  if (pinMismatch) warn(msg(cfg.lang, 'cli is pinned to v{pin}, but layout was generated by v{version}: run {cli} upgrade or update cli in {config}', { pin, version: TOOL_VERSION, cli: cfg.cli, config: CONFIG_FILE }));
  if (unpinned) warn(msg(cfg.lang, 'an unpinned cli fetches a fresh version on every run: run {cli} upgrade to pin v{version}', { cli: cfg.cli, version: TOOL_VERSION }));
  info(isToolRepo(root)
    ? msg(cfg.lang, 'next: {cli} lint validates the layout; update with {cli} upgrade', { cli: cfg.cli })
    : msg(cfg.lang,
      'next: {cli} lint validates the layout; see INSTALL.md to seed docs, or install backslop-writer at project scope with npx skills add Velklish/backslop (without -g or --global); update with {cli} upgrade', { cli: cfg.cli }));
  return 0;
}

function checkDocumentationFile(root: string, file: string, lang: string) {
  checkWorkflowPath(root, file, lang);
  if (existsSync(file) && !statSync(file).isFile()) {
    const out = toPosix(path.relative(root, file));
    throw new CliError(`${out}: ${msg(lang, 'expected a documentation file')}`);
  }
}

// An override value stays inline text, not markup: it is escaped at assembly. What exactly is
// escaped, and why not a list of forbidden forms — ADR-052.
function escapeInline(text: string) {
  return text.replace(MD_PUNCT, '\\$&');
}

// A project can replace the text of one step without taking from init the ownership of the whole
// block. The number and neighbouring steps stay templated; the role boundary after step 7 holds.
function applyStepOverrides(block: string, cfg: Config) {
  const overrides = cfg.agents?.stepOverrides;
  if (!overrides || !Object.keys(overrides).length) return block;
  const lines = block.split('\n');
  const result = [];
  let i = 0;
  while (i < lines.length) {
    const match = lines[i].match(STEP_RE);
    if (!match) {
      result.push(lines[i]);
      i += 1;
      continue;
    }
    const step = match[1];
    let end = i + 1;
    while (end < lines.length && !STEP_RE.test(lines[end]) && !WORKER_BOUNDARY_RE.test(lines[end]) && lines[end].trim() !== BLOCK_END) end += 1;
    if (Object.hasOwn(overrides, step)) {
      result.push(`${step}. ${escapeInline(overrides[step].trim())}`);
      if (lines[end - 1] === '' && WORKER_BOUNDARY_RE.test(lines[end] ?? '')) result.push('');
    } else {
      result.push(...lines.slice(i, end));
    }
    i = end;
  }
  return result.join('\n');
}

// A file with a managed block, read before the first write: UTF-8 only, each marker once and alone
// on its line. `null` is no file; an undecodable file init will not rewrite passes as `text: null`.
type Managed = { text: string; span: { start: number; end: number } | null };
export function readManaged(file: string, markers: string[], lang?: string, rewritten?: true): Managed | null;
export function readManaged(file: string, markers: string[], lang: string, rewritten: boolean): Managed | { text: null; span: null } | null;
export function readManaged(file: string, [open, close]: string[], lang = 'ru', rewritten = true) {
  if (!existsSync(file)) return null;
  const name = path.basename(file);
  if (statSync(file).isDirectory()) throw new CliError(msg(lang, '{name} is a directory, expected a file', { name }));
  const bytes = readFileSync(file);
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    if (!rewritten && !bytes.includes(open)) return { text: null, span: null };
    throw new CliError(msg(lang, '{name}: not valid UTF-8 — convert it, then retry', { name }));
  }
  const starts = [];
  const ends = [];
  let at = 0;
  for (const line of text.split('\n')) {
    if (line.trim() === open) starts.push(at + line.length - line.trimStart().length);
    if (line.trim() === close) ends.push(at + line.trimEnd().length);
    at += line.length + 1;
  }
  if (!starts.length && !ends.length) return { text, span: null };
  if (starts.length > 1 || ends.length > 1) {
    throw new CliError(msg(lang, '{name}: a backslop block marker stands on its own line more than once — fix it manually', { name }));
  }
  if (starts.length !== ends.length || ends[0] < starts[0]) {
    throw new CliError(msg(lang, '{name}: unmatched backslop block marker — fix it manually', { name }));
  }
  return { text, span: { start: starts[0], end: ends[0] } };
}

function upsertBlock(file: string, current: Managed | null, block: string, lang: string) {
  if (current === null) {
    writeFileSync(file, `${block}\n`);
    return msg(lang, 'written to a new file');
  }
  const { text, span } = current;
  const eol = eolOf(text);
  const eolBlock = block.replace(/\r?\n/g, eol);
  if (span !== null) {
    const next = text.slice(0, span.start) + eolBlock + text.slice(span.end);
    if (next !== text) writeFileSync(file, next);
    return next === text ? msg(lang, 'unchanged') : msg(lang, 'updated');
  }
  const base = text.endsWith('\n') ? text : `${text}${eol}`;
  writeFileSync(file, `${base}${eol}${eolBlock}${eol}`);
  return msg(lang, 'appended');
}

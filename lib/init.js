// Layout into a project: config, docs skeleton, skills, the AGENTS.md block — idempotent; the
// re-run rules are in docs/reference/01-layout.md § Re-run init.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  BLOCK_END, BLOCK_MARKERS, BLOCK_START, CONFIG_FILE, DOCS_ONLY, LANGS, PREFIX_RE, STATUSES, WORKFLOWS, defaults, expectDirectory, findRoot, isProjectPath, layout, loadConfig, parseCli, projectName, saveConfig, validateBlockValue, validateConfig,
} from './config.js';
import { checkAdapterOutputs, checkAdapterRoots, cleanupAdapters, ensureClaudeStub, renderAdapters } from './adapters.js';
import { TOOLS, adapterRootRel, validTools } from './adapters-registry.js';
import { readDirEntries, srcFiles, wordUnreadable } from './mdwalk.js';
import { DOCS_INDEX_FILES, checkDocsOnlyLayout, checkWorkflowPath, isTrackerTemplate, planWorkflowGuides } from './rules-docs.js';
import { TEMPLATES_DIR, isOwnRoles, isToolRepo, probeSlots, renderProjectTemplate, templateRel } from './templates.js';
import { formatAdrNumber, scanAdrs } from './adr-scan.js';
import { isDirectory } from './tasks.js';
import { LOCAL_HOOK_CLI, applyHooks, hasLocalBackslop, hasProjectBackslop, installedBackslopVersion, isLocalCli, planHooks } from './hooks-install.js';
import { CliError, info, ok, parseCommandArgs, readJsonOrNull, readText, today, toPosix, warn, writeText } from './util.js';
import { TOOL_VERSION, compareVersions, normalizeVersion, stampNewerHead } from './version.js';
import { workflowCliProblem } from './workflow-compat.js';
import { RU, msg } from './i18n.js';
import { eolOf } from './text.js';

// In .gitignore an html comment would not be a comment but a file-name pattern with spaces.
const IGNORE_MARKERS = BLOCK_MARKERS.map((marker) => `# ${marker}`);
const STEP_RE = /^([1-7])\. /;
// All ASCII punctuation of CommonMark: 32 characters, from `!` to `~`. Why the list is complete
// and why the caveats of the spec do not reach practice — ADR-052.
const MD_PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/g;
const WORKER_BOUNDARY_RE = new RegExp(`^(?:${RU.parserWords.workerBoundaries}|Worker boundaries):`);

export async function run(argv, { cwd, lang }) {
  const { values } = parseCommandArgs(argv, {
    dir: { type: 'string' },
    prefix: { type: 'string' },
    cli: { type: 'string' },
    lang: { type: 'string' },
    tools: { type: 'string' },
    hooks: { type: 'string' },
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
  const requestedTools = values.tools === undefined ? undefined : parseTools(values.tools, knownLang);
  const requestedHooks = values.hooks === undefined ? undefined : parseHooks(values.hooks, knownLang);
  const workflows = values.workflow ?? [];
  const workflow = workflows.at(-1);
  if (workflows.includes(DOCS_ONLY) && new Set(workflows).size > 1) {
    throw new CliError(msg(knownLang, '--workflow docs-only cannot be combined with another workflow'));
  }
  if (workflow !== undefined && !WORKFLOWS.includes(workflow)) {
    throw new CliError(msg(knownLang, '--workflow “{workflow}”: expected recommended, tracker or docs-only', { workflow }));
  }
  const normDir = (p) => toPosix(path.normalize(p)).replace(/\/+$/, '');
  if (values.dir !== undefined && !isProjectPath(values.dir)) {
    throw new CliError(msg(knownLang, '--dir “{dir}”: expected a relative path inside the project', { dir: values.dir }));
  }
  const dir = values.dir === undefined ? undefined : normDir(values.dir);
  const configFile = path.join(root, CONFIG_FILE);
  let wasDocsOnly = false;
  if (existsSync(configFile)) {
    cfg = loadConfig(root);
    wasDocsOnly = cfg.workflow === DOCS_ONLY;
    // A layout made by an older version would overwrite the skills and the stamp of a newer one:
    // a downgrade is not init.
    if (cfg.version && compareVersions(cfg.version, TOOL_VERSION, cfg.lang) > 0) {
      throw new CliError(msg(cfg.lang, '{head}; an older tool cannot generate this layout', { head: stampNewerHead(cfg.version, cfg.lang) }));
    }
    const given = { ...values, dir };
    const stored = { ...cfg, docs: normDir(cfg.docs) };
    for (const [flag, key] of [['dir', 'docs'], ['prefix', 'prefix'], ['cli', 'cli']]) {
      if (given[flag] !== undefined && given[flag] !== stored[key]) {
        throw new CliError(msg(cfg.lang, '{config} already sets {key} = “{value}”; change it in the config, not with this flag', { config: CONFIG_FILE, key, value: cfg[key] }));
      }
    }
    if (requestedLang !== undefined) cfg.lang = requestedLang;
    if (requestedTools !== undefined) cfg.tools = requestedTools;
    if (requestedHooks !== undefined) cfg.hooks = requestedHooks;
    if (workflow !== undefined) cfg.workflow = workflow;
    skipped.push(CONFIG_FILE);
  } else {
    const base = defaults();
    const prefix = values.prefix ?? base.prefix;
    if (!PREFIX_RE.test(prefix)) throw new CliError(msg(knownLang, '--prefix “{prefix}”: expected 2–6 uppercase Latin letters or digits, starting with a letter', { prefix }));
    const docs = dir ?? base.docs;
    const cli = values.cli ?? ((!workflow || workflow === 'recommended') && requestedHooks?.length && hasProjectBackslop(root)
      ? LOCAL_HOOK_CLI : base.cli);
    if (values.cli !== undefined && !values.cli.trim()) throw new CliError(msg(knownLang, '--cli must be a non-empty command string'));
    if (values.cli !== undefined) validateBlockValue(values.cli, '--cli', knownLang);
    if (dir !== undefined) validateBlockValue(dir, '--dir', knownLang);
    cfg = {
      prefix, docs, cli, gates: [`${cli} lint`], version: TOOL_VERSION,
      lang: requestedLang ?? base.lang,
      ...(workflow !== undefined && { workflow }),
      tools: requestedTools ?? base.tools,
      ...(requestedHooks !== undefined && { hooks: requestedHooks }),
    };
    freshConfig = true;
  }

  const docsOnly = cfg.workflow === DOCS_ONLY;
  const tracker = cfg.workflow === 'tracker';
  const recommended = !tracker && !docsOnly;
  const dirs = layout(root, cfg);
  if (docsOnly || wasDocsOnly) {
    checkDocsOnlyLayout({ root, cfg, dirs });
    if (docsOnly && !freshConfig && !wasDocsOnly) {
      throw new CliError(msg(cfg.lang, 'docs-only is a fresh setup option; init will not disable task tracking in an existing project'));
    }
    checkWorkflowPath(root, dirs.adr, cfg.lang);
    for (const rel of DOCS_INDEX_FILES) checkDocumentationFile(root, path.join(dirs.docs, rel), cfg.lang);
  }
  validateConfig(cfg, cfg.lang);
  const workflowProblem = workflowCliProblem(root, cfg, { generating: true });
  if (workflowProblem) throw new CliError(workflowProblem);

  if (cfg.hooks?.length && isLocalCli(cfg.cli) && !hasProjectBackslop(root)) {
    throw new CliError(freshConfig
      ? msg(cfg.lang, 'backslop is not in package.json devDependencies: add it or choose another --cli before init --hooks')
      : msg(cfg.lang, 'backslop is no longer in package.json devDependencies: restore it or change cli in {config} before rerunning init', { config: CONFIG_FILE }));
  }

  // Self-host keeps tools: [] (AGENTS.md): a stand with an adapter, raised from the tool's root,
  // would rewrite the repository itself.
  if (requestedTools?.length && isToolRepo(root)) {
    throw new CliError(msg(cfg.lang,
      '--tools {tools}: {root} is the backslop repository itself (templates/ is the running tool\'s directory), adapter outputs are not laid out here; set up a stand in a directory of its own and run init --tools {tools} there', { tools: values.tools, root }));
  }

  // Pre-write phase: the checks of adapter roots and outputs, hooks, docs paths and managed files
  // run before saveConfig.
  checkAdapterRoots(root, cfg.tools, cfg.lang);
  const checkWorkflow = workflow !== undefined || !recommended;
  checkAdapterOutputs(root, cfg, checkWorkflow);
  const hookPlan = planHooks(root, cfg);
  const trackerDirs = docsOnly ? [] : [dirs.backlog, dirs.archive, ...Object.values(dirs.statusDir)];
  for (const dir of [dirs.adr, dirs.reference, ...trackerDirs]) expectDirectory(root, dir, cfg.lang);
  const unreadable = msg(cfg.lang, 'init cannot lay out the skeleton in it');
  for (const dir of [dirs.docs, dirs.adr, dirs.reference, ...trackerDirs]) {
    wordUnreadable(root, cfg.lang, unreadable, () => isDirectory(root, dir) && readDirEntries(dir));
  }
  if (existsSync(dirs.docsReadme) && !statSync(dirs.docsReadme).isFile()) {
    const rel = toPosix(path.relative(root, dirs.docsReadme));
    throw new CliError(msg(cfg.lang, '{rel} is not a file: init reads it as the documentation index', { rel }));
  }
  const agentsFile = path.join(root, 'AGENTS.md');
  if (checkWorkflow) {
    for (const file of [CONFIG_FILE, 'AGENTS.md', '.gitignore']) {
      checkWorkflowPath(root, path.join(root, file), cfg.lang);
    }
  }
  const agents = readManaged(agentsFile, [BLOCK_START, BLOCK_END], cfg.lang);
  const ignore = readManaged(path.join(root, '.gitignore'), IGNORE_MARKERS, cfg.lang, cfg.tools.length > 0);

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
    hooksRule: cfg.hooks?.length ? `\n\n${renderProjectTemplate(cfg, 'agents-hooks.md', {}).trim()}` : '',
  };

  const guides = checkWorkflow && !docsOnly ? planWorkflowGuides({ root, cfg, dirs }, vars, workflow !== undefined) : [];
  const render = renderProjectTemplate(cfg, 'agents-section.md', vars).trimEnd();
  const block = recommended ? applyStepOverrides(render, cfg) : render;
  if (freshConfig) {
    saveConfig(root, cfg);
    created.push(CONFIG_FILE);
  }
  if (recommended && !cfg.probe) {
    notes.push(msg(cfg.lang,
      'probe is not declared in {config}: the block carries no mutation-probe requirement and the skill asks for a hand-made check without a command — declare the command in probe or describe the probe in a section of your own outside the block', { config: CONFIG_FILE }));
  }

  // The docs skeleton: each template file once; an existing one is not touched.
  let foreignRoles = null;
  const docsTemplates = path.join(TEMPLATES_DIR, ...templateRel(cfg.lang, 'docs').split('/'));
  for (const [tplRel] of srcFiles(docsTemplates, '', ['.md'])) {
    if (docsOnly && isTrackerTemplate(tplRel)) continue;
    const rel = tplRel === 'adr/adr-001-process.md' ? adrRel : tplRel;
    const target = path.join(dirs.docs, ...rel.split('/'));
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
  for (const status of docsOnly ? [] : STATUSES) {
    const keep = path.join(dirs.statusDir[status], '.gitkeep');
    if (existsSync(keep)) continue;
    writeText(keep, '');
    created.push(toPosix(path.relative(root, keep)));
  }

  // Selected adapter outputs are rewritten, deselected ones cleaned: by the ownership predicate;
  // a foreign file on an owned path stays and is named by a warning (ADR-040).
  const adapterWarning = cleanupAdapters(root, cfg);
  const rendered = renderAdapters(root, cfg, vars);

  // The block in AGENTS.md between the markers: replaced if present, appended at the end if not.
  const agentsState = upsertBlock(agentsFile, agents, block, cfg.lang);
  const claude = ensureClaudeStub(root, cfg.tools, cfg.lang);
  const ignoreState = upsertIgnore(root, cfg, ignore);
  const hookStates = applyHooks(hookPlan, cfg.lang);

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
  // A repeated init saves the new stamp and the --lang and --tools values it was given.
  saveConfig(root, cfg);
  const form = parseCli(cfg.cli);
  const pin = form?.pin ?? null;
  const pinMismatch = pin !== null && pin !== TOOL_VERSION;
  const unpinned = form !== null && pin === null;

  ok(msg(cfg.lang,
    'init: {docs}/ (prefix {prefix}), files created {created}, left unchanged {skipped}', { docs: cfg.docs, prefix: cfg.prefix, created: created.length, skipped: skipped.length }));
  if (guides.length) info(msg(cfg.lang, 'workflow guides rewritten: {files}', { files: guides.map(({ out }) => out).join(', ') }));
  const outputs = cfg.tools.map((tool) => `${tool} ${rendered.counts[tool]}`).join(', ');
  info(outputs ? msg(cfg.lang, 'adapter outputs: {outputs}', { outputs }) : msg(cfg.lang, 'adapter outputs: none'));
  info(msg(cfg.lang, 'AGENTS.md: backslop block {agentsState}; CLAUDE.md: {state}; .gitignore: {ignoreState}', { agentsState, state: claude.state, ignoreState }));
  if (hookStates.length) info(msg(cfg.lang, 'agent hooks: {states}', { states: hookStates.join(', ') }));
  if (cfg.hooks?.length && isLocalCli(cfg.cli) && hasProjectBackslop(root)) {
    if (!hasLocalBackslop(root)) warn(msg(cfg.lang, 'backslop is declared in package.json but is not installed: run npm install before using the agent hooks'));
    const installed = installedBackslopVersion(root);
    if (installed && installed !== TOOL_VERSION) {
      const order = normalizeVersion(installed) === null ? null : compareVersions(installed, TOOL_VERSION, cfg.lang);
      if (order > 0) {
        warn(msg(cfg.lang, 'installed backslop v{installed} is newer than tool v{version}; run init with the installed version or update cli to select it', { installed, version: TOOL_VERSION }));
      } else if (order < 0) {
        const spec = readJsonOrNull(path.join(root, 'package.json'))?.devDependencies?.backslop;
        warn(msg(cfg.lang, 'installed backslop v{installed} is older than tool v{version}; update the declared backslop dependency ({spec}) to v{version} and run npm install', { installed, version: TOOL_VERSION, spec: String(spec) }));
      } else if (order === null) {
        warn(msg(cfg.lang, 'installed backslop version {installed} cannot be compared with tool v{version}; inspect the local package', { installed, version: TOOL_VERSION }));
      }
    }
  }
  if (claude.warning) warn(claude.warning);
  if (adapterWarning) warn(adapterWarning);
  if (rendered.warning) warn(rendered.warning);
  if (foreignRoles) warn(msg(cfg.lang, '{foreign}: a file of your own sits where backslop lays its roles document, and the block and the backlog README point to it — rename it, fix the links to it and run {cli} init', { foreign: foreignRoles, cli: cfg.cli }));
  for (const note of notes) info(note);
  if (pinMismatch) warn(msg(cfg.lang, 'cli is pinned to v{pin}, but layout was generated by v{version}: run {cli} upgrade or update cli in {config}', { pin, version: TOOL_VERSION, cli: cfg.cli, config: CONFIG_FILE }));
  if (unpinned) warn(msg(cfg.lang, 'an unpinned cli fetches a fresh version on every run: run {cli} upgrade to pin v{version}', { cli: cfg.cli, version: TOOL_VERSION }));
  info(cfg.tools.length
    ? msg(cfg.lang,
      'next: {cli} lint validates the layout; use the backslop-seed skill to populate docs; update with {cli} upgrade', { cli: cfg.cli })
    : isToolRepo(root) ? msg(cfg.lang,
      'next: {cli} lint validates the layout; update with {cli} upgrade', { cli: cfg.cli })
    : msg(cfg.lang,
      'next: {cli} lint validates the layout; an adapter installs the skills, including the one that populates docs: {cli} init --tools claude|cursor|codex; update with {cli} upgrade', { cli: cfg.cli }));
  return 0;
}

function checkDocumentationFile(root, file, lang) {
  checkWorkflowPath(root, file, lang);
  if (existsSync(file) && !statSync(file).isFile()) {
    const out = toPosix(path.relative(root, file));
    throw new CliError(`${out}: ${msg(lang, 'expected a documentation file')}`);
  }
}

function parseTools(raw, lang) {
  if (raw === 'none') return [];
  const tools = raw.split(',').map((tool) => tool.trim()).filter(Boolean);
  if (!tools.length || !validTools(tools)) {
    throw new CliError(msg(lang, '--tools “{raw}”: a comma-separated list of claude, cursor, codex, or none', { raw }));
  }
  return TOOLS.filter((tool) => tools.includes(tool));
}

function parseHooks(raw, lang) {
  if (raw === 'none') return [];
  const hooks = raw.split(',').map((id) => id.trim()).filter(Boolean);
  if (!hooks.length || !validTools(hooks)) {
    throw new CliError(msg(lang, '--hooks “{raw}”: a comma-separated list of claude, cursor, codex, or none', { raw }));
  }
  return TOOLS.filter((id) => hooks.includes(id));
}

// An override value stays inline text, not markup: it is escaped at assembly. What exactly is
// escaped, and why not a list of forbidden forms — ADR-052.
function escapeInline(text) {
  return text.replace(MD_PUNCT, '\\$&');
}

// A project can replace the text of one step without taking from init the ownership of the whole
// block. The number and neighbouring steps stay templated; the role boundary after step 7 holds.
function applyStepOverrides(block, cfg) {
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
    while (end < lines.length && !STEP_RE.test(lines[end]) && !WORKER_BOUNDARY_RE.test(lines[end])) end += 1;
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

// Skills stay generated and ignored; the Claude import stays versioned for startup (ADR-040).
function ignoreLines(cfg) {
  return cfg.tools.map((tool) => `${adapterRootRel(tool)}/backslop-*`);
}

// The block is created only when there is something to ignore or the block already existed:
// self-host with `tools: []` must not get a `.gitignore` it lacked and dirty the tracked tree.
function upsertIgnore(root, cfg, current) {
  const file = path.join(root, '.gitignore');
  const lines = ignoreLines(cfg);
  if (!lines.length && !current?.span) return msg(cfg.lang, 'not needed');
  const body = lines.length
    ? lines.join('\n')
    : msg(cfg.lang, '# no adapters selected — nothing is generated');
  const block = `${IGNORE_MARKERS[0]}\n${body}\n${IGNORE_MARKERS[1]}`;
  return upsertBlock(file, current, block, cfg.lang);
}

// A file with a managed block, read before the first write: UTF-8 only, each marker once and alone
// on its line. `null` is no file; an undecodable file init will not rewrite passes as `text: null`.
export function readManaged(file, [open, close], lang = 'ru', rewritten = true) {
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

function upsertBlock(file, current, block, lang) {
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

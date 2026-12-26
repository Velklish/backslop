// The worker's brief: data from disk and fixed text, the orchestrator's decisions as text
// arguments. The command prints to stdout; where it goes is the orchestrator's call (ADR-042).
import type { Task } from './tasks.js';
import type { CommandContext } from './util.js';
import type { Config } from './config.js';
import { CONFIG_FILE, gateEntry, loadTrackerProject, parseCli } from './config.js';
import { formatId } from './ids.js';
import { probeSlots, renderProjectTemplate } from './templates.js';
import {
  SECTION_OUT, SECTION_WORK, findTask, parseId, readTitle, scanTasks, sectionBody, sectionName, warnLinkedOut,
} from './tasks.js';
import { CliError, currentCliContext, parseCommandArgs, readText, warn } from './util.js';
import { compareVersions } from './version.js';
import { msg } from './i18n.js';

// Version floor for runnable brief instructions.
const BRIEF_COMMANDS_SINCE = '0.10.0';

export async function run(argv: string[], { cwd, lang }: CommandContext) {
  const { values, positionals } = parseCommandArgs(argv, {
    track: { type: 'string' },
    neighbour: { type: 'string', multiple: true },
    entry: { type: 'string' },
    autonomy: { type: 'string' },
    handover: { type: 'string' },
    measurements: { type: 'boolean' },
    'require-complete': { type: 'boolean' },
  }, { positionals: Infinity, lang });
  const project = loadTrackerProject(cwd, 'brief');
  const { cfg } = project;
  if (!positionals.length) {
    throw new CliError(msg(cfg.lang,
      'task numbers are required: {cli} brief <N…> [--track "…"] [--neighbour "path=track"] [--entry "…"] [--autonomy "…"] [--handover "…"] [--measurements] [--require-complete]', { cli: cfg.cli }));
  }
  const all = scanTasks(project);
  warnLinkedOut(project);
  // A number that does not exist is a refusal naming it: an empty render would read as "no tasks".
  const chosen = positionals.map((raw) => {
    const id = parseId(raw, cfg.prefix, cfg.lang);
    const task = findTask(all, id, cfg.lang);
    if (!task) {
      throw new CliError(msg(cfg.lang,
        'task {id} was not found in any status directory or the archive', { id: formatId(cfg.prefix, id.num, id.sub) }));
    }
    // An archive entry without `task.md` carries no definition: nothing to read, and ENOENT with a
    // stack is a code error, not a refusal for a person (lint gate 5 looks at the same).
    if (task.status === 'archive' && !task.hasTask) {
      throw new CliError(msg(cfg.lang,
        '{id} is archived without task.md — there is no definition for the brief to take', { id: task.id }));
    }
    return task;
  });

  const rendered = renderProjectTemplate(cfg, 'brief.md', {
    track: values.track ?? msg(cfg.lang, '[TODO: track title in 2–5 words]'),
    tasks: chosen.map((task) => taskBlock(task, cfg.lang)).join('\n\n'),
    neighbours: neighbours(values.neighbour ?? [], cfg.lang),
    entry: values.entry ?? msg(cfg.lang,
      '[TODO: where the subject lives and what to read first — `--entry "lib/guard.js, then docs/reference/03-cli.md"`. Without a map the participant looks for the subject itself and pays for it in recon turns.]'),
    autonomy: values.autonomy ?? msg(cfg.lang,
      '[TODO: what the participant closes by its own decision and what it brings to the orchestrator — `--autonomy "…"`. Without this list a fork leaves as a question on the bus and the participant waits for the answer.]'),
    handover: values.handover ?? msg(cfg.lang,
      '[TODO: the gate protocol and the header of the report — `--handover "…"`. The template sets the structure, the caller supplies the content: the format of those two lives outside backslop.]'),
    gates: gatesStep(cfg),
    ...probeSlots(cfg),
    prefix: cfg.prefix,
    cli: cfg.cli,
    measurements: values.measurements ? measurements(cfg.lang) : '',
  });
  if (values['require-complete']) {
    const missing: string[] = (['track', 'entry', 'autonomy', 'handover'] as const).filter((name) => !values[name]?.trim());
    if (!values.neighbour?.length || values.neighbour.some((pair) => {
      const at = pair.indexOf('=');
      return !pair.slice(0, at).trim() || !pair.slice(at + 1).trim();
    })) missing.push('neighbour');
    const lines = rendered.split('\n').flatMap((line, i) => line.includes('[TODO') ? [i + 1] : []);
    const problems = [];
    if (missing.length) problems.push(msg(cfg.lang, 'missing or blank brief slots: {flags}', {
      flags: missing.map((name) => `--${name}`).join(', '),
    }));
    if (lines.length) problems.push(msg(cfg.lang, 'unresolved [TODO marker on brief lines: {lines}', { lines: lines.join(', ') }));
    if (problems.length) throw new CliError(msg(cfg.lang,
      'brief --require-complete refused: {problems}; stdout is empty', { problems: problems.join('; ') }));
  }
  currentCliContext().stdout.write(rendered);
  warnForMissingBriefCommands(cfg);
  // A missing probe is named aloud, as `init` does (ADR-041), and on stderr: stdout is the brief
  // itself, and a note there would reach the worker as part of the task.
  if (!cfg.probe) {
    warn(msg(cfg.lang,
      'probe is not declared in {config}: the brief names no mutation-probe command — declare it in probe or name it in the brief yourself', { config: CONFIG_FILE }));
  }
  return 0;
}

function warnForMissingBriefCommands(cfg: Config) {
  const pin = parseCli(cfg.cli)?.pin;
  if (!pin || compareVersions(pin, BRIEF_COMMANDS_SINCE, cfg.lang) >= 0) return;
  warn(msg(cfg.lang,
    'Pinned CLI {cli} predates 0.10.0 and lacks `new --minor --evidence` named in the brief; run `{cli} upgrade`.', { cli: cfg.cli }));
}

// The task definition for the brief: number, title, file path and the sections that set bounds.
// The file is not copied whole: the worker reads it; the brief names what was taken.
function taskBlock(task: Task, lang: string) {
  const text = readText(task.file);
  const title = readTitle(text);
  const parts = [`### ${task.id} — ${title ? title.title : task.slug}`, '', msg(lang, 'File: `{rel}`', { rel: task.rel })];
  for (const section of [SECTION_WORK, SECTION_OUT]) {
    const body = sectionBody(text, section);
    if (body) parts.push('', `**${sectionName(section, lang)}**`, '', body);
  }
  return parts.join('\n');
}

// A neighbouring track: `--neighbour "test/=tests"`. Without the flag a stub: the orchestrator
// decides the bounds, and the command does not invent them for it.
function neighbours(list: string[], lang: string) {
  if (!list.length) {
    return msg(lang,
      '[TODO: which directories are yours. Name neighbouring tracks explicitly — `--neighbour "test/=tests"`: a ban without a neighbour’s name invites the worker to work around it.]');
  }
  const rows = list.map((pair) => {
    const at = pair.indexOf('=');
    if (at <= 0 || at === pair.length - 1) {
      throw new CliError(msg(lang, '--neighbour “{pair}”: expected the form “path=track”', { pair }));
    }
    return [pair.slice(0, at), pair.slice(at + 1)];
  });
  const head = msg(lang,
    'Everything not listed below is yours. Neighbouring tracks run in parallel in their own worktrees; do not touch their files without need:');
  return [head, '', ...rows.map(([p, track]) => msg(lang, '- `{path}` — track “{track}”;', { path: p, track }))].join('\n');
}

function gatesStep(cfg: Config) {
  const lang = cfg.lang;
  if (!cfg.gates.length) {
    return msg(lang,
      'Project gates are green by count, but the `gates` list in `{config}` is empty — ask the orchestrator what checks this task.', { config: CONFIG_FILE });
  }
  const entries = cfg.gates.map(gateEntry);
  const list = entries.map((g) => `\`${g.command}\``).join(', ');
  // A scope changes the readiness criterion for some commands: "green N" of N no longer has to
  // equal the length of the list, and a skip not named in the report reads as coverage.
  const scoped = entries.filter((g) => g.when !== null).length;
  const scopeNote = scoped
    ? msg(lang,
      ' {scoped} of {entries} carry a `when` scope: on untouched paths they are skipped, and the runner prints them as “not run N”. A skip never adds to the green count — name it in the report separately.', { scoped, entries: entries.length })
    : '';
  return msg(lang,
    'Project gates are green by count: `{cli} gates` prints the summary “gates N, green N”. Their contents: {list}.{scopeNote} Read the exit code of the command, not of a pipe: `cmd > out; echo $?`.', { cli: cfg.cli, list, scopeNote });
}

function measurements(lang: string) {
  return msg(lang,
    '- **Take numbers from the run by measurement, not by feel**: a live wall clock measures your neighbours, an exit code is read from the command rather than the pipe, and an incomplete grep result looks as confident as a complete one. Not measured — write it as a hypothesis.\n');
}

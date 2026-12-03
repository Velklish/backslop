#!/usr/bin/env node
// CLI entry: the first argument is the command, the rest goes to `run(argv, { cwd, lang })` of
// lib/<command>.js; a CliError is a refusal, any other exception a code error (02-cli.md).
import process from 'node:process';
import { CliError, HelpRequest, bad } from '../lib/util.js';
import { TOOL_VERSION } from '../lib/version.js';
import { projectHintsOrNull } from '../lib/config.js';
import { RU, msg } from '../lib/i18n.js';

const COMMANDS = ['init', 'new', 'mv', 'archive', 'fold', 'readiness', 'show', 'adr', 'brief', 'seed', 'status', 'lint', 'gates', 'tracks', 'links', 'hook', 'upgrade', 'migrate', 'changelog', 'merge-changelog'];

const HELP_EN = `backslop — a file-based backlog with an archive, ADRs, and process skills

Commands:
  init [--dir docs] [--prefix BS] [--cli <command>] [--lang ru|en] [--tools <CSV|none>] [--hooks <CSV|none>]
       [--workflow recommended|tracker|docs-only]
                                                      create docs, adapters, agent hooks, AGENTS.md block, and backslop.json
                                                      recommended by default; tracker omits the recommended procedure
                                                      docs-only installs documentation without task tracking (fresh setup)
  new <slug> [--title "…"] [--queue [--top]] [--parent N[.M] [--cost critical|major] [--minor --evidence "…" [--cost <level>] [--hypothesis]]]
                                                      create a task (triage/ by default) or a finding for task N / N.M;
                                                      --parent without --minor is a major finding: --cost critical|major sets its Cost;
                                                      --minor — a minor finding or hypothesis in minor/, with a Cost field;
                                                      --evidence is required with --minor: a path with a line, a command
                                                      with output and exit code, a measurement; unverified is an assumption
  mv <N…> <triage|queue|active|deferred|minor> [--top | --after M | --restore] [--evidence "…"]
                                                      change status with git mv between directories; several numbers allowed;
                                                      minor requires evidence: an “Evidence” section or --evidence
  archive <N> [--dry-run] [--range <base>..HEAD]      close a task, move it to archive/, and update links;
                                                      prints the documentation touched by the task
  archive <N.k> --into <M> [--dry-run]                close a minor entry by batch M: move it to archive/<M>-<slug>/minor/ without a result.md of its own
  fold <N> [--dry-run]                                fold a closed task into an archive/LOG.md line: the directory leaves the tree,
                                                       the body goes into the commit message draft (stdout), links onto the line anchor;
                                                       enforce enabled completion rules only for a completed outcome
  fold [--older-than <date>] [--embed-missing] [--dry-run]
                                                      fold the accumulated archive: every task body must already be in history,
                                                      and its journal line names the revision; --embed-missing carries a body
                                                       that is not in history into the commit message draft
  readiness <N> [--json]                               inspect recorded criteria, responses, gaps and rules without writes or running checks;
                                                       exit 0 recorded support, 1 issues or refusal, 2 unknown or not applicable
  show <N>                                            print the body of a folded task (stdout) from the revision its journal
                                                      line names; header on stderr
  adr <slug> [--title "…"]                            create the next numbered ADR
  brief <N…> [--track "…"] [--neighbour "path=track"] [--entry "…"]
        [--autonomy "…"] [--handover "…"] [--measurements] [--require-complete]
                                                      print a worker brief for these tasks
  seed --scan [--json] | --queue-reference            gate and subsystem candidates with evidence;
                                                      “Reference: …” tasks from the reference/ table
  status [--json]                                     show active work, ordered queue, deferred tasks, triage, and minor entries by scope
  lint [--require-adapters] [--require-adapter <tool>]
                                                      fifteen gates: links, numbers, layout, fields, archive,
                                                      mentions, CHANGELOG, ADR index, triage review, quotes, release
                                                      versions, template placeholders, closed task journal, non-printable
                                                      bytes, documentation without the tracker; adapter outputs,
                                                      template parity, and closed-parent warnings
  gates [--keep-going] [--json] [--require-clean] [--dry-run] [--base <ref>]
                                                      run the gates list: exit code of each, green count, tree snapshot;
                                                      a when scope is matched against the dirty tree, --base adds the diff to ref
  tracks [--json]                                     run worktrees and branches: merged or not, what is left, what is dirty
  links --external [--json]                           request the http(s) links of the documents and classify each: ok, dead,
                                                      unverified; exit 0 all ok, 1 a dead one, 2 unverified only; not in gates
  hook <session-start|stop> --harness <claude|cursor|codex>
                                                      agent hook: the stop event runs lint and prints the errors in the
                                                      files the session changed (stderr, exit 2; cursor: stdout JSON,
                                                      exit 0); reads the event JSON on stdin
  upgrade [--to X.Y.Z] [--dry-run] [--pin-only]       update cli, gate, and live-file pins, migrate, and initialize the new version
  migrate [--dry-run]                                 migrate file formats, rewrite tracking and archive rules from the template, update the version stamp
  changelog [--since X.Y.Z] [--to X.Y.Z]              print backslop CHANGELOG entries between versions
  merge-changelog --ours <ref> --theirs <ref> [--base <ref>] [--out <file>]
                                                      merge two CHANGELOG.md revisions: unreleased entries by
                                                      heading; result on stdout or in --out, report on stderr
  version | --version | -v                            print the backslop version
  help | --help | -h | <command> --help               show this help

In docs-only, task commands and seed --queue-reference refuse; use seed --scan for inventory.

A flag value that starts with a dash goes in the “=” form: --title="--…". Without “=” it is
accepted unless it matches a flag name of that command; -h and --help in a value position are values.

Run without installing: npx github:Velklish/backslop#v${TOOL_VERSION} <command>
`;

const help = (lang) => {
  return lang === 'ru' ? RU.help(TOOL_VERSION) : HELP_EN;
};

async function main(argv) {
  const [name, ...rest] = argv;
  const project = projectHintsOrNull(process.cwd());
  const lang = project?.lang ?? null;
  if (!name || name === 'help' || name === '--help' || name === '-h') {
    process.stdout.write(help(lang));
    return 0;
  }
  if (name === 'version' || name === '--version' || name === '-v') {
    process.stdout.write(`backslop ${TOOL_VERSION}\n`);
    return 0;
  }
  if (!COMMANDS.includes(name)) {
    throw new CliError(msg(lang,
      'unknown command “{name}”; see {cli} help', { name, cli: project?.cli ?? 'backslop' }));
  }
  const mod = await import(`../lib/${name}.js`);
  try {
    return (await mod.run(rest, { cwd: process.cwd(), lang })) ?? 0;
  } catch (e) {
    if (!(e instanceof HelpRequest)) throw e;
    process.stdout.write(help(lang));
    return 0;
  }
}

// The reader closed the pipe (`status --json | head`): not our error, exit quietly.
process.stdout.on('error', (e) => {
  if (e.code === 'EPIPE') process.exit(0);
  throw e;
});

// Exit code via exitCode, not process.exit: exiting before stdout drains truncates long output
// at the pipe buffer size, and `status --json` would reach the orchestrator broken.
main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (e) => {
    if (e instanceof CliError) {
      bad(e.message);
      process.exitCode = 1;
      return;
    }
    throw e;
  },
);

import type { CliContext, CommandContext } from './util.js';
import process from 'node:process';
import { projectHintsOrNull } from './config.js';
import { RU, msg } from './i18n.js';
import { CliError, HelpRequest, bad, withCliContext } from './util.js';
import { TOOL_VERSION } from './version.js';

export const COMMANDS = ['init', 'new', 'mv', 'archive', 'fold', 'readiness', 'show', 'adr', 'brief', 'seed', 'status', 'lint', 'gates', 'tracks', 'links', 'upgrade'];

const helpLine = (synopsis: string, description: string) => `  ${synopsis.padEnd(52)}${description}`;
const helpContinuation = (text: string) => `${' '.repeat(54)}${text}`;
const helpSynopsisContinuation = (text: string) => `        ${text}`;
const helpEntry = (synopsis: string, description: string) => synopsis.length <= 50
  ? helpLine(synopsis, description)
  : `  ${synopsis}\n${helpContinuation(description)}`;

export const HELP_EN = `backslop — a file-based backlog with an archive, ADRs, and process skills

Commands:
${helpEntry('init [--dir docs] [--prefix BS] [--cli <command>] [--lang ru|en]', 'create docs, AGENTS.md block, and backslop.json')}
${helpSynopsisContinuation('[--workflow recommended|tracker|docs-only]')}
${helpContinuation('create the project skeleton; recommended is the default workflow')}
${helpEntry('new <slug> [--title "…"] [--queue [--top]] [--parent N[.M] [--minor --evidence "…"]]', 'create a task or a finding in triage/ or minor/')}
${helpEntry('mv <N…> <triage|queue|active|deferred|minor> [--top | --after M | --restore] [--evidence "…"]', 'change status with git mv; several numbers are accepted')}
${helpEntry('archive <N> [--dry-run] [--range <base>..HEAD]', 'close a task: move it to archive/ and repair links')}
${helpEntry('archive <N.k> --into <M> [--dry-run]', 'close a minor entry with its batch')}
${helpEntry('fold <N> [--dry-run]', 'fold a closed task into archive/LOG.md')}
${helpEntry('fold [--older-than <date>] [--embed-missing] [--dry-run]', 'fold accumulated archive entries')}
${helpEntry('readiness <N> [--json]', 'show recorded criteria, responses, gaps, and rules')}
${helpContinuation('exit 0 recorded support, 1 issues or refusal, 2 unknown or not applicable')}
${helpEntry('show <N>', 'print the body of a folded task from its journal revision')}
${helpEntry('adr <slug> [--title "…"]', 'create the next ADR')}
${helpEntry('brief <N…> [--track "…"] [--neighbour "path=track"] [--entry "…"]', 'print a worker brief for these tasks')}
${helpSynopsisContinuation('[--autonomy "…"] [--handover "…"] [--measurements] [--require-complete]')}
${helpEntry('seed --scan [--json] | --queue-reference', 'find gate and subsystem candidates with evidence')}
${helpEntry('status [--json]', 'summarize active, queued, deferred, triage, and minor tasks')}
${helpEntry('lint', 'check links, documents, glossary, archive, ADRs, templates, bytes, and task records')}
${helpEntry('gates [--keep-going] [--json] [--require-clean] [--dry-run] [--base <ref>]', 'run the configured gates commands and report each exit code')}
${helpEntry('tracks [--json]', 'show worktrees and branch integration status')}
${helpEntry('links --external [--json]', 'check external document links')}
${helpEntry('upgrade [--to X.Y.Z] [--dry-run] [--pin-only]', 'upgrade the project pin, gates, live files, and init')}
${helpEntry('version | --version | -v', 'print the backslop version')}
${helpEntry('help | --help | -h | <command> --help', 'show this help')}

Run without installing: npx github:Velklish/backslop#v${TOOL_VERSION} <command>
`;

const help = (lang: string | null) => lang === 'ru' ? RU.help(TOOL_VERSION) : HELP_EN;

export async function runCli(argv: string[], { cwd = process.cwd(), env = process.env, stdin = process.stdin, stdout = process.stdout, stderr = process.stderr }: Partial<CliContext> = {}): Promise<number> {
  return withCliContext({ cwd, env, stdin, stdout, stderr }, async () => {
    try {
      const project = projectHintsOrNull(cwd);
      const lang = project?.lang ?? null;
      const [name, ...rest] = argv;
      if (!name || name === 'help' || name === '--help' || name === '-h') {
        stdout.write(help(lang));
        return 0;
      }
      if (name === 'version' || name === '--version' || name === '-v') {
        stdout.write(`backslop ${TOOL_VERSION}\n`);
        return 0;
      }
      if (!COMMANDS.includes(name)) throw new CliError(msg(lang, 'unknown command “{name}”; see {cli} help', { name, cli: project?.cli ?? 'backslop' }));
      const mod: { run(args: string[], context: CommandContext): number | Promise<number> } = await import(`./${name}.js`);
      return (await mod.run(rest, { cwd, lang, env, stdin, stdout, stderr })) ?? 0;
    } catch (error) {
      if (error instanceof HelpRequest) {
        stdout.write(help(projectHintsOrNull(cwd)?.lang ?? null));
        return 0;
      }
      if (!(error instanceof CliError)) throw error;
      bad(error.message);
      return 1;
    }
  });
}

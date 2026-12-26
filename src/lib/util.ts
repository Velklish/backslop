import { spawnSync } from 'node:child_process';
import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { msg } from './i18n.js';

import type { Readable, Writable } from 'node:stream';
import type { ParseArgsOptionsConfig } from 'node:util';
import type { SpawnSyncOptions, SpawnSyncReturns, StdioOptions } from 'node:child_process';

type Output = Writable & { isTTY?: boolean };
export interface CliContext {
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdin: Readable;
  stdout: Output;
  stderr: Output;
}
export type CommandContext = CliContext & { lang: string | null; timeout?: number };
type ShellResult = ReturnType<typeof runShell>;

// A refusal addressed to a person: the entry point prints the text without a stack and exits 1.
// Everything else is a code error, and it needs the stack.
export class CliError extends Error {}

const cliContext = new AsyncLocalStorage<CliContext>();
const defaults = () => ({ cwd: process.cwd(), env: process.env, stdin: process.stdin, stdout: process.stdout, stderr: process.stderr });

export function withCliContext<T>(ctx: Partial<CliContext>, fn: () => T) { return cliContext.run({ ...defaults(), ...ctx }, fn); }
export function currentCliContext(): CliContext { return cliContext.getStore() ?? defaults(); }

// Colour follows the stream the line goes to: under `> out.txt` ANSI codes do not reach the file.
export const paint = (stream: Output, code: number, s: string, env = currentCliContext().env) => (stream.isTTY && !env.NO_COLOR ? `\x1b[${code}m${s}\x1b[0m` : s);

function line(stream: Output, text: string) { stream.write(`${text}\n`); }

export function ok(msg: string) { const { stdout, env } = currentCliContext(); line(stdout, `${paint(stdout, 32, '✔', env)} ${msg}`); }
export function info(msg: string) { line(currentCliContext().stdout, `  ${msg}`); }
export function warn(msg: string) { const { stderr, env } = currentCliContext(); line(stderr, `${paint(stderr, 33, '⚠', env)} ${msg}`); }
// A routine report on stderr, unmarked: for commands whose stdout carries data.
export function note(msg: string) { line(currentCliContext().stderr, `  ${msg}`); }
// The same level as a refusal, but without exiting: a diagnosis lists everything found.
export function bad(msg: string) { const { stderr, env } = currentCliContext(); line(stderr, `${paint(stderr, 31, '✖', env)} ${msg}`); }

// The machine's calendar date, not UTC: "Taken" at 1 a.m. local time is today's date for the one
// working, while toISOString east of UTC would give yesterday's.
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Paths in markdown and in output are always posix, Windows included.
export function toPosix(p: string) {
  return p.split(path.sep).join('/');
}

export function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function printJson(value: unknown) {
  currentCliContext().stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

export function statOrNull(file: string) {
  try {
    return statSync(file);
  } catch {
    return null;
  }
}

export function realpathOrNull(file: string) {
  try {
    return realpathSync.native(file);
  } catch {
    return null;
  }
}

// Follows a symlink: a link to a file is a file.
export function isFileAt(file: string) {
  return statOrNull(file)?.isFile() === true;
}

// The file is read without a BOM; line breaks stay as they were: a CRLF file is still a CRLF file
// after an edit.
export function readText(file: string) {
  const text = readFileSync(file, 'utf8');
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

// A file that cannot be read or parsed is a refusal naming it; `cause` keeps the parser's text.
export function readJson(file: string): unknown {
  try {
    return JSON.parse(readText(file));
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    throw new CliError(`${path.basename(file)}: ${msg(null, 'cannot be parsed')} — ${e.message}`, { cause: e });
  }
}

export function readJsonOrNull(file: string) {
  if (!isFileAt(file)) return null;
  try {
    return readJson(file);
  } catch {
    return null;
  }
}

// A rewrite keeps the UTF-8 BOM the file had on disk; `readText` hands the text out without it.
// `keepBom: false` writes the text byte for byte: a whole file the tool renders.
export function writeText(file: string, text: string, { keepBom = true } = {}) {
  mkdirSync(path.dirname(file), { recursive: true });
  const keep = keepBom && !text.startsWith('\uFEFF') && existsSync(file) && readFileSync(file).subarray(0, 3).equals(UTF8_BOM);
  const bom = keep ? '\uFEFF' : '';
  writeFileSync(file, bom + text);
}

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

// The ceiling of git output: spawnSync's default of 1 MiB would cut a large commit and a long
// history off with `ENOBUFS`.
export const GIT_MAX_BUFFER = 1 << 28;

// git with an explicit root and a wait ceiling: without the ceiling a stuck index.lock would hold
// the command forever.
export function git(root: string, args: string[], opts: SpawnSyncOptions & { encoding: null }): SpawnSyncReturns<Buffer>;
export function git(root: string, args: string[], opts?: SpawnSyncOptions & { encoding?: BufferEncoding }): SpawnSyncReturns<string>;
export function git(root: string, args: string[], opts: SpawnSyncOptions = {}): SpawnSyncReturns<string | Buffer> {
  const { env } = currentCliContext();
  return spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', timeout: 60_000, maxBuffer: GIT_MAX_BUFFER, env, ...opts });
}

// The reason for a git refusal: stderr, else the launch error (ENOENT, ENOBUFS, ETIMEDOUT), else
// the signal or the code.
export function gitCause(r: SpawnSyncReturns<string | Buffer>, lang = 'ru') {
  const stderr = (Buffer.isBuffer(r.stderr) ? r.stderr.toString('utf8') : (r.stderr ?? '')).trim();
  if (stderr) return stderr;
  if (r.error && (!r.signal || !('code' in r.error) || r.error.code !== 'EPIPE')) return r.error.message;
  if (r.signal) return msg(lang, 'killed by {signal}', { signal: r.signal });
  return msg(lang, 'exit code {status}', { status: r.status });
}

// Returns the output lines after `--is-inside-work-tree`, or `null` without a repo or git binary.
// LC_ALL=C: git translates its messages, and the stderr check needs the English one.
export function repoRevParse(root: string, flags: string[], lang = 'ru'): string[] | null {
  const args = ['rev-parse', '--is-inside-work-tree', ...flags];
  const r = git(root, args, { env: { ...currentCliContext().env, LC_ALL: 'C' } });
  if (r.status === 0) return r.stdout.replace(/\r?\n$/, '').split(/\r?\n/).slice(1);
  if (r.error && 'code' in r.error && r.error.code === 'ENOENT') return null;
  if (r.status === 128 && /not a git repository/i.test(r.stderr ?? '')) return null;
  throw new CliError(`git ${args.join(' ')}: ${gitCause(r, lang)}`);
}

// No repository or no git binary is `false`; any other git failure is a refusal, not "no git".
export function insideRepo(root: string, lang = 'ru') {
  return repoRevParse(root, [], lang) !== null;
}

export function gitOrFail(root: string, args: string[], lang = 'ru') {
  const r = git(root, args);
  if (r.status !== 0) throw new CliError(`git ${args.join(' ')}: ${gitCause(r, lang)}`);
  return r.stdout;
}

// The project directory under the repository toplevel (`pkg/a/`). A failure refuses: an empty
// prefix would read toplevel paths as project paths.
export function showPrefix(root: string, lang = 'ru') {
  return gitOrFail(root, ['rev-parse', '--show-prefix'], lang).trim();
}

// Status 1 is "not in the index"; any other failure refuses rather than reading as untracked.
export function isTracked(root: string, pathspec: string, lang = 'ru') {
  const r = git(root, ['ls-files', '--error-unmatch', '--', pathspec]);
  if (r.status === 0 || r.status === 1) return r.status === 0;
  throw new CliError(`git ls-files --error-unmatch: ${gitCause(r, lang)}`);
}

// `-z` keeps a non-ASCII path unquoted; `flags` such as `--others` pick the listing.
export function lsFiles(root: string, paths: string[], flags: string[] = [], lang = 'ru') {
  return gitOrFail(root, ['ls-files', '-z', ...flags, '--', ...paths], lang).split('\0').filter(Boolean);
}

// Changed paths from the repository root, `null` when git fails. `-z` keeps non-ASCII unquoted,
// `-uall` lists files instead of `?? dir/`, and a rename or copy gives both names.
export function porcelainPaths(root: string) {
  const r = git(root, ['status', '--porcelain', '-z', '-uall']);
  if (r.status !== 0) return null;
  const fields = r.stdout.split('\0').filter((f) => f !== '');
  const paths = [];
  for (let i = 0; i < fields.length; i += 1) {
    const xy = fields[i].slice(0, 2);
    paths.push(fields[i].slice(3));
    if (xy.includes('R') || xy.includes('C')) {
      i += 1;
      if (fields[i] !== undefined) paths.push(fields[i]);
    }
  }
  return paths;
}

// Worktrees from `git worktree list --porcelain`: one parse for `foreignTaskIds` and `tracks`. A
// detached HEAD has `branch: null` and a `HEAD <sha>` line; without git the list is empty.
export function worktrees(root: string, lang = 'ru', verifiedRepo = false) {
  if (!verifiedRepo && !insideRepo(root, lang)) return [];
  const list = git(root, ['worktree', 'list', '--porcelain']);
  if (list.status !== 0) throw new CliError(`git worktree list --porcelain: ${gitCause(list, lang)}`);
  const out = [];
  for (const block of list.stdout.split(/\n\n+/)) {
    const wtPath = block.match(/^worktree (.+)$/m)?.[1];
    if (!wtPath) continue;
    out.push({
      path: wtPath,
      branch: block.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? null,
      head: block.match(/^HEAD ([0-9a-f]+)$/m)?.[1] ?? null,
      prunable: /^prunable\b/m.test(block),
      locked: /^locked\b/m.test(block),
    });
  }
  return out;
}

export function localBranches(root: string, lang = 'ru') {
  const r = git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/']);
  if (r.status !== 0) throw new CliError(`git for-each-ref refs/heads/: ${gitCause(r, lang)}`);
  return r.stdout.split('\n').map((b) => b.trim()).filter(Boolean);
}

// Realpath when both sides resolve, `path.resolve` when one does; two unresolved never match.
export function isSameTree(a: string, b: string) {
  const ra = realpathOrNull(a);
  const rb = realpathOrNull(b);
  if (ra !== null && rb !== null) return ra === rb;
  return (ra !== null || rb !== null) && path.resolve(a) === path.resolve(b);
}

// Cap per shell command: a stuck command would hold the run forever.
export const SHELL_TIMEOUT_MS = 10 * 60 * 1000;

function hasFd(s: unknown) {
  return typeof s === 'number' || (s !== null && typeof s === 'object' && 'fd' in s && typeof s.fd === 'number');
}

// The command runs through the shell as is: `quiet` sends its output to stderr, `capture` returns
// stdout. Own code, a signal (or the cap) and a failed start are three outcomes (ADR-045).
export function runShell(command: string, { cwd = currentCliContext().cwd, quiet = false, capture = false, timeout = SHELL_TIMEOUT_MS, env = currentCliContext().env, stdin = currentCliContext().stdin, stdout = currentCliContext().stdout, stderr = currentCliContext().stderr } = {}) {
  const started = Date.now();
  const output = quiet ? stderr : stdout;
  const stdio: StdioOptions = [
    hasFd(stdin) ? stdin : 'ignore',
    capture || !hasFd(output) ? 'pipe' : output,
    hasFd(stderr) ? stderr : 'pipe',
  ];
  const r = spawnSync(command, { cwd, shell: true, stdio, timeout, env, maxBuffer: 32 * 1024 * 1024, ...(capture && { encoding: 'utf8' }) });
  if (!capture && r.stdout) output.write(r.stdout);
  if (r.stderr) stderr.write(r.stderr);
  return {
    command,
    code: r.status ?? null,
    signal: r.signal ?? null,
    error: r.error ? r.error.message : null,
    ms: Date.now() - started,
    timedOut: !!r.error && 'code' in r.error && r.error.code === 'ETIMEDOUT',
    timeout,
    stdout: capture ? r.stdout ?? null : null,
  };
}

// Code 0 without a start error: the cap gives ETIMEDOUT even with code 0 when the shell outlives
// SIGTERM.
export function shellPassed(r: Pick<ShellResult, 'code' | 'error'>) {
  return r.code === 0 && r.error === null;
}

// What happened, not only "not zero"; the cap named is the one the run had.
export function shellOutcome(r: ShellResult, lang = 'ru') {
  if (r.timedOut) {
    const min = r.timeout / 60000;
    if (Number.isInteger(min)) return msg(lang, 'timed out after the {min}-min cap', { min });
    return msg(lang, 'timed out after the {seconds}-second cap', { seconds: r.timeout / 1000 });
  }
  if (r.signal !== null) return msg(lang, 'killed by signal {signal}', { signal: r.signal });
  if (r.error !== null) return msg(lang, 'did not start: {error}', { error: r.error });
  return msg(lang, 'code {code}', { code: r.code });
}

// `-h`/`--help` of any command: the entry point catches it and prints the help.
export class HelpRequest extends Error {}

// Strict argv: a bad flag or too many positionals is a refusal in `lang`. A dash-leading value is
// glued into `--flag=value` unless it is a flag of this command (docs/reference/02-cli.md).
export function parseCommandArgs<const O extends ParseArgsOptionsConfig>(argv: string[], options: O, { positionals: limit, lang = null, tooMany = null }: { positionals: number; lang?: string | null; tooMany?: ((lang: string | null) => string) | null }) {
  const args = [];
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    const name = /^--[^=]+$/.test(tok) ? tok.slice(2) : null;
    const next = argv[i + 1];
    if (name && options[name]?.type === 'string' && next !== undefined && next.startsWith('-') && !isOption(next, options)) {
      args.push(`${tok}=${next}`);
      i += 1;
      continue;
    }
    args.push(tok);
  }
  let parsed;
  try {
    parsed = parseArgs({ args, options: { ...options, help: { type: 'boolean', short: 'h' } }, allowPositionals: true, strict: true });
  } catch (e) {
    if (!(e instanceof Error)) throw e;
    throw new CliError(argvRefusal(e, lang));
  }
  if (parsed.positionals.length > limit) {
    const extra = parsed.positionals[limit];
    throw new CliError(tooMany ? tooMany(lang) : limit === 0
      ? msg(lang, 'extra argument “{extra}”: the command takes no positional arguments; quote a value with spaces', { extra })
      : msg(lang, 'extra argument “{extra}”: at most {limit} positional argument{s}; quote a value with spaces', { extra, limit, s: limit === 1 ? '' : 's' }));
  }
  if ('help' in parsed.values && parsed.values.help) throw new HelpRequest();
  return parsed;
}

// Node's parseArgs text names the flag but ends with a `--` hint, and after `--` extra positionals
// would pass; the refusal keeps the flag and, for a dash-leading value, the `--flag=…` form.
function argvRefusal(e: NodeJS.ErrnoException, lang: string | null) {
  const flag = e.message.match(/'(?:-\w, )?(-[^' ]+)/)?.[1];
  if (!flag) return e.message;
  if (e.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') {
    return msg(lang, 'unknown option “{flag}”; see the command’s --help for its flags', { flag });
  }
  if (e.code !== 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') return e.message;
  if (/ambiguous/.test(e.message)) {
    return msg(lang,
      '{flag}: a flag of this command stands where its value should be; a value that starts with a dash goes in the form {flag}=…', { flag });
  }
  if (/does not take an argument/.test(e.message)) return msg(lang, '{flag} takes no value', { flag });
  if (/argument missing/.test(e.message)) return msg(lang, '{flag} needs a value', { flag });
  return e.message;
}

function isOption(tok: string, options: ParseArgsOptionsConfig) {
  const m = tok.match(/^--([^=]+)/);
  return Boolean(m && m[1] in options);
}

// Match a glob against a whole path: `*` and `?` stay inside a segment, `**` crosses `/`.
export function globToRe(pattern: string) {
  let re = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === '*' && pattern[i + 1] === '*') {
      i += 1;
      if (pattern[i + 1] === '/' && (i === 1 || pattern[i - 2] === '/')) {
        i += 1;
        re += '(?:.*/)?';
      } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += escapeRe(c);
  }
  return new RegExp(`^${re}$`);
}

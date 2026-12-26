import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanup, cloneProject, gitAll, makeProject, put, read, runGit } from '../../support/project.mjs';
import { runCli, spawnCli } from '../../support/cli.mjs';
import { escapeRe, killedRe, ru, ruCard, ruOutcome, ruRe, ruResult } from '../../support/i18n.mjs';

let baseProject;
before((t) => {
  baseProject = makeProject(t, { lang: 'ru' });
});

// A non-ASCII directory name built from code points: the test is about git quoting such paths.
const NON_ASCII_DIR = String.fromCodePoint(0x434, 0x43e, 0x43a, 0x438);
const NO_REPO = new RegExp(escapeRe(ru('no git repository — the body of a folded task can only be read from history').split(' — ')[0]));
const AREA = '[x](../../README.md)';
const TOUCHED = ru('documentation touched by {id} — copy what belongs into “Documentation in the same pass”:', { id: '\0' }).split('\0')[0];

function touchedList(out) {
  const at = out.indexOf(TOUCHED);
  return at === -1 ? '' : out.slice(at);
}

function touchedPaths(out) {
  return touchedList(out).split('\n').slice(1).filter((l) => l.startsWith('    ')).map((l) => l.trim()).sort();
}

test('show and fold: a git failure other than "not a repository" refuses with the cause', { skip: process.platform === 'win32' }, async (t) => {
  const root = cloneProject(t, baseProject);
  const shim = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-git-shim-')));
  t.after(() => cleanup(shim));
  put(root, 'docs/reference/README.md', '# Reference\n');
  for (const [n, slug] of [[1, 'alpha'], [2, 'beta']]) {
    put(root, `docs/archive/BS-${n}-${slug}/task.md`, ruCard(`BS-${n}`, slug, { area: '[x](../../reference/README.md)' }, [['context', 'text']]));
    put(root, `docs/archive/BS-${n}-${slug}/result.md`, ruResult(`BS-${n}`, '2026-09-03', `${ruOutcome('completed')}. Summary.`));
  }
  gitAll(root);
  assert.equal((await runCli(root, ['fold', '1'])).code, 0);
  gitAll(root, 'fold');
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(path.join(shim, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "$KILL_ON" ] && kill -9 $$; done\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const env = (arg) => ({ env: { KILL_ON: arg, PATH: `${shim}${path.delimiter}${process.env.PATH}` } });

  let r = await spawnCli(root, ['show', '1'], env('rev-parse'));
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, killedRe('git rev-parse --is-inside-work-tree'));
  assert.doesNotMatch(r.err, NO_REPO);

  r = await spawnCli(root, ['fold', '2'], env('ls-files'));
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, killedRe('git ls-files --error-unmatch'));
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-2-beta/task.md')), 'the directory stays');
  assert.doesNotMatch(read(root, 'docs/archive/LOG.md'), /bs-2/, 'the journal is untouched');
});

test('archive --range: a git failure other than "not a repository" refuses with the cause, the card stays', { skip: process.platform === 'win32' }, async (t) => {
  const root = cloneProject(t, baseProject);
  const shim = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-git-shim-')));
  t.after(() => cleanup(shim));
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(root, 'docs/backlog/active/BS-1-a.md', ruCard('BS-1', 'A', { area: '[x](../../reference/README.md)', taken: '2026-09-01' }));
  gitAll(root, 'base');
  put(root, 'docs/reference/README.md', '# Reference\n\nedit\n');
  gitAll(root, 'BS-1: docs');
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(path.join(shim, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = rev-parse ] && kill -9 $$; done\nexec "${real}" "$@"\n`, { mode: 0o755 });

  const r = await runCli(root, ['archive', '1', '--range', 'HEAD~1..HEAD'], { env: { PATH: `${shim}${path.delimiter}${process.env.PATH}` } });
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, killedRe('git rev-parse --is-inside-work-tree --show-prefix'));
  assert.doesNotMatch(r.err, NO_REPO);
  assert.ok(existsSync(path.join(root, 'docs/backlog/active/BS-1-a.md')), 'the card is not moved');
});

test('adr: docs/adr as a file is refused by name, not with a stack', async (t) => {
  const root = cloneProject(t, baseProject);
  rmSync(path.join(root, 'docs/adr'), { recursive: true });
  put(root, 'docs/adr', 'x\n');
  const r = await runCli(root, ['adr', 'x']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, new RegExp(`^✖ ${ruRe('{rel} is a file, expected a directory', { rel: 'docs/adr' }).source}`));
  assert.doesNotMatch(r.err, /ENOTDIR|node:fs|\n\s+at /);
});

test('adr: the next number and the required link with a conventional table row', async (t) => {
  const root = cloneProject(t, baseProject);
  let r = await runCli(root, ['adr', 'first', '--title', 'First decision']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/adr/adr-001-first.md'), /^# ADR-001: First decision\n/);
  assert.match(r.out, ruRe('link the ADR from {docsReadme} or lint will fail; a table row is conventional', { docsReadme: 'docs/README.md' }));
  r = await runCli(root, ['adr', 'second']);
  assert.ok(existsSync(path.join(root, 'docs/adr/adr-002-second.md')));
});

test('archive --range: prints documentation files changed by the task’s run', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/backlog/active/BS-1-a.md', ruCard('BS-1', 'A', { taken: '2026-09-01' }));
  put(root, 'docs/reference/README.md', '# Reference\n');
  gitAll(root, 'base');
  const head = runGit(root, ['rev-parse', 'HEAD']);
  assert.equal(head.status, 0, head.stderr);
  const base = head.stdout.trim();

  put(root, 'docs/reference/01-layout.md', '# 01. Layout\n');
  gitAll(root, 'a reference edit without a task number');
  put(root, 'lib/x.js', '// code\n');
  gitAll(root, 'BS-1: code outside docs');
  put(root, 'docs/backlog/triage/BS-1.1-finding.md', '# BS-1.1 · Finding\n');
  gitAll(root, 'BS-1: a finding as a file');
  put(root, 'docs/ROADMAP.md', '# Roadmap\n');
  gitAll(root, 'run snapshot\n\nBS-1: the title of a squashed commit, in the body');

  const r = await runCli(root, ['archive', '1', '--range', `${base}..HEAD`, '--dry-run']);
  assert.equal(r.code, 0, r.err);
  assert.match(touchedList(r.out), /docs\/reference\/01-layout\.md/);
  assert.doesNotMatch(touchedList(r.out), /lib\/x\.js/, 'outside docs — not printed');
  assert.doesNotMatch(touchedList(r.out), /docs\/backlog\//, 'tracker cards are not "documentation in the same pass"');

  // Without --range only the commits with the task prefix in the title remain.
  const byPrefix = await runCli(root, ['archive', '1', '--dry-run']);
  assert.equal(byPrefix.code, 0, byPrefix.err);
  assert.doesNotMatch(touchedList(byPrefix.out), /docs\/reference\/01-layout\.md/);
  assert.doesNotMatch(touchedList(byPrefix.out), /docs\/ROADMAP\.md/, 'the title of a squashed commit in the body is not a title');
  assert.doesNotMatch(touchedList(byPrefix.out), /docs\/backlog\//, 'tracker cards are not "documentation in the same pass"');

  // An unresolvable revision — a refusal in git’s words, not an empty list.
  const broken = await runCli(root, ['archive', '1', '--range', 'nosuchref..HEAD', '--dry-run']);
  assert.equal(broken.code, 1);
  assert.match(broken.err, /--range nosuchref\.\.HEAD/);
  assert.equal((await runCli(root, ['archive', '1', '--range=', '--dry-run'])).code, 1);
});

// A project in a subdirectory: `git log --name-only` prints paths from the toplevel
// (`sub/docs/…`), and the combined diff of a merge ignores `--relative` — the command cuts it.

test('archive --range: a project in a repository subdirectory — paths from the project root, for a merge commit too', async (t) => {
  const top = cloneProject(t, baseProject);
  rmSync(path.join(top, 'backslop.json'));
  rmSync(path.join(top, 'docs'), { recursive: true });
  // A non-ASCII name in the fixture: without the pin it would go NFD on a machine with
  // normalization off, and deepEqual with an NFC literal would redden for a foreign reason.
  runGit(top, ['config', 'core.precomposeunicode', 'true']);
  const root = path.join(top, 'sub');
  put(root, 'backslop.json', `${JSON.stringify({ prefix: 'BS', docs: 'docs', gates: [], lang: 'ru' }, null, 2)}\n`);
  put(root, 'docs/backlog/active/BS-1-a.md', ruCard('BS-1', 'A', { taken: '2026-09-01' }));
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(top, 'docs/reference/outer.md', '# outside the project\n');
  gitAll(top, 'base');
  const base = runGit(top, ['rev-parse', 'HEAD']).stdout.trim();
  runGit(top, ['checkout', '-q', '-b', 'feat']);
  put(root, 'docs/reference/branch-only.md', '# from the branch\n');
  gitAll(top, 'BS-1: an edit on the branch');
  runGit(top, ['checkout', '-q', 'main']);
  put(root, 'docs/reference/01-layout.md', '# 01. Layout\n');
  // A non-ASCII name: git quotes such paths (`core.quotePath`), and without an explicit off the
  // prefix would sit inside the quotes and the list would hold octal sequences.
  put(root, `docs/reference/${NON_ASCII_DIR}.md`, '# reference\n');
  // A tracker card inside the range: the selection rests on a pathspec with the cwd prefix.
  put(root, 'docs/backlog/active/BS-1-a.md', `${ruCard('BS-1', 'A', { taken: '2026-09-01' })}\ncard edit\n`);
  put(top, 'docs/reference/outer.md', '# outside the project, an edit\n');
  gitAll(top, 'BS-1: project docs, a card and a file outside it');
  runGit(top, ['merge', '-q', '--no-ff', '--no-commit', 'feat']);
  put(root, 'docs/reference/merge-only.md', '# an edit during the merge\n');
  gitAll(top, 'Merge feat');

  const r = await runCli(root, ['archive', '1', '--range', `${base}..HEAD`, '--dry-run']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(touchedPaths(r.out), [
    'docs/reference/01-layout.md',
    'docs/reference/branch-only.md',
    'docs/reference/merge-only.md',
    `docs/reference/${NON_ASCII_DIR}.md`,
  ], 'paths from the project root, the non-ASCII name as is, the card and the file outside the project are not named, the merge commit’s prefix is cut');
});

// A merge commit: a branch file arrives through its commit in the range, and an edit made by the
// merge itself — only through `--cc`; without it `git log --name-only` is silent for a merge.

test('archive --range: a merge commit — a file from the branch and a file changed only by the merge are both named', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/backlog/active/BS-1-a.md', ruCard('BS-1', 'A', { taken: '2026-09-01' }));
  put(root, 'docs/reference/README.md', '# Reference\n');
  gitAll(root, 'base');
  const base = runGit(root, ['rev-parse', 'HEAD']).stdout.trim();
  runGit(root, ['checkout', '-q', '-b', 'feat']);
  put(root, 'docs/reference/branch-only.md', '# from the branch\n');
  gitAll(root, 'BS-1: an edit on the branch');
  runGit(root, ['checkout', '-q', 'main']);
  put(root, 'docs/reference/main-side.md', '# in main\n');
  gitAll(root, 'work in main');
  runGit(root, ['merge', '-q', '--no-ff', '--no-commit', 'feat']);
  put(root, 'docs/reference/merge-only.md', '# an edit during the merge\n');
  gitAll(root, 'Merge feat');

  const r = await runCli(root, ['archive', '1', '--range', `${base}..HEAD`, '--dry-run']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(touchedPaths(r.out), [
    'docs/reference/branch-only.md',
    'docs/reference/main-side.md',
    'docs/reference/merge-only.md',
  ], 'a branch file — through its commit in the range; merge-only — the edit of the merge itself; nothing extra');

  // Without --range — only commits titled BS-N: the merge’s own edit is not there, because the
  // title of the merge commit does not name it.
  const byPrefix = await runCli(root, ['archive', '1', '--dry-run']);
  assert.equal(byPrefix.code, 0, byPrefix.err);
  assert.deepEqual(touchedPaths(byPrefix.out), ['docs/reference/branch-only.md']);
});

test('archive: the commits are selected by number, not by the form in the file name', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/backlog/active/BS-007-zero.md', ruCard('BS-007', 'Zeros', { area: AREA, taken: '2026-09-01' }));
  gitAll(root, 'base');
  put(root, 'docs/ROADMAP.md', '# Roadmap\n');
  gitAll(root, 'BS-7: a reference edit under a task with zeros');
  put(root, 'docs/GLOSSARY.md', '# Glossary\n');
  gitAll(root, 'BS-007: the same task, the number written with zeros');

  const r = await runCli(root, ['archive', '7', '--dry-run']);
  assert.equal(r.code, 0, r.err);
  assert.match(touchedList(r.out), /docs\/ROADMAP\.md/, 'the BS-7 commit belongs to the file BS-007-…');
  assert.match(touchedList(r.out), /docs\/GLOSSARY\.md/, '…and the BS-007 commit — to number 7');
});

test('archive: a refusal on a broken --range comes before the move', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/backlog/active/BS-1-a.md', ruCard('BS-1', 'A', { area: AREA, taken: '2026-09-01' }));
  gitAll(root, 'base');
  const r = await runCli(root, ['archive', '1', '--range', 'nosuchref..HEAD']);
  assert.equal(r.code, 1);
  assert.ok(existsSync(path.join(root, 'docs/backlog/active/BS-1-a.md')), 'the card stayed in its directory');
  assert.ok(!existsSync(path.join(root, 'docs/archive/BS-1-a')), 'the archive directory was not created');
});

test('archive: --range in a project without git — a refusal, not a quiet empty list', async (t) => {
  const root = makeProject(t, { lang: 'ru', git: false });
  put(root, 'docs/backlog/active/BS-1-a.md', ruCard('BS-1', 'A', { area: AREA, taken: '2026-09-01' }));
  const r = await runCli(root, ['archive', '1', '--range', 'HEAD~1..HEAD', '--dry-run']);
  assert.equal(r.code, 1);
  assert.match(r.err, /--range HEAD~1\.\.HEAD/);
  // Without the flag nobody asked for the list: the command works quietly.
  assert.equal((await runCli(root, ['archive', '1', '--dry-run'])).code, 0);
});

test('archive N.k --into M: a minor moves into the batch’s archive minor/ without result.md, links are rewritten; refusals', async (t) => {
  const root = cloneProject(t, baseProject);
  await runCli(root, ['new', 'base', '--queue', '--title', 'Base']);
  await runCli(root, ['new', 'leak', '--parent', '1', '--minor', '--title', 'Leak', '--evidence', 'lib/lint.js:294, exit 1']);
  await runCli(root, ['new', 'typo', '--parent', '1', '--minor', '--title', 'Typo', '--evidence', 'docs/GLOSSARY.md:12']);
  await runCli(root, ['new', 'batch', '--queue', '--title', 'Batch']);
  put(root, 'docs/notes.md', '# Notes\n\nSee [leak](backlog/minor/BS-1.1-leak.md).\n');
  gitAll(root);

  let r = await runCli(root, ['archive', '1.1', '--into', '2']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('batch {id} is still in {status}/ — close it first: {cli} archive {id}', { id: 'BS-2', status: 'queue' }));
  assert.ok(existsSync(path.join(root, 'docs/backlog/minor/BS-1.1-leak.md')));
  assert.ok(!existsSync(path.join(root, 'docs/archive/BS-2-batch')));

  assert.equal((await runCli(root, ['archive', '2'])).code, 0);
  r = await runCli(root, ['archive', '1.1', '--into', 'BS-2', '--dry-run']);
  assert.equal(r.code, 0, r.err);
  assert.doesNotMatch(r.out, /^✔/m, 'a dry run prints no success line');
  assert.match(r.out, new RegExp(`^ {2}${ruRe('would update links in {changed} files', { changed: 1 }).source}$`, 'm'));
  assert.match(r.out, /^ {4}docs\/notes\.md$/m);
  assert.match(r.out.trimEnd().split('\n').at(-1), new RegExp(`^ {2}${ruRe('--dry-run: nothing was written').source}$`));
  assert.ok(existsSync(path.join(root, 'docs/backlog/minor/BS-1.1-leak.md')), 'the entry stays in minor/');
  r = await runCli(root, ['archive', '1.1', '--into', 'BS-2']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, ruRe('archive: {id} → batch {batchId} — files with updated links {changed}', { id: 'BS-1.1', batchId: 'BS-2', changed: 1 }));
  assert.match(r.out, ruRe('name the outcome of {id} in the result.md of batch {batchId}; the entry has no result.md of its own', { id: 'BS-1.1', batchId: 'BS-2' }));
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-2-batch/minor/BS-1.1-leak.md')));
  assert.ok(!existsSync(path.join(root, 'docs/backlog/minor/BS-1.1-leak.md')));
  assert.ok(!existsSync(path.join(root, 'docs/archive/BS-1.1-leak')));
  assert.match(read(root, 'docs/notes.md'), /\(archive\/BS-2-batch\/minor\/BS-1\.1-leak\.md\)/);
  assert.match(runGit(root, ['status', '--porcelain']).stdout, /^R  docs\/backlog\/minor\/BS-1\.1-leak\.md -> docs\/archive\/BS-2-batch\/minor\/BS-1\.1-leak\.md$/m);

  r = await runCli(root, ['archive', '1', '--into', '2']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('{id} is not in minor/ ({rel}): --into closes minor entries by batch only; merge cards with {cli} archive N and a “merged into …” outcome in result.md', { id: 'BS-1' }));
  r = await runCli(root, ['archive', '1.2', '--into', '99']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('batch {intoId} was not found in any status directory or archive', { intoId: 'BS-99' }));
  r = await runCli(root, ['archive', '1.2', '--into', '1.2']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('{id} is a minor entry itself and cannot be a batch'));
  r = await runCli(root, ['archive', '1.2', '--into', '2', '--range', 'HEAD~1..HEAD']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('--range cannot be combined with --into: the batch accounts for the touched docs'));
  r = await runCli(root, ['archive', '1.1', '--into', '2']);
  assert.equal(r.code, 1);
  assert.match(r.err, new RegExp(escapeRe(ru('{id} is already archived: {rel} — fold it into a journal line with {cli} fold {id}', { id: 'BS-1.1', rel: '\0' }).split('\0')[0])));

  // An entry closed by a batch is known to the numbering and the summary: the next finding is
  // BS-1.3, the archive counts tasks.
  r = await runCli(root, ['new', 'next', '--parent', '1', '--minor', '--evidence', 'docs/reference/02-cli.md:12']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /BS-1\.3/);
  const s = JSON.parse((await runCli(root, ['status', '--json'])).out);
  assert.equal(s.archive, 1);
  assert.deepEqual(s.minor.map((m) => m.id), ['BS-1.2', 'BS-1.3']);
});

import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadProject } from '../../../dist/lib/config.js';
import { toPosix } from '../../../dist/lib/util.js';
import { cleanup, cloneProject, gitAll, makeProject, put, read, runGit } from '../../support/project.mjs';
import { runCli, spawnCli } from '../../support/cli.mjs';
import {
  FIELD, SECTION, KILLED, RU_COMMANDS, escapeRe, fieldRe, killedRe, ru, ruCard, ruOutcome,
  ruRe, ruResult,
} from '../../support/i18n.mjs';

let baseProject;
before((t) => {
  baseProject = makeProject(t, { lang: 'ru' });
});

// Gate 4 requires an "Area" on a task outside triage/: fixtures that bring lint to green fill the
// stubs from `new` with this helper: the stub check of gate 4 sees them across the whole backlog.
function fillArea(root, rel) {
  const text = read(root, rel).replace(new RegExp(`\\*\\*${FIELD.area}:\\*\\* .*`), `**${FIELD.area}:** [x](../../README.md)`);
  put(root, rel, text
    .replace(/^\s*-\s*\[TODO[^\]]*\](?:\([^)]*\))?\s*$/gm, '- done')
    .replace(/^\s*\[TODO[^\]]*\]\s*$/gm, 'done'));
}

// A non-ASCII directory name built from code points: the test is about git quoting such paths.
const NON_ASCII_DIR = String.fromCodePoint(0x434, 0x43e, 0x43a, 0x438);
const found = (id) => ru('Finding discovered while working on {id}.', { id });
const AREA = '[x](../../README.md)';
const EVIDENCE_STUB = ru('Evidence: [TODO: file path or command output]');
const taken = (id, source) => ru('{blockerId} is taken: {source}', { blockerId: id, source });
const TAKEN_ANY = new RegExp(`${ruRe('{blockerId} is taken: {source}').source}|is taken`);

test('new: a task goes to triage by default, to the queue with an order, a finding with a sub-ID', async (t) => {
  const root = cloneProject(t, baseProject);
  let r = await runCli(root, ['new', 'first', '--title', 'First']);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(path.join(root, 'docs/backlog/triage/BS-1-first.md')));
  assert.match(read(root, 'docs/backlog/triage/BS-1-first.md'), /^# BS-1 · First\n/);

  r = await runCli(root, ['new', 'second', '--queue']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/queue/BS-2-second.md'), fieldRe('order', ' 10\\n'));
  r = await runCli(root, ['new', 'third', '--queue']);
  assert.match(read(root, 'docs/backlog/queue/BS-3-third.md'), fieldRe('order', ' 20\\n'));
  r = await runCli(root, ['new', 'urgent', '--queue', '--top']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/queue/BS-4-urgent.md'), fieldRe('order', ' 5\\n'));

  r = await runCli(root, ['new', 'finding', '--parent', '2']);
  assert.equal(r.code, 0, r.err);
  const finding = read(root, 'docs/backlog/triage/BS-2.1-finding.md');
  assert.match(finding, /^# BS-2\.1 · finding\n/);
  assert.match(finding, new RegExp(escapeRe(found('BS-2'))));
  r = await runCli(root, ['new', 'finding-two', '--parent', 'BS-2']);
  assert.ok(existsSync(path.join(root, 'docs/backlog/triage/BS-2.2-finding-two.md')));

  r = await runCli(root, ['new', 'orphan', '--parent', '99']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('task {id} was not found in any status directory'));
  r = await runCli(root, ['new', 'Bad_Slug']);
  assert.equal(r.code, 1);
  assert.match(r.err, /slug/);
  r = await runCli(root, ['new', 'x', '--top']);
  assert.equal(r.code, 1);
});

test('new: a fractional parent accepts a finding and keeps the link in the Parent field', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/backlog/triage/BS-007-root.md', '# BS-007 · Root\n');
  put(root, 'docs/backlog/triage/BS-007.1-finding.md', '# BS-007.1 · Finding\n');
  const r = await runCli(root, ['new', 'child', '--parent', '7.1']);
  assert.equal(r.code, 0, r.err);
  const child = read(root, 'docs/backlog/triage/BS-007.2-child.md');
  assert.match(child, /^# BS-007\.2 · child\n/);
  assert.match(child, fieldRe('parent', ' BS-007\\.1\\n'));
  assert.match(child, new RegExp(`${escapeRe(found('BS-007.1'))}\\n${escapeRe(EVIDENCE_STUB)}\\n`));
  fillArea(root, 'docs/backlog/triage/BS-007.2-child.md');
  // The stub gate does not look into triage/: the entry waits there for review, nobody fills it.
  let lint = await runCli(root, ['lint']);
  assert.equal(lint.code, 0, lint.err);
  // A reviewed finding is no triage/ entry any more: an unfilled evidence line reddens the gate.
  assert.equal((await runCli(root, ['mv', '7.2', 'queue'])).code, 0);
  lint = await runCli(root, ['lint']);
  assert.equal(lint.code, 1, 'an unfilled evidence line of a reviewed finding must redden lint');
  assert.match(lint.err, new RegExp(`BS-007\\.2-child\\.md: ${ruRe('line {line}: the [TODO] placeholder remains').source}`));
  put(root, 'docs/backlog/queue/BS-007.2-child.md', read(root, 'docs/backlog/queue/BS-007.2-child.md')
    .replace(EVIDENCE_STUB, `${SECTION.evidence}: check output`));
  lint = await runCli(root, ['lint']);
  assert.equal(lint.code, 0, lint.err);
});

test('new: the number and sub-ID count the files of a foreign worktree and the commits of a foreign branch, the output names the source', async (t) => {
  const root = cloneProject(t, baseProject);
  const wt = path.join(mkdtempSync(path.join(os.tmpdir(), 'backslop-wt-')), 'worker');
  t.after(() => cleanup(path.dirname(wt)));
  const git = (...args) => spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
  await runCli(root, ['new', 'a', '--queue']);
  gitAll(root);
  assert.equal(git('worktree', 'add', '-q', wt, '-b', 'worker').status, 0);

  // The files in the foreign worktree are not committed yet — counted from disk.
  let r = await runCli(wt, ['new', 'b']);
  assert.equal(r.code, 0, r.err);
  r = await runCli(wt, ['new', 'f', '--parent', '1']);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(path.join(wt, 'docs/backlog/triage/BS-1.1-f.md')));
  r = await runCli(root, ['new', 'c']);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(path.join(root, 'docs/backlog/triage/BS-3-c.md')), 'BS-2 is taken by the worktree');
  assert.match(r.out, new RegExp(`${escapeRe(taken('BS-2', 'worktree '))}.*worker \\(worker\\)`));
  r = await runCli(root, ['new', 'g', '--parent', '1']);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(path.join(root, 'docs/backlog/triage/BS-1.2-g.md')), 'BS-1.1 is taken by the worktree');
  assert.match(r.out, new RegExp(escapeRe(taken('BS-1.1', 'worktree '))));

  // The worktree is removed, the branch stays — counted from the branch tree.
  spawnSync('git', ['-C', wt, 'add', '-A'], { encoding: 'utf8' });
  spawnSync('git', ['-C', wt, 'commit', '-qm', 'worker'], { encoding: 'utf8' });
  assert.equal(git('worktree', 'remove', '--force', wt).status, 0);
  rmSync(path.join(root, 'docs/backlog/triage/BS-3-c.md'));
  rmSync(path.join(root, 'docs/backlog/triage/BS-1.2-g.md'));
  r = await runCli(root, ['new', 'd']);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(path.join(root, 'docs/backlog/triage/BS-3-d.md')), 'BS-2 is taken by the branch');
  assert.match(r.out, new RegExp(escapeRe(taken('BS-2', ru('branch {branch}', { branch: 'worker' })))));
  r = await runCli(root, ['new', 'h', '--parent', '1']);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(path.join(root, 'docs/backlog/triage/BS-1.2-h.md')), 'BS-1.1 is taken by the branch');
  // A free number without foreign ones — no message about the source.
  r = await runCli(root, ['new', 'e']);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(path.join(root, 'docs/backlog/triage/BS-4-e.md')));
  assert.doesNotMatch(r.out, ruRe('{blockerId} is taken: {source}'));
});

// BS-1 committed on main, BS-2 committed only on branch `worker`; `new c` then runs on main.
async function takenOnWorker(repo, project, docs = 'docs') {
  put(project, 'backslop.json', `${JSON.stringify({ ...JSON.parse(read(project, 'backslop.json')), lang: 'en' }, null, 2)}\n`);
  assert.equal((await runCli(project, ['new', 'a'])).code, 0);
  gitAll(repo, 'BS-1: a');
  runGit(repo, ['checkout', '-q', '-b', 'worker']);
  assert.equal((await runCli(project, ['new', 'b'])).code, 0);
  gitAll(repo, 'BS-2: b');
  runGit(repo, ['checkout', '-q', 'main']);
  const r = await runCli(project, ['new', 'c']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(readdirSync(path.join(project, docs, 'backlog', 'triage')).sort(), ['BS-1-a.md', 'BS-3-c.md']);
  assert.match(r.out, /BS-2 is taken: branch worker/);
}

test('new: folded Cyrillic journal entries from multiple branches are read by UTF-8 byte offsets', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'backslop.json', `${JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), lang: 'en' }, null, 2)}\n`);
  gitAll(root, 'base');
  const base = runGit(root, ['branch', '--show-current']).stdout.trim();
  runGit(root, ['checkout', '-q', '-b', 'worker-a']);
  put(root, 'docs/archive/BS-41-pervaya/task.md', ruCard('BS-41', '\u041f\u0435\u0440\u0432\u0430\u044f \u0437\u0430\u043f\u0438\u0441\u044c', { area: '[x](../../reference/README.md)' }, [['context', '\u0420\u0443\u0441\u0441\u043a\u0438\u0439 \u043a\u043e\u043d\u0442\u0435\u043a\u0441']]));
  put(root, 'docs/archive/BS-41-pervaya/result.md', ruResult('BS-41', '2026-09-01', `${ruOutcome('completed')}. \u0420\u0443\u0441\u0441\u043a\u0438\u0439 \u0438\u0442\u043e\u0433.`));
  gitAll(root, 'worker-a log');
  assert.equal((await runCli(root, ['fold', '41'])).code, 0);
  gitAll(root, 'worker-a folded log');
  runGit(root, ['checkout', '-q', base]);
  runGit(root, ['checkout', '-q', '-b', 'worker-b']);
  put(root, 'docs/archive/BS-42.3-vtoraya/task.md', ruCard('BS-42.3', '\u0412\u0442\u043e\u0440\u0430\u044f \u0437\u0430\u043f\u0438\u0441\u044c \u0441 \u0451\u043b\u043a\u043e\u0439', { area: '[x](../../reference/README.md)' }, [['context', '\u0414\u043b\u0438\u043d\u043d\u044b\u0439 \u0440\u0443\u0441\u0441\u043a\u0438\u0439 \u043a\u043e\u043d\u0442\u0435\u043a\u0441\u0442']]));
  put(root, 'docs/archive/BS-42.3-vtoraya/result.md', ruResult('BS-42.3', '2026-09-02', `${ruOutcome('completed')}. \u0418\u0442\u043e\u0433 \u0441 \u0451\u043b\u043a\u043e\u0439.`));
  gitAll(root, 'worker-b log');
  assert.equal((await runCli(root, ['fold', '42.3'])).code, 0);
  gitAll(root, 'worker-b folded log');
  runGit(root, ['checkout', '-q', base]);

  const r = await runCli(root, ['new', 'after-folded-logs']);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(path.join(root, 'docs/backlog/triage/BS-43-after-folded-logs.md')), r.out);
  assert.match(r.out, /BS-43/);
});

test('new: a project in a repository subdirectory sees the numbers taken on another branch', async (t) => {
  const root = cloneProject(t, baseProject);
  const project = path.join(root, 'pkg', 'a');
  mkdirSync(project, { recursive: true });
  for (const name of ['backslop.json', 'docs']) renameSync(path.join(root, name), path.join(project, name));
  await takenOnWorker(root, project);
});

test('new: a non-ASCII docs directory sees the numbers taken on another branch', async (t) => {
  const root = cloneProject(t, baseProject);
  renameSync(path.join(root, 'docs'), path.join(root, NON_ASCII_DIR));
  put(root, 'backslop.json', JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), docs: NON_ASCII_DIR }));
  // Pinned against a global core.quotePath=false, which would hide the quoted listing.
  runGit(root, ['config', 'core.quotePath', 'true']);
  await takenOnWorker(root, root, NON_ASCII_DIR);
});

test('new: a committed predecessor on the only branch is not named as taken elsewhere', async (t) => {
  const root = cloneProject(t, baseProject);
  assert.equal((await runCli(root, ['new', 'alpha', '--queue'])).code, 0);
  assert.equal((await runCli(root, ['new', 'alpha-finding', '--parent', '1'])).code, 0);
  gitAll(root);
  let r = await runCli(root, ['new', 'beta', '--queue']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /✔ BS-2: /);
  assert.doesNotMatch(r.out, TAKEN_ANY);
  r = await runCli(root, ['new', 'beta-finding', '--parent', '1']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /✔ BS-1\.2: /);
  assert.doesNotMatch(r.out, TAKEN_ANY);
});

test('new: a git call that fails while scanning other worktrees and branches refuses instead of numbering blind', { skip: process.platform === 'win32' }, async (t) => {
  const root = cloneProject(t, baseProject);
  const shim = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-git-shim-')));
  t.after(() => cleanup(shim));
  put(root, 'docs/archive/LOG.md', '# Log\n');
  assert.equal((await runCli(root, ['new', 'a'])).code, 0);
  gitAll(root, 'BS-1: a');
  runGit(root, ['branch', 'worker']);
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(path.join(shim, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "$KILL_ON" ] && kill -9 $$; done\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const cases = [
    ['--is-inside-work-tree', killedRe('git rev-parse --is-inside-work-tree --git-common-dir --show-toplevel')],
    ['--show-toplevel', killedRe('git rev-parse --is-inside-work-tree --git-common-dir --show-toplevel')],
    ['worktree', killedRe('git worktree list --porcelain')],
    ['for-each-ref', new RegExp(`git for-each-ref .*: ${escapeRe(KILLED)}`)],
    ['ls-tree', new RegExp(`git ls-tree .*: ${escapeRe(KILLED)}`)],
    ['--verify', new RegExp(`git rev-parse --verify .*: ${escapeRe(KILLED)}`)],
    ['cat-file', killedRe('git cat-file --batch')],
  ];
  for (const [arg, cause] of cases) {
    const r = await spawnCli(root, ['new', 'c'], { env: { KILL_ON: arg, PATH: `${shim}${path.delimiter}${process.env.PATH}` } });
    assert.equal(r.code, 1, `${arg}: ${r.out}`);
    assert.match(r.err, cause);
    assert.deepEqual(readdirSync(path.join(root, 'docs/backlog/triage')), ['BS-1-a.md'], `${arg}: no file`);
  }
});

test('new: without a git binary the number comes from the working tree', { skip: process.platform === 'win32' }, async (t) => {
  const root = cloneProject(t, baseProject);
  const empty = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-no-git-')));
  t.after(() => cleanup(empty));
  const r = await runCli(root, ['new', 'a'], { env: { PATH: empty } });
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(path.join(root, 'docs/backlog/triage/BS-1-a.md')));
});

test('new: a translated "not a git repository" is still no repository', { skip: process.platform === 'win32' }, async (t) => {
  const root = makeProject(t, { lang: 'ru', git: false });
  const shim = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-git-shim-')));
  t.after(() => cleanup(shim));
  writeFileSync(path.join(shim, 'git'), '#!/bin/sh\nif [ "$LC_ALL" = C ]; then echo "fatal: not a git repository" >&2; else echo "fatal: kein Git-Repository gefunden" >&2; fi\nexit 128\n', { mode: 0o755 });
  const r = await runCli(root, ['new', 'a'], { env: { LC_ALL: 'ru_RU.UTF-8', PATH: `${shim}${path.delimiter}${process.env.PATH}` } });
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(path.join(root, 'docs/backlog/triage/BS-1-a.md')));
});

test('new/adr: a --title value with a leading dash is accepted, the name of a known flag is refused with a --title= hint', async (t) => {
  const root = cloneProject(t, baseProject);
  let r = await runCli(root, ['new', 'strategy-flag', '--title', '--strategy on spawn and review', '--queue']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/queue/BS-1-strategy-flag.md'), /^# BS-1 · --strategy on spawn and review\n/);
  r = await runCli(root, ['new', 'dash', '--title', '-x']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/triage/BS-2-dash.md'), /^# BS-2 · -x\n/);
  r = await runCli(root, ['adr', 'flag', '--title', '--flag as a title']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/adr/adr-001-flag.md'), /^# ADR-001: --flag as a title\n/);
  r = await runCli(root, ['new', 'ambiguous', '--title', '--queue']);
  assert.equal(r.code, 1);
  assert.match(r.err, /--title=/);
  assert.ok(!existsSync(path.join(root, 'docs/backlog/triage/BS-3-ambiguous.md')));
  r = await runCli(root, ['new', 'explicit', '--title=--queue']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/triage/BS-3-explicit.md'), /^# BS-3 · --queue\n/);
});

test('new/adr: a blank or whitespace-only --title falls back to the slug', async (t) => {
  const root = cloneProject(t, baseProject);
  for (const [title, slug, n] of [['', 'a', 1], ['   ', 'b', 2]]) {
    const r = await runCli(root, ['new', slug, '--queue', '--title', title]);
    assert.equal(r.code, 0, r.err);
    assert.match(read(root, `docs/backlog/queue/BS-${n}-${slug}.md`), new RegExp(`^# BS-${n} · ${slug}\n`));
  }
  for (const [title, slug, n] of [['', 'x', 1], ['  ', 'y', 2]]) {
    const r = await runCli(root, ['adr', slug, '--title', title]);
    assert.equal(r.code, 0, r.err);
    assert.match(read(root, `docs/adr/adr-00${n}-${slug}.md`), new RegExp(`^# ADR-00${n}: ${slug}\n`));
  }
  const r = await runCli(root, ['status']);
  assert.doesNotMatch(r.out, new RegExp(`untitled|${escapeRe(ru('(untitled)', { of: 'adr' }))}`));
});

test('new/adr: -h and --help given as an option value are the value, not a help request', async (t) => {
  const root = cloneProject(t, baseProject);
  let r = await runCli(root, ['new', 'x', '--title', '-h']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/triage/BS-1-x.md'), /^# BS-1 · -h\n/);
  r = await runCli(root, ['new', 'y', '--title', '--help']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/triage/BS-2-y.md'), /^# BS-2 · --help\n/);
  r = await runCli(root, ['new', 'z', '--parent', '1', '--minor', '--evidence', '--help']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/minor/BS-1.1-z.md'), new RegExp(`Evidence: --help|${SECTION.evidence}: --help`));
  r = await runCli(root, ['adr', 'x', '--title', '-h']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/adr/adr-001-x.md'), /^# ADR-001: -h\n/);
  assert.doesNotMatch(r.out, new RegExp(`${RU_COMMANDS}|Commands:`), 'help printed instead of creating the ADR');
  r = await runCli(root, ['new', '--help']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, new RegExp(RU_COMMANDS));
});

test('new: dates are the machine’s local calendar date, not UTC', async (t) => {
  const root = makeProject(t, { lang: 'ru', git: false });
  assert.equal((await spawnCli(root, ['new', 'east'], { env: { TZ: 'Etc/GMT-14' } })).code, 0);
  assert.equal((await spawnCli(root, ['new', 'west'], { env: { TZ: 'Etc/GMT+12' } })).code, 0);
  const east = read(root, 'docs/backlog/triage/BS-1-east.md').match(fieldRe('created', ' (\\S+)'))[1];
  const west = read(root, 'docs/backlog/triage/BS-2-west.md').match(fieldRe('created', ' (\\S+)'))[1];
  assert.match(east, /^\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(east, west, 'UTC+14 and UTC−12 are 26 hours apart and never fall on one day');
});

test('new and adr: a slug past the 255-byte file name is refused before anything is written', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/backlog/queue/BS-1-a.md', ruCard('BS-1', 'A', { order: 1 }));
  put(root, 'docs/backlog/queue/BS-2-b.md', ruCard('BS-2', 'B', { order: 2 }));
  gitAll(root);
  const slug = 'a'.repeat(300);
  for (const args of [['new', slug], ['new', slug, '--queue', '--top'], ['adr', slug]]) {
    const r = await runCli(root, args);
    assert.equal(r.code, 1, `${args.slice(2).join(' ')}: ${r.out}`);
    assert.match(r.err, new RegExp(`^✖ ${ruRe('slug is too long: the file name is {bytes} bytes, the file system limit is 255').source}`));
    assert.doesNotMatch(r.err, /ENAMETOOLONG|node:fs|\n\s+at /);
  }
  assert.equal(runGit(root, ['status', '--porcelain']).stdout, '', 'the queue was renumbered or a file was written');
  const over = await runCli(root, ['new', 'a'.repeat(256 - 'BS-3-.md'.length)]);
  assert.equal(over.code, 1, 'a 256-byte file name was accepted');
  assert.match(over.err, ruRe('slug is too long: the file name is {bytes} bytes, the file system limit is 255', { bytes: 256 }));
  const fits = await runCli(root, ['new', 'a'.repeat(255 - 'BS-3-.md'.length)]);
  assert.equal(fits.code, 0, fits.err);
});

test('new and mv on a number with leading zeros: a finding inherits the parent’s form, the argument is parsed as a number', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/backlog/queue/BS-007-padded.md', ruCard('BS-007', 'Padded', { order: 10 }));
  let r = await runCli(root, ['new', 'finding', '--parent', '7']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/triage/BS-007.1-finding.md'), new RegExp(`^# BS-007\\.1 · finding\\n[\\s\\S]*${escapeRe(found('BS-007'))}`));
  r = await runCli(root, ['mv', '7', 'active']);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(path.join(root, 'docs/backlog/active/BS-007-padded.md')));
  r = await runCli(root, ['new', 'next', '--queue']);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(path.join(root, 'docs/backlog/queue/BS-8-next.md')));
});

test('new: the area links to reference/ at the status directory depth, or stays a placeholder without its README', async (t) => {
  const rows = [
    { reference: true, statuses: ['triage', 'queue'] },
    { reference: false, statuses: ['queue'] },
  ];
  for (const { reference, statuses } of rows) {
    const label = reference ? 'with reference/README.md' : 'without reference/README.md';
    const root = cloneProject(t, baseProject);
    if (reference) put(root, 'docs/reference/README.md', '# Reference\n');
    else {
      rmSync(path.join(root, 'docs/reference/README.md'));
      put(root, 'docs/README.md', read(root, 'docs/README.md').replace(/\| \[reference\/\].*\n/, ''));
    }
    const { dirs } = loadProject(root);
    // The depth comes from the layout, not from today’s coincidence of triage/ and queue/.
    for (const [i, status] of statuses.entries()) {
      assert.equal((await runCli(root, ['new', status, ...(status === 'queue' ? ['--queue'] : [])])).code, 0, `${label}: new in ${status}`);
      const rel = `docs/backlog/${status}/BS-${i + 1}-${status}.md`;
      const area = read(root, rel).match(fieldRe('area', ' (.+)$', 'm'))[1];
      if (!reference) {
        assert.equal(area, ru('[TODO: reference/ section]'), `${label}: ${rel}`);
        continue;
      }
      const href = area.match(/\(([^)]+)\)\s*$/)?.[1];
      assert.equal(href, `${toPosix(path.relative(dirs.statusDir[status], dirs.reference))}/README.md`, `${label}: ${rel}: area = ${area}`);
      assert.ok(existsSync(path.join(dirs.statusDir[status], ...href.split('/'))), `${label}: ${rel}: link ${href} must lead to a file`);
    }
    assert.doesNotMatch((await runCli(root, ['lint'])).err, ruRe('broken link {href} (line {line})'), label);
  }
});

test('new --minor: an N.k file in minor/ with a cost and a parent, an empty area; flag refusals', async (t) => {
  const root = cloneProject(t, baseProject);
  await runCli(root, ['new', 'base', '--queue', '--title', 'Base']);
  let r = await runCli(root, ['new', 'leak', '--parent', '1', '--minor', '--title', 'Minor leak', '--evidence', 'lib/new.js:97 — the area is empty']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, ruRe('entry remains in minor/ until a batch: a batch is a card listing the numbers, closed with {cli} archive N.k --into M'));
  const minor = read(root, 'docs/backlog/minor/BS-1.1-leak.md');
  assert.match(minor, /^# BS-1\.1 · Minor leak\n/);
  assert.match(minor, fieldRe('area', ' \\n'));
  assert.match(minor, fieldRe('parent', ' BS-1\\n'));
  assert.match(minor, fieldRe('cost', ' minor\\n'));
  assert.match(minor, new RegExp(`## ${SECTION.evidence}\\n\\n${escapeRe(found('BS-1'))}\\n\\n${SECTION.evidence}: lib/new\\.js:97 — the area is empty\\n`));
  // A stub has nowhere to come from in minor/: the flag gives the evidence, the gate is mute.
  assert.doesNotMatch(minor, /\[TODO/);
  assert.doesNotMatch(minor, new RegExp(SECTION.work));

  r = await runCli(root, ['new', 'guess', '--parent', '1', '--minor', '--cost', 'major', '--hypothesis', '--evidence', 'presumably leaks at the peak']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/minor/BS-1.2-guess.md'), fieldRe('cost', ` major \\(${ru('hypothesis')}\\)\\n`));

  r = await runCli(root, ['new', 'a', '--minor']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('--minor is a finding: --parent N[.M] is required'));
  r = await runCli(root, ['new', 'a', '--parent', '1', '--minor', '--queue', '--evidence', 'x']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('--minor and --queue cannot be used together: a minor waits for a batch, not for the queue'));
  r = await runCli(root, ['new', 'a', '--parent', '1', '--hypothesis']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('--hypothesis and --evidence are only valid together with --minor'));
  r = await runCli(root, ['new', 'a', '--parent', '1', '--evidence', 'x']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('--hypothesis and --evidence are only valid together with --minor'));
  r = await runCli(root, ['new', 'a', '--parent', '1', '--minor', '--cost', 'major', '--evidence', 'x']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('--cost {level} without --hypothesis: critical and major with evidence are fixed now, not queued for a batch; a hypothesis takes --hypothesis', { level: 'major' }));
  r = await runCli(root, ['new', 'a', '--parent', '1', '--minor', '--cost', 'huge', '--evidence', 'x']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('--cost {cost}: levels are {levels}', { cost: 'huge', levels: 'critical, major, minor' }));
  assert.ok(!existsSync(path.join(root, 'docs/backlog/minor/BS-1.3-a.md')));
});

test('new --parent --cost: a task card carries the Cost field; status shows it, a card without one shows none', async (t) => {
  const root = cloneProject(t, baseProject);
  await runCli(root, ['new', 'base', '--queue', '--title', 'Base']);
  let r = await runCli(root, ['new', 'blocking', '--parent', '1', '--cost', 'critical', '--title', 'Blocking']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/triage/BS-1.1-blocking.md'), fieldRe('cost', ' critical\n'));
  r = await runCli(root, ['new', 'high', '--parent', '1', '--cost', ' Major ', '--queue', '--title', 'High']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/queue/BS-1.2-high.md'), fieldRe('cost', ' major\n'));
  await runCli(root, ['new', 'plain', '--parent', '1', '--title', 'Plain']);
  await runCli(root, ['new', 'idea', '--title', 'Idea']);
  for (const rel of ['docs/backlog/triage/BS-1.3-plain.md', 'docs/backlog/triage/BS-2-idea.md']) {
    assert.match(read(root, rel), fieldRe('cost', ' —\n'), 'a card without a cost label says so with a dash');
  }

  const s = JSON.parse((await runCli(root, ['status', '--json'])).out);
  assert.deepEqual(s.triage.map((row) => [row.id, row.cost]), [['BS-1.1', 'critical'], ['BS-1.3', null], ['BS-2', null]]);
  assert.deepEqual(s.queue.map((row) => [row.id, row.cost]), [['BS-1', null], ['BS-1.2', 'major']]);
  const text = (await runCli(root, ['status'])).out;
  assert.match(text, /^ {2}BS-1\.1 · Blocking — critical$/m);
  assert.match(text, /^ +\d+ {2}BS-1\.2 · High — major$/m);
  assert.match(text, /^ {2}BS-1\.3 · Plain$/m);

  r = await runCli(root, ['new', 'a', '--cost', 'major']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('--cost is a finding label: --parent N[.M] is required'));
  r = await runCli(root, ['new', 'a', '--parent', '1', '--cost', 'minor']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('--cost minor needs --minor: a minor finding waits in minor/ for a batch'));
  r = await runCli(root, ['new', 'a', '--parent', '1', '--cost', 'huge']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('--cost {cost}: levels are {levels}', { cost: 'huge', levels: 'critical, major, minor' }));
  assert.ok(!existsSync(path.join(root, 'docs/backlog/triage/BS-1.4-a.md')), 'a refusal writes nothing');

  r = await runCli(root, ['mv', '1.3', 'minor', '--evidence', 'docs/backlog/README.md:15 — presumably']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/minor/BS-1.3-plain.md'), fieldRe('cost', ' minor\n'), 'a dash is replaced when a card moves to minor/');
});

test('new --minor without --evidence: refused before any write, the text says what evidence is (ru, en)', async (t) => {
  const rows = [
    {
      lang: 'ru',
      base: ruCard('BS-1', 'Base', { order: 10, area: AREA }),
      refusal: [
        ruRe('--minor without --evidence: the entry goes to a batch without review, and no one completes it there.'),
        ruRe('  a path with a line          lib/new.js:97'),
        ruRe('  a command, output, and code “backslop lint” → exit 1, “the [TODO] placeholder remains”'),
        ruRe('  a measurement with a number 25 files out of 26 name the signature'),
        ruRe('Unverified does not excuse missing evidence — it makes it an assumption: --evidence "presumably …".'),
      ],
      evidence: 'lib/lint.js:294 → exit 1',
      card: new RegExp(`## ${SECTION.evidence}\\n\\n${escapeRe(found('BS-1'))}\\n\\n${SECTION.evidence}: lib/lint\\.js:294 → exit 1\\n`),
    },
    {
      lang: 'en',
      base: '# BS-1 · Base\n\n- **Order:** 10\n- **Scope:** [x](../../README.md)\n',
      refusal: [/--minor without --evidence/, /a path with a line/, /a command, output, and code/, /a measurement with a number/, /Unverified does not excuse missing evidence/],
      evidence: 'lib/lint.js:294 → exit 1',
      card: /## Evidence\n\nFinding discovered while working on BS-1\.\n\nEvidence: lib\/lint\.js:294 → exit 1\n/,
    },
  ];
  for (const { lang, base, refusal, evidence, card } of rows) {
    const root = cloneProject(t, baseProject);
    if (lang === 'en') put(root, 'backslop.json', `${JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), lang: 'en' }, null, 2)}\n`);
    put(root, 'docs/backlog/queue/BS-1-base.md', base);
    const minorDir = path.join(root, 'docs/backlog/minor');
    const before = readdirSync(minorDir).sort();

    let r = await runCli(root, ['new', 'probe', '--parent', '1', '--minor']);
    assert.equal(r.code, 1, lang);
    for (const re of refusal) assert.match(r.err, re, lang);
    assert.deepEqual(readdirSync(minorDir).sort(), before, `${lang}: the refusal comes before any write`);

    // An empty and a blank evidence is the same as none; a hypothesis is no exception.
    for (const extra of [['--evidence', ''], ['--evidence', '   '], ['--cost', 'major', '--hypothesis']]) {
      r = await runCli(root, ['new', 'probe', '--parent', '1', '--minor', ...extra]);
      assert.equal(r.code, 1, `${lang}: ${extra.join(' ')}`);
      assert.match(r.err, refusal[0], `${lang}: ${extra.join(' ')}`);
    }
    assert.deepEqual(readdirSync(minorDir).sort(), before, `${lang}: empty evidence writes nothing`);

    r = await runCli(root, ['new', 'probe', '--parent', '1', '--minor', '--evidence', evidence]);
    assert.equal(r.code, 0, `${lang}: ${r.err}`);
    const text = read(root, 'docs/backlog/minor/BS-1.1-probe.md');
    assert.match(text, card, lang);
    assert.doesNotMatch(text, /\[TODO/, lang);
    const lint = await runCli(root, ['lint']);
    assert.equal(lint.code, 0, `${lang}: a card from new --minor must not turn lint red: ${lint.err}`);
  }
});

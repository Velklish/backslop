import { before, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import {
  existsSync, linkSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { outcomeWordMissing } from '../../../dist/lib/log.js';
import { today } from '../../../dist/lib/util.js';
import { canSymlink, cleanup, cloneProject, gitAll, makeProject, put, read, runGit } from '../../support/project.mjs';
import { runCli } from '../../support/cli.mjs';
import {
  ANY, escapeRe, ru, ruCard, ruExpand, ruHeadRe, ruOutcome, ruOutcomeWord, ruRe, ruResult,
  ruResultHeading,
} from '../../support/i18n.mjs';

let baseProject;
before((t) => {
  baseProject = makeProject(t, { lang: 'ru' });
});

const REF_AREA = '[x](../../reference/README.md)';
const RESULT_BODY = 'One-line summary.';
const LOST_ONE = 'the commit message draft is on stdout: commit the fold together with it, otherwise the task body is lost. {note}';
const LOST_MANY = 'the commit message draft is on stdout and carries the bodies of tasks that are not in history: commit the fold together with it, otherwise those bodies are lost. {note}';
const LOST = new RegExp(`${ruRe(LOST_ONE).source}|${ruRe(LOST_MANY).source}`);
const BODY_GONE = '{dirRel}: the body is not in git history — the text goes with the directory; {cli} fold --embed-missing would have kept it in the commit message draft';
const NO_BODY_FILE = 'no body file in {rev} — printing the commit message: the fold draft keeps the body there, and this task\'s sections are taken from it';
const NO_REPO = new RegExp(escapeRe(ru('no git repository — the body of a folded task can only be read from history').split(' — ')[0]));
const NOT_COMMITTED = '{dirRel}: the directory is not committed ({detail}) — history holds a different revision, and the recorded revision would promise text it does not contain. Commit the directory and retry, or fold this task alone: {cli} fold {id}';
const UNSAVED = '{dirRel}: attachments are not saved in git history, and folding would delete them with the directory: {unsaved}. Commit the attachments first or move them out of the directory and link them from result.md, then fold again';
const unsavedRe = (file) => ruRe(UNSAVED, { unsaved: `${ANY}${file}${ANY}` });
const KEY_DIFFERS = '{detail}: the file differs from its revision {at} — the recorded revision would promise text it does not contain. {fix}, or fold this task alone: {cli} fold {id}';
const differsRe = (file) => new RegExp(`${escapeRe(ru(KEY_DIFFERS, { detail: file, at: '\0' }).split('\0')[0])}[0-9a-f]{10}`);
const DIFFERS_ANY = new RegExp(escapeRe(ru(KEY_DIFFERS, { detail: '\0', at: '\0' }).split('\0')[1]));
const KEY_HASH = '{detail}: the directory files cannot be checked against revision {at} — git hash-object: {cause}. Deleting the directory without checking the body against history has no backing: restore the files in the working tree and retry, or fold this task alone: {cli} fold {id}';
const HASH_PARTS = ru(KEY_HASH, { detail: 'docs/archive/BS-1-alpha', at: '\0', cause: '\0' }).split('\0');
const HASH_OBJECT_FAILED = new RegExp(`${escapeRe(HASH_PARTS[0])}[0-9a-f]{10}${escapeRe(HASH_PARTS[1])}.*notes\\.txt`);
const AREA_STUB = ru('[TODO: section]({reference})', { reference: '' }).slice(0, -2);
const taken = (id, source) => ru('{blockerId} is taken: {source}', { blockerId: id, source });
const activeAlpha = () => ruCard('BS-1', 'Alpha', { area: REF_AREA, taken: '2026-09-01' }, [['context', 'task text']]);
const completed = (summary) => `${ruOutcome('completed')}. ${summary}`;

function closed(root, { id = 'BS-1', slug = 'alpha', title = 'Alpha', date = '2026-09-03', outcome = `${ruOutcome('completed')}.` } = {}) {
  put(root, `docs/archive/${id}-${slug}/task.md`, ruCard(id, title, { area: REF_AREA }, [['context', 'task text']]));
  put(root, `docs/archive/${id}-${slug}/result.md`, ruResult(id, date, `${outcome} ${RESULT_BODY}`));
}

for (const dangling of [false, true]) {
  test(`bulk fold refuses a ${dangling ? 'dangling' : 'live'} external journal symlink`, { skip: !canSymlink() }, async (t) => {
    const root = cloneProject(t, baseProject);
    const peer = makeProject(t, { git: false });
    closed(root);
    gitAll(root);
    if (!dangling) put(peer, 'LOG.md', 'original\n');
    symlinkSync(path.join(peer, 'LOG.md'), path.join(root, 'docs/archive/LOG.md'));
    for (const args of [['fold'], ['fold', '--dry-run']]) {
      const result = await runCli(root, args);
      assert.equal(result.code, 1, result.err);
      assert.match(result.err, /archive\/LOG\.md/);
      assert.equal(result.out, '');
      assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha/task.md')));
      assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha/result.md')));
      if (dangling) assert.ok(!existsSync(path.join(peer, 'LOG.md')));
      else assert.equal(read(peer, 'LOG.md'), 'original\n');
    }
  });
}

test('bulk fold follows directory links before parent components in the journal path', {
  skip: process.platform === 'win32' || !canSymlink(),
}, async (t) => {
  const root = cloneProject(t, baseProject);
  const peer = makeProject(t, { git: false });
  closed(root);
  gitAll(root);
  put(root, 'docs/archive/local.md', 'local\n');
  put(peer, 'local.md', 'original\n');
  symlinkSync(path.join(peer, 'docs'), path.join(root, 'docs/archive/data'), 'dir');
  symlinkSync('data/../local.md', path.join(root, 'docs/archive/LOG.md'));
  const r = await runCli(root, ['fold']);
  assert.equal(r.code, 1, r.err);
  assert.match(r.err, /archive\/LOG\.md/);
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha/task.md')));
  assert.equal(read(peer, 'local.md'), 'original\n');
});

function logLines(root) {
  return read(root, 'docs/archive/LOG.md').split('\n').filter((l) => l.startsWith('- <a id='));
}

test('fold N: a result.md without an outcome word — a refusal before any write, with the same text as gate 5; the bulk form reads a bare "Closed"', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(root, 'docs/backlog/active/BS-1-alpha.md', activeAlpha());
  gitAll(root, 'alpha taken');
  assert.equal((await runCli(root, ['archive', '1'])).code, 0);
  put(root, 'docs/archive/BS-1-alpha/result.md', ruResult('BS-1', '2026-09-24', ruExpand('{Refusal}: moot.')));
  const r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, new RegExp(escapeRe(`docs/archive/BS-1-alpha/${outcomeWordMissing('BS')}`)));
  assert.equal(r.out, '', 'no draft');
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha/task.md')), 'the directory is in place');
  assert.ok(!existsSync(path.join(root, 'docs/archive/LOG.md')), 'no line in the journal');
  const lint = await runCli(root, ['lint']);
  assert.match(lint.err, new RegExp(escapeRe(`docs/archive/BS-1-alpha: ${outcomeWordMissing('BS')}`)), 'gate 5 says the same');

  // The bulk fold still reads an old entry by the fallback.
  gitAll(root, 'alpha closed');
  const bulk = await runCli(root, ['fold']);
  assert.equal(bulk.code, 0, bulk.err);
  assert.match(logLines(root)[0], new RegExp(`^- <a id="bs-1"><\\/a>\`BS-1-alpha\` · 2026-09-24 · ${ruOutcomeWord('completed')} · `));
});

test('fold --embed-missing: an attachment beside a committed task.md in an ignored directory still refuses', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(root, '.gitignore', 'docs/archive/BS-1-alpha/\n');
  closed(root);
  runGit(root, ['add', '-f', 'docs/archive/BS-1-alpha/task.md']);
  gitAll(root);
  put(root, 'docs/archive/BS-1-alpha/scan.png', 'png bytes\n');
  assert.equal(runGit(root, ['status', '--porcelain']).stdout, '', 'fixture: result.md and scan.png are ignored, the tree is clean');

  const r = await runCli(root, ['fold', '--embed-missing']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, unsavedRe('docs/archive/BS-1-alpha/scan.png'));
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha/scan.png')), 'the attachment stays on disk');
  assert.ok(!existsSync(path.join(root, 'docs/archive/LOG.md')), 'the refusal writes no journal');
});

test('fold: bulk dry-run previews every journal line and link rewrite without changing the tree', async (t) => {
  const root = cloneProject(t, baseProject);
  closed(root, { date: '2026-01-10' });
  closed(root, { id: 'BS-2', slug: 'beta', title: 'Beta', date: '2026-05-10' });
  const beforeLinks = [
    '[task](archive/BS-1-alpha/task.md#context) and [result](archive/BS-2-beta/result.md).',
    '[directory](/docs/archive/BS-1-alpha/) and [notes](archive/BS-1-alpha/notes.md).',
  ];
  put(root, 'docs/preview.md', `${beforeLinks.join('\n')}\n`);
  put(root, 'docs/archive/BS-1-alpha/notes.md', '[self](task.md)\n');
  gitAll(root);
  const tracked = runGit(root, ['ls-files', '-z']).stdout.split('\0').filter(Boolean);
  const before = tracked.map((rel) => read(root, rel));
  const index = runGit(root, ['ls-files', '--stage']).stdout;

  const dry = await runCli(root, ['fold', '--dry-run']);
  assert.equal(dry.code, 0, dry.err);
  assert.deepEqual(tracked.map((rel) => read(root, rel)), before, 'dry-run preserves every file');
  assert.equal(runGit(root, ['ls-files', '--stage']).stdout, index, 'dry-run preserves the index');
  assert.equal(runGit(root, ['status', '--porcelain', '--untracked-files=all']).stdout, '');
  assert.ok(!existsSync(path.join(root, 'docs/archive/LOG.md')));

  const real = await runCli(root, ['fold']);
  assert.equal(real.code, 0, real.err);
  assert.equal(dry.out, real.out, 'stdout stays the same commit message draft');
  assert.deepEqual(dry.err.split('\n').filter((l) => l.startsWith('  - <a id=')).map((l) => l.slice(2)), logLines(root));
  const afterLinks = read(root, 'docs/preview.md').trimEnd().split('\n');
  assert.equal(afterLinks[0], '[task](archive/LOG.md#bs-1) and [result](archive/LOG.md#bs-2).');
  assert.equal(afterLinks[1], '[directory](/docs/archive/LOG.md#bs-1) and [notes](archive/BS-1-alpha/notes.md).');
  assert.deepEqual(dry.err.split('\n').filter((l) => l.startsWith('  - [')).map((l) => l.slice(4)), beforeLinks);
  assert.deepEqual(dry.err.split('\n').filter((l) => l.startsWith('  + [')).map((l) => l.slice(4)), afterLinks);
  assert.match(dry.err, /docs\/preview\.md/);
  assert.match(dry.err, /docs\/preview\.md: archive\/BS-1-alpha\/notes\.md/);
  assert.doesNotMatch(dry.err, /\[self\]/, 'files removed by fold have no link rewrites');
});

test('fold: bulk dry-run previews link rewrites in the appended journal lines', async (t) => {
  const root = cloneProject(t, baseProject);
  closed(root, { title: 'Alpha [other](/docs/archive/BS-2-beta/task.md)' });
  closed(root, { id: 'BS-2', slug: 'beta', title: 'Beta' });
  const journal = '# Journal\n\n[other](/docs/archive/BS-2-beta/result.md)\n';
  put(root, 'docs/archive/LOG.md', journal);
  gitAll(root);
  const dry = await runCli(root, ['fold', '--dry-run']);
  assert.equal(dry.code, 0, dry.err);
  assert.equal(read(root, 'docs/archive/LOG.md'), journal);
  assert.equal(runGit(root, ['status', '--porcelain', '--untracked-files=all']).stdout, '');
  const real = await runCli(root, ['fold']);
  assert.equal(real.code, 0, real.err);
  assert.equal(dry.out, real.out);
  const lines = logLines(root);
  assert.match(lines[0], /Alpha \[other\]\(\/docs\/archive\/LOG\.md#bs-2\)$/);
  assert.deepEqual(dry.err.split('\n').filter((l) => l.startsWith('  - <a id=')).map((l) => l.slice(2)), lines);
  assert.ok(dry.err.includes(`  + ${lines[0]}\n`), 'the rewrite of the appended line is previewed');
  assert.match(dry.err, /  - \[other\]\(\/docs\/archive\/BS-2-beta\/result\.md\)/);
  assert.match(dry.err, /  \+ \[other\]\(\/docs\/archive\/LOG\.md#bs-2\)/);
});

// Windows directory symlinks may require privileges this fixture does not arrange.

test('fold: bulk dry-run skips rewrites through an alias of a removed directory (symlink)', { skip: process.platform === 'win32' }, async (t) => {
  const root = cloneProject(t, baseProject);
  closed(root);
  put(root, 'docs/archive/BS-1-alpha/notes.md', '[self](task.md)\n');
  symlinkSync(path.join(root, 'docs', 'archive'), path.join(root, 'aa-alias'));
  gitAll(root);
  const dry = await runCli(root, ['fold', '--dry-run']);
  assert.equal(dry.code, 0, dry.err);
  assert.doesNotMatch(dry.err, /\[self\]/);
  assert.equal(read(root, 'docs/archive/BS-1-alpha/notes.md'), '[self](task.md)\n');
  assert.equal(runGit(root, ['status', '--porcelain', '--untracked-files=all']).stdout, '');
  const real = await runCli(root, ['fold']);
  assert.equal(real.code, 0, real.err);
  assert.deepEqual(dry.err.split('\n').filter((l) => l.startsWith('  - <a id=')).map((l) => l.slice(2)), logLines(root));
});

// Windows file symlinks may require privileges this fixture does not arrange.

test('fold: bulk dry-run previews surviving file aliases once, matching the real changed path (symlink)', { skip: process.platform === 'win32' }, async (t) => {
  const root = cloneProject(t, baseProject);
  closed(root);
  const before = '[task](archive/BS-1-alpha/task.md)';
  put(root, 'docs/preview.md', `${before}\n`);
  symlinkSync(path.join(root, 'docs', 'preview.md'), path.join(root, 'preview-alias.md'));
  gitAll(root);
  const dry = await runCli(root, ['fold', '--dry-run']);
  assert.equal(dry.code, 0, dry.err);
  assert.equal(read(root, 'docs/preview.md'), `${before}\n`);
  assert.equal(read(root, 'preview-alias.md'), `${before}\n`);
  assert.equal(runGit(root, ['status', '--porcelain', '--untracked-files=all']).stdout, '');
  const real = await runCli(root, ['fold']);
  assert.equal(real.code, 0, real.err);
  assert.equal(dry.out, real.out);
  const previewPaths = dry.err.split('\n').filter((l) => /^ {2}(?:docs\/preview\.md|preview-alias\.md)$/.test(l)).map((l) => l.trim());
  const changedPaths = real.err.split('\n').filter((l) => /^ {4}(?:docs\/preview\.md|preview-alias\.md)$/.test(l)).map((l) => l.trim());
  assert.equal(changedPaths.length, 1, 'the real fold changes only the first path to the physical file');
  assert.deepEqual(previewPaths, changedPaths, 'preview lists exactly the paths changed by real fold');
  const after = read(root, 'docs/preview.md').trimEnd();
  assert.equal(after, '[task](archive/LOG.md#bs-1)');
  assert.equal(read(root, 'preview-alias.md'), `${after}\n`);
  assert.deepEqual(dry.err.split('\n').filter((l) => l.startsWith('  - [task]')).map((l) => l.slice(4)), [before]);
  assert.deepEqual(dry.err.split('\n').filter((l) => l.startsWith('  + [task]')).map((l) => l.slice(4)), [after]);
});

test('fold: bulk dry-run previews hardlinked files as the real sequential writes do', async (t) => {
  const root = cloneProject(t, baseProject);
  closed(root);
  const before = '[task](archive/BS-1-alpha/task.md)';
  put(root, 'docs/preview-a.md', `${before}\n`);
  linkSync(path.join(root, 'docs', 'preview-a.md'), path.join(root, 'docs', 'preview-b.md'));
  gitAll(root);
  const dry = await runCli(root, ['fold', '--dry-run']);
  assert.equal(dry.code, 0, dry.err);
  assert.equal(read(root, 'docs/preview-a.md'), `${before}\n`);
  assert.equal(read(root, 'docs/preview-b.md'), `${before}\n`);
  assert.equal(runGit(root, ['status', '--porcelain', '--untracked-files=all']).stdout, '');
  const real = await runCli(root, ['fold']);
  assert.equal(real.code, 0, real.err);
  assert.equal(dry.out, real.out);
  const previewPaths = dry.err.split('\n').filter((l) => /^ {2}docs\/preview-[ab]\.md$/.test(l)).map((l) => l.trim());
  const changedPaths = real.err.split('\n').filter((l) => /^ {4}docs\/preview-[ab]\.md$/.test(l)).map((l) => l.trim());
  assert.equal(changedPaths.length, 1);
  assert.deepEqual(previewPaths, changedPaths, 'preview follows writes to the shared inode');
  const after = read(root, 'docs/preview-a.md').trimEnd();
  assert.equal(after, '[task](archive/LOG.md#bs-1)');
  assert.equal(read(root, 'docs/preview-b.md'), `${after}\n`);
  assert.deepEqual(dry.err.split('\n').filter((l) => l.startsWith('  - [task]')).map((l) => l.slice(4)), [before]);
  assert.deepEqual(dry.err.split('\n').filter((l) => l.startsWith('  + [task]')).map((l) => l.slice(4)), [after]);
});

test('fold: bulk dry-run previews a multiline HTML href without invented or shifted lines', async (t) => {
  const root = cloneProject(t, baseProject);
  closed(root);
  const before = '# Preview\n<a href="archive/BS-1-alpha/task.md?\nq">task</a>\nunchanged tail\n';
  put(root, 'docs/preview.md', before);
  gitAll(root);
  const dry = await runCli(root, ['fold', '--dry-run']);
  assert.equal(dry.code, 0, dry.err);
  assert.equal(read(root, 'docs/preview.md'), before);
  assert.equal(runGit(root, ['status', '--porcelain', '--untracked-files=all']).stdout, '');
  const real = await runCli(root, ['fold']);
  assert.equal(real.code, 0, real.err);
  assert.equal(dry.out, real.out);
  const after = read(root, 'docs/preview.md');
  assert.equal(after, '# Preview\n<a href="archive/LOG.md#bs-1">task</a>\nunchanged tail\n');
  assert.doesNotMatch(dry.err, /^ {2}\+ undefined$/m, 'preview never invents an after-line');
  const removed = dry.err.split('\n').filter((l) => l.startsWith('  - ') && !l.startsWith('  - <a id=')).map((l) => l.slice(4));
  const added = dry.err.split('\n').filter((l) => l.startsWith('  + ')).map((l) => l.slice(4));
  assert.deepEqual(removed, ['<a href="archive/BS-1-alpha/task.md?', 'q">task</a>']);
  assert.deepEqual(added, ['<a href="archive/LOG.md#bs-1">task</a>']);
});

// Windows directory symlinks require privileges unavailable in the fixture runner.

test('fold: bulk dry-run skips files removed through a symlinked archive ancestor', { skip: process.platform === 'win32' }, async (t) => {
  const root = cloneProject(t, baseProject);
  closed(root);
  const before = '[self](/docs/archive/BS-1-alpha/task.md)\n';
  put(root, 'docs/archive/BS-1-alpha/notes.md', before);
  renameSync(path.join(root, 'docs', 'archive'), path.join(root, 'aa-archive'));
  symlinkSync('../aa-archive', path.join(root, 'docs', 'archive'));
  gitAll(root);
  const tracked = runGit(root, ['ls-files', '-z']).stdout.split('\0').filter((rel) => rel && rel !== 'docs/archive');
  const snapshot = tracked.map((rel) => read(root, rel));
  const index = runGit(root, ['ls-files', '--stage']).stdout;

  const dry = await runCli(root, ['fold', '--dry-run']);
  assert.equal(dry.code, 0, dry.err);
  assert.deepEqual(tracked.map((rel) => read(root, rel)), snapshot);
  assert.equal(runGit(root, ['ls-files', '--stage']).stdout, index);
  assert.equal(runGit(root, ['status', '--porcelain', '--untracked-files=all']).stdout, '');
  assert.ok(!existsSync(path.join(root, 'aa-archive', 'LOG.md')));

  const real = await runCli(root, ['fold']);
  assert.equal(real.code, 0, real.err);
  assert.equal(dry.out, real.out);
  assert.ok(!existsSync(path.join(root, 'aa-archive', 'BS-1-alpha')), 'the physical task directory is removed');
  assert.ok(existsSync(path.join(root, 'docs', 'archive')), 'the archive symlink survives');
  assert.doesNotMatch(real.err, /^ {4}aa-archive\/BS-1-alpha\/notes\.md$/m);
  assert.deepEqual(dry.err.split('\n').filter((l) => l.startsWith('  - <a id=')).map((l) => l.slice(2)), logLines(root));
  assert.doesNotMatch(dry.err, /\[self\]/, 'preview excludes files the real fold removes through an ancestor symlink');
});

// Windows directory symlinks require privileges unavailable in the fixture runner.

test('fold: bulk dry-run keeps rewrites in the surviving target of a task symlink', { skip: process.platform === 'win32' }, async (t) => {
  const root = cloneProject(t, baseProject);
  closed(root);
  const before = '[self](/docs/archive/BS-1-alpha/task.md)\n';
  put(root, 'docs/archive/BS-1-alpha/notes.md', before);
  renameSync(path.join(root, 'docs', 'archive', 'BS-1-alpha'), path.join(root, 'aa-task'));
  symlinkSync('../../aa-task', path.join(root, 'docs', 'archive', 'BS-1-alpha'));
  gitAll(root);
  const dry = await runCli(root, ['fold', '--dry-run']);
  assert.equal(dry.code, 0, dry.err);
  assert.equal(read(root, 'aa-task/notes.md'), before);
  assert.equal(runGit(root, ['status', '--porcelain', '--untracked-files=all']).stdout, '');

  const real = await runCli(root, ['fold']);
  assert.equal(real.code, 0, real.err);
  assert.equal(dry.out, real.out);
  assert.ok(!existsSync(path.join(root, 'docs', 'archive', 'BS-1-alpha')), 'only the task symlink is removed');
  const after = read(root, 'aa-task/notes.md');
  assert.equal(after, '[self](/docs/archive/LOG.md#bs-1)\n');
  assert.match(real.err, /^ {4}aa-task\/notes\.md$/m);
  assert.match(dry.err, /^ {2}aa-task\/notes\.md$/m);
  assert.ok(dry.err.includes(`  - ${before.trimEnd()}\n`));
  assert.ok(dry.err.includes(`  + ${after.trimEnd()}\n`));
});

test('fold: a bulk fold, --older-than selects by closing date, --dry-run writes nothing', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root, { id: 'BS-1', slug: 'alpha', title: 'Alpha', date: '2026-01-10' });
  closed(root, { id: 'BS-2', slug: 'beta', title: 'Beta', date: '2026-05-10', outcome: `${ruOutcome('rejected')}.` });
  closed(root, { id: 'BS-3', slug: 'gamma', title: 'Gamma', date: '2026-09-10', outcome: `${ruOutcome('merged', 'BS-1')}.` });
  gitAll(root);

  const dry = await runCli(root, ['fold', '--dry-run']);
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.out, ruRe('fold the archive into the journal: {entries} tasks', { entries: 3 }));
  assert.match(dry.err, new RegExp(`^ {2}${ruRe('--dry-run: {entries} tasks would be folded, nothing was written', { entries: 3 }).source}$`, 'm'));
  assert.doesNotMatch(dry.err, /⚠/, 'a dry run is a report, not a warning');
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha')), '--dry-run does not touch the directories');
  assert.ok(!existsSync(path.join(root, 'docs/archive/LOG.md')), '--dry-run does not create the journal');

  const older = await runCli(root, ['fold', '--older-than', '2026-06-01']);
  assert.equal(older.code, 0, older.err);
  // The bulk draft carries no bodies: no reason to commit it for them, they are in history.
  assert.match(older.err.trimEnd().split('\n').at(-1), new RegExp(`^ {2}${ruRe('the commit message draft is on stdout and carries no task bodies: the journal line names the revision that holds the body, and {cli} show N reads it from there').source}$`));
  assert.doesNotMatch(older.err, LOST);
  assert.ok(!existsSync(path.join(root, 'docs/archive/BS-1-alpha')));
  assert.ok(!existsSync(path.join(root, 'docs/archive/BS-2-beta')));
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-3-gamma')), 'a fresh task stays a directory');

  // The body revision: the directories are committed, so the line names a commit, not a dash.
  const lines = logLines(root);
  assert.equal(lines.length, 2);
  assert.match(lines[0], new RegExp(`^- <a id="bs-1"><\\/a>\`BS-1-alpha\` · 2026-01-10 · ${ruOutcomeWord('completed')} · \`[0-9a-f]{10}\` · Alpha$`));
  assert.match(lines[1], new RegExp(` · ${ruOutcomeWord('rejected')} · `));

  // A hybrid: folded entries and an unfolded directory live side by side, lint is green.
  const lint = await runCli(root, ['lint']);
  assert.equal(lint.code, 0, lint.err);

  const rest = await runCli(root, ['fold']);
  assert.equal(rest.code, 0, rest.err);
  assert.match(logLines(root)[2], new RegExp(` · ${ruOutcomeWord('merged', 'BS-1')} · `));

  const empty = await runCli(root, ['fold']);
  assert.equal(empty.code, 0, empty.err);
  assert.match(empty.err, ruRe('nothing to fold: the archive has no unfolded directories'));
});

test('fold: nothing to fold reports on stderr and leaves stdout, the message draft, empty', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  gitAll(root);
  for (const args of [['fold'], ['fold', '--dry-run']]) {
    const r = await runCli(root, args);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '', `${args.join(' ')}: stdout carries no report line`);
    assert.match(r.err, ruRe('nothing to fold: the archive has no unfolded directories'));
    assert.doesNotMatch(r.err, /⚠/);
  }
});

// A commit with a given date: the fold day and the revision date would coincide otherwise,
// and the check would be vacuous.
function commitOn(root, date, message) {
  runGit(root, ['add', '-A']);
  const env = { ...process.env, GIT_AUTHOR_DATE: `${date}T12:00:00`, GIT_COMMITTER_DATE: `${date}T12:00:00` };
  const r = spawnSync('git', ['-C', root, 'commit', '-qm', message], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
}

test('fold: without a date in result.md the line takes the date of the body revision’s commit, the fold day — only without a revision', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(root, '.gitignore', 'docs/archive/BS-3-gamma/\n');
  for (const [id, slug] of [['BS-1', 'alpha'], ['BS-2', 'beta'], ['BS-3', 'gamma']]) {
    put(root, `docs/archive/${id}-${slug}/task.md`, ruCard(id, slug, {}, [['context', 'text']]));
    put(root, `docs/archive/${id}-${slug}/result.md`, `${ruResultHeading(id)}\n\n${ruOutcome('completed')} without a date.\n`);
  }
  commitOn(root, '2026-02-03', 'closing');

  const older = await runCli(root, ['fold', '--older-than', '2026-03-01']);
  assert.equal(older.code, 0, older.err);
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-3-gamma')), 'without a revision the age is unknown — --older-than does not take it');
  const lines = logLines(root);
  assert.equal(lines.length, 2);
  for (const line of lines) assert.match(line, new RegExp(` · 2026-02-03 · ${ruOutcomeWord('completed')} · \`[0-9a-f]{10}\` · `));

  const beforeFold = today();
  const rest = await runCli(root, ['fold']);
  const afterFold = today();
  assert.equal(rest.code, 0, rest.err);
  const line = logLines(root)[2];
  assert.match(line, new RegExp(`^- <a id="bs-3"></a>\`BS-3-gamma\` · \\d{4}-\\d{2}-\\d{2} · ${ruOutcomeWord('completed')} · — · `));
  assert.ok([beforeFold, afterFold].includes(line.split(' · ')[1]), 'without a revision — the fold day');
});

test('fold: a bulk fold writes the lines by closing date, equal dates — by number', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root, { id: 'BS-1', slug: 'alpha', title: 'Alpha', date: '2026-05-10' });
  closed(root, { id: 'BS-2', slug: 'beta', title: 'Beta', date: '2026-01-10' });
  closed(root, { id: 'BS-3', slug: 'gamma', title: 'Gamma', date: '2026-05-10' });
  put(root, 'docs/archive/BS-4-delta/task.md', ruCard('BS-4', 'Delta', {}, [['context', 'text']]));
  put(root, 'docs/archive/BS-4-delta/result.md', `${ruResultHeading('BS-4')}\n\n${ruOutcome('completed')}, the date comes from the commit.\n`);
  commitOn(root, '2026-03-15', 'closing');

  const r = await runCli(root, ['fold']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(logLines(root).map((l) => l.match(/^- <a id="([^"]+)"><\/a>`[^`]+` · (\S+) ·/).slice(1).join(' ')), [
    'bs-2 2026-01-10', 'bs-4 2026-03-15', 'bs-1 2026-05-10', 'bs-3 2026-05-10',
  ]);
  // The draft lists the tasks in the same order as the journal.
  const listed = r.out.split('\n').filter((l) => l.startsWith('- docs/archive/')).map((l) => l.split(' ')[1]);
  assert.deepEqual(listed, ['docs/archive/BS-2-beta', 'docs/archive/BS-4-delta', 'docs/archive/BS-1-alpha', 'docs/archive/BS-3-gamma']);
});

test('fold: a body outside history — goes with the directory by default, rides in the draft with --embed-missing', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  // The body is not in history and never will be: the directory is under .gitignore, the tree
  // is clean — that is what the flag exists for. An uncommitted directory is a refusal, no drop.
  put(root, '.gitignore', 'docs/archive/BS-1-alpha/\ndocs/archive/BS-2-beta/\n');
  gitAll(root);
  closed(root, { id: 'BS-1', slug: 'alpha', title: 'Alpha' });
  assert.equal(runGit(root, ['status', '--porcelain', '--', 'docs/archive/BS-1-alpha']).stdout, '', 'the tree is clean for the directory');
  assert.equal(runGit(root, ['log', '-1', '--format=%H', '--', 'docs/archive/BS-1-alpha/task.md']).stdout.trim(), '', 'no revision holds the body');

  const dropped = await runCli(root, ['fold']);
  assert.equal(dropped.code, 0, dropped.err);
  assert.match(dropped.err, ruRe(BODY_GONE));
  assert.match(dropped.err, /--embed-missing/);
  assert.doesNotMatch(dropped.out, /task text/, 'the default does not keep the body');
  // A dropped body cannot be retrieved by anything: the last line does not promise show N for it.
  assert.match(dropped.err.trimEnd().split('\n').at(-1), new RegExp(`^ {2}${ruRe('the commit message draft is on stdout and carries no task bodies: the lines with “—” ({dropped} tasks) lost their bodies with the directories, kept neither in the draft nor in history{rest}', { dropped: 1, rest: '' }).source}$`));
  assert.doesNotMatch(dropped.err, new RegExp(`${LOST.source}|show N`), 'without --embed-missing the draft has no bodies, and the dropped one is not in history either');
  assert.match(logLines(root)[0], / · — · Alpha$/, 'such an entry has no commit');

  closed(root, { id: 'BS-2', slug: 'beta', title: 'Beta' });
  const kept = await runCli(root, ['fold', '--embed-missing']);
  assert.equal(kept.code, 0, kept.err);
  assert.doesNotMatch(kept.err, ruRe(BODY_GONE));
  assert.match(kept.out, /--- docs\/archive\/BS-2-beta\/task\.md ---/);
  assert.match(kept.out, /task text/);
  assert.match(kept.out, /--- docs\/archive\/BS-2-beta\/result\.md ---/);
  assert.match(kept.err, ruRe(LOST_MANY));

  const single = await runCli(root, ['fold', '1', '--embed-missing']);
  assert.equal(single.code, 1);
  assert.match(single.err, ruRe('--embed-missing cannot be combined with a task number: folding a single task always puts the body into the message draft'));
});

test('fold --embed-missing: an attachment outside history refuses the bulk fold before any write', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(root, '.gitignore', 'docs/archive/BS-1-alpha/\n');
  gitAll(root);
  closed(root, { id: 'BS-1', slug: 'alpha', title: 'Alpha' });
  put(root, 'docs/archive/BS-1-alpha/scan.png', 'png bytes\n');
  const r = await runCli(root, ['fold', '--embed-missing']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, unsavedRe('docs/archive/BS-1-alpha/scan.png'));
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha/scan.png')), 'the attachment stays on disk');
  assert.ok(!existsSync(path.join(root, 'docs/archive/LOG.md')), 'the refusal writes no journal');
});

test('show N: bodies embedded by bulk fold --embed-missing are found in the commit body, each task printing only its own sections', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(root, '.gitignore', 'docs/archive/BS-1-alpha/\ndocs/archive/BS-2-beta/\n');
  gitAll(root);
  closed(root, { id: 'BS-1', slug: 'alpha', title: 'Alpha' });
  closed(root, { id: 'BS-2', slug: 'beta', title: 'Beta' });
  // A worker commit named after the task holds no body and must not stand in for the fold commit.
  put(root, 'docs/notes.md', 'work\n');
  gitAll(root, 'BS-1: worker commit without the body');
  const folded = await runCli(root, ['fold', '--embed-missing']);
  assert.equal(folded.code, 0, folded.err);
  assert.match(logLines(root)[0], / · — · Alpha$/, 'fixture: the body lives only in the message');
  assert.match(folded.out.split('\n\n')[1], /BS-1, BS-2/, 'the intro names the lines without a revision');
  const draft = path.join(root, '.git', 'BACKSLOP_DRAFT');
  writeFileSync(draft, folded.out);
  runGit(root, ['add', '-A']);
  runGit(root, ['commit', '-q', '-F', draft]);

  const one = await runCli(root, ['show', '1']);
  assert.equal(one.code, 0, one.err);
  assert.match(one.err, new RegExp(`^ {2}${ruRe(NO_BODY_FILE).source}`, 'm'));
  assert.doesNotMatch(one.err, /⚠/, 'reading the body from the message is the normal route');
  assert.match(one.out, /^--- docs\/archive\/BS-1-alpha\/task\.md ---$/m);
  assert.match(one.out, /^# BS-1 · Alpha$/m);
  assert.match(one.out, /^--- docs\/archive\/BS-1-alpha\/result\.md ---$/m);
  assert.doesNotMatch(one.out, new RegExp(`BS-2|worker commit|${ruHeadRe('fold the archive into the journal: {entries} tasks').source}`), 'only the task\'s own sections are printed');
  const two = await runCli(root, ['show', '2']);
  assert.equal(two.code, 0, two.err);
  assert.match(two.out, /^# BS-2 · Beta$/m);
  assert.match(two.out, /^--- docs\/archive\/BS-2-beta\/result\.md ---$/m);
  assert.doesNotMatch(two.out, /BS-1/, 'only the task\'s own sections are printed');
});

test('fold: a dropped body and a body in history in one fold — the last line names both cases', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(root, '.gitignore', 'docs/archive/BS-1-alpha/\n');
  closed(root, { id: 'BS-2', slug: 'beta', title: 'Beta' });
  gitAll(root);
  closed(root, { id: 'BS-1', slug: 'alpha', title: 'Alpha' });
  const r = await runCli(root, ['fold']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.err.trimEnd().split('\n').at(-1), new RegExp(`^ {2}${ruRe('the commit message draft is on stdout and carries no task bodies: the lines with “—” ({dropped} tasks) lost their bodies with the directories, kept neither in the draft nor in history{rest}', { dropped: 1, rest: ru('; for lines with a revision {cli} show N reads the body', { cli: ANY }) }).source}$`));
});

test('fold: the bulk draft intro names the lines without a revision instead of claiming every body is in history', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root, { id: 'BS-1', slug: 'alpha', title: 'Alpha' });
  gitAll(root);
  put(root, '.git/info/exclude', 'docs/archive/BS-5-delta/\n');
  closed(root, { id: 'BS-5', slug: 'delta', title: 'Delta' });
  const r = await runCli(root, ['fold']);
  assert.equal(r.code, 0, r.err);
  assert.match(logLines(root)[1], / · — · Delta$/, 'fixture: the excluded directory gets no revision');
  assert.doesNotMatch(r.out, ruRe('Task directories leave the tree; numbers and outcomes remain as journal lines. A task body sits in history — its journal line names the revision that {cli} show N reads it from.'), 'the draft claims no body in history for every line');
  const intro = r.out.split('\n\n')[1];
  assert.match(intro, ruRe('Task directories leave the tree; numbers and outcomes remain as journal lines. A line with a revision names the commit that {cli} show N reads the body from; the lines with “—” ({bare}) have none: {bodies}.', { bare: 'BS-5' }), 'the intro names the line without a revision');
  assert.match(intro, ruRe('their bodies left with the directories and are kept neither in this message nor in history'));
});

// An empty body revision comes for four reasons, and the owner chose the default "delete" for
// only one — a proven absence of the body. "Could not look into history" is not it.

test('fold: a bulk fold refuses an uncommitted directory and a project without git, it does not delete', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  gitAll(root);
  // A move from the docs: archive N moved, the approver wrote result.md and did not commit.
  put(root, 'docs/backlog/active/BS-1-alpha.md', activeAlpha());
  gitAll(root, 'alpha taken');
  assert.equal((await runCli(root, ['archive', '1'])).code, 0);
  put(root, 'docs/archive/BS-1-alpha/result.md', ruResult('BS-1', '2026-09-03', completed('Summary.')));

  const dirty = await runCli(root, ['fold']);
  assert.equal(dirty.code, 1, dirty.out);
  assert.match(dirty.err, ruRe(NOT_COMMITTED));
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha/result.md')), 'the refusal does not touch the directory');
  assert.ok(!existsSync(path.join(root, 'docs/archive/LOG.md')), 'the refusal does not create the journal');
  // The same task folds alone: the body goes to the message draft.
  const single = await runCli(root, ['fold', '1']);
  assert.equal(single.code, 0, single.err);
  assert.match(single.out, /task text/);

  // A project without git is not touched by a bulk fold at all: it prints no bodies, and
  // nothing backs up the deletion.
  const bare = makeProject(t, { lang: 'ru', git: false });
  put(bare, 'docs/reference/README.md', '# Reference\n');
  closed(bare, { id: 'BS-1', slug: 'alpha', title: 'Alpha' });
  const nogit = await runCli(bare, ['fold']);
  assert.equal(nogit.code, 1, nogit.out);
  assert.match(nogit.err, NO_REPO);
  assert.ok(existsSync(path.join(bare, 'docs/archive/BS-1-alpha/task.md')), 'the directory is in place');
  // Alone — it folds: the body is printed whole.
  const one = await runCli(bare, ['fold', '1']);
  assert.equal(one.code, 0, one.err);
  assert.match(one.out, /task text/);
});

test('fold: the line’s revision is the last commit that touched the directory: show N prints a result.md written after archiving', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(root, 'docs/backlog/active/BS-1-alpha.md', activeAlpha());
  gitAll(root, 'alpha taken');
  assert.equal((await runCli(root, ['archive', '1'])).code, 0);
  put(root, 'docs/archive/BS-1-alpha/result.md', ruResult('BS-1', '2026-09-03', completed('Draft summary.')));
  gitAll(root, 'archiving alpha');
  put(root, 'docs/archive/BS-1-alpha/result.md', ruResult('BS-1', '2026-09-03', completed('Summary after review.')));
  gitAll(root, 'alpha summary after review');
  const reviewed = runGit(root, ['rev-parse', 'HEAD']).stdout.trim();
  // No result at all in the commit that last touched the definition.
  put(root, 'docs/archive/BS-2-beta/task.md', ruCard('BS-2', 'Beta', { area: REF_AREA }, [['context', 'beta definition']]));
  gitAll(root, 'beta definition only');
  put(root, 'docs/archive/BS-2-beta/result.md', ruResult('BS-2', '2026-09-04', completed('Beta summary.')));
  gitAll(root, 'beta summary');
  const late = runGit(root, ['rev-parse', 'HEAD']).stdout.trim();

  const r = await runCli(root, ['fold']);
  assert.equal(r.code, 0, r.err);
  const lines = logLines(root);
  assert.match(lines[0], new RegExp(` · \`${reviewed.slice(0, 10)}\` · Alpha$`));
  assert.match(lines[1], new RegExp(` · \`${late.slice(0, 10)}\` · Beta$`));
  gitAll(root, 'archive fold');

  const alpha = await runCli(root, ['show', '1']);
  assert.equal(alpha.code, 0, alpha.err);
  assert.match(alpha.out, /Summary after review/);
  assert.doesNotMatch(alpha.out, /Draft summary/);
  const beta = await runCli(root, ['show', '2']);
  assert.equal(beta.code, 0, beta.err);
  assert.match(beta.out, /--- docs\/archive\/BS-2-beta\/result\.md ---/);
  assert.match(beta.out, /Beta summary/);
});

// An edit that `git status` does not see: the directory is clean by status,
// but on disk it is not what the revision holds.

test('fold: a directory file differs from the revision under a clean git status — bulk refuses with the file name, single carries the body into the draft', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root);
  gitAll(root);
  put(root, 'docs/archive/BS-1-alpha/result.md', ruResult('BS-1', '2026-09-03', completed('An edit past the index.')));
  runGit(root, ['update-index', '--assume-unchanged', 'docs/archive/BS-1-alpha/result.md']);
  assert.equal(runGit(root, ['status', '--porcelain']).stdout, '', 'git status does not see the edit');

  const bulk = await runCli(root, ['fold']);
  assert.equal(bulk.code, 1, bulk.out);
  assert.match(bulk.err, differsRe('docs/archive/BS-1-alpha/result.md'));
  assert.match(bulk.err, /\(assume-unchanged\)/, 'the index flag git reports is named');
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha/result.md')), 'the refusal does not touch the directory');
  assert.ok(!existsSync(path.join(root, 'docs/archive/LOG.md')), 'the refusal does not create the journal');

  const single = await runCli(root, ['fold', '1']);
  assert.equal(single.code, 0, single.err);
  assert.match(logLines(root)[0], / · — · Alpha$/, 'a revision that promises another text does not go into the line');
  assert.match(single.out, /An edit past the index/);
});

test('fold: a working tree with CRLF over an LF blob (core.autocrlf) — not a mismatch, the line gets a revision', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root);
  gitAll(root);
  runGit(root, ['config', 'core.autocrlf', 'true']);
  rmSync(path.join(root, 'docs/archive/BS-1-alpha'), { recursive: true, force: true });
  runGit(root, ['checkout', '--', 'docs/archive/BS-1-alpha']);
  assert.match(read(root, 'docs/archive/BS-1-alpha/result.md'), /\r\n/, 'the fixture gives CRLF on disk');
  assert.equal(runGit(root, ['status', '--porcelain']).stdout, '');

  const r = await runCli(root, ['fold']);
  assert.equal(r.code, 0, r.err);
  assert.match(logLines(root)[0], / · `[0-9a-f]{10}` · Alpha$/);
});

test('fold: CRLF blobs that git calls clean under core.autocrlf get the revision instead of a refusal', async (t) => {
  for (const mode of ['true', 'input']) {
    const root = cloneProject(t, baseProject);
    put(root, 'docs/reference/README.md', '# Reference\n');
    runGit(root, ['config', 'core.autocrlf', 'false']);
    closed(root);
    for (const name of ['task.md', 'result.md']) {
      const file = `docs/archive/BS-1-alpha/${name}`;
      put(root, file, read(root, file).replaceAll('\n', '\r\n'));
    }
    gitAll(root);
    runGit(root, ['config', 'core.autocrlf', mode]);
    assert.equal(runGit(root, ['status', '--porcelain', '--', 'docs/archive/BS-1-alpha']).stdout, '', `${mode}: git calls the directory clean`);

    const r = await runCli(root, ['fold']);
    assert.equal(r.code, 0, `${mode}: ${r.err}`);
    assert.match(logLines(root)[0], / · `[0-9a-f]{10}` · Alpha$/, `${mode}: the line carries the revision`);
  }
});

test('fold: a mismatch git confirms without an index flag names line-ending normalisation, not assume-unchanged', { skip: process.platform === 'win32' }, async (t) => {
  const root = cloneProject(t, baseProject);
  const shim = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-git-shim-')));
  t.after(() => cleanup(shim));
  put(root, 'docs/reference/README.md', '# Reference\n');
  runGit(root, ['config', 'core.autocrlf', 'false']);
  closed(root);
  const file = 'docs/archive/BS-1-alpha/result.md';
  put(root, file, read(root, file).replaceAll('\n', '\r\n'));
  gitAll(root);
  runGit(root, ['config', 'core.autocrlf', 'true']);
  // git's second opinion, `git diff --quiet`, reports a difference: the mismatch is real.
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(path.join(shim, 'git'), `#!/bin/sh\n[ "$3" = "diff" ] && exit 1\nexec "${real}" "$@"\n`, { mode: 0o755 });

  const r = await runCli(root, ['fold'], { env: { PATH: `${shim}${path.delimiter}${process.env.PATH}` } });
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, differsRe('docs/archive/BS-1-alpha/result.md'));
  assert.doesNotMatch(r.err, /assume-unchanged|skip-worktree/, 'no index flag is set, so none is named');
  assert.match(r.err, /git add --renormalize docs\/archive\/BS-1-alpha/);
  assert.ok(!existsSync(path.join(root, 'docs/archive/LOG.md')), 'the refusal writes no journal');

  // git reads core.autocrlf as a boolean too: `yes` wins over an `input` in a lower scope.
  runGit(root, ['config', 'core.autocrlf', 'yes']);
  writeFileSync(path.join(shim, 'global.gitconfig'), '[core]\n\tautocrlf = input\n');
  const yes = await runCli(root, ['fold'], { env: { PATH: `${shim}${path.delimiter}${process.env.PATH}`, GIT_CONFIG_GLOBAL: path.join(shim, 'global.gitconfig') } });
  assert.equal(yes.code, 1, yes.out);
  assert.match(yes.err, /git add --renormalize docs\/archive\/BS-1-alpha/, 'core.autocrlf=yes names the remedy');
});

test('fold: an uncommitted result.md under status.showUntrackedFiles=no — a "directory not committed" refusal, not a drop', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(root, 'docs/archive/BS-1-alpha/task.md', ruCard('BS-1', 'Alpha', { area: REF_AREA }, [['context', 'task text']]));
  gitAll(root);
  runGit(root, ['config', 'status.showUntrackedFiles', 'no']);
  put(root, 'docs/archive/BS-1-alpha/result.md', ruResult('BS-1', '2026-09-03', completed('A summary outside history.')));
  assert.equal(runGit(root, ['status', '--porcelain']).stdout, '', 'a plain git status does not show the new file');

  const r = await runCli(root, ['fold']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, ruRe(NOT_COMMITTED));
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha/result.md')), 'the refusal does not touch the directory');
});

test('fold: a directory file that git hash-object cannot read — the refusal names the cause, not a mismatch', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root);
  put(root, 'docs/archive/BS-1-alpha/notes.txt', 'attachment\n');
  gitAll(root);
  runGit(root, ['update-index', '--assume-unchanged', 'docs/archive/BS-1-alpha/notes.txt']);
  rmSync(path.join(root, 'docs/archive/BS-1-alpha/notes.txt'));
  assert.equal(runGit(root, ['status', '--porcelain']).stdout, '', 'git status does not see the deletion');

  const r = await runCli(root, ['fold']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, HASH_OBJECT_FAILED);
  assert.doesNotMatch(r.err, DIFFERS_ANY);
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha/result.md')), 'the refusal does not touch the directory');
});

test('fold: the numbers of the folded are taken — new and new --parent do not reuse them, lint is quiet about the mention', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root, { id: 'BS-7', slug: 'seven', title: 'Seven' });
  gitAll(root);
  assert.equal((await runCli(root, ['fold', '7'])).code, 0);

  const next = await runCli(root, ['new', 'eight', '--queue']);
  assert.equal(next.code, 0, next.err);
  assert.match(next.out, /BS-8: /);

  const child = await runCli(root, ['new', 'finding', '--parent', '7']);
  assert.equal(child.code, 0, child.err);
  assert.match(child.out, /BS-7\.1: /);

  put(root, 'docs/ROADMAP.md', '# Roadmap\n\nBS-7 is closed, BS-8 is live.\n');
  put(root, 'docs/backlog/queue/BS-8-eight.md', read(root, 'docs/backlog/queue/BS-8-eight.md').replace(AREA_STUB, 'Reference'));
  const lint = await runCli(root, ['lint']);
  assert.doesNotMatch(lint.err, new RegExp(`${ruHeadRe('mentions {id}, but no task file exists in statuses or archive').source}BS-7`));
});

test('fold: a batch goes with its minor entries, the archive count does not count them', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root, { id: 'BS-1', slug: 'batch', title: 'Batch' });
  put(root, 'docs/archive/BS-1-batch/minor/BS-1.1-finding.md', ruCard('BS-1.1', 'Finding', { cost: 'minor' }));
  gitAll(root);

  const r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 0, r.err);
  const lines = logLines(root);
  assert.equal(lines.length, 2);
  assert.match(lines[1], new RegExp(`^- <a id="bs-1\\.1"><\\/a>\`BS-1\\.1-finding\` · 2026-09-03 · ${ruOutcomeWord('batched', 'BS-1')} · `));
  assert.match(r.out, /--- docs\/archive\/BS-1-batch\/minor\/BS-1\.1-finding\.md ---/);

  const status = JSON.parse((await runCli(root, ['status', '--json'])).out);
  assert.equal(status.archive, 1, 'a batch entry does not count as a closed task');
  assert.equal((await runCli(root, ['lint'])).code, 0);
});

test('fold: the numbers of folded tasks of a foreign worktree and a foreign branch are taken', async (t) => {
  const root = cloneProject(t, baseProject);
  const wt = path.join(mkdtempSync(path.join(os.tmpdir(), 'backslop-wt-')), 'worker');
  t.after(() => cleanup(path.dirname(wt)));
  const git = (...args) => runGit(root, args);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root, { id: 'BS-1', slug: 'alpha', title: 'Alpha' });
  gitAll(root);
  git('worktree', 'add', '-q', wt, '-b', 'worker');
  // The fold runs in a foreign worktree, not committed yet — the number is counted from disk.
  assert.equal((await runCli(wt, ['fold', '1'])).code, 0);
  closed(wt, { id: 'BS-3', slug: 'three', title: 'Three' });
  assert.equal((await runCli(wt, ['fold', '3'])).code, 0);
  let r = await runCli(root, ['new', 'b']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /BS-4: /, 'BS-3 is taken by the uncommitted journal line in the worktree');
  assert.match(r.out, new RegExp(`${escapeRe(taken('BS-3', 'worktree '))}.+[\\\\/]worker \\(worker\\)$`, 'm'));

  // The worktree is removed, the branch with the folded BS-2 stays — counted from its tree.
  runGit(wt, ['add', '-A']);
  runGit(wt, ['commit', '-qm', 'worker: the fold and the second task']);
  closed(wt, { id: 'BS-5', slug: 'five', title: 'Five' });
  assert.equal((await runCli(wt, ['fold', '5'])).code, 0);
  runGit(wt, ['add', '-A']);
  runGit(wt, ['commit', '-qm', 'worker: the fifth']);
  git('worktree', 'remove', '--force', wt);
  r = await runCli(root, ['new', 'c']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /BS-6: /, 'BS-5 is taken by a journal line on the branch worker');
  assert.match(r.out, new RegExp(escapeRe(taken('BS-5', ru('branch {branch}', { branch: 'worker' })))));
});

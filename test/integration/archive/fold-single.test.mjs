import { before, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TOOL_VERSION } from '../../../dist/lib/version.js';
import { git, gitCause } from '../../../dist/lib/util.js';
import { canSymlink, cleanup, cloneProject, gitAll, makeProject, put, read, runGit } from '../../support/project.mjs';
import { runCli } from '../../support/cli.mjs';
import {
  ANY, SECTION, KILLED, escapeRe, ru, ruCard, ruHeadRe, ruOutcome, ruOutcomeWord, ruRe,
  ruResult, ruResultHeading, resultTemplateParagraphs,
} from '../../support/i18n.mjs';

let baseProject;
before((t) => {
  baseProject = makeProject(t, { lang: 'ru' });
});

const REF_AREA = '[x](../../reference/README.md)';
const ANCHOR = SECTION.context.toLowerCase();
const RESULT_BODY = 'One-line summary.';
const SUMMARY = 'folded tasks {entries}, lines appended to {log} {lines}, files with updated links {changed}, links into the folded left unrewritten {missed}';
const KEPT = 'the commit message draft is on stdout; committing it is optional: the body is already in history — the revision is recorded in the journal line, and {cli} show {id} reads it from there. A squash or reset --soft across that revision drops it, and then without the draft the task body is lost. {note}';
const LOST_ONE = 'the commit message draft is on stdout: commit the fold together with it, otherwise the task body is lost. {note}';
const NO_BODY_FILE = 'no body file in {rev} — printing the commit message: the fold draft keeps the body there, and this task\'s sections are taken from it';
const BODY_HEAD = '{id}: the body does not open with “# {id} · …” — the message holds no body, or git\'s cleanup (commit.cleanup=strip) took its headings; printed as found';
const ALREADY_FOLDED = '{id} is already folded into the journal: {rel}';
const UNSAVED = '{dirRel}: attachments are not saved in git history, and folding would delete them with the directory: {unsaved}. Commit the attachments first or move them out of the directory and link them from result.md, then fold again';
const unsavedRe = (file) => ruRe(UNSAVED, { unsaved: `${ANY}${file}${ANY}` });
const BROKEN = ruHeadRe('broken link {href} (line {line})').source;
const activeAlpha = () => ruCard('BS-1', 'Alpha', { area: REF_AREA, taken: '2026-09-01' }, [['context', 'task text']]);
const completed = (summary) => `${ruOutcome('completed')}. ${summary}`;

function closed(root, { id = 'BS-1', slug = 'alpha', title = 'Alpha', date = '2026-09-03', outcome = `${ruOutcome('completed')}.` } = {}) {
  put(root, `docs/archive/${id}-${slug}/task.md`, ruCard(id, title, { area: REF_AREA }, [['context', 'task text']]));
  put(root, `docs/archive/${id}-${slug}/result.md`, ruResult(id, date, `${outcome} ${RESULT_BODY}`));
}

function logLines(root) {
  return read(root, 'docs/archive/LOG.md').split('\n').filter((l) => l.startsWith('- <a id='));
}

test('fold leaves incoming links through an external symlink untouched', { skip: !canSymlink() }, async (t) => {
  const root = cloneProject(t, baseProject);
  const peer = mkdtempSync(path.join(path.dirname(root), 'peer-'));
  t.after(() => cleanup(peer));
  closed(root);
  const link = '[task](docs/archive/BS-1-alpha/task.md)\n';
  put(peer, 'external.md', link);
  symlinkSync(path.relative(root, path.join(peer, 'external.md')), path.join(root, 'external.md'));
  put(root, 'README.md', link);
  gitAll(root);

  const r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 0, r.err);
  assert.equal(read(root, 'README.md'), '[task](docs/archive/LOG.md#bs-1)\n');
  assert.equal(read(peer, 'external.md'), link);
});

test('fold N: the directory goes, the journal line is in place, the neighbour’s link leads to the anchor', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root);
  put(root, 'docs/ROADMAP.md', `# Roadmap\n\nSee [BS-1](archive/BS-1-alpha/task.md#${ANCHOR}) and [summary](archive/BS-1-alpha/result.md).\n`);
  put(root, 'README.md', 'Root: [BS-1](docs/archive/BS-1-alpha/task.md)\n');
  gitAll(root);

  const r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 0, r.err);
  assert.ok(!existsSync(path.join(root, 'docs/archive/BS-1-alpha')), 'the task directory is gone');

  assert.equal(logLines(root).length, 1);
  assert.match(logLines(root)[0], new RegExp(`^- <a id="bs-1"><\\/a>\`BS-1-alpha\` · 2026-09-03 · ${ruOutcomeWord('completed')} · \`[0-9a-f]{10}\` · Alpha$`));

  // The anchor of the vanished file is replaced whole: `#<heading>` means nothing in the journal.
  assert.match(read(root, 'docs/ROADMAP.md'), /\[BS-1\]\(archive\/LOG\.md#bs-1\)/);
  assert.match(read(root, 'docs/ROADMAP.md'), /\[summary\]\(archive\/LOG\.md#bs-1\)/);
  assert.match(read(root, 'README.md'), /\(docs\/archive\/LOG\.md#bs-1\)/);

  // The draft is whole on stdout, the diagnostics on stderr: `fold N | git commit -F -` must
  // get a message without the report lines.
  assert.match(r.out, /^BS-1: Alpha\n/);
  assert.match(r.out, /--- docs\/archive\/BS-1-alpha\/task\.md ---/);
  assert.match(r.out, /--- docs\/archive\/BS-1-alpha\/result\.md ---/);
  assert.match(r.out, /task text/);
  assert.match(r.out, /One-line summary/);
  assert.doesNotMatch(r.out, ruHeadRe(SUMMARY));
  assert.match(r.err, ruRe(SUMMARY, { entries: 1 }));
  assert.doesNotMatch(r.err, /⚠/, 'a successful fold is a report, not a warning');
  assert.match(r.err, /^ {4}docs\/ROADMAP\.md$/m);
});

test('fold N: a rooted link and a directory with a slash lead to the anchor, a link past the body is named in the summary', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root);
  put(root, 'docs/archive/BS-1-alpha/notes.md', '# Notes\n');
  put(root, 'docs/ROADMAP.md', `# Roadmap\n\nRoot: [BS-1](/docs/archive/BS-1-alpha/task.md#${ANCHOR}), directory: [alpha](archive/BS-1-alpha/), notes: [n](archive/BS-1-alpha/notes.md).\n`);
  gitAll(root);

  const r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 0, r.err);
  const roadmap = read(root, 'docs/ROADMAP.md');
  assert.match(roadmap, /\[BS-1\]\(\/docs\/archive\/LOG\.md#bs-1\)/, 'the rooted link stayed rooted');
  assert.match(roadmap, /\[alpha\]\(archive\/LOG\.md#bs-1\)/);
  assert.match(r.err, new RegExp(`${ruRe(SUMMARY, { changed: 1, missed: 1 }).source}\\n`));
  assert.match(r.err, ruRe('these links lead into a folded directory past task.md, result.md and batch entries — there is nothing to point them at; fix them by hand'));
  assert.match(r.err, / {2}docs\/ROADMAP\.md: archive\/BS-1-alpha\/notes\.md\n/);

  // The named link is the only broken one: gate 1 sees it, the rewritten ones it does not.
  const lint = await runCli(root, ['lint']);
  assert.match(lint.err, new RegExp(`${BROKEN}archive\\/BS-1-alpha\\/notes\\.md`));
  assert.doesNotMatch(lint.err, new RegExp(`${BROKEN}\\/docs\\/archive\\/BS-1-alpha|${BROKEN}archive\\/BS-1-alpha\\/[\\s)]`));
});

test('fold N: HTML, badge destinations and contained definitions point at the journal line', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root);
  put(root, 'ROADMAP.md', [
    '# Roadmap',
    '',
    `<a href="docs/archive/BS-1-alpha/task.md#${ANCHOR}">alpha</a>`,
    `[![inner](docs/archive/BS-1-alpha/task.md#${ANCHOR})](docs/archive/BS-1-alpha/task.md#${ANCHOR})`,
    'See [quoted][q] and [listed][l].',
    '',
    `> [q]: docs/archive/BS-1-alpha/task.md#${ANCHOR}`,
    `- [l]: docs/archive/BS-1-alpha/task.md#${ANCHOR}`,
    '',
  ].join('\n'));
  gitAll(root);

  const r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 0, r.err);
  assert.equal(read(root, 'ROADMAP.md'), [
    '# Roadmap',
    '',
    '<a href="docs/archive/LOG.md#bs-1">alpha</a>',
    '[![inner](docs/archive/LOG.md#bs-1)](docs/archive/LOG.md#bs-1)',
    'See [quoted][q] and [listed][l].',
    '',
    '> [q]: docs/archive/LOG.md#bs-1',
    '- [l]: docs/archive/LOG.md#bs-1',
    '',
  ].join('\n'));
  const lint = await runCli(root, ['lint']);
  assert.equal(lint.code, 0, lint.err);
});

test('fold N: a body with a revision — the draft is optional, show N finds the body; without a revision — it is required', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root);
  gitAll(root);
  const kept = await runCli(root, ['fold', '1']);
  assert.equal(kept.code, 0, kept.err);
  assert.match(logLines(root)[0], / · `[0-9a-f]{10}` · Alpha$/, 'the fixture gives exactly a line with a revision');
  assert.match(kept.err, ruRe(KEPT));
  assert.match(kept.err, ruRe(KEPT, { id: 'BS-1' }));
  assert.doesNotMatch(kept.err, ruRe(LOST_ONE));
  // The draft intro says the same as stderr: with a revision the draft is a copy.
  assert.match(kept.out, new RegExp(`^${ruRe('Folded into the {anchor} line. The task body is below as a copy: the journal line names revision {rev}, and {cli} show {id} reads it from there.', { anchor: 'docs/archive/LOG.md#bs-1', id: 'BS-1' }).source}$`, 'm'));
  assert.doesNotMatch(kept.out, ruRe('Folded into the {anchor} line. The task body is below: it is no longer in the tree, and this message is its only storage.'));
  // The card’s measurement: the fold is committed without the draft, and the body is still found.
  gitAll(root, 'a fold without the draft');
  const shown = await runCli(root, ['show', '1']);
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, /task text/);
  assert.match(shown.out, /One-line summary/);

  // The acceptance move: archive N and result.md without a commit — no revision,
  // the draft is the only storage.
  put(root, 'docs/backlog/active/BS-2-beta.md', ruCard('BS-2', 'Beta', { area: REF_AREA, taken: '2026-09-01' }, [['context', 'beta text']]));
  gitAll(root, 'beta taken');
  assert.equal((await runCli(root, ['archive', '2'])).code, 0);
  put(root, 'docs/archive/BS-2-beta/result.md', ruResult('BS-2', '2026-09-04', completed('Beta summary.')));
  const draftOnly = await runCli(root, ['fold', '2']);
  assert.equal(draftOnly.code, 0, draftOnly.err);
  assert.match(logLines(root)[1], / · — · Beta$/, 'the fixture gives exactly a line without a revision');
  assert.match(draftOnly.err, ruRe(LOST_ONE));
  assert.doesNotMatch(draftOnly.err, ruRe(KEPT));
  assert.match(draftOnly.out, new RegExp(`^${ruRe('Folded into the {anchor} line. The task body is below: it is no longer in the tree, and this message is its only storage.', { anchor: 'docs/archive/LOG.md#bs-2' }).source}$`, 'm'));
});

test('fold N: refusals — an empty result.md, a task outside the archive, an already folded task', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root);
  put(root, 'docs/backlog/queue/BS-2-live.md', ruCard('BS-2', 'Live', { order: 10 }));
  gitAll(root);

  put(root, 'docs/archive/BS-1-alpha/result.md', '');
  let r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('{dirRel}/result.md is empty: folding carries the body into git, and an empty result goes with it'));
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha')), 'the refusal does not touch the directory');
  assert.ok(!existsSync(path.join(root, 'docs/archive/LOG.md')), 'the refusal does not create the journal');

  r = await runCli(root, ['fold', '2']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('{id} sits in {status}/ — folding closes an archived task: run {cli} archive {id} first', { status: 'queue' }));

  r = await runCli(root, ['fold', '42']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('task {id} was not found in any status directory or the archive'));

  closed(root);
  assert.equal((await runCli(root, ['fold', '1'])).code, 0);
  r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe(ALREADY_FOLDED));
});

test('fold N: a result.md template stub refuses as a paragraph, one shown in code does not', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root);
  gitAll(root);
  for (const lang of ['ru', 'en']) {
    for (const p of resultTemplateParagraphs(lang, { id: 'BS-1', date: '2026-09-03' })) {
      put(root, 'docs/archive/BS-1-alpha/result.md', `${ruResultHeading('BS-1')}\n\n${p}\n`);
      const r = await runCli(root, ['fold', '1']);
      assert.equal(r.code, 1, `${lang}: ${p}`);
      assert.match(r.err, ruRe('{dirRel}/result.md is still a stub: it contains [TODO] — write the outcome and the verification'));
    }
  }
  put(root, 'docs/archive/BS-1-alpha/result.md', ruResult('BS-1', '2026-09-03', `${ruOutcome('completed')}: \`[TODO: outcome]\` in prose — a story about a stub.`));
  const r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 0, r.err);
  assert.ok(!existsSync(path.join(root, 'docs/archive/BS-1-alpha')), 'folded');
});

test('fold N: archive N of the same task after the fold refuses, it does not create a second directory', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root);
  gitAll(root);
  assert.equal((await runCli(root, ['fold', '1'])).code, 0);
  const r = await runCli(root, ['archive', '1']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe(ALREADY_FOLDED));
});

// The attachment branch of the acceptance recipe: squash with the directory, fold, commit.

test('acceptance recipe, attachment branch: the line names the squash commit that keeps the attachment', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  gitAll(root, 'base');
  const base = runGit(root, ['rev-parse', 'HEAD']).stdout.trim();
  put(root, 'docs/backlog/active/BS-1-alpha.md', activeAlpha());
  gitAll(root, 'BS-1: work');
  assert.equal((await runCli(root, ['archive', '1'])).code, 0);
  put(root, 'docs/archive/BS-1-alpha/result.md', ruResult('BS-1', '2026-09-03', completed('Summary.')));
  put(root, 'docs/archive/BS-1-alpha/measurements.md', 'p95 = 12 ms\n');
  runGit(root, ['add', '-A']);
  runGit(root, ['reset', '--soft', base]);
  runGit(root, ['commit', '-qm', 'BS-1: alpha']);
  const squash = runGit(root, ['rev-parse', 'HEAD']).stdout.trim();

  const folded = await runCli(root, ['fold', '1']);
  assert.equal(folded.code, 0, folded.err);
  assert.match(logLines(root)[0], new RegExp(` · \`${squash.slice(0, 10)}\` · Alpha$`), 'the line names the squash commit');
  assert.equal(runGit(root, ['show', `${squash}:docs/archive/BS-1-alpha/measurements.md`]).stdout, 'p95 = 12 ms\n');
  runGit(root, ['add', '-A']);
  runGit(root, ['commit', '-qm', 'BS-1: fold']);
  assert.ok(!existsSync(path.join(root, 'docs/archive/BS-1-alpha')), 'the directory left the tree');
  const shown = await runCli(root, ['show', '1']);
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, /task text/);
  assert.match(shown.out, /^docs\/archive\/BS-1-alpha\/measurements\.md$/m);
});

test('fold N: an unsaved attachment refuses the fold and stays on disk; committed, show N lists it by path', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(root, 'docs/backlog/active/BS-1-alpha.md', activeAlpha());
  gitAll(root, 'alpha taken');
  assert.equal((await runCli(root, ['archive', '1'])).code, 0);
  put(root, 'docs/archive/BS-1-alpha/result.md', ruResult('BS-1', '2026-09-03', completed('Summary.')));
  put(root, 'docs/archive/BS-1-alpha/measurements.md', 'p95 = 12 ms\n');
  put(root, 'docs/archive/BS-1-alpha/img/diagram.svg', '<svg/>\n');

  const refused = await runCli(root, ['fold', '1']);
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.err, ruRe(UNSAVED));
  assert.match(refused.err, /docs\/archive\/BS-1-alpha\/measurements\.md/);
  assert.match(refused.err, /docs\/archive\/BS-1-alpha\/img\/diagram\.svg/);
  assert.equal(refused.out, '', 'no draft is printed before the refusal');
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha/measurements.md')), 'the attachment stays on disk');
  assert.ok(!existsSync(path.join(root, 'docs/archive/LOG.md')), 'the refusal writes no journal');

  gitAll(root, 'alpha closed with attachments');
  const folded = await runCli(root, ['fold', '1']);
  assert.equal(folded.code, 0, folded.err);
  assert.match(logLines(root)[0], / · `[0-9a-f]{10}` · Alpha$/, 'fixture: the line names a revision');
  gitAll(root, 'fold');
  const shown = await runCli(root, ['show', '1']);
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, /task text/);
  assert.match(shown.out, /^docs\/archive\/BS-1-alpha\/measurements\.md$/m);
  assert.match(shown.out, /^docs\/archive\/BS-1-alpha\/img\/diagram\.svg$/m);
  assert.doesNotMatch(shown.out, /p95 = 12 ms|<svg/, 'attachments are listed by path, not printed');
  assert.match(shown.err, new RegExp(`^ {2}attachments are listed by path|^ {2}${ruHeadRe('attachments are listed by path: git show {rev}:./<path> prints one').source}`, 'm'));
  assert.doesNotMatch(shown.err, /⚠/, 'the header and the attachment hint are notes');
});

test('fold N: an attachment committed in HEAD does not block a fold without revision; a changed one does', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root);
  put(root, 'docs/archive/BS-1-alpha/notes.txt', 'attachment\n');
  gitAll(root);
  put(root, 'docs/archive/BS-1-alpha/notes.txt', 'attachment, edited\n');
  const changed = await runCli(root, ['fold', '1']);
  assert.equal(changed.code, 1, changed.out);
  assert.match(changed.err, unsavedRe('docs/archive/BS-1-alpha/notes.txt'));

  put(root, 'docs/archive/BS-1-alpha/notes.txt', 'attachment\n');
  put(root, 'docs/archive/BS-1-alpha/result.md', ruResult('BS-1', '2026-09-03', completed('Summary after review.')));
  const r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 0, r.err);
  assert.match(logLines(root)[0], / · — · Alpha$/, 'fixture: the uncommitted result.md leaves the line without a revision');
  assert.equal(runGit(root, ['cat-file', '-t', 'HEAD:docs/archive/BS-1-alpha/notes.txt']).stdout.trim(), 'blob');
});

test('fold N: a file git ignores in a task directory is not an attachment; an unignored stray file still is', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(root, '.git/info/exclude', '.DS_Store\n');
  closed(root);
  gitAll(root);
  put(root, 'docs/archive/BS-1-alpha/.DS_Store', 'finder\n');
  put(root, 'docs/archive/BS-1-alpha/stray.txt', 'stray\n');
  const refused = await runCli(root, ['fold', '1']);
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.err, unsavedRe('docs/archive/BS-1-alpha/stray.txt'));
  assert.doesNotMatch(refused.err, /\.DS_Store/, 'the ignored file is not named');

  rmSync(path.join(root, 'docs/archive/BS-1-alpha/stray.txt'));
  const r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 0, r.err);
  assert.match(logLines(root)[0], / · `[0-9a-f]{10}` · Alpha$/);
});

test('fold N: in a task directory ignored as a whole an ignored file still counts; outside a repository every file does', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(root, '.gitignore', 'docs/archive/BS-1-alpha/\n');
  put(root, '.git/info/exclude', '.DS_Store\n');
  gitAll(root);
  closed(root);
  put(root, 'docs/archive/BS-1-alpha/.DS_Store', 'finder\n');
  const r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, unsavedRe('docs/archive/BS-1-alpha/.DS_Store'));
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha/.DS_Store')), 'the file stays on disk');

  const bare = makeProject(t, { lang: 'ru', git: false });
  put(bare, 'docs/reference/README.md', '# Reference\n');
  closed(bare);
  put(bare, 'docs/archive/BS-1-alpha/.DS_Store', 'finder\n');
  const withoutGit = await runCli(bare, ['fold', '1']);
  assert.equal(withoutGit.code, 1, withoutGit.out);
  assert.match(withoutGit.err, unsavedRe('docs/archive/BS-1-alpha/.DS_Store'));
});

test('fold N: a task directory ignored as a whole still counts its files once archive N has staged task.md', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(root, '.gitignore', 'docs/archive/BS-1-alpha/\n');
  put(root, 'docs/backlog/active/BS-1-alpha.md', activeAlpha());
  gitAll(root, 'alpha taken');
  assert.equal((await runCli(root, ['archive', '1'])).code, 0);
  assert.match(runGit(root, ['status', '--porcelain']).stdout, /^R {2}.* -> docs\/archive\/BS-1-alpha\/task\.md$/m, 'fixture: task.md is staged');
  put(root, 'docs/archive/BS-1-alpha/result.md', ruResult('BS-1', '2026-09-03', completed('Summary.')));
  put(root, 'docs/archive/BS-1-alpha/notes.txt', 'notes\n');

  const r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, unsavedRe('docs/archive/BS-1-alpha/notes.txt'));
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha/notes.txt')), 'the attachment stays on disk');
});

test('fold N: a CRLF journal stays CRLF', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  runGit(root, ['config', 'core.autocrlf', 'false']);
  closed(root, { id: 'BS-1', slug: 'alpha', title: 'Alpha' });
  closed(root, { id: 'BS-2', slug: 'beta', title: 'Beta' });
  gitAll(root);
  assert.equal((await runCli(root, ['fold', '1'])).code, 0);
  put(root, 'docs/archive/LOG.md', read(root, 'docs/archive/LOG.md').replaceAll('\n', '\r\n'));
  gitAll(root, 'CRLF journal');

  const r = await runCli(root, ['fold', '2']);
  assert.equal(r.code, 0, r.err);
  const text = read(root, 'docs/archive/LOG.md');
  assert.match(text, /\r\n- <a id="bs-2">/, 'fixture: the line is appended');
  assert.doesNotMatch(text, /(?<!\r)\n/, 'every line of the journal ends in CRLF');
  assert.match(runGit(root, ['ls-files', '--eol', 'docs/archive/LOG.md']).stdout, /w\/crlf/);
});

test('fold N: batch entries go to the journal and the draft in numeric order', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root, { id: 'BS-1', slug: 'batch', title: 'Batch' });
  for (const sub of [11, 2, 10, 1, 3]) {
    put(root, `docs/archive/BS-1-batch/minor/BS-1.${sub}-finding-${sub}.md`, ruCard(`BS-1.${sub}`, `Finding ${sub}`, { cost: 'minor' }));
  }
  gitAll(root);
  const r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(logLines(root).map((l) => l.match(/^- <a id="([^"]+)">/)[1]), ['bs-1', 'bs-1.1', 'bs-1.2', 'bs-1.3', 'bs-1.10', 'bs-1.11']);
  const sections = r.out.split('\n').map((l) => l.match(/^--- .*\/minor\/(BS-[\d.]+)-/)?.[1]).filter(Boolean);
  assert.deepEqual(sections, ['BS-1.1', 'BS-1.2', 'BS-1.3', 'BS-1.10', 'BS-1.11']);
});

test('fold N: a directory named like an entry in the batch minor/ is skipped, not read', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root, { id: 'BS-1', slug: 'batch', title: 'Batch' });
  put(root, 'docs/archive/BS-1-batch/minor/BS-1.2-finding.md', ruCard('BS-1.2', 'Finding', { cost: 'minor' }));
  gitAll(root);
  mkdirSync(path.join(root, 'docs/archive/BS-1-batch/minor/BS-1.1-dir-entry.md'));
  const lint = await runCli(root, ['lint']);
  assert.equal(lint.code, 1, lint.out);
  assert.match(lint.err, new RegExp(`BS-1\\.1-dir-entry\\.md.*${ruHeadRe('minor/ of a batch holds only entry files {prefix}-N[.k]-<slug>.md').source}`));

  const r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 0, r.err);
  assert.doesNotMatch(r.err, /EISDIR|\n\s+at /, 'no stack trace');
  assert.deepEqual(logLines(root).map((l) => l.match(/^- <a id="([^"]+)">/)[1]), ['bs-1', 'bs-1.2']);
});

test('show N: the body as files from the line’s revision, otherwise by the BS-N: title, otherwise a refusal', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  // The usual move: the card moves by `archive N` and is committed as a rename — the diff holds
  // no content, only `git show <rev>:<path>` shows the body.
  put(root, 'docs/backlog/active/BS-1-alpha.md', activeAlpha());
  gitAll(root, 'alpha taken');
  assert.equal((await runCli(root, ['archive', '1'])).code, 0);
  put(root, 'docs/archive/BS-1-alpha/result.md', ruResult('BS-1', '2026-09-03', completed('One-line summary.')));
  gitAll(root, 'BS-1: alpha closed');
  assert.match(runGit(root, ['show', '--stat', 'HEAD']).stdout, /=> archive\/BS-1-alpha\/task\.md/, 'the fixture gives exactly a move');
  assert.doesNotMatch(runGit(root, ['show', 'HEAD']).stdout, /task text/, 'the commit holds no body — else the test is green by construction');

  assert.equal((await runCli(root, ['fold', '1'])).code, 0);
  const byRev = await runCli(root, ['show', '1']);
  assert.equal(byRev.code, 0, byRev.err);
  assert.match(byRev.out, /--- docs\/archive\/BS-1-alpha\/task\.md ---/);
  assert.match(byRev.out, /--- docs\/archive\/BS-1-alpha\/result\.md ---/);
  assert.match(byRev.out, /task text/);
  assert.match(byRev.out, /One-line summary/);
  // The definition before the result: alphabetical order would be the other way round.
  assert.ok(byRev.out.indexOf('/task.md ---') < byRev.out.indexOf('/result.md ---'));
  assert.match(byRev.err, new RegExp(`BS-1 · 2026-09-03 · ${ruOutcomeWord('completed')}`));

  // A line without a revision: the body went into the commit message, and the commit is found
  // by its title.
  closed(root, { id: 'BS-2', slug: 'beta', title: 'Beta' });
  assert.equal((await runCli(root, ['fold', '2'])).code, 0);
  assert.match(logLines(root)[1], / · — · Beta$/);
  gitAll(root, 'BS-2: the beta body in the message');
  const bySubject = await runCli(root, ['show', '2']);
  assert.equal(bySubject.code, 0, bySubject.err);
  assert.match(bySubject.out, /BS-2: the beta body in the message/);

  // No commit with such a title — a refusal in words, not an empty output.
  closed(root, { id: 'BS-3', slug: 'gamma', title: 'Gamma' });
  assert.equal((await runCli(root, ['fold', '3'])).code, 0);
  gitAll(root, 'without a number in the title');
  const none = await runCli(root, ['show', '3']);
  assert.equal(none.code, 1);
  assert.match(none.err, ruRe('{id}: the {logRel} line names no commit, no commit message holds a section of its body, and history holds no commit whose subject starts with “{id}: ” — the body cannot be retrieved', { id: 'BS-3' }));

  put(root, 'docs/backlog/queue/BS-4-live.md', ruCard('BS-4', 'Live', { order: 10 }));
  const live = await runCli(root, ['show', '4']);
  assert.equal(live.code, 1);
  assert.match(live.err, ruRe('{id} is not folded — its body sits in the tree: {rel}'));
});

test('show N: a body from a commit message is printed without the diff — an acceptance commit over 1 MiB does not crash the command', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  gitAll(root);
  closed(root, { id: 'BS-2', slug: 'beta', title: 'Beta' });
  const folded = await runCli(root, ['fold', '2']);
  assert.equal(folded.code, 0, folded.err);
  assert.match(logLines(root)[0], / · — · Beta$/, 'the body rides only in the message');
  const draft = path.join(root, '.git', 'BACKSLOP_DRAFT');
  writeFileSync(draft, folded.out);
  put(root, 'docs/bulk.txt', 'a line of the bulk rewrite\n'.repeat(60_000));
  runGit(root, ['add', '-A']);
  runGit(root, ['commit', '-q', '-F', draft]);
  assert.ok(Number(runGit(root, ['cat-file', '-s', 'HEAD:docs/bulk.txt']).stdout) > 1 << 20, 'the added file, and with it the commit diff, is larger than the default spawnSync buffer');

  const r = await runCli(root, ['show', '2']);
  assert.equal(r.code, 0, r.err);
  assert.doesNotMatch(r.out, /^BS-2: Beta$/m, 'the task sections of the message are printed, not its subject');
  assert.match(r.out, /^--- docs\/archive\/BS-2-beta\/task\.md ---$/m);
  assert.match(r.out, /task text/);
  assert.match(r.out, /^--- docs\/archive\/BS-2-beta\/result\.md ---$/m);
  assert.doesNotMatch(r.out, /^diff --git/m, 'the message is printed, not the commit with its diff');
  assert.doesNotMatch(r.out, /bulk rewrite/);
  assert.match(r.err, ruRe(NO_BODY_FILE));
});

test('show N: a fold draft committed under commit.cleanup=strip keeps its headings', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  gitAll(root);
  closed(root, { id: 'BS-2', slug: 'beta', title: 'Beta' });
  const folded = await runCli(root, ['fold', '2']);
  assert.equal(folded.code, 0, folded.err);
  assert.match(logLines(root)[0], / · — · Beta$/, 'fixture: the body lives only in the message');
  assert.match(folded.err, /git commit --cleanup=verbatim -F/, 'the fold note names the verbatim commit');
  const draft = path.join(root, '.git', 'BACKSLOP_DRAFT');
  writeFileSync(draft, folded.out);
  runGit(root, ['add', '-A']);
  runGit(root, ['-c', 'commit.cleanup=strip', 'commit', '-q', '-F', draft]);

  const r = await runCli(root, ['show', '2']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^# BS-2 · Beta$/m);
  assert.match(r.out, new RegExp(`^## ${SECTION.context}$`, 'm'));
  assert.match(r.out, new RegExp(`^${ruResultHeading('BS-2')}$`, 'm'));
  assert.doesNotMatch(r.out, /^>/m, 'the body marker is stripped back');
  assert.doesNotMatch(r.err, ruRe(BODY_HEAD), 'an intact body raises no heading warning');
});

test('show N: a fold commit written before the body marker prints its body as it is', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  gitAll(root);
  const oldDraft = (id, slug, title) => [
    `${id}: ${title}`, '',
    ru('Folded into the {anchor} line. The task body is below: it is no longer in the tree, and this message is its only storage.', { anchor: `docs/archive/LOG.md#${id.toLowerCase()}` }), '',
    `--- docs/archive/${id}-${slug}/task.md ---`, '',
    ruCard(id, title, { area: REF_AREA }, [['context', '> a quote from the discussion\n\ntask text']]).trimEnd(), '',
    `--- docs/archive/${id}-${slug}/result.md ---`, '',
    ruResult(id, '2026-09-03', completed(RESULT_BODY)).trimEnd(), '',
  ].join('\n');
  const draft = path.join(root, '.git', 'OLD_DRAFT');

  closed(root, { id: 'BS-2', slug: 'beta', title: 'Beta' });
  assert.equal((await runCli(root, ['fold', '2'])).code, 0);
  writeFileSync(draft, oldDraft('BS-2', 'beta', 'Beta'));
  runGit(root, ['add', '-A']);
  runGit(root, ['commit', '-q', '-F', draft]);
  const r = await runCli(root, ['show', '2']);
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes(ruCard('BS-2', 'Beta', { area: REF_AREA }, [['context', '> a quote from the discussion\n\ntask text']])), r.out);
  assert.ok(r.out.includes(ruResult('BS-2', '2026-09-03', completed(RESULT_BODY))), r.out);
  assert.doesNotMatch(r.err, ruRe(BODY_HEAD));

  // The same format under git's cleanup lost its headings: printed as found, with a warning.
  closed(root, { id: 'BS-3', slug: 'gamma', title: 'Gamma' });
  assert.equal((await runCli(root, ['fold', '3'])).code, 0);
  writeFileSync(draft, oldDraft('BS-3', 'gamma', 'Gamma'));
  runGit(root, ['add', '-A']);
  runGit(root, ['-c', 'commit.cleanup=strip', 'commit', '-q', '-F', draft]);
  const stripped = await runCli(root, ['show', '3']);
  assert.equal(stripped.code, 0, stripped.err);
  assert.match(stripped.out, /task text/);
  assert.doesNotMatch(stripped.out, /^# BS-3/m, 'fixture: the cleanup took the headings');
  assert.match(stripped.err, ruRe(BODY_HEAD, { id: 'BS-3' }));
});

test('git: output over 1 MiB is read — the buffer ceiling is set explicitly, not by the spawnSync default', (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/bulk.txt', 'x'.repeat(3 << 20));
  gitAll(root);
  const r = git(root, ['cat-file', 'blob', 'HEAD:docs/bulk.txt']);
  assert.equal(r.error, undefined, r.error?.message);
  assert.equal(r.status, 0);
  assert.equal(r.stdout.length, 3 << 20);
});

test('git: a refusal without an exit code names the cause — a launch error or a signal, not "code null"', (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/bulk.txt', 'x'.repeat(1 << 20));
  gitAll(root);
  const overflow = git(root, ['cat-file', 'blob', 'HEAD:docs/bulk.txt'], { maxBuffer: 1024 });
  assert.equal(overflow.status, null, 'the fixture gives exactly status null');
  assert.match(gitCause(overflow), /ENOBUFS/);
  assert.equal(gitCause({ status: null, signal: 'SIGKILL', stderr: '' }), KILLED);
  assert.equal(gitCause({ status: null, signal: 'SIGKILL', stderr: '' }, 'en'), 'killed by SIGKILL');
  assert.equal(gitCause({ status: 128, stderr: 'fatal: bad object\n' }), 'fatal: bad object');
  assert.equal(gitCause({ status: 1, stderr: '' }, 'en'), 'exit code 1');
});

test('show N: git killed while reading the message — the refusal names the signal, not "code null"', { skip: process.platform === 'win32' }, async (t) => {
  const root = cloneProject(t, baseProject);
  const shim = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-git-shim-')));
  t.after(() => cleanup(shim));
  put(root, 'docs/reference/README.md', '# Reference\n');
  gitAll(root);
  closed(root, { id: 'BS-2', slug: 'beta', title: 'Beta' });
  assert.equal((await runCli(root, ['fold', '2'])).code, 0);
  gitAll(root, 'BS-2: the beta body in the message');
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(path.join(shim, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "--format=%B" ] && kill -9 $$; done\nexec "${real}" "$@"\n`, { mode: 0o755 });

  const r = await runCli(root, ['show', '2'], { env: { PATH: `${shim}${path.delimiter}${process.env.PATH}` } });
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, ruRe('git show {rev}: {cause} — the commit named by the {logRel} line is not readable in this clone', { cause: KILLED }));
  assert.doesNotMatch(r.err, new RegExp(escapeRe(ru('exit code {status}', { status: null }))));
});

// A project in a repository subdirectory: `ls-tree` without `--full-name` gives paths from the
// current directory, `<rev>:<path>` without `./` — from the git root; they agree at the root only.

test('show N: a project in a repository subdirectory — the body is read, not declared missing', async (t) => {
  const top = cloneProject(t, baseProject);
  rmSync(path.join(top, 'backslop.json'));
  rmSync(path.join(top, 'docs'), { recursive: true });
  const root = path.join(top, 'sub');
  put(root, 'backslop.json', `${JSON.stringify({ prefix: 'BS', docs: 'docs', gates: [], version: TOOL_VERSION, lang: 'ru' }, null, 2)}\n`);
  for (const dir of ['triage', 'queue', 'active', 'deferred', 'minor']) put(root, `docs/backlog/${dir}/.gitkeep`, '');
  put(root, 'docs/archive/README.md', '# Archive\n');
  put(root, 'docs/reference/README.md', '# Reference\n');
  put(root, 'docs/backlog/active/BS-1-alpha.md', activeAlpha());
  gitAll(top, 'alpha taken');
  assert.equal((await runCli(root, ['archive', '1'])).code, 0);
  put(root, 'docs/archive/BS-1-alpha/result.md', ruResult('BS-1', '2026-09-03', completed('One-line summary.')));
  // The commit title deliberately has NO task number: else a fallback to printing the whole
  // commit would pass through the title search and hide the defect of reading by path.
  gitAll(top, 'alpha closed');
  assert.equal((await runCli(root, ['fold', '1'])).code, 0);
  gitAll(top, 'alpha fold');

  const r = await runCli(root, ['show', '1']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /--- docs\/archive\/BS-1-alpha\/task\.md ---/);
  assert.match(r.out, /task text/);
  assert.match(r.out, /One-line summary/);
  assert.doesNotMatch(r.err, ruRe(NO_BODY_FILE), 'the body is in the revision — there is nothing to explain');
});

test('removed migrate command is refused', async (t) => {
  const root = cloneProject(t, baseProject);
  const config = JSON.parse(read(root, 'backslop.json'));
  delete config.version;
  put(root, 'backslop.json', JSON.stringify(config));
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root);
  gitAll(root);
  const r = await runCli(root, ['migrate']);
  assert.equal(r.code, 1);
  assert.match(r.err, /unknown command|\u043d\u0435\u0438\u0437\u0432\u0435\u0441\u0442\u043d\u0430\u044f \u043a\u043e\u043c\u0430\u043d\u0434\u0430/);
});

test('fold N: a failed git rm prints one error line that carries the cause and the recovery', { skip: process.platform === 'win32' }, async (t) => {
  const root = cloneProject(t, baseProject);
  const shim = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-git-shim-')));
  t.after(() => cleanup(shim));
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root);
  gitAll(root);
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(path.join(shim, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = rm ] && { echo "rm refused" >&2; exit 1; }; done\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const r = await runCli(root, ['fold', '1'], { env: { PATH: `${shim}${path.delimiter}${process.env.PATH}` } });
  assert.equal(r.code, 1);
  const errors = r.err.split('\n').filter((l) => l.startsWith('✖'));
  assert.equal(errors.length, 1, r.err);
  assert.match(errors[0], new RegExp(`^✖ ${ruRe('git rm failed: {cause} — task directories were not removed, the journal is untouched; sort the tree out and retry', { cause: 'rm refused' }).source}$`));
  assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha/task.md')), 'the task directory stays');
});

test('fold N: an unreadable directory of the link walk refuses before the directory goes and the journal grows', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const root = cloneProject(t, baseProject);
  const locked = path.join(root, 'src', 'locked');
  try {
    put(root, 'docs/reference/README.md', '# Reference\n');
    closed(root);
    gitAll(root);
    mkdirSync(locked, { recursive: true });
    chmodSync(locked, 0o000);
    let r = await runCli(root, ['fold', '1']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /src\/locked/);
    assert.ok(existsSync(path.join(root, 'docs/archive/BS-1-alpha/task.md')), 'the task directory is still there');
    assert.ok(!existsSync(path.join(root, 'docs/archive/LOG.md')), 'no journal was written');
    chmodSync(locked, 0o755);
    r = await runCli(root, ['fold', '1']);
    assert.equal(r.code, 0, r.err);
    assert.equal(logLines(root).length, 1);
  } finally {
    chmodSync(locked, 0o755);
  }
});

test('fold N: a symlinked alias of the archive in the link walk does not read a removed file', { skip: process.platform === 'win32' }, async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  closed(root);
  symlinkSync(path.join(root, 'docs', 'archive'), path.join(root, 'aa-alias'));
  gitAll(root);
  const r = await runCli(root, ['fold', '1']);
  assert.equal(r.code, 0, r.err);
  assert.equal(logLines(root).length, 1);
});

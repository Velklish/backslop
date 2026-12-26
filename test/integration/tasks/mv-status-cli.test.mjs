import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canSymlink, cleanup, cloneProject, gitAll, makeProject, put, read, runGit } from '../../support/project.mjs';
import { runCli, spawnCli } from '../../support/cli.mjs';
import { ANY, FIELD, SECTION, escapeRe, fieldRe, killedRe, ru, ruCard, ruRe } from '../../support/i18n.mjs';

let baseProject;
let queuedProject;
before(async (t) => {
  baseProject = makeProject(t, { lang: 'ru' });
  queuedProject = cloneProject(t, baseProject);
  for (const slug of ['a', 'b', 'c']) await runCli(queuedProject, ['new', slug, '--queue']);
  gitAll(queuedProject);
});

function projectWithDocs(t, docs) {
  const root = cloneProject(t, baseProject);
  renameSync(path.join(root, 'docs'), path.join(root, docs));
  put(root, 'backslop.json', JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), docs }));
  return root;
}

// Gate 4 requires an "Area" on a task outside triage/: fixtures that bring lint to green fill the
// stubs from `new` with this helper: the stub check of gate 4 sees them across the whole backlog.
function fillArea(root, rel) {
  const text = read(root, rel).replace(new RegExp(`\\*\\*${FIELD.area}:\\*\\* .*`), `**${FIELD.area}:** [x](../../README.md)`);
  put(root, rel, text
    .replace(/^\s*-\s*\[TODO[^\]]*\](?:\([^)]*\))?\s*$/gm, '- done')
    .replace(/^\s*\[TODO[^\]]*\]\s*$/gm, 'done'));
}

const found = (id) => ru('Finding discovered while working on {id}.', { id });
const NO_EVIDENCE = ruRe('{ids}: no evidence for minor/ — the “Evidence” section is missing, empty, or a [TODO] placeholder, and the entry goes to a batch without review.');
const READY_REASON = ru('- **Reason:** [TODO]').replace('[TODO]', 'already reviewed');
const READY_RETURN = ru('- **Return condition:** [TODO: what must happen before this returns to the queue]').replace(/\[TODO.*\]/, 'return after the check');
const AREA = '[x](../../README.md)';
const ANCHOR = SECTION.context.toLowerCase();
const CYRILLIC = /\p{Script=Cyrillic}/u;
const rankOf = (root, n) => read(root, `docs/backlog/queue/BS-${n}.md`).match(fieldRe('order', ' (\\d+)'))[1];
const DISCARDED = ruRe('{id}: saved position {dropped} discarded — --restore would have put it back');

for (const [status, args] of [
  ['triage', ['mv', '1', 'queue']],
  ['triage', ['archive', '1']],
  ['minor', ['archive', '1', '--into', '2']],
]) {
  test(`${args.join(' ')} refuses an external card symlink`, { skip: !canSymlink() }, async (t) => {
    const root = makeProject(t, { git: false });
    const peer = makeProject(t, { git: false });
    const card = path.join(root, 'docs/backlog', status, 'BS-1-alpha.md');
    const text = '# BS-1 · Alpha\n\n[reference](../../README.md)\n';
    put(peer, 'external.md', text);
    if (status === 'minor') put(root, 'docs/archive/BS-2-batch/task.md', '# BS-2 · Batch\n');
    symlinkSync(path.relative(path.dirname(card), path.join(peer, 'external.md')), card);
    const r = await runCli(root, args);
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /symlink must resolve inside the project/);
    assert.ok(existsSync(card));
    assert.equal(read(peer, 'external.md'), text);
  });
}

for (const args of [['mv', '1', 'queue', '--top'], ['new', 'gamma', '--queue', '--top']]) {
  test(`${args[0]} checks external queue neighbours before renumbering`, { skip: !canSymlink() }, async (t) => {
    const root = makeProject(t, { git: false });
    const peer = makeProject(t, { git: false });
    const text = '# BS-2 · Beta\n\n- **Order:** 1\n';
    put(peer, 'external.md', text);
    symlinkSync(path.join(peer, 'external.md'), path.join(root, 'docs/backlog/queue/BS-2-beta.md'));
    put(root, 'docs/backlog/triage/BS-1-alpha.md', '# BS-1 · Alpha\n');
    const r = await runCli(root, args);
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /BS-2-beta.md: symlink must resolve inside the project/);
    assert.equal(read(peer, 'external.md'), text);
    assert.ok(existsSync(path.join(root, 'docs/backlog/triage/BS-1-alpha.md')));
    assert.ok(!existsSync(path.join(root, 'docs/backlog/queue/BS-1-alpha.md')));
    assert.ok(!existsSync(path.join(root, 'docs/backlog/queue/BS-3-gamma.md')));
  });
}

test('new --queue --top refuses a dangling destination before renumbering', { skip: !canSymlink() }, async (t) => {
  const root = makeProject(t, { git: false });
  const queue = 'docs/backlog/queue';
  const cards = ['BS-1-alpha', 'BS-2-beta'];
  cards.forEach((card, i) => put(root, `${queue}/${card}.md`, `# ${card}\n\n- **Order:** ${i + 1}\n`));
  const snapshot = () => cards.map((card) => read(root, `${queue}/${card}.md`));
  const before = snapshot();
  const peer = path.join(root, 'docs/backlog/peer');
  mkdirSync(peer);
  symlinkSync('../peer/out.md', path.join(root, queue, 'BS-3-gamma.md'));
  const r = await runCli(root, ['new', 'gamma', '--queue', '--top']);
  assert.equal(r.code, 1, r.err);
  assert.match(r.err, /BS-3-gamma.md already exists/);
  assert.ok(!existsSync(path.join(peer, 'out.md')));
  assert.deepEqual(snapshot(), before);
});

test('mv refuses to retarget a relative card symlink inside the project', { skip: !canSymlink() }, async (t) => {
  const root = makeProject(t, { git: false });
  const card = path.join(root, 'docs/backlog/triage/BS-1-alpha.md');
  put(root, 'docs/backlog/triage/card.md', '# BS-1 · Alpha\n');
  put(root, 'docs/backlog/queue/card.md', 'original\n');
  symlinkSync('card.md', card);
  const r = await runCli(root, ['mv', '1', 'queue']);
  assert.equal(r.code, 1, r.err);
  assert.match(r.err, /same file/);
  assert.ok(existsSync(card));
  assert.ok(!existsSync(path.join(root, 'docs/backlog/queue/BS-1-alpha.md')));
  assert.equal(read(root, 'docs/backlog/queue/card.md'), 'original\n');
});

for (const dangling of [false, true]) {
  test(`mv checks a relative card symlink at its destination (dangling: ${dangling})`, { skip: !canSymlink() }, async (t) => {
    const root = makeProject(t, { git: false });
    const peer = makeProject(t, { git: false });
    const card = path.join(root, 'docs/backlog/triage/BS-1-alpha.md');
    put(root, 'docs/backlog/triage/data/card.md', '# BS-1 · Alpha\n');
    symlinkSync('data/card.md', card);
    symlinkSync(peer, path.join(root, 'docs/backlog/queue/data'), 'dir');
    if (!dangling) put(peer, 'card.md', 'original\n');
    const r = await runCli(root, ['mv', '1', 'queue']);
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /symlink must resolve inside the project/);
    assert.ok(existsSync(card));
    if (dangling) assert.ok(!existsSync(path.join(peer, 'card.md')));
    else assert.equal(read(peer, 'card.md'), 'original\n');
  });
}

test('mv follows directory links before parent components in a card target', {
  skip: process.platform === 'win32' || !canSymlink(),
}, async (t) => {
  const root = makeProject(t, { git: false });
  const peer = makeProject(t, { git: false });
  const card = path.join(root, 'docs/backlog/triage/BS-1-alpha.md');
  mkdirSync(path.join(root, 'docs/backlog/triage/data'));
  put(root, 'docs/backlog/triage/card.md', '# BS-1 · Alpha\n');
  put(root, 'docs/backlog/queue/card.md', 'local\n');
  put(peer, 'card.md', 'original\n');
  symlinkSync('data/../card.md', card);
  symlinkSync(path.join(peer, 'docs'), path.join(root, 'docs/backlog/queue/data'), 'dir');
  const r = await runCli(root, ['mv', '1', 'queue']);
  assert.equal(r.code, 1, r.err);
  assert.ok(existsSync(card));
  assert.equal(read(peer, 'card.md'), 'original\n');
});

test('mv leaves incoming links through an external symlink untouched', { skip: !canSymlink() }, async (t) => {
  const root = cloneProject(t, baseProject);
  const peer = mkdtempSync(path.join(path.dirname(root), 'peer-'));
  t.after(() => cleanup(peer));
  put(root, 'docs/backlog/triage/BS-1-a.md', '# BS-1 · Alpha\n');
  const link = '[task](docs/backlog/triage/BS-1-a.md)\n';
  put(peer, 'external.md', link);
  symlinkSync(path.relative(root, path.join(peer, 'external.md')), path.join(root, 'external.md'));
  put(root, 'README.md', link);
  gitAll(root);

  const r = await runCli(root, ['mv', '1', 'queue']);
  assert.equal(r.code, 0, r.err);
  assert.equal(read(root, 'README.md'), '[task](docs/backlog/queue/BS-1-a.md)\n');
  assert.equal(read(peer, 'external.md'), link);
});

test('mv: queue → active sets the taken date and drops the order', async (t) => {
  const root = cloneProject(t, queuedProject);
  const r = await runCli(root, ['mv', '1', 'active']);
  assert.equal(r.code, 0, r.err);
  assert.ok(!existsSync(path.join(root, 'docs/backlog/queue/BS-1-a.md')));
  const active = read(root, 'docs/backlog/active/BS-1-a.md');
  assert.match(active, fieldRe('taken', ' \\d{4}-\\d{2}-\\d{2}\\n'));
  assert.doesNotMatch(active, new RegExp(FIELD.order));
});

for (const [from, target, fields, args] of [
  ['queue', 'active', '- **Order:** 10\n', []],
  ['active', 'queue', '- **Previous order:** 10\n- **Taken:** 2026-01-01\n', ['--restore']],
  ['active', 'deferred', '- **Taken:** 2026-01-01\n', []],
  ['triage', 'minor', '- **Cost:** —\n- **Scope:** [TODO]\n', ['--evidence', 'verified']],
]) {
  test(`mv: a tracked status move stages the complete card for ${target}`, async (t) => {
    const root = cloneProject(t, baseProject);
    const cfg = JSON.parse(read(root, 'backslop.json'));
    put(root, 'backslop.json', JSON.stringify({ ...cfg, lang: 'en' }));
    const oldRel = `docs/backlog/${from}/BS-1-a.md`;
    const newRel = `docs/backlog/${target}/BS-1-a.md`;
    put(root, oldRel, `# BS-1 · First\n\n${fields}\n## Context\n\nSee [neighbour](BS-2-b.md).\n`);
    put(root, `docs/backlog/${from}/BS-2-b.md`, '# BS-2 · Neighbour\n');
    put(root, 'README.md', `# Project\n\n[task](${oldRel})\n`);
    put(root, 'unrelated.txt', 'base\n');
    gitAll(root);
    put(root, 'unrelated.txt', 'staged\n');
    runGit(root, ['add', '--', 'unrelated.txt']);
    put(root, 'unrelated.txt', 'unstaged\n');
    const incomingIndex = runGit(root, ['show', ':README.md']).stdout;
    const r = await runCli(root, ['mv', '1', target, ...args]);
    assert.equal(r.code, 0, r.err);
    const card = read(root, newRel);
    assert.equal(runGit(root, ['show', `:${newRel}`]).stdout, card, 'the index holds every card edit');
    assert.equal(runGit(root, ['diff', '--', newRel]).stdout, '', 'no card edit remains unstaged');
    const cached = runGit(root, ['diff', '--cached', '--', oldRel, newRel]).stdout;
    assert.match(cached, new RegExp(escapeRe(newRel)));
    if (target === 'active') {
      assert.match(cached, /\+.*\*\*Taken:\*\* \d{4}-\d{2}-\d{2}/);
      assert.match(card, /\*\*Previous order:\*\* 10/);
      assert.doesNotMatch(card, /\*\*Order:\*\*/);
    } else if (target === 'queue') {
      assert.match(card, /\*\*Order:\*\* 10/);
      assert.doesNotMatch(card, /\*\*(?:Previous order|Taken):\*\*/);
    } else if (target === 'deferred') {
      assert.match(card, /## Deferred\n/);
      assert.doesNotMatch(card, /\*\*Taken:\*\*/);
    } else {
      assert.match(card, /\*\*Cost:\*\* minor/);
      assert.doesNotMatch(card, /\[TODO\]/);
      assert.match(card, /Evidence: verified/);
    }
    assert.match(card, new RegExp(escapeRe(`../${from}/BS-2-b.md`)));
    assert.equal(runGit(root, ['show', ':README.md']).stdout, incomingIndex);
    assert.match(read(root, 'README.md'), new RegExp(escapeRe(newRel)));
    assert.equal(runGit(root, ['show', ':unrelated.txt']).stdout, 'staged\n');
    assert.equal(read(root, 'unrelated.txt'), 'unstaged\n');
    assert.deepEqual(runGit(root, ['diff', '--cached', '--no-renames', '--name-only']).stdout.trim().split('\n').sort(),
      [oldRel, newRel, 'unrelated.txt'].sort());
  });
}

test('mv: multi-number staging waits for final ranks and links', async (t) => {
  const root = cloneProject(t, baseProject);
  for (const n of [1, 2, 3]) {
    put(root, `docs/backlog/active/BS-${n}-a.md`, ruCard(`BS-${n}`, 'First',
      { previousOrder: 1, taken: '2026-01-01' }, [['context', `[next](BS-${n % 3 + 1}-a.md)`]]));
  }
  gitAll(root);
  const r = await runCli(root, ['mv', '1', '2', '3', 'queue', '--restore']);
  assert.equal(r.code, 0, r.err);
  const cards = [1, 2, 3].map((n) => read(root, `docs/backlog/queue/BS-${n}-a.md`));
  assert.deepEqual(cards.map((card) => card.match(fieldRe('order', ' (\\d+)'))[1]), ['1', '10', '20']);
  for (const n of [3, 2, 1]) {
    const rel = `docs/backlog/queue/BS-${n}-a.md`;
    assert.equal(runGit(root, ['show', `:${rel}`]).stdout, read(root, rel), `${rel}: final card is staged`);
    assert.equal(runGit(root, ['diff', '--', rel]).stdout, '');
  }
});

for (const tracked of [true, false]) {
  test(`mv: bracket-path staging isolates a ${tracked ? 'tracked' : 'untracked'} card`, async (t) => {
    const root = projectWithDocs(t, 'docs[1]');
    const oldRel = 'docs[1]/backlog/queue/BS-1-a.md';
    const newRel = 'docs[1]/backlog/active/BS-1-a.md';
    const unrelated = 'docs1/backlog/active/BS-1-a.md';
    put(root, unrelated, 'base\n');
    if (tracked) put(root, oldRel, ruCard('BS-1', 'First', { order: 10 }));
    gitAll(root);
    if (!tracked) put(root, oldRel, ruCard('BS-1', 'First', { order: 10 }));
    put(root, unrelated, 'unstaged\n');
    const r = await runCli(root, ['mv', '1', 'active']);
    assert.equal(r.code, 0, r.err);
    assert.equal(runGit(root, ['show', `:${unrelated}`]).stdout, 'base\n', 'a matching path stays unstaged');
    assert.equal(read(root, unrelated), 'unstaged\n');
    if (tracked) {
      assert.equal(runGit(root, ['show', `:${newRel}`]).stdout, read(root, newRel));
      assert.equal(runGit(root, ['diff', '--', `:(literal)${newRel}`]).stdout, '');
    } else {
      assert.match(r.err, ruRe('file is not tracked by git — moved without git mv'));
      assert.equal(runGit(root, ['diff', '--cached']).stdout, '');
      assert.equal(runGit(root, ['ls-files', '--', `:(literal)${newRel}`]).stdout, '');
    }
  });
}

test('mv: an untracked status move leaves the index unchanged', async (t) => {
  const root = cloneProject(t, baseProject);
  gitAll(root);
  put(root, 'docs/backlog/queue/BS-1-a.md', ruCard('BS-1', 'First', { order: '10' }));
  const r = await runCli(root, ['mv', '1', 'active']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.err, ruRe('file is not tracked by git — moved without git mv'));
  assert.equal(runGit(root, ['diff', '--cached']).stdout, '');
  assert.equal(runGit(root, ['ls-files', '--', 'docs/backlog/active/BS-1-a.md']).stdout, '');
});

test('mv: queue reordering leaves field edits unstaged', async (t) => {
  const root = cloneProject(t, queuedProject);
  const r = await runCli(root, ['mv', '3', 'queue', '--top']);
  assert.equal(r.code, 0, r.err);
  assert.equal(runGit(root, ['diff', '--cached']).stdout, '');
  assert.match(runGit(root, ['diff']).stdout, fieldRe('order', ' 5'));
});

test('mv: a queued task is reordered by --top or --after; a bare move and --after itself are refused', async (t) => {
  const root = cloneProject(t, queuedProject);
  // The task is already in the queue: --top/--after only change the "Order", the file stays put.
  let r = await runCli(root, ['mv', 'BS-3', 'queue', '--top']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, new RegExp(escapeRe(ru('{id}: queue/ “{field}” {rank}', { id: 'BS-3', field: FIELD.order, rank: 5 }))));
  assert.match(read(root, 'docs/backlog/queue/BS-3-c.md'), fieldRe('order', ' 5\\n'));
  assert.ok(existsSync(path.join(root, 'docs/backlog/queue/BS-3-c.md')));
  r = await runCli(root, ['mv', '3', 'queue']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('{id} is already in queue/; give a position: --top, --after M or --restore'));
  r = await runCli(root, ['mv', '3', 'queue', '--after', '3']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('--after {id}: a task cannot follow itself'));
  r = await runCli(root, ['mv', '3', 'triage']);
  assert.equal(r.code, 0, r.err);
  r = await runCli(root, ['mv', '3', 'queue', '--after', '2']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/queue/BS-3-c.md'), fieldRe('order', ' 30\\n'));
});

test('mv: deferred adds its section; a second move there is refused', async (t) => {
  const root = cloneProject(t, queuedProject);
  let r = await runCli(root, ['mv', '2', 'deferred']);
  assert.equal(r.code, 0, r.err);
  const deferred = read(root, 'docs/backlog/deferred/BS-2-b.md');
  assert.match(deferred, new RegExp(`## ${SECTION.deferred}\\n\\n${escapeRe(ru('- **Deferred:** {date}', { date: '' }))}\\d{4}`));
  assert.doesNotMatch(deferred, new RegExp(FIELD.order));

  r = await runCli(root, ['mv', '2', 'deferred']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('{id} is already in {target}/', { target: 'deferred' }));
});

test('mv: an unknown status or an unknown task number is refused', async (t) => {
  const root = cloneProject(t, queuedProject);
  let r = await runCli(root, ['mv', '2', 'done']);
  assert.equal(r.code, 1);
  r = await runCli(root, ['mv', '7', 'queue']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('task {id} was not found in any status directory'));
});

test('mv: an --after refusal names the task with its prefix', async (t) => {
  const root = cloneProject(t, baseProject);
  await runCli(root, ['new', 'a', '--queue']);
  await runCli(root, ['new', 'b', '--queue']);
  await runCli(root, ['new', 'c']);
  put(root, 'docs/backlog/queue/BS-2-b.md', read(root, 'docs/backlog/queue/BS-2-b.md').replace(new RegExp(`${FIELD.order}:\\*\\* 20`), `${FIELD.order}:** x`));
  let r = await runCli(root, ['mv', '3', 'queue', '--after', '12']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('task {label} is not in the queue — --after expects a task from queue/', { label: 'BS-12' }));
  r = await runCli(root, ['mv', '3', 'queue', '--after', '2']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('queue task {label} has no integer “{field}” — fix it first', { label: 'BS-2' }));
});

test('mv: a ready "Deferred" section is not duplicated and a hint says to check it', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/backlog/queue/BS-1-ready.md', `${ruCard('BS-1', 'Ready', { order: 10, area: AREA })}\n## ${SECTION.deferred}\n\n${READY_REASON}\n${READY_RETURN}\n`);
  gitAll(root);
  const r = await runCli(root, ['mv', '1', 'deferred']);
  assert.equal(r.code, 0, r.err);
  const moved = read(root, 'docs/backlog/deferred/BS-1-ready.md');
  assert.equal((moved.match(new RegExp(`^## ${SECTION.deferred}$`, 'gm')) ?? []).length, 1);
  assert.ok(moved.includes(READY_REASON));
  assert.match(r.out, ruRe('section exists; check the reason and return condition'));
});

test('mv: a fenced-only section heading does not replace the real section', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/backlog/queue/BS-1-fenced.md', `${ruCard('BS-1', 'Fenced', { order: 10, area: AREA })}\n\`\`\`markdown\n## ${SECTION.deferred}\n${ru('- **Reason:** [TODO]').replace('[TODO]', 'example')}\n\`\`\`\n`);
  gitAll(root);
  const r = await runCli(root, ['mv', '1', 'deferred']);
  assert.equal(r.code, 0, r.err);
  const moved = read(root, 'docs/backlog/deferred/BS-1-fenced.md');
  assert.equal((moved.match(new RegExp(`^## ${SECTION.deferred}$`, 'gm')) ?? []).length, 2);
  assert.match(moved, new RegExp(`## ${SECTION.deferred}\\n\\n${escapeRe(ru('- **Deferred:** {date}', { date: '' }))}`));
});

test('mv: a duplicated field is read first, queue --top collapses it, active removes it whole', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/backlog/queue/BS-1-duplicate.md', `# BS-1 · Duplicate\n\n- **${FIELD.order}:** 30\n- **Order:** 25\n- **${FIELD.area}:** ${AREA}\n`);
  put(root, 'docs/backlog/queue/BS-2-second.md', ruCard('BS-2', 'Second', { order: 10, area: AREA }));
  put(root, 'docs/backlog/queue/BS-3-third.md', ruCard('BS-3', 'Third', { order: 20, area: AREA }));
  gitAll(root);

  let r = await runCli(root, ['status']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /\n\s+30  BS-1 · Duplicate/);
  assert.equal((await runCli(root, ['lint'])).code, 1, 'lint must catch the duplicate before the command');

  r = await runCli(root, ['mv', '1', 'queue', '--top']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, new RegExp(escapeRe(ru('{id}: queue/ “{field}” {rank}', { id: 'BS-1', field: FIELD.order, rank: 5 }))));
  assert.equal(read(root, 'docs/backlog/queue/BS-1-duplicate.md'), ruCard('BS-1', 'Duplicate', { order: 5, area: AREA }));
  r = await runCli(root, ['status']);
  assert.match(r.out, /\n\s+5  BS-1 · Duplicate/);
  assert.equal((await runCli(root, ['lint'])).code, 0);

  r = await runCli(root, ['mv', '1', 'active']);
  assert.equal(r.code, 0, r.err);
  const active = read(root, 'docs/backlog/active/BS-1-duplicate.md');
  assert.doesNotMatch(active, new RegExp(`(?:Order|${FIELD.order}):`));
  assert.equal((await runCli(root, ['lint'])).code, 0);
});

test('mv: leaving the queue keeps the "Previous order", --restore puts the place back', async (t) => {
  const root = cloneProject(t, baseProject);
  await runCli(root, ['new', 'a', '--queue']); // 10
  await runCli(root, ['new', 'b', '--queue']); // 20
  await runCli(root, ['new', 'c', '--queue']); // 30
  for (const n of ['1-a', '2-b', '3-c']) fillArea(root, `docs/backlog/queue/BS-${n}.md`);
  gitAll(root);

  // Leaving the queue: no active "Order", but the rank is not lost.
  let r = await runCli(root, ['mv', '2', 'active']);
  assert.equal(r.code, 0, r.err);
  const active = read(root, 'docs/backlog/active/BS-2-b.md');
  assert.doesNotMatch(active, fieldRe('order'));
  assert.match(active, fieldRe('previousOrder', ' 20\\n'));
  assert.equal((await runCli(root, ['lint'])).code, 0, 'a saved rank outside queue/ does not redden the fields gate');

  // The place is free — the task takes exactly it, the saved number is removed.
  r = await runCli(root, ['mv', '2', 'queue', '--restore']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, ruRe('“{field}” {saved} restored', { field: FIELD.order, saved: 20 }));
  const back = read(root, 'docs/backlog/queue/BS-2-b.md');
  assert.match(back, fieldRe('order', ' 20\\n'));
  assert.doesNotMatch(back, new RegExp(FIELD.previousOrder));
  assert.equal((await runCli(root, ['lint'])).code, 0);

  // The saved number is gone: a refusal, not a quiet placement at the end.
  r = await runCli(root, ['mv', '2', 'queue', '--restore']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('no “{label}” field on {missing} — no position was saved', { label: FIELD.previousOrder }));
  assert.match(read(root, 'docs/backlog/queue/BS-2-b.md'), fieldRe('order', ' 20\\n'));
});

test('mv --restore: a taken place — the nearest free one, a tight queue is renumbered', async (t) => {
  const root = cloneProject(t, baseProject);
  await runCli(root, ['new', 'a', '--queue']); // 10
  await runCli(root, ['new', 'b', '--queue']); // 20
  await runCli(root, ['new', 'c', '--queue']); // 30
  for (const n of ['1-a', '2-b', '3-c']) fillArea(root, `docs/backlog/queue/BS-${n}.md`);
  gitAll(root);

  assert.equal((await runCli(root, ['mv', '2', 'active'])).code, 0); // "Previous order" 20
  assert.equal((await runCli(root, ['mv', '3', 'queue', '--after', '1'])).code, 0); // BS-3 took 20
  let r = await runCli(root, ['mv', '2', 'queue', '--restore']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, ruRe('saved position {saved} is taken — “{field}” {rank}', { saved: 20, field: FIELD.order, rank: 15 }));
  assert.match(read(root, 'docs/backlog/queue/BS-2-b.md'), fieldRe('order', ' 15\\n'));
  assert.equal((await runCli(root, ['lint'])).code, 0);

  // No whole place between the neighbour and the taken rank — the queue is renumbered in steps
  // of 10, and the restored task stays ahead of the one that took its number.
  put(root, 'docs/backlog/queue/BS-1-a.md', ruCard('BS-1', 'a', { order: 10, area: AREA }));
  put(root, 'docs/backlog/queue/BS-2-b.md', ruCard('BS-2', 'b', { order: 11, area: AREA }));
  put(root, 'docs/backlog/active/BS-3-c.md', ruCard('BS-3', 'c', { previousOrder: 11, area: AREA, taken: '2026-09-01' }));
  rmSync(path.join(root, 'docs/backlog/queue/BS-3-c.md'));
  gitAll(root);
  r = await runCli(root, ['mv', '3', 'queue', '--restore']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, ruRe('queue renumbered in steps of 10: {renumbered} files'));
  const ranks = ['1-a', '3-c', '2-b'].map((n) => rankOf(root, n));
  assert.deepEqual(ranks, ['10', '20', '30']);
  assert.equal((await runCli(root, ['lint'])).code, 0);
});

test('mv --restore: outside queue, with another flag and on a batch — refusals; a non-integer number — a refusal', async (t) => {
  const root = cloneProject(t, baseProject);
  await runCli(root, ['new', 'a', '--queue']);
  await runCli(root, ['new', 'b', '--queue']);
  for (const n of ['1-a', '2-b']) fillArea(root, `docs/backlog/queue/BS-${n}.md`);
  gitAll(root);

  let r = await runCli(root, ['mv', '1', 'active', '--restore']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('--top, --after and --restore are only valid when moving to queue'));
  r = await runCli(root, ['mv', '1', 'queue', '--restore', '--top']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('{flags} cannot be used together: there is one position', { flags: `--top${ru(' and ')}--restore` }));
  r = await runCli(root, ['mv', '1', '2', 'queue', '--top']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('several numbers have no single position: --top and --after take one number; --restore reads the number from each task header'));
  // A --restore batch is allowed, but without saved numbers it refuses whole, naming each task.
  r = await runCli(root, ['mv', '1', '2', 'queue', '--restore']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('no “{label}” field on {missing} — no position was saved', { label: FIELD.previousOrder, missing: 'BS-1, BS-2' }));
  for (const n of ['1-a', '2-b']) assert.ok(existsSync(path.join(root, `docs/backlog/queue/BS-${n}.md`)), 'a batch refusal moves no task');

  put(root, 'docs/backlog/active/BS-3-c.md', ruCard('BS-3', 'c', { previousOrder: 'high', area: AREA, taken: '2026-09-01' }));
  gitAll(root);
  r = await runCli(root, ['mv', '3', 'queue', '--restore']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('“{label}” on {broken} is not an integer', { label: FIELD.previousOrder, broken: 'BS-3' }));
  assert.ok(existsSync(path.join(root, 'docs/backlog/active/BS-3-c.md')), 'the refusal is visible before the move');
});

test('mv --restore: the outcome of a batch does not depend on the argument order', async (t) => {
  // Saved numbers 10 and 11 on a tight, taken queue: whoever stood first decided how the
  // neighbours were renumbered. Both call forms must give one queue.
  const restore = async (ids) => {
    const root = cloneProject(t, baseProject);
    put(root, 'docs/backlog/queue/BS-5-e.md', ruCard('BS-5', 'e', { order: 10, area: AREA }));
    put(root, 'docs/backlog/queue/BS-6-f.md', ruCard('BS-6', 'f', { order: 11, area: AREA }));
    put(root, 'docs/backlog/active/BS-1-a.md', ruCard('BS-1', 'a', { previousOrder: 10, area: AREA, taken: '2026-09-01' }));
    put(root, 'docs/backlog/active/BS-2-b.md', ruCard('BS-2', 'b', { previousOrder: 11, area: AREA, taken: '2026-09-01' }));
    gitAll(root);
    const r = await runCli(root, ['mv', ...ids, 'queue', '--restore']);
    assert.equal(r.code, 0, r.err);
    assert.equal((await runCli(root, ['lint'])).code, 0);
    return ['1-a', '5-e', '2-b', '6-f'].map((n) => rankOf(root, n));
  };
  assert.deepEqual(await restore(['1', '2']), ['5', '10', '20', '30']);
  assert.deepEqual(await restore(['2', '1']), ['5', '10', '20', '30']);
});

test('mv --restore: a wide gap before a taken number does not lead a task ahead of its batch neighbour', async (t) => {
  const root = cloneProject(t, baseProject);
  // Queue 7/12, batch 13, 10, 8, 13. BS-2 (10) finds its place taken and stands at 5; BS-3 (8)
  // with a free number behind it stands before it, not on its own 8.
  put(root, 'docs/backlog/queue/BS-5-e.md', ruCard('BS-5', 'e', { order: 7, area: AREA }));
  put(root, 'docs/backlog/queue/BS-6-f.md', ruCard('BS-6', 'f', { order: 12, area: AREA }));
  for (const [n, slug, saved] of [['1', 'a', 13], ['2', 'b', 10], ['3', 'c', 8], ['4', 'd', 13]]) {
    put(root, `docs/backlog/active/BS-${n}-${slug}.md`, ruCard(`BS-${n}`, slug, { previousOrder: saved, area: AREA, taken: '2026-09-01' }));
  }
  gitAll(root);

  const r = await runCli(root, ['mv', '1', '2', '3', '4', 'queue', '--restore']);
  assert.equal(r.code, 0, r.err);
  const rank = (n) => Number(rankOf(root, n));
  const batch = ['3-c', '2-b', '1-a', '4-d'];
  assert.deepEqual(batch.map(rank), [...batch.map(rank)].sort((a, b) => a - b), 'the batch stands in ascending order of the saved numbers 8, 10, 13, 13');
  assert.deepEqual(['3-c', '2-b', '5-e', '6-f', '1-a', '4-d'].map(rank), [2, 5, 10, 20, 30, 40]);
  assert.match(r.out, ruRe('saved position {saved} falls behind {id} from the same call — “{field}” {rank}, ahead of it', { saved: 8, id: 'BS-2', field: FIELD.order, rank: 2 }));
  assert.match(r.out, ruRe('saved position {saved} is taken — “{field}” {rank}', { saved: 10, field: FIELD.order, rank: 5 }));
  assert.equal((await runCli(root, ['lint'])).code, 0);
});

test('mv --restore: the renumbering summary counts files, not hits', async (t) => {
  const root = cloneProject(t, baseProject);
  // Three tasks on one saved place with rank 1 taken: the first and the third renumber the
  // queue, and BS-4 lands in the renumbered ones twice in one call.
  put(root, 'docs/backlog/queue/BS-4-d.md', ruCard('BS-4', 'd', { order: 1, area: AREA }));
  for (const [n, slug] of [['1', 'a'], ['2', 'b'], ['3', 'c']]) {
    put(root, `docs/backlog/active/BS-${n}-${slug}.md`, ruCard(`BS-${n}`, slug, { previousOrder: 1, area: AREA, taken: '2026-09-01' }));
  }
  gitAll(root);

  const r = await runCli(root, ['mv', '1', '2', '3', 'queue', '--restore']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, ruRe('queue renumbered in steps of 10: {renumbered} files', { renumbered: 3 }));
  assert.deepEqual(['1-a', '2-b', '3-c', '4-d'].map((n) => rankOf(root, n)), ['10', '20', '30', '40']);
  assert.equal((await runCli(root, ['lint'])).code, 0);
});

test('mv N queue without --restore: the dropped place is named aloud, in a batch — for each task', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/backlog/active/BS-1-a.md', ruCard('BS-1', 'a', { previousOrder: 20, area: AREA, taken: '2026-09-01' }));
  put(root, 'docs/backlog/active/BS-2-b.md', ruCard('BS-2', 'b', { previousOrder: 30, area: AREA, taken: '2026-09-01' }));
  put(root, 'docs/backlog/active/BS-3-c.md', ruCard('BS-3', 'c', { area: AREA, taken: '2026-09-01' }));
  gitAll(root);

  const r = await runCli(root, ['mv', '1', '2', '3', 'queue']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, ruRe('{id}: saved position {dropped} discarded — --restore would have put it back', { id: 'BS-1', dropped: 20 }));
  assert.match(r.out, ruRe('{id}: saved position {dropped} discarded — --restore would have put it back', { id: 'BS-2', dropped: 30 }));
  assert.equal(r.out.split('\n').filter((line) => DISCARDED.test(line)).length, 2, 'the command is silent about a task without a saved number');
  for (const n of ['1-a', '2-b', '3-c']) assert.doesNotMatch(read(root, `docs/backlog/queue/BS-${n}.md`), new RegExp(FIELD.previousOrder));
  assert.deepEqual(['1-a', '2-b', '3-c'].map((n) => rankOf(root, n)), ['10', '20', '30']);
  assert.equal((await runCli(root, ['lint'])).code, 0);
});

test('mv: --top on a tight queue renumbers the neighbours, from triage and within the queue', async (t) => {
  const rows = [
    { from: 'triage', target: '5', expect: { '5-e': 10, '4-d': 20, '3-c': 30, '2-b': 40, '1-a': 50 } },
    { from: 'queue', target: '1', expect: { '1-a': 10, '4-d': 20, '3-c': 30, '2-b': 40 } },
  ];
  for (const { from, target, expect } of rows) {
    const root = cloneProject(t, baseProject);
    await runCli(root, ['new', 'a', '--queue']); // 10
    await runCli(root, ['new', 'b', '--queue', '--top']); // 5
    await runCli(root, ['new', 'c', '--queue', '--top']); // 2
    await runCli(root, ['new', 'd', '--queue', '--top']); // 1
    if (from === 'triage') await runCli(root, ['new', 'e']);
    for (const n of ['1-a', '2-b', '3-c', '4-d']) fillArea(root, `docs/backlog/queue/BS-${n}.md`);
    if (from === 'triage') fillArea(root, 'docs/backlog/triage/BS-5-e.md');
    gitAll(root);
    const r = await runCli(root, ['mv', target, 'queue', '--top']);
    assert.equal(r.code, 0, `${from}: ${r.err}`);
    assert.match(r.out, ruRe('queue renumbered in steps of 10: {renumbered} files'), `${from}: the queue must be renumbered`);
    const ranks = Object.fromEntries(Object.keys(expect).map((n) => [n, Number(rankOf(root, n))]));
    assert.deepEqual(ranks, expect, `${from}: ranks after --top`);
    const lint = await runCli(root, ['lint']);
    assert.equal(lint.code, 0, `${from}: ${lint.err}`);
  }
});

const BOM = '﻿';
const withBom = (root, rel) => writeFileSync(path.join(root, rel), BOM + read(root, rel));
const startsWithBom = (root, rel) => readFileSync(path.join(root, rel)).subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]));

test('mv, renumbering and archive keep the UTF-8 BOM of a rewritten card', async (t) => {
  const root = cloneProject(t, baseProject);
  await runCli(root, ['new', 'a', '--queue']); // 10
  await runCli(root, ['new', 'b', '--queue', '--top']); // 5
  await runCli(root, ['new', 'c', '--queue', '--top']); // 2
  await runCli(root, ['new', 'd', '--queue', '--top']); // 1
  for (const n of ['1-a', '2-b', '3-c', '4-d']) withBom(root, `docs/backlog/queue/BS-${n}.md`);
  gitAll(root);

  let r = await runCli(root, ['mv', '1', 'queue', '--top']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, ruRe('queue renumbered in steps of 10: {renumbered} files'));
  for (const n of ['1-a', '2-b', '3-c', '4-d']) assert.ok(startsWithBom(root, `docs/backlog/queue/BS-${n}.md`), `renumbered ${n} keeps the BOM`);
  r = await runCli(root, ['mv', '4', 'active']);
  assert.equal(r.code, 0, r.err);
  assert.ok(startsWithBom(root, 'docs/backlog/active/BS-4-d.md'), 'mv keeps the BOM');

  put(root, 'docs/backlog/active/BS-5-e.md', `${BOM}${ruCard('BS-5', 'E', { area: AREA, taken: '2026-09-01' })}\nSee [f](BS-6-f.md).\n`);
  put(root, 'docs/backlog/active/BS-6-f.md', `${BOM}${ruCard('BS-6', 'F', { area: AREA, taken: '2026-09-01' })}\nSee [e](BS-5-e.md).\n`);
  gitAll(root);
  r = await runCli(root, ['archive', '5']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/archive/BS-5-e/task.md'), /See \[f\]\(\.\.\/\.\.\/backlog\/active\/BS-6-f\.md\)/);
  assert.ok(startsWithBom(root, 'docs/archive/BS-5-e/task.md'), 'archive keeps the BOM of a card whose link it rewrote');
  assert.match(read(root, 'docs/backlog/active/BS-6-f.md'), /See \[e\]\(\.\.\/\.\.\/archive\/BS-5-e\/task\.md\)/);
  assert.ok(startsWithBom(root, 'docs/backlog/active/BS-6-f.md'), 'a neighbour whose incoming link was rewritten keeps its BOM');
});

test('mv: a failed git ls-files refuses before touching the file; an untracked card still moves', { skip: process.platform === 'win32' }, async (t) => {
  const root = cloneProject(t, baseProject);
  const shim = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-git-shim-')));
  t.after(() => cleanup(shim));
  await runCli(root, ['new', 'a', '--queue']);
  gitAll(root);
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(path.join(shim, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "$KILL_ON" ] && kill -9 $$; done\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const r = await spawnCli(root, ['mv', '1', 'active'], { env: { KILL_ON: '--error-unmatch', PATH: `${shim}${path.delimiter}${process.env.PATH}` } });
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, killedRe('git ls-files --error-unmatch'));
  assert.doesNotMatch(r.err, ruRe('file is not tracked by git — moved without git mv'));
  assert.ok(existsSync(path.join(root, 'docs/backlog/queue/BS-1-a.md')), 'the card stays where it was');
  assert.ok(!existsSync(path.join(root, 'docs/backlog/active/BS-1-a.md')));
  assert.equal(runGit(root, ['status', '--porcelain']).stdout, '');

  await runCli(root, ['new', 'b', '--queue']);
  const untracked = await runCli(root, ['mv', '2', 'active']);
  assert.equal(untracked.code, 0, untracked.err);
  assert.match(untracked.err, ruRe('file is not tracked by git — moved without git mv'));
  assert.ok(existsSync(path.join(root, 'docs/backlog/active/BS-2-b.md')));
});

test('status: the summary and --json have the same composition', async (t) => {
  const root = cloneProject(t, baseProject);
  await runCli(root, ['new', 'a', '--queue', '--title', 'First']);
  await runCli(root, ['new', 'b', '--queue', '--title', 'Second']);
  await runCli(root, ['new', 'c', '--title', 'Idea']);
  await runCli(root, ['mv', '2', 'active']);
  let r = await runCli(root, ['status']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, new RegExp(`${ru('Active')} \\(1\\)\\n  BS-2 · Second — ${ru('taken')} \\d{4}`));
  assert.match(r.out, new RegExp(`${ru('Queue')} \\(1\\)\\n {4}10  BS-1 · First`));
  assert.match(r.out, /Triage \(1\)\n  BS-3 · Idea/);
  assert.match(r.out, new RegExp(`${ru('Archive')}: 0`));
  r = await runCli(root, ['status', '--json']);
  const s = JSON.parse(r.out);
  assert.equal(s.prefix, 'BS');
  assert.deepEqual(s.queue.map((q) => [q.id, q.order]), [['BS-1', 10]]);
  assert.equal(s.active[0].id, 'BS-2');
  assert.equal(s.triage[0].file, 'docs/backlog/triage/BS-3-c.md');
});

test('status: EN human output, JSON contract unchanged, RU metadata accepted', async (t) => {
  const root = makeProject(t, { lang: 'ru', git: false });
  put(root, 'backslop.json', '{"prefix":"BS","docs":"docs","gates":[],"lang":"en"}\n');
  put(root, 'docs/backlog/active/BS-1-mixed.md', ruCard('BS-1', 'Mixed', { created: '2026-09-01', taken: '2026-09-02' }));
  const human = await runCli(root, ['status']);
  assert.equal(human.code, 0, human.err);
  assert.match(human.out, /^Active \(1\)/);
  assert.match(human.out, /Queue \(0\)/);
  assert.match(human.out, /Archive: 0/);
  assert.doesNotMatch(human.out, CYRILLIC);
  const json = JSON.parse((await runCli(root, ['status', '--json'])).out);
  assert.deepEqual(json.active[0], {
    id: 'BS-1', title: 'Mixed', file: 'docs/backlog/active/BS-1-mixed.md', created: '2026-09-01', taken: '2026-09-02', cost: null,
  });
});

test('status --json: blank or missing created and taken are null, like area and cost', async (t) => {
  const root = makeProject(t, { lang: 'ru', git: false });
  put(root, 'backslop.json', '{"prefix":"BS","docs":"docs","gates":[],"lang":"en"}\n');
  put(root, 'docs/backlog/active/BS-1-a.md', '# BS-1 · A\n\n- **Created:**\n- **Taken:**\n');
  put(root, 'docs/backlog/triage/BS-2-b.md', '# BS-2 · B\n');
  put(root, 'docs/backlog/minor/BS-3-c.md', '# BS-3 · C\n\n- **Created:** 2026-09-01\n- **Cost:**\n');
  const r = await runCli(root, ['status', '--json']);
  assert.equal(r.code, 0, r.err);
  const s = JSON.parse(r.out);
  assert.equal(s.active[0].created, null);
  assert.equal(s.active[0].taken, null);
  assert.equal(s.triage[0].created, null);
  assert.deepEqual([s.minor[0].created, s.minor[0].area, s.minor[0].cost], ['2026-09-01', null, null]);
});

const REASON_STUB = ru('- **Reason:** [TODO]');

async function deferCard(root, reason) {
  await runCli(root, ['new', 'a', '--queue', '--title', 'First']);
  const moved = await runCli(root, ['mv', '1', 'deferred']);
  assert.equal(moved.code, 0, moved.err);
  const rel = 'docs/backlog/deferred/BS-1-a.md';
  const text = read(root, rel);
  assert.ok(text.includes(REASON_STUB), 'mv no longer writes the Reason stub this test fills');
  put(root, rel, text.replace(REASON_STUB, REASON_STUB.replace('[TODO]', reason)));
}

test('status: a deferred card shows its Reason text, without the label markup', async (t) => {
  const root = cloneProject(t, baseProject);
  await deferCard(root, 'waiting for the _reviewer_');
  const human = await runCli(root, ['status']);
  assert.equal(human.code, 0, human.err);
  assert.match(human.out, /\n {2}BS-1 · First — waiting for the _reviewer_\n/);
  assert.doesNotMatch(human.out, /\*\*/);
  const json = await runCli(root, ['status', '--json']);
  assert.equal(json.code, 0, json.err);
  assert.equal(JSON.parse(json.out).deferred[0].deferred, 'waiting for the _reviewer_');
});

test('status: an English-labelled Reason is read in a ru project, and a ru-labelled one in an en project', async (t) => {
  const root = makeProject(t, { lang: 'ru', git: false });
  const en = makeProject(t, { lang: 'ru', git: false });
  put(root, 'docs/backlog/deferred/BS-1-a.md', `# BS-1 · A\n\n## ${SECTION.deferred}\n\n- **Deferred:** 2026-10-02\n- **Reason:** english label\n- **Return condition:** later\n`);
  put(root, 'docs/backlog/deferred/BS-2-b.md', `# BS-2 · B\n\n## ${SECTION.deferred}\n\n${REASON_STUB.replace('[TODO]', 'localized label')}\n`);
  const s = JSON.parse((await runCli(root, ['status', '--json'])).out);
  assert.deepEqual(s.deferred.map((d) => d.deferred), ['english label', 'localized label']);
  put(en, 'backslop.json', '{"prefix":"BS","docs":"docs","gates":[],"lang":"en"}\n');
  put(en, 'docs/backlog/deferred/BS-1-a.md', `# BS-1 · A\n\n## ${SECTION.deferred}\n\n${REASON_STUB.replace('[TODO]', 'localized label in en')}\n`);
  const human = await runCli(en, ['status']);
  assert.equal(human.code, 0, human.err);
  assert.match(human.out, /\n {2}BS-1 · A — localized label in en\n/);
  assert.equal(JSON.parse((await runCli(en, ['status', '--json'])).out).deferred[0].deferred, 'localized label in en');
});

test('status: an empty or stub Reason, or no Deferred section, shows no deferred text', async (t) => {
  const root = makeProject(t, { lang: 'ru', git: false });
  put(root, 'docs/backlog/deferred/BS-1-a.md', `# BS-1 · A\n\n## ${SECTION.deferred}\n\n- **Deferred:** 2026-10-02\n${REASON_STUB}\n`);
  put(root, 'docs/backlog/deferred/BS-2-b.md', `# BS-2 · B\n\n## ${SECTION.deferred}\n\n- **Deferred:** 2026-10-02\n${REASON_STUB.replace(' [TODO]', '')}\n`);
  put(root, 'docs/backlog/deferred/BS-3-c.md', '# BS-3 · C\n');
  const human = await runCli(root, ['status']);
  assert.equal(human.code, 0, human.err);
  assert.match(human.out, new RegExp(`${ru('Deferred')} \\(3\\)\\n {2}BS-1 · A\\n {2}BS-2 · B\\n {2}BS-3 · C\\n`));
  const s = JSON.parse((await runCli(root, ['status', '--json'])).out);
  assert.deepEqual(s.deferred.map((d) => d.deferred), [null, null, null]);
});

test('status: a Deferred section without a Reason line shows its first line that is not a field', async (t) => {
  const root = makeProject(t, { lang: 'ru', git: false });
  const date = ru('- **Deferred:** {date}', { date: '2026-10-02' });
  put(root, 'docs/backlog/deferred/BS-1-a.md', `# BS-1 · A\n\n## ${SECTION.deferred}\n\n\nwaiting for the owner\n${date}\n`);
  put(root, 'docs/backlog/deferred/BS-2-b.md', `# BS-2 · B\n\n## ${SECTION.deferred}\n\n${date}\n`);
  put(root, 'docs/backlog/deferred/BS-3-c.md', `# BS-3 · C\n\n## ${SECTION.deferred}\n\n${date}\n- **Reasons:** a wrong label\n`);
  const human = await runCli(root, ['status']);
  assert.equal(human.code, 0, human.err);
  assert.ok(human.out.includes('\n  BS-1 · A — waiting for the owner\n  BS-2 · B\n  BS-3 · C\n'), human.out);
  const s = JSON.parse((await runCli(root, ['status', '--json'])).out);
  assert.deepEqual(s.deferred.map((d) => d.deferred), ['waiting for the owner', null, null]);
});

test('mv: a directory named like a task file in the flat docs/backlog/ — a refusal without a move and without a stack', async (t) => {
  const root = cloneProject(t, baseProject);
  mkdirSync(path.join(root, 'docs/backlog/BS-9-sub.md'));
  const r = await runCli(root, ['mv', '9', 'queue']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, ruRe('task {id} was not found in any status directory', { id: 'BS-9' }));
  assert.doesNotMatch(r.err, /EISDIR|node:fs/);
  assert.ok(existsSync(path.join(root, 'docs/backlog/BS-9-sub.md')), 'the directory stayed in place');
  assert.ok(!existsSync(path.join(root, 'docs/backlog/queue/BS-9-sub.md')));
});

test('mv: a taken destination is refused before the first move of the batch', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/backlog/queue/BS-1-a.md', ruCard('BS-1', 'A', { order: 10 }));
  put(root, 'docs/backlog/queue/BS-2-b.md', ruCard('BS-2', 'B', { order: 20 }));
  gitAll(root);
  mkdirSync(path.join(root, 'docs/backlog/active/BS-2-b.md'), { recursive: true });
  const before = runGit(root, ['status', '--porcelain']).stdout;
  let r = await runCli(root, ['mv', '1', '2', 'active']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, new RegExp(`^✖ ${ruRe('{rel} already exists — {id} cannot move onto it', { rel: 'docs/backlog/active/BS-2-b.md', id: 'BS-2' }).source}`));
  assert.doesNotMatch(r.err, /EISDIR|node:fs|\n\s+at /);
  assert.equal(runGit(root, ['status', '--porcelain']).stdout, before, 'the batch moved something before the refusal');

  rmSync(path.join(root, 'docs/backlog/active'), { recursive: true });
  put(root, 'docs/backlog/active', 'x\n');
  r = await runCli(root, ['mv', '1', 'active']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, new RegExp(`^✖ ${ruRe('{rel} is a file, expected a directory', { rel: 'docs/backlog/active' }).source}`));
  assert.ok(existsSync(path.join(root, 'docs/backlog/queue/BS-1-a.md')));
});

test('mv: incoming links to the task are rewritten, as in archive', async (t) => {
  const root = cloneProject(t, baseProject);
  await runCli(root, ['new', 'a', '--queue', '--title', 'A']);
  fillArea(root, 'docs/backlog/queue/BS-1-a.md');
  put(root, 'ROADMAP.md', '# Roadmap\n\nTask [BS-1](docs/backlog/queue/BS-1-a.md).\n');
  put(root, 'docs/backlog/triage/BS-2-b.md', `# BS-2 · B\n\nSee [BS-1](../queue/BS-1-a.md#${ANCHOR}).\n`);
  put(root, 'STATUS.md', 'In progress [BS-1](docs/backlog/queue/BS-1-a.md)\n');
  gitAll(root);
  const r = await runCli(root, ['mv', '1', 'active']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, ruRe('task links updated: {relinked}', { relinked: 'ROADMAP.md, STATUS.md, docs/backlog/triage/BS-2-b.md' }));
  assert.match(read(root, 'STATUS.md'), /\(docs\/backlog\/active\/BS-1-a\.md\)/);
  assert.match(read(root, 'ROADMAP.md'), /\(docs\/backlog\/active\/BS-1-a\.md\)/);
  assert.match(read(root, 'docs/backlog/triage/BS-2-b.md'), new RegExp(`\\(\\.\\./active/BS-1-a\\.md#${ANCHOR}\\)`));
  assert.equal((await runCli(root, ['lint'])).code, 0);
});

test('mv: a card linking to itself still resolves after the move, relative and rooted', async (t) => {
  const root = cloneProject(t, baseProject);
  await runCli(root, ['new', 'a', '--title', 'A']);
  fillArea(root, 'docs/backlog/triage/BS-1-a.md');
  put(root, 'docs/backlog/triage/BS-1-a.md', `${read(root, 'docs/backlog/triage/BS-1-a.md')}\n[self](BS-1-a.md#${ANCHOR}) [root](/docs/backlog/triage/BS-1-a.md)\n`);
  gitAll(root);
  const r = await runCli(root, ['mv', '1', 'queue']);
  assert.equal(r.code, 0, r.err);
  const card = read(root, 'docs/backlog/queue/BS-1-a.md');
  assert.match(card, new RegExp(`\\[self\\]\\(BS-1-a\\.md#${ANCHOR}\\) \\[root\\]\\(\\/docs\\/backlog\\/queue\\/BS-1-a\\.md\\)`));
  const lint = await runCli(root, ['lint']);
  assert.equal(lint.code, 0, lint.err);
});

test('mv: a percent-encoded link to the task moves with it and stays encoded', async (t) => {
  const root = projectWithDocs(t, 'my docs');
  await runCli(root, ['new', 'link-probe']);
  fillArea(root, 'my docs/backlog/triage/BS-1-link-probe.md');
  put(root, 'ROADMAP.md', '[encoded](my%20docs/backlog/triage/BS-1-link-probe.md) and [angled](<my docs/backlog/triage/BS-1-link-probe.md>)\n');
  gitAll(root);
  assert.equal((await runCli(root, ['lint'])).code, 0);
  const r = await runCli(root, ['mv', '1', 'queue']);
  assert.equal(r.code, 0, r.err);
  assert.equal(read(root, 'ROADMAP.md'),
    '[encoded](my%20docs/backlog/queue/BS-1-link-probe.md) and [angled](<my docs/backlog/queue/BS-1-link-probe.md>)\n');
  const lint = await runCli(root, ['lint']);
  assert.equal(lint.code, 0, lint.err);
});

test('mv: a file from the flat docs/backlog/ moves into a status directory with its outgoing links recalculated', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/reference/README.md', '# Reference\n');
  await runCli(root, ['new', 'a', '--queue']);
  fillArea(root, 'docs/backlog/queue/BS-1-a.md');
  put(root, 'docs/backlog/BS-5-flat.md', `${ruCard('BS-5', 'Flat', { area: '[x](../reference/README.md)' })}\nSee [BS-1](queue/BS-1-a.md) and [archive](../archive/README.md).\n`);
  put(root, 'ROADMAP.md', '# Roadmap\n\n[BS-5](docs/backlog/BS-5-flat.md)\n');
  gitAll(root);
  assert.equal((await runCli(root, ['lint'])).code, 1, 'a flat file is a layout error');
  const r = await runCli(root, ['mv', '5', 'queue']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /BS-5: backlog\/ → queue\/ \(docs\/backlog\/queue\/BS-5-flat\.md\)/);
  assert.match(r.out, ruRe('outgoing links recalculated from the new directory'));
  const moved = read(root, 'docs/backlog/queue/BS-5-flat.md');
  assert.match(moved, /\(\.\.\/\.\.\/reference\/README\.md\)/);
  assert.match(moved, /\[BS-1\]\(BS-1-a\.md\)/);
  assert.match(moved, /\(\.\.\/\.\.\/archive\/README\.md\)/);
  assert.match(moved, fieldRe('order', ' 20\\n'));
  assert.match(read(root, 'ROADMAP.md'), /\(docs\/backlog\/queue\/BS-5-flat\.md\)/);
  assert.equal((await runCli(root, ['lint'])).code, 0);
  // Between status directories the depth is the same: `../../reference/…` does not change, and
  // a link to the neighbour from the former directory gets `../queue/`.
  const again = await runCli(root, ['mv', '5', 'active']);
  assert.equal(again.code, 0, again.err);
  const active = read(root, 'docs/backlog/active/BS-5-flat.md');
  assert.match(active, /\(\.\.\/\.\.\/reference\/README\.md\)/);
  assert.match(active, /\[BS-1\]\(\.\.\/queue\/BS-1-a\.md\)/);
  assert.equal((await runCli(root, ['lint'])).code, 0);
});

test('mv: a batch of numbers in one call; a refusal on any of them — all or nothing', async (t) => {
  const root = cloneProject(t, baseProject);
  for (const slug of ['a', 'b', 'c']) assert.equal((await runCli(root, ['new', slug, '--queue'])).code, 0);
  for (const n of [1, 2, 3]) fillArea(root, `docs/backlog/queue/BS-${n}-${'abc'[n - 1]}.md`);
  gitAll(root, 'queue');

  // A refusal on a nonexistent number in the middle of the batch moves no file.
  let r = await runCli(root, ['mv', '1', '99', '3', 'active']);
  assert.equal(r.code, 1);
  assert.match(r.err, /BS-99/);
  for (const n of [1, 2, 3]) assert.ok(existsSync(path.join(root, `docs/backlog/queue/BS-${n}-${'abc'[n - 1]}.md`)), `BS-${n} was touched by the refusal`);

  r = await runCli(root, ['mv', '1', '2', '3', 'active']);
  assert.equal(r.code, 0, r.err);
  for (const n of [1, 2, 3]) {
    const file = path.join(root, `docs/backlog/active/BS-${n}-${'abc'[n - 1]}.md`);
    assert.ok(existsSync(file), `BS-${n} did not move`);
    assert.match(read(root, `docs/backlog/active/BS-${n}-${'abc'[n - 1]}.md`), fieldRe('taken', ' \\d{4}-\\d{2}-\\d{2}\\n'));
    assert.doesNotMatch(read(root, `docs/backlog/active/BS-${n}-${'abc'[n - 1]}.md`), new RegExp(FIELD.order));
  }
  assert.equal((r.out.match(/→ active\//g) ?? []).length, 3, 'an ok line for each number');

  // Back to the queue as a batch: each has its own order, no duplicate.
  r = await runCli(root, ['mv', '1', '2', '3', 'queue']);
  assert.equal(r.code, 0, r.err);
  const ranks = [1, 2, 3].map((n) => rankOf(root, `${n}-${'abc'[n - 1]}`));
  assert.equal(new Set(ranks).size, 3, `the orders coincided: ${ranks.join(', ')}`);
  assert.equal((await runCli(root, ['lint'])).code, 0);

  // The same number twice in a batch — a refusal before the move.
  r = await runCli(root, ['mv', '1', '1', 'active']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('{id} is named twice in the call'));
  assert.ok(existsSync(path.join(root, 'docs/backlog/queue/BS-1-a.md')));
});

test('mv: a failed git mv names the exit code in the project language', { skip: process.platform === 'win32' }, async (t) => {
  const root = cloneProject(t, baseProject);
  const shim = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-git-shim-')));
  t.after(() => cleanup(shim));
  const cfg = JSON.parse(read(root, 'backslop.json'));
  put(root, 'backslop.json', `${JSON.stringify({ ...cfg, lang: 'en' }, null, 2)}\n`);
  assert.equal((await runCli(root, ['new', 'a'])).code, 0);
  gitAll(root);
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  writeFileSync(path.join(shim, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = mv ] && exit 1; done\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const r = await runCli(root, ['mv', '1', 'queue'], { env: { PATH: `${shim}${path.delimiter}${process.env.PATH}` } });
  assert.equal(r.code, 1);
  assert.match(r.err, /^✖ git mv -- .*: exit code 1$/m);
});

test('mv in an en project quotes the Order field with English quotes', async (t) => {
  const root = cloneProject(t, baseProject);
  const cfg = JSON.parse(read(root, 'backslop.json'));
  put(root, 'backslop.json', `${JSON.stringify({ ...cfg, lang: 'en' }, null, 2)}\n`);
  assert.equal((await runCli(root, ['new', 'one', '--queue'])).code, 0);
  assert.equal((await runCli(root, ['new', 'two', '--queue'])).code, 0);
  const r = await runCli(root, ['mv', '2', 'queue', '--top']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^✔ BS-2: queue\/ “Order” \d+$/m);
});

test('mv with several numbers: refusals and the reference never call the numbers of one call a batch', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'backslop.json', `${JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), lang: 'en' }, null, 2)}\n`);
  await runCli(root, ['new', 'a', '--queue']);
  await runCli(root, ['new', 'b', '--queue']);
  gitAll(root);

  let r = await runCli(root, ['mv', '1', '2', 'queue', '--top']);
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.err, /batch/i);
  r = await runCli(root, ['mv', '1', '1', 'active']);
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.err, /batch/i);

  const cliDoc = readFileSync(new URL('../../../docs/reference/02-cli.md', import.meta.url), 'utf8');
  assert.match(cliDoc, /`mv <N\.\.\.> <triage\\\|queue\\\|active\\\|deferred\\\|minor>`/);
  assert.doesNotMatch(cliDoc, /\bbatch/i);
  assert.doesNotMatch(readFileSync(new URL('../../../docs/adr/adr-049-queue-order.md', import.meta.url), 'utf8'), /\bbatch/i);
});

test('mv N minor: a Cost above minor without the hypothesis mark is refused before any move, naming the level', async (t) => {
  const root = cloneProject(t, baseProject);
  await runCli(root, ['new', 'base', '--queue', '--title', 'Base']);
  await runCli(root, ['new', 'blocking', '--parent', '1', '--cost', 'critical', '--title', 'Blocking']);
  await runCli(root, ['new', 'high', '--parent', '1', '--cost', 'major', '--title', 'High']);
  await runCli(root, ['new', 'plain', '--parent', '1', '--title', 'Plain']);
  const files = ['docs/backlog/triage/BS-1.1-blocking.md', 'docs/backlog/triage/BS-1.2-high.md', 'docs/backlog/triage/BS-1.3-plain.md'];
  const before = files.map((rel) => read(root, rel));
  const evidence = 'docs/backlog/README.md:15 — presumably';
  let r = await runCli(root, ['mv', '1.3', '1.2', '1.1', 'minor']);
  assert.equal(r.code, 1, r.out);
  r = await runCli(root, ['mv', '1.3', '1.2', '1.1', 'minor', '--evidence', evidence]);
  assert.equal(r.code, 1, r.out);
  r = await runCli(root, ['mv', '1.2', 'minor', '--evidence', evidence]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, ruRe('{items}: a Cost above minor needs the hypothesis mark in minor/ — such a finding is fixed now, not queued for a batch. Write the field as “{example}” by hand, or file the finding again with {cli} new <slug> --parent N --minor --cost <level> --hypothesis --evidence "…"', { items: 'BS-1.2 major', example: `major (${ru('hypothesis')})`, cli: ANY }));
  r = await runCli(root, ['mv', '1.1', 'minor', '--evidence', evidence]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, /BS-1\.1 critical/);
  assert.deepEqual(files.map((rel) => read(root, rel)), before, 'a refusal moves and writes nothing');
  assert.ok(!existsSync(path.join(root, 'docs/backlog/minor/BS-1.2-high.md')));

  put(root, files[1], read(root, files[1]).replace(/(- \*\*[^*]+:\*\* )major\n/, `$1major (${ru('hypothesis')})\n`));
  r = await runCli(root, ['mv', '1.2', 'minor', '--evidence', evidence]);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/backlog/minor/BS-1.2-high.md'), fieldRe('cost', ` major \\(${ru('hypothesis')}\\)\n`));
  assert.doesNotMatch((await runCli(root, ['lint'])).err, /✖ docs\/backlog\/minor\/BS-1\.2/);
});

test('mv N minor appends "Cost: minor"; status prints minor by area and returns them in JSON', async (t) => {
  const root = cloneProject(t, baseProject);
  await runCli(root, ['new', 'base', '--queue', '--title', 'Base']);
  await runCli(root, ['new', 'idea', '--title', 'Idea']);
  let r = await runCli(root, ['mv', '2', 'minor', '--evidence', 'docs/backlog/README.md:15 — presumably']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, ruRe('“{field}: minor” added — adjust it if this is a hypothesis of a costlier finding', { field: FIELD.cost }));
  assert.match(read(root, 'docs/backlog/minor/BS-2-idea.md'), fieldRe('cost', ' minor\\n'));
  r = await runCli(root, ['mv', '2', 'minor']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('{id} is already in {target}/', { target: 'minor' }));

  await runCli(root, ['new', 'late', '--parent', '1', '--minor', '--title', 'Late', '--evidence', 'docs/backlog/README.md:13']);
  put(root, 'docs/backlog/minor/BS-1.1-late.md', ruCard('BS-1.1', 'Late', { area: '[02. CLI](../../reference/02-cli.md)', created: '2026-09-18', parent: 'BS-1', cost: 'minor' }));
  await runCli(root, ['new', 'early', '--parent', '1', '--minor', '--title', 'Early', '--evidence', 'docs/backlog/README.md:21']);
  put(root, 'docs/backlog/minor/BS-1.2-early.md', ruCard('BS-1.2', 'Early', { area: '[01. Layout](../../reference/01-layout.md)', created: '2026-09-18', parent: 'BS-1', cost: `major (${ru('hypothesis')})` }));
  r = await runCli(root, ['status']);
  assert.equal(r.code, 0, r.err);
  assert.ok(r.out.includes(`Minor (3)\n  [01. Layout] BS-1.2 · Early — major (${ru('hypothesis')})\n  [02. CLI] BS-1.1 · Late — minor\n  [${ru('no scope')}] BS-2 · Idea — minor\n${ru('Archive')}: 0`), r.out);
  const s = JSON.parse((await runCli(root, ['status', '--json'])).out);
  assert.deepEqual(s.minor.map((m) => [m.id, m.area, m.cost]), [
    ['BS-1.2', '[01. Layout](../../reference/01-layout.md)', `major (${ru('hypothesis')})`],
    ['BS-1.1', '[02. CLI](../../reference/02-cli.md)', 'minor'],
    ['BS-2', null, 'minor'],
  ]);
  assert.equal(s.minor[2].file, 'docs/backlog/minor/BS-2-idea.md');
});

test('mv N.k minor: without evidence — a refusal before the move; with --evidence the setup stubs are removed, "Context" becomes "Evidence", lint is silent on the entry', async (t) => {
  const root = cloneProject(t, baseProject);
  assert.equal((await runCli(root, ['new', 'base', '--queue', '--title', 'Base'])).code, 0);
  assert.equal((await runCli(root, ['new', 'finding', '--parent', '1'])).code, 0);
  const triage = 'docs/backlog/triage/BS-1.1-finding.md';
  const before = read(root, triage);

  let r = await runCli(root, ['mv', '1.1', 'minor']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, ruRe('{ids}: no evidence for minor/ — the “Evidence” section is missing, empty, or a [TODO] placeholder, and the entry goes to a batch without review.', { ids: 'BS-1.1' }));
  assert.match(r.err, ruRe('Give it with the flag: {cli} mv N minor --evidence "…" — a path with a line, a command with its output and exit code, or a measurement with a number.'));
  assert.equal(read(root, triage), before, 'a refusal before the move: the card is in place and untouched');

  r = await runCli(root, ['mv', '1.1', 'minor', '--evidence', 'lib/mv.js:95 → "Cost" appended, no "Evidence"']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, ruRe('placeholder-only sections removed: {sections}', { sections: ['work', 'verification'].map((k) => ru('“{name}”', { name: SECTION[k] })).join(', ') }));
  assert.match(r.out, ruRe('“Context” became “Evidence”'));
  const card = read(root, 'docs/backlog/minor/BS-1.1-finding.md');
  assert.match(card, new RegExp(`## ${SECTION.evidence}\\n\\n${escapeRe(found('BS-1'))}\\n${SECTION.evidence}: lib/mv\\.js:95 → "Cost" appended, no "Evidence"\\n`));
  assert.doesNotMatch(card, new RegExp(`\\[TODO|## ${SECTION.context}|## ${SECTION.work}|## ${SECTION.outOfScope}|## ${SECTION.verification}`));
  assert.match(card, fieldRe('cost', ' minor\\n'));
  assert.ok(card.endsWith('\n') && !card.endsWith('\n\n'), 'the file tail is one newline');
  assert.doesNotMatch((await runCli(root, ['lint'])).err, /✖ docs\/backlog\/minor\/BS-1\.1/, 'a minor/ entry does not redden the gate');
});

test('mv N minor cuts a numbered item and a task box stub and blanks the placeholder cell of a row with written text', async (t) => {
  const root = cloneProject(t, baseProject);
  const rows = '| a | b |\n|---|---|\n| done | [TODO] |\n\n1. [TODO]\n- [ ] [TODO]\n';
  put(root, 'docs/backlog/triage/BS-1-a.md', ruCard('BS-1', 'A', {}, [['context', 'measured'], ['work', rows.trimEnd()]]));
  const r = await runCli(root, ['mv', '1', 'minor', '--evidence', 'lib/x.js:1 — exit 1']);
  assert.equal(r.code, 0, r.err);
  const moved = read(root, 'docs/backlog/minor/BS-1-a.md');
  assert.ok(moved.includes(`## ${SECTION.work}\n\n| a | b |\n|---|---|\n| done |`), moved);
  assert.doesNotMatch(moved, /\[TODO|^1\. |^- \[ \]/m, 'no line that gate 4 rejects stays');
  assert.doesNotMatch((await runCli(root, ['lint'])).err, /✖ docs\/backlog\/minor\/BS-1-a\.md/, 'a card that passes mv passes lint');
});

test('mv N minor cuts a stub of any section but Evidence, so a card that passes mv passes lint', async (t) => {
  for (const [lang, notes, evidence] of [['ru', 'Notes', SECTION.evidence], ['en', 'Notes', 'Evidence']]) {
    const root = cloneProject(t, baseProject);
    put(root, 'backslop.json', `${JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), lang }, null, 2)}\n`);
    put(root, 'docs/backlog/triage/BS-1-a.md', `# BS-1 · A\n\n## ${evidence}\n\nmeasured\n\n## ${notes}\n\ndescription\n- [TODO]\n1. [TODO: x]\n`);
    const r = await runCli(root, ['mv', '1', 'minor']);
    assert.equal(r.code, 0, `${lang}: ${r.err}`);
    const moved = read(root, 'docs/backlog/minor/BS-1-a.md');
    assert.ok(moved.includes(`## ${notes}\n\ndescription\n`), `${lang}: ${moved}`);
    assert.doesNotMatch(moved, /\[TODO/, lang);
    assert.equal((await runCli(root, ['lint'])).code, 0, `${lang}: lint after mv`);
  }
});

test('mv N minor cuts an all-placeholder Evidence table row and puts the evidence line after a blank line', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/backlog/triage/BS-1-a.md', `# BS-1 · A\n\n## ${SECTION.evidence}\n\n| file | result |\n|---|---|\n| [TODO] | [TODO] |\n`);
  const r = await runCli(root, ['mv', '1', 'minor', '--evidence', 'rc 1']);
  assert.equal(r.code, 0, r.err);
  const moved = read(root, 'docs/backlog/minor/BS-1-a.md');
  assert.ok(moved.endsWith(`|---|---|\n\n${SECTION.evidence}: rc 1\n`), moved);
  assert.doesNotMatch(moved, /\[TODO/);
});

test('mv N minor reads an Evidence stub by the gate 4 line rule: numbered item, task box, table cell', async (t) => {
  const stubs = ['1. [TODO: command]', '- [ ] [TODO]', '| lib/x.js:1 | [TODO] |'];
  for (const stub of stubs) {
    const root = cloneProject(t, baseProject);
    const card = 'docs/backlog/triage/BS-1-a.md';
    put(root, card, `# BS-1 · A\n\n## ${SECTION.evidence}\n\n${stub}\n`);
    let r = await runCli(root, ['mv', '1', 'minor']);
    assert.equal(r.code, 1, `${stub}: ${r.out}`);
    assert.match(r.err, NO_EVIDENCE, stub);
    assert.ok(existsSync(path.join(root, card)), `${stub}: refused before the move`);
    r = await runCli(root, ['mv', '1', 'minor', '--evidence', 'rc 1 on the base']);
    assert.equal(r.code, 0, `${stub}: ${r.err}`);
    const moved = read(root, 'docs/backlog/minor/BS-1-a.md');
    assert.match(moved, new RegExp(`^${SECTION.evidence}: rc 1 on the base$`, 'm'), stub);
    assert.doesNotMatch(moved, /\[TODO/, `${stub}: the stub is replaced`);
    assert.equal(moved.includes('lib/x.js:1'), stub.startsWith('|'), `${stub}: a written cell survives`);
    assert.doesNotMatch((await runCli(root, ['lint'])).err, /✖ docs\/backlog\/minor\/BS-1-a\.md/, stub);
  }
});

test('mv N minor keeps the written cells of every Evidence table row that has a placeholder cell', async (t) => {
  const root = cloneProject(t, baseProject);
  const table = '| file | result |\n|---|---|\n| lib/x.js:1 | [TODO] |\n| lib/y.js:2 | [TODO] |\n';
  put(root, 'docs/backlog/triage/BS-1-a.md', `# BS-1 · A\n\n## ${SECTION.evidence}\n\n${table}`);
  const r = await runCli(root, ['mv', '1', 'minor', '--evidence', 'rc 1']);
  assert.equal(r.code, 0, r.err);
  const moved = read(root, 'docs/backlog/minor/BS-1-a.md');
  assert.ok(moved.includes('| lib/x.js:1 |') && moved.includes('| lib/y.js:2 |'), moved);
  assert.match(moved, new RegExp(`^${SECTION.evidence}: rc 1$`, 'm'));
  assert.doesNotMatch((await runCli(root, ['lint'])).err, /✖ docs\/backlog\/minor\/BS-1-a\.md/);
});

test('mv N minor refuses when the only Evidence line has a [TODO field name and a placeholder value', async (t) => {
  const root = cloneProject(t, baseProject);
  const card = 'docs/backlog/triage/BS-1-a.md';
  put(root, card, `# BS-1 · A\n\n## ${SECTION.evidence}\n\n- [TODO] note: [TODO: x]\n`);
  const r = await runCli(root, ['mv', '1', 'minor']);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, NO_EVIDENCE);
  assert.ok(existsSync(path.join(root, card)), 'refused before the move');
});

test('mv N minor cuts a statement line with a [TODO field name and a placeholder value, keeps the written text', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/backlog/triage/BS-1-a.md', `# BS-1 · A\n\n## ${SECTION.evidence}\n\nmeasured\n\n## ${SECTION.work}\n\ndo it by hand\n- [TODO] note: [TODO: x]\n`);
  const r = await runCli(root, ['mv', '1', 'minor']);
  assert.equal(r.code, 0, r.err);
  const moved = read(root, 'docs/backlog/minor/BS-1-a.md');
  assert.match(moved, new RegExp(`## ${SECTION.work}\\n\\ndo it by hand\\n`));
  assert.doesNotMatch(moved, /\[TODO/);
});

test('mv N minor keeps a Scope that only starts with [TODO and blanks the placeholder from new', async (t) => {
  const root = cloneProject(t, baseProject);
  assert.equal((await runCli(root, ['new', 'area-probe'])).code, 0);
  assert.equal((await runCli(root, ['new', 'area-stub'])).code, 0);
  const probe = 'docs/backlog/triage/BS-1-area-probe.md';
  put(root, probe, read(root, probe).replace(new RegExp(`- \\*\\*${FIELD.area}:\\*\\* .*`), `- **${FIELD.area}:** [TODO] owner decides; notes kept here`));
  const stub = 'docs/backlog/triage/BS-2-area-stub.md';
  put(root, stub, read(root, stub).replace(new RegExp(`- \\*\\*${FIELD.area}:\\*\\* .*`), `- **${FIELD.area}:** [TODO: section](../../reference/README.md)`));
  for (const id of ['1', '2']) assert.equal((await runCli(root, ['mv', id, 'minor', '--evidence', 'lib/mv.js:1'])).code, 0);
  assert.match(read(root, 'docs/backlog/minor/BS-1-area-probe.md'), new RegExp(`^- \\*\\*${FIELD.area}:\\*\\* \\[TODO\\] owner decides; notes kept here$`, 'm'));
  assert.match(read(root, 'docs/backlog/minor/BS-2-area-stub.md'), new RegExp(`^- \\*\\*${FIELD.area}:\\*\\*[ \\t]*$`, 'm'));
});

test('mv N minor: written text stays, a ready "Evidence" needs no flag, the flag refusals', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'docs/backlog/triage/BS-1-a.md', ruCard('BS-1', 'A', { area: '[TODO: section]' }, [['context', 'Why: measured lint → exit 1.'], ['work', '- [TODO]\n- fix the refusal'], ['outOfScope', '- [TODO]'], ['verification', '```\n[TODO] in the example\n```']]));
  put(root, 'docs/backlog/triage/BS-2-b.md', ruCard('BS-2', 'B', {}, [['context', 'history'], ['evidence', 'lib/x.js:1 — exit 1']]));
  put(root, 'docs/backlog/triage/BS-3-c.md', ruCard('BS-3', 'C', {}, [['context', '[TODO: where the task came from]']]));
  let r = await runCli(root, ['mv', '1', 'minor']);
  assert.equal(r.code, 0, r.err);
  assert.equal(read(root, 'docs/backlog/minor/BS-1-a.md'), ruCard('BS-1', 'A', { area: '', cost: 'minor' }, [['evidence', 'Why: measured lint → exit 1.'], ['work', '- fix the refusal'], ['verification', '```\n[TODO] in the example\n```']]));
  r = await runCli(root, ['mv', '2', 'minor']);
  assert.equal(r.code, 0, r.err);
  assert.equal(read(root, 'docs/backlog/minor/BS-2-b.md'), ruCard('BS-2', 'B', { cost: 'minor' }, [['context', 'history'], ['evidence', 'lib/x.js:1 — exit 1']]));
  assert.doesNotMatch(r.out, ruRe('“Context” became “Evidence”'));

  r = await runCli(root, ['mv', '3', 'queue', '--evidence', 'x']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('--evidence is only valid when moving to minor'));
  put(root, 'docs/backlog/triage/BS-4-d.md', ruCard('BS-4', 'D'));
  r = await runCli(root, ['mv', '3', '4', 'minor', '--evidence', 'x']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('--evidence takes one number: each entry has evidence of its own'));
  r = await runCli(root, ['mv', '3', '4', 'minor']);
  assert.equal(r.code, 1);
  assert.match(r.err, ruRe('{ids}: no evidence for minor/ — the “Evidence” section is missing, empty, or a [TODO] placeholder, and the entry goes to a batch without review.', { ids: 'BS-3, BS-4' }));
  assert.ok(existsSync(path.join(root, 'docs/backlog/triage/BS-3-c.md')) && existsSync(path.join(root, 'docs/backlog/triage/BS-4-d.md')), 'a batch — all or nothing');
  r = await runCli(root, ['mv', '3', 'minor', '--evidence', 'presumably leaks']);
  assert.equal(r.code, 0, r.err);
  assert.equal(read(root, 'docs/backlog/minor/BS-3-c.md'), ruCard('BS-3', 'C', { cost: 'minor' }, [['evidence', `${SECTION.evidence}: presumably leaks`]]));
});

test('mv N minor in an EN project: Context becomes Evidence, the evidence line is Evidence:', async (t) => {
  const root = cloneProject(t, baseProject);
  put(root, 'backslop.json', `${JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), lang: 'en' }, null, 2)}\n`);
  put(root, 'docs/backlog/triage/BS-1-a.md', '# BS-1 · A\n\n## Context\n\nFinding discovered while working on BS-7.\nEvidence: [TODO: file path or command output]\n\n## Work to do\n\n- [TODO]\n');
  let r = await runCli(root, ['mv', '1', 'minor']);
  assert.equal(r.code, 1);
  assert.match(r.err, /BS-1: no evidence for minor\//);
  r = await runCli(root, ['mv', '1', 'minor', '--evidence', 'lib/mv.js:95 → exit 0']);
  assert.equal(r.code, 0, r.err);
  assert.equal(read(root, 'docs/backlog/minor/BS-1-a.md'), '# BS-1 · A\n\n- **Cost:** minor\n\n## Evidence\n\nFinding discovered while working on BS-7.\nEvidence: lib/mv.js:95 → exit 0\n');
});

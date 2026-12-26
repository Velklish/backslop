import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO, cleanup, cloneProject, gitAll, put, read, runGit } from '../../support/project.mjs';
import { BIN, runCli, spawnCli } from '../../support/cli.mjs';

const SELF_CLI = `node "${BIN.replaceAll('\\', '/')}"`;
const TRACKER_PATHS = ['backlog', 'archive', 'ROLES.md'];
const config = (root) => JSON.parse(read(root, 'backslop.json'));
const setConfig = (root, patch) => put(root, 'backslop.json', JSON.stringify({ ...config(root), ...patch }, null, 2));

let baseRepo;
before((t) => {
  baseRepo = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-docs-only-')));
  t.after(() => cleanup(baseRepo));
  runGit(baseRepo, ['init', '-q', '-b', 'main']);
  runGit(baseRepo, ['config', 'commit.gpgsign', 'false']);
  runGit(baseRepo, ['config', 'user.email', 'test@example.com']);
  runGit(baseRepo, ['config', 'user.name', 'test']);
});

async function pass(root, ...args) {
  const r = args[0] === 'gates' ? await spawnCli(root, args) : await runCli(root, args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.out}\n${r.err}`);
  return r;
}

function refuse(r, why) {
  assert.equal(r.code, 1, r.out + r.err);
  assert.equal(r.out, '');
  assert.match(r.err, why);
}

function noTracker(root, docs = 'docs') {
  for (const rel of TRACKER_PATHS) assert.equal(existsSync(path.join(root, docs, rel)), false, rel);
}

for (const lang of ['en', 'ru']) {
  test(`docs-only ${lang}: skeleton without task tracking outputs`, async (t) => {
    const root = cloneProject(t, baseRepo);
    const docs = 'handbook/engineering';
    await pass(root, 'init', '--workflow', 'docs-only', '--lang', lang, '--dir', docs, '--cli', SELF_CLI);
    assert.equal(config(root).workflow, 'docs-only');
    noTracker(root, docs);
    assert.match(read(root, 'AGENTS.md'), /backslop\.json/);
    assert.doesNotMatch(read(root, 'AGENTS.md'), /backslop-task|backslop-batch/);
    for (const rel of ['README.md', 'adr/adr-001-process.md', 'reference/README.md', 'GLOSSARY.md']) {
      assert.doesNotMatch(read(root, `${docs}/${rel}`), /archive\/|backlog\/|ROLES\.md/);
    }
    await pass(root, 'lint');
    gitAll(root);
    await pass(root, 'init');
    await pass(root, 'lint');
    assert.equal(runGit(root, ['status', '--porcelain']).stdout, '');
  });

  test(`docs-only ${lang}: adopts a Proposed process ADR without relabeling or rewriting it`, async (t) => {
    const root = cloneProject(t, baseRepo);
    const adr = 'docs/adr/adr-007-process.md';
    const authored = Buffer.from('\uFEFF# ADR-007: Draft process\r\n\r\n**Status:** Proposed\r\n\r\nAuthor text.\r\n');
    put(root, adr, authored);
    for (const args of [['--workflow', 'docs-only', '--lang', lang, '--cli', SELF_CLI], []]) {
      await pass(root, 'init', ...args);
      assert.deepEqual(readFileSync(path.join(root, adr)), authored);
      await pass(root, 'lint');
      const link = read(root, 'docs/README.md').split('\n').find((l) => l.includes('](adr/adr-007-process.md)'));
      assert.ok(link);
      assert.doesNotMatch(link, /\bAccepted\b/);
    }
    assert.deepEqual(readdirSync(path.join(root, 'docs/adr')), ['adr-007-process.md']);
  });

  test(`docs-only ${lang}: init writes the simplified documentation mode`, async (t) => {
    const root = cloneProject(t, baseRepo);
    await pass(root, 'init', '--workflow', 'docs-only', '--lang', lang, '--cli', SELF_CLI);
    assert.equal(existsSync(path.join(root, 'skills')), false);
    assert.doesNotMatch(read(root, 'AGENTS.md'), /backslop-task|backslop-writer/);
  });
}

test('writer layout reference separates recommended filing from docs-only reporting', () => {
  const layout = read(REPO, 'docs/reference/01-layout.md');
  assert.match(layout, /docs-only.*omits task directories/s);
  assert.match(layout, /skills\/backslop-writer\/SKILL\.md/);
  assert.doesNotMatch(layout, /backslop-writer.*files every finding by severity/s);
});

test('docs-only task commands refuse without task data; ADR and inventory still work', async (t) => {
  const root = cloneProject(t, baseRepo);
  await pass(root, 'init', '--workflow', 'docs-only', '--cli', SELF_CLI);
  gitAll(root);
  for (const args of [['status', '--json'], ['tracks', '--json'], ['readiness', '1', '--json'],
    ['new', 'sample'], ['mv', '1', 'queue'], ['archive', '1'], ['brief', '1'], ['show', '1'],
    ['fold', '1'], ['fold'], ['seed', '--queue-reference']]) {
    refuse(await runCli(root, args), /requires task tracking.*docs-only.*init --workflow tracker/);
  }
  assert.match((await pass(root, 'status', '--help')).out, /docs-only/);
  noTracker(root);
  assert.equal(runGit(root, ['status', '--porcelain']).stdout, '');
  put(root, 'src/search/index.js', 'export const findByTitle = (rows, title) => rows.filter((row) => row.title === title);\n');
  const inventory = JSON.parse((await pass(root, 'seed', '--scan', '--json')).out);
  assert.ok(inventory.subsystems.some((s) => s.evidence === 'src/search'));
  assert.match((await pass(root, 'adr', 'title-search', '--title', 'Choose exact title matching')).out, /adr-002-title-search\.md/);
  put(root, 'docs/adr/adr-002-title-search.md', '# ADR-002: Choose exact title matching\n\n**Status:** Accepted\n\nUse exact titles as in `src/search/index.js`.\n');
  put(root, 'docs/reference/search.md', '# Search\n\n`findByTitle` compares exact strings. See [the entry point](../../src/search/index.js).\n');
  put(root, 'docs/reference/README.md', '# Reference\n\n[Search](search.md)\n');
  put(root, 'docs/README.md', read(root, 'docs/README.md') + '\n[Title search decision](adr/adr-002-title-search.md)\n');
  put(root, 'docs/GLOSSARY.md', '# Glossary\n\n## Terms\n\n| Term | Code | Definition | Evidence |\n|---|---|---|---|\n| Title query | `findByTitle` | Exact title passed to [`findByTitle`](../src/search/index.js). | `findByTitle` |\n\n## Retired terms\n\n| Do not use | Use | Why |\n|---|---|---|\n');
  await pass(root, 'lint');
  const gates = JSON.parse((await pass(root, 'gates', '--json')).out);
  assert.equal(gates.total, 1);
  assert.equal(gates.green, 1);
  assert.equal(gates.skipped, 0);
  noTracker(root);
});

test('docs-only → tracker preserves a one-character edit in the index project name', async (t) => {
  const root = cloneProject(t, baseRepo);
  await pass(root, 'init', '--workflow', 'docs-only', '--lang', 'en');
  const index = 'docs/README.md';
  const edited = read(root, index).replace(' documentation', 'X documentation');
  assert.ok(edited.startsWith(`# ${path.basename(root)}X documentation`));
  put(root, index, edited);
  const result = await pass(root, 'init', '--workflow', 'tracker');
  assert.equal(read(root, index), edited);
  assert.match(result.out, /link ROLES\.md from docs\/README\.md/);
});

for (const workflow of ['tracker', 'recommended']) {
  for (const lang of ['en', 'ru']) {
    test(`docs-only ${lang} → ${workflow} links roles without manual edits`, async (t) => {
      const root = cloneProject(t, baseRepo);
      await pass(root, 'init', '--workflow', 'docs-only', '--lang', lang, '--cli', SELF_CLI);
      const index = 'docs/README.md';
      put(root, index, '\uFEFF' + read(root, index).replaceAll('\n', '\r\n'));
      await pass(root, 'init', '--workflow', workflow, ...(lang === 'ru' ? ['--lang', 'en'] : []));
      assert.match(read(root, index), /\]\(ROLES\.md\)/);
      assert.ok(read(root, index).startsWith('\uFEFF'));
      assert.doesNotMatch(read(root, index), /(?<!\r)\n/);
      await pass(root, 'lint');
    });
  }

  test(`docs-only → ${workflow} preserves authored documents through opt-in and repair`, async (t) => {
    const root = cloneProject(t, baseRepo);
    put(root, 'AGENTS.md', '# Project-specific instructions\n');
    put(root, 'docs/adr/adr-004-existing.md', '# ADR-004: Existing\n\n**Status:** Accepted\n');
    put(root, 'docs/reference/README.md', '# Reference\n\n[Search](search.md)\n');
    put(root, 'docs/reference/search.md', '# Search\n\nAuthored reference.\n');
    put(root, 'docs/GLOSSARY.md', '# Glossary\n\n## Terms\n\n| Term | Code | Definition | Evidence |\n|---|---|---|---|\n| Authored term | `authored` | Author vocabulary. | `docs/GLOSSARY.md` |\n\n## Retired terms\n\n| Do not use | Use | Why |\n|---|---|---|\n');
    const authored = ['docs/adr/adr-004-existing.md', 'docs/reference/README.md', 'docs/reference/search.md', 'docs/GLOSSARY.md'];
    if (workflow === 'tracker') {
      put(root, 'docs/README.md', '# Authored index\n\n[Reference](reference/README.md)\n\n[Glossary](GLOSSARY.md)\n\n[Existing decision](adr/adr-004-existing.md)\n');
      authored.push('docs/README.md');
    }
    const before = authored.map((rel) => read(root, rel));
    await pass(root, 'init', '--workflow', 'docs-only', '--cli', SELF_CLI);
    assert.deepEqual(authored.map((rel) => read(root, rel)), before);
    if (!authored.includes('docs/README.md')) authored.push('docs/README.md');
    const index = read(root, 'docs/README.md');
    const row = workflow === 'tracker' ? '[Documentation decision](adr/adr-005-process.md)' : '[Existing decision](adr/adr-004-existing.md)';
    put(root, 'docs/README.md', `${index}\n${row}\n`);
    authored.push('docs/adr/adr-005-process.md');
    let docsBefore = authored.map((rel) => read(root, rel));
    await pass(root, 'lint');
    const optIn = await pass(root, 'init', '--workflow', workflow);
    assert.match(optIn.out, /link ROLES\.md from docs\/README\.md/);
    assert.deepEqual(authored.map((rel) => read(root, rel)), docsBefore);
    assert.equal(config(root).workflow, workflow);
    for (const rel of TRACKER_PATHS) assert.ok(existsSync(path.join(root, 'docs', rel)), rel);
    put(root, 'docs/README.md', read(root, 'docs/README.md').replace('[Existing decision]', '[Roles](ROLES.md)\n\n[Existing decision]'));
    docsBefore = authored.map((rel) => read(root, rel));
    assert.match(read(root, 'AGENTS.md'), /^# Project-specific instructions\n/);
    await pass(root, 'status', '--json');
    await pass(root, 'init');
    await pass(root, 'lint');
    assert.deepEqual(authored.map((rel) => read(root, rel)), docsBefore);
    gitAll(root);
    refuse(await runCli(root, ['init', '--workflow', 'docs-only']), /docs\/backlog: conflicts with docs-only/);
    assert.equal(runGit(root, ['status', '--porcelain']).stdout, '');
  });
}

for (const rel of ['backlog/triage/BS-1-record.md', 'archive/BS-1-record/result.md', 'archive/LOG.md']) {
  test(`docs-only refuses a pre-config legacy path containing ${rel}`, async (t) => {
    const root = cloneProject(t, baseRepo);
    const bytes = rel === 'archive/LOG.md'
      ? '# Journal\r\n\r\n- <a id="bs-1"></a>`BS-1-record` · 2026-01-01 · completed · — · Record\r\n'
      : '# BS-1 · Existing record\r\n';
    put(root, `docs/${rel}`, bytes);
    gitAll(root);
    refuse(await runCli(root, ['init', '--workflow', 'docs-only', '--cli', SELF_CLI]), new RegExp(`docs/${rel.split('/')[0]}: conflicts with docs-only`));
    assert.equal(read(root, `docs/${rel}`), bytes);
    assert.equal(runGit(root, ['status', '--porcelain']).stdout, '');
    assert.equal(existsSync(path.join(root, 'backslop.json')), false);
  });
}

test('docs-only cannot disable a configured legacy tracker, even with no paths yet', async (t) => {
  const root = cloneProject(t, baseRepo);
  put(root, 'backslop.json', JSON.stringify({ lang: 'en', cli: SELF_CLI }));
  gitAll(root);
  refuse(await runCli(root, ['init', '--workflow', 'docs-only']), /fresh setup option/);
  noTracker(root);
  assert.equal(runGit(root, ['status', '--porcelain']).stdout, '');
});

test('docs-only leaves a configured nonempty legacy tracker unchanged', async (t) => {
  const root = cloneProject(t, baseRepo);
  await pass(root, 'init', '--cli', SELF_CLI);
  assert.equal(config(root).workflow, undefined);
  await pass(root, 'new', 'keep', '--title', 'Keep');
  gitAll(root);
  refuse(await runCli(root, ['init', '--workflow', 'docs-only']), /docs\/backlog: conflicts with docs-only/);
  assert.equal(runGit(root, ['status', '--porcelain']).stdout, '');
  assert.match(read(root, 'docs/backlog/triage/BS-1-keep.md'), /Keep/);
  assert.equal(config(root).workflow, undefined);
});

test('docs-only refuses mixed flags and explicit completion rules before writes', async (t) => {
  const root = cloneProject(t, baseRepo);
  for (const modes of [['docs-only', 'tracker'], ['recommended', 'docs-only']]) {
    refuse(await runCli(root, ['init', '--workflow', modes[0], `--workflow=${modes[1]}`]), /cannot be combined/);
  }
  assert.equal(runGit(root, ['status', '--porcelain']).stdout, '');
  await pass(root, 'init', '--workflow', 'docs-only', '--cli', SELF_CLI);
  setConfig(root, { completionRules: ['require-supported-criteria'] });
  const before = read(root, 'backslop.json');
  for (const command of ['init', 'upgrade', 'lint']) {
    refuse(await runCli(root, [command]), /docs-only cannot enable completionRules/);
    assert.equal(read(root, 'backslop.json'), before);
  }
  noTracker(root);
});

test('docs-only treats a dangling tracker link as a conflict', {
  skip: process.platform === 'win32' && 'symlink creation requires privileges on Windows',
}, async (t) => {
  const root = cloneProject(t, baseRepo);
  await pass(root, 'init', '--workflow', 'docs-only', '--cli', SELF_CLI);
  symlinkSync('missing', path.join(root, 'docs/archive'));
  gitAll(root);
  for (const args of [['init'], ['init', '--workflow', 'recommended'], ['upgrade', '--pin-only'], ['adr', 'a']]) {
    refuse(await runCli(root, args), /docs\/archive: conflicts with docs-only/);
  }
  const lint = await runCli(root, ['lint']);
  assert.equal(lint.code, 1);
  assert.match(lint.err, /docs\/archive: conflicts with docs-only/);
  assert.equal(runGit(root, ['status', '--porcelain']).stdout, '');
});

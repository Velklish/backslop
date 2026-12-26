import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanup, cloneProject, gitAll, put, read, runGit, toolCopy } from '../../support/project.mjs';
import { BIN, runCli, spawnCli, spawnToolCli } from '../../support/cli.mjs';
import { ru } from '../../support/i18n.mjs';

const SELF_CLI = `node "${BIN.replaceAll('\\', '/')}"`;
const GUIDES = ['docs/ROLES.md', 'docs/backlog/README.md', 'docs/archive/README.md'];
const WORKFLOW_TEXT = /backslop-(?:task|batch)|git reset --soft|Triage cadence/i;

let baseRepo;
before((t) => {
  baseRepo = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-workflow-')));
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

const config = (root) => JSON.parse(read(root, 'backslop.json'));
const save = (root, cfg) => put(root, 'backslop.json', `${JSON.stringify(cfg, null, 2)}\n`);

const consumerTool = (t, version) => {
  return toolCopy(t, (dir) => {
    put(dir, 'package.json', JSON.stringify({ ...JSON.parse(read(dir, 'package.json')), version }));
  });
};

async function assertTracker(root) {
  const block = read(root, 'AGENTS.md');
  assert.match(block, /backslop\.json/);
  for (const rel of ['AGENTS.md', ...GUIDES]) assert.doesNotMatch(read(root, rel), WORKFLOW_TEXT, rel);
  await pass(root, 'lint');
}

for (const lang of ['en', 'ru']) {
  test(`fresh ${lang} tracker installs tracker instructions`, async (t) => {
    const root = cloneProject(t, baseRepo);
    await pass(root, 'init', '--cli', SELF_CLI, '--lang', lang, '--workflow', 'tracker');
    assert.equal(config(root).workflow, 'tracker');
    await assertTracker(root);
    gitAll(root);
    await pass(root, 'init');
    await assertTracker(root);
    assert.equal(runGit(root, ['status', '--porcelain']).stdout, '');
  });
}

test('tracker keeps lifecycle, readiness, completion rules, gates, and recoverable fold drafts', async (t) => {
  const root = cloneProject(t, baseRepo);
  await pass(root, 'init', '--cli', SELF_CLI, '--workflow', 'tracker');
  save(root, { ...config(root), completionRules: ['require-supported-criteria'] });
  gitAll(root);
  await pass(root, 'new', 'sample', '--title', 'Sample');
  put(root, 'docs/backlog/triage/BS-1-sample.md', [
    '# BS-1 · Sample', '', '- **Scope:** [Reference](../../reference/README.md)', '',
    '## Outcome criteria', '', '- C1: The sample is retrievable', '',
  ].join('\n'));
  await pass(root, 'mv', '1', 'queue');
  await pass(root, 'mv', '1', 'active');
  await pass(root, 'archive', '1');
  const dir = 'docs/archive/BS-1-sample';
  const result = 'Completed: recorded the sample.\n\n## Outcome criteria\n\n';
  put(root, `${dir}/result.md`, result);
  const log = read(root, 'docs/archive/LOG.md');
  const refusal = await runCli(root, ['fold', '1']);
  assert.equal(refusal.code, 1);
  assert.match(refusal.err, /require-supported-criteria/);
  assert.equal(refusal.out, '');
  assert.equal(read(root, `${dir}/result.md`), result);
  assert.equal(read(root, 'docs/archive/LOG.md'), log);
  put(root, `${dir}/result.md`, result + '- C1: SUPPORTED | The sample record is present\n\n## Unresolved gaps\n\nNO_KNOWN_GAPS\n');
  await pass(root, 'readiness', '1', '--json');
  put(root, `${dir}/evidence.txt`, 'attachment\n');
  const attachment = await runCli(root, ['fold', '1']);
  assert.equal(attachment.code, 1);
  assert.equal(attachment.out, '');
  assert.match(attachment.err, /Commit the attachments first/);
  assert.doesNotMatch(attachment.err, /step 5/);
  rmSync(path.join(root, dir, 'evidence.txt'));
  const draft = (await pass(root, 'fold', '1')).out;
  put(root, '.git/draft', draft);
  runGit(root, ['add', '-A']);
  runGit(root, ['commit', '--cleanup=verbatim', '-F', '.git/draft']);
  assert.match((await pass(root, 'show', '1')).out, /C1: The sample is retrievable/);
  const gates = JSON.parse((await pass(root, 'gates', '--json')).out);
  assert.equal(gates.total, 1);
  assert.equal(gates.green, 1);
  assert.equal(gates.skipped, 0);
});

test('legacy init keeps the workflow; explicit switches preserve managed boundaries and records', async (t) => {
  const root = cloneProject(t, baseRepo);
  const before = '# Local instructions\r\n\r\nKeep this before.\r\n';
  const after = '\r\nKeep this after.\r\n';
  put(root, 'AGENTS.md', before);
  await pass(root, 'init', '--cli', SELF_CLI);
  assert.equal(config(root).workflow, undefined);
  put(root, 'AGENTS.md', read(root, 'AGENTS.md') + after);
  save(root, { ...config(root), completionRules: ['require-criterion-responses'], probe: 'custom-probe',
    agents: { stepOverrides: { '3': 'Local documentation rule' } }, custom: { keep: true } });
  await pass(root, 'init');
  assert.equal(config(root).workflow, undefined);
  assert.match(read(root, 'AGENTS.md'), /Local documentation rule/);
  await pass(root, 'new', 'keep', '--title', 'Keep');
  const journal = 'docs/archive/LOG.md';
  const entry = '- <a id="bs-9"></a>`BS-9-prior` · 2026-01-01 · completed · — · Prior\n';
  put(root, journal, read(root, journal) + '\n' + entry);
  const immutable = ['docs/README.md', 'docs/adr/adr-001-process.md', 'docs/backlog/triage/BS-1-keep.md', journal];
  const snapshot = () => immutable.map((rel) => readFileSync(path.join(root, rel)));
  const original = snapshot();
  const priorConfig = config(root);
  await pass(root, 'init', '--workflow', 'tracker');
  assert.deepEqual(config(root), { ...priorConfig, workflow: 'tracker' });
  await assertTracker(root);
  assert.ok(read(root, 'AGENTS.md').startsWith(before));
  assert.ok(read(root, 'AGENTS.md').endsWith(after));
  assert.doesNotMatch(read(root, 'AGENTS.md'), /Local documentation rule/);
  assert.deepEqual(snapshot(), original);
  await pass(root, 'init', '--workflow', 'recommended');
  assert.deepEqual(config(root), { ...priorConfig, workflow: 'recommended' });
  await pass(root, 'init');
  assert.match(read(root, 'AGENTS.md'), /Local documentation rule/);
  assert.match(read(root, GUIDES[1]), /Triage review/);
  assert.deepEqual(snapshot(), original);
});

test('workflow switch refuses edited guides before any writes', async (t) => {
  const root = cloneProject(t, baseRepo);
  await pass(root, 'init', '--cli', SELF_CLI);
  const guide = GUIDES[1];
  const original = read(root, guide);
  put(root, guide, original + '\nLocal policy.\n');
  gitAll(root, 'committed local policy');
  const watched = ['backslop.json', 'AGENTS.md', ...GUIDES];
  const refuse = async (rel, reason) => {
    const before = watched.map((file) => read(root, file));
    const status = runGit(root, ['status', '--porcelain']).stdout;
    const r = await runCli(root, ['init', '--workflow', 'tracker']);
    assert.equal(r.code, 1);
    assert.ok(r.err.includes(rel), r.err);
    assert.match(r.err, reason);
    assert.deepEqual(watched.map((file) => read(root, file)), before);
    assert.equal(runGit(root, ['status', '--porcelain']).stdout, status);
  };
  await refuse(guide, /not an untouched workflow guide/);
  put(root, guide, original);
});

test('workflow switch refuses linked guides without changing either file', {
  skip: process.platform === 'win32' && 'symlink creation requires privileges on Windows',
}, async (t) => {
  const root = cloneProject(t, baseRepo);
  await pass(root, 'init', '--cli', SELF_CLI);
  const original = read(root, GUIDES[0]);
  put(root, 'project-roles.md', original);
  rmSync(path.join(root, GUIDES[0]));
  symlinkSync('../project-roles.md', path.join(root, GUIDES[0]));
  const r = await runCli(root, ['init', '--workflow', 'tracker']);
  assert.equal(r.code, 1);
  assert.match(r.err, /docs\/ROLES\.md.*symlink/);
  assert.equal(config(root).workflow, undefined);
  assert.equal(read(root, GUIDES[0]), original);
  assert.equal(read(root, 'project-roles.md'), original);
});

test('workflow switch recognizes complete guides in a previous language and CLI', async (t) => {
  const root = cloneProject(t, baseRepo);
  await pass(root, 'init', '--lang', 'ru', '--cli', 'old-tool', '--workflow', 'tracker');
  for (const rel of GUIDES) put(root, rel, '\uFEFF' + read(root, rel).replaceAll('\n', '\r\n'));
  save(root, { ...config(root), cli: SELF_CLI, gates: [`${SELF_CLI} lint`] });
  await pass(root, 'init', '--lang', 'en', '--workflow', 'recommended');
  assert.equal(config(root).workflow, 'recommended');
  for (const rel of GUIDES) {
    const text = readFileSync(path.join(root, rel), 'utf8');
    assert.equal(text.charCodeAt(0), 0xFEFF, rel);
    assert.doesNotMatch(text, /(?<!\r)\n|old-tool|\p{Script=Cyrillic}/u, rel);
  }
  assert.match(read(root, GUIDES[1]), /Triage review/);
});

test('workflow validates exact choices and does not create partial config for a bad flag', async (t) => {
  const root = cloneProject(t, baseRepo);
  assert.match((await pass(root, 'help')).out, /--workflow recommended\|tracker/);
  const r = await runCli(root, ['init', '--workflow', 'other']);
  assert.equal(r.code, 1);
  assert.match(r.err, /--workflow.*expected recommended, tracker or docs-only/);
  assert.ok(!existsSync(path.join(root, 'backslop.json')));
  await pass(root, 'init', '--cli', SELF_CLI);
  save(root, { ...config(root), workflow: null });
  const invalid = await runCli(root, ['lint']);
  assert.equal(invalid.code, 1);
  assert.match(invalid.err, /workflow must be recommended, tracker or docs-only/);
});

test('both optional workflows accept supported bare npx forms; recommended keeps an alternate launcher', async (t) => {
  const tool = consumerTool(t, '1.1.0');
  const pins = ['npx github:example/project#v1.1.0', 'npx --yes backslop@1.1.0', 'npx --no-install backslop'];
  const choices = ['tracker', 'docs-only'].flatMap((workflow) => pins.map((pin) => [workflow, pin]));
  for (const [workflow, command] of [...choices, ['recommended', 'npx.cmd backslop@1.0.0']]) {
    const root = cloneProject(t, baseRepo);
    const r = await spawnToolCli(tool, ['init', '--workflow', workflow, '--cli', command], { cwd: root });
    assert.equal(r.code, 0, `${workflow}: ${command}: ${r.err}`);
    assert.equal(config(root).cli, command);
    assert.equal(config(root).workflow, workflow);
  }
});

test('a renamed checkout recognizes only the former project-name slot during repair and switch', async (t) => {
  const original = cloneProject(t, baseRepo);
  await pass(original, 'init', '--cli', SELF_CLI, '--workflow', 'tracker');
  gitAll(original);
  const parent = cloneProject(t, baseRepo);
  runGit(parent, ['clone', '--local', original, 'renamed-checkout']);
  const root = path.join(parent, 'renamed-checkout');
  const rel = GUIDES[1];
  const originalGuide = read(root, rel);
  await pass(root, 'init');
  assert.equal(read(root, rel), originalGuide);
  const edited = originalGuide.replace('Triage review', 'Private review');
  put(root, rel, edited);
  for (const args of [['init'], ['init', '--workflow', 'recommended']]) {
    const r = await runCli(root, args);
    assert.equal(r.code, 1);
    assert.match(r.err, /not an untouched workflow guide/);
  }
  put(root, rel, originalGuide);
  await pass(root, 'init', '--workflow', 'recommended');
  assert.equal(config(root).workflow, 'recommended');
  assert.match(read(root, rel), /Triage review/);
});

for (const lang of ['en', 'ru']) {
  test(`archive ${lang} uses tracker-neutral wording without changing the result stub or lint`, async (t) => {
    const root = cloneProject(t, baseRepo);
    await pass(root, 'init', '--cli', SELF_CLI, '--lang', lang);
    const resultFile = 'docs/archive/BS-1-sample/result.md';
    const recommended = 'complete {resultFile}: outcome and result belong to the approver; lint fails until then';
    const tracker = 'complete {resultFile} with the outcome and result; lint fails until then';
    const localized = (message) => lang === 'ru' ? ru(message, { resultFile }) : message.replace('{resultFile}', resultFile);
    await pass(root, 'new', 'sample', '--title', 'Sample');
    const first = await pass(root, 'archive', '1');
    assert.ok(first.out.includes(localized(recommended)), first.out);
    const stub = read(root, resultFile);
    rmSync(path.join(root, 'docs/archive/BS-1-sample'), { recursive: true });
    await pass(root, 'init', '--workflow', 'tracker');
    await pass(root, 'new', 'sample', '--title', 'Sample');
    const next = await pass(root, 'archive', '1');
    assert.ok(next.out.includes(localized(tracker)), next.out);
    assert.doesNotMatch(next.out, /approver/);
    assert.equal(read(root, resultFile), stub);
    assert.equal((await runCli(root, ['lint'])).code, 1);
    put(root, resultFile, 'Completed: recorded the sample.\n');
    await pass(root, 'lint');
  });
}

test('plain recommended init refreshes owned guides after CLI and language changes', async (t) => {
  const root = cloneProject(t, baseRepo);
  await pass(root, 'init', '--cli', 'old-tool', '--lang', 'ru');
  save(root, { ...config(root), cli: SELF_CLI, gates: [`${SELF_CLI} lint`] });
  await pass(root, 'init', '--lang', 'en');
  for (const rel of GUIDES) {
    const text = read(root, rel);
    assert.ok(text.includes(SELF_CLI), rel);
    assert.doesNotMatch(text, /old-tool|\p{Script=Cyrillic}/u, rel);
  }
  await pass(root, 'lint');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BIN, cleanup, cli, gitAll, put, read, ru, run, toolCli, toolCopy } from './helpers.mjs';

const SELF_CLI = `node "${BIN.replaceAll('\\', '/')}"`;
const GUIDES = ['docs/ROLES.md', 'docs/backlog/README.md', 'docs/archive/README.md'];
const SEED = ['.claude/skills/backslop-seed/SKILL.md', '.cursor/rules/backslop-seed.mdc', '.agents/skills/backslop-seed/SKILL.md'];
const TASK = ['.claude/skills/backslop-task/SKILL.md', '.cursor/rules/backslop-task.mdc', '.agents/skills/backslop-task/SKILL.md'];
const WORKFLOW_TEXT = /backslop-(?:task|batch|writer|techdoc|humanizer)|git reset --soft|worker|approver|Triage cadence/i;

function stand(t) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-workflow-')));
  t.after(() => cleanup(root));
  run(root, ['init', '-q', '-b', 'main']);
  run(root, ['config', 'commit.gpgsign', 'false']);
  run(root, ['config', 'user.email', 'test@example.com']);
  run(root, ['config', 'user.name', 'test']);
  return root;
}

function pass(root, ...args) {
  const r = cli(root, args);
  assert.equal(r.code, 0, `${args.join(' ')}: ${r.out}\n${r.err}`);
  return r;
}

const config = (root) => JSON.parse(read(root, 'backslop.json'));
const save = (root, cfg) => put(root, 'backslop.json', `${JSON.stringify(cfg, null, 2)}\n`);

const consumerTool = (t, version) => {
  const tool = toolCopy((dir) => {
    put(dir, 'package.json', JSON.stringify({ ...JSON.parse(read(dir, 'package.json')), version }));
  });
  t.after(() => cleanup(tool));
  return tool;
};

function assertTracker(root) {
  const block = read(root, 'AGENTS.md');
  assert.match(block, /lint --require-adapter <tool>/);
  assert.match(block, /backslop-seed/);
  assert.match(read(root, GUIDES[1]), /quote:before:/);
  assert.match(read(root, GUIDES[1]), /completionRules/);
  assert.match(read(root, GUIDES[2]), /fold --embed-missing/);
  for (const rel of ['AGENTS.md', ...GUIDES, ...SEED]) assert.doesNotMatch(read(root, rel), WORKFLOW_TEXT, rel);
  for (const base of ['.claude/skills', '.cursor/rules', '.agents/skills']) {
    for (const rel of readdirSync(path.join(root, base))) {
      assert.doesNotMatch(rel, WORKFLOW_TEXT, rel);
    }
  }
  const backfill = read(root, '.claude/skills/backslop-seed/references/adr-backfill.md');
  assert.doesNotMatch(backfill, WORKFLOW_TEXT);
  pass(root, 'lint', '--require-adapters');
}

for (const lang of ['en', 'ru']) {
  test(`fresh ${lang} tracker installs only tracker instructions and restores missing adapter output`, (t) => {
    const root = stand(t);
    pass(root, 'init', '--cli', SELF_CLI, '--lang', lang, '--workflow', 'tracker', '--tools', 'claude,cursor,codex');
    assert.equal(config(root).workflow, 'tracker');
    assertTracker(root);
    gitAll(root);
    const expected = read(root, SEED[1]);
    rmSync(path.join(root, SEED[1]));
    const missing = cli(root, ['lint', '--require-adapter', 'cursor']);
    assert.equal(missing.code, 1);
    assert.ok(missing.err.includes(SEED[1]));
    pass(root, 'lint', '--require-adapter', 'claude');
    pass(root, 'init');
    assert.equal(read(root, SEED[1]), expected);
    assertTracker(root);
    assert.equal(run(root, ['status', '--porcelain']).stdout, '');
  });
}

test('tracker keeps lifecycle, readiness, completion rules, gates, and recoverable fold drafts', (t) => {
  const root = stand(t);
  pass(root, 'init', '--cli', SELF_CLI, '--workflow', 'tracker');
  save(root, { ...config(root), completionRules: ['require-supported-criteria'] });
  gitAll(root);
  pass(root, 'new', 'sample', '--title', 'Sample');
  put(root, 'docs/backlog/triage/BS-1-sample.md', [
    '# BS-1 · Sample', '', '- **Scope:** [Reference](../../reference/README.md)', '',
    '## Outcome criteria', '', '- C1: The sample is retrievable', '',
  ].join('\n'));
  pass(root, 'mv', '1', 'queue');
  pass(root, 'mv', '1', 'active');
  pass(root, 'archive', '1');
  const dir = 'docs/archive/BS-1-sample';
  const result = 'Completed: recorded the sample.\n\n## Outcome criteria\n\n';
  put(root, `${dir}/result.md`, result);
  const log = read(root, 'docs/archive/LOG.md');
  const refusal = cli(root, ['fold', '1']);
  assert.equal(refusal.code, 1);
  assert.match(refusal.err, /require-supported-criteria/);
  assert.equal(refusal.out, '');
  assert.equal(read(root, `${dir}/result.md`), result);
  assert.equal(read(root, 'docs/archive/LOG.md'), log);
  put(root, `${dir}/result.md`, result + '- C1: SUPPORTED | The sample record is present\n\n## Unresolved gaps\n\nNO_KNOWN_GAPS\n');
  pass(root, 'readiness', '1', '--json');
  put(root, `${dir}/evidence.txt`, 'attachment\n');
  const attachment = cli(root, ['fold', '1']);
  assert.equal(attachment.code, 1);
  assert.equal(attachment.out, '');
  assert.match(attachment.err, /Commit the attachments first/);
  assert.doesNotMatch(attachment.err, /step 5/);
  rmSync(path.join(root, dir, 'evidence.txt'));
  const draft = pass(root, 'fold', '1').out;
  put(root, '.git/draft', draft);
  run(root, ['add', '-A']);
  run(root, ['commit', '--cleanup=verbatim', '-F', '.git/draft']);
  assert.match(pass(root, 'show', '1').out, /C1: The sample is retrievable/);
  const gates = JSON.parse(pass(root, 'gates', '--json').out);
  assert.equal(gates.total, 1);
  assert.equal(gates.green, 1);
  assert.equal(gates.skipped, 0);
});

test('legacy init keeps the workflow; explicit switches preserve managed boundaries and records', (t) => {
  const root = stand(t);
  const before = '# Local instructions\r\n\r\nKeep this before.\r\n';
  const after = '\r\nKeep this after.\r\n';
  const tools = 'claude,cursor,codex';
  put(root, 'AGENTS.md', before);
  put(root, 'CLAUDE.md', '# Custom\n\n@AGENTS.md\n');
  put(root, '.claude/skills/foreign/SKILL.md', '# Foreign\n');
  put(root, '.claude/settings.json', '{"keep":true,"hooks":{"Stop":[{"hooks":[{"type":"command","command":"custom"}]}]}}');
  pass(root, 'init', '--cli', SELF_CLI, '--hooks', 'claude', '--tools', tools);
  assert.equal(config(root).workflow, undefined);
  for (const rel of TASK) assert.ok(existsSync(path.join(root, rel)), rel);
  put(root, 'AGENTS.md', read(root, 'AGENTS.md') + after);
  save(root, { ...config(root), completionRules: ['require-criterion-responses'], probe: 'custom-probe',
    agents: { stepOverrides: { '3': 'Local documentation rule' } }, custom: { keep: true } });
  pass(root, 'init');
  assert.equal(config(root).workflow, undefined);
  assert.match(read(root, 'AGENTS.md'), /Local documentation rule/);
  pass(root, 'new', 'keep', '--title', 'Keep');
  const journal = 'docs/archive/LOG.md';
  const entry = '- <a id="bs-9"></a>`BS-9-prior` · 2026-01-01 · completed · — · Prior\n';
  put(root, journal, read(root, journal) + '\n' + entry);
  const immutable = ['docs/README.md', 'docs/adr/adr-001-process.md', 'docs/backlog/triage/BS-1-keep.md', journal,
    'CLAUDE.md', '.claude/skills/foreign/SKILL.md', '.claude/settings.json'];
  const snapshot = () => immutable.map((rel) => readFileSync(path.join(root, rel)));
  const original = snapshot();
  const priorConfig = config(root);
  pass(root, 'init', '--workflow', 'tracker');
  assert.deepEqual(config(root), { ...priorConfig, workflow: 'tracker' });
  assertTracker(root);
  assert.ok(read(root, 'AGENTS.md').startsWith(before));
  assert.ok(read(root, 'AGENTS.md').endsWith(after));
  assert.doesNotMatch(read(root, 'AGENTS.md'), /Local documentation rule|custom-probe/);
  assert.deepEqual(snapshot(), original);
  pass(root, 'init', '--workflow', 'recommended');
  assert.deepEqual(config(root), { ...priorConfig, workflow: 'recommended' });
  pass(root, 'init');
  assert.match(read(root, 'AGENTS.md'), /Local documentation rule/);
  assert.match(read(root, 'AGENTS.md'), /custom-probe/);
  assert.match(read(root, GUIDES[1]), /Triage cadence/);
  for (const rel of TASK) assert.ok(existsSync(path.join(root, rel)), rel);
  assert.deepEqual(snapshot(), original);
});

test('workflow switch refuses edited guides and foreign adapter files before any writes', (t) => {
  const root = stand(t);
  pass(root, 'init', '--cli', SELF_CLI, '--tools', 'claude');
  const guide = GUIDES[1];
  const original = read(root, guide);
  put(root, guide, original + '\nLocal policy.\n');
  gitAll(root, 'committed local policy');
  const watched = ['backslop.json', 'AGENTS.md', ...GUIDES, TASK[0], SEED[0]];
  const refuse = (rel, reason) => {
    const before = watched.map((file) => read(root, file));
    const status = run(root, ['status', '--porcelain']).stdout;
    const r = cli(root, ['init', '--workflow', 'tracker']);
    assert.equal(r.code, 1);
    assert.ok(r.err.includes(rel), r.err);
    assert.match(r.err, reason);
    assert.deepEqual(watched.map((file) => read(root, file)), before);
    assert.equal(run(root, ['status', '--porcelain']).stdout, status);
  };
  refuse(guide, /not an untouched workflow guide/);
  put(root, guide, original);
  put(root, TASK[0], '# Foreign task skill\n');
  refuse(TASK[0], /foreign adapter output/);
});

test('workflow switch refuses linked guides without changing either file', {
  skip: process.platform === 'win32' && 'symlink creation requires privileges on Windows',
}, (t) => {
  const root = stand(t);
  pass(root, 'init', '--cli', SELF_CLI);
  const original = read(root, GUIDES[0]);
  put(root, 'project-roles.md', original);
  rmSync(path.join(root, GUIDES[0]));
  symlinkSync('../project-roles.md', path.join(root, GUIDES[0]));
  const r = cli(root, ['init', '--workflow', 'tracker']);
  assert.equal(r.code, 1);
  assert.match(r.err, /docs\/ROLES\.md.*symlink/);
  assert.equal(config(root).workflow, undefined);
  assert.equal(read(root, GUIDES[0]), original);
  assert.equal(read(root, 'project-roles.md'), original);
});

test('tracker migration leaves foreign guides and the version stamp untouched', (t) => {
  const root = stand(t);
  pass(root, 'init', '--cli', SELF_CLI, '--workflow', 'tracker');
  save(root, { ...config(root), version: '0.21.2' });
  const quoted = read(root, GUIDES[2]).split('\n').find((line) => line.startsWith('This file belongs to backslop:'));
  put(root, GUIDES[2], `# Project archive policy\n\n\`\`\`text\n${quoted}\n\`\`\`\n`);
  gitAll(root);
  for (const flags of [['--dry-run'], []]) {
    const r = cli(root, ['migrate', ...flags]);
    assert.equal(r.code, 1);
    assert.match(r.err, /docs\/archive\/README\.md: not a backslop-owned workflow guide/);
    assert.equal(run(root, ['status', '--porcelain']).stdout, '');
    assert.equal(config(root).version, '0.21.2');
  }
});

test('workflow switch recognizes complete guides in a previous language and CLI', (t) => {
  const root = stand(t);
  pass(root, 'init', '--lang', 'ru', '--cli', 'old-tool', '--workflow', 'tracker');
  for (const rel of GUIDES) put(root, rel, '\uFEFF' + read(root, rel).replaceAll('\n', '\r\n'));
  save(root, { ...config(root), cli: SELF_CLI });
  pass(root, 'init', '--lang', 'en', '--workflow', 'recommended');
  assert.equal(config(root).workflow, 'recommended');
  for (const rel of GUIDES) {
    const text = readFileSync(path.join(root, rel), 'utf8');
    assert.equal(text.charCodeAt(0), 0xFEFF, rel);
    assert.doesNotMatch(text, /(?<!\r)\n|old-tool|\p{Script=Cyrillic}/u, rel);
  }
  assert.match(read(root, GUIDES[1]), /Triage cadence/);
});

test('workflow validates exact choices and does not create partial config for a bad flag', (t) => {
  const root = stand(t);
  assert.match(pass(root, 'help').out, /--workflow recommended\|tracker/);
  const r = cli(root, ['init', '--workflow', 'other']);
  assert.equal(r.code, 1);
  assert.match(r.err, /--workflow.*expected recommended, tracker or docs-only/);
  assert.ok(!existsSync(path.join(root, 'backslop.json')));
  pass(root, 'init', '--cli', SELF_CLI);
  save(root, { ...config(root), workflow: null });
  const invalid = cli(root, ['lint']);
  assert.equal(invalid.code, 1);
  assert.match(invalid.err, /workflow must be recommended, tracker or docs-only/);
});

test('pre-release tracker init refuses the old default and explicit release pins before writes', (t) => {
  const root = stand(t);
  const tool = consumerTool(t, '1.0.0');
  for (const flags of [[], ['--cli', 'npx github:example/project#v1.0.0'], ['--cli', 'npx backslop@0.21.2'],
    ['--cli', 'npx backslop@latest'], ['--cli', 'npx github:example/project#v1.1.0']]) {
    const r = toolCli(tool, ['init', '--workflow', 'tracker', ...flags], { cwd: root });
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /release (?:pin )?newer than v1\.0\.0/);
    assert.deepEqual(readdirSync(root), ['.git']);
  }
  const recommended = toolCli(tool, ['init'], { cwd: root });
  assert.equal(recommended.code, 0, recommended.err);
  const before = read(root, 'backslop.json');
  assert.match(config(root).cli, /#v1\.0\.0$/);
  const existing = toolCli(tool, ['init', '--workflow', 'tracker'], { cwd: root });
  assert.equal(existing.code, 1);
  assert.match(existing.err, /Upgrade the pin first/);
  assert.equal(read(root, 'backslop.json'), before);
  assert.match(read(root, 'AGENTS.md'), /Change procedure/);
  const hookRoot = stand(t);
  put(hookRoot, 'package.json', '{"devDependencies":{"backslop":"1.0.0"}}\n');
  const hook = toolCli(tool, ['init', '--workflow', 'tracker', '--hooks', 'codex'], { cwd: hookRoot });
  assert.equal(hook.code, 1);
  assert.match(hook.err, /#v1\.0\.0 is pinned to v1\.0\.0/);
  assert.equal(existsSync(path.join(hookRoot, 'backslop.json')), false);
});

test('a compatible release uses its default pin and a stamp that an old client refuses', (t) => {
  const root = stand(t);
  const tool = consumerTool(t, '1.1.0');
  const old = consumerTool(t, '1.0.0');
  put(root, 'package.json', '{"devDependencies":{"backslop":"1.0.0"}}\n');
  const r = toolCli(tool, ['init', '--workflow', 'tracker', '--tools', 'codex', '--hooks', 'codex'], { cwd: root });
  assert.equal(r.code, 0, r.err);
  assert.match(config(root).cli, /#v1\.1\.0$/);
  assert.equal(config(root).version, '1.1.0');
  const owned = ['AGENTS.md', 'backslop.json', ...GUIDES, SEED[2]];
  const before = owned.map((rel) => read(root, rel));
  for (const command of ['init', 'migrate']) {
    const refusal = toolCli(old, [command], { cwd: root });
    assert.equal(refusal.code, 1);
    assert.match(refusal.err, /version stamp v1\.1\.0 is newer than tool v1\.0\.0/);
    assert.deepEqual(owned.map((rel) => read(root, rel)), before);
  }
  assert.equal(existsSync(path.join(root, TASK[2])), false);
});

test('tracker refuses a stored old pin or identifiable old package, but does not execute local commands', (t) => {
  const root = stand(t);
  const local = `node "./unavailable-development-command.js"`;
  pass(root, 'init', '--workflow', 'tracker', '--cli', local);
  const setup = config(root);
  assert.equal(setup.cli, local);
  const block = read(root, 'AGENTS.md');
  save(root, { ...setup, cli: 'npx github:example/project#v1.0.0' });
  for (const args of [['init'], ['migrate'], ['lint', '--require-adapters']]) {
    const r = cli(root, args);
    assert.equal(r.code, 1);
    assert.match(r.err, /Upgrade the pin first/);
    assert.equal(read(root, 'AGENTS.md'), block);
  }
  save(root, { ...setup, cli: 'npx --no-install backslop' });
  put(root, 'node_modules/backslop/package.json', '{"version":"1.0.0"}\n');
  const r = cli(root, ['init']);
  assert.equal(r.code, 1);
  assert.match(r.err, /npx --no-install backslop resolves to package version v1\.0\.0/);
  assert.equal(read(root, 'AGENTS.md'), block);
});

test('a renamed checkout recognizes only the former project-name slot during repair, switch and migrate', (t) => {
  const original = stand(t);
  pass(original, 'init', '--cli', SELF_CLI, '--workflow', 'tracker', '--tools', 'codex');
  gitAll(original);
  const parent = stand(t);
  run(parent, ['clone', '--local', original, 'renamed-checkout']);
  const root = path.join(parent, 'renamed-checkout');
  const rel = GUIDES[1];
  const originalGuide = read(root, rel);
  assert.ok(originalGuide.includes(`for ${path.basename(original)} stores`));
  assert.equal(existsSync(path.join(root, SEED[2])), false);
  pass(root, 'init');
  assert.equal(read(root, rel), originalGuide);
  assert.equal(read(root, SEED[2]), read(original, SEED[2]));
  const edited = originalGuide.replace('stores one file per task', 'stores private project notes');
  put(root, rel, edited);
  for (const args of [['init'], ['init', '--workflow', 'recommended']]) {
    const r = cli(root, args);
    assert.equal(r.code, 1);
    assert.match(r.err, /not an untouched workflow guide/);
  }
  pass(root, 'migrate');
  assert.equal(read(root, rel), edited);
  put(root, rel, originalGuide);
  pass(root, 'migrate');
  assert.equal(read(root, rel), originalGuide.replace(path.basename(original), 'renamed-checkout'));
  put(root, rel, originalGuide);
  pass(root, 'init', '--workflow', 'recommended');
  assert.equal(config(root).workflow, 'recommended');
  assert.match(read(root, rel), /operational tracker for renamed-checkout/);
});

for (const lang of ['en', 'ru']) {
  test(`archive ${lang} uses tracker-neutral wording without changing the result stub or lint`, (t) => {
    const root = stand(t);
    pass(root, 'init', '--cli', SELF_CLI, '--lang', lang);
    const resultFile = 'docs/archive/BS-1-sample/result.md';
    const recommended = 'complete {resultFile}: outcome and result belong to the approver; lint fails until then';
    const tracker = 'complete {resultFile} with the outcome and result; lint fails until then';
    const localized = (message) => lang === 'ru' ? ru(message, { resultFile }) : message.replace('{resultFile}', resultFile);
    pass(root, 'new', 'sample', '--title', 'Sample');
    const first = pass(root, 'archive', '1');
    assert.ok(first.out.includes(localized(recommended)), first.out);
    const stub = read(root, resultFile);
    rmSync(path.join(root, 'docs/archive/BS-1-sample'), { recursive: true });
    pass(root, 'init', '--workflow', 'tracker');
    pass(root, 'new', 'sample', '--title', 'Sample');
    const next = pass(root, 'archive', '1');
    assert.ok(next.out.includes(localized(tracker)), next.out);
    assert.doesNotMatch(next.out, /approver/);
    assert.equal(read(root, resultFile), stub);
    assert.equal(cli(root, ['lint']).code, 1);
    put(root, resultFile, 'Completed: recorded the sample.\n');
    pass(root, 'lint');
  });
}

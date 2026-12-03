import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BIN, REPO, cleanup, cli, gitAll, put, read, ru, ruTwinLine, run, toolCli, toolCopy } from './helpers.mjs';

const SELF_CLI = `node "${BIN.replaceAll('\\', '/')}"`;
const TRACKER_PATHS = ['backlog', 'archive', 'ROLES.md'];
const SKILLS = ['backslop-seed', 'backslop-writer', 'backslop-techdoc', 'backslop-humanizer'].sort();
const config = (root) => JSON.parse(read(root, 'backslop.json'));
const setConfig = (root, patch) => put(root, 'backslop.json', JSON.stringify({ ...config(root), ...patch }, null, 2));

function stand(t) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-docs-only-')));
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

function refuse(r, why) {
  assert.equal(r.code, 1, r.out + r.err);
  assert.equal(r.out, '');
  assert.match(r.err, why);
}

function noTracker(root, docs = 'docs') {
  for (const rel of TRACKER_PATHS) assert.equal(existsSync(path.join(root, docs, rel)), false, rel);
}

for (const lang of ['en', 'ru']) {
  test(`docs-only ${lang}: skeleton and selected adapter variants without task or batch outputs`, (t) => {
    const root = stand(t);
    const docs = 'handbook/engineering';
    pass(root, 'init', '--workflow', 'docs-only', '--lang', lang, '--dir', docs, '--cli', SELF_CLI,
      '--tools', 'claude,cursor,codex', '--hooks', 'codex');
    assert.equal(config(root).workflow, 'docs-only');
    noTracker(root, docs);
    assert.match(read(root, 'AGENTS.md'), /workflow: docs-only/);
    assert.match(read(root, 'AGENTS.md'), /lint --require-adapter/);
    assert.doesNotMatch(read(root, 'AGENTS.md'), /backslop-task|backslop-batch|\bstatus\b|\bworker\b/);
    assert.match(read(root, '.codex/hooks.json'), /hook stop/);
    for (const base of ['.claude/skills', '.agents/skills']) {
      assert.deepEqual(readdirSync(path.join(root, base)).sort(), SKILLS);
      const seed = read(root, `${base}/backslop-seed/SKILL.md`);
      assert.match(seed, /references\/inventory\.md/);
      assert.match(seed, /seed --scan/);
      assert.match(seed, /references\/adr-backfill\.md/);
      const backfill = read(root, `${base}/backslop-seed/references/adr-backfill.md`);
      const noFiling = lang === 'en' ? /report the open question.*without filing a task/ : /\u0441\u043e\u043e\u0431\u0449\u0438 .*\u043d\u0435 \u0441\u043e\u0437\u0434\u0430\u0432\u0430\u044f \u0437\u0430\u0434\u0430\u0447\u0443/;
      const tracking = lang === 'en' ? /With tracking enabled, file the question in `triage\/`/ : /\u0415\u0441\u043b\u0438 .*\u0432\u043a\u043b\u044e\u0447\u0451\u043d, .* `triage\/`/;
      const openQuestion = backfill.split('\n').find((line) => line.includes('`docs-only`'));
      assert.match(openQuestion ?? '', noFiling);
      assert.match(openQuestion ?? '', tracking);
      const writer = read(root, `${base}/backslop-writer/SKILL.md`);
      assert.match(writer, /writer\.style/);
      assert.match(writer, /backslop-techdoc/);
      assert.doesNotMatch(writer, /--parent|result\.md|backslop-task/);
    }
    assert.match(read(root, '.cursor/rules/backslop-writer.mdc'), /^---\ndescription: "[^\n]+"\nalwaysApply: false\n---\n<!-- backslop:generated -->/);
    assert.equal(existsSync(path.join(root, '.cursor/rules/backslop-task.mdc')), false);
    for (const rel of ['README.md', 'adr/adr-001-process.md', 'reference/README.md', 'GLOSSARY.md']) {
      assert.doesNotMatch(read(root, `${docs}/${rel}`), /archive\/|backlog\/|ROLES\.md/);
    }
    assert.match(read(root, `${docs}/adr/adr-001-process.md`), /^\*\*Status:\*\* Accepted$/m);
    assert.match(read(root, `${docs}/README.md`), /\]\(adr\/adr-001-process\.md\)/);
    pass(root, 'lint', '--require-adapters');
    gitAll(root);
    const writerFile = '.cursor/rules/backslop-writer.mdc';
    const expected = read(root, writerFile);
    rmSync(path.join(root, writerFile));
    const missing = cli(root, ['lint', '--require-adapter', 'cursor']);
    assert.equal(missing.code, 1);
    assert.ok(missing.err.includes(writerFile));
    pass(root, 'lint', '--require-adapter', 'claude');
    pass(root, 'init');
    assert.equal(read(root, writerFile), expected);
    pass(root, 'lint', '--require-adapters');
    assert.equal(run(root, ['status', '--porcelain']).stdout, '');
  });

  test(`docs-only ${lang}: adopts a Proposed process ADR without relabeling or rewriting it`, (t) => {
    const root = stand(t);
    const adr = 'docs/adr/adr-007-process.md';
    const authored = Buffer.from('\uFEFF# ADR-007: Draft process\r\n\r\n**Status:** Proposed\r\n\r\nAuthor text.\r\n');
    put(root, adr, authored);
    for (const args of [['--workflow', 'docs-only', '--lang', lang, '--cli', SELF_CLI], []]) {
      pass(root, 'init', ...args);
      assert.deepEqual(readFileSync(path.join(root, adr)), authored);
      pass(root, 'lint');
      const link = read(root, 'docs/README.md').split('\n').find((l) => l.includes('](adr/adr-007-process.md)'));
      assert.ok(link);
      assert.doesNotMatch(link, /^\s*\||\bAccepted\b/);
    }
    assert.deepEqual(readdirSync(path.join(root, 'docs/adr')), ['adr-007-process.md']);
  });

  test(`docs-only ${lang}: writer retains all local style rules and mandatory audit checks`, (t) => {
    const root = stand(t);
    pass(root, 'init', '--workflow', 'docs-only', '--lang', lang, '--cli', SELF_CLI, '--tools', 'codex');
    const rel = 'skills/backslop-writer/SKILL.md';
    const canonical = read(REPO, `${lang === 'en' ? 'templates/en' : 'templates'}/${rel}`);
    const writer = read(root, `.agents/${rel}`);
    const heading = lang === 'en' ? '## Local Rules' : ruTwinLine(rel, '## Local Rules');
    const bullets = (text) => text.split(`${heading}\n`)[1]?.split('\n## ')[0].match(/^- .+$/gm);
    assert.equal(bullets(canonical).length, 7);
    assert.deepEqual(bullets(writer), bullets(canonical));
    assert.match(writer, /`backslop-techdoc`[^\n]*`backslop-humanizer`/);

    for (const field of ['Score', 'Shippable', 'Blocking', 'Language', 'Findings']) {
      const criterion = canonical.split('\n').find((line) => line.startsWith(`- \`${field}\``));
      assert.ok(writer.includes(criterion), criterion);
    }
    const cannotPass = 'A check that also passes on the old text, or that cannot fail, is not a check.';
    assert.ok(writer.includes(lang === 'en' ? cannotPass : ruTwinLine(rel, cannotPass)));
    assert.match(writer, /`Regression check`[^\n]+`Findings`|`Findings`[^\n]+`Regression check`/);
    const regression = lang === 'en' ? '## Regression Check' : ruTwinLine(rel, '## Regression Check');
    const checkRules = writer.split(`${regression}\n`)[1];
    assert.match(checkRules, /^[^`\n]+`Regression check`[^\n]+$/m);
    if (lang === 'en') assert.match(checkRules, /Every audit finding must name a `Regression check` that fails on the old text and where it will live\./);
    assert.match(checkRules, /<!-- quote:<path> -->[^\n]+<!-- quote:before:<path> -->/);
    assert.doesNotMatch(writer, /--parent|\bFiled as\b|result\.md|backslop-task/);
  });
}

test('writer layout reference separates recommended filing from docs-only reporting', () => {
  const layout = read(REPO, 'docs/reference/01-layout.md');
  assert.match(layout, /^In the recommended workflow, `backslop-writer` .*It files every finding by severity:/m);
  assert.match(layout, /^In `docs-only`, `backslop-writer` .*standalone report without a task result or tracker filings/m);
  assert.match(layout, /The `tracker` workflow does not install `backslop-writer`/);
});

test('docs-only task commands refuse without task data; ADR and inventory still work', (t) => {
  const root = stand(t);
  pass(root, 'init', '--workflow', 'docs-only', '--cli', SELF_CLI);
  gitAll(root);
  for (const args of [['status', '--json'], ['tracks', '--json'], ['readiness', '1', '--json'],
    ['new', 'sample'], ['mv', '1', 'queue'], ['archive', '1'], ['brief', '1'], ['show', '1'],
    ['fold', '1'], ['fold'], ['seed', '--queue-reference']]) {
    refuse(cli(root, args), /requires task tracking.*docs-only.*init --workflow tracker/);
  }
  assert.match(pass(root, 'status', '--help').out, /docs-only/);
  noTracker(root);
  assert.equal(run(root, ['status', '--porcelain']).stdout, '');
  put(root, 'src/search/index.js', 'export const findByTitle = (rows, title) => rows.filter((row) => row.title === title);\n');
  const inventory = JSON.parse(pass(root, 'seed', '--scan', '--json').out);
  assert.ok(inventory.subsystems.some((s) => s.evidence === 'src/search'));
  assert.match(pass(root, 'adr', 'title-search', '--title', 'Choose exact title matching').out, /adr-002-title-search\.md/);
  put(root, 'docs/adr/adr-002-title-search.md', '# ADR-002: Choose exact title matching\n\n**Status:** Accepted\n\nUse exact titles as in `src/search/index.js`.\n');
  put(root, 'docs/reference/search.md', '# Search\n\n`findByTitle` compares exact strings. See [the entry point](../../src/search/index.js).\n');
  put(root, 'docs/reference/README.md', '# Reference\n\n[Search](search.md)\n');
  put(root, 'docs/README.md', read(root, 'docs/README.md') + '\n[Title search decision](adr/adr-002-title-search.md)\n');
  put(root, 'docs/GLOSSARY.md', '# Glossary\n\n**Title query:** exact title passed to [`findByTitle`](../src/search/index.js).\n');
  pass(root, 'lint');
  const gates = JSON.parse(pass(root, 'gates', '--json').out);
  assert.equal(gates.total, 1);
  assert.equal(gates.green, 1);
  assert.equal(gates.skipped, 0);
  noTracker(root);
});

for (const workflow of ['tracker', 'recommended']) {
  test(`docs-only → ${workflow} preserves authored documents through opt-in and repair`, (t) => {
    const root = stand(t);
    put(root, 'AGENTS.md', '# Project-specific instructions\n');
    put(root, 'docs/adr/adr-004-existing.md', '# ADR-004: Existing\n\n**Status:** Accepted\n');
    put(root, 'docs/reference/README.md', '# Reference\n\n[Search](search.md)\n');
    put(root, 'docs/reference/search.md', '# Search\n\nAuthored reference.\n');
    put(root, 'docs/GLOSSARY.md', '# Glossary\n\nAuthor vocabulary.\n');
    const authored = ['docs/adr/adr-004-existing.md', 'docs/reference/README.md', 'docs/reference/search.md', 'docs/GLOSSARY.md'];
    if (workflow === 'tracker') {
      put(root, 'docs/README.md', '# Authored index\n\n[Reference](reference/README.md)\n\n[Existing decision](adr/adr-004-existing.md)\n');
      authored.push('docs/README.md');
    }
    const before = authored.map((rel) => read(root, rel));
    pass(root, 'init', '--workflow', 'docs-only', '--cli', SELF_CLI, '--tools', 'codex');
    assert.deepEqual(authored.map((rel) => read(root, rel)), before);
    if (!authored.includes('docs/README.md')) authored.push('docs/README.md');
    const index = read(root, 'docs/README.md');
    const row = workflow === 'tracker' ? '[Documentation decision](adr/adr-005-process.md)' : '[Existing decision](adr/adr-004-existing.md)';
    put(root, 'docs/README.md', `${index}\n${row}\n`);
    authored.push('docs/adr/adr-005-process.md');
    const docsBefore = authored.map((rel) => read(root, rel));
    pass(root, 'lint', '--require-adapters');
    pass(root, 'init', '--workflow', workflow);
    assert.equal(config(root).workflow, workflow);
    for (const rel of TRACKER_PATHS) assert.ok(existsSync(path.join(root, 'docs', rel)), rel);
    assert.match(read(root, 'AGENTS.md'), /^# Project-specific instructions\n/);
    assert.match(read(root, '.agents/skills/backslop-seed/SKILL.md'), /seed --queue-reference.*queues/);
    const writer = '.agents/skills/backslop-writer/SKILL.md';
    if (workflow === 'recommended') assert.match(read(root, writer), /file every finding/);
    else assert.equal(existsSync(path.join(root, writer)), false);
    pass(root, 'status', '--json');
    pass(root, 'init');
    pass(root, 'lint', '--require-adapters');
    assert.deepEqual(authored.map((rel) => read(root, rel)), docsBefore);
    gitAll(root);
    refuse(cli(root, ['init', '--workflow', 'docs-only']), /docs\/backlog: conflicts with docs-only/);
    assert.equal(run(root, ['status', '--porcelain']).stdout, '');
  });
}

for (const rel of ['backlog/triage/BS-1-record.md', 'archive/BS-1-record/result.md', 'archive/LOG.md']) {
  test(`docs-only refuses a pre-config legacy path containing ${rel}`, (t) => {
    const root = stand(t);
    const bytes = rel === 'archive/LOG.md'
      ? '# Journal\r\n\r\n- <a id="bs-1"></a>`BS-1-record` · 2026-01-01 · completed · — · Record\r\n'
      : '# BS-1 · Existing record\r\n';
    put(root, `docs/${rel}`, bytes);
    gitAll(root);
    refuse(cli(root, ['init', '--workflow', 'docs-only', '--cli', SELF_CLI]), new RegExp(`docs/${rel.split('/')[0]}: conflicts with docs-only`));
    assert.equal(read(root, `docs/${rel}`), bytes);
    assert.equal(run(root, ['status', '--porcelain']).stdout, '');
    assert.equal(existsSync(path.join(root, 'backslop.json')), false);
  });
}

test('docs-only cannot disable a configured legacy tracker, even with no paths yet', (t) => {
  const root = stand(t);
  put(root, 'backslop.json', JSON.stringify({ lang: 'en', tools: [], cli: SELF_CLI }));
  gitAll(root);
  refuse(cli(root, ['init', '--workflow', 'docs-only']), /fresh setup option/);
  noTracker(root);
  assert.equal(run(root, ['status', '--porcelain']).stdout, '');
});

test('docs-only leaves a configured nonempty legacy tracker unchanged', (t) => {
  const root = stand(t);
  pass(root, 'init', '--cli', SELF_CLI);
  assert.equal(config(root).workflow, undefined);
  pass(root, 'new', 'keep', '--title', 'Keep');
  gitAll(root);
  refuse(cli(root, ['init', '--workflow', 'docs-only']), /docs\/backlog: conflicts with docs-only/);
  assert.equal(run(root, ['status', '--porcelain']).stdout, '');
  assert.match(read(root, 'docs/backlog/triage/BS-1-keep.md'), /Keep/);
  assert.equal(config(root).workflow, undefined);
});

test('docs-only refuses mixed flags, explicit completion rules and a foreign selected adapter before writes', (t) => {
  const root = stand(t);
  for (const modes of [['docs-only', 'tracker'], ['recommended', 'docs-only']]) {
    refuse(cli(root, ['init', '--workflow', modes[0], `--workflow=${modes[1]}`]), /cannot be combined/);
  }
  const foreign = '.agents/skills/backslop-task/SKILL.md';
  put(root, foreign, '# Foreign task skill\n');
  gitAll(root);
  refuse(cli(root, ['init', '--workflow', 'docs-only', '--cli', SELF_CLI, '--tools', 'codex']), /foreign adapter output/);
  assert.equal(run(root, ['status', '--porcelain']).stdout, '');
  assert.equal(read(root, foreign), '# Foreign task skill\n');
  pass(root, 'init', '--workflow', 'docs-only', '--cli', SELF_CLI);
  setConfig(root, { completionRules: ['require-supported-criteria'] });
  const before = read(root, 'backslop.json');
  for (const command of ['init', 'migrate', 'upgrade', 'lint']) {
    refuse(cli(root, [command]), /docs-only cannot enable completionRules/);
    assert.equal(read(root, 'backslop.json'), before);
  }
  noTracker(root);
});

test('docs-only treats a dangling tracker link as a conflict', {
  skip: process.platform === 'win32' && 'symlink creation requires privileges on Windows',
}, (t) => {
  const root = stand(t);
  pass(root, 'init', '--workflow', 'docs-only', '--cli', SELF_CLI);
  symlinkSync('missing', path.join(root, 'docs/archive'));
  gitAll(root);
  for (const args of [['init'], ['init', '--workflow', 'recommended'], ['migrate'], ['upgrade', '--pin-only'], ['adr', 'a']]) {
    refuse(cli(root, args), /docs\/archive: conflicts with docs-only/);
  }
  const lint = cli(root, ['lint']);
  assert.equal(lint.code, 1);
  assert.match(lint.err, /docs\/archive: conflicts with docs-only/);
  assert.equal(run(root, ['status', '--porcelain']).stdout, '');
});

test('docs-only skips old tracker migrations and preserves authored documents', (t) => {
  const root = stand(t);
  pass(root, 'init', '--workflow', 'docs-only', '--cli', SELF_CLI);
  put(root, 'docs/ROADMAP.md', '# Authored roadmap\n');
  setConfig(root, { version: undefined });
  gitAll(root);
  pass(root, 'migrate', '--dry-run');
  assert.equal(run(root, ['status', '--porcelain']).stdout, '');
  pass(root, 'migrate');
  assert.equal(config(root).workflow, 'docs-only');
  assert.equal(run(root, ['status', '--porcelain']).stdout, ' M backslop.json\n');
  gitAll(root);
  pass(root, 'migrate');
  pass(root, 'init');
  pass(root, 'lint');
  assert.equal(run(root, ['status', '--porcelain']).stdout, '');
  noTracker(root);
});

test('docs-only refuses incompatible or floating pins and known old installed packages', (t) => {
  const root = stand(t);
  const tool = toolCopy((dir) => put(dir, 'package.json', '{"type":"module","version":"1.0.0"}\n'));
  t.after(() => cleanup(tool));
  for (const flags of [[], ['--cli', 'npx backslop@latest'], ['--cli', 'npx backslop@0.21.2'],
    ['--cli', 'npx github:example/project#v1.1.0']]) {
    refuse(toolCli(tool, ['init', '--workflow', 'docs-only', ...flags], { cwd: root }), /newer than v1\.0\.0/);
    assert.deepEqual(readdirSync(root), ['.git']);
  }
  pass(root, 'init', '--workflow', 'docs-only', '--cli', SELF_CLI, '--lang', 'ru');
  setConfig(root, { cli: 'npx --no-install backslop' });
  put(root, 'node_modules/backslop/package.json', '{"version":"1.0.0"}');
  gitAll(root);
  const r = cli(root, ['init']);
  assert.equal(r.code, 1);
  assert.ok(r.err.includes(ru('{cli} resolves to package version v{installed}; upgrade the installed backslop to a release newer than v{last} before using {workflow} workflow, or explicitly configure a workflow-aware local CLI', {
    cli: 'npx --no-install backslop', installed: '1.0.0', last: '1.0.0', workflow: 'docs-only',
  })));
  assert.equal(run(root, ['status', '--porcelain']).stdout, '');
  noTracker(root);
});

test('docs-only upgrade rejects old release, then runs the newer migrate and init locally', {
  skip: process.platform === 'win32' && 'the stand-in for the directly spawned Git executable is a POSIX launcher',
}, (t) => {
  const root = stand(t);
  const shim = stand(t);
  const release = toolCopy((dir) => {
    put(dir, 'package.json', '{"type":"module","version":"1.1.0"}\n');
    put(dir, 'CHANGELOG.md', '# Changelog\n\n## v1.1.0\n\n- Fixture release\n');
  });
  t.after(() => cleanup(release));
  const pin = 'npx github:example/project#v1.1.0';
  const startup = toolCli(release, ['init', '--workflow', 'docs-only', '--cli', pin, '--tools', 'codex'], { cwd: root });
  assert.equal(startup.code, 0, startup.err);
  setConfig(root, { cli: pin.replace('1.1.0', '1.0.0'), version: '1.0.0', source: '.' });
  put(root, 'docs/reference/sample.md', '# Sample\n\nAuthor content.\n');
  put(root, 'docs/reference/README.md', '# Reference\n\n[Sample](sample.md)\n');
  const watched = ['docs/GLOSSARY.md', 'docs/reference/README.md', 'docs/reference/sample.md', 'docs/adr/adr-001-process.md'];
  const before = watched.map((rel) => read(root, rel));
  gitAll(root);
  for (const [command, script] of Object.entries({
    git: String.raw`const args = process.argv.slice(2);
if (args[0] === 'ls-remote') console.log('0123\trefs/tags/v1.0.0\n0124\trefs/tags/v1.1.0');
else retry('git', args, { ...process.env, PATH: process.env.ORIGINAL_PATH });`,
    npx: `retry(process.execPath, [${JSON.stringify(path.join(release, 'bin/backslop.js'))}, ...process.argv.slice(3)]);`,
  })) {
    const file = path.join(shim, `${command}.mjs`);
    put(shim, `${command}.mjs`, `import { spawnSync } from 'node:child_process';
const retry = (cmd, args, env = process.env) => process.exit(spawnSync(cmd, args, { env, stdio: 'inherit' }).status ?? 1);
${script}\n`);
    put(shim, command, `#!/bin/sh\nexec "${process.execPath}" "${file}" "$@"\n`);
    chmodSync(path.join(shim, command), 0o755);
  }
  const env = { ORIGINAL_PATH: process.env.PATH, PATH: `${shim}${path.delimiter}${process.env.PATH}` };
  refuse(cli(root, ['upgrade', '--to', '1.0.0', '--pin-only'], { env }), /v1\.0\.0 does not support docs-only/);
  assert.equal(run(root, ['status', '--porcelain']).stdout, '');
  const dry = cli(root, ['upgrade', '--dry-run'], { env });
  assert.equal(dry.code, 0, dry.err);
  assert.equal(run(root, ['status', '--porcelain']).stdout, '');
  const updated = cli(root, ['upgrade'], { env });
  assert.equal(updated.code, 0, updated.err);
  assert.match(updated.out, /v1\.1\.0 migrate[\s\S]*v1\.1\.0 init/);
  assert.equal(config(root).workflow, 'docs-only');
  assert.equal(config(root).cli, pin);
  assert.equal(config(root).version, '1.1.0');
  assert.deepEqual(watched.map((rel) => read(root, rel)), before);
  noTracker(root);
  assert.equal(toolCli(release, ['lint', '--require-adapters'], { cwd: root }).code, 0);
  assert.equal(cli(root, ['upgrade'], { env }).code, 0);
});

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadProject, parseCli } from '../../../dist/lib/config.js';
import { lintProject } from '../../../dist/lib/lint.js';
import { rewriteProsePins } from '../../../dist/lib/upgrade.js';
import { cleanup, cloneProject, makeProject, put, putLinked, read, runGit as run, toolCopy } from '../../support/project.mjs';
import { runCli, spawnToolCli } from '../../support/cli.mjs';
import { escapeRe, ru, ruCard, ruOutcome, ruRe, ruResult } from '../../support/i18n.mjs';
import { TOOL_VERSION } from '../../../dist/lib/version.js';
import { msg } from '../../../dist/lib/i18n.js';

const AREA = '[x](../../reference/README.md)';
const closed = (id, date = '2026-08-01') => ruResult(id, date, `${ruOutcome('completed')}.`);
const errSrc = (file, en, params) => `${escapeRe(`${file}: `)}${ruRe(en, params).source}`;
const errRe = (file, en, params) => new RegExp(errSrc(file, en, params));
const atLine = (lineNo) => ru('line {lineNo}', { lineNo });
const noErrorsRe = (count) => ruRe('lint: no errors{tail}', count === undefined ? {} : { tail: ru(', warnings {warnings}', { warnings: count }) });

const BROKEN = 'broken link {href} (line {line})';
const LAYOUT_OLDER = 'layout is older than the tool: v{stamp} < v{version} — run {cli} upgrade';
const UNPINNED = 'an unpinned cli fetches a fresh version on every run — run {cli} upgrade';
const PIN_DIFFERS = '{at}: pin {pin} differs from cli — expected {expected}; {cli} upgrade rewrites it';

function seedGreen(root) {
  put(root, 'docs/README.md', [
    read(root, 'docs/README.md').trimEnd(),
    '| [adr/adr-001-process.md](adr/adr-001-process.md) | process | Accepted |',
    '',
  ].join('\n'));
  put(root, 'docs/adr/adr-001-process.md', '# ADR-001: Process\n\n**Status:** Accepted\n');
  put(root, 'docs/backlog/queue/BS-1-a.md', ruCard('BS-1', 'A', { order: 10, area: AREA }));
  put(root, 'docs/archive/BS-4-e/task.md', ruCard('BS-4', 'D'));
  put(root, 'docs/archive/BS-4-e/result.md', closed('BS-4'));
}

const problems = (root) => lintProject(loadProject(root)).errors.map((p) => `${p.file}: ${p.msg}`);
const warnings = (root) => lintProject(loadProject(root)).warnings
  .filter((p) => !p.file.endsWith('docs/archive/BS-4-e'))
  .map((p) => `${p.file}: ${p.msg}`);

async function toolProject(t, mutate) {
  const dir = toolCopy(t);
  assert.equal((await spawnToolCli(dir, ['init', '--lang', 'ru'])).code, 0, 'the tool copy lays itself out');
  mutate(dir);
  return spawnToolCli(dir, ['lint']);
}

describe('Lint structure', { concurrency: 3 }, () => {
  let baseDir;
  before((t) => {
    baseDir = makeProject(t, { lang: 'ru' });
    seedGreen(baseDir);
  });
  after(() => cleanup(baseDir));

  test('lint: a green project has no errors, the CLI exits 0', async (t) => {
    const root = cloneProject(t, baseDir);
    assert.deepEqual(problems(root), []);
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, noErrorsRe());
    assert.doesNotMatch(r.err, /✖/, 'a green lint has no errors in stderr');
  });

  test('lint: an unknown flag is refused like in every other command', async (t) => {
    const root = cloneProject(t, baseDir);
    for (const args of [['--bogus'], ['--json'], ['--nope', '--json', 'foo']]) {
      const r = await runCli(root, ['lint', ...args]);
      assert.equal(r.code, 1, `${args.join(' ')}: ${r.out}`);
      assert.match(r.err, new RegExp(`^✖ ${ruRe('unknown option “{flag}”; see the command’s --help for its flags', { flag: args[0] }).source}`), args.join(' '));
      assert.doesNotMatch(r.out, noErrorsRe(), `${args.join(' ')}: lint ran anyway`);
    }
    assert.equal((await runCli(root, ['lint'])).code, 0);
  });

  test('lint: EN project accepts RU metadata and reports errors in English', async (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'backslop.json', '{"prefix":"BS","docs":"docs","gates":[],"lang":"en"}\n');
    put(root, 'docs/archive/BS-4-e/result.md', '# Result\n\n[TODO]\n');
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 1);
    assert.match(r.err, /result is incomplete/);
    assert.doesNotMatch(r.err, /\p{Script=Cyrillic}/u);
  });

  test('lint: version warnings do not redden the gate', async (t) => {
    const root = cloneProject(t, baseDir);
    setConfig(root, { version: undefined });
    assert.match(warnings(root).join('\n'), errRe('backslop.json', 'version stamp is missing — run {cli} upgrade or init'));
    setConfig(root, { version: '0.0.1' });
    assert.match(warnings(root).join('\n'), ruRe(LAYOUT_OLDER, { stamp: '0.0.1' }));
    setConfig(root, { version: TOOL_VERSION, cli: 'npx github:me/proj#v0.0.1' });
    assert.match(warnings(root).join('\n'), ruRe('cli pin v{pin} differs from version stamp v{stamp} — run {cli} upgrade', { pin: '0.0.1' }));
    setConfig(root, { version: TOOL_VERSION, cli: `npx github:me/proj#v${TOOL_VERSION}` });
    assert.deepEqual(warnings(root), []);
    setConfig(root, { version: '9.9.9' });
    assert.match(warnings(root).join('\n'), ruRe('version stamp is newer than the tool: v{stamp} > v{version} — update the installation or cli pin', { stamp: '9.9.9' }));
    setConfig(root, { version: TOOL_VERSION, cli: 'npx github:me/proj' });
    assert.match(warnings(root).join('\n'), ruRe(UNPINNED));
    setConfig(root, { version: TOOL_VERSION, cli: 'npx backslop' });
    assert.match(warnings(root).join('\n'), ruRe(UNPINNED));
    setConfig(root, { version: TOOL_VERSION, cli: 'npx backslop@latest' });
    assert.match(warnings(root).join('\n'), ruRe(UNPINNED));
    setConfig(root, { version: TOOL_VERSION, cli: 'backslop' });
    assert.deepEqual(warnings(root), [], 'a global installation carries no pin and does not warn');
    setConfig(root, { version: '0.0.1', cli: 'backslop' });
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, new RegExp(`⚠ ${errSrc('backslop.json', LAYOUT_OLDER)}`));
    assert.match(r.out, noErrorsRe(2));
  });

  test('lint: the CLI prints every error and exits 1', async (t) => {
    const root = cloneProject(t, baseDir);
    putLinked(root, 'docs/note.md', '[missing](none.md)\n');
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 1);
    assert.match(r.err, errRe('docs/note.md', BROKEN, { href: 'none.md' }));
    assert.match(r.err, ruRe('lint: errors {errors}{tail}', { errors: 1 }));
  });

  test('lint: template parity: renaming a canonical template does not switch the gate off', async (t) => {
    const project = await toolProject(t, (dir) => {
      rmSync(path.join(dir, 'templates', 'task.md'));
    });
    assert.equal(project.code, 1, project.out);
    assert.match(project.err, /templates\/task\.md[\s\S]*templates\/en\/task\.md/);
  });

  function withSlot(dir, name) {
    for (const rel of ['templates/brief.md', 'templates/en/brief.md']) {
      put(dir, rel, `${read(dir, rel)}\n{{${name}}}\n`);
    }
  }

  test('lint: 12. a template slot without a key in vars reddens the gate, with a key it does not', async (t) => {
    const dir = toolCopy(t);
    assert.equal((await spawnToolCli(dir, ['init', '--lang', 'ru'])).code, 0, 'the tool copy lays itself out');
    withSlot(dir, 'budget');
    const red = await spawnToolCli(dir, ['lint']);
    assert.equal(red.code, 1, red.out);
    assert.match(red.err, ruRe('templates/{layer}{rel} placeholder {{{name}}} has no key in vars', { layer: '', rel: 'brief.md', name: 'budget' }));
    assert.match(red.err, ruRe('templates/{layer}{rel} placeholder {{{name}}} has no key in vars', { layer: 'en/', rel: 'brief.md', name: 'budget' }));

    put(dir, 'dist/lib/templates.js', read(dir, 'dist/lib/templates.js')
      .replace("[/^brief\\.md$/, ['autonomy',", "[/^brief\\.md$/, ['autonomy', 'budget',"));
    const green = await spawnToolCli(dir, ['lint']);
    assert.equal(green.code, 0, green.err);
  });

  test('lint: template parity: a missing English layer is an error, not silence', async (t) => {
    const project = await toolProject(t, (dir) => rmSync(path.join(dir, 'templates', 'en'), { recursive: true }));
    assert.equal(project.code, 1, project.out);
    assert.match(project.err, ruRe('templates/en/ is missing'));
  });

  test('lint: template parity and slot errors follow an en project language', async (t) => {
    const dir = toolCopy(t);
    assert.equal((await spawnToolCli(dir, ['init', '--lang', 'en'])).code, 0);
    rmSync(path.join(dir, 'templates', 'en', 'task.md'));
    put(dir, 'templates/brief.md', `${read(dir, 'templates/brief.md')}{{budget}}\n`);
    const r = await spawnToolCli(dir, ['lint']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /templates\/task\.md has no en source templates\/en\/task\.md/);
    assert.match(r.err, /templates\/brief\.md placeholder \{\{budget\}\} has no key in vars/);
  });

  test('lint: a foreign templates/ does not wake the parity gate', async (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'templates/skills/own-skill/SKILL.md', '{{cli}}\n');
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(problems(root), []);
  });

  test('lint: a layout directory that is a file is a gate error naming the path, not a stack', async (t) => {
    for (const rel of ['docs/backlog', 'docs/backlog/queue', 'docs/adr', 'docs/archive/BS-4-e/minor', 'docs/archive']) {
      const root = cloneProject(t, baseDir);
      rmSync(path.join(root, ...rel.split('/')), { recursive: true, force: true });
      put(root, rel, 'x\n');
      const r = await runCli(root, ['lint']);
      assert.equal(r.code, 1, `${rel}: ${r.out}`);
      assert.ok(r.err.split('\n').includes(`✖ ${rel}: ${ru('a file, expected a directory')}`), `${rel}: ${r.err}`);
      assert.doesNotMatch(r.err, /ENOTDIR|node:fs|\n\s+at /, `${rel}: a stack`);
    }
  });

  test('lint: a stale pin in a gate command or probe is an error naming gates[i]', async (t) => {
    const root = cloneProject(t, baseDir);
    const V = TOOL_VERSION;
    const now = `npx github:me/proj#v${V}`;
    setConfig(root, { cli: now, version: V, lang: 'en', gates: [`${now} lint`, { command: `cd . && ${now} lint && npx github:me/proj#v0.1.0 gates`, when: ['docs/**'] }] });
    const gateErrors = problems(root);
    assert.ok(gateErrors.includes(`backslop.json: gates[1]: pin github:me/proj#v0.1.0 differs from cli — expected github:me/proj#v${V}; ${now} upgrade rewrites it`), gateErrors.join(' | '));
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /backslop\.json: gates\[1\]: pin/);

    setConfig(root, { gates: [`${now} lint`], probe: 'npx github:me/proj#v0.1.0 status' });
    const probeErrors = problems(root);
    assert.ok(probeErrors.some((p) => p.startsWith('backslop.json: probe: pin github:me/proj#v0.1.0 differs from cli')), probeErrors.join(' | '));
    setConfig(root, { probe: `${now} status` });
    assert.deepEqual(problems(root), []);
  });

  test('lint: a suffixed pin in gates, probe or a live file is an error that says it is not the cli pin', async (t) => {
    const root = cloneProject(t, baseDir);
    const V = TOOL_VERSION;
    const now = `npx github:me/proj#v${V}`;
    setConfig(root, { cli: now, version: V, lang: 'en', gates: [`${now} lint`, 'npx github:me/proj#v0.1.0-rc.1 gates'], probe: 'npx github:me/proj#v0.1.0x status' });
    put(root, 'docs/README.md', `${read(root, 'docs/README.md')}\nRun npx github:me/proj#v0.1.0-rc.1 lint.\n`);
    const found = problems(root);
    const tail = `it is not the cli pin ${now.slice(4)}; upgrade leaves it, fix it by hand`;
    assert.ok(found.includes(`backslop.json: gates[1]: pin github:me/proj#v0.1.0-rc.1 has a suffix — ${tail}`), found.join(' | '));
    assert.ok(found.includes(`backslop.json: probe: pin github:me/proj#v0.1.0x has a suffix — ${tail}`), found.join(' | '));
    assert.ok(found.some((p) => /^docs\/README\.md: line \d+: pin github:me\/proj#v0\.1\.0-rc\.1 has a suffix — /.test(p)), found.join(' | '));
    assert.equal((await runCli(root, ['lint'])).code, 1);
    setConfig(root, { gates: [`${now} lint`], probe: `${now} status` });
    put(root, 'docs/README.md', read(root, 'docs/README.md').replace('#v0.1.0-rc.1', `#v${V}`));
    assert.deepEqual(problems(root), []);
  });

  test('lint: a stale pin with a .git suffix or without v in gates[i] or probe is an error too', (t) => {
    const root = cloneProject(t, baseDir);
    const V = TOOL_VERSION;
    const now = `npx github:me/proj#v${V}`;
    setConfig(root, { cli: now, version: V, lang: 'en', gates: ['npx github:me/proj.git#v0.1.0 lint'], probe: 'npx github:me/proj#0.1.0 status' });
    const found = problems(root);
    assert.ok(found.includes(`backslop.json: gates[0]: pin github:me/proj.git#v0.1.0 differs from cli — expected github:me/proj#v${V}; ${now} upgrade rewrites it`), found.join(' | '));
    assert.ok(found.some((p) => p.startsWith('backslop.json: probe: pin github:me/proj#0.1.0 differs from cli')), found.join(' | '));
  });

  test('lint: a stale pin in a file upgrade skips names a hand edit as the remedy', { skip: process.platform === 'win32' }, (t) => {
    const root = cloneProject(t, baseDir);
    const shared = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-shared-')));
    t.after(() => cleanup(shared));
    const now = `npx github:me/proj#v${TOOL_VERSION}`;
    put(root, 'backslop.json', `${JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), cli: now, lang: 'en' }, null, 2)}\n`);
    writeFileSync(path.join(shared, 'package.json'), '{"scripts":{"l":"npx github:me/proj#v0.1.0 lint"}}\n');
    symlinkSync(shared, path.join(root, 'vendor'));
    writeFileSync(path.join(root, 'docs', 'NOTES.md'), Buffer.concat([Buffer.from([0xC7, 0xE0, 0xEC]), Buffer.from(': `npx github:me/proj#v0.1.0 lint`\n')]));
    put(root, 'docs/reference/README.md', `${read(root, 'docs/reference/README.md')}\nRun \`npx github:me/proj#v0.1.0 status\`.\n`);
    put(root, 'misc/notes.md', 'Run `npx github:me/proj#v0.1.0 status`.\n');
    symlinkSync(path.join(root, 'misc', 'notes.md'), path.join(root, 'NOTES.md'));
    const found = problems(root);
    assert.ok(found.some((p) => p.startsWith('NOTES.md: line 1:') && p.endsWith('upgrade does not rewrite it (the path goes through the symlink NOTES.md) — edit it by hand')), found.join(' | '));
    assert.ok(found.some((p) => p.startsWith('vendor/package.json: line 1: pin github:me/proj#v0.1.0 differs from cli') && p.endsWith('upgrade does not rewrite it (the path goes through the symlink vendor) — edit it by hand')), found.join(' | '));
    assert.ok(found.some((p) => p.startsWith('docs/NOTES.md: line 1:') && p.endsWith('upgrade does not rewrite it (the file is not UTF-8) — edit it by hand')), found.join(' | '));
    assert.ok(found.some((p) => p.startsWith('docs/reference/README.md:') && p.endsWith(`${now} upgrade rewrites it`)), found.join(' | '));
  });

  function setConfig(root, patch) {
    put(root, 'backslop.json', `${JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), ...patch }, null, 2)}\n`);
  }

  test('lint: a live pin that differs from cli is an error naming the file and line, green once fixed', (t) => {
    const root = cloneProject(t, baseDir);
    const V = TOOL_VERSION;
    setConfig(root, { cli: `npx github:me/proj#v${V}`, version: V });
    put(root, 'package.json', `{"scripts":{"lint:backslop":"npx github:me/proj#v0.1.0 lint"}}\n`);
    put(root, '.github/workflows/ci.yml', `steps:\n  - run: npx github:me/proj#v0.1.0 init\n`);
    const errors = problems(root);
    assert.ok(errors.some((p) => p.startsWith('package.json:')), errors.join(' | '));
    assert.ok(errors.some((p) => p.startsWith('.github/workflows/ci.yml:')), errors.join(' | '));
    put(root, 'package.json', `{"scripts":{"lint:backslop":"npx github:me/proj#v${V} lint"}}\n`);
    put(root, '.github/workflows/ci.yml', `steps:\n  - run: npx github:me/proj#v${V} init\n`);
    assert.deepEqual(problems(root), []);

    // The npm form of a pin is compared the same way.
    setConfig(root, { cli: `npx backslop@${V}`, version: V });
    putLinked(root, 'docs/ROADMAP.md', 'Installed with `npx backslop@0.3.0`.\n');
    const roadmapErrors = problems(root);
    assert.ok(roadmapErrors.some((p) => errRe('docs/ROADMAP.md', PIN_DIFFERS, { at: atLine(1), pin: 'backslop@0.3.0' }).test(p)), roadmapErrors.join(' | '));
    putLinked(root, 'docs/ROADMAP.md', `Installed with \`npx backslop@${V}\`.\n`);
    put(root, 'docs/archive/README.md', '# Archive\n');
    assert.deepEqual(problems(root), []);
  });

  test('lint: a stale pin in history files or quoted as card evidence is not drift', (t) => {
    const root = cloneProject(t, baseDir);
    setConfig(root, { cli: `npx github:me/proj#v${TOOL_VERSION}`, version: TOOL_VERSION });
    // Records of a moment are not instructions: their versions are not drift.
    put(root, 'docs/adr/adr-001-process.md', '# ADR-001: Process\n\n**Status:** Accepted\n\nAt `npx github:me/proj#v0.1.0`.\n');
    put(root, 'docs/archive/BS-4-e/task.md', `${ruCard('BS-4', 'D')}\nRan with \`npx github:me/proj#v0.1.0 lint\`.\n`);
    assert.deepEqual(problems(root), []);

    // A task card quotes the pin as the evidence of the moment — nothing to warn about.
    put(root, 'docs/backlog/queue/BS-1-a.md', `${ruCard('BS-1', 'A', { order: 10, area: AREA })}\nMeasured on \`npx github:me/proj#v0.1.0\`.\n`);
    assert.deepEqual(problems(root), []);
  });

  test('lint: local source rejects missing paths and file URLs by field, green after correction', async (t) => {
    const root = cloneProject(t, baseDir);
    setConfig(root, { lang: 'en' });
    const missing = path.join(root, 'missing-source');
    for (const source of ['./missing-source', 'missing/source', missing, pathToFileURL(missing).href]) {
      setConfig(root, { source });
      const red = await runCli(root, ['lint']);
      assert.equal(red.code, 1, `${source}: ${red.out}${red.err}`);
      assert.match(red.err, /backslop\.json: source .* does not exist/);
    }
    setConfig(root, { source: './' });
    assert.deepEqual(problems(root), []);
    const green = await runCli(root, ['lint']);
    assert.equal(green.code, 0, green.out + green.err);
  });

  test('lint: local source rejects ordinary directories and files inside a parent repository', async (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'ordinary/file.txt', 'not a repository\n');
    run(root, ['remote', 'add', 'ordinary/file.txt', 'https://example.invalid/repo.git']);
    for (const source of ['./ordinary', './ordinary/file.txt', 'ordinary/file.txt', pathToFileURL(path.join(root, 'ordinary')).href]) {
      setConfig(root, { source, lang: 'en' });
      const red = await runCli(root, ['lint']);
      assert.equal(red.code, 1, `${source}: ${red.out}${red.err}`);
      assert.match(red.err, /backslop\.json: source .* is not a Git repository/);
    }
  });

  test('lint: local source rejects a file URL that cannot name a filesystem path', async (t) => {
    const root = cloneProject(t, baseDir);
    setConfig(root, { source: 'file:///source%2Frepo', lang: 'en' });
    const red = await runCli(root, ['lint']);
    assert.equal(red.code, 1, red.out + red.err);
    assert.match(red.err, /backslop\.json: source .* is not a local file URL/);
  });

  test('lint: local source accepts repositories, Git directories, bare repos and linked worktrees without tags', (t) => {
    const root = cloneProject(t, baseDir);
    run(root, ['commit', '-q', '--allow-empty', '-m', 'initial']);
    const bare = path.join(root, 'bare-source');
    run(root, ['init', '-q', '--bare', bare]);
    const linked = path.join(root, 'linked-source');
    run(root, ['worktree', 'add', '-q', '-b', 'linked-source', linked]);
    const spaced = path.join(root, 'source with spaces');
    run(root, ['init', '-q', spaced]);
    for (const source of ['./', './.git', './bare-source', './linked-source', pathToFileURL(spaced).href]) {
      setConfig(root, { source, lang: 'en' });
      assert.deepEqual(problems(root), [], source);
    }
  });

  test('lint: local source resolves a relative path from the project root when invoked below it', async (t) => {
    const root = cloneProject(t, baseDir);
    run(root, ['init', '-q', 'sources/release']);
    mkdirSync(path.join(root, 'sub'), { recursive: true });
    setConfig(root, { source: 'sources/release', lang: 'en' });
    const green = await runCli(path.join(root, 'sub'), ['lint']);
    assert.equal(green.code, 0, green.out + green.err);
    setConfig(root, { source: 'sources/missing' });
    const red = await runCli(path.join(root, 'sub'), ['lint']);
    assert.equal(red.code, 1, red.out + red.err);
    assert.match(red.err, /backslop\.json: source .* does not exist/);
  });

  test('lint: source leaves remote locators, aliases, helpers and an absent source unchanged', (t) => {
    const root = cloneProject(t, baseDir);
    run(root, ['remote', 'add', 'releases/stable', 'https://example.invalid/repo.git']);
    for (const source of [undefined, 'origin', 'releases/stable', 'https://example.invalid/repo.git', 'ssh://git@example.invalid/repo',
      'git@example.invalid:org/repo.git', 'helper::repository/path', 'file::repository/path', 'github:owner/repo']) {
      setConfig(root, { source });
      assert.deepEqual(problems(root), [], String(source));
    }
    for (const command of ['node bin/backslop.js', 'backslop', 'npx --no-install backslop', 'npx backslop@0.1.0']) {
      setConfig(root, { cli: command });
      assert.deepEqual(problems(root), [], command);
    }
  });

  test('lint: local source keeps the SSH host file distinct from file URLs', async (t) => {
    const root = cloneProject(t, baseDir);
    for (const source of ['file:team/repo.git', 'file:/team/repo.git', 'file::team/repo.git']) {
      setConfig(root, { source, lang: 'en' });
      const green = await runCli(root, ['lint']);
      assert.equal(green.code, 0, `${source}: ${green.out}${green.err}`);
    }
    setConfig(root, { source: pathToFileURL(path.join(root, 'missing-source')).href });
    const red = await runCli(root, ['lint']);
    assert.equal(red.code, 1, red.out + red.err);
    assert.match(red.err, /backslop\.json: source .* does not exist/);
  });

  test('lint: local source expands home-relative paths after project-local path precedence', async (t) => {
    const root = cloneProject(t, baseDir);
    const repository = path.join(root, 'release-source');
    const source = `~/${path.relative(os.homedir(), repository).split(path.sep).join('/')}`;
    run(root, ['init', '-q', repository]);
    setConfig(root, { source, lang: 'en' });
    const green = await runCli(root, ['lint']);
    assert.equal(green.code, 0, `${source}: ${green.out}${green.err}`);
    setConfig(root, { source: `${source}/missing` });
    const missing = await runCli(root, ['lint']);
    assert.equal(missing.code, 1, missing.out + missing.err);
    assert.match(missing.err, /backslop\.json: source .* does not exist/);
    put(root, 'ordinary/file.txt', 'not a repository\n');
    const ordinary = `~/${path.relative(os.homedir(), path.join(root, 'ordinary')).split(path.sep).join('/')}`;
    setConfig(root, { source: ordinary });
    const invalid = await runCli(root, ['lint']);
    assert.equal(invalid.code, 1, invalid.out + invalid.err);
    assert.match(invalid.err, /backslop\.json: source .* is not a Git repository/);
    run(root, ['init', '-q', '~/tool']);
    setConfig(root, { source: '~/tool' });
    assert.deepEqual(problems(root), []);
  });

  test('lint: local source diagnostic follows the project language', (t) => {
    const root = cloneProject(t, baseDir);
    const source = './missing-source';
    const key = 'source “{source}” does not exist — set source to a local Git repository or a remote locator';
    for (const lang of ['en', 'ru']) {
      setConfig(root, { source, lang });
      const expected = msg(lang, key, { source });
      assert.deepEqual(problems(root), [`backslop.json: ${expected}`]);
      if (lang === 'ru') assert.notEqual(expected, msg('en', key, { source }));
    }
  });

  test('lint: local no-install cli rejects bare calls by live file and line, green after correction', async (t) => {
    const root = cloneProject(t, baseDir);
    const local = 'npx --no-install backslop';
    setConfig(root, { cli: local, lang: 'en' });
    put(root, 'README.md', 'See [docs](docs/README.md).\nRun `npx backslop status`.\n');
    put(root, 'package.json', '{"scripts":{"lint":"npx backslop lint"}}\n');
    put(root, '.github/workflows/ci.yml', 'steps:\n  - run: npx backslop lint\n');
    const result = await runCli(root, ['lint']);
    assert.equal(result.code, 1, result.out + result.err);
    for (const [file, line] of [['README.md', 2], ['package.json', 1], ['.github/workflows/ci.yml', 2]]) {
      assert.ok(result.err.includes(`${file}: line ${line}:`), result.err);
    }
    assert.ok(result.err.includes(local), result.err);
    put(root, 'README.md', `See [docs](docs/README.md).\nRun \`${local} status\`.\n`);
    put(root, 'package.json', JSON.stringify({ scripts: { lint: `${local} lint` } }) + '\n');
    put(root, '.github/workflows/ci.yml', `steps:\n  - run: ${local} lint\n`);
    assert.deepEqual(problems(root), []);
  });

  test('lint: local no-install cli rejects an escaped closing quote in package.json', async (t) => {
    const root = cloneProject(t, baseDir);
    const local = 'npx --no-install backslop';
    const bare = '{"scripts":{"check":"sh -c \\"npx backslop\\""}}';
    setConfig(root, { cli: local, lang: 'en' });
    assert.deepEqual(JSON.parse(bare), { scripts: { check: 'sh -c "npx backslop"' } });
    put(root, 'package.json', bare);
    assert.deepEqual(problems(root), [
      `package.json: line 1: bare npx backslop omits the cli installation restriction — use ${local} configured in backslop.json`,
    ]);
    const red = await runCli(root, ['lint']);
    assert.equal(red.code, 1, red.out + red.err);
    put(root, 'package.json', bare.replace('npx backslop', local));
    assert.deepEqual(problems(root), []);
    const green = await runCli(root, ['lint']);
    assert.equal(green.code, 0, green.out + green.err);
  });

  test('lint: local no-install cli rejects bare gate and probe commands by entry', async (t) => {
    const root = cloneProject(t, baseDir);
    const local = 'npx --no-install backslop';
    setConfig(root, { cli: local, lang: 'en', gates: ['npx backslop lint', { command: 'npx backslop status', when: ['docs/**'] }], probe: 'npx backslop lint' });
    const result = await runCli(root, ['lint']);
    assert.equal(result.code, 1, result.out + result.err);
    for (const at of ['gates[0]', 'gates[1]', 'probe']) {
      assert.ok(result.err.includes(`backslop.json: ${at}:`), result.err);
    }
    assert.ok(result.err.includes(local), result.err);
    setConfig(root, { gates: [`${local} lint`, { command: `${local} status`, when: ['docs/**'] }], probe: `${local} lint` });
    assert.deepEqual(problems(root), []);
  });

  test('lint: local no-install cli leaves historical bare calls silent and journal header live', (t) => {
    const root = cloneProject(t, baseDir);
    setConfig(root, { cli: 'npx --no-install backslop', lang: 'en' });
    put(root, 'docs/adr/adr-001-process.md', '# ADR-001: Process\n\n**Status:** Accepted\n\nRan `npx backslop lint`.\n');
    put(root, 'docs/backlog/queue/BS-1-a.md', `${read(root, 'docs/backlog/queue/BS-1-a.md')}\nRan \`npx backslop lint\`.\n`);
    put(root, 'docs/archive/BS-4-e/task.md', `${read(root, 'docs/archive/BS-4-e/task.md')}\nRan \`npx backslop lint\`.\n`);
    const entry = '- <a id="bs-6"></a>`BS-6-y` · 2026-09-01 · completed · — · Ran `npx backslop lint`';
    put(root, 'docs/archive/LOG.md', `# Log\n\n${entry}\n`);
    assert.deepEqual(problems(root), []);
    put(root, 'docs/archive/LOG.md', `# Log\nRun \`npx backslop show N\`.\n${entry}\n`);
    const found = problems(root);
    assert.equal(found.length, 1, found.join(' | '));
    assert.ok(found[0].startsWith('docs/archive/LOG.md: line 2:'), found[0]);
  });

  test('lint: bare calls keep the existing pinned, floating, global and self-host cli verdicts', (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'README.md', 'See [docs](docs/README.md).\nRun `npx backslop status`.\n');
    for (const command of [`npx github:me/proj#v${TOOL_VERSION}`, `npx backslop@${TOOL_VERSION}`, 'npx backslop', 'npx backslop@latest', 'backslop', 'node bin/backslop.js']) {
      setConfig(root, { cli: command, gates: ['npx backslop lint'], probe: 'npx backslop status' });
      assert.deepEqual(problems(root), [], command);
    }
  });

  test('lint: local no-install cli checks literal quoted and fenced command text', (t) => {
    const root = cloneProject(t, baseDir);
    const lines = [
      'Run `npx backslop lint`.',
      '```sh',
      'npx backslop lint && npm test',
      'echo "npx backslop lint"',
      "printf '%s' 'npx backslop status'",
      'sh -c "npx backslop lint"',
      '(npx\tbackslop status)',
      '```',
    ];
    setConfig(root, { cli: 'npx --no-install backslop', lang: 'en' });
    putLinked(root, 'docs/calls.md', lines.join('\n') + '\n');
    const found = problems(root);
    assert.equal(found.length, 6, found.join(' | '));
    for (const line of [1, 3, 4, 5, 6, 7]) {
      assert.ok(found.some((p) => p.startsWith(`docs/calls.md: line ${line}: bare npx`)), found.join(' | '));
    }
    setConfig(root, { gates: ['echo "npx backslop lint"', "printf '%s' 'npx backslop status'"], probe: 'sh -c "npx backslop lint"' });
    const configured = problems(root).filter((p) => p.startsWith('backslop.json:'));
    assert.equal(configured.length, 3, configured.join(' | '));
  });

  test('lint: local no-install cli ignores normal text, longer tokens, pins and other options', (t) => {
    const root = cloneProject(t, baseDir);
    const controls = [
      'backslop can be called using npx', 'anpx backslop', './npx backslop', '$npx backslop',
      'npx backslop-other', 'npx backslopx', 'npx backslop@latest', 'npx backslop@0.1.0',
      'npx backslop.js', 'npx backslop/other', 'npx --yes backslop', 'npx -y backslop',
      'npx --no-install backslop', 'npx github:me/backslop#v0.1.0',
      'npx backslop\\other',
    ];
    setConfig(root, { cli: '  npx --no-install backslop  ', gates: controls, probe: controls.join(' && ') });
    putLinked(root, 'docs/controls.md', controls.map((command) => `\`${command}\``).join('\n') + '\n');
    assert.deepEqual(problems(root), []);
  });

  test('lint: local no-install cli diagnostic follows the project language', (t) => {
    const root = cloneProject(t, baseDir);
    const key = '{at}: bare {command} omits the cli installation restriction — use {cli} configured in {config}';
    const local = 'npx --no-install backslop';
    putLinked(root, 'docs/calls.md', 'Run `npx backslop status`.\n');
    for (const lang of ['en', 'ru']) {
      setConfig(root, { cli: local, lang, gates: ['npx backslop lint'] });
      const at = msg(lang, 'line {lineNo}', { lineNo: 1 });
      const expected = (location) => msg(lang, key, { at: location, command: 'npx backslop', cli: local, config: 'backslop.json' });
      assert.deepEqual(problems(root), [`docs/calls.md: ${expected(at)}`, `backslop.json: ${expected('gates[0]')}`]);
      if (lang === 'ru') assert.notEqual(expected(at), msg('en', key, { at, command: 'npx backslop', cli: local, config: 'backslop.json' }));
    }
  });

  test('lint: local no-install cli reads symlink and non-UTF-8 live command text', { skip: process.platform === 'win32' }, (t) => {
    // Windows symlinks require privileges that the test runner may not have.
    const root = cloneProject(t, baseDir);
    setConfig(root, { cli: 'npx --no-install backslop', lang: 'en' });
    put(root, 'misc/calls.md', 'Run `npx backslop status`.\n');
    symlinkSync(path.join(root, 'misc/calls.md'), path.join(root, 'CALLS.md'));
    writeFileSync(path.join(root, 'docs/bytes.md'), Buffer.concat([Buffer.from([0xff]), Buffer.from(' `npx backslop lint`\n')]));
    put(root, 'docs/README.md', `${read(root, 'docs/README.md')}\n[bytes.md](bytes.md)\n`);
    const found = problems(root);
    assert.equal(found.length, 2, found.join(' | '));
    for (const file of ['CALLS.md', 'docs/bytes.md']) {
      assert.ok(found.some((p) => p.startsWith(`${file}: line 1: bare npx backslop`)), found.join(' | '));
    }
  });

  test('lint: an unpinned cli leaves a stale prose pin silent', (t) => {
    const root = cloneProject(t, baseDir);
    const V = TOOL_VERSION;
    putLinked(root, 'docs/notes.md', 'Installed with `npx backslop@0.3.0`.\n');
    setConfig(root, { cli: `npx backslop@${V}`, version: V });
    assert.ok(problems(root).some((p) => p.startsWith(`docs/notes.md: ${atLine(1)}:`)), 'a pinned cli sees the stale pin');
    // A cli without a pin has nothing to compare with: self-host and a global install stay silent.
    setConfig(root, { cli: 'node bin/backslop.js', version: V });
    assert.deepEqual(problems(root), []);
    assert.deepEqual(warnings(root), []);
    setConfig(root, { cli: 'npx backslop', version: V });
    assert.deepEqual(problems(root), [], 'npx with no pin');
  });

  test('lint: a pin in a journal entry is a record of its moment, the LOG.md header stays live', (t) => {
    const root = cloneProject(t, baseDir);
    const V = TOOL_VERSION;
    const old = 'npx github:me/proj#v0.1.0';
    const now = `npx github:me/proj#v${V}`;
    put(root, 'backslop.json', `${JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), cli: now, version: V }, null, 2)}\n`);
    const entry = `- <a id="bs-6"></a>\`BS-6-y\` · 2026-09-01 · completed · — · Measured with \`${old} lint\``;
    put(root, 'docs/archive/LOG.md', `# Log\n\nBodies: \`${now} show N\`.\n\n${entry}\n`);
    assert.deepEqual(problems(root), []);
    assert.deepEqual(rewriteProsePins(root, 'docs', 'BS', parseCli(now), V), []);

    put(root, 'docs/archive/LOG.md', `# Log\n\nBodies: \`${old} show N\`.\n\n${entry}\n`);
    const found = problems(root);
    assert.equal(found.length, 1, found.join(' | '));
    assert.match(found[0], new RegExp(`^${errSrc('docs/archive/LOG.md', PIN_DIFFERS, { at: atLine(3), pin: 'github:me/proj#v0.1.0' })}`));
    assert.deepEqual(rewriteProsePins(root, 'docs', 'BS', parseCli(now), V), ['docs/archive/LOG.md']);
    assert.equal(read(root, 'docs/archive/LOG.md'), `# Log\n\nBodies: \`${now} show N\`.\n\n${entry}\n`);
    assert.deepEqual(problems(root), []);
  });

  test('lint: a prose pin in the other forms parseCli accepts, .git suffix or no v, is checked too', (t) => {
    const root = cloneProject(t, baseDir);
    const V = TOOL_VERSION;
    put(root, 'backslop.json', `${JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), cli: `npx github:me/proj#v${V}`, version: V }, null, 2)}\n`);
    putLinked(root, 'docs/ROADMAP.md', 'Run `npx github:me/proj.git#v0.1.0 lint` or `npx github:me/proj#0.1.0 lint`.\n');
    const found = problems(root);
    assert.ok(found.some((p) => errRe('docs/ROADMAP.md', PIN_DIFFERS, { at: atLine(1), pin: 'github:me/proj.git#v0.1.0' }).test(p)), found.join(' | '));
    assert.ok(found.some((p) => errRe('docs/ROADMAP.md', PIN_DIFFERS, { at: atLine(1), pin: 'github:me/proj#0.1.0' }).test(p)), found.join(' | '));
    putLinked(root, 'docs/ROADMAP.md', `Run \`npx github:me/proj.git#v${V} lint\` or \`npx github:me/proj#${V} lint\`.\n`);
    assert.deepEqual(problems(root), [], 'the current version in another form is no drift');
  });
});

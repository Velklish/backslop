import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync,
  rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TOOL_VERSION } from '../../../dist/lib/version.js';
import { cleanup, cloneProject, gitAll, put, read, runGit } from '../../support/project.mjs';
import { runCli } from '../../support/cli.mjs';
import { FIELD, ru, ruLineRe, ruOutcome, ruRe, ruResult } from '../../support/i18n.mjs';

const CYRILLIC = /\p{Script=Cyrillic}/u;
const MARKERS = '{label} must not contain the backslop:start or backslop:end markers: it sits inside the block, and a marker there would copy a block boundary into the block text';
const BACKTICK = '{label} must not contain a backtick: the template puts it in a code span, and a backtick inside closes it';

let baseRepo;
before((t) => {
  baseRepo = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-init-')));
  t.after(() => cleanup(baseRepo));
  runGit(baseRepo, ['init', '-q', '-b', 'main']);
  runGit(baseRepo, ['config', 'commit.gpgsign', 'false']);
  runGit(baseRepo, ['config', 'user.email', 'test@example.com']);
  runGit(baseRepo, ['config', 'user.name', 'test']);
});

const EXPECTED = [
  'backslop.json', 'AGENTS.md',
  'docs/README.md', 'docs/GLOSSARY.md', 'docs/ROLES.md', 'docs/reference/README.md',
  'docs/adr/adr-001-process.md', 'docs/backlog/README.md', 'docs/archive/README.md',
  'docs/backlog/triage/.gitkeep', 'docs/backlog/queue/.gitkeep', 'docs/backlog/active/.gitkeep', 'docs/backlog/deferred/.gitkeep', 'docs/backlog/minor/.gitkeep',
];

const LANGUAGE_FILES = [
  'AGENTS.md', 'docs/README.md', 'docs/GLOSSARY.md', 'docs/ROLES.md',
  'docs/reference/README.md', 'docs/adr/adr-001-process.md',
  'docs/backlog/README.md', 'docs/archive/README.md', 'docs/archive/LOG.md',
];

for (const [label, args, lang] of [
  ['implicit English', [], 'en'], ['explicit Russian', ['--lang', 'ru'], 'ru'],
]) {
  test(`init: ${label} generates localized docs and CLI output`, async (t) => {
    const root = cloneProject(t, baseRepo);
    const r = await runCli(root, ['init', ...args]);
    assert.equal(r.code, 0, r.err);
    const output = lang === 'ru' ? ruRe('init: {docs}/ (prefix {prefix}), files created {created}, left unchanged {skipped}') : /init: docs\/ \(prefix BS\), files created/;
    for (const rel of LANGUAGE_FILES) {
      const text = read(root, rel);
      assert.ok(text.trim(), `${rel} is empty`);
      assert.equal(CYRILLIC.test(text), lang === 'ru', `${rel}: wrong language`);
      assert.doesNotMatch(text, /\{\{/u, `${rel}: unresolved placeholder`);
    }
    assert.equal(JSON.parse(read(root, 'backslop.json')).lang, lang);
    assert.match(r.out, output);
    if (lang === 'en') assert.doesNotMatch(r.out + r.err, CYRILLIC);
    const status = await runCli(root, ['status']);
    assert.equal(status.code, 0, status.err);
    assert.match(status.out, lang === 'ru' ? new RegExp(`${ru('Queue')} \\(0\\)`) : /Queue \(0\)/);
  });
}

for (const lang of ['ru', 'en']) {
  test(`init: repeated init without --lang preserves existing ${lang} config, docs and output`, async (t) => {
    const root = cloneProject(t, baseRepo);
    assert.equal((await runCli(root, ['init', '--lang', lang])).code, 0);
    const before = LANGUAGE_FILES.map((rel) => read(root, rel));
    put(root, 'docs/own.md', '# Own documentation\n');
    const r = await runCli(root, ['init']);
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(read(root, 'backslop.json')).lang, lang);
    LANGUAGE_FILES.forEach((rel, i) => assert.equal(read(root, rel), before[i], rel));
    assert.equal(read(root, 'docs/own.md'), '# Own documentation\n');
    assert.match(r.out, lang === 'ru' ? ruRe('init: {docs}/ (prefix {prefix}), files created {created}, left unchanged {skipped}') : /see INSTALL\.md to seed docs, or install backslop-writer at project scope/);
    if (lang === 'en') assert.doesNotMatch(r.out + r.err, CYRILLIC);
  });
}

test('init: a ROLES.md of the project\'s own is kept and named in a warning, backslop\'s own is not', async (t) => {
  const root = cloneProject(t, baseRepo);
  writeFileSync(path.join(root, 'package.json'), '{ "name": "demo" }\n');
  mkdirSync(path.join(root, 'docs'));
  writeFileSync(path.join(root, 'docs', 'ROLES.md'), '# Our roles\n\nWho signs off a release.\n');
  let r = await runCli(root, ['init', '--lang', 'en']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.err, /docs\/ROLES\.md: a file of your own sits where backslop lays its roles document, and the block and the backlog README point to it — rename it, fix the links to it and run .* init/);
  assert.equal(readFileSync(path.join(root, 'docs', 'ROLES.md'), 'utf8'), '# Our roles\n\nWho signs off a release.\n', 'the file is untouched');
  renameSync(path.join(root, 'docs', 'ROLES.md'), path.join(root, 'docs', 'OUR-ROLES.md'));
  r = await runCli(root, ['init']);
  assert.equal(r.code, 0, r.err);
  assert.doesNotMatch(r.err, /roles document/, 'a file laid by init is backslop\'s own');
  assert.match(readFileSync(path.join(root, 'docs', 'ROLES.md'), 'utf8'), /^# Roles\n/, 'the rename and init lay backslop\'s file');
  assert.match(readFileSync(path.join(root, 'docs', 'OUR-ROLES.md'), 'utf8'), /Who signs off a release/, 'the renamed file is kept');
});

test('init: layout, lint green, an end-to-end task cycle, a repeated init is idempotent', async (t) => {
  const root = cloneProject(t, baseRepo);
  writeFileSync(path.join(root, 'package.json'), '{ "name": "@me/demo-app" }\n');
  let r = await runCli(root, ['init', '--lang', 'ru']);
  assert.equal(r.code, 0, r.err);
  for (const rel of EXPECTED) assert.ok(existsSync(path.join(root, rel)), `no ${rel}`);
  assert.ok(!existsSync(path.join(root, 'docs/ROADMAP.md')), 'init laid down docs/ROADMAP.md');
  const cfg = JSON.parse(read(root, 'backslop.json'));
  assert.deepEqual(cfg, {
    prefix: 'BS', docs: 'docs', cli: `npx --yes github:Velklish/backslop#v${TOOL_VERSION}`,
    gates: [`npx --yes github:Velklish/backslop#v${TOOL_VERSION} lint`], version: TOOL_VERSION,
    lang: 'ru',
  });
  assert.match(read(root, 'docs/README.md'), new RegExp(`^${ruLineRe('docs/README.md', 'documentation', { project: 'demo-app' }).source}\\n`));
  assert.match(read(root, 'docs/adr/adr-001-process.md'), /^\*\*Status:\*\* Accepted/m);
  assert.doesNotMatch(read(root, 'docs/backlog/README.md'), /\{\{/);
  const agents = read(root, 'AGENTS.md');
  assert.equal((agents.match(/<!-- backslop:start -->/g) ?? []).length, 1);
  assert.match(agents, /npx --yes github:Velklish\/backslop#v\d+\.\d+\.\d+ status/);

  r = await runCli(root, ['lint']);
  assert.equal(r.code, 0, r.err + r.out);

  r = await runCli(root, ['status']);
  assert.match(r.out, new RegExp(`${ru('Queue')} \\(0\\)`));
  r = await runCli(root, ['new', 'first-task', '--queue', '--title', 'First task']);
  assert.equal(r.code, 0, r.err);
  r = await runCli(root, ['mv', '1', 'active']);
  assert.equal(r.code, 0, r.err);
  gitAll(root, 'seed');
  r = await runCli(root, ['archive', '1']);
  assert.equal(r.code, 0, r.err);
  r = await runCli(root, ['lint']);
  assert.equal(r.code, 1, 'a result.md with [TODO] keeps lint red');
  assert.match(r.err, ruRe('result is incomplete: [TODO] remains'));
  put(root, 'docs/archive/BS-1-first-task/result.md', ruResult('BS-1', '2026-09-03', `${ruOutcome('completed')}.`));
  r = await runCli(root, ['lint']);
  assert.equal(r.code, 0, r.err);

  // A repeat: docs untouched, the config the same, the block replaced with the same text.
  const agentsBefore = read(root, 'AGENTS.md');
  put(root, 'docs/GLOSSARY.md', '# My glossary\n');
  put(root, 'docs/backlog/README.md', '# My tracking rules\n');
  put(root, 'AGENTS.md', `# Project header\n\n${agentsBefore.replace('<!-- backslop:start -->', '<!-- backslop:start -->\nSPOILED')}`);
  r = await runCli(root, ['init']);
  assert.equal(r.code, 0, r.err);
  assert.equal(read(root, 'docs/GLOSSARY.md'), '# My glossary\n', 'docs are not overwritten');
  assert.equal(read(root, 'docs/backlog/README.md'), '# My tracking rules\n', 'project-owned tracking rules are preserved');
  const agentsAfter = read(root, 'AGENTS.md');
  assert.equal(agentsAfter, `# Project header\n\n${agentsBefore}`, 'the block is replaced between the markers, the header is kept');
  assert.equal((agentsAfter.match(/<!-- backslop:end -->/g) ?? []).length, 1);
  assert.match(r.out, ruRe('init: {docs}/ (prefix {prefix}), files created {created}, left unchanged {skipped}'));
});

test('init: a BOM-prefixed package.json gives its name to docs/README.md', async (t) => {
  const root = cloneProject(t, baseRepo);
  writeFileSync(path.join(root, 'package.json'), '\uFEFF{"name":"foo-pkg","scripts":{"test":"node t.js"}}\n');
  const r = await runCli(root, ['init', '--lang', 'en']);
  assert.equal(r.code, 0, r.err);
  assert.match(read(root, 'docs/README.md'), /^# foo-pkg documentation\n/);
});

// The first init does not call loadConfig, and a marker in `--cli` or `--dir` is caught by its
// own check — before the first write. The check is shared: a class of fields, not one.
test('init: --cli with a block marker — a refusal before the first write', async (t) => {
  for (const [flag, value, why] of [
    ['--cli', 'node bin/backslop.js <!-- backslop:end -->', MARKERS.replace('{label}', '--cli')],
    ['--dir', 'docs <!-- backslop:end -->', MARKERS.replace('{label}', '--dir')],
    ['--dir', 'docs`', BACKTICK.replace('{label}', '--dir')],
  ]) {
    const root = cloneProject(t, baseRepo);
    const r = await runCli(root, ['init', flag, value]);
    assert.equal(r.code, 1, `${flag} “${value}”: a refusal was expected`);
    assert.equal(r.err, `✖ ${why}\n`);
    assert.doesNotMatch(r.err, CYRILLIC);
    assert.equal(existsSync(path.join(root, 'backslop.json')), false, 'the config is not written');
    assert.equal(existsSync(path.join(root, 'AGENTS.md')), false, 'the block is not written');
  }
});

test('init refuses --cli and --dir values that later commands would refuse, before any write', async (t) => {
  for (const args of [['--cli', ''], ['--cli', '  '], ['--dir', '../x'], ['--dir', 'a\\..\\b'], ['--dir', 'docs/../x'], ['--dir', 'C:\\x'], ['--dir', 'C:/x'], ['--dir', '\\\\server\\x']]) {
    const root = cloneProject(t, baseRepo);
    const r = await runCli(root, ['init', '--lang', 'en', ...args]);
    assert.equal(r.code, 1, `${args.join(' ')}: ${r.out}`);
    assert.match(r.err, /^✖ (--cli must be a non-empty command string|--dir “.*”: expected a relative path inside the project)$/m, args.join(' '));
    assert.doesNotMatch(r.err, /\n\s+at /, `${args.join(' ')}: a stack`);
    assert.equal(existsSync(path.join(root, 'backslop.json')), false, `${args.join(' ')}: the config was written`);
    assert.equal(existsSync(path.join(root, 'AGENTS.md')), false, `${args.join(' ')}: the block was written`);
  }
});

test('init --dir with ".." inside a name passes init and every later command', async (t) => {
  for (const dir of ['my..docs', 'docs..v2']) {
    const root = cloneProject(t, baseRepo);
    let r = await runCli(root, ['init', '--dir', dir, '--lang', 'en']);
    assert.equal(r.code, 0, r.err);
    assert.equal(JSON.parse(read(root, 'backslop.json')).docs, dir);
    r = await runCli(root, ['lint']);
    assert.equal(r.code, 0, `${dir}: ${r.err}`);
    r = await runCli(root, ['init']);
    assert.equal(r.code, 0, `${dir}: ${r.err}`);
  }
});

test('init: agents.stepOverrides replaces a step in the RU and EN block and survives a repeat', async (t) => {
  for (const [lang, override, escaped, oldStep] of [
    ['ru', 'Run gates with `npm run probe` and keep the tree snapshot.', 'Run gates with \\`npm run probe\\` and keep the tree snapshot\\.', new RegExp(`^4\\. ${String.fromCodePoint(0x0421)}${String.fromCodePoint(0x043E)}${String.fromCodePoint(0x0445)}${String.fromCodePoint(0x0440)}${String.fromCodePoint(0x0430)}${String.fromCodePoint(0x043D)}${String.fromCodePoint(0x0438)} `)],
    ['en', 'Run gates with `npm run probe` and keep the tree snapshot.', 'Run gates with \\`npm run probe\\` and keep the tree snapshot\\.', /^4\. Preserve contracts,/m],
  ]) {
    const root = cloneProject(t, baseRepo);
    let r = await runCli(root, ['init', '--lang', lang]);
    assert.equal(r.code, 0, r.err);
    const cfg = JSON.parse(read(root, 'backslop.json'));
    put(root, 'backslop.json', `${JSON.stringify({ ...cfg, agents: { stepOverrides: { '4': override } } }, null, 2)}\n`);

    r = await runCli(root, ['init']);
    assert.equal(r.code, 0, r.err);
    const generated = read(root, 'AGENTS.md');
    assert.ok(generated.includes(`4. ${escaped}`), `${lang}: the value is substituted as escaped text`);
    assert.doesNotMatch(generated, oldStep);

    r = await runCli(root, ['init']);
    assert.equal(r.code, 0, r.err);
    assert.equal(read(root, 'AGENTS.md'), generated, `${lang}: a repeated init does not lose the override`);
  }
});

test('init: an override value stays text — no link definition opens, and brackets without one pass', async (t) => {
  const root = cloneProject(t, baseRepo);
  let r = await runCli(root, ['init']);
  assert.equal(r.code, 0, r.err);
  const cfg = JSON.parse(read(root, 'backslop.json'));
  // The link target outside the block: an override inside the block must not shift it.
  put(root, 'AGENTS.md', `# Project\n\nThe policy is described in [policy].\n\n[policy]: /original\n\n${read(root, 'AGENTS.md')}`);
  put(root, 'backslop.json', `${JSON.stringify({ ...cfg, agents: { stepOverrides: { '4': '[policy]: /changed', '5': '[policy]', '6': 'see the [gates] table and the gates field' } } }, null, 2)}\n`);

  r = await runCli(root, ['init']);
  assert.equal(r.code, 0, r.err);
  const agents = read(root, 'AGENTS.md');
  const block = agents.slice(agents.indexOf('<!-- backslop:start -->'), agents.indexOf('<!-- backslop:end -->'));
  assert.match(block, /^4\. \\\[policy\\\]\\: \\\/changed$/m, 'the step text stayed visible text');
  assert.match(block, /^5\. \\\[policy\\\]$/m, 'the neighbouring step did not become a link');
  assert.match(block, /^6\. see the \\\[gates\\\] table and the gates field$/m, 'brackets without a definition stay escaped text');
  // A list item marker is not part of the block, so it is stripped before the check: otherwise
  // the check would look at lines that never start with "[".
  const defs = agents.split('\n')
    .map((l) => l.replace(/^ {0,3}(?:[-*+]|\d{1,9}[.)]) +/, ''))
    .filter((l) => /^ {0,3}\[[^\]\\]*\]:/.test(l));
  assert.deepEqual(defs, ['[policy]: /original'], 'no link definition appeared in the block, the outer one did not change');
});

test('init refuses a stepOverrides value with a line break or a block marker and leaves AGENTS.md unchanged', async (t) => {
  const root = cloneProject(t, baseRepo);
  let r = await runCli(root, ['init', '--lang', 'ru']);
  assert.equal(r.code, 0, r.err);
  const cfg = JSON.parse(read(root, 'backslop.json'));
  const before = read(root, 'AGENTS.md');
  for (const [override, why] of [
    ['own text\n5. false step', ruRe('{label} must be a single-line value without line breaks: a second line becomes a separate paragraph inside the block')],
    ['own text <!-- backslop:end -->', ruRe('{config}: agents.stepOverrides[{step}] — inline text without markup: the “<” character is not allowed')],
  ]) {
    put(root, 'backslop.json', `${JSON.stringify({ ...cfg, agents: { stepOverrides: { '4': override } } }, null, 2)}\n`);
    r = await runCli(root, ['init']);
    assert.equal(r.code, 1, JSON.stringify(override));
    assert.match(r.err, why);
    assert.equal(read(root, 'AGENTS.md'), before, `${JSON.stringify(override)}: the refusal changed AGENTS.md`);
  }
});

test('init: a custom --prefix and --dir lay out the tree, and new and lint work under that prefix', async (t) => {
  const root = cloneProject(t, baseRepo);
  let r = await runCli(root, ['init', '--lang', 'ru', '--prefix', 'DFL', '--dir', 'doc']);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(path.join(root, 'doc/backlog/README.md')));
  assert.ok(read(root, 'doc/archive/README.md').trim(), 'archive README is rendered');

  r = await runCli(root, ['new', 'x', '--queue']);
  assert.ok(existsSync(path.join(root, 'doc/backlog/queue/DFL-1-x.md')));
  put(root, 'doc/backlog/queue/DFL-1-x.md', read(root, 'doc/backlog/queue/DFL-1-x.md').replace(new RegExp(`\\*\\*${FIELD.area}:\\*\\* .*`), `**${FIELD.area}:** [x](../../reference/README.md)`).replace(/\[TODO[^\]]*\]/g, 'done'));
  r = await runCli(root, ['lint']);
  assert.equal(r.code, 0, r.err);
});

test('init: the process ADR points to the tool-owned READMEs and lint is green under --dir', async (t) => {
  for (const args of [[], ['--dir', 'doc']]) {
    const root = cloneProject(t, baseRepo);
    const docs = args.length ? 'doc' : 'docs';
    const r = await runCli(root, ['init', '--lang', 'en', ...args]);
    assert.equal(r.code, 0, r.err);
    const adr = read(root, `${docs}/adr/adr-001-process.md`);
    assert.doesNotMatch(adr, /archive\/<id>/);
    assert.equal((await runCli(root, ['lint'])).code, 0, args.join(' '));
  }
});

test('init refuses a file where it needs a directory and a directory where it needs a file, before any write', async (t) => {
  for (const [shape, args, why] of [
    [(root) => put(root, 'docs', 'x\n'), [], /^✖ docs is a file, expected a directory/],
    [(root) => put(root, 'docs/backlog', 'x\n'), [], /^✖ docs\/backlog is a file, expected a directory/],
    [(root) => mkdirSync(path.join(root, 'AGENTS.md')), [], /^✖ AGENTS\.md is a directory, expected a file/],
    [(root) => mkdirSync(path.join(root, 'docs/README.md'), { recursive: true }), [], /^✖ docs\/README\.md is not a file/],
  ]) {
    const root = cloneProject(t, baseRepo);
    shape(root);
    const r = await runCli(root, ['init', '--lang', 'en', ...(args.length ? args : [])]);
    assert.equal(r.code, 1, `${why}: ${r.out}`);
    assert.match(r.err, why);
    assert.doesNotMatch(r.err, /EEXIST|EISDIR|ENOTDIR|node:fs|\n\s+at /, `${why}: a stack`);
    assert.equal(existsSync(path.join(root, 'backslop.json')), false, `${why}: the config was written`);
  }
});

test('init --lang refusal follows a known project language', async (t) => {
  const root = cloneProject(t, baseRepo);
  assert.equal((await runCli(root, ['init', '--lang', 'ru'])).code, 0);
  let r = await runCli(root, ['init', '--lang', 'other']);
  assert.equal(r.code, 1);
  assert.equal(r.err, `✖ --lang «other»: ${ru('must be ru or en')}\n`);
  put(root, 'backslop.json', `${JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), lang: 'en' })}\n`);
  r = await runCli(root, ['init', '--lang', 'other']);
  assert.equal(r.code, 1);
  assert.equal(r.err, '✖ --lang «other»: must be ru or en\n');
  assert.doesNotMatch(r.err, CYRILLIC);
});

test('init flag errors follow --lang and use English when the language is unknown', async (t) => {
  const cyrillic = CYRILLIC;
  for (const [args, line] of [
    [['--lang', 'en', '--prefix', 'x'], '✖ --prefix “x”: expected 2–6 uppercase Latin letters or digits, starting with a letter'],
    [['--lang', 'en', '--dir', '../x'], '✖ --dir “../x”: expected a relative path inside the project'],
  ]) {
    const root = cloneProject(t, baseRepo);
    const r = await runCli(root, ['init', ...args]);
    assert.equal(r.code, 1, args.join(' '));
    assert.ok(r.err.split('\n').includes(line), `${args.join(' ')}: ${r.err}`);
    assert.doesNotMatch(r.err, cyrillic, `${args.join(' ')}: English only`);
    assert.equal(existsSync(path.join(root, 'backslop.json')), false, `${args.join(' ')}: the config was written`);
  }
});

test('init --cli with a backtick names the flag, in English with --lang en, and writes nothing', async (t) => {
  const root = cloneProject(t, baseRepo);
  const r = await runCli(root, ['init', '--lang', 'en', '--cli', 'a`b']);
  assert.equal(r.code, 1);
  assert.match(r.err, /^✖ --cli must not contain a backtick/m);
  assert.equal(existsSync(path.join(root, 'backslop.json')), false);
});

test('init preserves an existing documentation index and reports the ADR link hint', async (t) => {
  const root = cloneProject(t, baseRepo);
  put(root, 'docs/README.md', '# My docs\n');
  const r = await runCli(root, ['init', '--lang', 'en']);
  assert.equal(r.code, 0, r.err);
  assert.equal(read(root, 'docs/README.md'), '# My docs\n');
  assert.match(r.out, /already existed: link adr\/adr-001-process\.md/);
});

test('init selects the next process ADR number and does not duplicate it', async (t) => {
  const root = cloneProject(t, baseRepo);
  put(root, 'docs/adr/adr-001-architecture.md', '# ADR-001: Architecture\n\n**Status:** Accepted\n');
  put(root, 'docs/adr/adr-002-storage.md', '# ADR-002: Storage\n\n**Status:** Accepted\n');
  put(root, 'docs/README.md', '# Documentation\n\n| Document | Topic | Status |\n|---|---|---|\n');
  assert.equal((await runCli(root, ['init', '--lang', 'en'])).code, 0);
  assert.ok(existsSync(path.join(root, 'docs/adr/adr-003-process.md')));
  assert.equal((await runCli(root, ['init'])).code, 0);
  assert.equal(existsSync(path.join(root, 'docs/adr/adr-004-process.md')), false);
});

test('init keeps an existing BOM-prefixed config valid and rewrites it without BOM', async (t) => {
  const root = cloneProject(t, baseRepo);
  assert.equal((await runCli(root, ['init', '--lang', 'en'])).code, 0);
  put(root, 'backslop.json', `\uFEFF${read(root, 'backslop.json')}`);
  assert.equal((await runCli(root, ['lint'])).code, 0);
  assert.equal((await runCli(root, ['init'])).code, 0);
  assert.equal(readFileSync(path.join(root, 'backslop.json'))[0], 0x7B);
});

test('init preserves CRLF in AGENTS.md and is byte-idempotent on rerun', async (t) => {
  const root = cloneProject(t, baseRepo);
  put(root, 'AGENTS.md', '# Project\r\n\r\nOwn rules\r\n');
  assert.equal((await runCli(root, ['init', '--lang', 'en'])).code, 0);
  const before = readFileSync(path.join(root, 'AGENTS.md'));
  assert.ok(read(root, 'AGENTS.md').includes('\r\n'));
  assert.equal((await runCli(root, ['init'])).code, 0);
  assert.ok(readFileSync(path.join(root, 'AGENTS.md')).equals(before));
});

test('init refuses duplicate managed markers before changing the project', async (t) => {
  const root = cloneProject(t, baseRepo);
  assert.equal((await runCli(root, ['init', '--lang', 'en'])).code, 0);
  const agents = read(root, 'AGENTS.md');
  put(root, 'AGENTS.md', `${agents}\n${agents}`);
  const before = read(root, 'backslop.json');
  const r = await runCli(root, ['init']);
  assert.equal(r.code, 1);
  assert.match(r.err, /marker stands on its own line more than once/);
  assert.equal(read(root, 'backslop.json'), before);
});

test('init refuses a backtick in the CLI value before writing config', async (t) => {
  const root = cloneProject(t, baseRepo);
  const r = await runCli(root, ['init', '--lang', 'en', '--cli', 'a`b']);
  assert.equal(r.code, 1);
  assert.match(r.err, /--cli must not contain a backtick/);
  assert.equal(existsSync(path.join(root, 'backslop.json')), false);
});

test('init rejects invalid prefixes and keeps the project untouched', async (t) => {
  const root = cloneProject(t, baseRepo);
  const r = await runCli(root, ['init', '--lang', 'en', '--prefix', 'x']);
  assert.equal(r.code, 1);
  assert.match(r.err, /--prefix/);
  assert.equal(existsSync(path.join(root, 'backslop.json')), false);
});

test('init normalizes a trailing slash in the docs directory', async (t) => {
  const root = cloneProject(t, baseRepo);
  assert.equal((await runCli(root, ['init', '--dir', 'docs/'])).code, 0);
  assert.equal(JSON.parse(read(root, 'backslop.json')).docs, 'docs');
});

test('init refuses a conflicting stored docs directory flag', async (t) => {
  const root = cloneProject(t, baseRepo);
  assert.equal((await runCli(root, ['init', '--dir', 'docs'])).code, 0);
  const r = await runCli(root, ['init', '--dir', 'other']);
  assert.equal(r.code, 1);
  assert.match(r.err, /docs =/);
});

test('init keeps project-owned docs and replaces only the managed AGENTS block', async (t) => {
  const root = cloneProject(t, baseRepo);
  assert.equal((await runCli(root, ['init'])).code, 0);
  put(root, 'docs/GLOSSARY.md', '# Project glossary\n');
  const agents = read(root, 'AGENTS.md');
  put(root, 'AGENTS.md', `# Header\n\n${agents.replace('<!-- backslop:start -->', '<!-- backslop:start -->\nSPOILED')}`);
  assert.equal((await runCli(root, ['init'])).code, 0);
  assert.equal(read(root, 'docs/GLOSSARY.md'), '# Project glossary\n');
  assert.doesNotMatch(read(root, 'AGENTS.md'), /SPOILED/);
  assert.match(read(root, 'AGENTS.md'), /^# Header\n/);
});

test('init words an unreadable docs/backlog and writes nothing', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const root = cloneProject(t, baseRepo);
  const backlog = path.join(root, 'docs/backlog');
  try {
    assert.equal((await runCli(root, ['init', '--lang', 'en'])).code, 0);
    const config = read(root, 'backslop.json');
    chmodSync(backlog, 0o000);
    const r = await runCli(root, ['init']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /EACCES|not readable/);
    assert.equal(read(root, 'backslop.json'), config, 'the refusal comes before the first write');
  } finally {
    chmodSync(backlog, 0o755);
  }
});

test('init words a status link into a locked directory and writes nothing', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async (t) => {
  const root = cloneProject(t, baseRepo);
  const locked = path.join(root, 'docs/locked');
  try {
    assert.equal((await runCli(root, ['init', '--lang', 'en'])).code, 0);
    mkdirSync(path.join(locked, 'tasks'), { recursive: true });
    rmSync(path.join(root, 'docs/backlog/queue'), { recursive: true });
    symlinkSync(path.join(locked, 'tasks'), path.join(root, 'docs/backlog/queue'));
    const config = read(root, 'backslop.json');
    chmodSync(locked, 0o000);
    const r = await runCli(root, ['init']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, /EACCES|expected a directory/);
    assert.equal(read(root, 'backslop.json'), config, 'the refusal comes before the first write');
  } finally {
    chmodSync(locked, 0o755);
  }
});

for (const lang of ['en', 'ru']) {
  test(`init: ${lang} renders the probe and keeps boundaries after all seven step overrides`, async (t) => {
    const root = cloneProject(t, baseRepo);
    assert.equal((await runCli(root, ['init', '--lang', lang])).code, 0);
    const cfg = { ...JSON.parse(read(root, 'backslop.json')), probe: 'npm run probe' };
    put(root, 'backslop.json', JSON.stringify(cfg));
    assert.equal((await runCli(root, ['init'])).code, 0);
    const block = read(root, 'AGENTS.md');
    assert.match(block, /^6\. .*`npm run probe`/m);
    assert.ok(Buffer.byteLength(block) < 4096);
    const boundary = block.slice(block.indexOf('\n\n', block.indexOf('\n7. ')));
    assert.ok(boundary.endsWith('<!-- backslop:end -->\n'));
    const stepOverrides = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i + 1, `Step ${i + 1}`]));
    put(root, 'backslop.json', JSON.stringify({ ...cfg, agents: { stepOverrides } }));
    const steps = Object.entries(stepOverrides).map(([n, text]) => `${n}. ${text}`).join('\n');
    for (let i = 0; i < 2; i++) {
      const result = await runCli(root, ['init']);
      assert.equal(result.code, 0, result.err);
      assert.equal(read(root, 'AGENTS.md'), block.slice(0, block.indexOf('\n1. ') + 1) + steps + boundary);
    }
  });
}

for (const rel of ['docs', 'AGENTS.md', 'docs/README.md', 'docs/archive/README.md',
  'docs/reference/README.md', 'docs/adr/adr-001-process.md', 'docs/backlog/queue/.gitkeep', 'backslop.json']) {
  test(`init: refuses external symlink at ${rel} before any write`, async (t) => {
    const parent = cloneProject(t, baseRepo);
    const root = path.join(parent, 'project');
    const peer = path.join(parent, 'peer');
    const file = path.join(root, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    mkdirSync(peer);
    const target = rel === 'docs' ? peer : path.join(peer, path.basename(rel));
    if (rel === 'AGENTS.md') writeFileSync(target, '# Local\n');
    symlinkSync(path.relative(path.dirname(file), target), file, rel === 'docs' ? 'dir' : 'file');
    const before = readdirSync(root, { recursive: true });
    const result = await runCli(root, ['init']);
    assert.equal(result.code, 1, result.out);
    assert.match(result.err, /symlink/);
    assert.deepEqual(readdirSync(root, { recursive: true }), before);
    assert.deepEqual(readdirSync(peer), rel === 'AGENTS.md' ? ['AGENTS.md'] : []);
    if (rel === 'AGENTS.md') assert.equal(read(peer, rel), '# Local\n');
  });
}

test('init: ordinary recommended setup accepts links inside the project', async (t) => {
  const root = cloneProject(t, baseRepo);
  mkdirSync(path.join(root, 'handbook'));
  symlinkSync('handbook', path.join(root, 'docs'), 'dir');
  put(root, 'local.md', '# Local\n');
  symlinkSync('local.md', path.join(root, 'AGENTS.md'));
  for (const args of [['init'], ['init', '--lang', 'ru']]) {
    const result = await runCli(root, args);
    assert.equal(result.code, 0, result.err);
    assert.match(read(root, 'local.md'), /<!-- backslop:end -->/);
  }
  assert.match(read(root, 'handbook/ROLES.md'), CYRILLIC);
});

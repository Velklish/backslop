import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { loadProject } from '../../../dist/lib/config.js';
import { lintProject } from '../../../dist/lib/lint.js';
import { cleanup, cloneProject, gitAll, makeProject, put, putLinked, read, runGit as run, toolCopy } from '../../support/project.mjs';
import { BIN, runCli, spawnToolCli } from '../../support/cli.mjs';
import { escapeRe, ru, ruRe, ruHeadRe } from '../../support/i18n.mjs';
import { msg } from '../../../dist/lib/i18n.js';

const errLine = (file, en, params) => `${file}: ${ru(en, params)}`;
const errSrc = (file, en, params) => `${escapeRe(`${file}: `)}${ruRe(en, params).source}`;
const errRe = (file, en, params) => new RegExp(errSrc(file, en, params));

const TODO_LINE = 'line {line}: the [TODO] placeholder remains';
const ADR_NAME = 'name does not match adr-NNN-<slug>.md';
const BYTE = 'byte {code} at offset {at} (line {line}): {why} — write it as an escape sequence (\\u00{hex})';
const NUL_WHY = ru('NUL makes the file binary to git and grep, and searching it finds nothing');
const CONTROL_WHY = ru('an invisible control byte: neither an editor nor the output shows it');

function seedGreen(root) {
  put(root, 'docs/README.md', [
    read(root, 'docs/README.md').trimEnd(),
    '| [adr/adr-001-process.md](adr/adr-001-process.md) | process | Accepted |',
    '| [quoting.md](quoting.md) | quotes | Live |',
    '',
  ].join('\n'));
  put(root, 'docs/adr/adr-001-process.md', '# ADR-001: Process\n\n**Status:** Accepted\n');
  put(root, 'docs/quoting.md', '# Quotes\n');
}

const problems = (root) => lintProject(loadProject(root)).errors.map((p) => `${p.file}: ${p.msg}`);

async function toolProject(t, mutate) {
  const dir = toolCopy(t);
  assert.equal((await spawnToolCli(dir, ['init', '--lang', 'ru'])).code, 0, 'the tool copy lays itself out');
  mutate(dir);
  return spawnToolCli(dir, ['lint']);
}

describe('Lint docs and glossary', { concurrency: 3 }, () => {
  let baseDir;
  before((t) => {
    baseDir = makeProject(t, { lang: 'ru' });
    seedGreen(baseDir);
  });
  after(() => cleanup(baseDir));

  function probe(name, mutate, expect) {
    test(`lint: ${name}`, (t) => {
      const root = cloneProject(t, baseDir);
      mutate(root);
      const found = problems(root);
      if (!expect) assert.deepEqual(found, []);
      else assert.ok(found.some((p) => expect.test(p)), `expected /${expect.source}/, found: ${found.join(' | ') || 'nothing'}`);
    });
  }

  test('lint: living documentation hard gates reject size, assets, orphan pages and inline markers', (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'docs/large.md', 'x'.repeat(65537));
    put(root, 'docs/asset.txt', 'asset');
    put(root, 'docs/orphan.md', '# Orphan');
    const index = `${read(root, 'docs/README.md')}\n[large.md](large.md)\n\n[asset.txt](asset.txt)\n`;
    put(root, 'docs/README.md', `${index}\nInline [TODO]`);
    put(root, 'docs/quoting.md', 'Inline [ASK]');
    const errors = problems(root).join('\n');
    assert.match(errors, new RegExp(escapeRe(ru('living documentation file is {bytes} bytes, above the {limit}-byte limit', { bytes: 65537, limit: 65536 }))));
    assert.match(errors, new RegExp(escapeRe(ru('non-Markdown file in living documentation is not allowed: {file}', { file: 'docs/asset.txt' }))));
    const marker = 'living documentation contains an inline [TODO] or [ASK] marker';
    assert.match(errors, errRe('docs/README.md', marker));
    assert.match(errors, errRe('docs/quoting.md', marker));
    assert.match(errors, new RegExp(escapeRe(ru('living documentation file is orphaned: link it from {readme}', { readme: 'docs/README.md' }))));

    const config = JSON.parse(read(root, 'backslop.json'));
    config.lint = { maxDocBytes: 65537, allowAssets: ['*.txt'] };
    put(root, 'backslop.json', JSON.stringify(config));
    put(root, 'docs/README.md', `${index}\n[orphan.md](orphan.md)\n`);
    put(root, 'docs/quoting.md', '`[ASK]`');
    assert.deepEqual(problems(root), []);
  });

  for (const column of ['Definition', 'Evidence']) {
    test(`lint: glossary requires ${column}`, (t) => {
      const root = cloneProject(t, baseDir);
      const file = 'docs/GLOSSARY.md';
      put(root, file, read(root, file).replace(column, 'Other'));
      assert.deepEqual(problems(root), [errLine(file, 'glossary ## Terms table requires Definition and Evidence columns')]);
    });
  }

  test('lint: backticked evidence paths are files, paired symbols must be present', (t) => {
    const root = cloneProject(t, baseDir);
    const file = 'docs/GLOSSARY.md';
    const row = (evidence) => put(root, file, [
      '## Terms', '', '| Term | Code | Definition | Evidence |', '|---|---|---|---|',
      `| Foo | Foo | Example | ${evidence} |`, '',
    ].join('\n'));
    put(root, 'foo.ts', 'export class Foo {}\n');
    for (const evidence of ['`foo.ts`, `Foo`', '`./foo.ts:1-1`, `Foo`']) {
      row(evidence);
      assert.deepEqual(problems(root), []);
    }
    row('`foo.ts`, `MissingSym`');
    assert.deepEqual(problems(root), [errLine(file, 'glossary evidence identifier {identifier} is not present in {path}',
      { identifier: 'MissingSym', path: 'foo.ts' })]);
  });

  test('lint: glossary evidence ignores filenames inside markdown link labels and preserves pairing', (t) => {
    const root = cloneProject(t, baseDir);
    const file = 'docs/GLOSSARY.md';
    const row = (evidence) => put(root, file, [
      '## Terms', '', '| Term | Code | Definition | Evidence |', '|---|---|---|---|',
      `| Driver | Driver | Example | ${evidence} |`, '',
    ].join('\n'));
    put(root, 'docs/reference/05-drivers.md', '# Drivers\n\n## Cursor\n');
    put(root, 'docs/README.md', `${read(root, 'docs/README.md')}\n[05-drivers.md](reference/05-drivers.md)\n`);
    put(root, 'src/driver.ts', 'export class Driver {}\n');
    put(root, 'src/extra.ts', 'export const EXTRA = 1;\n');
    for (const evidence of [
      '[05-drivers.md](reference/05-drivers.md)',
      '[05-drivers.md § Cursor](reference/05-drivers.md#cursor)',
      '[`driver.ts`](../src/driver.ts), `Driver`',
      '[driver.ts § Driver](../src/driver.ts), `Driver`, `src/extra.ts` `EXTRA`',
      '`src/extra.ts` `EXTRA`, [05-drivers.md](reference/05-drivers.md)',
    ]) {
      row(evidence);
      assert.deepEqual(problems(root), [], evidence);
    }
    row('[05-drivers.md](reference/05-drivers.md), missing.ts');
    assert.deepEqual(problems(root), [errLine(file, 'glossary evidence file does not exist inside the project: {path}',
      { path: 'missing.ts' })]);
    row('[driver.ts](../src/driver.ts), `MissingDriver`');
    assert.deepEqual(problems(root), [errLine(file, 'glossary evidence identifier {identifier} is not present in {path}',
      { identifier: 'MissingDriver', path: '../src/driver.ts' })]);
    row('[05-drivers.md](reference/05-drivers.md), `src/driver.ts`, `MissingDriver`');
    assert.deepEqual(problems(root), [errLine(file, 'glossary evidence identifier {identifier} is not present in {path}',
      { identifier: 'MissingDriver', path: 'src/driver.ts' })]);
  });

  test('lint: glossary accepts empty tables and rejects TODO, long definitions, dead evidence and retired terms', (t) => {
    const root = cloneProject(t, baseDir);
    assert.deepEqual(problems(root), []);
    put(root, 'docs/GLOSSARY.md', [
      '# Glossary', '', '## Terms', '',
      '| Term | Code | Definition | Evidence |', '|---|---|---|---|',
      `| Foo | foo | ${'x'.repeat(281)} | missing.js |`,
      '', '## Retired terms', '',
      '| Do not use | Use | Why |', '|---|---|---|', '| Foo | Bar | [TODO] |', '',
    ].join('\n'));
    put(root, 'docs/README.md', `${read(root, 'docs/README.md')}\nFoo`);
    const errors = problems(root).join('\n');
    assert.match(errors, ruRe('glossary contains a [TODO] placeholder'));
    assert.match(errors, ruRe('glossary definition must be non-empty and at most 280 Unicode code points'));
    assert.match(errors, ruRe('glossary evidence file does not exist inside the project: {path}', { path: 'missing.js' }));
    assert.match(errors, ruRe('retired glossary term appears in living documentation: {term}', { term: 'Foo' }));
  });

  test('docs-only lint checks actual links, ADR data, the glossary and live quotes', async (t) => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'backslop-docs-lint-'));
    t.after(() => cleanup(root));
    const setup = await runCli(root, ['init', '--workflow', 'docs-only', '--cli', `node "${BIN.replaceAll('\\', '/')}"`]);
    assert.equal(setup.code, 0, setup.err);
    const glossary = 'docs/GLOSSARY.md';
    const adr = 'docs/adr/adr-001-process.md';
    const reference = 'docs/reference/README.md';
    put(root, 'lib/example.js', 'const one = 1;\n');
    put(root, 'docs/quoted.md', '<!-- quote:../lib/example.js -->\n\nconst one = 1;\n\n<!-- /quote -->\n');
    put(root, 'docs/README.md', `${read(root, 'docs/README.md')}\n[quoted.md](quoted.md)\n`);
    assert.equal((await runCli(root, ['lint'])).code, 0);
    const checkRed = async (re) => {
      const r = await runCli(root, ['lint']);
      assert.equal(r.code, 1, r.out);
      assert.match(r.err, re);
      assert.doesNotMatch(r.err, /backlog directory is missing|status directory is missing/);
    };
    const originalRef = read(root, reference);
    put(root, reference, `${originalRef}\n[Missing](missing.md)\n`);
    await checkRed(/broken link missing\.md/);
    put(root, 'lib/example.js', 'const two = 2;\n');
    await checkRed(/quote no longer matches \.\.\/lib\/example\.js/);
    put(root, 'lib/example.js', 'const one = 1;\n');
    put(root, reference, originalRef);
    const originalAdr = read(root, adr);
    put(root, adr, originalAdr.replace('**Status:** Accepted', '**Status:** Retired'));
    await checkRed(/holds a current decision, Proposed or Accepted/);
    put(root, adr, originalAdr);
    const originalGlossary = read(root, glossary);
    unlinkSync(path.join(root, glossary));
    await checkRed(/GLOSSARY\.md: documentation file missing/);
    put(root, glossary, originalGlossary);
    const final = await runCli(root, ['lint']);
    assert.equal(final.code, 0, final.out + final.err);
  });

  probe('8. an ADR without a row in the table', (root) => put(root, 'docs/adr/adr-002-orphan.md', '# ADR-002: Orphan\n'), errRe('adr-002-orphan.md', 'not linked from {readme} — the ADR index is maintained manually'));
  probe('8. an ADR row inside an HTML comment is not a row', (root) => put(root, 'docs/README.md', read(root, 'docs/README.md').replace(
    '| [adr/adr-001-process.md](adr/adr-001-process.md) | process | Accepted |', '<!-- | [adr/adr-001-process.md](adr/adr-001-process.md) | process | Accepted | -->')),
  errRe('adr-001-process.md', 'not linked from {readme} — the ADR index is maintained manually', { readme: 'README.md' }));
  probe('8. an ADR number is taken twice', (root) => put(root, 'docs/adr/adr-001-again.md', '# ADR-001: Again\n'), ruRe('ADR number {number} is already used by {name}', { number: 1 }));
  probe('8. an ADR file with an upper-case .MD extension is name-checked', (root) => put(root, 'docs/adr/adr-002-x.MD', '# ADR-002: X\n'), errRe('docs/adr/adr-002-x.MD', ADR_NAME));
  test('lint: 8. an ADR file name is checked even when no ADR is named correctly', async (t) => {
    const root = cloneProject(t, baseDir);
    rmSync(path.join(root, 'docs/adr/adr-001-process.md'));
    put(root, 'docs/adr/ADR-001-process.md', '# ADR-001: Process\n\n**Status:** Accepted\n');
    put(root, 'docs/README.md', read(root, 'docs/README.md').replaceAll('adr/adr-001-process.md', 'adr/ADR-001-process.md'));
    assert.deepEqual(problems(root), [errLine('docs/adr/ADR-001-process.md', ADR_NAME)]);
    assert.equal((await runCli(root, ['lint'])).code, 1);
  });
  probe('8. an ADR file name not matching the pattern', (root) => put(root, 'docs/adr/decision.md', '# x\n'), errRe('decision.md', ADR_NAME));
  test('lint: 8. an ADR row linked from the root, with ?query or with a %-escape counts as its row', (t) => {
    const root = cloneProject(t, baseDir);
    for (const href of ['/docs/adr/adr-001-process.md', 'adr/adr-001-process.md?plain=1', 'adr/adr-001-process%2Emd']) {
      put(root, 'docs/README.md', read(root, 'docs/README.md').replace(/\(\/?[^)]*adr-001-process[^)]*\)/, `(${href})`));
      assert.ok(read(root, 'docs/README.md').includes(`(${href})`), 'the ADR row carries the href form');
      assert.deepEqual(problems(root), [], href);
    }
  });
  test('lint: 8. a [TODO] line left in an ADR is an error; a fence, a sentence and a code span are not', async (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'docs/adr/adr-001-process.md', [
      '# ADR-001: Process', '', '**Status:** Accepted', '**Deciders:** [TODO]', '',
      '## Context', '', '[TODO: what required a decision.]', '', '- [TODO]', '',
      '```', '[TODO]', '```', '', 'A [TODO] inside a sentence and `[TODO]` in a code span are text.', '',
    ].join('\n'));
    assert.deepEqual(problems(root), [
      errLine('docs/adr/adr-001-process.md', TODO_LINE, { line: 4 }),
      errLine('docs/adr/adr-001-process.md', TODO_LINE, { line: 8 }),
      errLine('docs/adr/adr-001-process.md', TODO_LINE, { line: 10 }),
      errLine('docs/adr/adr-001-process.md', 'living documentation contains an inline [TODO] or [ASK] marker'),
    ]);
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 1);
  });

  test('lint: 8. an ADR made by adr fails until every placeholder line of the template is written', async (t) => {
    const root = cloneProject(t, baseDir);
    assert.equal((await runCli(root, ['adr', 'fresh', '--title', 'Fresh'])).code, 0);
    put(root, 'docs/README.md', read(root, 'docs/README.md').replace('| process | Accepted |\n', '| process | Accepted |\n| [adr/adr-002-fresh.md](adr/adr-002-fresh.md) | fresh | Proposed |\n'));
    const text = read(root, 'docs/adr/adr-002-fresh.md');
    const todoLines = text.split('\n').map((line, i) => (line.includes('[TODO') ? i + 1 : 0)).filter(Boolean);
    assert.equal(todoLines.length, 5);
    assert.deepEqual(problems(root), [
      ...todoLines.map((line) => errLine('docs/adr/adr-002-fresh.md', TODO_LINE, { line })),
      errLine('docs/adr/adr-002-fresh.md', 'living documentation contains an inline [TODO] or [ASK] marker'),
    ]);
    put(root, 'docs/adr/adr-002-fresh.md', text.split('\n').map((line) => (line.includes('[TODO') ? 'Written.' : line)).join('\n'));
    assert.deepEqual(problems(root), []);
  });

  probe('8. an ADR exists but the documentation index does not', (root) => rmSync(path.join(root, 'docs/README.md')), ruRe('documentation index is missing while ADRs exist'));

  const ADR = 'docs/adr/adr-001-process.md';
  const adrWith = (root, status) => put(root, ADR, `# ADR-001: Process\n\n${status}\n**Date:** 2026-09-01\n`);
  const fold = msg('ru', 'fold the decision into the ADR that governs the question now, then delete the replaced file');
  const replacedStatus = (text) => `${ADR}: ${msg('ru', 'line {line}: “{text}” — an ADR holds a current decision, Proposed or Accepted; {fold}', { line: 3, text, fold })}`;

  function adrProbe(name, mutate, expected) {
    probe(`8. ${name}`, mutate, new RegExp(`^${escapeRe(expected)}$`));
  }

  for (const status of ['Superseded', 'Superseded in part', 'Deprecated', 'Rejected']) {
    adrProbe(`a status of ${status} is refused`, (root) => adrWith(root, `**Status:** ${status}`), replacedStatus(`**Status:** ${status}`));
  }
  adrProbe('an ADR without a status line is refused', (root) => put(root, ADR, '# ADR-001: Process\n\n**Date:** 2026-09-01\n'),
    `${ADR}: ${msg('ru', 'no status line — an ADR states “**Status:** Proposed” or “**Status:** Accepted”')}`);
  adrProbe('a status line naming another ADR by its number is a chain', (root) => adrWith(root, '**Status:** Accepted, refines ADR-007'),
    `${ADR}: ${msg('ru', 'line {line}: “{text}” names another ADR, which marks a chain; {fold}', { line: 3, text: '**Status:** Accepted, refines ADR-007', fold })}`);
  adrProbe('a status line linking another ADR file is a chain', (root) => {
    put(root, 'docs/adr/adr-002-next.md', '# ADR-002: Next\n\n**Status:** Accepted\n');
    put(root, 'docs/README.md', `${read(root, 'docs/README.md')}| [adr/adr-002-next.md](adr/adr-002-next.md) | next | Accepted |\n`);
    adrWith(root, '- **Status:** Accepted, partly replaced by [the next one](adr-002-next.md)');
  }, `${ADR}: ${msg('ru', 'line {line}: “{text}” names another ADR, which marks a chain; {fold}', {
    line: 3, text: '- **Status:** Accepted, partly replaced by [the next one](adr-002-next.md)', fold,
  })}`);
  adrProbe('a Status cell that differs from the file is refused', (root) => put(root, 'docs/README.md', read(root, 'docs/README.md').replace('| Accepted |', '| Proposed |')),
    `docs/README.md: ${msg('ru', 'line {line}: the Status cell “{cell}” of {adr} differs from its status line “{status}” — write the word of the file', {
      line: 8, cell: 'Proposed', adr: ADR, status: 'Accepted',
    })}`);
  adrProbe('an ADR listed in two rows is refused', (root) => put(root, 'docs/README.md', read(root, 'docs/README.md').replace(/^(\| \[adr\/.*)$/m, '$1\n$1')),
    `docs/README.md: ${msg('ru', 'line {line}: {adr} is listed again (first at line {prev}) — keep one row per ADR', { line: 9, adr: ADR, prev: 8 })}`);

  probe('8. a Proposed ADR with a Proposed row is green', (root) => {
    adrWith(root, '**Status:** Proposed');
    put(root, 'docs/README.md', read(root, 'docs/README.md').replace('| Accepted |', '| Proposed |'));
  });
  probe('8. the list-item form of the status line is green', (root) => adrWith(root, '- **Status:** Accepted'));
  probe('8. the Russian label of the status line is green', (root) => adrWith(root, `- **${msg('ru', 'Status')}:** Accepted (2026-09-01)`));
  probe('8. a status line inside a code block does not count, the one after it does', (root) => put(root, ADR,
    '# ADR-001: Process\n\n```\n**Status:** Superseded\n```\n\n**Status:** Accepted\n'));
  probe('8. a prose link to an ADR is not a second row', (root) => put(root, 'docs/README.md', `${read(root, 'docs/README.md')}\nSee [the process ADR](adr/adr-001-process.md).\n`));

  const adrTable = (header, cell) => (root) => put(root, 'docs/README.md', [
    read(root, 'docs/README.md').replace(/^(\| \[adr\/.*\n)/m, ''),
    `| ADR | ${header} |`, '|---|---|',
    `| [adr/adr-001-process.md](adr/adr-001-process.md) | ${cell} |`, '',
  ].join('\n'));
  probe('8. an index table without a Status column is not compared', adrTable('Topic', 'Whatever'));
  probe('8. a bold Russian Status header is read, and a matching cell is green', adrTable(`**${msg('ru', 'Status')}**`, 'Accepted'));
  adrProbe('a bold Russian Status header with a differing cell is refused', adrTable(`**${msg('ru', 'Status')}**`, 'Proposed'),
    `docs/README.md: ${msg('ru', 'line {line}: the Status cell “{cell}” of {adr} differs from its status line “{status}” — write the word of the file', {
      line: 12, cell: 'Proposed', adr: ADR, status: 'Accepted',
    })}`);
  probe('8. a status line naming the ADR itself is not a chain', (root) => adrWith(root, '**Status:** Accepted (ADR-001, revised 2026-09-01)'));

  test('lint: 8. an English project names the status errors in English', (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'backslop.json', `${JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), lang: 'en' }, null, 2)}\n`);
    adrWith(root, '**Status:** Superseded by ADR-002');
    const found = problems(root);
    const expected = `${ADR}: line 3: “**Status:** Superseded by ADR-002” — an ADR holds a current decision, Proposed or Accepted; `
      + 'fold the decision into the ADR that governs the question now, then delete the replaced file';
    assert.ok(found.includes(expected), found.join(' | '));
  });

  test('lint: 11. a fresh tool copy — the release gate is silent', async (t) => {
    const dir = toolCopy(t);
    const init = await spawnToolCli(dir, ['init', '--lang', 'en']);
    assert.equal(init.code, 0, init.err);
    const green = await spawnToolCli(dir, ['lint']);
    assert.equal(green.code, 0, green.err);

    const skill = 'skills/backslop-writer/SKILL.md';
    put(dir, skill, `${read(dir, skill)}\n[Missing](missing.md)\n`);
    put(dir, 'templates/en/agents-section.md', 'x'.repeat(4097));
    const red = await spawnToolCli(dir, ['lint']);
    assert.equal(red.code, 1, red.out);
    assert.match(red.err, /skill link missing\.md points outside the project or at a missing target/);
    assert.match(red.err, /en\/agents-section\.md: raw template is 4097 bytes, limit 4096/);
  });

  // 14. A non-printable byte: the gate judges tracked files,
  // so the tool copy gets a git index.
  test('lint: 14. a byte below 0x09 in a tracked tool source is an error with the file, offset and line', async (t) => {
    const red = await toolProject(t, (dir) => {
      put(dir, 'src/lib/probe.ts', 'const a = 1;\nconst key = `a\u0000b`;\n');
      put(dir, 'src/bin/probe.txt', 'ab\u0001c\n');
      run(dir, ['init', '-q']);
      run(dir, ['add', '-A']);
    });
    assert.equal(red.code, 1, red.out);
    assert.match(red.err, errRe('src/lib/probe.ts', BYTE, { code: '0x00', at: 27, line: 2, why: NUL_WHY, hex: '00' }));
    assert.match(red.err, errRe('src/bin/probe.txt', BYTE, { code: '0x01', at: 2, line: 1, why: CONTROL_WHY, hex: '01' }));
    assert.doesNotMatch(red.err, /0x01[^\n]*git/, 'only NUL mentions git: git does not count the other bytes as binary');
    assert.equal(red.err.match(new RegExp(`: ${ruHeadRe(BYTE).source}0x`, 'g')).length, 2, 'the tool copy carries no other such bytes');

    const green = await toolProject(t, (dir) => {
      put(dir, 'src/lib/probe.ts', 'const a = 1;\n\tconst key = `a\\u0000b`;\n');
      putLinked(dir, 'docs/untracked.md', 'not in the index \u0001\n');
      run(dir, ['init', '-q']);
      run(dir, ['add', '-A', '--', 'src', 'templates', 'package.json']);
    });
    assert.equal(green.code, 0, green.err);
    assert.doesNotMatch(green.err, new RegExp(`${ruHeadRe(BYTE).source}0x|${ruRe('non-printable bytes were not checked: {message}').source}`));
  });

  test('lint: 14. compressed JSON fixtures are binary but adjacent test sources are checked', async (t) => {
    const red = await toolProject(t, (dir) => {
      put(dir, 'test/data/sample.json.gz', gzipSync('{}'));
      put(dir, 'test/data/sample.json', '{\u0001}');
      run(dir, ['init', '-q']);
      run(dir, ['add', 'test']);
    });
    assert.equal(red.code, 1, red.out);
    assert.match(red.err, errRe('test/data/sample.json', BYTE, { code: '0x01', at: 1, line: 1, why: CONTROL_WHY, hex: '01' }));
    assert.doesNotMatch(red.err, /sample\.json\.gz/);
  });

  test('lint: 14. a foreign project is not judged by the byte gate — its docs/** and test/** may be binary', (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'lib/probe.js', 'const key = `a\u0000b`;\n');
    put(root, 'test/logo.png', '\u0089PNG\r\n\u001a\n\u0000\u0000');
    gitAll(root);
    assert.deepEqual(problems(root), []);
  });
});

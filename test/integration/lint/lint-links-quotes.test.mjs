import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadProject } from '../../../dist/lib/config.js';
import { lintProject } from '../../../dist/lib/lint.js';
import { cleanup, cloneProject, makeProject, put as write, read } from '../../support/project.mjs';
import { runCli } from '../../support/cli.mjs';
import { SECTION, escapeRe, killedRe, ru, ruCard, ruOutcome, ruRe, ruResult } from '../../support/i18n.mjs';

const AREA = '[x](../../reference/README.md)';
const ANCHOR = SECTION.context.toLowerCase();
const DEFERRED_BODY = '- **Reason:** no runner\n- **Return condition:** a runner appears';
const ONE = 'One concept, one name.';
const closed = (id, date = '2026-08-01') => ruResult(id, date, `${ruOutcome('completed')}.`);
const findingLine = (id) => ru('Finding discovered while working on {id}.', { id });
const errLine = (file, en, params) => `${file}: ${ru(en, params)}`;
const errSrc = (file, en, params) => `${escapeRe(`${file}: `)}${ruRe(en, params).source}`;
const errRe = (file, en, params) => new RegExp(errSrc(file, en, params));
const exactRe = (file, en, params) => new RegExp(`^${errSrc(file, en, params)}$`);

const BROKEN = 'broken link {href} (line {line})';
const NO_ANCHOR = 'link {href}: {where} has no anchor “{fragment}” — no heading or id by that name (line {line})';
const NO_LABEL = 'link [{text}] uses the label “{label}”, and there is no declaration “[{label}]: …” (line {line})';
const DIR_LINK = 'link [{text}]({href}) points to a directory while its text names a task — point it at the task file or its journal line (line {line})';
const JOURNAL_MISS = 'link {href} points at a journal line that does not exist — anchor “{anchor}” belongs to no entry (line {line})';
const QUOTE_MISSING = 'quote points at a missing file {href}';
const LINK_OUT = 'a symlink leading out of the project — the tasks in it are not read; point the link inside the project or replace it with a directory';
const QUOTE_DIFF = 'quote no longer matches {href}: “{first}”';
const QUOTE_OPEN = 'quote block “quote:{href}” is not closed by “/quote”';
const QUOTE_CLOSER = 'line {line}: “/quote” closes no quote block';
const QUOTE_MARKER = 'line {line}: the quote marker does not parse';
const OUTLIVES = 'documentation outlives the task record; write the contract, the rationale, or the measurement itself with its version and date';
const TRACKER_LINK = `line {line}: tracker link {token} — ${OUTLIVES}`;

function put(root, rel, text) {
  if (rel.startsWith('docs/') && !/^(docs\/(?:README|GLOSSARY)\.md|docs\/(?:backlog|archive|adr)\/)/.test(rel)) {
    const href = rel.slice('docs/'.length);
    const readme = read(root, 'docs/README.md');
    if (!readme.includes(`](${href})`)) write(root, 'docs/README.md', `${readme}\n[${href}](${href})\n`);
  }
  write(root, rel, text);
}

function seedGreen(root) {
  put(root, 'docs/README.md', [
    '# Documentation', '',
    '| Document | Topic | Status |', '|---|---|---|',
    '| [backlog/](backlog/README.md) | tracker | Live |',
    '| [GLOSSARY.md](GLOSSARY.md) | glossary | Live |',
    '| [reference/](reference/README.md) | reference | Live |',
    '| [adr/adr-001-process.md](adr/adr-001-process.md) | process | Accepted |',
    '| [quoting.md](quoting.md) | quotes | Live |',
    '',
  ].join('\n'));
  put(root, 'docs/adr/adr-001-process.md', '# ADR-001: Process\n\n**Status:** Accepted\n');
  put(root, 'docs/backlog/queue/BS-1-a.md', ruCard('BS-1', 'A', { order: 10, area: AREA }));
  put(root, 'docs/backlog/active/BS-2-b.md', ruCard('BS-2', 'B', { area: AREA, taken: '2026-09-01' }));
  put(root, 'docs/backlog/deferred/BS-3-c.md', ruCard('BS-3', 'C', { area: AREA }, [['deferred', DEFERRED_BODY]]));
  put(root, 'docs/backlog/triage/BS-2.1-d.md', `${ruCard('BS-2.1', 'D')}\n${findingLine('BS-2')}\n`);
  // The finding BS-4.1 is triaged into deferred/; the closed parent BS-4 does not redden it.
  put(root, 'docs/backlog/deferred/BS-4.1-f.md', ruCard('BS-4.1', 'E', { area: AREA }, [['deferred', DEFERRED_BODY]]));
  put(root, 'docs/archive/BS-4-e/task.md', ruCard('BS-4', 'D'));
  put(root, 'docs/archive/BS-4-e/result.md', closed('BS-4'));
  put(root, 'docs/reference/README.md', `# ${SECTION.context}\n\n${ONE}\n\nExample:\n\n\`\`\`\nno fence\n\`\`\`\n`);
  put(root, 'lib/example.js', 'const one = 1;\n');
  put(root, 'docs/quoting.md', ['# Quotes', '',
    '<!-- quote:../lib/example.js -->', '', 'const one = 1;', '', '<!-- /quote -->', ''].join('\n'));
  put(root, 'README.md', 'See [docs](docs/README.md)\n');
}

const problems = (root) => lintProject(loadProject(root)).errors.map((p) => `${p.file}: ${p.msg}`);

describe('Lint links and quotes', { concurrency: 3 }, () => {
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

  test('lint: code links validate line ranges and quote targets stay inside the project', (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'lib/example.js', 'const one = 1;\n');
    put(root, 'docs/README.md', '# Documentation\n\n[GLOSSARY.md](GLOSSARY.md)\n\n[reference/](reference/README.md)\n\n[code](../lib/example.js#L2)\n\n[quote](quoting.md)');
    put(root, 'docs/quoting.md', '<!-- quote:../lib/example.js -->\n\nconst one = 1;\n\n<!-- /quote -->');
    const errors = problems(root).join('\n');
    assert.match(errors, ruRe('link {href} has an invalid code line range ({reason}; {lines} lines) at line {line}'));
    assert.doesNotMatch(errors, /invalid code line range/);
    assert.doesNotMatch(errors, ruRe('quote target escapes the project root: {href}', { href: '../lib/example.js' }));
    put(root, 'docs/quoting.md', '<!-- quote:../lib/missing.js -->\n\ntext\n\n<!-- /quote -->');
    assert.match(problems(root).join('\n'), ruRe('quote points at a missing file {href}', { href: '../lib/missing.js' }));
    put(root, 'README.md', '<!-- quote:../outside.js -->\n\ntext\n\n<!-- /quote -->');
    assert.match(problems(root).join('\n'), ruRe('quote target escapes the project root: {href}', { href: '../outside.js' }));
    put(root, 'docs/quoting.md', '<!-- quote:../docs/GLOSSARY.md -->\n\ntext\n\n<!-- /quote -->');
    assert.match(problems(root).join('\n'), ruRe('quote target must be a code or data file, not Markdown: {href}', { href: '../docs/GLOSSARY.md' }));
  });

  probe('1. a broken link in docs', (root) => put(root, 'docs/note.md', '[missing](reference/none.md)\n'), errRe('docs/note.md', BROKEN, { href: 'reference/none.md' }));
  probe('1. a broken link in the root README', (root) => put(root, 'README.md', '[missing](docs/none.md)\n'), errRe('README.md', BROKEN));
  test('lint: 1. a link whose target differs only in letter case is an error on any filesystem', async (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'backslop.json', '{"prefix":"BS","docs":"docs","gates":[],"lang":"en"}\n');
    put(root, 'docs/note.md', '[overview](reference/readme.md)\n');
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 1);
    assert.match(r.err, /docs\/note\.md: link target differs in case: docs\/reference\/README\.md \(link reference\/readme\.md, line 1\)/);
    assert.match(r.err, /lint: errors 1\b/);
  });
  test('lint: 1. balanced parentheses and every URI scheme pass; a BOM hides no first-line link', (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'docs/reference/foo(1).md', '# Foo\n');
    const links = '[foo](reference/foo(1).md) [ftp](ftp://host/f.txt) [file](file:///etc/hosts) [tel](tel:+123) '
      + '[up](HTTPS://example.com) [proto](//cdn.example.com/a.png)\n';
    put(root, 'docs/note.md', links);
    put(root, 'README.md', links.replace('reference/', 'docs/reference/'));
    assert.deepEqual(problems(root), []);
    put(root, 'docs/bom.md', '\uFEFF[missing]: reference/nope.md\n');
    put(root, 'docs/fence.md', '\uFEFF```\nexample\n```\n\nSee [missing](reference/nope.md).\n');
    assert.deepEqual(problems(root), [
      errLine('docs/bom.md', BROKEN, { href: 'reference/nope.md', line: 1 }),
      errLine('docs/fence.md', BROKEN, { href: 'reference/nope.md', line: 5 }),
    ]);
  });
  probe('1. an upper-case .MD file is walked', (root) => put(root, 'docs/NOTE.MD', '[missing](reference/nope.md)\n'), errRe('docs/NOTE.MD', BROKEN, { href: 'reference/nope.md' }));
  test('lint: 1, 8, 13. a git failure while finding the repository root refuses instead of resolving blind', { skip: process.platform === 'win32' }, async (t) => {
    const root = cloneProject(t, baseDir);
    const shim = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-git-shim-')));
    t.after(() => cleanup(shim));
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    writeFileSync(path.join(shim, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "$KILL_ON" ] && kill -9 $$; done\nexec "${real}" "$@"\n`, { mode: 0o755 });
    assert.equal((await runCli(root, ['lint'])).code, 0);
    for (const [arg, cause] of [
      ['--is-inside-work-tree', killedRe('git rev-parse --is-inside-work-tree --show-prefix')],
      ['--show-prefix', killedRe('git rev-parse --is-inside-work-tree --show-prefix')],
    ]) {
      const r = await runCli(root, ['lint'], { env: { KILL_ON: arg, PATH: `${shim}${path.delimiter}${process.env.PATH}` } });
      assert.equal(r.code, 1, `${arg}: ${r.out}`);
      assert.match(r.err, cause);
    }
  });

  test('lint: 1, 10, 13. a root markdown symlink into the project is read; one leading outside is not', { skip: process.platform === 'win32' }, (t) => {
    const root = cloneProject(t, baseDir);
    const outside = mkdtempSync(path.join(os.tmpdir(), 'backslop-lint-outside-'));
    t.after(() => cleanup(outside));
    put(root, 'docs/archive/LOG.md', '# Journal\n');
    rmSync(path.join(root, 'README.md'));
    put(root, 'notes/README.md', '[broken](docs/none.md) [log](docs/archive/LOG.md#bs-55)\n\n<!-- quote:docs/none.md -->\ntext\n<!-- /quote -->\n');
    symlinkSync(path.join(root, 'notes', 'README.md'), path.join(root, 'README.md'));
    writeFileSync(path.join(outside, 'OUT.md'), '[broken](docs/none.md)\n');
    symlinkSync(path.join(outside, 'OUT.md'), path.join(root, 'OUT.md'));
    assert.deepEqual(problems(root), [
      errLine('README.md', BROKEN, { href: 'docs/none.md', line: 1 }),
      errLine('README.md', JOURNAL_MISS, { href: 'docs/archive/LOG.md#bs-55', anchor: 'bs-55', line: 1 }),
      errLine('README.md', TRACKER_LINK, { line: 1, token: 'docs/archive/LOG.md#bs-55' }),
      errLine('README.md', QUOTE_MISSING, { href: 'docs/none.md' }),
    ]);
  });
  probe('1. a link with a task number points at a directory', (root) => put(root, 'docs/backlog/queue/BS-1-a.md', `${read(root, 'docs/backlog/queue/BS-1-a.md')}\n**Finding.** [BS-2.1](../triage) — a card\n`), errRe('BS-1-a.md', DIR_LINK, { text: 'BS-2.1', href: '../triage' }));
  probe('1. a reference-style link with a task number points at a directory', (root) => put(root, 'docs/backlog/queue/BS-1-a.md', `${read(root, 'docs/backlog/queue/BS-1-a.md')}\n**Finding.** [BS-2.1][f] — a card\n\n[f]: ../triage\n`), errRe('BS-1-a.md', DIR_LINK, { text: 'BS-2.1', href: '../triage' }));
  probe('1. the number in the text of a directory link — in a code span too', (root) => put(root, 'README.md', 'See [`BS-2.1` · finding](docs/backlog/triage/)\n'), errRe('README.md', DIR_LINK, { text: '`BS-2.1` · finding', href: 'docs/backlog/triage/' }));
  probe('1. an unclosed bracket with a number before a directory link is not link text', (root) => put(root, 'docs/backlog/queue/BS-1-a.md', `${read(root, 'docs/backlog/queue/BS-1-a.md')}\nA half-open interval [0, 1) — see BS-2.1. The layout — [backlog/](../triage).\n`));
  probe('1. a directory without a number in the text and a card with a number are legal targets', (root) => put(root, 'docs/backlog/queue/BS-1-a.md', `${read(root, 'docs/backlog/queue/BS-1-a.md')}\n[triage/](../triage) and **Finding.** [BS-2.1](../triage/BS-2.1-d.md)\n`));

  const appendReadme = (line) => (root) => {
    put(root, 'docs/img.png', '');
    put(root, 'docs/README.md', `${read(root, 'docs/README.md')}\n${line}\n`);
  };
  const README_APPEND_LINE = 13;
  probe('1. a missing anchor in another file', appendReadme('[a](reference/README.md#no-such-heading)'),
    exactRe('docs/README.md', NO_ANCHOR, { href: 'reference/README.md#no-such-heading', where: 'docs/reference/README.md', fragment: 'no-such-heading', line: README_APPEND_LINE }));
  probe('1. a missing anchor in the same file', appendReadme('[b](#no-such-section)'),
    exactRe('docs/README.md', NO_ANCHOR, { href: '#no-such-section', where: 'docs/README.md', fragment: 'no-such-section', line: README_APPEND_LINE }));
  probe('1. a reference link whose label has no declaration', appendReadme('[c][nolabel]'),
    exactRe('docs/README.md', NO_LABEL, { text: 'c', label: 'nolabel', line: README_APPEND_LINE }));
  probe('1. an HTML link to a missing file', appendReadme('<a href="missing-html.md">d</a>'),
    exactRe('docs/README.md', BROKEN, { href: 'missing-html.md', line: README_APPEND_LINE }));
  probe('1. a badge whose outer destination is missing', appendReadme('[![badge](img.png)](missing-badge.md)'),
    exactRe('docs/README.md', BROKEN, { href: 'missing-badge.md', line: README_APPEND_LINE }));
  probe('1. links in a fenced example or an HTML comment are not read', (root) => put(root, 'docs/note.md', [
    '```', '[f](fenced.md) [c][nolabel] [a](#nowhere)', '```', '',
    '<!-- [c](comment.md#x) <a href="gone.md">g</a>', '[x][nolabel] -->', '',
    // A fence closes only on its own character, at least as long as the opening run.
    '~~~~', '```', '[n](nested.md)', '~~~', '```', '[m](still-code.md)', '~~~~', '',
    `[ok](#${ANCHOR}) \`[s](span.md)\``, '', `## ${SECTION.context}`, '',
  ].join('\n')));

  probe('1. #top and a source-view line after ?plain=1 need no heading', (root) => put(root, 'docs/note.md',
    '[t](#top) [T](reference/README.md#TOP) [l](reference/README.md?plain=1#L3) [r](reference/README.md?a=1&plain=1#L1-L2)\n'));
  probe('1. a line fragment without ?plain=1 is a heading anchor', (root) => put(root, 'docs/note.md', '[l](reference/README.md#L3)\n'),
    errRe('docs/note.md', NO_ANCHOR, { href: 'reference/README.md#L3', where: 'docs/reference/README.md', fragment: 'L3', line: 1 }));
  probe('1. a fence in a blockquote or a list item holds no link and no declaration', (root) => put(root, 'docs/note.md',
    '> ```\n> [l]: x.md\n> [x][nolabel] [b](none.md#x)\n> ```\n\n- ```\n  [y][nolabel]\n  ```\n'));
  probe('1. a declaration in a blockquote or a list item resolves its label', (root) => put(root, 'docs/note.md',
    `> [l]: reference/README.md\n\nSee [t][l], [u][m] and [v][n].\n\n- [m]: reference/README.md\n\n1. [n]: reference/README.md#${ANCHOR}\n`));

  test('lint: 1. a repeated heading takes -1, -2 in document order: #x-1 resolves, #x-2 does not', (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'docs/dup.md', '# X\n\n## X\n\n```\n# X\n```\n');
    put(root, 'docs/note.md', '[0](dup.md#x) [1](dup.md#x-1) [2](dup.md#x-2) [u](dup.md#X-1) [e](dup.md#%78-1)\n');
    assert.deepEqual(problems(root), [
      errLine('docs/note.md', NO_ANCHOR, { href: 'dup.md#x-2', where: 'docs/dup.md', fragment: 'x-2', line: 1 }),
    ]);
  });

  test('lint: 1. anchors are read from the target file, outside docs/ and outside the gate set', (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'README.md', `# ${SECTION.context}\n\nSee [docs](docs/README.md)\n`);
    put(root, 'notes/guide.md', `## ${SECTION.verification} <a name="setup"></a>\n\n<span id="faq"></span>\n`);
    put(root, 'notes/code.js', '// line\n');
    put(root, 'docs/note.md', [
      `[r](../README.md#${ANCHOR}) [g](../notes/guide.md#${SECTION.verification.toLowerCase()}) [s](../notes/guide.md#setup)`,
      '[f](../notes/guide.md#faq) [l](../notes/code.js#L1)',
      `[r2](../README.md#${SECTION.evidence.toLowerCase()}) [g2](../notes/guide.md#${SECTION.evidence.toLowerCase()})`, '',
    ].join('\n'));
    assert.deepEqual(problems(root), [
      errLine('docs/note.md', NO_ANCHOR, { href: `../README.md#${SECTION.evidence.toLowerCase()}`, where: 'README.md', fragment: SECTION.evidence.toLowerCase(), line: 3 }),
      errLine('docs/note.md', NO_ANCHOR, { href: `../notes/guide.md#${SECTION.evidence.toLowerCase()}`, where: 'notes/guide.md', fragment: SECTION.evidence.toLowerCase(), line: 3 }),
    ]);
  });

  test('lint: 1. gate 1 prints what it read; Markdown files without one link are an error', async (t) => {
    const empty = makeProject(t, { lang: 'ru', git: false });
    put(empty, 'docs/README.md', '# Documentation\n');
    let r = await runCli(empty, ['lint']);
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, new RegExp(`^✖ docs: ${ruRe('gate 1 read nothing: {files} Markdown files and not one link — a walk that reads no link does not prove a clean tree; check the docs field in {config} and link the documents from the index', { files: 5 }).source}`, 'm'));
    assert.match(r.out, new RegExp(`^ {2}${ruRe('gate 1: files {files}, links {links}, local {local}, anchors checked {anchors}', { files: 5, links: 0, local: 0, anchors: 0 }).source}$`, 'm'));
    const root = cloneProject(t, baseDir);
    put(root, 'docs/note.md', `[a](reference/README.md#${ANCHOR}) [e](https://example.com) <https://example.org>\n`);
    r = await runCli(root, ['lint']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, new RegExp(`^ {2}${ruRe('gate 1: files {files}, links {links}, local {local}, anchors checked {anchors}', { files: 16, links: 14, local: 12, anchors: 1 }).source}$`, 'm'));
  });

  probe('3. a file outside a status directory', (root) => put(root, 'docs/backlog/BS-9-x.md', '# BS-9 · X\n'), ruRe('file is outside a status directory: tasks belong in one of {dirs}'));
  probe('3. a directory that is not a status', (root) => mkdirSync(path.join(root, 'docs/backlog/done')), ruRe('directory is not a status; statuses are {statuses}'));
  test('lint: 3. a status directory symlinked inside the project is a status; one leading outside is not followed', { skip: process.platform === 'win32' }, (t) => {
    const root = cloneProject(t, baseDir);
    const outside = mkdtempSync(path.join(os.tmpdir(), 'backslop-lint-outside-'));
    t.after(() => cleanup(outside));
    renameSync(path.join(root, 'docs/backlog/queue'), path.join(root, 'store-queue'));
    symlinkSync(path.join(root, 'store-queue'), path.join(root, 'docs/backlog/queue'));
    assert.deepEqual(problems(root), []);
    unlinkSync(path.join(root, 'docs/backlog/queue'));
    renameSync(path.join(root, 'store-queue'), path.join(outside, 'queue'));
    symlinkSync(path.join(outside, 'queue'), path.join(root, 'docs/backlog/queue'));
    const errors = problems(root);
    assert.ok(errors.some((p) => exactRe('docs/backlog/queue', LINK_OUT).test(p)), errors.join(' | '));
    assert.ok(!errors.some((p) => errRe('docs/backlog/queue', 'file is outside a status directory: tasks belong in one of {dirs}').test(p)), 'a link is no file');
  });
  probe('3. no status directory', (root) => rmSync(path.join(root, 'docs/backlog/deferred'), { recursive: true }), ruRe('status directory is missing — create it empty'));
  probe('3. no minor directory', (root) => rmSync(path.join(root, 'docs/backlog/minor'), { recursive: true }), errRe('docs/backlog/minor', 'status directory is missing — create it empty'));
  probe('3. no backlog directory', (root) => rmSync(path.join(root, 'docs/backlog'), { recursive: true }), ruRe('backlog directory is missing — run {cli} init'));
  probe('10. a quote in docs/archive is a snapshot of the moment, and one shown in a fence is not a block', (root) => {
    // A closed task quotes what the file no longer holds: it must not be reddened.
    put(root, 'docs/archive/BS-4-e/task.md', `${ruCard('BS-4', 'D')}\n<!-- quote:../reference/README.md -->\n\nwhat the file does not hold\n\n<!-- /quote -->\n`);
    // A block form shown inside a fence is an example, not a quote.
    put(root, 'docs/howto.md', ['# How to quote', '', '```markdown', '<!-- quote:reference/none.md -->', 'anything', '<!-- /quote -->', '```', ''].join('\n'));
  });
  test('lint: 10. quote:before keeps the snapshot before the edit but does not hide block errors', (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'docs/quoting.md', [
      '# Quotes', '',
      '<!-- quote:before:../lib/example.js -->', '',
      'the state before the edit', '',
      '<!-- /quote -->', '',
    ].join('\n'));
    assert.deepEqual(problems(root), []);
    put(root, 'docs/quoting.md', '<!-- quote:before:../lib/missing.js -->\n\nthe state before the edit\n\n<!-- /quote -->\n');
    const errors = problems(root);
    assert.ok(errors.some((p) => errRe('quoting.md', QUOTE_MISSING, { href: '../lib/missing.js' }).test(p)), errors.join(' | '));
  });

  probe('10. a second marker closes an unclosed block with an error', (root) => put(root, 'docs/quoting.md', `<!-- quote:reference/README.md -->\n\n${ONE}\n\n<!-- quote:reference/README.md -->\n\n${ONE}\n\n<!-- /quote -->\n`), errRe('quoting.md', QUOTE_OPEN));
  probe('10. a quote points at a missing file', (root) => put(root, 'docs/quoting.md', '<!-- quote:reference/none.md -->\n\ntext\n\n<!-- /quote -->\n'), errRe('quoting.md', QUOTE_MISSING, { href: 'reference/none.md' }));
  probe('10. a quote block is not closed', (root) => put(root, 'docs/quoting.md', `<!-- quote:reference/README.md -->\n\n${ONE}\n`), errRe('quoting.md', QUOTE_OPEN));
  probe('10. the message of a diverged fenced quote names its first text line, not the fence', (root) => put(root, 'docs/quoting.md', `<!-- quote:../lib/example.js -->\n\n${ONE}\n\n<!-- /quote -->\n`), exactRe('docs/quoting.md', QUOTE_DIFF, { href: '../lib/example.js', first: ONE }));
  probe('10. a spaced opener is a quote block', (root) => put(root, 'docs/quoting.md', '<!-- quote: ../lib/example.js -->\n\nnot the text\n\n<!-- /quote -->\n'), errRe('quoting.md', QUOTE_DIFF, { href: '../lib/example.js', first: 'not the text' }));
  probe('10. a spaced quote:before opener still checks the target', (root) => put(root, 'docs/quoting.md', '<!-- quote: before: ../lib/none.js -->\n\ntext\n\n<!-- /quote -->\n'), errRe('quoting.md', QUOTE_MISSING, { href: '../lib/none.js' }));
  probe('10. a closer with no open block', (root) => put(root, 'docs/quoting.md', `${read(root, 'docs/quoting.md')}\n<!-- /quote -->\n`), errRe('quoting.md', QUOTE_CLOSER, { line: 9 }));
  probe('10. a quote marker that does not parse', (root) => put(root, 'docs/quoting.md', '<!-- quote reference/README.md -->\n\ntext\n'), errRe('quoting.md', QUOTE_MARKER, { line: 1 }));
  test('lint: 10. a quote marker inside inline code or mid-prose is prose', (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'docs/howto-inline.md', '# Q\n\nClose a block with `<!-- /quote -->`; open it with `<!-- quote:<path> -->`.\n\nWrap it in a “<!-- quote:path --> … <!-- /quote -->” block.\n\n`<!-- quote -->`\n');
    assert.deepEqual(problems(root), []);
  });
  test('lint: 10. a finding card fresh from new passes the quote gate', async (t) => {
    const root = cloneProject(t, baseDir);
    assert.equal((await runCli(root, ['new', 'finding', '--parent', '1'])).code, 0);
    const errors = problems(root);
    assert.ok(!errors.some((p) => [QUOTE_MISSING, QUOTE_DIFF, QUOTE_OPEN, QUOTE_CLOSER, QUOTE_MARKER].some((en) => ruRe(en).test(p))), errors.join(' | '));
  });

  test('lint: 1. a link whose target differs only in Unicode normalization is an error on any filesystem', async (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'backslop.json', '{"prefix":"BS","docs":"docs","gates":[],"lang":"en"}\n');
    put(root, 'docs/café.md', '# Cafe\n');
    put(root, 'docs/naïve.md', '# Naive\n');
    put(root, 'docs/note-a.md', '[c](café.md)\n');
    put(root, 'docs/note-b.md', '[n](naïve.md)\n');
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 1);
    assert.match(r.err, /docs\/note-a\.md: link target differs in Unicode normalization: docs\/café\.md \(link café\.md, line 1\)/);
    assert.match(r.err, /docs\/note-b\.md: link target differs in Unicode normalization: docs\/naïve\.md \(link naïve\.md, line 1\)/);
    assert.match(r.err, /lint: errors 2\b/);
  });

  test('lint: a status directory leading out of the project is reported by gate 3 alone: gates 2, 4 and 6 do not read behind it', { skip: process.platform === 'win32' }, (t) => {
    const root = cloneProject(t, baseDir);
    const outside = mkdtempSync(path.join(os.tmpdir(), 'backslop-lint-outside-'));
    t.after(() => cleanup(outside));
    put(root, 'docs/backlog/active/BS-2-b.md', `${read(root, 'docs/backlog/active/BS-2-b.md')}\nDepends on BS-1.\n`);
    renameSync(path.join(root, 'docs/backlog/queue'), path.join(outside, 'queue'));
    put(outside, 'queue/notes.md', '# notes\n');
    put(outside, 'queue/BS-7-x.md', `${ruCard('BS-7', 'X')}\n[TODO]\n`);
    symlinkSync(path.join(outside, 'queue'), path.join(root, 'docs/backlog/queue'));
    assert.deepEqual(problems(root), [errLine('docs/backlog/queue', LINK_OUT)]);
  });

  test('lint: a status directory leading out of the project is not read by gates 1, 10 and 13 either', { skip: process.platform === 'win32' }, async (t) => {
    const root = cloneProject(t, baseDir);
    const outside = mkdtempSync(path.join(os.tmpdir(), 'backslop-lint-outside-'));
    t.after(() => cleanup(outside));
    put(root, 'docs/archive/LOG.md', '# Archive log\n');
    renameSync(path.join(root, 'docs/backlog/queue'), path.join(outside, 'queue'));
    put(outside, 'queue/notes.md', [
      '[broken](nope.md)', '[journal](../../archive/LOG.md#bs-99)', '',
      '<!-- quote:../../reference/README.md -->', '```text', 'stale text', '```', '<!-- /quote -->', '',
    ].join('\n'));
    symlinkSync(path.join(outside, 'queue'), path.join(root, 'docs/backlog/queue'));
    assert.deepEqual(problems(root), [errLine('docs/backlog/queue', LINK_OUT)]);
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 1);
    assert.doesNotMatch(r.err, /nope\.md|bs-99|stale text/);
  });

  test('lint: missing-link identities preserve parser href and multiplicity without display coordinates', (t) => {
    const root = cloneProject(t, baseDir);
    const file = 'docs/reference/identity.md';
    put(root, file, '# Page\n\n[first](missing.md?query#part)\n\n[second](missing.md?query#part)\n\n[anchor](../README.md#missing-heading)\n');
    const errors = lintProject(loadProject(root)).errors.filter((error) => error.file === file);
    assert.deepEqual(errors.filter((error) => error.identity).map((error) => error.identity), [
      [file, 'local-link.missing', 'missing.md?query#part'],
      [file, 'local-link.missing', 'missing.md?query#part'],
    ]);
    assert.equal(errors.length, 3);
    assert.equal(errors[0].msg, ru(BROKEN, { href: 'missing.md?query#part', line: 3 }));
    assert.equal(errors[1].msg, ru(BROKEN, { href: 'missing.md?query#part', line: 5 }));
    assert.equal(errors[2].identity, undefined, 'other link families have no supported identity');
    put(root, file, `\n${read(root, file).replace('[first]', '[renamed label]')}`);
    put(root, 'backslop.json', read(root, 'backslop.json').replace('"lang": "ru"', '"lang": "en"'));
    const moved = lintProject(loadProject(root)).errors.filter((error) => error.file === file);
    assert.deepEqual(moved.map((error) => error.identity), errors.map((error) => error.identity));
    assert.equal(moved[0].msg, 'broken link missing.md?query#part (line 4)');
    assert.equal(moved[1].msg, 'broken link missing.md?query#part (line 6)');
  });
});

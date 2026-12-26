import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { gitAll, makeProject, put, read, runGit as run } from '../../support/project.mjs';
import { runCli } from '../../support/cli.mjs';
import { renderTemplate, templateRel } from '../../../dist/lib/templates.js';
import { blankFences } from '../../../dist/lib/links.js';

const vars = { id: 'BS-1', title: 'Example', area: 'scope', date: '2026-01-01', cost: '—',
  prefix: 'BS', cli: 'backslop', probeVerified: '' };
const source = [
  'Source: EX-42', '', '~~~~markdown', 'Context: archive search is missing.',
  '## Outcome criteria', '- C9: this is source text, not a local criterion.',
  'Work: add [search](../design/search.md).', '```js', 'const q = "title";', '```',
  'Constraints: retain URLs. Acceptance: find titles and show empty results.', '~~~~',
].join('\n');

function render(lang, name, extra = {}) {
  return renderTemplate(templateRel(lang, name), { ...vars, context: source, ...extra });
}

function section(text, heading) {
  const clean = blankFences(text);
  const lines = clean.split('\n');
  const indexes = lines.flatMap((line, i) => line === heading ? [i] : []);
  assert.equal(indexes.length, 1, `expected one unfenced ${heading}`);
  const start = indexes[0] + 1;
  const end = lines.findIndex((line, i) => i >= start && /^#{1,2} /.test(line));
  return lines.slice(start, end === -1 ? undefined : end).join('\n').trim();
}

function insertInSection(text, heading, content) {
  section(text, heading);
  const clean = blankFences(text);
  const pos = clean.indexOf(`${heading}\n`) + heading.length;
  return `${text.slice(0, pos)}\n\n${content}${text.slice(pos)}`;
}

function assertDocumentationOutside(text, headings) {
  assert.ok(text.includes('DOCUMENTATION-MARKER'));
  assert.ok(text.includes('VERIFICATION-MARKER'));
  for (const heading of headings) assert.doesNotMatch(section(text, heading), /DOCUMENTATION-MARKER/);
}

async function saveFold(root, n) {
  const folded = await runCli(root, ['fold', String(n)]);
  assert.equal(folded.code, 0, folded.err);
  put(root, 'draft.txt', folded.out);
  run(root, ['add', '-A']);
  run(root, ['reset', '--', 'draft.txt']);
  run(root, ['commit', '-q', '-F', 'draft.txt']);
  const shown = await runCli(root, ['show', String(n)]);
  assert.equal(shown.code, 0, shown.err);
  return shown.out;
}

describe('Outcome criteria', { concurrency: 3 }, () => {
  for (const lang of ['en', 'ru']) {
    test(`${lang}: generated criteria and external source survive archive, fold and show`, async (t) => {
      const root = makeProject(t, { lang: 'ru' });
      const taskTemplate = render(lang, 'task.md');
      const resultTemplate = render(lang, 'result.md');
      const headings = resultTemplate.match(/^## .+$/gm);
      const expected = lang === 'en' ? ['## Outcome criteria', '## Unresolved gaps'] : [
        '## \u041a\u0440\u0438\u0442\u0435\u0440\u0438\u0438 \u0440\u0435\u0437\u0443\u043b\u044c\u0442\u0430\u0442\u0430',
        '## \u041d\u0435\u0440\u0435\u0448\u0451\u043d\u043d\u044b\u0435 \u0432\u043e\u043f\u0440\u043e\u0441\u044b',
      ];
      assert.deepEqual(headings, expected);
      assert.equal(section(taskTemplate, headings[0]), '');
      for (const heading of headings) assert.equal(section(resultTemplate, heading), '');
      const criteria = '- C1: find titles\n- C2: show empty results\n- C3: retain URLs\n- C4: another outcome';
      const task = insertInSection(taskTemplate, headings[0], criteria);
      assert.equal(section(task, headings[0]), criteria);
      const responses = '- C1: SUPPORTED | test/search passed.\n- C2: UNMET | empty results are unclear.\n' +
        '- C3: UNVERIFIED | URL check not run.';
      const gaps = 'URL check not run; a workaround hides empty results, so C2 remains unmet.';
      const markers = ['**Closed 2026-01-01.** Completed.', '**Verification.** VERIFICATION-MARKER',
        '**Documentation.** DOCUMENTATION-MARKER'];
      let index = 0;
      const blankResult = resultTemplate.replace(/^\*\*.*\[TODO.*$/gm, () => markers[index++]);
      assert.equal(index, 3);
      for (const heading of headings) assert.equal(section(blankResult, heading), '');
      assertDocumentationOutside(blankResult, headings);
      const result = insertInSection(insertInSection(blankResult, headings[0], responses), headings[1], gaps);
      assert.ok(result.includes(`${headings[0]}\n\n${responses}\n\n${headings[1]}`));
      assertDocumentationOutside(result, headings);
      put(root, 'docs/backlog/active/BS-1-example.md', task);
      gitAll(root, 'base');
      const archived = await runCli(root, ['archive', '1']);
      assert.equal(archived.code, 0, archived.err);
      assert.ok(read(root, 'docs/archive/BS-1-example/task.md').includes(source));
      put(root, 'docs/archive/BS-1-example/result.md', result);
      const shown = await saveFold(root, 1);
      assert.ok(shown.includes(source));
      assert.ok(shown.includes(criteria));
      assert.ok(shown.includes(result.trim()));
      const shownResult = shown.slice(shown.indexOf(result.trim()));
      const shownTask = shown.slice(0, shown.indexOf(result.trim()));
      assert.equal(section(shownTask, headings[0]), criteria);
      assertDocumentationOutside(shownResult, headings);
      assert.equal(section(shownResult, headings[0]), responses);
      assert.equal(section(shownResult, headings[1]), gaps);
      assert.doesNotMatch(shownResult, /^- C4:/m);
      assert.ok(shownResult.includes(gaps));

      const emptyTask = render(lang, 'task.md', { id: 'BS-2' });
      const emptyResult = blankResult.replace('BS-1', 'BS-2');
      put(root, 'docs/backlog/active/BS-2-empty.md', emptyTask);
      gitAll(root, 'BS-2: empty criteria');
      const emptyArchive = await runCli(root, ['archive', '2']);
      assert.equal(emptyArchive.code, 0, emptyArchive.err);
      put(root, 'docs/archive/BS-2-empty/result.md', emptyResult);
      const emptyShown = await saveFold(root, 2);
      const resultStart = emptyShown.indexOf(emptyResult.trim());
      assert.notEqual(resultStart, -1);
      assert.equal(section(emptyShown.slice(0, resultStart), headings[0]), '');
      for (const heading of headings) assert.equal(section(emptyShown.slice(resultStart), heading), '');
      assertDocumentationOutside(emptyShown.slice(resultStart), headings);
    });
  }

  test('criteria templates expose both language sections', () => {
    for (const lang of ['en', 'ru']) {
      assert.equal(render(lang, 'result.md').match(/^## .+$/gm).length, 2, lang);
    }
  });

  test('legacy task and result remain distinct from an explicit no-gaps result', async (t) => {
    const root = makeProject(t, { lang: 'ru' });
    put(root, 'docs/backlog/active/BS-1-legacy.md', '# BS-1 · Legacy\n\n## Context\n\nOld task.\n');
    put(root, 'docs/backlog/active/BS-2-clear.md', '# BS-2 · Clear\n\n## Context\n\nA task.\n');
    gitAll(root, 'base');
    for (const [n, slug, body] of [[1, 'legacy', 'Old result.'], [2, 'clear', '## Unresolved gaps\n\nNO_KNOWN_GAPS']]) {
      const r = await runCli(root, ['archive', String(n)]);
      assert.equal(r.code, 0, r.err);
      put(root, `docs/archive/BS-${n}-${slug}/result.md`, `# BS-${n} · Result\n\n**Closed 2026-01-01.** Completed.\n\n${body}\n`);
      const shown = await saveFold(root, n);
      if (n === 1) {
        assert.ok(shown.includes('Old task.'));
        assert.ok(shown.includes('Old result.'));
        assert.doesNotMatch(shown, /Outcome criteria|Unresolved gaps|NO_KNOWN_GAPS/);
      } else assert.match(shown, /^NO_KNOWN_GAPS$/m);
    }
  });
});

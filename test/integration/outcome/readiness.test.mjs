import assert from 'node:assert/strict';
import { readFileSync, readdirSync, readlinkSync, renameSync, symlinkSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { dateFromResult, renderOutcome } from '../../../dist/lib/log.js';
import { resolveCompletionPath } from '../../../dist/lib/completion-input.js';
import { outcomeLines, outcomeSectionBoundaries } from '../../../dist/lib/outcome-markdown.js';
import { gitAll, makeProject, put, read, runGit as run } from '../../support/project.mjs';
import { runCli } from '../../support/cli.mjs';
import { SECTION, ruRe } from '../../support/i18n.mjs';

const RESPONSES = 'require-criterion-responses';
const SUPPORT = 'require-supported-criteria';
const ARCHIVED = 'docs/archive/BS-1-example';
const LOG = 'docs/archive/LOG.md';
const CARD = '# BS-1 · Example\n\n## Outcome criteria\n\n- C1: Export a report\n';
const CLAIM = '- C1: SUPPORTED | Recorded at revision example\n';
const UNMET = '- C1: UNMET | Report is empty\n';

function config(root, changes = {}) {
  put(root, 'backslop.json', JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), lang: 'en', ...changes }));
}

function result(response, { outcome = 'Completed', gaps = 'NO_KNOWN_GAPS', heading = 'Outcome criteria' } = {}) {
  return `# BS-1 · Result\n\n${outcome}.\n\n## ${heading}\n\n${response}\n## Unresolved gaps\n\n${gaps}\n`;
}

async function report(root, code, id = '1') {
  const json = await runCli(root, ['readiness', id, '--json']);
  const human = await runCli(root, ['readiness', id]);
  assert.equal(json.code, code, json.err || json.out);
  assert.equal(human.code, code, human.err || human.out);
  assert.equal(json.err + human.err, '');
  return { data: JSON.parse(json.out), human: human.out };
}

function snapshot(root) {
  const walk = (dir) => Object.fromEntries(readdirSync(dir, { withFileTypes: true }).filter((e) => e.name !== '.git')
    .map((e) => {
      const file = path.join(dir, e.name);
      return [e.name, e.isDirectory() ? walk(file) : e.isSymbolicLink() ? readlinkSync(file) : readFileSync(file)];
    }));
  return { tree: walk(root), index: readFileSync(path.join(root, '.git', 'index')) };
}

describe('Readiness', { concurrency: 3 }, () => {
  test('completed fold is advisory by default, refuses with enabled support, then folds the corrected archive', async (t) => {
    const root = makeProject(t);
    config(root, { gates: [`"${process.execPath}" -e "require('node:fs').writeFileSync('gate-ran', '')"`] });
    put(root, 'docs/backlog/active/BS-1-example.md', CARD);
    gitAll(root);
    const archived = await runCli(root, ['archive', '1']);
    assert.equal(archived.code, 0, archived.err);
    put(root, `${ARCHIVED}/result.md`, result(UNMET, { gaps: '- C1: Report is empty.' }));
    const beforeReadiness = snapshot(root);
    const { data, human } = await report(root, 1);
    assert.equal(data.status, 'issues');
    assert.equal(data.criteria[0].state, 'UNMET');
    assert.deepEqual(data.rules, [
      { id: RESPONSES, enabled: false, state: 'met' }, { id: SUPPORT, enabled: false, state: 'unmet' },
    ]);
    assert.match(human, /C1: Export a report — UNMET\n +Report is empty/);
    assert.match(human, /Recorded gaps:/);
    assert.deepEqual(snapshot(root), beforeReadiness);

    const advisory = await runCli(root, ['fold', '1', '--dry-run']);
    assert.equal(advisory.code, 0, advisory.err);
    assert.match(advisory.err, /completion issues found in the record/);
    assert.match(advisory.err, /Recorded gaps:\n +\- C1: Report is empty/);
    assert.match(advisory.out, /BS-1: Example/);

    config(root, { completionRules: [RESPONSES, SUPPORT] });
    const beforeRefusal = snapshot(root);
    for (const flags of [[], ['--dry-run']]) {
      const refused = await runCli(root, ['fold', '1', ...flags]);
      assert.equal(refused.code, 1, refused.err);
      assert.equal(refused.out, '');
      assert.match(refused.err, /BS-1 — Example: fold refused by completion rule\(s\) require-supported-criteria\./);
      assert.match(refused.err, /Correct the criteria in task\.md or their responses in result\.md/);
      assert.deepEqual(snapshot(root), beforeRefusal);
    }

    config(root, { completionRules: [RESPONSES] });
    assert.equal((await runCli(root, ['fold', '1', '--dry-run'])).code, 0, 'a valid UNMET response is still a response');
    config(root, { completionRules: [RESPONSES, SUPPORT] });
    put(root, `${ARCHIVED}/result.md`, result(CLAIM));
    const beforeSupport = snapshot(root);
    const ready = await report(root, 0);
    assert.equal(ready.data.status, 'supported');
    assert.match(ready.human, /not independently verified/);
    assert.deepEqual(snapshot(root), beforeSupport);
    const folded = await runCli(root, ['fold', '1']);
    assert.equal(folded.code, 0, folded.err);
    assert.match(read(root, LOG), /BS-1-example.*completed/);
    assert.throws(() => read(root, `${ARCHIVED}/result.md`), { code: 'ENOENT' });
    put(root, '.git/draft', folded.out);
    run(root, ['add', '-A']);
    run(root, ['commit', '--cleanup=verbatim', '-F', '.git/draft']);
    assert.match((await runCli(root, ['show', '1'])).out, /C1: SUPPORTED \| Recorded at revision example/);
    const afterFold = await runCli(root, ['readiness', '1', '--json']);
    assert.equal(afterFold.code, 1);
    assert.equal(afterFold.out, '');
    assert.match(afterFold.err, /already folded/);
  });

  test('readiness reads exact headings in both languages and ignores fenced examples and the next section', async (t) => {
    const root = makeProject(t, { git: false });
    config(root, { lang: 'ru', completionRules: [RESPONSES] });
    put(root, `${ARCHIVED}/task.md`, [
      '# BS-1 · Example', '## Context', '~~~~text', '## Outcome criteria', '- C2: From a source', '~~~',
      '## Outcome criteria', '- C3: Still fenced', '~~~~', `## ${SECTION.criteria}`, '- C1: Export',
      '# Appendix', '- C4: Outside the section', '',
    ].join('\r\n'));
    put(root, `${ARCHIVED}/result.md`, result('```text\n- C1: UNMET | Example only\n```\n- C1: UNVERIFIED | Not checked\n', {
      heading: 'Outcome criteria', outcome: renderOutcome('completed', null, 'ru'), gaps: '',
    }).replace('## Unresolved gaps', `## ${SECTION.gaps}`));
    const { data, human } = await report(root, 2);
    assert.deepEqual(data.criteria, [{ id: 'C1', text: 'Export', state: 'UNVERIFIED', explanation: 'Not checked' }]);
    assert.deepEqual(data.gaps, { state: 'unknown', entries: [] });
    assert.equal(data.outcome, 'completed');
    assert.deepEqual(data.rules.map(({ state }) => state), ['met', 'unknown']);
    assert.match(human, ruRe('{id} — {title}: completion information is missing or unverified', { id: 'BS-1', title: 'Example' }));
  });

  test('outcome extraction never uses evidence or gaps as an explicit outcome', async (t) => {
    const root = makeProject(t);
    config(root, { completionRules: [SUPPORT] });
    put(root, `${ARCHIVED}/task.md`, CARD);
    for (const [response, code] of [
      ['- C1: SUPPORTED | The export completed.', 2],
      ['- C1: UNMET | The proposed change was rejected.', 1],
    ]) {
      put(root, `${ARCHIVED}/result.md`, `# BS-1 · Result\n\n## Outcome criteria\n\n${response}\n\n## Unresolved gaps\n\nNO_KNOWN_GAPS\n`);
      const data = (await report(root, code)).data;
      assert.equal(data.outcome, null);
      assert.notEqual(data.rules[1].state, 'not-applicable');
      const single = await runCli(root, ['fold', '1', '--dry-run']);
      assert.equal(single.code, 1);
      assert.equal(single.out, '');
      assert.match(single.err, /names no outcome word/);
    }
    const gapsOnly = '# BS-1 · Result\n\n## Unresolved gaps\n\nThe experiment completed on 2026-01-03.\n\n## Verification\n\nThe change was rejected.\n';
    assert.equal(dateFromResult(gapsOnly), null);
    put(root, `${ARCHIVED}/result.md`, gapsOnly);
    gitAll(root);
    const bulk = await runCli(root, ['fold', '--dry-run']);
    assert.equal(bulk.code, 0, bulk.err);
    assert.match(bulk.err, /BS-1-example` · \d{4}-\d{2}-\d{2} · — · `/);
    put(root, `${ARCHIVED}/result.md`, `# BS-1 — result (completed 2026-01-02)\n\n## ${SECTION.criteria}\n\n${CLAIM}\n## ${SECTION.gaps}\n\nNO_KNOWN_GAPS\n`);
    assert.equal((await report(root, 0)).data.outcome, 'completed');
    assert.equal((await runCli(root, ['fold', '1', '--dry-run'])).code, 0);
  });

  test('quoted fences and a Setext heading after a blank line bound structured records', async (t) => {
    const root = makeProject(t, { git: false });
    config(root, { completionRules: [RESPONSES, SUPPORT] });
    put(root, `${ARCHIVED}/task.md`, `${CARD}\n> ~~~md\n> ## ${SECTION.criteria}\n> - C1: Not a record\n> ~~~\n\nOther work\n==========\n- C2: Not an outcome criterion\n`);
    put(root, `${ARCHIVED}/result.md`, result([CLAIM.trimEnd(), '', 'Other', 'checks', '------', '- C2: UNMET | Not in the section', ''].join('\n'), {
      gaps: 'NO_KNOWN_GAPS\n\n> ```md\n> The broken example completed.\n> ```\n\nAppendix\n========\nProse outside the gaps.',
    }));
    const { data } = await report(root, 0);
    assert.deepEqual(data.criteria.map(({ id }) => id), ['C1']);
    assert.deepEqual(data.issues, []);
    assert.equal(data.gaps.state, 'none-claimed');
  });

  test('a list item fence ends before the next criterion even without a closing delimiter', async (t) => {
    const root = makeProject(t);
    config(root);
    put(root, `${ARCHIVED}/task.md`, `${CARD}  \`\`\`text\n  - C9: Sample only\n\n- C2: Retain the report\n`);
    put(root, `${ARCHIVED}/result.md`, result(CLAIM));
    gitAll(root);
    const readiness = await runCli(root, ['readiness', '1', '--json']);
    const { criteria, issues, rules } = JSON.parse(readiness.out);
    assert.deepEqual(criteria.map(({ id, state }) => [id, state]), [['C1', 'SUPPORTED'], ['C2', 'UNKNOWN']]);
    assert.equal(readiness.code, 2, readiness.err);
    assert.deepEqual(issues.map(({ code, id }) => [code, id]), [['missing-response', 'C2']]);
    assert.deepEqual(rules.map(({ state }) => state), ['unknown', 'unknown']);
    const advisory = await runCli(root, ['fold', '1', '--dry-run']);
    assert.equal(advisory.code, 0, advisory.err);
    assert.match(advisory.err, /C2: Retain the report — UNKNOWN/);
    config(root, { completionRules: [RESPONSES, SUPPORT] });
    const before = snapshot(root);
    for (const flags of [[], ['--dry-run']]) {
      const fold = await runCli(root, ['fold', '1', ...flags]);
      assert.equal(fold.code, 1, fold.err);
      assert.equal(fold.out, '');
      assert.match(fold.err, /fold refused by completion rule\(s\) require-criterion-responses, require-supported-criteria/);
      assert.deepEqual(snapshot(root), before);
    }
  });

  test('fence blanking preserves valid plain, quoted and nested fences', () => {
    for (const [label, before, fence, after] of [
      ['plain', [], ['~~~~text', '- C9: Sample', '~~~', '## Outcome criteria', '~~~~'], '- C2: Sibling'],
      ['quoted', [], ['> ```text', '> - C9: Sample', '> ```'], '- C2: Sibling'],
      ['nested', ['- C1: Export a report'], [
        '  1.   ~~~~text', '       - C9: Sample', '', '       ~~~', '       ## Outcome criteria', '       ~~~~',
      ], '- C2: Sibling'],
      ['nested dedent', ['- C1: Export a report'], [
        '  - ```text', '    - C9: Sample',
      ], '  - Sibling of the nested item'],
      ['quoted list dedent', ['> - An example'], ['>   ```text', '>   - C9: Sample'], '> - Quoted sibling'],
      ['quote dedent out of list', ['- An example'], ['  > ```text', '  > - C9: Sample'], '> Separate quote'],
    ]) {
      const lines = [...before, ...fence, after];
      assert.deepEqual(outcomeLines(lines.join('\r\n')), [...before, ...fence.map((s) => ' '.repeat(s.length)), after], label);
    }
  });

  for (const [label, continuation] of [
    ['indented ATX heading inside a list', '  ## Details\n'],
    ['lazy list paragraph continuation before a thematic break', 'Explanation continues without indentation.\n---\n'],
    ['nested item with ATX and Setext headings', '  1. Nested item\n     ## Details\n\n     More detail\n     ===========\n'],
    ['deep nested paragraph resumed after a blank', [
      '  - Nested item', '    - Deeper item', '', '      More detail after the blank.',
      '          Still in the same paragraph.', 'An unindented continuation.', '---', '',
    ].join('\n')],
    ['ordered nested item with wider padding and a lazy continuation', [
      '  1.   Nested item', '', '       Another paragraph of that item.', 'A lazy continuation.', '===', '',
    ].join('\n')],
    ['empty 2. at the nested paragraph indent', '  - Nested paragraph\n    2.\nStill part of the nested paragraph.\n===\n'],
  ]) {
    test(`${label} does not hide criteria or responses`, async (t) => {
      const root = makeProject(t, { git: false });
      config(root);
      put(root, `${ARCHIVED}/task.md`, `${CARD}${continuation}- C2: Preserve a second report\n`);
      put(root, `${ARCHIVED}/result.md`, result(`${CLAIM}${continuation}- C2: UNMET | Second report is missing\n`));
      const advisory = await runCli(root, ['fold', '1', '--dry-run']);
      assert.equal(advisory.code, 0, advisory.err);
      assert.match(advisory.err, /C2: Preserve a second report — UNMET/);
      config(root, { completionRules: [RESPONSES, SUPPORT] });
      const { data } = await report(root, 1);
      assert.deepEqual(data.criteria.map(({ id, state }) => [id, state]), [['C1', 'SUPPORTED'], ['C2', 'UNMET']]);
      assert.ok(data.issues.some(({ code }) => code === 'malformed-record'));
      assert.deepEqual(data.rules.map(({ state }) => state), ['unmet', 'unmet']);
      const fold = await runCli(root, ['fold', '1', '--dry-run']);
      assert.equal(fold.code, 1, fold.err);
      assert.match(fold.err, /refused by completion rule/);
      assert.equal(fold.out, '');
    });
  }

  test('list markers interrupt only the paragraphs they can actually leave', () => {
    const nested = ['- C1: Export a report', '  - Nested paragraph'];
    const lazy = ['Unindented text', '===', '- C2: Preserve a second report'];
    const cases = [
      ['empty bullet adjacent', [...nested, '    +', ...lazy], []],
      ['empty ordered start 1 adjacent', [...nested, '    1.', ...lazy], []],
      ['empty ordered marker adjacent', [...nested, '    2.', ...lazy], []],
      ['empty bullet after blank', [...nested, '', '    +', ...lazy], [4, 5]],
      ['empty ordered marker after blank', [...nested, '', '    2.', ...lazy], [4, 5]],
      ['nonempty bullet interrupts', [...nested, '    + Bulleted', '    ===', ...lazy], []],
      ['nonempty ordered start 1 interrupts', [...nested, '    1. Ordered', '    ===', ...lazy], []],
      ['nonempty ordered start 2 does not interrupt', [...nested, '    2. Text', '    ===', ...lazy], [4, 5]],
      ['nonempty ordered start 2 after blank', [...nested, '', '    2. Ordered', '    ===', ...lazy], []],
      ['empty sibling still opens in the existing list', [...nested, '  -', ...lazy], [3, 4]],
      ['non-1 empty ordered sibling with same delimiter', ['- C1: Export', '  1. Nested', '  2.', ...lazy], [3, 4]],
      ['non-1 empty ordered marker with a different delimiter', ['- C1: Export', '  1. Nested', '  2)', ...lazy], []],
      ['empty marker after an actual block boundary', [...nested, '    ## Details', '    2.', ...lazy], [4, 5]],
      ['top-level paragraph with empty bullet', ['Heading', '+', '===', '- C1: Export a report'], [0, 1, 2]],
      ['top-level paragraph with ordered start 2', ['Heading', '2. Text', '===', '- C1: Export a report'], [0, 1, 2]],
      ['top-level ordered start 1 interrupts', ['Heading', '1. Item', '===', '- C1: Export a report'], []],
      ['top-level Setext after a list and a blank', [...nested, '', ...lazy], [3, 4]],
      ['top-level ATX interrupts a nested paragraph', [...nested, '## Appendix', '- C2: Outside'], [2]],
    ];
    for (const [label, lines, headings] of cases) {
      assert.deepEqual([...outcomeSectionBoundaries(lines)], headings, label);
    }
  });

  test('an adjacent ATX heading outside the list still ends the criteria section', async (t) => {
    const root = makeProject(t, { git: false });
    config(root, { completionRules: [RESPONSES, SUPPORT] });
    put(root, `${ARCHIVED}/task.md`, `${CARD} ## New section\n- C2: Not an outcome criterion\n`);
    put(root, `${ARCHIVED}/result.md`, result(`${CLAIM} ## New section\n- C2: Not a response\n`));
    const { data } = await report(root, 0);
    assert.deepEqual(data.criteria.map(({ id, state }) => [id, state]), [['C1', 'SUPPORTED']]);
    assert.deepEqual(data.rules.map(({ state }) => state), ['met', 'met']);
  });

  test('a top-level Setext heading after a nested list and a blank still ends the gaps section', async (t) => {
    const root = makeProject(t, { git: false });
    config(root, { completionRules: [RESPONSES, SUPPORT] });
    put(root, `${ARCHIVED}/task.md`, CARD);
    put(root, `${ARCHIVED}/result.md`, result(CLAIM, { gaps: [
      '- A limitation', '  - Nested example', '    - Deeper example', '', '      A new paragraph.',
      'A lazy continuation.', '', 'Appendix', '========', 'Text outside gaps.',
    ].join('\n') }));
    const { data } = await report(root, 1);
    assert.deepEqual(data.gaps.entries, [
      '- A limitation', '- Nested example', '- Deeper example', 'A new paragraph.', 'A lazy continuation.',
    ]);
    assert.deepEqual(data.rules.map(({ state }) => state), ['met', 'met']);
  });

  test('a blank response is unknown, but an incomplete populated response is invalid', async (t) => {
    const root = makeProject(t, { git: false });
    config(root);
    put(root, `${ARCHIVED}/task.md`, CARD);
    for (const blank of ['- C1:\n', '- C1: \t\n']) {
      put(root, `${ARCHIVED}/result.md`, result(blank));
      const { data, human } = await report(root, 2);
      assert.deepEqual(data.criteria, [{ id: 'C1', text: 'Export a report', state: 'UNKNOWN', explanation: null }]);
      assert.deepEqual(data.issues.map(({ code }) => code), ['missing-response']);
      assert.match(human, /C1: Export a report — UNKNOWN/);
      assert.equal((await runCli(root, ['fold', '1', '--dry-run'])).code, 0);
    }
    config(root, { completionRules: [RESPONSES] });
    assert.equal((await report(root, 2)).data.rules[0].state, 'unknown');
    assert.match((await runCli(root, ['fold', '1', '--dry-run'])).err, /refused by completion rule/);
    put(root, `${ARCHIVED}/result.md`, result('- C1: SUPPORTED | \n'));
    assert.ok((await report(root, 1)).data.issues.some(({ code }) => code === 'malformed-record'));
  });

  // Directory and file symlinks are not generally available to Windows users without privileges.
  test('completion containment checks leaf and ancestor paths and preserves in-project aliases', { skip: process.platform === 'win32' }, async (t) => {
    const root = makeProject(t);
    const other = makeProject(t, { git: false });
    config(root, { completionRules: [RESPONSES, SUPPORT] });
    put(root, `${ARCHIVED}/task.md`, CARD);
    put(root, 'local-result.md', result(CLAIM));
    put(other, 'dummy.md', 'An isolated dummy fixture.\n');
    gitAll(root);
    const rel = `${ARCHIVED}/result.md`;
    const target = path.join(root, rel);
    const project = { root, cfg: { lang: 'en' } };
    symlinkSync(path.join(root, 'local-result.md'), target);
    assert.equal((await report(root, 0)).data.status, 'supported');
    const localFold = await runCli(root, ['fold', '1', '--dry-run']);
    assert.equal(localFold.code, 0, localFold.err);
    unlinkSync(target);
    symlinkSync(path.join(other, 'dummy.md'), target);
    const unchangedOnRefusal = async (rel) => {
      assert.throws(() => resolveCompletionPath(project, path.join(root, rel)), /must resolve inside the project/);
      const before = snapshot(root);
      for (const args of [['readiness', '1', '--json'], ['fold', '1']]) {
        const refusal = await runCli(root, args);
        assert.equal(refusal.code, 1, refusal.err);
        assert.equal(refusal.out, '');
        assert.match(refusal.err, /must resolve inside the project/);
      }
      assert.deepEqual(snapshot(root), before);
    };
    await unchangedOnRefusal(rel);
    unlinkSync(target);
    put(root, rel, result(CLAIM));
    const task = path.join(root, ARCHIVED, 'task.md');
    unlinkSync(task);
    symlinkSync(path.join(other, 'dummy.md'), task);
    await unchangedOnRefusal(`${ARCHIVED}/task.md`);
    unlinkSync(task);
    put(root, `${ARCHIVED}/task.md`, CARD);
    renameSync(path.join(root, 'docs'), path.join(root, 'local-docs'));
    symlinkSync('local-docs', path.join(root, 'docs'));
    assert.equal((await report(root, 0)).data.status, 'supported');
    unlinkSync(path.join(root, 'docs'));
    symlinkSync(other, path.join(root, 'docs'));
    await unchangedOnRefusal('docs/backlog');
  });

  test('legacy, missing result, and a bare Closed do not establish readiness', async (t) => {
    const root = makeProject(t, { git: false });
    config(root);
    put(root, 'docs/backlog/active/BS-2-live.md', CARD.replace('BS-1', 'BS-2'));
    const live = (await report(root, 2, '2')).data;
    assert.equal(live.outcome, null);
    assert.equal(live.criteria[0].state, 'UNKNOWN');
    put(root, `${ARCHIVED}/task.md`, '# BS-1 · Legacy\n');
    assert.equal((await report(root, 2)).data.outcome, null);
    put(root, `${ARCHIVED}/result.md`, '# BS-1 · Result\n\nClosed.\n');
    assert.equal((await report(root, 2)).data.outcome, null);
    const unnamed = await runCli(root, ['fold', '1']);
    assert.equal(unnamed.code, 1);
    assert.match(unnamed.err, /names no outcome word/);
    put(root, `${ARCHIVED}/result.md`, '# BS-1 · Result\n\nCompleted.\n');
    const legacy = (await report(root, 2)).data;
    assert.equal(legacy.outcome, 'completed');
    assert.deepEqual(legacy.criteria, []);
    assert.equal((await runCli(root, ['fold', '1', '--dry-run'])).code, 0);
    config(root, { completionRules: [RESPONSES] });
    assert.match((await runCli(root, ['fold', '1'])).err, /refused by completion rule.*require-criterion-responses/);
  });

  test('malformed lines, duplicate references and mismatched responses cannot silently pass', async (t) => {
    const root = makeProject(t, { git: false });
    config(root, { completionRules: [RESPONSES] });
    const cases = [
      [CARD, `${CLAIM}${CLAIM}`, 'duplicate-record', 'UNKNOWN'],
      [CARD, `${CLAIM}- C1:\n`, 'duplicate-record', 'UNKNOWN'],
      [CARD, `${CLAIM}* C1: SUPPORTED | Wrong bullet\n`, 'duplicate-record', 'UNKNOWN'],
      [CARD, '- C1: supported | Text\n', 'malformed-record', 'UNKNOWN'],
      [CARD, '- C1: SUPPORTED|Text\n', 'malformed-record', 'UNKNOWN'],
      [CARD, '- C1: SUPPORTED | \n', 'malformed-record', 'UNKNOWN'],
      [CARD, `${CLAIM}- C2: SUPPORTED | Extra\n`, 'unmatched-response', 'SUPPORTED'],
      [CARD, `${CLAIM}## ${SECTION.criteria}\n${CLAIM}`, 'duplicate-section', 'UNKNOWN'],
      [`${CARD}## ${SECTION.criteria}\n- C2: Another\n`, CLAIM, 'duplicate-section', undefined],
      [`${CARD}- C1: Duplicate\n`, CLAIM, 'duplicate-record', undefined],
      [CARD.replace('C1', 'C01'), CLAIM, 'malformed-record', undefined],
    ];
    for (const [task, response, issue, state] of cases) {
      put(root, `${ARCHIVED}/task.md`, task);
      put(root, `${ARCHIVED}/result.md`, result(response));
      const { data } = await report(root, 1);
      assert.ok(data.issues.some(({ code, line }) => code === issue && line > 0), JSON.stringify(data));
      assert.equal(data.criteria[0]?.state, state);
      assert.equal(data.rules[0].state, 'unmet');
      const folded = await runCli(root, ['fold', '1', '--dry-run']);
      assert.equal(folded.code, 1, folded.err);
      assert.equal(folded.out, '');
    }
  });

  test('gap claims and missing responses remain distinct; gaps do not activate a blocking rule', async (t) => {
    const root = makeProject(t, { git: false });
    config(root, { completionRules: [RESPONSES, SUPPORT] });
    put(root, `${ARCHIVED}/task.md`, CARD);
    for (const gaps of ['NO_KNOWN_GAPS\n- A limit', ' NO_KNOWN_GAPS', 'NO_KNOWN_GAPS\nNO_KNOWN_GAPS', `## ${SECTION.gaps}\nNO_KNOWN_GAPS`]) {
      put(root, `${ARCHIVED}/result.md`, result(CLAIM, { gaps }));
      assert.equal((await report(root, 1)).data.gaps.state, 'invalid');
      assert.equal((await runCli(root, ['fold', '1', '--dry-run'])).code, 0);
    }
    put(root, `${ARCHIVED}/result.md`, result('', { gaps: '```text\nNO_KNOWN_GAPS\n```' }));
    const { data } = await report(root, 2);
    assert.equal(data.criteria[0].state, 'UNKNOWN');
    assert.equal(data.gaps.state, 'unknown');
    const fold = await runCli(root, ['fold', '1', '--dry-run']);
    assert.equal(fold.code, 1);
    assert.match(fold.err, /require-criterion-responses, require-supported-criteria/);
  });

  test('rejected, merged and actual historical bulk fold do not apply completion rules', async (t) => {
    const root = makeProject(t);
    config(root, { completionRules: [RESPONSES, SUPPORT] });
    put(root, `${ARCHIVED}/task.md`, CARD);
    for (const outcome of ['Rejected', renderOutcome('merged', 'BS-2', 'ru')]) {
      put(root, `${ARCHIVED}/result.md`, result('- malformed\n', { outcome }));
      const { data } = await report(root, 2);
      assert.equal(data.status, 'not-applicable');
      assert.ok(data.rules.every(({ state }) => state === 'not-applicable'));
      assert.equal((await runCli(root, ['fold', '1', '--dry-run'])).code, 0);
    }
    put(root, `${ARCHIVED}/result.md`, result(UNMET));
    gitAll(root, 'historical archive');
    for (const flags of [['--dry-run'], ['--older-than', '2099-01-01', '--embed-missing', '--dry-run'], []]) {
      const bulk = await runCli(root, ['fold', ...flags]);
      assert.equal(bulk.code, 0, bulk.err);
      assert.doesNotMatch(bulk.err, /completion rule/);
    }
    assert.match(read(root, LOG), /BS-1-example.*completed.*`[0-9a-f]{10}`/);
  });

  test('invalid completionRules refuses before a report or fold, and explicit [] keeps existing guards', async (t) => {
    const root = makeProject(t);
    put(root, `${ARCHIVED}/task.md`, CARD);
    put(root, `${ARCHIVED}/result.md`, result(CLAIM));
    gitAll(root);
    for (const value of [null, true, RESPONSES, {}, ['unknown'], [RESPONSES, RESPONSES], [1]]) {
      config(root, { completionRules: value });
      const before = snapshot(root);
      for (const args of [['readiness', '1', '--json'], ['fold', '1']]) {
        const refusal = await runCli(root, args);
        assert.equal(refusal.code, 1);
        assert.equal(refusal.out, '');
        assert.match(refusal.err, /backslop\.json: completionRules must be an array of distinct rule names/);
      }
      assert.deepEqual(snapshot(root), before);
    }
    config(root, { completionRules: [] });
    put(root, `${ARCHIVED}/result.md`, result('- [TODO: fill result]'));
    assert.match((await runCli(root, ['fold', '1'])).err, /still a stub/);
    put(root, `${ARCHIVED}/result.md`, result(UNMET));
    put(root, `${ARCHIVED}/attachment.txt`, 'Not in HEAD');
    const attached = await runCli(root, ['fold', '1']);
    assert.equal(attached.code, 1);
    assert.equal(attached.out, '');
    assert.match(attached.err, /attachments are not saved in git history/);
  });

  test('readiness help gives the exact invocation and exits; invalid selectors emit no JSON', async (t) => {
    const root = makeProject(t, { git: false });
    config(root);
    const help = await runCli(root, ['readiness', '--help']);
    assert.equal(help.code, 0);
    assert.match(help.out, /readiness <N> \[--json\].*\n +exit 0 recorded support, 1 issues or refusal, 2 unknown or not applicable/);
    for (const args of [['--json'], ['bogus', '--json'], ['10', '--json'], ['1', '2', '--json']]) {
      const r = await runCli(root, ['readiness', ...args]);
      assert.equal(r.code, 1);
      assert.equal(r.out, '');
      assert.match(r.err, /^✖ /);
    }
  });

  test('readiness result fixtures retain the criteria and gaps sections', () => {
    assert.match(result(CLAIM), /## Outcome criteria/);
    assert.match(result(CLAIM), /## Unresolved gaps/);
  });
});

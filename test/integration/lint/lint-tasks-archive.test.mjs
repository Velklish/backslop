import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadProject } from '../../../dist/lib/config.js';
import { lintProject } from '../../../dist/lib/lint.js';
import { cleanup, cloneProject, gitAll, makeProject, put, putLinked, read, runGit as run } from '../../support/project.mjs';
import { runCli } from '../../support/cli.mjs';
import { FIELD, SECTION, KILLED, escapeRe, ru, ruCard, ruExpand, ruOutcome, ruOutcomeWord, ruRe, ruResult, ruResultHeading, resultTemplateParagraphs } from '../../support/i18n.mjs';
import { msg } from '../../../dist/lib/i18n.js';
import { formatCost } from '../../../dist/lib/tasks.js';

const AREA = '[x](../../reference/README.md)';
const DEFERRED_BODY = '- **Reason:** no runner\n- **Return condition:** a runner appears';
const ONE = 'One concept, one name.';
const closed = (id, date = '2026-08-01') => ruResult(id, date, `${ruOutcome('completed')}.`);
const STAMP = ruResult('BS-4', '2026-08-01').split('\n\n')[1].trim();
const findingLine = (id) => ru('Finding discovered while working on {id}.', { id });
const EVIDENCE_STUB = ru('Evidence: [TODO: file path or command output]');
const errLine = (file, en, params) => `${file}: ${ru(en, params)}`;
const errSrc = (file, en, params) => `${escapeRe(`${file}: `)}${ruRe(en, params).source}`;
const errRe = (file, en, params) => new RegExp(errSrc(file, en, params));
const noErrorsRe = (count) => ruRe('lint: no errors{tail}', count === undefined ? {} : { tail: ru(', warnings {warnings}', { warnings: count }) });

const BROKEN = 'broken link {href} (line {line})';
const JOURNAL_MISS = 'link {href} points at a journal line that does not exist — anchor “{anchor}” belongs to no entry (line {line})';
const HEAD_NAMES = 'heading names {heading}, but filename names {id}';
const TODO_LINE = 'line {line}: the [TODO] placeholder remains';
const MINOR_NO_COST = 'minor entry has no “{label}” field: critical, major or minor; a hypothesis carries “(hypothesis)”';
const NO_AREA = 'has no “{label}” field naming the reference section this task belongs to';
const AREA_EMPTY = '“{label}” is empty: name the reference section';
const AREA_INCOMPLETE = '“{label}” is incomplete: the [TODO] placeholder from new remains';
const NO_ORDER = 'queue task has no “{field}” field — queue position is not set';
const DUP_FIELD = 'field “{field}” occurs more than once on lines {lines}';
const SECTION_INCOMPLETE = '“{section}” section is incomplete: [TODO] remains';
const DEFERRED_MISSING = 'deferred task has no “## {section}” section with a reason and return condition';
const FINDING_PARENT = 'finding {id} sits in triage/ while task {parentId} is closed — triage it';
const ORDER_OUTSIDE = 'card in {status}/ has “{field}” — only a queue/ card has it; delete the line';
const PREV_IN_QUEUE = 'queue/ card has “{field}” — the place it left queue/ with, dropped on entering; delete the line';
const PARENT_NUMBER = '“{field}” names {named}, but the file name has the number {number} — fix the field or the file name';
const REACH = 'reachability of journal revisions from HEAD was not checked: {why}';
const NO_OUTCOME = 'result.md names no outcome word — completed, rejected, or merged into {prefix}-N — in its first paragraph or heading: a bare “Closed” or an “Outcome:” marker is not an outcome, folding would read either as “completed”, and with no word at all it would write “—”';
const OUTLIVES = 'documentation outlives the task record; write the contract, the rationale, or the measurement itself with its version and date';
const TASK_ID = `line {line}: task id {token} — ${OUTLIVES}`;
const TRACKER_LINK = `line {line}: tracker link {token} — ${OUTLIVES}`;
const TRACKER_URL = `line {line}: tracker URL {token} into this repository — ${OUTLIVES}`;

function seedGreen(root) {
  put(root, 'docs/README.md', [
    read(root, 'docs/README.md').trimEnd(),
    '| [adr/adr-001-process.md](adr/adr-001-process.md) | process | Accepted |',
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
}

const LOG_GREEN = [
  '# Journal of closed tasks',
  '',
  'One line per task.',
  '',
  `- <a id="bs-5"></a>\`BS-5-folded\` · 2026-08-02 · ${ruOutcomeWord('completed')} · \`abcdef1234\` · Folded`,
  '',
].join('\n');

function seedLog(root) {
  put(root, 'docs/archive/LOG.md', LOG_GREEN);
  put(root, 'ROADMAP.md', '# Roadmap\n\nClosed [BS-5](docs/archive/LOG.md#bs-5).\n');
}

const problems = (root) => lintProject(loadProject(root)).errors.map((p) => `${p.file}: ${p.msg}`);
const warnings = (root) => lintProject(loadProject(root)).warnings
  .filter((p) => !p.file.endsWith('docs/archive/BS-4-e'))
  .map((p) => `${p.file}: ${p.msg}`);

describe('Lint tasks and archive', { concurrency: 3 }, () => {
  let baseDir;
  before((t) => {
    baseDir = makeProject(t, { lang: 'ru' });
    seedGreen(baseDir);
  });
  after(() => cleanup(baseDir));

  function probe(name, mutate, expect, opts = {}) {
    test(`lint: ${name}`, opts, (t) => {
      const root = cloneProject(t, baseDir);
      mutate(root);
      const found = problems(root);
      if (!expect) assert.deepEqual(found, []);
      else assert.ok(found.some((p) => expect.test(p)), `expected /${expect.source}/, found: ${found.join(' | ') || 'nothing'}`);
    });
  }

  probe('2. the heading does not match the name', (root) => put(root, 'docs/backlog/triage/BS-9-x.md', '# BS-8 · Not that one\n'), ruRe(HEAD_NAMES, { heading: 'BS-8' }));
  probe('2. the heading is not in the form', (root) => put(root, 'docs/backlog/triage/BS-9-x.md', 'No heading\n'), ruRe('first line is not “# {id} · Title”'));
  probe('2. a finding without a parent', (root) => put(root, 'docs/backlog/triage/BS-7.1-x.md', '# BS-7.1 · Orphan\n'), ruRe('finding {id} has no parent {parent}', { parent: 'BS-7' }));
  probe('2. a foreign file in a status directory', (root) => put(root, 'docs/backlog/queue/notes.md', '# notes\n'), ruRe('name does not match {prefix}-N[.k]-<slug>.md', { prefix: 'BS' }));
  probe('4. minor without a cost', (root) => put(root, 'docs/backlog/minor/BS-1.1-m.md', ruCard('BS-1.1', 'M', { parent: 'BS-1' })), ruRe(MINOR_NO_COST, { label: FIELD.cost }));
  probe('4. the cost is unreadable', (root) => put(root, 'docs/backlog/minor/BS-1.1-m.md', ruCard('BS-1.1', 'M', { cost: 'expensive' })), ruRe('“{label}” is unreadable: critical, major or minor; a hypothesis is “major (hypothesis)”', { label: FIELD.cost }));
  probe('4. major in minor without a hypothesis', (root) => put(root, 'docs/backlog/minor/BS-1.1-m.md', ruCard('BS-1.1', 'M', { cost: 'major' })), ruRe('“{label}” {level} without the “hypothesis” mark: with evidence such a finding is fixed now, not queued for a batch — fix it or {cli} mv N.k triage', { label: FIELD.cost, level: 'major' }));
  probe('4. the cost is repeated', (root) => put(root, 'docs/backlog/minor/BS-1.1-m.md', `${ruCard('BS-1.1', 'M', { cost: 'minor' })}- **${FIELD.cost}:** minor\n`), ruRe(DUP_FIELD, { field: FIELD.cost }));
  probe('5. a foreign file in the minor/ of a batch', (root) => put(root, 'docs/archive/BS-4-e/minor/notes.md', '# notes\n'), errRe('archive/BS-4-e/minor/notes.md', 'minor/ of a batch holds only entry files {prefix}-N[.k]-<slug>.md', { prefix: 'BS' }));
  probe('5. a directory in the minor/ of a batch', (root) => mkdirSync(path.join(root, 'docs/archive/BS-4-e/minor/BS-4.9-x.md'), { recursive: true }), errRe('archive/BS-4-e/minor/BS-4.9-x.md', 'minor/ of a batch holds only entry files {prefix}-N[.k]-<slug>.md', { prefix: 'BS' }));
  probe('2. an entry in the minor/ of a batch with a foreign heading', (root) => put(root, 'docs/archive/BS-4-e/minor/BS-4.1-m.md', '# BS-4.2 · Not that one\n'), errRe('archive/BS-4-e/minor/BS-4.1-m.md', HEAD_NAMES, { heading: 'BS-4.2' }));
  // The second door into minor/ is closed from the same side as new --minor:
  // the Evidence section is required.
  const MINOR_NO_EVIDENCE = 'minor entry has no “## {heading}” section or it is empty: the entry goes to a batch without review — write the evidence: a path with a line, a command with its output and exit code, or a measurement with a number';
  probe('4. minor without an Evidence section', (root) => put(root, 'docs/backlog/minor/BS-1.1-m.md', ruCard('BS-1.1', 'M', { cost: 'minor' }, [['context', 'history']])), errRe('BS-1.1-m.md', MINOR_NO_EVIDENCE, { heading: SECTION.evidence }));
  probe('4. minor with an empty Evidence', (root) => put(root, 'docs/backlog/minor/BS-1.1-m.md', `${ruCard('BS-1.1', 'M', { cost: 'minor' })}\n## ${SECTION.evidence}\n\n## ${SECTION.context}\n\nhistory\n`), errRe('BS-1.1-m.md', MINOR_NO_EVIDENCE, { heading: SECTION.evidence }));
  probe('4. Evidence in minor/ as a stub', (root) => put(root, 'docs/backlog/minor/BS-1.1-m.md', ruCard('BS-1.1', 'M', { cost: 'minor' }, [['evidence', `${findingLine('BS-1')}\n${EVIDENCE_STUB}`]])), errRe('BS-1.1-m.md', SECTION_INCOMPLETE, { section: SECTION.evidence, of: 'evidence' }));
  probe('4. a stub outside Area in minor/', (root) => put(root, 'docs/backlog/minor/BS-1.1-m.md', ruCard('BS-1.1', 'M', { cost: 'minor' }, [['evidence', 'Evidence: [TODO: path]']])), errRe('BS-1.1-m.md', TODO_LINE, { line: 7 }));
  probe('4. a queue without an order', (root) => put(root, 'docs/backlog/queue/BS-1-a.md', ruCard('BS-1', 'A')), ruRe(NO_ORDER, { field: FIELD.order }));
  probe('4. the order is not a number', (root) => put(root, 'docs/backlog/queue/BS-1-a.md', ruCard('BS-1', 'A', { order: 'high' })), ruRe('“{field}” is not an integer', { field: FIELD.order }));
  probe('4. two queue files with one order', (root) => put(root, 'docs/backlog/queue/BS-5-f.md', ruCard('BS-5', 'E', { order: 10 })), errRe('BS-5-f.md', '“{field}” {rank} is already used by {first} — reorder with {cli} mv N queue --top | --after M', { field: FIELD.order, rank: 10, first: 'docs/backlog/queue/BS-1-a.md' }));
  probe('4. a duplicate field in one file with RU/EN aliases', (root) => put(root, 'docs/backlog/queue/BS-1-a.md', `${ruCard('BS-1', 'A', { order: 10 })}- **Order:** 20\n`), errRe('BS-1-a.md', DUP_FIELD, { field: FIELD.order, lines: '3, 4' }));
  probe('4. the Previous order in the queue does not replace the Order', (root) => put(root, 'docs/backlog/queue/BS-1-a.md', ruCard('BS-1', 'A', { previousOrder: 10, area: AREA })), errRe('BS-1-a.md', NO_ORDER, { field: FIELD.order }));
  probe('4. a duplicate Previous order with RU/EN aliases', (root) => put(root, 'docs/backlog/active/BS-2-b.md', `${ruCard('BS-2', 'B', { area: AREA, taken: '2026-09-01', previousOrder: 20 })}- **Previous order:** 30\n`), errRe('BS-2-b.md', DUP_FIELD, { field: FIELD.previousOrder, lines: '5, 6' }));
  probe('4. a triaged task without an Area', (root) => put(root, 'docs/backlog/queue/BS-1-a.md', ruCard('BS-1', 'A', { order: 10 })), errRe('BS-1-a.md', NO_AREA, { label: FIELD.area }));
  probe('4. the Area is empty', (root) => put(root, 'docs/backlog/active/BS-2-b.md', ruCard('BS-2', 'B', { area: '', taken: '2026-09-01' })), errRe('BS-2-b.md', AREA_EMPTY, { label: FIELD.area }));
  probe('4. in progress without a date', (root) => put(root, 'docs/backlog/active/BS-2-b.md', ruCard('BS-2', 'B')), ruRe('active task has no “{field}: YYYY-MM-DD” date', { field: FIELD.taken }));
  probe('4. deferred without a section', (root) => put(root, 'docs/backlog/deferred/BS-3-c.md', ruCard('BS-3', 'C')), ruRe(DEFERRED_MISSING, { section: SECTION.deferred }));
  probe('4. deferred with [TODO]', (root) => put(root, 'docs/backlog/deferred/BS-3-c.md', ruCard('BS-3', 'C', {}, [['deferred', '- **Reason:** [TODO]']])), ruRe(SECTION_INCOMPLETE, { section: SECTION.deferred }));
  probe('4. a second Deferred section', (root) => put(root, 'docs/backlog/deferred/BS-3-c.md', ruCard('BS-3', 'C', { area: AREA }, [['deferred', '- **Reason:** done\n- **Return condition:** done'], ['deferred', '- **Reason:** second\n- **Return condition:** second']])), ruRe('“{section}” section occurs {sections} times — keep one', { section: SECTION.deferred, sections: 2 }));
  probe('4. a stub in any backlog file', (root) => put(root, 'docs/backlog/queue/BS-5-todo.md', '# BS-5 · Stub\n\n- [TODO]\n'), errRe('docs/backlog/queue/BS-5-todo.md', TODO_LINE, { line: 3 }));
  probe('4. the canonical evidence of a finding', (root) => put(root, 'docs/backlog/queue/BS-5-finding.md', `# BS-5 · Finding\n\n${findingLine('BS-1')}\n${EVIDENCE_STUB}\n${ru('Quote a file inside a “<!-- quote:path --> … <!-- /quote -->” block rather than by line number: numbers drift silently, the block is guarded by lint. If unverified, state it as an assumption.')}\n`), errRe('BS-5-finding.md', TODO_LINE, { line: 4 }));
  probe('4. a field with a colon outside the bold', (root) => put(root, 'docs/backlog/queue/BS-6-reason.md', '# BS-6 · Reason\n\n- **Reason**: [TODO]\n'), errRe('BS-6-reason.md', TODO_LINE, { line: 3 }));
  test('lint: 4. a placeholder value after a field name that starts with [TODO is a placeholder', (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'docs/backlog/queue/BS-6-name.md', '# BS-6 · Name\n\n- [TODO] note: [TODO: step]\n- [TODO]: [TODO]\n');
    assert.deepEqual(problems(root).filter((p) => ruRe(TODO_LINE).test(p)), [
      errLine('docs/backlog/queue/BS-6-name.md', TODO_LINE, { line: 3 }),
      errLine('docs/backlog/queue/BS-6-name.md', TODO_LINE, { line: 4 }),
    ]);
  });
  probe('4. placeholder in a numbered item', (root) => put(root, 'docs/backlog/queue/BS-5-num.md', '# BS-5 · N\n\n1. [TODO]\n2) [TODO: command]\n'), errRe('BS-5-num.md', TODO_LINE, { line: 4 }));
  probe('4. placeholder in a task-list box', (root) => put(root, 'docs/backlog/queue/BS-5-box.md', '# BS-5 · B\n\n- [ ] [TODO]\n'), errRe('BS-5-box.md', TODO_LINE, { line: 3 }));
  probe('4. placeholder in a checked task-list box', (root) => put(root, 'docs/backlog/queue/BS-5-done.md', '# BS-5 · D\n\n- [x] [TODO: step]\n'), errRe('BS-5-done.md', TODO_LINE, { line: 3 }));
  probe('4. placeholder in a table cell', (root) => put(root, 'docs/backlog/queue/BS-5-table.md', '# BS-5 · T\n\n| a | b |\n|---|---|\n| done | [TODO] |\n'), errRe('BS-5-table.md', TODO_LINE, { line: 5 }));

  // The rank kept by leaving the queue: these directories have no Order field and need none.
  probe('4. the Previous order outside queue/ does not redden the fields gate', (root) => {
    put(root, 'docs/backlog/active/BS-2-b.md', ruCard('BS-2', 'B', { area: AREA, taken: '2026-09-01', previousOrder: 20 }));
    put(root, 'docs/backlog/deferred/BS-3-c.md', ruCard('BS-3', 'C', { area: AREA, previousOrder: 30 }, [['deferred', DEFERRED_BODY]]));
  });

  probe('4. text about TODO inside a filled value does not redden the backlog', (root) => put(root, 'docs/backlog/queue/BS-1-a.md', `${ruCard('BS-1', 'A', { order: 10, area: 'filled in; the [TODO] check must not search a substring' })}\n| a | b |\n|---|---|\n| filled in; [TODO] inside | 1. [TODO] in the text |\n`));
  probe('4. a section heading inside a fenced example is not a duplicate', (root) => put(root, 'docs/backlog/deferred/BS-3-c.md', `${ruCard('BS-3', 'C', { area: AREA }, [['deferred', DEFERRED_BODY]])}\n\`\`\`markdown\n## ${SECTION.deferred}\n- **Reason:** example\n\`\`\`\n`));

  probe('4. a fenced-only section heading does not replace the section', (root) => put(root, 'docs/backlog/deferred/BS-3-c.md', `${ruCard('BS-3', 'C', { area: AREA })}\n\`\`\`markdown\n## ${SECTION.deferred}\n- **Reason:** example\n\`\`\`\n`), ruRe(DEFERRED_MISSING, { section: SECTION.deferred }));
  probe('5. an archive without result.md', (root) => rmSync(path.join(root, 'docs/archive/BS-4-e/result.md')), ruRe('result.md with the closing date is missing'));
  probe('5. the result is not finished', (root) => put(root, 'docs/archive/BS-4-e/result.md', `${ruResultHeading('BS-4')}\n\n${STAMP} [TODO: outcome]\n`), ruRe('result is incomplete: [TODO] remains'));
  // The line scan of docs/backlog/** does not count a template line as a stub; a probe on a bare
  // `- [TODO]` would not tell a working gate from an idle one.
  for (const lang of ['ru', 'en']) {
    const paragraphs = resultTemplateParagraphs(lang);
    assert.ok(paragraphs.length > 0 && paragraphs.every((p) => p.includes('[TODO')), `the result.md template (${lang}) has no stubs — the probe would be idle`);
    paragraphs.forEach((p, i) => {
      probe(`5. paragraph ${i + 1} of the result.md template (${lang}) is the only stub`, (root) => put(root, 'docs/archive/BS-4-e/result.md', `${ruResultHeading('BS-4')}\n\n${p}\n`), errRe('BS-4-e/result.md', 'result is incomplete: [TODO] remains'));
    });
  }
  probe('5. a stub shown in code is a story about it, not the stub itself', (root) => put(root, 'docs/archive/BS-4-e/result.md', [
    ruResultHeading('BS-4'), '',
    `${STAMP} ${ruOutcome('completed')}: the gate used to redden on \`[TODO: outcome]\` in prose, while \`\`[TODO\`\` in a code span is an example.`, '',
    '```', `${STAMP} [TODO: outcome]`, '```', '',
  ].join('\n')));
  // An outcome is a vocabulary word: the fold would read a bare “Closed” as completed, and a
  // rejection would turn into a completion.
  for (const [label, first] of [
    ['a bare “done”', ruExpand(`${STAMP} {Done}.`)],
    ['a refusal noun', ruExpand(`${STAMP} {Refusal}: moot.`)],
    ['a duplicate', ruExpand(`${STAMP} {Duplicate} BS-2.`)],
    ['merged into a branch', ruExpand(`${STAMP} {Merged.1} {into} main.`)],
    ['English “done”', '**Closed 2026-08-01.** Done.'],
  ]) {
    probe(`5. the first paragraph of result.md without an outcome word: ${label}`, (root) => put(root, 'docs/archive/BS-4-e/result.md', `${ruResultHeading('BS-4')}\n\n${first}\n\n${ruExpand(`**${SECTION.verification}.** {Rejected.0} a hypothesis about the cache.`)}\n`),
      errRe('archive/BS-4-e', NO_OUTCOME, { prefix: 'BS' }));
  }
  test('lint: 5. a vocabulary outcome word in the first paragraph or heading — any outcome and both languages', (t) => {
    const root = cloneProject(t, baseDir);
    for (const first of ['**{Closed.0} 2026-08-01.** {Completed.0}.', '**{Closed.0} 2026-08-01.** {Rejected.0}: moot.', '**{Closed.0} 2026-08-01.** {Rejected.4}.', '**{Closed.0} 2026-08-01.** {Merged.0} {into} BS-2.', '**Closed 2026-08-01.** Completed.', '**Closed 2026-08-01.** Rejected.', '**Closed 2026-08-01.** Merged into BS-2.']) {
      put(root, 'docs/archive/BS-4-e/result.md', `${ruResultHeading('BS-4')}\n\n${ruExpand(first)}\n`);
      assert.deepEqual(problems(root), [], first);
    }
    // The outcome in the heading of an old archive is read by the fold — the gate reads it too.
    for (const heading of ['# BS-4 — {result} ({rejected.4} 2026-08-13)', '# BS-4 — {result}: {rejected.0}']) {
      put(root, 'docs/archive/BS-4-e/result.md', `${ruExpand(heading)}\n\nA defect description without an outcome word.\n`);
      assert.deepEqual(problems(root), [], heading);
    }
  });
  probe('5. an archive directory not matching the pattern', (root) => put(root, 'docs/archive/old-stuff/task.md', '# x\n'), errRe('old-stuff', 'name does not match {prefix}-N[.k]-<slug>', { prefix: 'BS' }));
  probe('6. a number mentioned without a file in docs', (root) => put(root, 'docs/backlog/queue/BS-1-a.md', `${read(root, 'docs/backlog/queue/BS-1-a.md')}\nWe will do it in BS-99.\n`), ruRe('mentions {id}, but no task file exists in statuses or archive', { id: 'BS-99' }));
  probe('6. a number mentioned inside a code block is an example, not a reference', (root) => put(root, 'docs/archive/BS-4-e/task.md', `${read(root, 'docs/archive/BS-4-e/task.md')}\n` + 'Sample output:\n\n```\n  10  BS-77 · Example\n```\n\nAnd in prose `BS-4` is a link.\n'));
  test('lint: a finding under a closed parent stays a warning for the approver', async (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'docs/archive/BS-2-b/task.md', ruCard('BS-2', 'B'));
    put(root, 'docs/archive/BS-2-b/result.md', closed('BS-2'));
    put(root, 'docs/archive/BS-007-old/task.md', ruCard('BS-007', 'Old'));
    put(root, 'docs/archive/BS-007-old/result.md', closed('BS-007'));
    put(root, 'docs/backlog/triage/BS-007.1-x.md', ruCard('BS-007.1', 'Finding'));
    rmSync(path.join(root, 'docs/backlog/active/BS-2-b.md'));
    assert.deepEqual(problems(root), []);
    const notes = warnings(root);
    assert.ok(notes.some((w) => errRe('BS-007.1-x.md', FINDING_PARENT, { id: 'BS-007.1', parentId: 'BS-007' }).test(w)), notes.join(' | '));
    assert.ok(notes.some((w) => errRe('BS-2.1-d.md', FINDING_PARENT, { id: 'BS-2.1', parentId: 'BS-2' }).test(w)), notes.join(' | '));
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, ruRe(FINDING_PARENT));
  });

  test('lint: gate 9 takes no evidence from Parent — a triage finding under an archived N.M with N open gets no warning', async (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'docs/archive/BS-1.1-g/task.md', ruCard('BS-1.1', 'G'));
    put(root, 'docs/archive/BS-1.1-g/result.md', closed('BS-1.1'));
    put(root, 'docs/backlog/triage/BS-1.2-h.md', `${ruCard('BS-1.2', 'H', { parent: 'BS-1.1' })}\n${findingLine('BS-1.1')}\n`);
    assert.deepEqual(problems(root), []);
    const notes = warnings(root);
    assert.ok(!notes.some((w) => /BS-1\.2/.test(w)), notes.join(' | '));
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 0, r.err);
    assert.doesNotMatch(r.err, /BS-1\.2/);
  });

  test('lint: 9. a Parent field that names another number than the file name is a warning', async (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'docs/backlog/triage/BS-2.1-d.md', `${ruCard('BS-2.1', 'D', { parent: 'BS-3' })}\n${findingLine('BS-2')}\n`);
    put(root, 'docs/backlog/triage/BS-2.2-e.md', ruCard('BS-2.2', 'E', { parent: 'BS-2.1' }));
    put(root, 'docs/backlog/triage/BS-2.3-f.md', ruCard('BS-2.3', 'F', { parent: 'BS-002' }));
    put(root, 'docs/backlog/triage/BS-2.4-g.md', ruCard('BS-2.4', 'G', { parent: 'BS-4.1' }));
    assert.deepEqual(problems(root), []);
    const found = warnings(root);
    assert.ok(found.some((w) => errRe('BS-2.1-d.md', PARENT_NUMBER, { field: FIELD.parent, named: 'BS-3', number: 'BS-2' }).test(w)), found.join(' | '));
    assert.ok(found.some((w) => errRe('BS-2.4-g.md', PARENT_NUMBER, { field: FIELD.parent, named: 'BS-4.1', number: 'BS-2' }).test(w)), found.join(' | '));
    assert.equal(found.filter((w) => ruRe(PARENT_NUMBER).test(w)).length, 2, found.join(' | '));
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, ruRe(PARENT_NUMBER));
  });

  test('lint: 4. an Order outside queue/ and a Previous order inside it are warnings', async (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'docs/backlog/active/BS-2-b.md', ruCard('BS-2', 'B', { area: AREA, taken: '2026-09-01', order: 30 }));
    put(root, 'docs/backlog/deferred/BS-3-c.md', ruCard('BS-3', 'C', { area: AREA, previousOrder: 20 }, [['deferred', DEFERRED_BODY]]));
    put(root, 'docs/backlog/queue/BS-1-a.md', ruCard('BS-1', 'A', { order: 10, previousOrder: 5, area: AREA }));
    assert.deepEqual(problems(root), []);
    const found = warnings(root);
    assert.ok(found.some((w) => errRe('BS-2-b.md', ORDER_OUTSIDE, { status: 'active', field: FIELD.order }).test(w)), found.join(' | '));
    assert.ok(found.some((w) => errRe('BS-1-a.md', PREV_IN_QUEUE, { field: FIELD.previousOrder }).test(w)), found.join(' | '));
    assert.equal(found.length, 2, found.join(' | '));
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, ruRe(ORDER_OUTSIDE));
  });

  test('lint: 4. mv leaves no stray Order or Previous order: a round trip out of queue/ and back is silent', async (t) => {
    const root = cloneProject(t, baseDir);
    assert.equal((await runCli(root, ['mv', '1', 'active'])).code, 0);
    assert.match(read(root, 'docs/backlog/active/BS-1-a.md'), new RegExp(`\\*\\*${FIELD.previousOrder}:\\*\\* 10`));
    assert.deepEqual(warnings(root), []);
    assert.equal((await runCli(root, ['mv', '1', 'triage'])).code, 0);
    assert.deepEqual(warnings(root), []);
    assert.equal((await runCli(root, ['mv', '1', 'queue', '--restore'])).code, 0);
    assert.deepEqual(warnings(root), []);
    assert.equal((await runCli(root, ['mv', '1', 'deferred'])).code, 0);
    assert.equal((await runCli(root, ['mv', '1', 'queue'])).code, 0);
    assert.deepEqual(warnings(root), []);
  });

  test('lint: an empty or unfilled Area in minor/ is a warning, not an error', async (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'docs/backlog/minor/BS-1.1-m.md', ruCard('BS-1.1', 'M', { area: '', cost: 'minor' }, [['evidence', 'lib/a.js:1']]));
    put(root, 'docs/backlog/minor/BS-1.2-n.md', ruCard('BS-1.2', 'N', { cost: formatCost('major', true) }, [['evidence', 'presumably leaking']]));
    put(root, 'docs/backlog/minor/BS-1.3-o.md', `${ruCard('BS-1.3', 'O', { area: AREA, cost: 'critical (hypothesis)' })}\n## Evidence\n\npresumably leaks\n`);
    put(root, 'docs/backlog/minor/BS-1.4-p.md', ruCard('BS-1.4', 'P', { area: '[TODO: section](../../reference/README.md)', cost: 'minor' }, [['evidence', 'lib/b.js:2']]));
    assert.deepEqual(problems(root), []);
    const notes = warnings(root);
    assert.ok(notes.some((w) => errRe('BS-1.4-p.md', AREA_INCOMPLETE, { label: FIELD.area }).test(w)), notes.join(' | '));
    assert.ok(notes.some((w) => errRe('BS-1.1-m.md', AREA_EMPTY, { label: FIELD.area }).test(w)), notes.join(' | '));
    assert.ok(notes.some((w) => errRe('BS-1.2-n.md', NO_AREA, { label: FIELD.area }).test(w)), notes.join(' | '));
    assert.ok(!notes.some((w) => /BS-1\.3-o\.md/.test(w)), notes.join(' | '));
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, noErrorsRe(4));
  });

  test('lint: an entry closed as a batch is known to mentions and is not an orphan', (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'docs/archive/BS-4-e/minor/BS-4.2-m.md', ruCard('BS-4.2', 'Closed as a batch', { cost: 'minor' }));
    put(root, 'docs/archive/BS-4-e/task.md', `${read(root, 'docs/archive/BS-4-e/task.md')}\n${ruExpand('See BS-4.2 — {closed.0} {batch} BS-4.\n')}`);
    assert.deepEqual(problems(root), []);
    assert.deepEqual(warnings(root), []);
  });

  probe('a number with leading zeros — the file form is kept, the comparison is numeric', (root) => {
    put(root, 'docs/archive/BS-007-old/task.md', ruCard('BS-007', 'Old'));
    put(root, 'docs/archive/BS-007-old/result.md', closed('BS-007'));
    put(root, 'docs/backlog/queue/BS-1-a.md', `${read(root, 'docs/backlog/queue/BS-1-a.md')}\nDone in BS-007, which is also BS-7.\n`);
  });
  probe('2. a number is taken twice in different spellings', (root) => put(root, 'docs/backlog/triage/BS-004-e2.md', '# BS-004 · Duplicate\n'), ruRe('number {id} is already used by {rel}', { id: 'BS-004', rel: 'docs/archive/BS-4-e/task.md' }));
  test('lint: 4. the Area placeholder from new is an error in a task past triage', async (t) => {
    const root = cloneProject(t, baseDir);
    assert.equal((await runCli(root, ['new', 'queued', '--queue'])).code, 0);
    const found = problems(root);
    assert.ok(found.some((p) => errRe('queued.md', AREA_INCOMPLETE, { label: FIELD.area }).test(p)), found.join(' | ') || 'nothing');
  });

  test('lint: 4. a card from new passes the gate in triage/, in queue/ every stub reddens', async (t) => {
    const root = cloneProject(t, baseDir);
    assert.equal((await runCli(root, ['new', 'placeholders', '--title', 'Stubs'])).code, 0);
    assert.deepEqual(problems(root), []);
    assert.equal((await runCli(root, ['mv', '5', 'queue'])).code, 0);
    const found = problems(root);
    const todoLines = read(root, 'docs/backlog/queue/BS-5-placeholders.md')
      .split('\n').map((line, i) => (line.includes('[TODO') ? i + 1 : 0)).filter(Boolean);
    assert.ok(todoLines.length >= 4, `the new card has ${todoLines.length} stubs`);
    for (const line of todoLines) {
      assert.ok(found.some((p) => p === errLine('docs/backlog/queue/BS-5-placeholders.md', TODO_LINE, { line })),
        `line ${line} did not redden: ${found.join(' | ') || 'nothing'}`);
    }
  });

  const DIR_IN_STATUS = 'directory inside a status directory: each task must be one file';
  probe('2. a directory instead of a task file in a status directory', (root) => mkdirSync(path.join(root, 'docs/backlog/queue/sub')), ruRe(DIR_IN_STATUS));
  // A directory named like a task file: scanTasks read it as a file and fell over with EISDIR
  // before the gate.
  probe('2. a directory named like a task file in a status directory', (root) => mkdirSync(path.join(root, 'docs/backlog/queue/BS-9-sub.md')), errRe('BS-9-sub.md', DIR_IN_STATUS));
  probe('2. a symlink to a directory named like a task file — the same diagnostic', (root) => {
    mkdirSync(path.join(root, 'docs/shared'));
    symlinkSync(path.join(root, 'docs/shared'), path.join(root, 'docs/backlog/queue/BS-9-sub.md'));
  }, errRe('BS-9-sub.md', DIR_IN_STATUS), { skip: process.platform === 'win32' });
  probe('2. a dangling link named like a task file in a status directory', (root) => {
    symlinkSync(path.join(root, 'docs/nowhere.md'), path.join(root, 'docs/backlog/queue/BS-9-sub.md'));
  }, errRe('BS-9-sub.md', 'dangling symlink in a status directory: a task is a file, and the link points to nothing'), { skip: process.platform === 'win32' });
  probe('5. a stray file in the archive', (root) => put(root, 'docs/archive/NOTES.txt', 'a note\n'), ruRe('archive may contain only task directories, README.md, and {log}'));
  test('lint: 5. an archive task directory symlinked inside the project is a task directory', { skip: process.platform === 'win32' }, (t) => {
    const root = cloneProject(t, baseDir);
    renameSync(path.join(root, 'docs/archive/BS-4-e'), path.join(root, 'store-BS-4-e'));
    symlinkSync(path.join(root, 'store-BS-4-e'), path.join(root, 'docs/archive/BS-4-e'));
    assert.deepEqual(problems(root), []);
  });
  probe('5. an archive directory without task.md', (root) => rmSync(path.join(root, 'docs/archive/BS-4-e/task.md')), ruRe('task.md specification is missing'));
  test('lint: the closed-tasks journal next to the archive directory is green', (t) => {
    const root = cloneProject(t, baseDir);
    seedLog(root);
    assert.deepEqual(problems(root), []);
    const notes = warnings(root);
    assert.ok(notes.some((w) => errRe('LOG.md', REACH).test(w)), notes.join(' | '));
  });

  probe('13. a journal line does not parse', (root) => {
    seedLog(root);
    put(root, 'docs/archive/LOG.md', LOG_GREEN.replace('· 2026-08-02 ·', '· yesterday ·'));
  }, errRe('LOG.md', 'line {line} looks like a journal entry but does not parse: “{raw}”', { line: 5 }));

  probe('13. the line anchor does not match the number', (root) => {
    seedLog(root);
    put(root, 'docs/archive/LOG.md', LOG_GREEN.replace('id="bs-5"', 'id="bs-50"'));
  }, errRe('LOG.md', 'line {line}: anchor “{anchor}” does not match the number — incoming links point at “{expected}”', { line: 5, anchor: 'bs-50' }));

  probe('13. a link points to an anchor the journal does not have', (root) => {
    seedLog(root);
    putLinked(root, 'docs/ROADMAP.md', '# Roadmap\n\nClosed [BS-5](archive/LOG.md#bs-55).\n');
  }, errRe('ROADMAP.md', JOURNAL_MISS, { href: 'archive/LOG.md#bs-55', anchor: 'bs-55' }));

  probe('13. a link from a root file to a missed anchor', (root) => {
    seedLog(root);
    put(root, 'README.md', 'See [BS-5](docs/archive/LOG.md#bs-55)\n');
  }, errRe('README.md', JOURNAL_MISS, { href: 'docs/archive/LOG.md#bs-55', anchor: 'bs-55' }));
  probe('13. a journal link inside an HTML comment is not read', (root) => {
    seedLog(root);
    put(root, 'ROADMAP.md', '# Roadmap\n\nClosed [BS-5](docs/archive/LOG.md#bs-5). <!-- [x](docs/archive/LOG.md#bs-99) -->\n');
  });
  test('lint: 13. the journal anchor is checked behind ?query and a %-escape; a malformed escape does not throw', (t) => {
    const root = cloneProject(t, baseDir);
    seedLog(root);
    put(root, 'ROADMAP.md', '# Roadmap\n\n[BS-5](docs/archive/LOG.md?plain=1#bs-5) [q](docs/archive/LOG.md?plain=1#bs-99) [e](docs/archive/LOG%2Emd#bs-9) [m](a%E0%A4%A.md#bs-5)\n');
    assert.deepEqual(problems(root), [
      errLine('ROADMAP.md', BROKEN, { href: 'a%E0%A4%A.md#bs-5', line: 3 }),
      errLine('ROADMAP.md', JOURNAL_MISS, { href: 'docs/archive/LOG.md?plain=1#bs-99', anchor: 'bs-99', line: 3 }),
      errLine('ROADMAP.md', JOURNAL_MISS, { href: 'docs/archive/LOG%2Emd#bs-9', anchor: 'bs-9', line: 3 }),
    ]);
  });

  // A closed task committed between `archive N` and `fold N`:
  // that commit becomes the revision of the journal line.
  async function foldCommitted(root) {
    put(root, 'docs/archive/BS-5-folded/task.md', ruCard('BS-5', 'Folded', { area: AREA }));
    put(root, 'docs/archive/BS-5-folded/result.md', closed('BS-5', '2026-08-02'));
    gitAll(root, 'BS-5: acceptance before the fold');
    const r = await runCli(root, ['fold', '5']);
    assert.equal(r.code, 0, r.err);
    assert.match(read(root, 'docs/archive/LOG.md'), /· `[0-9a-f]{10}` · Folded/, 'the line names the revision');
    return r.out;
  }

  test('lint: 13. the journal line revision is not reachable from HEAD — squash dropped the commit between archive and fold', async (t) => {
    const root = cloneProject(t, baseDir);
    gitAll(root, 'base');
    const base = run(root, ['rev-parse', 'HEAD']).stdout.trim();
    const draft = await foldCommitted(root);
    assert.deepEqual(problems(root), [], 'before the squash the line revision is in the HEAD history');
    run(root, ['add', '-A']);
    run(root, ['reset', '-q', '--soft', base]);
    run(root, ['commit', '-q', '-m', draft]);
    const line = read(root, 'docs/archive/LOG.md').split('\n').findIndex((l) => l.startsWith('- <a id="bs-5">')) + 1;
    const found = problems(root);
    assert.ok(found.some((p) => errRe('LOG.md', 'line {line}: revision {commit} is not reachable from HEAD — show will not find the body through it; such a revision is left by a commit that a squash or rebase dropped after folding', { line }).test(p)), found.join(' | ') || 'nothing');
  });

  test('lint: 13. a shallow clone — reachability of journal revisions is not checked, a warning instead of an error', async (t) => {
    const root = cloneProject(t, baseDir);
    const clone = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-shallow-')));
    t.after(() => cleanup(clone));
    gitAll(root, 'base');
    await foldCommitted(root);
    gitAll(root, 'BS-5: closed');
    run(root, ['clone', '-q', '--depth', '1', `file://${root}`, clone]);
    assert.deepEqual(problems(clone).filter((p) => p.startsWith('docs/archive/LOG.md')), [], 'the revision is absent from a shallow clone, and that is no argument against the line');
    assert.ok(warnings(clone).some((w) => errRe('LOG.md', REACH, { why: ru('the clone is shallow and lacks older commits') }).test(w)), warnings(clone).join(' | '));
  });

  test('lint: 13. a failed git rev-list warns with the signal name or the first stderr line only', { skip: process.platform === 'win32' }, async (t) => {
    const root = cloneProject(t, baseDir);
    const bin = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-git-shim-')));
    t.after(() => cleanup(bin));
    gitAll(root, 'base');
    await foldCommitted(root);
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    for (const { label, shim, expect, forbid } of [
      { label: 'killed by a signal', shim: 'kill -9 $$', expect: new RegExp(`${errSrc('LOG.md', REACH, { why: KILLED })}$`, 'm'), forbid: /git null/ },
      { label: 'multi-line stderr', shim: "{ printf 'fatal: first\\nsecond\\n' >&2; exit 128; }", expect: new RegExp(`${errSrc('LOG.md', REACH, { why: 'fatal: first' })}$`, 'm'), forbid: /second/ },
    ]) {
      writeFileSync(path.join(bin, 'git'), `#!/bin/sh\nfor a in "$@"; do [ "$a" = rev-list ] && ${shim}; done\nexec "${real}" "$@"\n`, { mode: 0o755 });
      const r = await runCli(root, ['lint'], { env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
      assert.equal(r.code, 0, `${label}: a warning does not fail the gate: ${r.err}`);
      assert.match(r.err, expect, label);
      assert.doesNotMatch(r.err, forbid, label);
    }
  });

  probe('2. a number is taken by both an archive directory and a journal line', (root) => {
    put(root, 'docs/archive/LOG.md', LOG_GREEN.replace('bs-5', 'bs-4').replace('BS-5-folded', 'BS-4-e'));
  }, ruRe('number {id} is already used by {rel}', { id: 'BS-4' }));

  const gate15 = (file, key, line, token) => `${file}: ${msg('ru', key, { line, token })}`;
  const exactly = (text) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

  probe('15. a task id in prose of the reference', (root) => put(root, 'docs/reference/README.md', '# Reference\n\nDecided in BS-2.\n'),
    exactly(gate15('docs/reference/README.md', TASK_ID, 3, 'BS-2')));
  probe('15. a task id inside a fenced block of an ADR', (root) => put(root, 'docs/adr/adr-001-process.md', '# ADR-001: Process\n\n**Status:** Accepted\n\n```\nBS-1.2\n```\n'),
    exactly(gate15('docs/adr/adr-001-process.md', TASK_ID, 6, 'BS-1.2')));
  probe('15. a task id in the root README', (root) => put(root, 'README.md', 'See [docs](docs/README.md), from `BS-007`.\n'),
    exactly(gate15('README.md', TASK_ID, 1, 'BS-007')));
  probe('15. a placeholder <prefix>-N is no task id', (root) => putLinked(root, 'docs/note.md', 'A card is `<prefix>-N` or BS-N; see [docs](README.md).\n'));

  probe('15. a link to a journal line is a tracker link', (root) => putLinked(root, 'docs/note.md', '[closed](archive/LOG.md#bs-4)\n'),
    exactly(gate15('docs/note.md', TRACKER_LINK, 1, 'archive/LOG.md#bs-4')));
  probe('15. a reference declaration into a status directory is a tracker link', (root) => putLinked(root, 'docs/note.md', 'See [the queue][q].\n\n[q]: backlog/queue/BS-1-a.md\n'),
    exactly(gate15('docs/note.md', TRACKER_LINK, 3, 'backlog/queue/BS-1-a.md')));
  probe('15. the backlog rules file is linkable, with a fragment too', (root) => putLinked(root, 'docs/note.md', '[rules](backlog/README.md) [part](backlog/README.md#backlog)\n'));
  probe('15. the archive rules file is linkable', (root) => {
    put(root, 'docs/archive/README.md', '# Archive\n');
    putLinked(root, 'docs/note.md', '[rules](archive/README.md)\n');
  });

  // Class 3 needs a repository: an origin for the URL.
  function gitGreen(t, origin) {
    const root = cloneProject(t, baseDir);
    if (origin) run(root, ['remote', 'add', 'origin', origin]);
    gitAll(root, 'green');
    return root;
  }

  for (const [form, origin, url] of [
    ['GitHub https', 'https://github.com/Owner/Proj.git', 'https://github.com/owner/proj/blob/release/1.0/docs/archive/LOG.md#bs-4'],
    ['GitLab scp', 'git@gitlab.example.com:group/sub/proj.git', 'https://gitlab.example.com/group/sub/proj/-/tree/main/docs/backlog/queue'],
  ]) {
    test(`lint: 15. a URL into this repository's tracker is refused, origin in the ${form} form`, (t) => {
      const root = gitGreen(t, origin);
      putLinked(root, 'docs/note.md', `Measured [there](${url}); the tool itself: https://github.com/other/proj/blob/main/docs/archive/LOG.md\n`);
      assert.deepEqual(problems(root), [gate15('docs/note.md', TRACKER_URL, 1, url)]);
    });
  }

  test('lint: 15. without an origin remote the URL class is skipped with a note on stdout', async (t) => {
    const root = gitGreen(t, null);
    putLinked(root, 'docs/note.md', 'See https://github.com/owner/proj/blob/main/docs/archive/LOG.md\n');
    assert.deepEqual(problems(root), []);
    const r = await runCli(root, ['lint']);
    assert.equal(r.code, 0, r.err);
    assert.ok(r.out.includes(msg('ru', 'gate 15: no origin remote — tracker URLs into this repository were not checked')), r.out);
    assert.doesNotMatch(r.err, /✖/);
  });

  test('lint: 15. a documented output or config location is not judged, tracked or not', (t) => {
    const root = gitGreen(t, 'https://github.com/owner/proj.git');
    putLinked(root, 'docs/note.md', [
      'Coverage goes to `coverage/coverage-final.json` and the log to `logs/app.log`;',
      'see also `dist/stats.json` and `.vscode/settings.json`.',
      '',
    ].join('\n'));
    assert.deepEqual(problems(root), []);
  });

  test('lint: 15. an English project names the class and the token in English', (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'backslop.json', `${JSON.stringify({ ...JSON.parse(read(root, 'backslop.json')), lang: 'en' }, null, 2)}\n`);
    putLinked(root, 'docs/note.md', 'From BS-2: [card](backlog/active/BS-2-b.md)\n');
    assert.deepEqual(problems(root), [
      `docs/note.md: line 1: task id BS-2 — ${OUTLIVES}`,
      `docs/note.md: line 1: tracker link backlog/active/BS-2-b.md — ${OUTLIVES}`,
    ]);
  });

  for (const lang of ['en', 'ru']) {
    test(`lint: 15. a fresh init --lang ${lang} project is green`, async (t) => {
      const root = mkdtempSync(path.join(os.tmpdir(), 'backslop-fresh-'));
      t.after(() => cleanup(root));
      run(root, ['init', '-q', '-b', 'main']);
      assert.equal((await runCli(root, ['init', '--lang', lang])).code, 0);
      const r = await runCli(root, ['lint']);
      assert.equal(r.code, 0, r.err);
    });
  }

  test('lint: 15. an unknown id in prose of the set is reported by gate 15 alone, not by gate 6', (t) => {
    const root = cloneProject(t, baseDir);
    put(root, 'docs/reference/README.md', `${read(root, 'docs/reference/README.md')}\nDecided in BS-99.\n`);
    assert.deepEqual(problems(root), [gate15('docs/reference/README.md', TASK_ID, 11, 'BS-99')]);
  });

  test('lint: 15. a blob URL path is read after a local ref, so a nested backlog/ is no tracker', (t) => {
    const root = gitGreen(t, 'https://github.com/owner/proj.git');
    putLinked(root, 'docs/note.md', 'See https://github.com/owner/proj/blob/main/examples/docs/backlog/x.md\n');
    assert.deepEqual(problems(root), []);
  });

  for (const [kind, refOf] of [
    ['a commit sha', (root) => run(root, ['rev-parse', 'HEAD']).stdout.trim()],
    ['a tag', (root) => (run(root, ['tag', 'v1.0']), 'v1.0')],
    ['a remote branch', (root) => (run(root, ['update-ref', 'refs/remotes/origin/release/2.0', 'HEAD']), 'release/2.0')],
  ]) {
    test(`lint: 15. a blob URL ref that is ${kind} is read before the path, so a nested backlog/ is no tracker`, (t) => {
      const root = gitGreen(t, 'https://github.com/owner/proj.git');
      const url = `https://github.com/owner/proj/blob/${refOf(root)}/examples/docs/backlog/x.md`;
      putLinked(root, 'docs/note.md', `See ${url}\n`);
      assert.deepEqual(problems(root), []);
    });
  }
});

import type { Config } from './config.js';
import { COMPLETION_RULES } from './config.js';
import { msg } from './i18n.js';
import { hasNamedOutcome, outcomeFromResult } from './log.js';
import { outcomeLines, outcomeSectionBoundaries, outcomeSectionHeading } from './outcome-markdown.js';
import { hasResultTodo, sectionName } from './tasks.js';

interface SourceLine { line: number; raw: string }
interface Section { heading: number; lines: SourceLine[] }
interface Issue { file: string; section: string | null; code: string; line: number | null; id: string | null }
type AddIssue = (code: string, line?: number | null, id?: string | null) => void;
export type CompletionReport = ReturnType<typeof assessCompletion>;

const CRITERION = /^- (C[1-9][0-9]*): (.*)$/;
const BLANK_RESPONSE = /^- (C[1-9][0-9]*):[ \t]*$/;
const RESPONSE = /^(SUPPORTED|UNMET|UNVERIFIED) \| (.*)$/;
const MARKER = 'NO_KNOWN_GAPS';

function sections(text: string | null, ...names: string[]) {
  const byName: Record<string, Section[]> = Object.fromEntries(names.map((name) => [name, []]));
  const lines = outcomeLines(text);
  const boundaries = outcomeSectionBoundaries(lines);
  let section: Section | null = null;
  lines.forEach((raw, i) => {
    if (boundaries.has(i)) {
      const name = outcomeSectionHeading(raw);
      section = name !== null && Object.hasOwn(byName, name) ? { heading: i + 1, lines: [] } : null;
      if (section && name !== null) byName[name].push(section);
    } else if (section && raw.trim()) {
      section.lines.push({ raw, line: i + 1 });
    }
  });
  return byName;
}

function oneSection(found: Section[], add: AddIssue) {
  if (found.length > 1) {
    add('duplicate-section', found[1].heading);
    return null;
  }
  const lines = found[0]?.lines ?? [];
  if (!lines.length) add('missing-section');
  return lines;
}

function records(lines: SourceLine[] | null, add: AddIssue, response = false) {
  const seen = new Map<string, { line: number; text?: string; state?: string } | null>();
  for (const { raw, line } of lines ?? []) {
    const match = raw.match(CRITERION);
    const blank = response ? raw.match(BLANK_RESPONSE) : null;
    const id = match?.[1] ?? blank?.[1] ?? raw.match(/^\s*(?:[-*+]\s*)?(C[1-9][0-9]*)(?=[:\s]|$)/)?.[1];
    const body = match?.[2];
    const fields = response ? body?.match(RESPONSE) : null;
    const text = (response ? fields?.[2] : body)?.trim();
    if (!text && !blank) add('malformed-record', line, id);
    if (id === undefined) continue;
    if (seen.has(id)) {
      add('duplicate-record', line, id);
      seen.set(id, null);
    } else {
      seen.set(id, text ? { line, text, state: fields?.[1] } : blank ? { line } : null);
    }
  }
  return seen;
}

function gapRecord(lines: SourceLine[] | null, add: AddIssue) {
  const entries = (lines ?? []).map(({ raw }) => raw.trim());
  if (lines === null) return { state: 'invalid', entries };
  if (!entries.length) return { state: 'unknown', entries };
  const marker = entries.indexOf(MARKER);
  if (marker === -1) return { state: 'recorded', entries };
  if (entries.length === 1 && lines[0].raw === MARKER) return { state: 'none-claimed', entries: [] };
  add('invalid-gap-marker', lines[marker].line);
  return { state: 'invalid', entries };
}

export function assessCompletion(cfg: Config, { id, title, taskText, resultText }: { id: string; title: string; taskText: string | null; resultText: string | null }) {
  const issues: Issue[] = [];
  const add = (file: string, section: string | null): AddIssue => (code, line = null, id = null) => issues.push({ file, section, code, line, id });
  const taskIssue = add('task', 'criteria');
  const responseIssue = add('result', 'criteria');
  const gapIssue = add('result', 'gaps');
  const task = sections(taskText, 'criteria');
  const result = sections(resultText, 'criteria', 'gaps');
  const definitions = records(oneSection(task.criteria, taskIssue), taskIssue);
  const responses = records(oneSection(result.criteria, responseIssue), responseIssue, true);
  const gaps = gapRecord(oneSection(result.gaps, gapIssue), gapIssue);
  const criteria = [];
  for (const [id, response] of responses) {
    if (response && !definitions.get(id)) responseIssue('unmatched-response', response.line, id);
  }
  for (const [id, definition] of definitions) {
    if (!definition) continue;
    const response = responses.get(id);
    if (!response?.state) responseIssue('missing-response', response?.line ?? null, id);
    criteria.push({ id, text: definition.text, state: response?.state ?? 'UNKNOWN', explanation: response?.text ?? null });
  }
  const invalidRecords = issues.some(({ section, code }) => section === 'criteria' && !code.startsWith('missing-'));
  const incomplete = !criteria.length || criteria.some(({ state }) => state === 'UNKNOWN');
  const unmet = criteria.some(({ state }) => state === 'UNMET');
  const unverified = criteria.some(({ state }) => state === 'UNVERIFIED');
  const outcome = hasNamedOutcome(resultText ?? '', cfg.prefix) ? outcomeFromResult(resultText ?? '', cfg.prefix, 'en') : null;
  const exempt = outcome !== null && outcome !== 'completed';
  const stub = resultText !== null && hasResultTodo(resultText);
  if (stub) add('result', null)('result-stub');
  if (outcome === null) add('result', null)('missing-outcome');
  const responseState = invalidRecords ? 'unmet' : incomplete ? 'unknown' : 'met';
  const supportState = invalidRecords || unmet ? 'unmet' : incomplete || unverified ? 'unknown' : 'met';
  const rules = COMPLETION_RULES.map((id) => ({
    id,
    enabled: (cfg.completionRules ?? []).includes(id),
    state: exempt ? 'not-applicable' : id === 'require-supported-criteria' ? supportState : responseState,
  }));
  const status = exempt ? 'not-applicable'
    : invalidRecords || unmet || stub || gaps.state === 'invalid' || gaps.state === 'recorded' ? 'issues'
    : incomplete || unverified || gaps.state === 'unknown' || outcome === null ? 'unknown' : 'supported';
  return { id, title, outcome, status, criteria, gaps, issues, rules };
}

export function completionSummary(lang: string, report: CompletionReport) {
  const { id, title, status } = report;
  if (status === 'supported') return msg(lang, '{id} — {title}: support and no known gaps recorded; not independently verified', { id, title });
  if (status === 'not-applicable') return msg(lang, '{id} — {title}: completion rules do not apply to this outcome', { id, title });
  if (status === 'issues') return msg(lang, '{id} — {title}: completion issues found in the record', { id, title });
  return msg(lang, '{id} — {title}: completion information is missing or unverified', { id, title });
}

export function completionDetails(lang: string, report: CompletionReport, { allResponses = false } = {}) {
  const lines = report.criteria
    .filter(({ state }) => allResponses || state !== 'SUPPORTED')
    .flatMap(({ id, text, state, explanation }) => [
      `${id}: ${text} — ${state}`, ...(explanation === null ? [] : [`  ${explanation}`]),
    ]);
  for (const { file, section, line, code, id } of report.issues) {
    const location = `${file}.md${line === null ? '' : `:${line}`}${section === null ? '' : ` (${sectionName(section, lang)})`}`;
    lines.push(`${location}: ${issueText(lang, code, id)}`);
  }
  if (report.gaps.state === 'recorded') {
    lines.push(msg(lang, 'Recorded gaps:'), ...report.gaps.entries.map((entry) => `  ${entry}`));
  } else if (allResponses && report.gaps.state === 'none-claimed') {
    lines.push(msg(lang, 'No known gaps claimed.'));
  }
  return lines;
}

function issueText(lang: string, code: string, id: string | null) {
  switch (code) {
    case 'missing-section': return msg(lang, 'section missing or empty');
    case 'duplicate-section': return msg(lang, 'duplicate section');
    case 'malformed-record': return msg(lang, 'malformed record');
    case 'duplicate-record': return msg(lang, 'duplicate record for {id}', { id });
    case 'unmatched-response': return msg(lang, 'response {id} has no unique valid task criterion', { id });
    case 'missing-response': return msg(lang, 'missing or invalid response for {id}', { id });
    case 'invalid-gap-marker': return msg(lang, 'NO_KNOWN_GAPS must be the only content and stand on its own line');
    case 'result-stub': return msg(lang, 'result still contains a [TODO] stub');
    case 'missing-outcome': return msg(lang, 'no explicit outcome recorded');
    default: throw new Error(`unknown completion issue: ${code}`);
  }
}

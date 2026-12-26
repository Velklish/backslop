import type { CompletionReport } from './completion.js';
import type { CommandContext } from './util.js';
import path from 'node:path';
import { assessCompletion, completionDetails, completionSummary } from './completion.js';
import { checkCompletionLayout, readCompletionRecord } from './completion-input.js';
import { loadTrackerProject } from './config.js';
import { msg } from './i18n.js';
import { formatId } from './ids.js';
import { findTask, parseId, readTitle, scanTasks, warnLinkedOut } from './tasks.js';
import { CliError, currentCliContext, parseCommandArgs, printJson } from './util.js';

export function run(argv: string[], { cwd, lang }: CommandContext) {
  const { values, positionals } = parseCommandArgs(argv, { json: { type: 'boolean' } }, { positionals: 1, lang });
  if (!positionals.length) throw new CliError(msg(lang, 'readiness needs one task number: readiness N [--json]'));
  const project = loadTrackerProject(cwd, 'readiness');
  const { cfg } = project;
  const id = parseId(positionals[0], cfg.prefix, cfg.lang);
  checkCompletionLayout(project);
  const tasks = scanTasks(project);
  const task = findTask(tasks, id, cfg.lang);
  if (!task) {
    warnLinkedOut(project);
    throw new CliError(msg(cfg.lang, 'task {id} was not found in any status directory or the archive', { id: formatId(cfg.prefix, id.num, id.sub) }));
  }
  if (task.into) throw new CliError(msg(cfg.lang, '{id} has no result of its own: inspect readiness for batch {into}', { id: task.id, into: task.into }));
  if (task.folded) throw new CliError(msg(cfg.lang, '{id} is already folded; readiness reads only files in the tree. Use {cli} show {id} to read its archived record', { id: task.id, cli: cfg.cli }));
  const taskText = readCompletionRecord(project, task.file);
  const resultText = task.status === 'archive' ? readCompletionRecord(project, path.join(task.dir, 'result.md')) : null;
  warnLinkedOut(project);
  const title = readTitle(taskText ?? '')?.title ?? task.slug;
  const report = assessCompletion(cfg, { id: task.id, title, taskText, resultText });
  if (values.json) printJson(report);
  else currentCliContext().stdout.write(`${humanReport(cfg.lang, report).join('\n')}\n`);
  return report.status === 'supported' ? 0 : report.status === 'issues' ? 1 : 2;
}

function humanReport(lang: string, report: CompletionReport) {
  const lines = [completionSummary(lang, report), ...completionDetails(lang, report, { allResponses: true })];
  for (const { id, enabled, state } of report.rules) {
    lines.push(enabled ? msg(lang, '{id} (enabled): {state}', { id, state: ruleState(lang, state) })
      : msg(lang, '{id} (disabled): {state}', { id, state: ruleState(lang, state) }));
  }
  return lines;
}

function ruleState(lang: string, state: string) {
  if (state === 'met') return msg(lang, 'condition recorded');
  if (state === 'unmet') return msg(lang, 'condition not met');
  if (state === 'unknown') return msg(lang, 'condition not established');
  return msg(lang, 'not applicable');
}

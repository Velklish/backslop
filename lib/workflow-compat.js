import { win32 } from 'node:path';
import { DOCS_ONLY, parseCli } from './config.js';
import { installedBackslopVersion, isLocalCli } from './hooks-install.js';
import { msg } from './i18n.js';
import { TOOL_VERSION, compareVersions, normalizeVersion } from './version.js';

export const LAST_RELEASE_WITHOUT_WORKFLOW = '1.0.0';

export const supportsWorkflow = (version) => compareVersions(version, LAST_RELEASE_WITHOUT_WORKFLOW) > 0;

const needsCompatibleRelease = (workflow) => workflow === 'tracker' || workflow === DOCS_ONLY;

const FIRST_WORD = /^(?:"([^"]+)"|'([^']+)'|([^ \t'"]+))(?=[ \t]|$)/;
const NPX_BASENAME = /^npx(?:\.(?:cmd|exe|bat|ps1|com))?$/i;
const PLAIN_NPX = /^[\w.#@:/= \t-]+$/;

function isDirectNpx(cli) {
  const word = FIRST_WORD.exec(cli.trimStart());
  return word !== null && NPX_BASENAME.test(win32.basename(word[1] ?? word[2] ?? word[3]));
}

export function workflowCliSyntaxProblem({ workflow, cli, lang }, form) {
  if (!needsCompatibleRelease(workflow) || !isDirectNpx(cli)) return null;
  if (isLocalCli(cli) || (form && PLAIN_NPX.test(cli))) return null;
  return msg(lang, '{workflow} workflow does not support this npx CLI form: {cli}. Use an unquoted npx GitHub or backslop release spec with an exact pin, npx --no-install backslop, or a workflow-aware local command', { workflow, cli });
}

export function workflowTargetProblem({ workflow, lang }, target) {
  if (!needsCompatibleRelease(workflow) || supportsWorkflow(target)) return null;
  const params = { target, last: LAST_RELEASE_WITHOUT_WORKFLOW };
  return workflow === DOCS_ONLY
    ? msg(lang, 'v{target} does not support docs-only workflow; upgrade to a release newer than v{last}', params)
    : msg(lang, 'v{target} does not support tracker workflow; upgrade to a release newer than v{last}', params);
}

export function workflowCliProblem(root, cfg, { generating = false } = {}) {
  if (!needsCompatibleRelease(cfg.workflow)) return null;
  const { cli, lang, workflow } = cfg;
  const last = LAST_RELEASE_WITHOUT_WORKFLOW;
  const form = parseCli(cli);
  const syntaxProblem = workflowCliSyntaxProblem(cfg, form);
  if (syntaxProblem) return syntaxProblem;
  if (form && form.pin === null) {
    return msg(lang, '{workflow} workflow needs an exact release pin newer than v{last}; run {cli} upgrade first', { workflow, last, cli });
  }
  if (form && !supportsWorkflow(form.pin)) {
    return msg(lang, '{cli} is pinned to v{pin}, which does not support {workflow} workflow. Upgrade the pin first to a release newer than v{last}, or explicitly configure a workflow-aware local CLI (--cli for a fresh init)', { workflow, cli, pin: form.pin, last });
  }
  if (form && generating && !supportsWorkflow(TOOL_VERSION)) {
    return msg(lang, 'this checkout reports v{version}; generate a {workflow} layout with the configured release newer than v{last} ({cli}), or explicitly configure a workflow-aware local CLI', { workflow, version: TOOL_VERSION, last, cli });
  }
  const installed = isLocalCli(cli) && normalizeVersion(installedBackslopVersion(root));
  if (installed && !supportsWorkflow(installed)) {
    return msg(lang, '{cli} resolves to package version v{installed}; upgrade the installed backslop to a release newer than v{last} before using {workflow} workflow, or explicitly configure a workflow-aware local CLI', { workflow, cli, installed, last });
  }
  return null;
}

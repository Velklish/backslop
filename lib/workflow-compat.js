import { parseCli } from './config.js';
import { installedBackslopVersion, isLocalCli } from './hooks-install.js';
import { msg } from './i18n.js';
import { TOOL_VERSION, compareVersions, normalizeVersion } from './version.js';

export const LAST_RELEASE_WITHOUT_WORKFLOW = '1.0.0';

export const supportsWorkflow = (version) => compareVersions(version, LAST_RELEASE_WITHOUT_WORKFLOW) > 0;

export function workflowCliProblem(root, cfg, { generating = false } = {}) {
  if (cfg.workflow !== 'tracker') return null;
  const { cli, lang } = cfg;
  const last = LAST_RELEASE_WITHOUT_WORKFLOW;
  const form = parseCli(cli);
  if (form && form.pin === null) {
    return msg(lang, 'tracker workflow needs an exact release pin newer than v{last}; run {cli} upgrade first', { last, cli });
  }
  if (form && !supportsWorkflow(form.pin)) {
    return msg(lang, '{cli} is pinned to v{pin}, which does not support tracker workflow. Upgrade the pin first to a release newer than v{last}, or explicitly configure a workflow-aware local CLI (--cli for a fresh init)', { cli, pin: form.pin, last });
  }
  if (form && generating && !supportsWorkflow(TOOL_VERSION)) {
    return msg(lang, 'this checkout reports v{version}; generate a tracker layout with the configured release newer than v{last} ({cli}), or explicitly configure a workflow-aware local CLI', { version: TOOL_VERSION, last, cli });
  }
  const installed = isLocalCli(cli) && normalizeVersion(installedBackslopVersion(root));
  if (installed && !supportsWorkflow(installed)) {
    return msg(lang, '{cli} resolves to package version v{installed}; upgrade the installed backslop to a release newer than v{last} before using tracker workflow, or explicitly configure a workflow-aware local CLI', { cli, installed, last });
  }
  return null;
}

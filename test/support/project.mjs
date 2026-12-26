import { spawnSync } from 'node:child_process';
import { constants, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOL_VERSION } from '../../dist/lib/version.js';

// Stop git commit from spawning detached auto-maintenance while tests remove temp dirs.
const gitConfigs = Number(process.env.GIT_CONFIG_COUNT ?? 0);
process.env[`GIT_CONFIG_KEY_${gitConfigs}`] = 'maintenance.auto';
process.env[`GIT_CONFIG_VALUE_${gitConfigs}`] = 'false';
process.env.GIT_CONFIG_COUNT = String(gitConfigs + 1);

export const REPO = fileURLToPath(new URL('../..', import.meta.url));
let symlinkSupport;
let emptyGitDir;

function seedEmptyGit(root) {
  if (!emptyGitDir || !existsSync(path.join(emptyGitDir, '.git'))) {
    emptyGitDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-git-base-')));
    runGit(emptyGitDir, ['init', '-q', '-b', 'main', '--template=']);
    runGit(emptyGitDir, ['config', 'core.autocrlf', 'false']);
    runGit(emptyGitDir, ['config', 'maintenance.auto', 'false']);
    runGit(emptyGitDir, ['config', 'commit.gpgsign', 'false']);
    runGit(emptyGitDir, ['config', 'user.email', 'test@example.com']);
    runGit(emptyGitDir, ['config', 'user.name', 'test']);
    runGit(emptyGitDir, ['config', 'status.renames', 'true']);
    process.once('exit', () => cleanup(emptyGitDir));
  }
  cpSync(path.join(emptyGitDir, '.git'), path.join(root, '.git'), { recursive: true, mode: constants.COPYFILE_FICLONE });
}

// Probe symlink creation once because Windows permissions vary by machine.
export function canSymlink() {
  if (symlinkSupport !== undefined) return symlinkSupport;
  const root = mkdtempSync(path.join(os.tmpdir(), 'backslop-symlink-'));
  try {
    symlinkSync('target', path.join(root, 'link'));
    symlinkSupport = true;
  } catch {
    symlinkSupport = false;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  return symlinkSupport;
}

// Build a disposable project with the same stable defaults used by layered tests.
export function makeProject(t, { docs = 'docs', git = true, stamp = true, lang = 'en', workflow, prefix = 'BS', gates = [] } = {}) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-proj-')));
  const config = { prefix, docs, gates, lang };
  if (stamp) config.version = TOOL_VERSION;
  if (workflow) config.workflow = workflow;
  put(root, 'backslop.json', `${JSON.stringify(config, null, 2)}\n`);
  for (const dir of ['backlog/triage', 'backlog/queue', 'backlog/active', 'backlog/deferred', 'backlog/minor', 'archive', 'adr', 'reference']) {
    mkdirSync(path.join(root, docs, dir), { recursive: true });
  }
  put(root, `${docs}/README.md`, '# Documentation\n\n| Document | Topic | Status |\n|---|---|---|\n| [backlog/](backlog/README.md) | tracker | Live |\n| [GLOSSARY.md](GLOSSARY.md) | glossary | Live |\n| [reference/](reference/README.md) | reference | Live |\n');
  put(root, `${docs}/GLOSSARY.md`, '# Glossary\n\n## Terms\n\n| Term | Code | Definition | Evidence |\n|---|---|---|---|\n\n## Retired terms\n\n| Do not use | Use | Why |\n|---|---|---|\n');
  put(root, `${docs}/backlog/README.md`, '# Backlog\n');
  put(root, `${docs}/archive/README.md`, '# Archive\n');
  put(root, `${docs}/reference/README.md`, '# Reference\n');
  if (git) seedEmptyGit(root);
  t?.after?.(() => cleanup(root));
  return root;
}

// Write a UTF-8 fixture, creating its parent directories first.
export function put(root, rel, text) {
  const file = path.join(root, ...rel.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

// Read a fixture relative to the project root.
export function read(root, rel) {
  return readFileSync(path.join(root, ...rel.split('/')), 'utf8');
}

// Write a fixture file and add a Markdown link to it from the chosen index file.
export function putLinked(root, rel, text, { docs = 'docs', index = 'README.md' } = {}) {
  put(root, rel, text);
  const indexRel = `${docs}/${index}`;
  const indexAbs = path.join(root, ...indexRel.split('/'));
  const targetAbs = path.join(root, ...rel.split('/'));
  const href = path.relative(path.dirname(indexAbs), targetAbs).split(path.sep).join('/');
  const current = existsSync(indexAbs) ? read(root, indexRel) : '# Documentation\n';
  if (!current.includes(`](${href})`)) {
    put(root, indexRel, `${current.trimEnd()}\n[${path.basename(rel)}](${href})\n`);
  }
}

// Run git with the project root selected and fail loudly on non-zero status.
export function runGit(root, args, opts = {}) {
  const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', ...opts });
  if (result.status !== 0) {
    const text = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : v ?? '').trim();
    const detail = text(result.stderr) || text(result.stdout) || result.error?.message || `exit code ${result.status}`;
    throw new Error(`git ${args.join(' ')}: ${detail}`);
  }
  return result;
}

// Stage and commit the complete fixture tree.
export function gitAll(root, message = 'snapshot') {
  runGit(root, ['add', '-A']);
  runGit(root, ['commit', '-qm', message]);
}

// Clone a prepared template fixture using copy-on-write when the filesystem supports it.
export function cloneProject(t, baseDir, prefix = 'backslop-clone-') {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
  cpSync(baseDir, root, { recursive: true, mode: constants.COPYFILE_FICLONE });
  t?.after?.(() => cleanup(root));
  return root;
}

// Copy the tool repository subset into a temp directory for isolated self-host checks.
export function toolCopy(t, mutate = () => {}) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backslop-tool-')));
  for (const rel of ['dist', 'templates', 'skills', 'package.json']) {
    cpSync(path.join(REPO, rel), path.join(dir, rel), { recursive: true, mode: constants.COPYFILE_FICLONE });
  }
  mutate(dir);
  t?.after?.(() => cleanup(dir));
  return dir;
}

// Remove a disposable project and tolerate an already-removed path.
export function cleanup(root) {
  rmSync(root, { recursive: true, force: true });
}

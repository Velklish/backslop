import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SKILLS = path.join(ROOT, 'skills');
const NAMES = ['backslop-writer'];
const RELATIVE_LINK = /\[[^\]]+\]\(([^)]+)\)/g;

function markdownFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...markdownFiles(file));
    else if (entry.name.endsWith('.md')) files.push(file);
  }
  return files;
}

function frontmatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(match, 'SKILL.md must start with YAML frontmatter');
  return Object.fromEntries(match[1].split('\n').map((line) => {
    const index = line.indexOf(':');
    assert.ok(index > 0, `invalid frontmatter line: ${line}`);
    return [line.slice(0, index), line.slice(index + 1).trim()];
  }));
}

test('the repository exposes only the project-scoped backslop-writer skill', () => {
  const dirs = readdirSync(SKILLS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(dirs, NAMES);
  for (const name of NAMES) {
    const file = path.join(SKILLS, name, 'SKILL.md');
    assert.ok(existsSync(file), file);
    assert.ok(statSync(file).isFile(), file);
    assert.ok(statSync(file).size <= 7500, file);
    const text = readFileSync(file, 'utf8');
    const meta = frontmatter(text);
    assert.equal(meta.name, name);
    assert.equal(typeof JSON.parse(meta.description), 'string');
    assert.ok(JSON.parse(meta.description).trim());
  }
});

test('each skill declares project scope and reads the configured fields', () => {
  for (const name of NAMES) {
    const text = readFileSync(path.join(SKILLS, name, 'SKILL.md'), 'utf8');
    assert.match(text, /backslop\.json/);
    assert.match(text, /project-scoped/);
    assert.match(text, /Read `cli`, `docs`, `prefix`, and `workflow` from `backslop\.json`/);
  }
});

test('skills and references contain no unresolved template placeholders', () => {
  for (const name of NAMES) {
    for (const file of markdownFiles(path.join(SKILLS, name))) {
      assert.doesNotMatch(readFileSync(file, 'utf8'), /\{\{[^}]+\}\}/, file);
    }
  }
});

test('every relative skill link resolves inside the package', () => {
  const root = path.resolve(SKILLS);
  for (const name of NAMES) {
    for (const file of markdownFiles(path.join(SKILLS, name))) {
      const text = readFileSync(file, 'utf8');
      for (const [, target] of text.matchAll(RELATIVE_LINK)) {
        if (/^(?:[a-z]+:|\/|#)/i.test(target)) continue;
        const resolved = path.resolve(path.dirname(file), target.split('#')[0]);
        assert.ok(resolved === root || resolved.startsWith(`${root}${path.sep}`), target);
        assert.ok(existsSync(resolved), `${file}: ${target}`);
      }
    }
  }
});

test('project-scoped installation is documented without global flags', () => {
  for (const rel of ['README.md', 'INSTALL.md', 'docs/reference/01-layout.md', 'docs/adr/adr-040-harness-adapters.md']) {
    const text = readFileSync(path.join(ROOT, rel), 'utf8');
    assert.match(text, /npx skills add Velklish\/backslop/);
    assert.match(text, /-g/);
    assert.match(text, /--global/);
    assert.match(text, /project scope|scoped to the repository/i);
  }
});

test('INSTALL.md covers one-time setup, seeding, upgrade and package inclusion', () => {
  const file = path.join(ROOT, 'INSTALL.md');
  assert.ok(existsSync(file));
  assert.ok(statSync(file).size <= 4096);
  const text = readFileSync(file, 'utf8');
  assert.doesNotMatch(text, /\{\{[^}]+\}\}/);
  for (const token of ['init', 'seed --scan', 'GLOSSARY.md', 'upgrade --to 2.0.0']) {
    assert.ok(text.includes(token), `INSTALL.md missing ${token}`);
  }
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.files.includes('INSTALL.md'));
});

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const TEST = path.join(ROOT, 'test');
const LAYERS = new Set(['unit', 'contract', 'integration', 'e2e']);

function filesUnder(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...filesUnder(full));
    else if (entry.isFile() && entry.name.endsWith('.mjs')) files.push(full);
  }
  return files;
}

const files = filesUnder(TEST).filter((file) => !file.startsWith(`${path.join(TEST, 'support')}${path.sep}`));
const source = files.map((file) => ({ file, text: readFileSync(file, 'utf8') }));

test('test skips are limited to OS or symlink conditions', () => {
  const violations = [];
  for (const { file, text } of source) {
    for (const match of text.matchAll(/\btest\.skip\b|\bskip\s*:/g)) {
      const context = text.slice(match.index, match.index + 300);
      if (!/(?:win32|canSymlink|EPERM|platform)/.test(context)) violations.push(`${path.relative(ROOT, file)}:${text.slice(0, match.index).split('\n').length}`);
    }
  }
  assert.deepEqual(violations, []);
});

test('unit and contract tests do not spawn the CLI synchronously', () => {
  const violations = source.filter(({ file, text }) => {
    const rel = path.relative(TEST, file).split(path.sep);
    return file !== fileURLToPath(import.meta.url)
      && (rel[0] === 'unit' || rel[0] === 'contract')
      && text.includes('spawnSync')
      && (text.includes('BIN') || text.includes('dist/bin/backslop.js'));
  }).map(({ file }) => path.relative(ROOT, file));
  assert.deepEqual(violations, []);
});

test('layered test names have no task identifiers', () => {
  const violations = [];
  for (const { file, text } of source) {
    const rel = path.relative(TEST, file).split(path.sep);
    if (!LAYERS.has(rel[0])) continue;
    for (const match of text.matchAll(/\btest\s*\(\s*(['"`])([\s\S]*?)\1/g)) {
      if (/\bBS-\d+|\.\d{3}\b/.test(match[2])) violations.push(`${path.relative(ROOT, file)}:${text.slice(0, match.index).split('\n').length}`);
    }
  }
  assert.deepEqual(violations, []);
});

test('layered tests live in a domain directory', () => {
  const violations = files.filter((file) => {
    const rel = path.relative(TEST, file).split(path.sep);
    return LAYERS.has(rel[0]) && rel.length !== 3;
  }).map((file) => path.relative(ROOT, file));
  assert.deepEqual(violations, []);
});

test('no flat test files remain in the test root', () => {
  const flat = readdirSync(TEST, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
    .map((entry) => entry.name)
    .sort();
  assert.deepEqual(flat, []);
});

test('tests do not import removed legacy helpers.mjs', () => {
  const self = fileURLToPath(import.meta.url);
  const violations = source
    .filter(({ file, text }) => file !== self && /helpers\.mjs/.test(text))
    .map(({ file }) => path.relative(ROOT, file));
  assert.deepEqual(violations, []);
});

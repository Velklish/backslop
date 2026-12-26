import { RU } from '../../../dist/lib/i18n.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
  TEMPLATES_DIR, isOwnRoles, isOwnRulesDoc, ownershipOpeners, templateByteBudgets,
  templateParity, templateSlots,
} from '../../../dist/lib/templates.js';

const vars = {
  cli: 'npx --yes github:Velklish/backslop#v2.0.0',
  docs: 'docs', prefix: 'BS', project: 'example-app', adrNumber: '001',
  date: '2026-12-25', probeBreakage: '', probeManual: '',
  probeRule: '', probeSecond: '', probeVerified: '',
};

function files() {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.name.endsWith('.md')) out.push(abs);
    }
  };
  walk(TEMPLATES_DIR);
  return out;
}

test('Russian messages have translations', () => {
  assert.deepEqual(Object.entries(RU.messages).filter(([key, value]) => key === value), []);
});

test('template parity and slots are clean', async (t) => {
  assert.deepEqual(templateParity(), []);
  assert.deepEqual(templateSlots(), []);
});

test('template byte budgets cover raw and representative rendered output', async (t) => {
  assert.deepEqual(templateByteBudgets(), []);
});

test('ownership accepts v1 and v2 guides and rejects foreign guides', async (t) => {
  const openers = ownershipOpeners('docs/ROLES.md', vars);
  assert.ok(openers.some((item) => item.includes('belongs to backslop')));
  assert.ok(isOwnRoles('This file belongs to backslop: an update (`cli` upgrade, the `migrate` step) rewrites it.', vars));
  assert.ok(isOwnRoles('This file belongs to backslop: `cli` init refreshes this guide.', vars));
  assert.equal(isOwnRoles('This file belongs to another tool: init refreshes this guide.', vars), false);
  assert.equal(isOwnRulesDoc('This file belongs to another tool: init refreshes this guide.', 'docs/ROLES.md', vars), false);
});

test('compressed agent sections preserve seven steps and worker boundary', async (t) => {
  for (const layer of ['', 'en/']) {
    for (const rel of ['agents-section.md', 'tracker/agents-section.md', 'docs-only/agents-section.md']) {
      const text = readFileSync(path.join(TEMPLATES_DIR, layer, rel), 'utf8');
      for (let step = 1; step <= 7; step += 1) assert.match(text, new RegExp(`^${step}\\. `, 'm'));
      if (rel === 'agents-section.md') {
        const boundary = layer ? 'Worker boundaries:' : `${String.fromCodePoint(0x0413)}${String.fromCodePoint(0x0440)}${String.fromCodePoint(0x0430)}${String.fromCodePoint(0x043D)}${String.fromCodePoint(0x0438)}${String.fromCodePoint(0x0446)}${String.fromCodePoint(0x044B)} ${String.fromCodePoint(0x0440)}${String.fromCodePoint(0x0430)}${String.fromCodePoint(0x0431)}${String.fromCodePoint(0x043E)}${String.fromCodePoint(0x0442)}${String.fromCodePoint(0x044B)}:`;
        assert.match(text, new RegExp(`^${boundary}`, 'm'));
      }
      assert.ok(Buffer.byteLength(text) <= 4096, `${layer}${rel}`);
    }
  }
});

test('clean documentation skeletons have no TODO placeholders', async (t) => {
  const rels = [
    'docs/GLOSSARY.md', 'docs/README.md', 'docs/reference/README.md', 'docs/ROLES.md',
    'docs/backlog/README.md', 'docs/archive/README.md', 'docs/archive/LOG.md',
    'docs/adr/adr-001-process.md',
    'docs-only/docs/reference/README.md', 'docs-only/docs/adr/adr-001-process.md',
  ];
  for (const layer of ['', 'en/']) {
    for (const rel of rels) {
      const file = path.join(TEMPLATES_DIR, layer, rel);
      assert.doesNotMatch(readFileSync(file, 'utf8'), /\[TODO\]/, `${layer}${rel}`);
    }
    for (const rel of ['docs-only/docs/README.md']) {
      assert.doesNotMatch(readFileSync(path.join(TEMPLATES_DIR, layer, rel), 'utf8'), /\[TODO\]/, `${layer}${rel}`);
    }
  }
});

test('owned templates contain no removed legacy vocabulary', async (t) => {
  const forbidden = /CHANGELOG|merge-changelog|backslop-techdoc|backslop-humanizer|antigravity|\.agent\/skills|templates\/vendor\/|migrate/;
  for (const file of files()) {
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, forbidden, file);
    if (file.endsWith('adr-001-process.md')) {
      assert.match(text, /backslop-writer/, file);
      if (file.includes('docs-only')) assert.doesNotMatch(text, /LOG\.md/, file);
    }
  }
});

test('glossary uses Code and unconditional retired terms table', async (t) => {
  for (const layer of ['', 'en/']) {
    const text = readFileSync(path.join(TEMPLATES_DIR, layer, 'docs/GLOSSARY.md'), 'utf8');
    assert.match(text, layer ? /\| Term \| Code \|/ : /\| Термин \| Code \|/);
    assert.match(text, layer ? /## Retired terms/ : /## Убранные слова/);
    assert.doesNotMatch(text, /\[TODO\]/);
  }
});

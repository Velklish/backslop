import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeNpx } from '../../../dist/lib/upgrade.js';
import { parseCli } from '../../../dist/lib/config.js';

test('upgrade normalizes the standard unflagged npx forms', () => {
  assert.equal(normalizeNpx('npx github:Velklish/backslop#v1.0.0'), 'npx --yes github:Velklish/backslop#v1.0.0');
  assert.equal(normalizeNpx('npx backslop@1.0.0'), 'npx --yes backslop@1.0.0');
  assert.equal(normalizeNpx('npx --no-install backslop'), 'npx --no-install backslop');
});

test('upgrade normalization preserves custom flags', () => {
  assert.equal(normalizeNpx('npx --cache=/tmp/cache github:Velklish/backslop'), 'npx --cache=/tmp/cache github:Velklish/backslop');
  assert.equal(parseCli(normalizeNpx('npx github:Velklish/backslop#v1.0.0')).pin, '1.0.0');
});

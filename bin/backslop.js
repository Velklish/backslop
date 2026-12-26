#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const nodeMajor = Number(process.versions.node.split('.')[0]);
if (nodeMajor < 26) {
  process.stderr.write('backslop requires Node.js 26 or newer.\n');
  process.exit(1);
}

const distEntry = new URL('../dist/bin/backslop.js', import.meta.url);
if (existsSync(distEntry)) {
  await import(distEntry.href);
} else {
  const { registerHooks, stripTypeScriptTypes } = await import('node:module');
  // Suppress only Node's experimental notice on the --ignore-scripts fallback path.
  const emit = process.emitWarning;
  process.emitWarning = function emitWarning(warning, ...rest) {
    const text = typeof warning === 'string' ? warning : warning?.message ?? '';
    if (text.includes('stripTypeScriptTypes')) return;
    return emit.call(this, warning, ...rest);
  };
  const srcDir = new URL('../src/', import.meta.url).href;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL?.startsWith(srcDir) && specifier.startsWith('.') && specifier.endsWith('.js')) {
        const tsUrl = new URL(`${specifier.slice(0, -3)}.ts`, context.parentURL);
        if (existsSync(tsUrl)) return { url: tsUrl.href, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url.startsWith(srcDir) && url.endsWith('.ts')) {
        const code = stripTypeScriptTypes(readFileSync(fileURLToPath(url), 'utf8'), { mode: 'strip', sourceUrl: url });
        return { format: 'module', source: code, shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
  await import(new URL('../src/bin/backslop.ts', import.meta.url).href);
}

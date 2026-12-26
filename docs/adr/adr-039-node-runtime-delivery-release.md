# ADR-039: Node runtime and tag delivery

**Status:** Accepted

## Decision

Backslop requires Node.js 26 or newer. The migration baseline is Node.js
26.13.0. The CLI uses only the Node.js standard library at runtime.

We maintain strict TypeScript 7 in `src/`. The `prepare` script runs
`npm run build` to compile it into `dist/` and make `dist/bin/backslop.js`
executable. Git excludes the compiled files. Both `typescript` and
`@types/node` are pinned in `devDependencies`.

The tracked package entrypoint is `bin/backslop.js`. It imports
`dist/bin/backslop.js` when compiled output is present and falls back to
`src/bin/backslop.ts` through Node.js 26 `node:module` `registerHooks` and
`stripTypeScriptTypes` when a consumer installs from Git with
`--ignore-scripts`. `package.json` `"files"` ships `bin`, `dist`, `src`, and
`tsconfig.json`, so direct execution works immediately and manual `prepare`
remains possible.

## Consequences

Projects pin a Git tag through `npx --yes github:Velklish/backslop#vX.Y.Z`.
Consumers installing with `npm ci --ignore-scripts` can run `backslop`
immediately without building `dist/`. The package has zero runtime
dependencies. Release checks keep `package.json`, the `backslop.json` stamp
and the Git tag aligned.

# ADR-039: Node runtime and tag delivery

**Status:** Accepted

## Decision

Backslop requires Node.js 26 or newer. The migration baseline is Node.js
26.13.0. The CLI uses only the Node.js standard library at runtime.

We maintain strict TypeScript 7 in `src/`. The `prepare` script runs
`npm run build` to compile it into `dist/` and make `dist/bin/backslop.js`
executable. Git excludes the compiled files. Both `typescript` and
`@types/node` are pinned in `devDependencies`.

## Consequences

Projects pin a Git tag through `npx --yes github:Velklish/backslop#vX.Y.Z`.
Installing from Git requires the build tools during preparation. The resulting
package has zero runtime dependencies. Release checks keep `package.json`,
the `backslop.json` stamp and the Git tag aligned.

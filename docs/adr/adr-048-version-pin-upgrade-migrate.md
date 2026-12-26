# ADR-048: Version pins and upgrade

**Status:** Accepted

## Decision

Projects store an exact release command in `backslop.json`. The v2 default is
`npx --yes github:Velklish/backslop#vX.Y.Z`. `upgrade` resolves the target tag,
updates the pin and calls `init` to refresh owned files. It refuses downgrades
and newer layout stamps.

A full tracking upgrade checks the journal header against the same templates
as `init` before saving the new pin. Only `init` refreshes workflow guides.
The prose rewrite skips guides. On the current release, a stale pin in an
untouched guide triggers `init`. A stale pin in an edited guide alone does
not trigger another upgrade.
For a locally edited guide, `lint` directs the owner to repair stale pins by hand.

## v1 to v2

The v1 `upgrade` path invokes the removed `migrate` and `changelog` commands.
Run the v2 command directly, even when the old pin has already moved:

```bash
npx --yes github:Velklish/backslop#v2.0.0 upgrade --to 2.0.0
```

Restore the old `cli` value from Git or temporarily set the command above,
then inspect and commit the refreshed files.

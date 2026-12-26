<!-- backslop:start -->
## Tasks and decisions — backslop

Read `cli`, `docs`, and `prefix` in `backslop.json`.

**Tracker procedure.** Use the configured CLI to keep task records current:

1. Inspect the queue with `{{cli}} status`.
2. Create records with scope, cost, criteria, and evidence.
3. Keep status, order, dependencies, and links accurate.
4. Make small reversible changes and update affected docs.
5. Run `{{cli}} lint` after documentation or record changes.
6. Run `{{cli}} gates` before hand-off and report exit codes.
7. Commit as `{{prefix}}-N: ...` and report remaining gaps.

Preserve authored files, archive records only through the documented commands,
and state unknown results instead of guessing.
<!-- backslop:end -->

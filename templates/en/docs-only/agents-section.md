<!-- backslop:start -->
## Documentation and decisions — backslop

Read `cli`, `docs`, and `prefix` in `backslop.json`.

**Documentation procedure.** This workflow keeps documentation and decisions
without task directories:

1. Read the project rules and the existing documentation index.
2. Inventory source, config, commands, tests, and decisions.
3. Record terms with short definitions and source evidence.
4. Add or update ADRs and link each one from the index.
5. Keep links, headings, examples, and terminology consistent.
6. Run `{{cli}} lint` after documentation changes.
7. Report commands, exit codes, unknowns, and findings directly in the docs set.

Preserve authored files and do not invent facts to fill missing evidence.
<!-- backslop:end -->

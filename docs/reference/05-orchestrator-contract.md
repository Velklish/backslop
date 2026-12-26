# 05. Orchestrator contract

This page names the behavior a script or orchestrator may rely on in v2.0.0.
Use the exit code and structured fields for decisions. Diagnostic wording can
change with the release and project language.

## Exit codes and channels

| Code | Meaning |
|---:|---|
| 0 | Success, including `readiness` with `supported`. |
| 1 | User-correctable refusal or failed check, including `readiness` with `issues` or any `dead` external link. |
| 2 | Inconclusive verification. `readiness` returned `unknown` or `not-applicable`, or `links --external` found `unverified` links and none `dead`. |

JSON modes write one document to stdout followed by a newline. A completed
check can produce a report even on exit 1 or 2. A refusal writes a diagnostic
to stderr and can leave stdout empty. Warnings also go to stderr, as does
child output under `gates --json`. `fold` writes a commit draft to stdout,
`show` writes a body and `brief` writes the worker brief.

## Stable JSON

Ignore unknown keys. Keep `null` distinct from empty arrays and absent fields.

### status --json

The object has exactly `{ prefix, docs, active, queue, deferred, triage, minor, archive }`.
`prefix` and `docs` are the configured strings. `archive` counts archived tasks,
including folded records and excluding entries closed into a batch.

Each of the five arrays identifies the task state. Every row has `id` and
`file` (task identifier and project-relative path), `title` and `created`
(strings or `null`), plus the following keys.

| Array | Additional keys | Meaning |
|---|---|---|
| `active` | `cost`, `taken` | Taken header text or `null`. |
| `queue` | `cost`, `order` | Integer rank or `null`, in queue order. |
| `deferred` | `cost`, `deferred` | Reason text or `null`. Without a Reason field, the first nonempty non-field line supplies the reason. |
| `triage` | `cost` | No other fields. |
| `minor` | `cost`, `area` | Raw Scope text including Markdown or `null`. Rows sort by area, missing areas last. |

`cost` is the Cost header text or `null`. Outside `minor`, only a recognized
cost level produces text. A minor row keeps the raw value.

### readiness --json

`readiness N --json` reads the task and, for an archived directory, its
`result.md`. Folded records and entries closed into a batch are refused.
The report describes recorded evidence without independently verifying it.

| Key | Value |
|---|---|
| `id`, `title` | Task identifier and title strings. The slug supplies a missing title. |
| `outcome` | `completed`, `rejected`, `merged into <id>` or `null` when unnamed. |
| `status` | `supported`, `issues`, `unknown` or `not-applicable` (a named outcome other than completion). |
| `criteria` | Array of `{ id, text, state, explanation }`. Each valid criterion carries its response. `state` is `SUPPORTED`, `UNMET`, `UNVERIFIED` or `UNKNOWN`. A missing response has `explanation: null`. |
| `gaps` | `{ state, entries }` with state `none-claimed`, `recorded`, `unknown` or `invalid` and an array of strings. |
| `issues` | Array of `{ file, section, code, line, id }`. `file` is `task` or `result`. `section` is `criteria`, `gaps` or `null`. `code` is a diagnostic string. The one-based line number and criterion id can each be `null`. |
| `rules` | Array of `{ id, enabled, state }` for `require-criterion-responses` and `require-supported-criteria`. `enabled` is boolean. `state` is `met`, `unmet`, `unknown` or `not-applicable`. |

### gates --json

The report is `{ gates, total, green, skipped, outOfScope, scope, tree }`.
Read the results from `gates` in configuration order. Processing stops at
the first failure unless `--keep-going` is set. Commands after an early stop
have no rows.

- A command that ran or failed to start has `{ command, code, signal, error, ms, when }`.
  `code` is an integer or `null`, `signal` and `error` are strings or `null`,
  and `ms` is elapsed time in milliseconds. `when` is an array of glob strings
  or `null` for an unconditional command.
- A scope skip has `{ command, when, skipped }` with a string reason in `skipped`.
- `total` counts configured commands. `green` counts rows with `code: 0` and
  `error: null`. `outOfScope` counts scope skips. The numeric `skipped` counts
  all unexecuted commands, so `skipped = outOfScope + total - gates.length`.
- `scope` is `null` without a computed path set. Otherwise it is
  `{ source, base, prefix, dropped, paths }`. `source` is `worktree` or
  `base+worktree`. `base` is the ref or `null`. `prefix` is the project path
  prefix in Git, `dropped` counts excluded paths outside it and `paths` is
  the sorted array of changed project-relative paths.
- `tree` is `null` without a Git snapshot. Otherwise it is `{ head, clean, dirty }`
  after the run. `head` is a commit hash or `null`, `clean` is boolean and
  `dirty` is a single porcelain string with project-relative paths.

`gates --dry-run --json` returns only `{ gates, total, dryRun: true }`.
Each configured entry has `{ command, when }`. No command runs.

### tracks --json

`{ tracks, total }` lists every other worktree and local branches without a
worktree (excluding the current branch) with pending task commits or an
inconclusive commit check. `total` is the array length.

Each row has `{ kind, path, branch, head, merged, pending, dirty, prunable, locked }`.

- For `kind: "worktree"`, `path` names the worktree, `branch` is its name or
  `null` when detached, and `head` is its commit hash or `null`. `prunable` and
  `locked` are booleans from Git.
- For `kind: "branch"`, `branch` names the branch, `path`, `head` and `dirty`
  are `null` and both flags are `false`.
- `merged` is true only when Git confirms the ref is an ancestor of `HEAD`.
  `pending` lists `<short hash> <subject>` strings for commits outside `HEAD`
  whose subjects start with `<prefix>-<digit>`. A failed query gives `null`.
- `dirty` is an array of raw `git status --porcelain --untracked-files=normal`
  lines, including the status columns. An empty array means clean. A prunable
  worktree or failed query gives `null`.

```json
{
  "tracks": [
    {
      "kind": "worktree",
      "path": "/work/track-a",
      "branch": "track-a",
      "head": "0123456789abcdef0123456789abcdef01234567",
      "merged": true,
      "pending": [],
      "dirty": [
        " M a.txt",
        "?? new.txt"
      ],
      "prunable": false,
      "locked": false
    }
  ],
  "total": 1
}
```

### links --external --json

`{ total, ok, dead, unverified, results }` counts distinct HTTP(S) URLs without
fragments, overall and by class. Each result is `{ url, class, status, error }`.
`class` is `ok`, `dead` or `unverified`. An HTTP response supplies a numeric
`status` and `error: null`. A request failure gives `status: null`, an error
code or name and class `unverified`. Any dead link takes precedence on exit.

### seed --scan --json

`{ gates, subsystems, total }` lists candidates. Gate rows have
`{ command, evidence }` and subsystem rows have `{ name, evidence }`.
These row fields are strings. `total` counts subsystems only.

## Commands that write

`init`, `new`, `mv`, `archive`, `fold`, `adr`, `seed --queue-reference`,
`upgrade` and configured gate commands can change files. An ordinary
validation refusal leaves the tree unchanged. Multi-task moves do not roll
back a filesystem failure after an earlier move.

## Worker and approver

The worker changes only its assigned branch, verifies the result and commits.
The approver reviews, archives, writes `result.md`, folds records and performs
triage. An orchestrator assigns isolated tracks and acts as approver. A
reviewer is read-only and reports findings without making fixes.

## Stable layout

The stable file contracts are `backslop.json`, the managed `AGENTS.md` block,
task records, ADRs, the glossary and the archive journal. `docs/README.md` is
the living-document root. The static `skills/` package ships the optional
project-scoped `backslop-writer` documentation review skill.

## Change the contract

When a caller-visible command, field or JSON shape changes, update this page,
the CLI reference, the README and the ADR that owns the decision. A new ADR is
needed only for a hard-to-reverse choice with a real trade-off.

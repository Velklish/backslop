# Glossary

Project prose uses one name for each concept. `Code` is the identifier used by
the implementation; `—` means that no identifier exists. Evidence points to a
current source file and symbol or to a reference section. Definitions stay
short so the glossary remains useful to agents and people.

## Terms

| Term | Code | Definition | Evidence |
|---|---|---|---|
| task | `task` | A work record named `<prefix>-N-<slug>.md` in one status directory. | [src/lib/tasks.ts](../src/lib/tasks.ts), `scanTasks` |
| finding | — | A side discovery numbered `N.k`, filed under its parent task. | [src/lib/new.ts](../src/lib/new.ts), `--parent` |
| cost | `cost` | The impact label `critical`, `major` or `minor` on a finding. | [src/lib/tasks.ts](../src/lib/tasks.ts), `parseCost` |
| batch | `batch` | A task that closes minor findings; a multi-number `mv` call is not a batch. | [src/lib/archive.ts](../src/lib/archive.ts), `archiveInto` |
| status | `STATUSES` | The directory that represents a task state: triage, queue, active, deferred or minor. | [src/lib/config.ts](../src/lib/config.ts), `STATUSES` |
| rank | `order` | The integer Order field that places a task in `queue/`. | [src/lib/tasks.ts](../src/lib/tasks.ts), `placeInQueue` |
| triage | `triage` | The directory for entries awaiting a next-step decision. | [templates/en/docs/backlog/README.md](../templates/en/docs/backlog/README.md) |
| archive | `archive` | A closed task directory before fold, or its journal record after fold. | [src/lib/archive.ts](../src/lib/archive.ts) |
| journal | `LOG.md` | The append-only file containing one line for each folded task. | [src/lib/log.ts](../src/lib/log.ts), `parseLogLine` |
| fold | `fold` | Converts an archive directory into a journal line and commit draft. | [src/lib/fold.ts](../src/lib/fold.ts), `draftOne` |
| revision | `bodyRev` | The commit from which `show` retrieves a folded task body. | [src/lib/fold.ts](../src/lib/fold.ts), `bodyRev` |
| outcome | `outcome` | The completion state recorded in `result.md` and the journal. | [src/lib/log.ts](../src/lib/log.ts), `outcomeFromResult` |
| header | `FIELD_NAMES` | The named fields between a task title and its first section. | [src/lib/tasks.ts](../src/lib/tasks.ts), `FIELD_NAMES` |
| evidence | `evidence` | A path, command or output that supports a claim. | [reference/04-verification.md](reference/04-verification.md) |
| gate | `gates` | A configured command that must pass before hand-off. | [src/lib/config.ts](../src/lib/config.ts), `gateEntry` |
| lint gate | — | One numbered documentation or tracker check performed by `lint`. | [src/lib/lint.ts](../src/lib/lint.ts), `lintProject` |
| skeleton | — | The config, docs and managed instructions written by `init`. | [src/lib/init.ts](../src/lib/init.ts), `run` |
| managed block | `BLOCK_MARKERS` | The generated section between the two backslop markers in `AGENTS.md`. | [src/lib/config.ts](../src/lib/config.ts), `BLOCK_MARKERS` |
| skill package | — | The static project-scoped documentation review skill under `skills/backslop-writer/`. | [skills/backslop-writer/SKILL.md](../skills/backslop-writer/SKILL.md) |
| seed | `seed` | The command that inventories documentation candidates for an agent. | [src/lib/seed.ts](../src/lib/seed.ts), `scan` |
| run | — | One portion of work performed alone or with workers. | [reference/05-orchestrator-contract.md](reference/05-orchestrator-contract.md) |
| track | `track` | An isolated direction of a run with its own worker and files. | [src/lib/tracks.ts](../src/lib/tracks.ts), `tracks` |
| brief | `brief` | The self-contained assignment printed for a worker. | [src/lib/brief.ts](../src/lib/brief.ts), `brief` |
| placeholder | `placeholders` | A declared `{{name}}` value that rendering replaces in a template. | [src/lib/templates.ts](../src/lib/templates.ts), `placeholders` |
| worker | — | The role that changes, verifies and commits on its assigned branch. | [ROLES.md](ROLES.md) |
| approver | — | The role that reviews, archives, records results and folds work. | [ROLES.md](ROLES.md) |
| orchestrator | — | The session that assigns tracks and acts as approver for the run. | [reference/05-orchestrator-contract.md](reference/05-orchestrator-contract.md) |
| reviewer | — | A fresh read-only session that reports findings without fixing them. | [reference/05-orchestrator-contract.md](reference/05-orchestrator-contract.md) |
| ADR | `adr` | A numbered architectural decision linked from this index. | [src/lib/adr.ts](../src/lib/adr.ts), `run` |
| pin | `cli` | The exact versioned command stored in `backslop.json`. | [src/lib/config.ts](../src/lib/config.ts), `parseCli` |
| stamp | `version` | The tool version that last wrote the project layout. | [src/lib/init.ts](../src/lib/init.ts), `run` |
| release source | `source` | The Git repository from which upgrade resolves release tags. | [src/lib/upgrade.ts](../src/lib/upgrade.ts), `listReleaseTags` |
| mutation probe | `probe` | A deliberately broken check used to prove a new test catches a defect. | [templates/en/probe/breakage.md](../templates/en/probe/breakage.md) |
| owner | — | The person who decides goals, queue order and disputed findings. | [ROLES.md](ROLES.md) |
| comment block | `commentBlocks` | Consecutive code lines containing only a comment. | [test/contract/validation/comment-scan.mjs](../test/contract/validation/comment-scan.mjs), `commentBlocks` |
| living documentation | — | Root README files and docs Markdown outside task records and archive records. | [src/lib/mdwalk.ts](../src/lib/mdwalk.ts), `livingDocEntries` |
| glossary gate | — | The lint check for terms, evidence pairs, definition size and banned terms. | [src/lib/lint.ts](../src/lib/lint.ts) |

## Retired terms

These are unconditional bans in living prose. The replacement is the only
allowed project term; quoted historical records are not rewritten.

| Do not use | Use | Why |
|---|---|---|
| inbox | triage | The directory and concept have one name. |
| backlog index | status | The command prints the summary; no index file exists. |
| team lead | orchestrator, approver | Roles are named by their work. |
| line of work | track | A run direction has one name. |
| template slot | placeholder | `{{name}}` is a template placeholder. |

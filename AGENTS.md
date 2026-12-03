# backslop — the tool's repository

## Repository

- `bin/` and `lib/` hold the CLI; `templates/` holds everything the tool lays into a project; `test/` holds the tests; `docs/` holds this repository's backlog, decision log and reference.
- This repository runs its own backlog with the tool: the command here is `node bin/backslop.js`.
- How the tool works now, by subsystem: [`docs/reference/README.md`](docs/reference/README.md).
- What an orchestrator may rely on is described on its own reference page: [`docs/reference/05-orchestrator-contract.md`](docs/reference/05-orchestrator-contract.md).
- Where a command, a lint gate or a migration lives in `lib/` is described on the module-map reference page: [`docs/reference/06-module-map.md`](docs/reference/06-module-map.md).

## Templates are the source

- A process rule changes in `templates/en/**`, the source layer. Its Russian twin in `templates/**` keeps the same file set and changes in the same commit.
- `templates/vendor/` is third-party text outside both layers: no twin, no rendering; each skill's `SOURCE.md` records its upstream and modifications.
- `docs/backlog/README.md`, `docs/archive/README.md`, `docs/ROLES.md` and the header of `docs/archive/LOG.md` above its first journal line are rendered from the template of this repository's `lang`. A change to one of those templates updates its rendered file in the same commit.
- Every other file in `docs/` is project content and diverges from its template on purpose.
- `backslop.json` has `tools: []`: `init` writes no adapter outputs here.

## Language

Original prose in this repository is English, including current tracker cards and archive titles and outcomes. Russian is allowed in the Russian template twins and `templates/i18n/ru.mjs`, and in identified verbatim diagnostics or multilingual input. `test/english-only.test.mjs` scans tracked files for U+0400–U+04FF and names unexplained hits as file:line. Its evidence exceptions name the exact path, entry, literal and source; they exempt neither a whole tracker file nor adjacent prose. Preserve original evidence bytes and historical task bodies; see [repository language evidence](docs/reference/04-verification.md#repository-language-evidence).

## Contributor invariants

- Node >= 20, standard library only: no dependencies.
- Keep the current tracked tree about backslop. Use self-contained generic reproductions instead of another project's implementation, ownership or run history; retain uncertainty and the underlying issue. Use symbolic checkout paths and public example URLs. Supported integrations, third-party licenses and vendor provenance remain named. Journal anchors, ids, slugs, dates, revisions and row order are historical keys: preserve them while normalizing current outcome and title prose. Historical task bodies stay in Git. The structural guard and its review limits are in [repository content boundary](docs/reference/04-verification.md#repository-content-boundary).
- Every user-facing message goes through `msg(lang, en, params)` from `lib/i18n.js`, with the project language (`cfg.lang` where a config is loaded). An unknown language gives the English text. The English text is the key, with `{name}` placeholders filled from `params`; its Russian text is an entry of `templates/i18n/ru.mjs`, and `test/i18n.test.mjs` fails on a key without an entry and on an entry no code uses. JSON output is language-neutral.
- A printed path goes through `toPosix` from `lib/util.js`.
- Windows is supported. A test that cannot run on win32 carries `skip: process.platform === 'win32'` and says why.
- A new `{{placeholder}}` in a template is declared in `TEMPLATE_KEYS` in `lib/templates.js`.
- A new command, lint gate or migration is added as the module-map reference page describes.

## Contract changes

- A behaviour change of a command updates `docs/reference/`, README and CHANGELOG in the same pass.
- A contract change — file formats, commands, the composition of `status --json` — needs an ADR: a new one for a new question, or the ADR that decides the question rewritten in place (docs/README.md, principle 2). What the contract covers is listed in [05 § What is stable](docs/reference/05-orchestrator-contract.md#what-is-stable).

## Verification protocol

- An unverified item of a card starts with the [protocol](docs/reference/04-verification.md): steps 1–4 for a bug, step 5 for dead code, step 6 for deleting a test. The evidence requirements of step 7 always apply.

## Gates

- `node bin/backslop.js gates` runs the `gates` field of `backslop.json`: `node bin/backslop.js lint` and `npm test`.
- Confirm a `lint` gate with a red probe in `test/lint.test.mjs`.
- `backslop.json` has no `probe` field, so the managed block names no probe command: commit first, then break the code by hand.

## Commits and branches

- `origin` has only `main`; there are no merge requests.
- Workers may use local branches or worktrees; `.claude/worktrees/` is ignored.
- Each task reaches `origin` as one acceptance commit, or as two in the attachment branch of the acceptance recipe.
- A commit that is not a task's starts with `BS: …` (filing, triage, recorded decisions) or has the release form `Release vX.Y.Z: version bump`.

## Comments

- In `lib/`, `test/`, `bin/` and `scripts/`, a comment is at most two lines, each at most 100 code points.
- A nuance that does not fit goes to the docs; the code keeps a short pointer, only where the nuance cannot be found without it.
- No origin notes (task numbers, dates, review remarks) and no restating of the code below.
- `test/comment-length.test.mjs` checks only length and width. Origin notes are held by the author and the reviewer.
- There is no debt list: every block over the limit fails wherever it is.

## Release

This section is the only description of the release procedure. The tool is not published to npm, and the default `cli` of `init` stays the GitHub form.

1. New CHANGELOG entries go under an unversioned top heading `## Unreleased`.
2. `npm run release -- X.Y.Z --bump` renames that heading to `## vX.Y.Z — <date>`, writes `version` in `package.json` and runs `init` with the same `node` to stamp `backslop.json`.
   - It refuses when X.Y.Z is not above the current version, and when the top section is already versioned (`## v1.2.3 — date`, `## [1.2.3] - date`, `## 1.2.3`). `--bump` with `--no-publish` is a refusal too.
   - The checks on `package.json` and `CHANGELOG.md` run before the first write; `init` runs last. If `init` refuses, both files stay bumped with the old stamp: `git checkout -- package.json CHANGELOG.md`.
   - `lint` catches drift between the three numbers and a stale install pin in README.md or AGENTS.md prose; `--bump` does not move such a pin.
3. Review the diff and commit it as `Release vX.Y.Z: version bump`. Until the tag, `merge-changelog` treats the bumped section as unreleased.
4. `npm run release -- X.Y.Z --no-publish` from a clean `main`:
   - the checks: `version` in `package.json` equals the argument; no tag `vX.Y.Z` locally or in `origin`; after `git fetch origin`, local `main` is a fast-forward from `origin/main` (it may be ahead);
   - the gates: `npm test`, `npm run lint`, `npm pack --dry-run`, and the tree is still clean;
   - a local tag `vX.Y.Z`, `git push --atomic --dry-run origin main vX.Y.Z`, then the atomic push of `main` and the tag;
   - `.claude/worktrees/` is ignored and does not fail the clean-tree check;
   - never run it without `--no-publish`: that form runs `npm publish`.
5. After a failure past the tag: an atomic-push failure with HEAD unchanged is finished by the `next:` command; in every other case `git tag -d vX.Y.Z`, fix (commit if HEAD changes), rerun step 4 — step 4 refuses while the local tag exists.
6. Open a new `## Unreleased` heading before the next entry, in a `BS: …` commit.

<!-- backslop:start -->
## Tasks and decisions — backslop

The task tracker and decision log live in `docs/` and are managed with `node bin/backslop.js` (configuration: `backslop.json`, task prefix: `BS`). There is no task list in files: `node bin/backslop.js status` prints active work, the queue, deferred work, triage, and minor entries by scope. The operating rules are in `docs/backlog/README.md`, who decides what in `docs/ROLES.md`; terms are in `docs/GLOSSARY.md`. The layout version is the `version` field in `backslop.json`; update backslop with `node bin/backslop.js upgrade` when you decide to, not because of someone else's commit.

**Agent startup (before task selection or implementation).** Read `tools` and `cli` in `backslop.json`. If your current harness is selected, run `node bin/backslop.js lint --require-adapter <tool>` from the project root, replacing `<tool>` with your current harness id: `claude`, `cursor` or `codex`. This read-only check requires only that configured adapter's outputs even when Git ignores them. Missing or invalid outputs of another adapter do not trigger startup repair. If it reports missing or invalid outputs of your current adapter, run `node bin/backslop.js init` with no selection, hook, language or upgrade flags, then repeat the check. When it passes, do not initialize again. With `tools: []` or an unselected harness, do not add an adapter. Use `node bin/backslop.js lint --require-adapters` separately to diagnose all configured adapters. Other lint errors still need their own fix; they are not a reason to keep rerunning init.

Use exactly the project's configured CLI, including its pin and quoting. Preserve config values, documents, task status/order, custom `CLAUDE.md`, unmanaged `AGENTS.md` text and foreign harness settings. A missing CLI, denied access, invalid config, unsafe path or foreign-file conflict is a blocker: report the exact command and refusal, do not substitute an unpinned CLI, overwrite foreign files, install globally or request credentials in chat. After restoration, read the applicable generated instructions directly if the current session has not discovered them: `.claude/skills/backslop-task/SKILL.md`, `.cursor/rules/backslop-task.mdc` or `.agents/skills/backslop-task/SKILL.md`. Restart only if a required harness capability needs it, and name that capability; generated files alone do not prove a role or MCP server is running.

**Skills (when an adapter is selected):** `backslop-task` — the lifecycle of one task; `backslop-batch` — a worker run by tracks; `backslop-seed` — populate documentation after installation; `backslop-writer`, `backslop-techdoc` and `backslop-humanizer` — the documentation currency and style pass, and the writing rules it applies.

When an adapter is selected, before a release commit, run the `backslop-writer` pass in release mode over the diff since the previous tag.

**Change procedure.** There are two roles: the worker implements and verifies (steps 1–4), the approver accepts and closes (5–7); a single agent performs both roles in order.

1. **Task.** Take the first queued task (`node bin/backslop.js status`) or create one: `node bin/backslop.js new <slug> --title "…"` puts it in triage; `--queue` puts it directly in the queue. A small change without a tracker record is allowed if one pass fully implements it and it does not change a contract. A finding carries a cost label: fix `critical` now, fix `major` within the current task's scope now, file `major` outside it with `node bin/backslop.js new <slug> --parent N[.M]`, then fill the `Evidence:` line of its Context, and file `minor` with `node bin/backslop.js new <slug> --parent N[.M] --minor --evidence "…"` — without evidence the command refuses. A `major` or `critical` hypothesis is filed with `node bin/backslop.js new <slug> --parent N[.M] --minor --cost <level> --hypothesis --evidence "…"`; only a minor finding uses plain `--minor --evidence`. For a run, make one planning commit containing only the tasks it creates and the track it takes: run `node bin/backslop.js new` for each task and one `node bin/backslop.js mv N M K active` for the track. A task taken later in the run goes into the next planning or acceptance commit, never a separate take commit.
2. **Change.** Reverse a previous decision by clean removal, without strikethroughs or “cancelled” notes. Preserve the style of the existing file. Use terms from the glossary; if a required term is missing, propose it to the owner rather than silently inventing it.
3. **Documentation in the same pass.** An undocumented change is incomplete: update the relevant `docs/reference/` section, the affected subsystem README, and CHANGELOG. An architectural decision needs `node bin/backslop.js adr <slug>` and a row in `docs/README.md`; a new decision on a question already decided rewrites that ADR. A documentation fix carries a check that fails on the old text: a `quote:` block, a test or a lint rule. Documentation does not cite tasks: state the contract, the rationale or the measurement.
4. **Gates before reporting.** `node bin/backslop.js gates` is green: the commands in `gates` in `backslop.json`, the exit code of each, and the “gates N, green M” count. An entry with a `when` scope is skipped on untouched paths: a skip goes into the separate “not run N” number, never adds to the green count, and is named in the report on a line of its own. Commit to your branch with the `BS-N:` prefix before reporting; nothing stays uncommitted. For a committed branch, run `node bin/backslop.js gates --require-clean --base <base>`, where `<base>` is the commit before the task was taken: without `--base` only uncommitted paths count and scoped gates are skipped.
5. **Acceptance and archive** are one approver pass: review the diff, run `node bin/backslop.js archive N`, complete `result.md` (outcome, what was done, verification), run `node bin/backslop.js fold N > "$(git rev-parse --git-dir)/BACKSLOP_DRAFT-N"` — it folds the directory into a `docs/archive/LOG.md` line and prints the task body on stdout as a task-specific commit message draft outside the working tree. Replace `N` with the task number in the command and filename. Do not commit between `archive N` and `fold N`: that commit would become the journal line's revision, and a squash would drop it from history. The final acceptance commit carries the draft as its message: `git add -A`, `git reset --soft <base>`, `git commit --cleanup=verbatim -F "$(git rev-parse --git-dir)/BACKSLOP_DRAFT-N"` — keep the body; a `fixup` onto the worker's commit discards the draft. **Attachment branch:** while the task directory holds an attachment, `fold` refuses until the attachment is in `HEAD`, so squash first, with the directory in the tree: `git add -A`, `git reset --soft <base>`, `git commit -m "BS-N: <what was done>"`; then run `node bin/backslop.js fold N > "$(git rev-parse --git-dir)/BACKSLOP_DRAFT"` and commit its result with `git add -A` and `git commit --cleanup=verbatim -F "$(git rev-parse --git-dir)/BACKSLOP_DRAFT"`. The journal line names the squash commit, which keeps the directory with its attachments; the task reaches the main branch as those two commits, and nothing is squashed after the fold. On Windows, run this recipe in Git Bash.

   Before publishing, follow “Verify before publication” in `docs/archive/README.md`. For a line without a revision, keep the saved draft until verification passes and compare the complete embedded block of the exact final commit with it, including the result and all folded minor bodies. Disregard only an intentional subject edit. For a named revision, verify reachability from the final commit and the expected archive paths; unavailable history is unverified. Stop and report failed checks before publication. Run `node bin/backslop.js show N` and `node bin/backslop.js show N.k` for newly folded entries separately to check retrieval, not completeness.

6. **Triage review** follows closure immediately and is complete when every entry still in `triage/` has a named next step: merged, moved, or closed by the owner’s decision (`docs/backlog/README.md`, § Triage cadence). A next step is, for example, a merge into another task, a clarified wording, `node bin/backslop.js mv N queue`, or `node bin/backslop.js mv N deferred` with a return condition. Ask the owner only before rejecting an entry.
7. **Commit.** Start the message with the task number: `BS-N: <what was done>`. A task reaches the main branch as one commit, or as two in the attachment branch of step 5: review fixes are squashed into the acceptance commit of step 5, and so is a separate planning or take commit when it took this task alone, contains only this task's creation and take, and `git rev-list <take>..HEAD` prints nothing: the `reset --soft` of step 5 goes to `<take>^`. Otherwise the planning or take commit stays a commit of its own and the acceptance commit says so: the acceptance of one task never absorbs the take of another, and the `reset --soft` goes to `<head>`, main’s head immediately before the current integration, never to a take commit that took several tasks, which would replace the earlier acceptances above it and lose their drafts. After it, commit the changes of the triage review of step 6 as a separate commit with the subject `BS: triage after BS-N`, so task N's commit carries no status moves from that triage review. Nothing is squashed after the fold — a squash would discard the draft, the only storage of the task body. `node bin/backslop.js lint` is green on the final commit; then push. Before removing either the worktree or branch, prove that the current task branch tip is integrated into the intended target branch (and the MR merged when applicable), and that the task session has ended. For ordinary integration, prove that exact current tip is an ancestor of the intended target. For squash or cherry-pick, verify that the current tip is still the exact reviewed worker head and that its complete reviewed delta, including deletions and replacements, is present in the actual accepted result, except for recorded intentional resolutions as in batch step 3. If any proof is incomplete or there are unexplained differences, stop and retain both; go to the owner. Retain the exact proven tip, and ensure the stopped task session and any other known writer cannot change the branch during cleanup. After proof, remove the worktree with `git worktree remove <path>` without `--force`. Immediately before any branch deletion, re-read the branch tip and compare it with the retained proven tip; if it moved or cannot be read, stop and retain the branch. Only then try `git branch -d <branch>`. Do not treat `-d` succeeding as proof: it can use the branch upstream instead of the intended target. If `-d` refuses after the proven squash or cherry-pick integration, `git branch -D <branch>` is allowed only while the branch head remains that exact reviewed head; otherwise stop and go to the owner. `tracks` is read-only and cannot prove squash integration or that a session ended. If an orchestrator or session bus created the worktree, its owner handles cleanup; do not repeat it.

Worker boundaries: change only the assigned branch or worktree; create new finding files only with `node bin/backslop.js new`; never edit, move or archive an existing task file (no `mv`, no `archive`); do not touch `docs/archive/`; closure and triage belong to the approver.

**Talking to the owner.** A message to the owner — a question, a status, a run report — is read without the queue, the run or your context open. A question is answered from its own text: it says what is asked, why, and what each answer changes, so the owner decides rather than presses the recommended option. Use no term or abbreviation you coined yourself (a worker slug, “piece”, a review code such as F1); a definition new to the owner is used only after they confirm it. Name a task by its number and its title, `BS-N — <title>`, never by the number alone: the title goes at the first mention in a message, in every heading and in every table row; later mentions in the same paragraph may use the number alone; each list item counts as a paragraph.
<!-- backslop:end -->

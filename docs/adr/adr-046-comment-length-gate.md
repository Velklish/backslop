# ADR-046: Comment-length gate

**Status:** Accepted

## Decision

Comments in `src/`, `test/` and `scripts/` are at most two lines, with
no line wider than 100 code points. The lexer counts standalone blocks,
inline multi-line block comments and tail comments after code. A regexp literal
after a closing brace remains a regexp literal rather than a comment boundary.

## Consequences

Names and structure carry nuance in code. Only public contracts and
architectural decisions belong in `docs/`; long comments are not evicted there.
The rule is protected by `test/contract/validation/comment-length.test.mjs` and its lexer tests.

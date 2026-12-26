# 04. Finding verification

This protocol is for claims about a task, a dead path or a removed test. It
keeps an absence of evidence distinct from a successful check.

## Protocol

1. State the observable claim and its scope.
2. Locate the implementation, caller and documentation that should support it.
3. Run the smallest check that can fail when the claim is false.
4. Record the exact command, exit code and relevant output or path.
5. For dead code, prove that no supported caller, export or generated path uses
   it. For a test deletion, prove that the behavior is covered elsewhere or no
   longer exists.
6. Repeat a red probe when the claim depends on a new lint or test rule.
7. Report unresolved uncertainty as `UNVERIFIED` with its consequence.

## Evidence rules

Evidence is a file path, source symbol, command or captured output. A task may
not call a hypothesis completed merely because a check was not run. Historical
archive records retain their identifiers and wording; current documentation
must use the glossary and remain English in this repository.

The content boundary is the repository root. Structural checks reject concrete
private checkout paths and private-network URLs while allowing symbolic paths,
generic usernames and public example URLs. They do not prove that a product
name or implementation story is relevant.

Before publication, compare a fold draft with the exact final commit or verify
the journal revision and every expected archive path. Run `show N` separately
to check retrieval; its successful exit does not prove that the complete body
was published.

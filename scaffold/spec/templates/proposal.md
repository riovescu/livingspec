---
id: P-000
type: decision            # requirement | decision | constraint
title: TODO state the outcome, not the topic
area: TODO
governs: []               # globs from the repo root, e.g. ["src/Invoicing/**"]
tests: []                 # test names that prove it; or leave empty and put `covers <record id>` in a comment above each test
implements: []            # requirements this decision exists to satisfy, e.g. ["[[REQ-012]]"]
depends-on: []            # agreed records this only makes sense on top of, e.g. ["[[DEC-019]]"]
supersedes: []            # agreed records this replaces entirely, e.g. ["[[DEC-019]]"]
amends:                   # one agreed record whose text this replaces, keeping its id, e.g. "[[DEC-031]]"
conflicts-with: []        # every agreed record this contradicts; each must also be in supersedes or amends
sources: []               # files in spec/sources this came from, e.g. ["[[sources/2026-11-03-kickoff.md]]"]
---
## Statement

TODO What is true once this is agreed, in sentences that can be checked.

## Why

TODO The reason, including the concrete situation that forced the question.

## Rejected

TODO Alternatives considered and what ruled each out. Delete this section if there were none.

## Acceptance

TODO How to tell the code satisfies this.

## Proposal notes

TODO What prompted this, and the code and tests that would change. This section is dropped on ratification.

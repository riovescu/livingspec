---
name: propose
description: Write a proposal to add, amend or supersede a product spec record. Use whenever work uncovers a gap in the spec, a contradiction between records, a record the code cannot satisfy, a decision the user makes in conversation that the spec does not yet hold, or a suggested change the user turns down for a reason that will still hold later. Also use it in place of writing an ADR.
---

# Write a spec proposal

A proposal is a draft record waiting for the user to agree to it. You write it; only the user ratifies it.

This skill is for technical records: decisions and constraints. If the gap is about what the product should do for its users, it belongs to the product owner: use `living-spec:ask` to put the question to them, or `living-spec:interview` if they are the person in this session.

## First: is it worth a record?

Write a proposal only if the decision is hard to reverse, would surprise a later reader without context, and came from a real trade-off between alternatives. If any of the three is missing, put it in the code and the commit message and tell the user you did not propose it.

Decisions that usually pass:

- **Architectural shape**: "the write model is event-sourced; the read model is projected into Postgres".
- **How parts of the system talk to each other**: "ordering and billing communicate through events, not synchronous calls".
- **Technology that is hard to swap out**: database, message bus, auth provider, deployment target. Not every library: only the ones that would take months to replace.
- **Ownership and scope boundaries**: "customer data is owned by the customer module; others refer to it by id only". The explicit no's are as valuable as the yes's.
- **Deliberate departures from the obvious path**: "hand-written SQL instead of the ORM, because…". Anything a reasonable reader would assume was done the other way. These stop the next person "fixing" something deliberate.
- **Constraints not visible in the code**: compliance rules, partner contracts, response-time promises.
- **Alternatives rejected for non-obvious reasons**, including a suggested change the user turned down for a reason that will still hold later. The record is mostly its Rejected section, so the suggestion is not made again.

## Then: settle what it depends on

A decision usually hangs on others. Before writing, list the questions this one depends on and the ones that depend on it. Look up what can be looked up (the code, the existing records). Ask the user the rest, a few at a time, starting with those nothing else is waiting on, each with the answer you would recommend. Write the proposal when nothing it rests on is still assumed.

## Steps

1. Check that it is not already covered. Search `spec/records/` and `spec/proposals/` for the topic. If an agreed record covers it, there is nothing to propose. If an open proposal covers it, edit that proposal.

2. Create the file with the next free number:

   ```
   node spec/tools/new-proposal.js "<title>" --type <requirement|decision|constraint> --area <area>
   ```

   The title states the outcome, not the topic: "Invoice export goes through the outbox", not "Invoice export". Reuse an area name from the index where one fits.

3. Fill in the frontmatter. References to other records are written as quoted wikilinks, `"[[DEC-019]]"`, so they resolve in Obsidian; the tools read them back as plain ids.
   - `governs`: globs, relative to the repo root, for the code this record constrains. Be as narrow as is true. Quote each glob: `["src/Invoicing/**"]`. For code in another repository that `spec/CORE.md` names under `## Repositories`, put the name in front: `["backend:api/reports/**"]`, with the path from that repository's root (`node spec/tools/repos.js` lists the names). If the repository is not named yet, ask the user before adding it to `CORE.md`.
   - `tests`: names of the tests that prove it, if any exist or you are writing them, exactly as they are in the code: ratifying, marking built and `impact.js --gaps` report a name found nowhere in the repository or in the named ones. Leave it empty when the tests say which record they cover in a comment (`// covers DEC-031`), which can only be written once the record has its id.
   - `implements`: for a decision, the requirements it exists to satisfy, e.g. `["[[REQ-012]]"]`. A decision with no requirement behind it is a signal: either the requirement is missing from the spec, or the decision is not needed.
   - `depends-on`: agreed records this one only makes sense on top of. The test: if that record were reversed tomorrow, would this one have to be rethought? List direct dependencies only.
   - `supersedes`: agreed records this one replaces entirely, e.g. `["[[DEC-019]]"]`. They are marked superseded when it is ratified.
   - `amends`: one agreed record whose text this proposal replaces while keeping its id, e.g. `"[[DEC-031]]"`. Use it for a correction or refinement; use `supersedes` when the decision itself changed.
   - `conflicts-with`: every agreed record this contradicts. Each must also appear in `supersedes` or `amends`, or ratification is refused.

4. Write the body. Each section should hold up for a reader who was not in this conversation.
   - Use the terms in `spec/GLOSSARY.md` exactly. If the proposal needs a word that is not there, or uses one loosely, settle the term first.
   - **Statement**: what is true once this is agreed, in sentences that can be checked. When the text mentions another record, write it as a wikilink: `[[DEC-031]]`. One record, one decision. If you wrote "and" between two independent things, split it into two proposals.
   - **Why**: the reason, including the concrete situation that forced the question. This is the part that stops the decision being reopened.
   - **Rejected**: the alternatives considered and what ruled each out. Leave the section out if there were none.
   - **Acceptance**: how to tell the code satisfies it.
   - **Proposal notes**: what prompted this, and the code and tests that would have to change. This section is dropped on ratification.

5. If the proposal supersedes or amends a record, run `node spec/tools/impact.js <that record id>` and list the affected records in Proposal notes. Each of them rests on what you are changing, so say for each whether it still holds.

6. Tell the user: the proposal id, its statement in one sentence, what it conflicts with, which records it affects, and what work is blocked until they decide.

## Rules

- Record what the user decided or what the evidence forces. Do not invent requirements to make the spec look complete.
- If you are unsure the user wants this, say so in Proposal notes and ask. An unclear proposal is still better than a silent assumption.
- Do not ratify, and do not edit anything under `spec/records/`.

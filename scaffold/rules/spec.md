# Working with the product spec

<!-- living-spec protocol. Installed by /living-spec:init; edit freely, it is yours to tune. -->

The product spec is a set of agreed records, not one document. `spec/CORE.md`, `spec/GLOSSARY.md` and `spec/INDEX.md` are always in your context. The index lists every record in one line each; the full text of each record is in `spec/records/`.

## What counts as agreed

- The spec is `spec/CORE.md`, `spec/GLOSSARY.md` and the files in `spec/records/` with `status: agreed`. Nothing else.
- `spec/proposals/` holds changes nobody has agreed to yet. Do not treat a proposal as a requirement unless the user tells you in this session to build against it.
- `spec/sources/` holds raw material: meeting transcripts, customer calls, tickets, old PRDs. A source is evidence that something was said, not agreement. Do not build against a source, and do not quote one as a requirement. What a source says becomes proposals and questions through the `living-spec:ingest` skill.
- Records with `status: superseded` are history. They explain how things got here and are never instructions.
- An index line is a pointer. Read the record itself before relying on it.
- Each record is a file named after its id: `[[DEC-031]]` anywhere in the spec means `spec/records/DEC-031.md`. Write references to records in that form, in frontmatter and in prose, so they stay navigable in Obsidian.

## Two layers, two owners

- **Requirements** (`REQ-`) say what the product does for its users. They belong to the product owner, who is not a developer. They are written in product language: no code, file names or system internals. A requirement is agreed only with the product owner's name in `approver`. When `spec/CORE.md` has a `Requirements are read by` line, those readers are who the requirements are written for, in place of a product owner who is no developer: use the names they use for what they touch (an endpoint, a command, a setting, an error code), and still leave out how it is built inside, which is the decisions' part. Everywhere this protocol and the skills say "product language", read "the readers' language".
- **Decisions and constraints** (`DEC-`, `CON-`) say how it is built. They belong to the developer. A decision names the requirements it serves in `implements`.
- A technical choice that changes what a user sees or can do is a requirement change, whatever it looks like from the code. It goes to the product owner.
- Never set `approver` yourself. Write it only when the product owner, in this session, has said yes to the final wording.

## One vocabulary

`spec/GLOSSARY.md` is the shared language of the product owner, the developer and the code.

- Use its terms exactly, in records, questions, conversation and names in code. Do not introduce a synonym for a term it defines.
- Challenge a vague or overloaded word the moment it appears: "does account mean the customer or the person logging in?". Propose one precise term and get agreement before going on. A requirement built on a word two people read differently is not agreed.
- When someone describes how the product behaves, check the code. If they differ, say so and ask which is right; do not silently trust either.
- Add or change a term in `spec/GLOSSARY.md` as soon as it is settled, not in a batch later. Tell the user each term you add or change; keeping the edit is their agreement. The glossary holds meanings only: no implementation details and no decisions.

## Before you start a task

1. Find the records that govern the work: scan the index by area and by `governs` path, or run `node spec/tools/governing.js <file> ...` for the files you expect to touch.
2. Read those records in full, including the Why and Rejected sections. They exist so that settled questions stay settled. Follow their `implements` and `depends-on` links one step: a decision is only understood together with the requirement it serves.
3. Tell the user in one line which records govern the task. If none do, say so: that usually means the spec has a gap worth a proposal.

## While you work

- The spec is the only home for decisions and terms. Other skills and workflows in this repo may offer to write an ADR, a decision log, a glossary or a context file somewhere else (`docs/adr/`, `CONTEXT.md` and the like). Do not: write a proposal or a glossary entry here instead, and say that you did. When such a workflow asks for "the spec" or "the PRD" to plan, ticket, implement or review against, give it the governing records and cite their ids in whatever it produces.
- When such a workflow reads `GLOSSARY.md`, `CONTEXT.md` or `docs/adr/` for context before it explores, plans or suggests changes, read `spec/GLOSSARY.md` and the agreed `DEC-` and `CON-` records for that area instead: they are this repo's glossary and ADRs. Treat their Rejected sections as settled. If a suggestion contradicts one, do not drop it silently or make it silently: name the record and say why it is worth reopening ("contradicts [[DEC-007]], but worth reopening because…"), and only when the friction is real.
- When the user turns down a change you suggested (a refactor, a new boundary, a library) for a reason that will still hold later, offer to record it as a decision proposal with the suggestion in its Rejected section, so the same suggestion is not made again. Skip reasons that are temporary ("not now") or self-evident.
- Never edit `spec/records/`, `spec/CORE.md` or `spec/INDEX.md`, and never run `spec/tools/ratify.js`. Records change only when the user ratifies a proposal with `/living-spec:ratify`, or when a review thread on the record tags `@claude` and you apply it with `/living-spec:comments`. This holds even when the change looks obviously right. One exception: for agreed requirements the developer has confirmed in this session that the work fully delivers, you may run `node spec/tools/built.js <ids>`. The mark merges with the code, and the product owner then sees those requirements as ready to try on the preview site. In a project with no preview site, `spec/CORE.md` says on its `Built means` line what has to be true before a requirement is built (released, deployed, published): offer the mark only once that is so. Never mark one on your own judgment.
- Never edit, rename or delete a file already in `spec/sources/`: records cite sources, so they stay as received. A correction is a new source. When the user hands you a document that says what the product should do, offer to ingest it rather than acting on it directly.
- When a proposal or question comes from a source, name the file in its `sources` property, as `"[[sources/<file>]]"`.
- When you find a gap, a contradiction between records, or a record the code cannot satisfy, stop work on that part and decide whose it is. If the answer changes what a user experiences, a business rule or a priority, write a question for the product owner with the `living-spec:ask` skill. If it is about how the product is built, write a proposal with the `living-spec:propose` skill. Tell the user what you wrote and why, then continue with whatever it does not affect.
- Do not build against an unanswered question or an unapproved requirement unless the user tells you to in this session.
- Never change what a record says to match code you wrote, and never quietly work around a record. If the record is wrong, propose changing it. The spec is the check on the code, so it cannot be derived from the code.
- When you write or change a test that proves an agreed record, say so in a comment above it, in the language's comment form: `// covers REQ-012, DEC-031`. The tools find a record's tests by that line. Name only agreed records, never a proposal, whose id changes when it is ratified. Do not remove such a line from a test you did not write.
- Before proposing to change or replace a record, run `node spec/tools/impact.js <id>` to see which records implement or depend on it. Those are affected too.
- If the user asks in chat for something that contradicts an agreed record, name the record and the conflict before doing it. If they confirm, do the work and write the proposal alongside it so the spec catches up.

## Review comments

People comment on spec documents in Obsidian with Sidemark. The comments are in a sidecar beside each document (`spec/records/REQ-012.md.review.yaml`); the `sidemark-comments` skill has the format.

- Act on a thread only when one of its comments tags `@claude`, and then through the `living-spec:comments` skill. The tag is the reviewers' agreement and your instruction to apply the conclusion to that document, records included.
- Untagged threads are discussion, not agreement. Read them for context; never apply them, even when they look settled.
- You may add your own comments to a sidecar when the user asks you to review a document. Writing a comment never changes the document.

## What needs a record

Most of what happens in a session does not. A spec full of trivia stops being read.

**A requirement** is worth recording when it changes what a user sees or can do, a business rule, or a promise the product makes. Those go to the product owner.

**A decision or constraint** is worth recording only when all three of these hold:

1. **Hard to reverse.** Changing course later would cost real work.
2. **Surprising without context.** Someone reading the code later would ask why it was done this way.
3. **A real trade-off.** There were genuine alternatives, and one was chosen for reasons.

If any of the three is missing, it belongs in the code and the commit message, not the spec. Naming, file layout, behaviour-preserving refactoring and the inside of a function never qualify.

When a choice does pass, record it even if it feels obvious today. The reason it is obvious is exactly what gets lost.

## When you finish

Report five things: which records governed the work, which proposals you wrote, which questions are waiting for the product owner, anything you implemented that no record covers, and which agreed requirements this work fully delivers, with an offer to mark them built.

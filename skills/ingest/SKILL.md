---
name: ingest
description: Turn raw material in spec/sources (a meeting transcript, customer call, ticket export, email thread, old PRD) into spec proposals and questions for the product owner. Use when the user adds or points at such a document and wants the spec to catch up with it, or says sources are waiting. Also run directly as /living-spec:ingest [path].
argument-hint: "[path to a source, or nothing for every source not yet ingested]"
---

# Ingest sources into the spec

Source, if one was given: $ARGUMENTS

A source is evidence that somebody said something. It is not agreement. Ingesting turns what a source says into proposals and questions, which people then agree to or not in the usual way. Nothing a source says reaches `spec/records/` from this skill.

## 1. Find the sources

- If a path was given and the file is outside `spec/sources/`, copy it in first, unchanged. Name it so it sorts and reads well: `2026-11-03-kickoff-meeting.md`, in a subfolder if the repo uses them (`calls/`, `meetings/`). Never move or delete the original.
- Run `node spec/tools/sources.js`. With no path given, the sources to ingest are the ones marked `new`.
- A source marked `CHANGED` was edited after it was ingested. Do not ingest it again on your own: tell the user, because records may cite the earlier text. They either restore it, or confirm the new text should be ingested.
- Take sources one at a time, oldest first, and finish each before starting the next. A later source often answers or overturns an earlier one, and that is only visible in order.

## 2. Read

Read the whole source; for a long one, read all of it in parts rather than sampling. Then read `spec/CORE.md`, `spec/GLOSSARY.md` and `spec/INDEX.md`, and read in full every agreed record, open proposal and open question in the areas the source touches.

Note who is speaking wherever the source shows it. The same sentence means different things from the product owner, a developer, a customer and a salesperson.

## 3. Sort every statement

Go through the source and put each statement that bears on the product into one bin:

- **Already agreed**: an agreed record says the same. Nothing to write.
- **Already open**: a proposal or question covers it. Add what the source contributes to that file and add the source to its `sources`; do not write a second one.
- **Product behaviour**: what users see or can do, a business rule, a priority.
  - Said by the product owner as a decision: a requirement proposal, without an approver.
  - Said by anyone else, or by the product owner as a wish, a maybe or one side of a disagreement: a question for the product owner. A customer asking for something is a question, never a requirement.
- **Technical decision**: write a proposal only if it is hard to reverse, surprising without context and a real trade-off, and the developer decided it. If it was only discussed, it goes in the plan as an open point for the developer, not into a file.
- **Contradicts an agreed record**: the most valuable finding. Name the record. It becomes a question for the product owner if the record is a requirement, or a proposal that supersedes or amends it if it is a decision or constraint. The record itself is not touched.
- **Term**: a word the source defines, uses in two senses, or uses for something the glossary names differently. List it for the user; glossary edits are theirs to approve.
- **Not spec**: status updates, scheduling, task assignments, small talk, implementation detail. Left out.
- **Unclear**: you cannot tell what was meant or whether it was decided. Do not guess; list it.

## 4. Show the plan first

Before writing anything, show the user, for this source: what you would write (proposal or question, type, title, area), the contradictions with agreed records, the terms, the unclear items, and one line on what you are leaving out. Wait for their answer. They were often in the room and know what was actually decided.

## 5. Write

- Requirement proposals: `node spec/tools/new-proposal.js "<title>" --type requirement --area <area>`, in product language, following the rules of the `living-spec:interview` skill for what a requirement contains. Never set `approver`: a remark in a meeting is not approval of this wording.
- Technical proposals: the `living-spec:propose` skill.
- Questions: the `living-spec:ask` skill.
- In every file you create or add to, put the source in `sources` as a wikilink from the `spec/` folder: `sources: ["[[sources/2026-11-03-kickoff-meeting.md]]"]`. Ratifying carries it onto the record.
- In **Proposal notes** (or **Why we are asking** for a question), say who said it and when, and quote the sentence that matters, word for word and short. Put the reasoning the source gives into **Why**. Where the source gives no reason, write "Reason not given in the source" rather than inventing one.
- Use the glossary's terms, not the source's, when they differ.

## 6. Log it

Record the ingest, once per source, even when it produced nothing:

```
node spec/tools/sources.js --done <path> --produced P-012,Q-004
```

Leave `--produced` out when nothing was written. List files you added to as well as files you created.

## 7. Report and commit

Tell the user, per source: what was written, which contradictions with agreed records it raised, which terms need settling, and what is now waiting for the product owner. Then commit the source, `spec/sources/LOG.md`, the new proposals and questions and `spec/INDEX.md` as `spec: ingest <source name>`.

## Rules

- Never edit, rename or delete a file in `spec/sources/` once it is there. A correction or a follow-up is a new source.
- Never edit `spec/records/`, and never ratify. Ingesting ends at proposals and questions.
- Do not build against what a source says. It becomes buildable when the proposal it produced is ratified.
- Write only what the source supports. A source that says little produces little, and "nothing new" is a normal result.
- Sources are committed to the repo. If one contains something that should not be there (personal data, credentials, a customer's confidential terms), stop and tell the user before copying it in.

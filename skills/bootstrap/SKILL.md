---
name: bootstrap
description: Migrate an existing flat PRD or requirements document into the living spec. Run once by the user as /living-spec:bootstrap path/to/PRD.md.
disable-model-invocation: true
argument-hint: "path/to/PRD.md"
---

# Migrate a flat PRD into the living spec

Source document: $ARGUMENTS

If no path was given, ask for it. The source file is never modified or deleted by this skill.

## 1. Read and sort

Read the whole source. Sort every statement in it into one of four bins:

- **Core**: goals, non-goals, hard constraints that apply everywhere. These go to `spec/CORE.md`.
- **Term**: a word the document defines, or uses as if everyone knew what it meant. These go to `spec/GLOSSARY.md`. Note every word the document uses in two senses; those are questions for the user.
- **Record**: one specific requirement, decision or constraint about one part of the product. Keep a technical decision only if it is hard to reverse, surprising without context, and the result of a real trade-off; the rest is left out.
- **Not spec**: implementation notes, status updates, task lists, history. These are left out.
- **Unclear**: ambiguous, contradictory or half-decided statements.

## 2. Show the plan first

Before writing anything, show the user: the proposed CORE content, the list of records you would create (type, title, area), what you are leaving out, and the unclear items as questions. Wait for their answers. The unclear items are the most valuable output of the migration, so do not resolve them by guessing.

## 3. Write

- Draft `spec/GLOSSARY.md` first, then write everything else in its terms.
- Draft `spec/CORE.md`. Keep it under about 150 lines: it is loaded into every session. Show the user the draft; their review of it is their sign-off on the core.
- Create one proposal per record: requirements with `--type requirement`, in product language, and technical records with the `living-spec:propose` skill. Requirements need the product owner's approval before they can be ratified, so list them separately for the user. Carry the reasoning over from the source into Why. Where the source gives no reason, write "Reason not recorded in the original PRD" rather than inventing one.
- Set `governs` by finding the code that implements each record. Leave it empty if the code does not exist yet. Code in another repository takes that repository's name in front (`"backend:api/**"`), once `spec/CORE.md` names it under `## Repositories`.

## 4. Hand over

List the proposals created and tell the user to review and ratify them, for example `/living-spec:ratify P-001 P-002 P-003`. Suggest they keep the original PRD until everything is ratified, then archive it so there is a single source of truth.

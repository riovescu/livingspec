---
name: consolidate
description: Audit the spec for duplicates, contradictions, stale records and gaps. Run by the user as /living-spec:consolidate, typically weekly or before a milestone.
disable-model-invocation: true
---

# Consolidate the spec

The spec degrades quietly: records overlap, old ones stop matching the code, and nobody reads the whole thing. This pass finds that and reports it. It changes agreed records only through proposals.

## 1. Validate

Run `node spec/tools/build-index.js`, then `node spec/tools/impact.js --gaps`. Report any errors and warnings before going further. The gaps report lists requirements nothing implements, decisions that serve no requirement, records with no tests, tests that say they cover a record that is superseded or gone, and records still resting on something superseded.

## 2. Audit

Read `spec/CORE.md`, `spec/GLOSSARY.md` and every agreed record in full. Look for:

- **Vocabulary drift**: a record or the code using a different word for something the glossary names, a glossary term nothing uses any more, or an important word used throughout the records that the glossary does not define. List each with the fix; glossary edits need the user's approval.

- **Duplicates**: two records stating the same thing. Propose one record that supersedes both.
- **Contradictions**: two agreed records that cannot both hold, or a record that contradicts CORE. This is the most serious finding; put it first.
- **Stale records**: `governs` globs that match no files, `tests` that no longer exist, statements the code plainly does not implement. Check with Glob and Grep rather than guessing. A glob that starts with a name (`backend:api/**`) is about another repository: `node spec/tools/repos.js` says where it is on this computer, and one that is not here cannot be judged stale.
- **Unverifiable records**: a statement nobody could check, or a record with no Acceptance and no tests.
- **Requirements with no use case**: a requirement whose Acceptance has no `### ` use case, or only a pointer to another document. `node spec/tools/features.js show <F-id>` marks them "no use cases". Older requirements have free-text Acceptance: list them, do not treat them as broken.
- **Gaps**: areas of the code with substantial behaviour and no governing record. `node spec/tools/governing.js <file>` shows coverage for a file.
- **Missing links**: a decision whose text plainly serves a requirement, or builds on another decision, without saying so in `implements` or `depends-on`. The impact analysis is only as good as these edges.
- **Old proposals and questions**: anything in `spec/proposals/` or `spec/questions/` that has sat undecided. List them with their age from `git log`, and say which are waiting for the product owner.
- **Sources**: run `node spec/tools/sources.js`. List sources not yet ingested, and any marked CHANGED or MISSING, which were edited or deleted after records may have cited them.
- **Requirements in the wrong language**: a requirement that mentions code or system internals (where `spec/CORE.md` has a `Requirements are read by` line, only internals count: the names those readers use are fine), or a decision that quietly sets user-visible behaviour no requirement asks for.

## 3. Report

Give the user the findings as a short list, most serious first. Each line: the record ids, what is wrong, and the fix you suggest. Then ask which fixes they want written up as proposals, and write those with the `living-spec:propose` skill. Do not write proposals for findings they did not pick.

## 4. Commit

Commit `spec/INDEX.md` and any new proposals as `spec: consolidate`. Suggest a snapshot tag (`git tag spec-YYYY-MM-DD`) if the user is about to get sign-off on scope.

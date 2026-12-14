---
name: ratify
description: Ratify a spec proposal into an agreed record. Run by the user as /living-spec:ratify P-007.
disable-model-invocation: true
argument-hint: "P-<number> [P-<number> ...]"
---

# Ratify proposals

The user has invoked this to agree to: $ARGUMENTS

If no proposal id was given, list the open proposals from `spec/INDEX.md` with their one-line statements and ask which to ratify. Do not pick for them.

For each proposal id, in the order given:

1. Read the proposal. Give the user a short summary: the statement, what it supersedes or amends, and the code it governs. If it supersedes or amends a record, run `node spec/tools/impact.js <that record id>` and show which agreed records rest on it, so they agree knowing what else is affected. If the proposal has a problem (two decisions in one record, a vague statement that cannot be checked, a `conflicts-with` entry left unresolved), say so and ask whether to fix the proposal first. Fix it only if they say yes.

2. Run:

   ```
   node spec/tools/ratify.js <id>
   ```

   A requirement cannot be ratified without the product owner's name in `approver`. If it is missing, stop and say the requirement is waiting for the product owner; do not fill it in.

   The user invoking this skill is the ratification. If the script refuses, report its message exactly and stop; do not work around it and do not pass `--allow-conflict` unless the user asks for it by name.

   It also rewrites links to the proposal, `[[P-…]]`, wherever the spec has them (`relinked …` lines), so do not do that by hand. Then deal with what else it printed:
   - `pending term: …`: words proposed on the page that nobody has agreed. Go through them with the user, each with its meaning and, for a word the glossary already has, what it says today. On a yes, write it into `spec/GLOSSARY.md` (a new meaning replaces the old entry) so that it goes in the same commit. Take a word off the list once it is written, or when the user does not want it: `node spec/tools/ui.js patch` with `{"terms":[{"term":"<word>","drop":true}]}`. Leave the rest waiting. Ask about a word once, not again for every id.
   - `outdated term: …`: the glossary changed since the word was proposed. Say so, and drop it or propose it again as the user decides.
   - `warning: … names a test not found in this repository` (or `… or <a named repository>`): say which. With `could not check <name>`, a repository `CORE.md` names is not on this computer, so the test may well be there: say that instead of calling the name wrong. It is fine when the test is still to be written or lives in another repository; a name that is simply wrong needs a proposal that amends the record. Do not edit the record.
   - `warning: … links [[P-…]], which two records say they came from`: show the user both records and ask which is meant.

3. Show what changed with `git status --short spec` and `git diff --stat -- spec`.

4. Commit the spec change on its own, separate from any code:

   ```
   git add spec
   git commit -m "spec: ratify <record id> <title>"
   ```

   If there are uncommitted code changes, leave them unstaged.

If the script prints "REVIEW NEEDED", repeat that list to the user and offer to write a proposal for each affected record. Do not treat it as a failure: the ratification went through.

Finish by listing the records created, amended and superseded, the records now needing review, and any code that no longer matches the spec as it now stands.

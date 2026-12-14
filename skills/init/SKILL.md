---
name: init
description: Set up the living spec in this repo, or update its tooling after a plugin update. Run by the user as /living-spec:init.
disable-model-invocation: true
argument-hint: "[--rules] [--force] | --link <path to the repo that holds the spec>"
---

# Set up or update the living spec

Arguments: $ARGUMENTS

**With `--link`** this repository gets no spec of its own: it is one that a spec in another repository governs code in. Run the same command; it writes `.claude/rules/spec-link.md` and nothing else, and the steps below do not apply. Relay its output, then:
- on success, suggest committing the file and starting a new session here;
- when it says the spec does not know this repository (`not-named`), show the line it asks for and say it goes into the spec's own repository, under `## Repositories` in `spec/CORE.md`, by a session or person there. Do not edit that file from here.

1. Run the installer from the repo root:

   ```
   node "${CLAUDE_PLUGIN_ROOT}/scripts/init.js" $ARGUMENTS
   ```

   It creates `spec/` with its tooling, the protocol at `.claude/rules/spec.md` and the import block in `CLAUDE.md`. On a repo that already has a living spec it updates only the tooling and never touches records, proposals, questions, the core or the glossary.

   On a repo that already has a living spec it first looks at the shared copy (it fetches the branch's upstream) and writes nothing when this copy is behind it:
   - exit code 3: the shared copy already has these tools, because someone else ran init there. Offer to `git pull`; there is no need to run init again afterwards.
   - exit code 4: the shared copy has other changes this copy lacks. Offer to `git pull`, then run init again.

   Before that, git or not, it stops when this project's `spec/tools` are newer than this plugin:
   - exit code 5: a session that still has an earlier plugin would roll the tools back. Offer to update the plugin (`claude plugin marketplace update`, then `claude plugin update living-spec@<marketplace>`) and say that Claude Code has to be started again.

   Pull only on a yes. `--force` runs init anyway; use it only when the user asks for it.

2. Relay its output to the user as it is, in particular:
   - if it kept an edited `.claude/rules/spec.md` and wrote `spec.md.new` beside it, offer to show the differences and merge them; do not merge without being asked.

3. On a first install, tell the user the next steps:
   - put the product owner's and developer's names in `spec/CORE.md` and fill in the rest of it, or run `/living-spec:bootstrap path/to/PRD.md` to migrate an existing PRD;
   - start a new session so the protocol and the imports load;
   - commit `spec/`, `.claude/rules/spec.md` and `CLAUDE.md`.

   On an update, say what changed in one or two lines and suggest committing it as `spec: update tooling`.

# Living spec

The product spec for this repo is a set of small agreed records instead of one PRD file. Claude Code proposes changes to it; a person ratifies them. Records are Markdown in git; optional named features use JSON coordination metadata. The Node scripts have no dependencies.

## Install

This folder was set up by the `living-spec` Claude Code plugin. Everyone who works on the spec with Claude Code needs the plugin installed; the spec files themselves need nothing but git, and Obsidian if you want the views.

- **First time in a repo**: `/living-spec:init`, then fill in `spec/CORE.md` or run `/living-spec:bootstrap path/to/your-PRD.md`, start a new session, and commit.
- **After a plugin update**: Claude mentions at session start when this repo's tooling is behind. `/living-spec:init` updates `spec/tools/`, `spec/templates/` and this README, and leaves everything of yours alone. It first checks the shared copy and stops when this copy is behind it (pull, then run it again; if someone else already updated the project, the pull is all it takes). The product owner can do the whole update, plugin included, with **Update now** on the page.

Requirements: Node 18 or later on the PATH, and a recent Claude Code.

## What is where

| Path | What it is | Who changes it |
| :- | :- | :- |
| `spec/CORE.md` | Goals, non-goals, hard constraints. Loaded into every session. | You |
| `spec/GLOSSARY.md` | The shared vocabulary. Loaded into every session. | Anyone, with your approval of each edit |
| `spec/records/` | Agreed records, one decision per file. | `ratify.js`, when you approve; `built.js` marks a requirement built |
| `spec/proposals/` | Draft records awaiting a decision. | Claude, freely |
| `spec/questions/` | Questions for the product owner, in product language. | Claude asks, the product owner answers |
| `spec/sources/` | Raw material: transcripts, calls, tickets, old PRDs. Evidence, not agreement. | Anyone adds; nobody edits |
| `spec/sources/LOG.md` | Which sources were ingested, when, and what each produced. | `sources.js` |
| `spec/features/<F-id>.json` | Named feature identity, owners and links across areas. Coordination, not agreed spec. | The team |
| `spec/FEATURES.md`, `spec/feature-views/` | Generated index and readable feature views. | `features.js build`; never edit by hand |
| `spec/overview.html` | Generated page of the requirements with their use cases and the open questions. | `overview.js`; never edit by hand |
| `spec/overview.json` | Optional: the title, introduction, groups and roles of that page. | You |
| `spec/Product owner.base` | Obsidian views for the product owner. | Rarely |
| `spec/INDEX.md` | One line per record. Loaded into every session. Generated. | `build-index.js` |
| `spec/Spec.base` | Obsidian table views: open proposals, agreed by area, superseded. | You |
| `spec/templates/` | Format reference for proposals, questions and records. | The plugin, on `/living-spec:init` |
| `spec/tools/` | The scripts, copied in by the plugin so they also run in CI and without Claude. | The plugin, on `/living-spec:init` |
| `.claude/rules/spec.md` | The protocol Claude follows. Loaded into every session. | You |
| the `living-spec` plugin | The skills (`/living-spec:init`, `propose`, `ask`, `interview`, `ingest`, `ratify`, `comments`, `consolidate`, `bootstrap`), the `spec-checker` agent and the session-start hook. | Whoever maintains the plugin |

## Working with a product owner

The spec has two layers with two owners.

- **Requirements (`REQ-`)** say what the product does for its users. The product owner owns them. They are written in product language, with no code or system internals, and cannot be ratified without the product owner's name in `approver`. A project whose requirements are read by people who use technical names (a library's or an API's users) says so on a `- **Requirements are read by**:` line in `CORE.md`; requirements may then name what those readers use (an endpoint, a command, a setting), `build-index.js` stops warning about code in them, and how it is built inside still belongs to the decisions.
- **Decisions and constraints (`DEC-`, `CON-`)** say how it is built. The developer owns them. Each decision names the requirements it serves in `implements`.

The product owner never needs to read a technical record. A technical choice that changes what a user sees is treated as a requirement change and goes to them.

**How the product owner works.** In Claude Code, in this repo: `/living-spec:interview`, optionally with a topic or a question id. Claude tells them what is waiting, interviews them in product language, writes requirement proposals, reads them back, and records their approval. In Obsidian: `Product owner.base` shows "Waiting for me", "Approved, not yet official" and "Agreed requirements"; they can answer a question by writing under its Answer heading, and approve a requirement by putting their name in its `approver` property.

**The web page.** Instead of the terminal, the product owner can work on a local web page: `node spec/tools/ui.js` opens it (it needs only Node, not Claude), or `/living-spec:interview` opens it as part of the interview. It shows the open questions and the features waiting for approval as readable documents, with a chat beside them, and lives only on their own machine (it listens on loopback only and needs the link it prints). Without Claude running they can still answer questions, approve a feature, agree a proposed word, and leave notes on a requirement; the notes become comments tagged `@claude`, which Claude picks up in the next session. Talking to Claude live, and answering the rounds of questions Claude asks, needs Claude in the session. "Make official" is the one button that commits, and it commits only what making that feature official changed; nothing else the page does commits or pushes, so answers, approvals, notes and words stay as uncommitted changes until you commit them. **Get latest** is the other button that touches files: the page server itself brings in what the shared copy has, carrying uncommitted work across, with or without Claude. On a clash nothing is changed and the page says the developer needs to look at it; the page never resolves a clash itself. Claude never approves, makes official, agrees a word or answers for them, and never opens, clicks or drives the page with a browser tool (Playwright, Chrome, DevTools): the page is the product owner's. The page is a guard rail for that, not a security boundary: Claude is told not to, but a person (or a program) on the same machine can use the link. `node spec/tools/ui.js url` prints the link of a running page and `node spec/tools/ui.js stop` stops it. The page's **Help** button (or `node spec/tools/ui.js help`, or typing `/help` in its chat box) opens a guide to everything on it, kept in `spec/tools/ui-help.md`.

**How questions reach them.** When development hits something only the product owner can decide, Claude writes `spec/questions/Q-NNN.md`: the situation as a user meets it, two or three options with what each means for users and roughly what it costs, and nothing about how any of it is built. The answer becomes a requirement proposal; ratifying that proposal closes the question.

**What approval is.** `approver` is a name in a file, so it shows intent and not identity. The proof is the git history: have the product owner commit their own approvals, or approve the pull request that contains them.

## Named features

A feature identifies one change, independently of a record's `area`. Two features may share an area or the same requirement; one feature may span several areas. Feature metadata does not contain another Statement, ratify anything, or become an agreed record.

Create the metadata from the repository root:

```bash
node spec/tools/features.js create F-REPORT-EXPORT --title "Export the selected report to PDF" --owner Alice --product-owner Bob
```

Edit `spec/features/F-REPORT-EXPORT.json` to link the work. The plugin ships a reference template at `spec/templates/feature.json`. For example:

```json
{
  "id": "F-REPORT-EXPORT",
  "title": "Export the selected report to PDF",
  "owner": "Alice",
  "product_owner": "Bob",
  "requirements": ["REQ-018", "REQ-019", "REQ-013"],
  "decisions": ["DEC-007", "DEC-008"],
  "open_questions": ["Q-010"],
  "work_items": [
    {"id": "WEB-42", "repository": "web-client", "owner": "Alice"},
    {"id": "API-57", "repository": "backend", "owner": "Developer", "url": "https://tracker.example/tasks/API-57"}
  ]
}
```

`id`, `title`, `owner` and `product_owner` are required. The id begins with `F-` and uses uppercase letters, digits and hyphens; the filename must be exactly `<id>.json`. Optional arrays are `requirements`, `decisions`, `constraints`, `proposals`, `open_questions` and `work_items`. References are plain ids of the matching type. A work item has `id` and `repository`, with optional `title`, `owner` and an HTTP(S) `url`. A missing work-item owner is shown as unassigned. Do not copy tracker status here: the tracker owns it. `base_spec_sha`, when present, records a 40- or 64-character hexadecimal snapshot; it is informational, not a staleness check.

```bash
node spec/tools/features.js list
node spec/tools/features.js show F-REPORT-EXPORT
node spec/tools/features.js show F-REPORT-EXPORT --json
node spec/tools/features.js build
node spec/tools/features.js check
node spec/tools/build-index.js
```

`show` resolves the links from the current files without writing. `build` generates `spec/FEATURES.md` and one Markdown view per feature in `spec/feature-views/`. `check` (or `--check`) changes nothing and fails when metadata is invalid or generated views are missing or stale. Missing references and superseded records are visible warnings; they are never silently removed from metadata. Only existing open linked questions are blockers: an answered question stays visible but no longer blocks. The tools never fetch a tracker or infer implementation status from task metadata.

Each view also has a **Use cases** section. It lists, under each linked requirement and requirement proposal, the `### ` headings inside its `## Acceptance` section, with the `- Who:` line when there is one. A requirement without such a heading is marked "no use cases". The steps of a use case are not copied: follow the link to read them.

The local page reads metadata directly, so no build is needed to see current features there. **Features** opens the named read-only views with owners, linked records, questions and work items. **Areas** keeps the existing requirement grouping and approval flow. Follow a requirement or question to its normal page to read, discuss or answer it. A feature has no new approval or chat scope. `INDEX.md` also lists named features as coordination pointers, outside the agreed records.

Commit feature metadata with the team, and regenerate the Markdown views when its links or referenced records change. Init preserves all your feature JSON files and refreshes generated views when features exist. No database, new dependency or tracker integration is required.

## Sources

Most of what a spec should say is first said somewhere else: in a meeting, on a customer call, in a ticket. `spec/sources/` is where that raw material is kept, and `/living-spec:ingest` is how it reaches the spec.

1. **Add.** Put the document in `spec/sources/`, named so it sorts and reads well (`2026-11-03-kickoff-meeting.md`); subfolders are fine. Or give `/living-spec:ingest` a path anywhere and Claude copies it in. Text and Markdown work best; Claude can also read PDFs.
2. **Ingest.** `/living-spec:ingest` takes the sources not yet ingested, one at a time, oldest first. For each, Claude reads it against the agreed records and shows you a plan before writing anything: the proposals and questions it would write, where the source contradicts an agreed record, the terms that need settling, and what it could not make sense of.
3. **Decide as usual.** Ingesting ends at proposals and questions. They are ratified, answered or deleted the same way as any other.

A source is evidence that something was said, not agreement, so who said it matters. A decision stated by the product owner becomes a requirement proposal, still without an approver: a remark in a meeting is not approval of the final wording. A customer's request, or anything said by someone else, becomes a question for the product owner. A technical choice becomes a proposal only if the developer decided it and it passes the usual three tests.

**Tracing back.** Every proposal and question written from a source names it in `sources`, as a link (`"[[sources/2026-11-03-kickoff-meeting.md]]"`), and ratifying carries that onto the record. `spec/sources/LOG.md` has one line per ingest: the date, the source, and the proposals and questions it produced.

**Sources stay as received.** Records cite them, so a source is never edited after it is added; a correction or a follow-up is a new source. `node spec/tools/sources.js` reports any source that was changed or deleted after its ingest. Line endings are ignored in that check.

**They are committed.** Do not put in the repo what should not be there: personal data, credentials, a customer's confidential terms. Redact before adding, not after.

`/living-spec:bootstrap` remains the way to migrate one existing PRD wholesale at the start; ingest is for everything that arrives afterwards.

## Shared vocabulary

`spec/GLOSSARY.md` is the one list of what words mean in this product. Claude uses its terms exactly, challenges a vague or overloaded word when it appears, and adds a term as soon as it is settled. Claude tells you each term it adds or changes; keeping the edit is the agreement, so there is no proposal step for terms. The spec-checker reports names in code that depart from it.

## Using it with a build workflow

The spec says what is agreed; it does not plan or build. It works alongside a build workflow such as Matt Pocock's skills (`claude plugin install mattpocock-skills@claude-plugins-official`):

- **Planning and building**: give `to-tickets`, `implement`, `tdd` and `code-review` the governing records as the spec. The protocol tells Claude to cite record ids in the tickets and reviews they produce.
- **Decisions and terms stay here**: skills that would write ADRs or a glossary elsewhere (`grill-with-docs`, `domain-modeling`) are redirected by the protocol into proposals and `GLOSSARY.md`. Do not keep a second `docs/adr/` or `CONTEXT.md`. Skills that read those files for context (`improve-codebase-architecture` and others) are pointed at `GLOSSARY.md` and the agreed decisions and constraints instead, so they do not re-suggest what a record already rejected. When you turn down one of their suggestions for a lasting reason, Claude offers to record it as a decision.
- **`to-spec`** produces a brief for one change, published to your tracker. It is a work item derived from records, not a second spec.

Three ideas in this scaffold come from that set: interviewing by decision tree in small rounds until no branch is left, recording a technical decision only when it is hard to reverse, surprising and a real trade-off, and framing questions for someone else with why they are asked and permission to say "I don't know".

The interview approach is inspired specifically by Matt Pocock's [grill-me](https://github.com/mattpocock/skills/blob/main/docs/productivity/grill-me.md). The local browser interview experience is inspired by [grill-with-ui](https://github.com/jasonku09/grill-with-ui) by `jasonku09`, including question cards, per-question discussion and submitting answers to an agent.

## The loop

**Claude proposes.** When work turns up a gap, a contradiction or a new decision, Claude writes `spec/proposals/P-NNN.md` and tells you. It carries on with work the proposal does not affect.

**You ratify.** `/living-spec:ratify P-007` summarises the proposal, runs `ratify.js` (running the command yourself is the ratification), and commits the result as `spec: ratify …`. To reject a proposal, delete the file or tell Claude to revise it.

**You check.** Before a pull request, ask Claude to "use the living-spec spec-checker agent on this branch". It reports violations and decisions made in code that no record covers.

**You consolidate.** `/living-spec:consolidate` weekly or before a milestone: finds duplicates, contradictions and stale records. Tag a snapshot (`git tag spec-2026-11-10`) when someone signs off on scope.

## Records

Three types, told apart by id prefix:

- `REQ-` requirement: what the product must do.
- `DEC-` decision: how, chosen among alternatives.
- `CON-` constraint: a limit that a part of the product must stay within.

Each record is a file named after its id alone (`DEC-031.md`); the title lives in the `title` property. Frontmatter is a small subset of YAML: `key: value`, with lists either inline (`[a, b]`) or one `- item` per line, which is how Obsidian writes them. References to other records are stored as quoted wikilinks (`"[[DEC-019]]"`) and read back as plain ids, so either form works when you type one. `governs` holds globs from the repo root (`**`, `*` and `?` are supported); they are how a record is matched to the code it constrains. See `spec/templates/record.md`.

### Code in other repositories

A spec lives in one repository and can govern code in others. Name them in `CORE.md`, by folder name:

```markdown
## Repositories

- **backend**: the PHP application.
```

A `governs` entry then carries the name, with the path from that repository's root: `"backend:api/reports/**"`. An entry without a name is about this repository. `build-index.js` warns about a name `CORE.md` does not list. Test names need no name in front: one that is not in this repository is looked for in every named one.

On a computer, a named repository is the folder of that name beside this repository. `node spec/tools/repos.js` shows where each one is, or "not on this computer"; `node spec/tools/repos.js set backend <path>` says it is somewhere else here (kept outside the repo, per computer). A repository that is not here is never reported as missing a test, only as "could not check".

In the other repository, `/living-spec:init --link <path to this one>` writes one file, `.claude/rules/spec-link.md`. Sessions there then look up the records that govern the files they touch (`governing.js --repo <name>`), follow them, and report gaps to the user; they do not load the index and never write to the spec.

### The record graph

Records link to each other, and those links are what make a change's reach visible:

- **`implements`**: a decision names the requirements it exists to satisfy.
- **`depends-on`**: a record names the records it only makes sense on top of.
- **`supersedes`** / **`superseded-by`**: history.
- **`governs`** and **`tests`**: the code and tests behind a record.

A test can also name the records it proves, in a comment above it: `// covers REQ-012, DEC-031` (in whatever comment form the language has). The tools find those lines in every file but Markdown and the spec folder, in this repository and the named ones, so a record's tests are found without a list kept by hand, and renaming a test breaks nothing. `tests` in the record still works; a record has tests when either is there.

`node spec/tools/impact.js DEC-019` shows what DEC-019 rests on and every agreed record that would be affected if it changed, followed through as many steps as the links go, plus the code and tests behind all of them. When you ratify something that supersedes a record others rest on, `ratify.js` lists them under "REVIEW NEEDED", and `build-index.js` keeps warning about each one until it is amended or superseded. Nothing is rewired automatically: whether a dependant still holds is a decision.

`node spec/tools/impact.js --gaps` reports coverage: requirements nothing implements, decisions serving no requirement, records with no tests (none named and no `covers` comment), records naming a test found nowhere in the repository or the named ones, tests whose `covers` comment names a record that is superseded or does not exist. It also lists the agreed requirements not built yet.

**Built.** An agreed requirement can carry `built: YYYY-MM-DD`: the work is on `main`, so it is on the preview site, which deploys from `main`, and the product owner can try it. A project with no preview site says what built means for it on a `- **Built means**:` line in `CORE.md` (for example `- **Built means**: released in a tagged version`); the page then shows a built requirement with a **built** tag, the date and those words, and `built.js` prints them. Without an address on the `Preview site` line the page says **built**, not **ready to try**. The `- **Preview site**:` line in `CORE.md` holds that site's address; the page shows a built requirement with a **ready to try** tag, "On preview since <date>" and, when the address is set, a **Try it on preview** link. Claude sets the mark only for a requirement the developer confirms the work fully delivers, in the same branch as the code so the mark merges with it (`node spec/tools/built.js REQ-012`; `--clear` takes it off). Amending a requirement clears it, because the text the work was built to has changed. The index shows "· built" and spec-checker's report lists what is fully delivered. A requirement reworded after it was built (a review thread edit, or an amend) stops counting as built until it is marked again, and `build-index.js` warns about it. In a repo set up before 0.10.0, add the `- **Preview site**:` line to `spec/CORE.md` by hand: init keeps your `CORE.md`. The protocol changed too (Claude may now run `built.js`), and init keeps an existing `.claude/rules/spec.md` and writes the new one beside it as `spec.md.new`: merge it (or run init with `--rules`) before Claude can mark requirements built, because the old rules forbid editing records.

A proposal changes the spec in one of three ways:

- **New**: becomes the next free id for its type.
- **`supersedes: ["[[DEC-019]]"]`**: becomes a new record, and DEC-019 is marked superseded and kept as history.
- **`amends: "[[DEC-031]]"`**: replaces the text of DEC-031 and keeps its id. Use for corrections; the old text stays in git history.

`ratify.js` refuses a proposal that lists a record under `conflicts-with` without superseding or amending it, because that would leave two agreed records that contradict each other.

## Obsidian

Open the `spec/` folder as an Obsidian vault. Nothing else is needed; Claude Code keeps working on the same files.

- **Views**: open `Spec.base` (needs the Bases core plugin, Obsidian 1.9 or later) for four tables: open proposals, agreed records grouped by area, superseded records, and agreed records with no tests. If your vault is the repo root instead of `spec/`, change the folder names at the top of that file.
- **Links and graph**: because every record is named after its id, `[[DEC-031]]` resolves anywhere, in prose and in properties. Supersession chains and proposal-to-record conflicts show up in the graph and in backlinks.
- **Reviewing proposals**: read and edit proposals in Obsidian freely, including in the Properties panel. Obsidian rewrites lists one item per line and drops the `#` hint comments; the tools read that form.
- **Records are read-only by convention**: Change an agreed record by ratifying a proposal or through a tagged review comment (below), not by editing the file yourself, so the history stays in one place. `build-index.js --check` catches a record left invalid.
- **Titles in the file list**: files show as ids. The tables show titles; if you want titles in the file explorer and graph too, a community plugin that displays a frontmatter property as the file title does that.
- **Git**: Obsidian creates `spec/.obsidian/`. Commit it to share settings with a team, or add it to `.gitignore`; either way ignore `spec/.obsidian/workspace*.json`, which changes every time you click. `/living-spec:init` adds that line to the project's `.gitignore` when it is not ignored yet; otherwise those changes would make putting your work back after **Get latest** fail every time.

## Review comments

Comment on any spec document in Obsidian with the [Sidemark](https://github.com/coddingtonbear/obsidian-sidemark) plugin. Comments stay out of the document, in a sidecar beside it (`records/REQ-012.md.review.yaml`); commit the sidecars so everyone sees the same threads.

1. **Discuss.** Comment, reply and suggest edits in Sidemark as usual.
2. **Tag.** When a thread has reached its conclusion, reply `@claude`, optionally saying what to do. The tag is the agreement: tag only what you have agreed.
3. **Apply.** Run `/living-spec:comments` in Claude Code (Claude also mentions waiting threads at session start). For each tagged thread Claude edits the document, agreed records included. A rejected conclusion goes into the record's `## Rejected` section. If the thread is unclear, Claude asks in the thread and changes nothing.
4. **Done.** Claude replies with what it changed, resolves the thread, and commits `spec: apply review comments on …`. Git is the history.

Claude never acts on a thread without `@claude` in it, and a tag only lets it change the document the thread is on. Ratifying a proposal moves its comments to the new record.

**Setup, once per person who runs Claude Code**: in Obsidian, Settings → Sidemark → Claude Code → Install skill. It writes the `sidemark-comments` skill to `~/.claude/skills/`, which teaches Claude the sidecar format. Desktop only.

## What enforces it

- **The rules file** tells Claude never to edit agreed records except through a review thread that tags `@claude`, and to propose instead. The one other edit it allows is `built.js` marking a requirement the developer has confirmed is delivered.
- **`/living-spec:ratify` cannot be invoked by Claude on its own**, only by you.
- **The web page** takes approving, making official, agreeing a word and answering only from the page itself (the right Origin and the link's token). That is a guard rail, not a lock: anything on the same machine that has the link can forge the page's headers. The rule is that Claude never calls those routes and never drives the page with a browser tool (Playwright, Chrome, DevTools); review approvals in git like any other.
- **Git** is the backstop: review `spec:` commits as diffs, and consider running `node spec/tools/build-index.js --check` in CI: it fails on invalid records or a stale index.

## Commands

```
node spec/tools/build-index.js            validate and rebuild INDEX.md
node spec/tools/build-index.js --check    validate only; for CI
node spec/tools/new-proposal.js "<title>" --type decision --area billing
node spec/tools/new-question.js "<question>" --area billing
node spec/tools/governing.js <file> ...   which agreed records govern these files (--repo <name> for another repository's)
node spec/tools/repos.js                  the other repositories CORE.md names, and where each is on this computer
node spec/tools/impact.js DEC-019         what rests on this record, and the code and tests behind it (named, or saying they cover it)
node spec/tools/impact.js --gaps          coverage gaps across the spec
node spec/tools/features.js list          named features, owners and open linked blockers
node spec/tools/features.js show F-ID     a resolved read-only feature view; --json for agents
node spec/tools/features.js build         regenerate FEATURES.md and feature-views/
node spec/tools/features.js check         validate metadata and generated views without writing
node spec/tools/overview.js               build spec/overview.html, what /living-spec:overview runs
node spec/tools/ratify.js P-007           what /living-spec:ratify runs
node spec/tools/built.js REQ-012          mark requirements built (on main); --clear REQ-012 takes it off
node spec/tools/ui.js                     open the product owner's web page (starts it if needed)
node spec/tools/ui.js help                open the page on its guide for the product owner
node spec/tools/ui.js url                 print the running page's link; stop stops it
node spec/tools/comments.js               review threads tagging @claude that are waiting
node spec/tools/comments.js --all         every open review thread
node spec/tools/sources.js                every source: new, changed, missing or ingested
node spec/tools/sources.js --done <path> --produced P-012,Q-004   what /living-spec:ingest runs
```

## Tuning

- The interview style and the question framing live in the plugin (`skills/interview`, `skills/ask`). Change them in the plugin's repository and release a new version.
- If Claude proposes too much or too little, edit the "What needs a record" section of `.claude/rules/spec.md`. That file is per repo and yours to tune; a plugin update never overwrites your edits.
- Keep `CORE.md` short. It and the index are paid for in context on every session; records are only paid for when read.

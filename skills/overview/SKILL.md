---
name: overview
description: Build spec/overview.html, one readable page of the requirements with their use cases and the open questions. Use when the user asks for an overview, a summary page or a readable view of the spec, or wants the overview page refreshed after the spec changed. Also run directly as /living-spec:overview.
---

# Build the overview page

`spec/overview.html` is a view of the spec for people who read it in a browser: each requirement (agreed, or still a proposal) with its statement, its reason and its use cases as cards, then the open questions. It is built from the files on every run. It is never agreed spec, and nothing reads it back.

## 1. Build

Run `node spec/tools/overview.js`. It prints how many requirements, use cases and open questions are on the page. If `spec/tools/overview.js` is missing, the project has older tools: tell the user to run `/living-spec:init`.

Run it again whenever the user asks, and after you change a proposal, a question or a record in the same session if the page already exists. Never edit `spec/overview.html` by hand: change the spec files, or `spec/overview.json`, and build again.

## 2. What the spec files do not say

The page works with no setup: one group for each named feature, no role filter. The optional `spec/overview.json` holds the rest. Every key is optional:

```json
{
  "title": "Report export: what it does",
  "lead": "One sentence under the title.",
  "steps": [{ "title": "Select", "text": "The user selects a report." }],
  "groups": [{ "title": "Export", "ids": ["REQ-004", "P-012"] }],
  "roles": [{ "label": "Administrator", "match": ["administrator"] }, { "label": "User" }]
}
```

- `groups` puts requirements side by side under a heading. An id that is in no group goes to "Other", so a new proposal is never lost. When a proposal is ratified its id changes: update the group.
- `roles` gives the page its "Show use cases of" buttons. A use case belongs to the first role with one of its `match` words in the `Who` line; a role with no `match` takes the rest.
- `steps` is a short numbered strip under the title, for the few ideas a reader needs first. Take the words from `spec/GLOSSARY.md`.

Write or change `spec/overview.json` only when the user asks for groups, roles or an introduction, or agrees to your suggestion. It is a project file: the tools never overwrite it.

## 3. Report

Say where the page is (`spec/overview.html`) and the counts the tool printed. If requirements landed in "Other" and the project has groups, name them and offer to place them. Commit the page only when the user asks; it changes on every build.

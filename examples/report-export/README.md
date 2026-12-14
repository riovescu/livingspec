# Report export example

This folder contains synthetic specification data for `F-REPORT-EXPORT`. It does not contain an exporter, a deployed application, actual approval evidence or real tracker items. Alice, Bob, the dates, repository names and `tracker.example` URLs are illustrative.

The feature links an agreed requirement, one decision, one constraint, an open question and an unapproved cover-page proposal. No requirement is marked built.

Run the safe demo from the module's root:

```bash
npm run demo
```

The demo initializes a new temporary project and copies these fixtures into it. It verifies a blocking question, explicitly writes a synthetic answer, observes zero blockers without changing feature metadata, detects stale generated views, rebuilds them, and checks both indexes. It deletes only its own temporary directory.

To inspect the data yourself, create a disposable project directory, run `living-spec init <directory>`, and copy this folder's `spec/` contents into that project's `spec/`. Do not copy fixtures over a real product specification. Run `living-spec --cwd <directory> features show F-REPORT-EXPORT --json` and read the referenced records in full.

Tracker statuses remain in the tracker. A proposed cover page is not agreed scope. Answering a question changes the coordination view, not the requirement's approval or implementation state.

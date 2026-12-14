---
id: DEC-000
type: decision            # requirement (REQ-) | decision (DEC-) | constraint (CON-)
status: agreed            # agreed | superseded
title: Invoice export goes through the outbox
area: invoicing
governs: ["src/Invoicing/**"]
tests: [InvoiceExportTests]
implements: ["[[REQ-012]]"]
depends-on: ["[[DEC-027]]"]
supersedes: ["[[DEC-019]]"]
ratified: 2026-01-15
from: P-007
sources: ["[[sources/2026-03-14-outage-review.md]]"]
---
## Statement

Invoice export is written to the outbox table and delivered by the outbox worker. No code path calls the accounting API directly.

## Why

Direct calls lost invoices when the accounting API was down during the March outage, and there was no record of which ones had failed.

## Rejected

- Retry with backoff on direct calls: recovers from short outages but gives no ordering guarantee and loses everything on a process restart.

## Acceptance

`InvoiceExportTests` passes, and a search for the accounting client outside the outbox worker finds no call sites.

<!-- This file is a reference for the format. Records are created by ratify.js from proposals,
     not written by hand. It lives in spec/templates/ so the index and the Obsidian views ignore it.
     A real record is named after its id alone (DEC-031.md), so that [[DEC-031]] resolves. -->

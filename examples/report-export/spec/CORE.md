# Spec core

## People

- **Product owner**: Bob
- **Developer**: Alice
- **Built means**: a tagged release is available to users

## What this product is

A synthetic reporting application used to demonstrate Living Spec. It is not a real product repository.

## Goals

- Users can share the selected report as a PDF.

## Non-goals

- Multi-report exports and optional cover pages are outside the first slice.

## Hard constraints

- Export failures must not produce incomplete downloads.

## Repositories

- **web-client**: the report selection interface.
- **backend**: the export service.

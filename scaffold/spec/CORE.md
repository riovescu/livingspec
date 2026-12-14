# Spec core

<!-- Loaded into every Claude Code session. Keep it under about 150 lines.
     Only what applies to the whole product belongs here; everything specific goes in a record.
     Replace each placeholder, or run /living-spec:bootstrap to draft this from an existing PRD. -->

## People

- **Product owner**: _name. Owns the requirements and approves every change to them._
- **Developer**: _name. Owns the decisions and constraints._
- **Preview site**: _the address where the product owner tries what is built._
<!-- No preview site (a library, a command-line tool, infrastructure)? Replace that line with what has
     to be true before a requirement counts as built:
- **Built means**: released in a tagged version
-->
<!-- Requirements are written for a product owner who is no developer, in product language. When they
     are read by people who use technical names (a library's or an API's users, operators), say who,
     and requirements may name what those readers use: an endpoint, a command, a setting.
- **Requirements are read by**: developers who call the API
-->

## What this product is

_One paragraph: who it is for and what it lets them do._

## Goals

- _An outcome the product must achieve, stated so that someone could tell whether it has._

## Non-goals

- _Something the product deliberately does not do. These prevent more wasted work than the goals do._

## Hard constraints

- _A rule that holds everywhere, with no exceptions per feature: a platform, a regulation, a performance floor, a compatibility promise._

<!-- When records govern code in other repositories, name them here, by folder name, and delete this
     comment. A record's `governs` then carries the name: "other-repo:src/**".

## Repositories

- **other-repo**: what is in it.
-->

<!-- The vocabulary lives in spec/GLOSSARY.md. -->

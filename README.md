# Living Spec

AI agents have made writing code fast. Deciding what the code should do, and agreeing on it, still takes as long as it ever did. As implementation gets cheaper, unclear intent becomes one of the main sources of delay and rework. An agent given a vague requirement doesn't always stop to ask. It can pick an interpretation and build on it, and the misunderstanding surfaces later, when it costs more to undo.

Living Spec gives your team and its AI agents a **shared product memory**: what the product should do, why decisions were made, and what is still unresolved.

Product decisions get scattered across chats, tickets and individual agent sessions. Context is lost at handoffs. Teams repeat the same discussions, and different people implement the same feature against different assumptions.

Living Spec keeps reviewed requirements and technical decisions in Git, together with their reasoning. Each feature connects those agreements to its owners, open questions and work items. Product owners, architects, developers and testers can work from the same versioned context—and give their agents that context too. People stay in control of approvals.

It speaks to a PM or product owner in the language of the product: users, business rules and outcomes. With a developer, it uses technical language: code, architecture and tests. The shared context connects their work without mixing who decides what the product should do with who decides how to build it.

Living Spec 0.23.0 is an open-source **Claude Code plugin**, licensed under [MIT](LICENSE). It also includes a dependency-free Node CLI and a local review page for file-based operations without Claude. Live interviews, plugin skills and plugin self-update use Claude Code.

## Role-aware language and clear responsibilities

The person's role and the current workflow shape the conversation. In the product-owner interview, Living Spec discusses what users experience and translates technical trade-offs into product consequences. In development work, it uses the governing requirements and technical records to discuss implementation. It adapts the explanation while preserving the agreed meaning.

| Role | Language of the conversation | Responsibility |
| --- | --- | --- |
| PM acting as product owner / product owner | User workflows, business rules, priorities, outcomes and acceptance criteria. | Decide what the product should do and approve requirements. |
| Architect / developer | Architecture, interfaces, implementation, constraints, trade-offs and tests. | Decide how to implement the agreed behavior and document technical decisions. |
| Tester | Acceptance criteria, test scenarios, edge cases and evidence. | Check behavior against the agreed requirements and report gaps or defects. |

For example, a product owner is asked, "Should users be able to keep working while their report is being prepared?" A developer discusses how to run the export in the background and handle failures. The technical conversation serves the product decision; it does not replace it.

The current protocol defines two ownership layers: requirements belong to the product owner; technical decisions and constraints belong to the developer. Teams can divide technical work between architects and developers, with testers supplying verification evidence. A technical choice that changes user-visible behavior goes back to the product owner as a requirement question. Agents help clarify and propose; they do not take over human approvals. These are collaboration and review rules, not authenticated role-based access controls.

## Install in Claude Code

Run these commands in your terminal:

```sh
claude plugin marketplace add riovescu/livingspec
claude plugin install living-spec@living-spec-marketplace
```

Or run the corresponding slash commands inside Claude Code:

```text
/plugin marketplace add riovescu/livingspec
/plugin install living-spec@living-spec-marketplace
```

Start a new Claude Code session, or reload plugins when prompted. In your product repository, use `/living-spec:init` to initialize the shared specification. The marketplace is named `living-spec-marketplace`; the plugin namespace is `living-spec`.

For a reproducible installation pinned to this release, add `riovescu/livingspec#v0.23.0` instead. For team installation, use `claude plugin install living-spec@living-spec-marketplace --scope project`; each collaborator installs the plugin on their own machine.

## Requirements

Node.js 18 or later runs the CLI, hooks and local page. Git provides shared review history and repository operations. Claude Code is required only for the Claude plugin workflows. There are no runtime npm dependencies.

## Use the CLI without Claude

Clone the repository and install its local tarball:

```sh
git clone https://github.com/riovescu/livingspec.git
cd livingspec
node bin/living-spec.js --help
npm pack
npm install -g ./raitec-living-spec-0.23.0.tgz
living-spec --help
```

The local package name is `@raitec/living-spec`. It is not published to the npm registry. `private: true` intentionally disables registry publishing; it does not restrict the MIT license or GitHub plugin distribution.

## Start in an existing project

```sh
living-spec init /path/to/existing/project --json
cd /path/to/existing/project
living-spec features create F-REPORT-EXPORT --title 'Export a report' --owner Alice --product-owner Bob --json
living-spec features show F-REPORT-EXPORT --json
living-spec features build
living-spec index
living-spec features check
living-spec index --check
```

Fill in `spec/CORE.md` and `spec/GLOSSARY.md`. Edit `spec/features/F-REPORT-EXPORT.json` to link requirements, decisions, questions and tracker work items. Review the generated files and commit the intended changes.

`init` uses the bundled initializer. Other commands execute the project's `spec/tools/` scripts copied by `init`, preserving that project's tooling version. They refuse to run outside an initialized project and never fall back to the package scaffold.

Use `--cwd /path/to/project` before or after a command to select its starting directory; project discovery walks upward to `spec/records/`. The `features` and `ui` commands also accept an explicit tool-specific `--root`. Wrapper `--help`, including command help, is side-effect-free.

Initialization writes `.claude/rules/spec.md` and an import block in `CLAUDE.md`. It refreshes tooling and templates but preserves project-owned records and feature metadata. Compare `.claude/rules/spec.md.new` if your rules were customized; see [migration](docs/migration.md).

## Commands

| Command | Purpose |
| --- | --- |
| `init` | Initialize or refresh an existing project; supports `--json`. |
| `index` | Validate records and build `spec/INDEX.md`; `--check` validates without writing. |
| `features` | `create`, `list`, `show`, `build` or `check` named feature metadata and views. |
| `governing`, `impact`, `repos` | Find governing records, inspect record dependencies and locate named repositories. |
| `new-proposal`, `new-question` | Create drafts for human review. |
| `ratify`, `built` | Ratify an approved proposal or mark a confirmed delivered requirement. |
| `ui` | Open the local review page; `url`, `help` and `stop` manage it. |
| `comments`, `sources` | Inspect review threads and source evidence. |
| `overview` | Build `spec/overview.html`, one readable page of the requirements with their use cases. |

Arguments are forwarded to existing JavaScript tools. `index` maps to `build-index.js`; other project commands retain their tool names. Existing commands such as `node spec/tools/features.js show F-REPORT-EXPORT --json` remain compatible. The [project guide](scaffold/spec/README.md) documents the record format and tool options.

## Records and features

`spec/records/` holds agreed requirements (`REQ-`), decisions (`DEC-`) and constraints (`CON-`). Proposals and questions remain separate. Requirements need the product owner's approval before ratification. An `approver` name records intent, not authenticated identity; use the person's commit or reviewed pull request as evidence.

Named features are coordination metadata, independent of a record's `area`. They link to canonical records rather than repeat statements or add an approval lifecycle. Tracker statuses stay in the tracker. Missing and superseded links remain visible as warnings. Only existing open linked questions are feature blockers; answered questions remain visible without blocking.

`features build` generates `spec/FEATURES.md` and `spec/feature-views/`. Do not edit generated views by hand. `features check` fails on invalid metadata or missing, stale or obsolete generated views. `base_spec_sha` is informational; it does not detect stale context automatically.

## Local review page

```sh
living-spec ui
living-spec ui url
living-spec ui stop
```

The page listens on loopback only; there is no hosted app. Answers, approvals and notes can be recorded without Claude. **Make official** commits the changes it makes; other review edits remain uncommitted. Live chat requires an active Claude session. The page token is a guardrail, not an authentication security boundary. Never expose the page through remote forwarding or a public proxy.

## Develop and verify

```sh
npm test
npm run check
npm run check:release
npm run demo
npm run smoke
```

Tests use the cross-platform runner `node scripts/test.js`; package checks use `node scripts/check-package.js`. The release check validates license and repository metadata for GitHub plugin distribution. It does not authorize npm publication.

The demo uses [synthetic report-export fixtures](examples/report-export/) in a temporary directory and does not change an existing project. `npm run smoke` packs the actual tarball, installs it into a temporary prefix, checks installed CLI/JSON output and runs the installed demo; it never publishes or uses your normal global prefix.

The [CI workflow](https://github.com/riovescu/livingspec/releases/download/v0.23.0/ci.yml) is supplied as a release asset. Add it at `.github/workflows/ci.yml` to enable the Ubuntu/Windows and Node 18/22/24 matrix. The publication connector cannot write workflow files, so automatic CI is not enabled in the initial repository.

Validate plugin components with `claude plugin validate .`. GitHub distribution makes this a custom marketplace, not an entry in Anthropic's official marketplace or a claude.ai upload. The CLI's `bin/` directory is supported by Claude Code but is incompatible with claude.ai directory submission. A live interview still requires a configured Claude Code session.

## Contribute and report issues

Use [GitHub issues](https://github.com/riovescu/livingspec/issues) for bugs and suggestions, and submit pull requests under the project's MIT license. See [contributing](CONTRIBUTING.md) and [security](SECURITY.md) before sharing logs or reporting vulnerabilities. Never publish real product records, credentials or confidential sources in this repository.

## Credits

Living Spec is developed by Radu. Its interview workflow is inspired by Matt Pocock's [grill-me](https://github.com/mattpocock/skills/blob/main/docs/productivity/grill-me.md), which clarifies ideas through rounds of questions. The local browser interview experience is inspired by [grill-with-ui](https://github.com/jasonku09/grill-with-ui) by `jasonku09`. See [NOTICE](NOTICE.md) for the full acknowledgments.

## Scope

This release adds packaging and a CLI, not an agent-neutral workflow engine. It adds no lifecycle orchestrator, architect/tester agents, tracker synchronization or automatic stale-context repair. See [architecture](docs/architecture.md), [migration](docs/migration.md) and [module history](CHANGELOG.md).

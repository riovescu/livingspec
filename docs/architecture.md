# Living Spec architecture

Living Spec 0.21.0 extracts the existing module into one distribution. It keeps the dependency-free record tools, project scaffold, Node CLI, and Claude Code adapter together. The extraction changes packaging and access to commands; it does not replace the specification model.

## Distribution and provenance

The source is the Living Spec 0.20.0 module at P2 commit `8993646` in the private `raitec-software/raitec-claude-plugins` repository. P2 was not merged into the source repository's 0.19.0 main baseline. The extraction excludes the private parent repository's history, internal documentation, and confidential product data.

The package is named `@raitec/living-spec`, and the Claude Code plugin is named `living-spec`. Package and plugin versions are 0.21.0. It requires Node.js 18 or later and has no runtime dependencies. The extracted code is licensed under the [MIT License](../LICENSE) and distributed through the public [riovescu/livingspec](https://github.com/riovescu/livingspec) repository.

The npm package intentionally remains `private: true` to block npm registry publication. Local npm tarball installation is supported; the package is not published to the npm registry. `npm run check:release` validates MIT licensing, the `LICENSE` file, and repository metadata for the GitHub plugin release without requiring `private: false`. Npm registry publication requires separate authorization.

## Code boundaries

| Layer | Location | Responsibility |
| --- | --- | --- |
| Engine and local page | `scaffold/spec/tools/` | Parse records, resolve links, validate and build views, ratify drafts, manage local review state. |
| Project scaffold | `scaffold/spec/`, `scaffold/rules/` | Initial project documents, templates, tools, and Claude rules. |
| Initialization | `scripts/init.js` | Copy or refresh owned project files while preserving project content. |
| CLI adapter | `bin/living-spec.js` | Select a project and forward a command to its existing tool. |
| Claude adapter | `skills/`, `agents/`, `hooks/`, `scripts/session-start.js` | Interviews, proposal workflows, review instructions, and session-start notes. |
| Plugin metadata | `.claude-plugin/` | Describe the Claude plugin and the repository-root marketplace. |
| Tests and packaging | `test/`, `scripts/test.js`, `scripts/check-package.js` | Regression coverage and package validation. |

The root marketplace is named `living-spec-marketplace`. Its plugin source is `./`, so the plugin is installed from the distribution root. See [migration](migration.md) for public GitHub and local installation steps. The engine and Claude adapter are not separate packages. A future multi-package split would need an explicit API and compatibility design; it is outside this extraction.

## CLI dispatch and project selection

`init` runs the bundled `scripts/init.js`. Every other command runs the selected project's `spec/tools/<tool>.js`. This preserves the tooling version committed with that project and supports the original direct Node commands.

The wrapper accepts `--cwd <path>` before or after the command. It strips that option before forwarding and walks upward from the selected directory to find a project containing `spec/records/`. The `features` and `ui` commands also recognize an explicit tool-specific `--root` override. Project commands refuse to run outside an initialized project; they do not fall back to editing the package's scaffold.

| CLI command | Executed script |
| --- | --- |
| `init` | Bundled `scripts/init.js` |
| `index` | Project `spec/tools/build-index.js` |
| `features`, `governing`, `impact`, `repos` | Project tool with the same command name and `.js` extension |
| `new-proposal`, `new-question`, `ratify`, `built` | Project tool with the same command name and `.js` extension |
| `ui`, `comments`, `sources` | Project tool with the same command name and `.js` extension |

The wrapper passes tool arguments and preserves their command behavior. Wrapper help is side-effect-free, including help for a command. `links.js` is a shared helper, not a CLI command.

Most underlying tools derive their default project root from their installed script location. Keeping dispatch project-local avoids changing that assumption. Updating the global package alone does not update a project's tools; run `init` in that project to refresh them.

## Canonical project data

The specification is file-based. Markdown records use a small YAML frontmatter subset supported by the tools: scalar properties and inline or block lists. This is not a general YAML implementation. Record references accept the supported Obsidian wikilinks or plain IDs.

| Path | Role |
| --- | --- |
| `spec/CORE.md` | Goals, non-goals, constraints, named repositories, and project-specific delivery meaning. |
| `spec/GLOSSARY.md` | Shared product vocabulary. |
| `spec/records/` | Agreed `REQ-`, `DEC-`, and `CON-` records, including superseded history. |
| `spec/proposals/` | Draft changes awaiting a decision. |
| `spec/questions/` | Product-owner questions and answers. |
| `spec/sources/`, `spec/sources/LOG.md` | Source evidence and ingest provenance. |
| `spec/features/<F-id>.json` | Named feature identity, ownership, and links. |
| `spec/INDEX.md` | Generated record index and feature pointers. |
| `spec/FEATURES.md`, `spec/feature-views/` | Generated coordination views. |

Records express requirements, decisions, and constraints. Proposals can create, amend, or supersede them. Relationships such as `implements`, `depends-on`, `supersedes`, `governs`, and `tests` drive graph and coverage queries. Test comments of the form `covers REQ-012, DEC-031` provide additional traceability. These checks inspect declared relationships; they do not prove implementation correctness.

A spec can govern named sibling repositories through `CORE.md` and repository-qualified paths. Per-machine repository locations are separate from the shared specification. An unavailable repository is reported as uncheckable rather than evidence that a test is missing.

## Feature metadata and generated views

A named feature is independent of a record's `area`. Its JSON holds `id`, `title`, `owner`, `product_owner`, optional typed record and question references, and tracker work-item links. It does not contain a second statement or an approval lifecycle.

Feature resolution reads current canonical files. Missing references and superseded records stay visible as warnings. Only existing linked questions whose status is open count as blockers. An answered question remains visible without blocking. Tracker status is neither copied nor fetched. A `base_spec_sha` value is an informational snapshot, not an automatic stale-context check.

`features show` resolves one feature without writing. `features build` generates marked Markdown views. `features check` validates metadata and compares expected output without writing. Invalid metadata prevents writes. Builds protect unmarked user-authored files and remove only obsolete views they own.

The page reads feature metadata directly; a build is not required for its named **Features** views. Those views are read-only coordination pages. **Areas** retains the original requirement grouping and approval controls. Following a link opens the existing record or question page.

## Initialization ownership

Initialization creates missing project data and refreshes files owned by the distribution. It replaces `spec/tools/`, `spec/templates/`, and `spec/README.md`, and rebuilds `spec/INDEX.md`. It preserves existing `CORE.md`, `GLOSSARY.md`, records, proposals, questions, sources, feature JSON, and Obsidian base views.

The initializer creates or updates `.claude/rules/spec.md` when it is missing or matches a shipped version. A customized rules file is retained; the new rules are written as `spec.md.new` for comparison. `--rules` explicitly takes the shipped rules. The initializer also adds or refreshes a marked import block in `CLAUDE.md` and may add the Obsidian workspace ignore pattern to `.gitignore`.

Before updating an existing spec, initialization checks for newer project tools and an upstream copy that is ahead. It may fetch the configured upstream. `--force` bypasses these checks and can downgrade tools; it is not the normal upgrade path. See [migration](migration.md) for ownership and exit-code details.

## Human approvals and git evidence

Requirements belong to the product owner; decisions and constraints belong to the developer. A requirement proposal needs an `approver` name before ratification. The name records intent, while the person's commit or reviewed pull request provides review evidence.

Ratification writes agreed records, maintains supersession and origin links, closes answered questions, and rebuilds the index. It reports affected dependants instead of rewriting their meaning automatically. Running the underlying ratification tool does not itself create the approval commit; the Claude workflow and the page's **Make official** action provide their own commit paths.

The `built` mark records developer-confirmed delivery according to the project's meaning in `CORE.md`. Amending a requirement clears that mark. Tracker work-item metadata never supplies the confirmation.

## Local UI and Claude integration

The page is a plain Node HTTP server bound to `127.0.0.1`. It serves the bundled page and reads project files. Live state is outside the repository under `LIVING_SPEC_HOME`, defaulting to `~/.living-spec`, with per-project state, events, approval wording hashes, and server details.

Without Claude, the product owner can answer questions, approve proposals, leave notes, and make approved work official. **Make official** commits the changes it makes. Other review edits remain uncommitted. Live interviews use Claude's event and patch interface, guided by the plugin skills.

Host, Origin, and token checks are workflow guardrails, not an authentication boundary against a local process with the link. Claude must not drive the product owner's page or independently perform approval actions. Never expose the server remotely; see [security](../SECURITY.md).

The page can check the shared git copy and offer **Get latest**. It handles git changes locally and leaves conflicts for developer review. Plugin update checks read Claude Code's registry under `CLAUDE_CONFIG_DIR`, defaulting to `~/.claude`, and may fetch a configured marketplace clone. **Update now** uses Claude Code's plugin commands; it is not an npm updater. A local-only marketplace may lack a remote version to check.

## Scope of this extraction

The CLI does not provide an agent-neutral interview or automation system. Initialization still writes Claude-specific rules and imports. The package adds no lifecycle orchestrator, architect/tester agents, tracker synchronization, or automatic stale-context repair. Existing graph warnings, generated-view checks, and delivery marks keep their narrower meanings.

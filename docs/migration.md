# Migrate to the standalone package

Living Spec 0.21.0 packages the existing module as `@raitec/living-spec` with a Node CLI and a root Claude marketplace. The specification format remains compatible. Migration should refresh tooling, preserve project data, and verify the new installation before removing the old plugin.

The extraction starts from P2's Living Spec 0.20.0 at commit `8993646` in the private `raitec-software/raitec-claude-plugins` repository. That work was not merged into the source repository's 0.19.0 main baseline. Version 0.21.0 is the first extracted package version, not a claim that the source repository released or merged P2. Private parent-repository history, internal documentation, and confidential product data are excluded.

The extracted code is licensed under the [MIT License](../LICENSE) and distributed as the `living-spec` Claude Code plugin through [riovescu/livingspec](https://github.com/riovescu/livingspec). The npm package intentionally remains `private: true` to block npm registry publication. Local tarball installation remains available.

## Before you change anything

Review and save your current work. Use a backup or a reviewed commit for records, proposals, questions, sources, feature metadata, customized rules, and any local edits to tooling. Do not delete `spec/` or start with a fresh scaffold over your existing data.

Stop the current review page before refreshing its tools:

```sh
node spec/tools/ui.js stop
```

Check `git status` and the configured upstream. Bring in shared changes through your normal review process before running initialization. Do not use `--force` to bypass a behind-branch or newer-tool warning during a routine migration.

Keep the existing plugin installation until the new package and, if needed, the replacement Claude installation are verified.

## Install the local package

Use Node.js 18 or later. From the extracted package directory:

```sh
node bin/living-spec.js --help
npm test
npm run check
npm run check:release
npm pack
npm install -g ./raitec-living-spec-0.21.0.tgz
living-spec --help
```

This installs a local tarball of the MIT-licensed code. The package is not published to the npm registry; registry publication requires separate authorization. `npm run check:release` checks MIT licensing, the `LICENSE` file, and repository metadata for the GitHub plugin release. It does not require `private: false`.

For a separate synthetic check, run `npm run demo` from the package directory. It creates a temporary report-export project and does not change your existing project.

## Refresh the existing project

```sh
living-spec init /path/to/existing/project --json
living-spec --cwd /path/to/existing/project index --check
living-spec features check --cwd /path/to/existing/project
```

`--cwd` can precede or follow a command. Project commands find an initialized project by walking up to `spec/records/` and execute that project's tools. They require the tools copied by `init`; they never fall back to the package's scaffold. `features` and `ui` also support an explicit `--root` project override.

| Files | Initialization behavior |
| --- | --- |
| `spec/tools/`, `spec/templates/`, `spec/README.md` | Refresh distribution-owned files; back up local modifications first. |
| `spec/CORE.md`, `spec/GLOSSARY.md`, existing base views | Preserve existing project files; create only when missing. |
| `spec/records/`, `spec/proposals/`, `spec/questions/`, `spec/sources/` | Preserve project data. |
| `spec/features/*.json` | Preserve named feature metadata. |
| `spec/INDEX.md` | Rebuild from project records and feature pointers. |
| `spec/FEATURES.md`, `spec/feature-views/` | Refresh marked generated views when features exist. |
| `.claude/rules/spec.md` | Refresh missing or unedited shipped rules; retain customized rules. |
| `CLAUDE.md` | Add or refresh only the marked spec import block. |
| `.gitignore` | May add `spec/.obsidian/workspace*.json` when needed. |

Existing custom files inside tooling directories should not be treated as protected project data. Review every changed file after initialization. The [project guide](../scaffold/spec/README.md) is copied to `spec/README.md` and remains the detailed reference for records and direct Node tools.

### Compare customized rules

If initialization produces `.claude/rules/spec.md.new`, compare it with `.claude/rules/spec.md`. Merge the changes you want, preserve your project's adjustments, and remove the `.new` file after review. Use `--rules` only if you explicitly want to replace the customized rules with the shipped version.

Initialization still installs Claude-specific rules and a `CLAUDE.md` import block even when invoked through the standalone CLI. It does not convert the project to agent-neutral instructions.

### Handle initialization exit codes

| Exit code | Meaning | Next step |
| --- | --- | --- |
| `0` | Initialization or linking completed. | Review the diff and validate. |
| `1` | Invalid path or another initialization/linking error. | Read the diagnostic and fix the input. |
| `3` | The upstream copy already has the same or newer tooling, and this copy is behind. | Bring in shared changes; a separate refresh may be unnecessary. |
| `4` | The upstream copy has other changes this copy lacks. | Bring in shared changes, then run initialization again. |
| `5` | The project's tools are newer than this distribution. | Install a newer distribution rather than downgrade. |

A failed remote fetch produces a warning and cannot confirm that the shared copy is current. Review upstream state yourself before proceeding. `--force` bypasses the version and behind-copy protections; use it only for an intentional, reviewed recovery or downgrade.

## Check named features

Features remain JSON coordination metadata. Do not move their links or statements into a second specification, and do not copy tracker statuses into them.

```sh
cd /path/to/existing/project
living-spec features list
living-spec features build
living-spec index
living-spec features check
living-spec index --check
```

Review warnings about missing or superseded references. They stay visible rather than being silently removed. Answered linked questions remain visible without blocking. `base_spec_sha` is informational and does not trigger automatic stale-context repair.

Generated feature views have ownership markers. If a build refuses to overwrite an unmarked file, inspect and back up that file rather than add the marker just to silence the check. Resolve the ownership conflict, rebuild, and review the result.

Projects without named features do not need to create one for migration. The [report-export example](../examples/report-export/) is synthetic reference data, not material to merge into your project.

## Verify the Claude adapter if you use it

In an environment with Claude Code, add the public GitHub marketplace and install its plugin:

```sh
claude plugin marketplace add riovescu/livingspec
claude plugin install living-spec@living-spec-marketplace
```

For a local checkout, use the extracted directory instead:

```sh
claude plugin marketplace add /path/to/living-spec
claude plugin install living-spec@living-spec-marketplace
```

The root marketplace is `living-spec-marketplace`, the plugin is `living-spec`, and its source is `./`. Both routes install from the distribution root.

Local marketplace installation was tested with Claude Code 2.1.347 in an isolated configuration directory; the installed plugin reported version 0.21.0 and enabled state. Verify that Claude starts a new session with the refreshed project rules. Exercise the workflows you use, such as `/living-spec:init`, proposing or interviewing, with synthetic data first. Live interviews and admission to Anthropic's official catalog have not been tested.

Only then remove a superseded installation, taking care not to remove the new one. Do not remove an entire old marketplace if you still use its other plugins.

## Verify review and update behavior

Run `living-spec ui`, open its loopback URL, and verify that your records, questions, and named features appear. Stop it with `living-spec ui stop` when finished. Never expose its tokenized URL remotely.

File-based answers, approvals, and notes work without Claude. Live interviews still require Claude. **Make official** commits the changes it makes; ordinary review edits stay uncommitted. Keep human approvals and git evidence intact during migration.

The page's **Update now** remains tied to Claude Code's plugin registry and marketplace. It does not upgrade the npm CLI. A local marketplace without a configured remote may be unable to report a latest version. Upgrade the standalone package explicitly, then run `init` for each project that needs refreshed tooling.

Existing direct commands such as `node spec/tools/build-index.js --check` and `node spec/tools/features.js check` remain supported. Keep them in CI if you prefer project-pinned tooling.

## Review and recover

Check `git diff`, run validation, and commit only the intended migration changes. Do not reset away unrelated work to obtain a clean check. Review any old `spec/OVERVIEW.md` or `spec/PRODUCT.md` yourself; these are no longer maintained or marked stale by the module.

If verification fails, stop the new page and restore tooling and rules from your reviewed backup or known-good commit. Preserve new answers, approvals, records, sources, and feature metadata separately before restoring anything. The prior plugin can remain available until the replacement works.

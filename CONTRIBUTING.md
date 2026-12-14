# Contributing to Living Spec

Keep the extraction small. Living Spec 0.21.0 packages the existing record tools and Claude Code adapter together. Changes should preserve the record format, human approval model, and compatibility with project-local JavaScript commands.

## License and public contributions

Living Spec is licensed under the [MIT License](LICENSE) and distributed as a Claude Code plugin through [riovescu/livingspec](https://github.com/riovescu/livingspec). Contributions are accepted through public [issues](https://github.com/riovescu/livingspec/issues) and [pull requests](https://github.com/riovescu/livingspec/pulls). By submitting a contribution, you agree to license it under the same MIT terms.

The npm package intentionally remains `private: true` to block npm registry publication. The MIT-licensed code is available through GitHub, and local npm tarball installation is supported. The package is not published to the npm registry; registry publication requires separate authorization.

Use synthetic examples in public discussions and changes. Do not include confidential product data, private parent-repository material, credentials, or customer records. Report vulnerabilities through the private route in [SECURITY.md](SECURITY.md).

## Set up and validate

Use Node.js 18 or later. The package has no runtime dependencies and does not need a dependency install for its tools or tests.

```sh
node bin/living-spec.js --help
npm test
npm run check
npm run check:release
npm run demo
npm run smoke
```

`npm test` runs `node scripts/test.js`, which enumerates `test/*.test.js` for Node's built-in test runner without relying on shell glob expansion. `npm run check` runs `node scripts/check-package.js`. `npm run demo` runs `node scripts/demo.js` against temporary synthetic data from `examples/report-export/`; it does not initialize or modify your existing projects.

`npm run check:release` checks the MIT license, `LICENSE` file, and repository metadata for the GitHub plugin release. It does not require `private: false` or authorize npm registry publication.

`npm run smoke` packs and installs the real tarball into a disposable prefix, verifies the npm CLI entry point and initialized project directories, and runs feature/index commands plus the installed demo. It never publishes a package or changes the normal global npm prefix.

Run checks on Linux and Windows for changes to path handling, child processes, packaging or CLI forwarding. Node 18 remains the maintained minimum. The [CI workflow release asset](https://github.com/riovescu/livingspec/releases/download/v0.21.0/ci.yml) defines Node 18, 22 and 24 on Ubuntu and Windows. Add it at `.github/workflows/ci.yml` to enable automatic CI; the publication connector lacks workflow-write permission. Do not describe a platform or Claude workflow as validated unless it was actually exercised.

## Choose the right source file

| Area | Source location |
| --- | --- |
| CLI dispatch and project selection | `bin/living-spec.js` |
| Record, feature, and review tools | `scaffold/spec/tools/` |
| Project initialization and session-start hook | `scripts/` |
| Project templates and guide | `scaffold/spec/templates/`, `scaffold/spec/README.md` |
| Claude instructions and integration | `skills/`, `agents/`, `hooks/`, `scaffold/rules/`, `.claude-plugin/` |
| Regression tests and package checks | `test/`, `scripts/test.js`, `scripts/check-package.js` |

Change bundled tools in `scaffold/spec/tools/`, not in a generated demo project or a consumer's `spec/tools/`. Initialization copies the bundled tooling into projects for direct Node use and CI compatibility. The CLI executes those project-local copies for every command except the bundled initializer. Updating the package alone must not silently replace a project's tool version.

When changing `scaffold/rules/spec.md`, update the shipped-rule hash list according to the existing initialization mechanism. Unedited shipped rules can be refreshed; customized rules must remain intact unless the user explicitly selects replacement.

## Preserve the model

Agreed records are the source of specification statements. Features hold identity, owners, and links; generated feature views do not become another agreed specification. Do not add tracker status fields or infer delivery from work-item metadata.

Requirements remain owned by the product owner. Tools must not fabricate approvals or claim that an `approver` string authenticates a person. Keep human confirmation and git review visible. An agent must not independently ratify proposals or operate the product owner's approval controls.

Keep `features` reads deterministic and non-writing. Build operations must respect generated-file ownership markers and refuse to overwrite user-authored files. Missing references, superseded records, and unavailable named repositories must remain explicit rather than silently disappearing.

The CLI forwards existing command semantics. Preserve direct `node spec/tools/...` usage. Test universal `--cwd` before and after commands, upward project discovery, explicit `features`/`ui` root overrides, exit codes, and stdout/stderr behavior. Commands must refuse uninitialized projects rather than fall back to the package scaffold. Wrapper help must stay side-effect-free. `links.js` is a helper, not an exposed command. Do not add runtime dependencies without an explicit design review.

## Add regression coverage

Use Node's built-in `node:test` and the existing fixture helpers. Use temporary directories and synthetic records. Tests must not depend on credentials, a real tracker, an installed Claude plugin, or access to a private source repository.

For write operations, test both expected output and preservation of unrelated files. Cover invalid input, stale generated views, conflicting ownership markers, and unsafe paths where applicable. For UI changes, cover loopback binding, token and Origin handling, human-only routes, and the distinction between a protocol guardrail and an authentication boundary.

Do not make tests call remote services by default. Test git operations with local temporary repositories. Keep Windows child-process behavior and line-ending normalization in view.

## Submit a change for review

Describe the user-visible change, the files it may write, and any compatibility or migration effect. Include the exact checks you ran and their results. Separate tested behavior from instructions that still need manual verification.

Update documentation and add regression tests with behavior changes. Keep synthetic fixtures free of personal data, customer material, internal repository names, and real tracker links. Read [SECURITY.md](SECURITY.md) before reporting a vulnerability.

## Release checklist

For the public GitHub plugin release, verify the MIT license and repository metadata with `npm run check:release`. Review the packed file list and keep private parent-repository history, internal documentation, and confidential product data out of the distribution. Keep the package version, plugin version, and documented tarball name aligned at 0.21.0.

Run tests, package checks, the synthetic demo, and an installation from the actual `npm pack` tarball. Follow the public plugin installation steps in [migration](docs/migration.md) and verify plugin behavior in an environment with Claude Code. Local marketplace installation was tested with Claude Code 2.1.347 in an isolated configuration directory. Live interviews and admission to Anthropic's official catalog have not been tested.

Keep `private: true` for this GitHub plugin release. Changing it or publishing to the npm registry requires a separate, explicit authorization.

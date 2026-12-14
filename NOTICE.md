# Provenance and attribution

Living Spec 0.21.0 is released under the [MIT License](LICENSE). Copyright and author attribution to Radu are retained.

The module was extracted from `plugins/living-spec/` in `raitec-software/raitec-claude-plugins`, including the P2 feature-identity work at commit `8993646c5bc09a8da3523eac092e65570f134966`. The source plugin version was 0.20.0 on that working branch; the source repository's main branch was 0.19.0 at extraction. The standalone repository is [riovescu/livingspec](https://github.com/riovescu/livingspec).

Only the plugin's reusable files were extracted. Parent-repository history, internal planning documents, actual product specifications, meeting sources and local session state are not included. Product-specific examples have been replaced with synthetic report-export, web-client and backend examples.

## Existing credits

The original scaffold guide credits three workflow ideas to Matt Pocock's skills: small-round decision-tree interviews, tests for worthwhile technical decisions, and question framing. These credits remain in `scaffold/spec/README.md`.

The original changelog credits the test-coverage comment idea to [WikiSpec](https://github.com/christianb93/WikiSpec). That credit is preserved. The review-comment workflow interoperates with [Sidemark](https://github.com/coddingtonbear/obsidian-sidemark). Sidemark and Obsidian are optional external tools, not bundled dependencies.

Claude Code is an optional external host for the bundled plugin. The CLI and record tooling use Node built-ins and are not an Anthropic product. No third-party npm dependency tree is bundled. These acknowledgments do not relicense the external projects or claim affiliation with them.

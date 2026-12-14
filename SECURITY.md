# Security policy

Living Spec is a local, file-based tool. It reads and writes project specifications and can invoke git for review and shared-copy operations. Treat its source, the project it operates on, and the machine running it as trusted inputs.

Living Spec 0.21.0 is MIT-licensed and distributed through [riovescu/livingspec](https://github.com/riovescu/livingspec). The npm package intentionally remains `private: true` to block npm registry publication; local tarball installation is supported.

## Report privately

Use GitHub's [private vulnerability reporting route](https://github.com/riovescu/livingspec/security/advisories/new). If private reporting is unavailable, contact the maintainers through an existing private channel or request a confidential channel in a public issue. Do not disclose exploit details, credentials, confidential product data, project records, or private source material in public.

Include the affected version, operating system, Node version, relevant command or UI action, expected and actual behavior, and minimal reproduction steps using synthetic files. Describe possible impact and whether files were changed or information exposed. Redact local usernames, repository paths, tokens, and customer data from logs and screenshots.

Do not publish a proof of concept or vulnerability details until the maintainers have had an opportunity to assess the report and coordinate disclosure. The reporting route carries no guaranteed response or resolution time. The project makes no guaranteed supported-version commitment.

## Local page boundary

The review page binds to `127.0.0.1`. Its printed link contains a token. Host, Origin, and token checks reduce accidental or cross-origin access, but the token is not an authentication security boundary. A person or process on the same machine with the link can reproduce the page's requests and headers.

Never expose the server through a public proxy, remote port forwarding, a shared tunnel, or a non-loopback binding. Do not send its full URL to others or put it in an issue, screenshot, CI log, or chat transcript. Stop an unneeded server with `living-spec ui stop`.

Claude is instructed not to approve, answer for the product owner, make official, or drive the page with browser automation. These are workflow rules, not isolation from a malicious agent or local process. Review approvals in git.

## Approval evidence

An `approver` field is a name in a file. It records intent and does not prove identity. Have the product owner commit their approvals or approve a pull request that contains them. Restrict repository write access and use your normal review controls.

Ratification modifies agreed records and related links. The page's **Make official** action commits the changes it makes. Other answers, approvals, and notes may remain uncommitted. Read the diff before committing or sharing it; do not assume every tool action creates an audit commit.

## Sensitive sources and local state

`spec/sources/` contains evidence such as transcripts, tickets, and old documents. Sources and their logs are intended to be committed and cited. Redact credentials, personal data, confidential customer terms, and other restricted material before adding a source. A later deletion does not remove it from git history. If a secret is committed, rotate it and use your repository's incident process.

Local UI state lives under `LIVING_SPEC_HOME`, defaulting to `~/.living-spec`. State, events, approval wording hashes, server details, and logs may contain conversation content, paths, and the page link. Protect that directory using operating-system account permissions. It is not encrypted by Living Spec.

Feature metadata and work-item URLs are also shared project data. Use synthetic examples and avoid credentials or access tokens in links. HTTP(S) URL validation does not establish that a destination is trustworthy.

## File and process safety

Use a trusted checkout and review packaged contents before installation. Initialization replaces its owned tools, templates, and project guide; it preserves project-owned records and metadata. Back up custom tooling before an upgrade and inspect the resulting diff.

Feature tools validate IDs and filenames, reject symlink metadata and output paths, and protect user-authored files with generated ownership markers. These checks are specific safeguards, not a sandbox for arbitrary untrusted repositories. Other tools have their own validation and may operate on files or invoke git with the privileges of your account.

Shared-copy checks and the page's update functions may access configured git remotes. Network git calls disable interactive credential prompts and have timeouts. The plugin update path uses Claude Code and its local plugin registry; a standalone npm installation does not supply that registry.

## Validation limits

`index --check` and `features check` detect structural errors and stale generated output. Source checks detect changes to ingested evidence. These checks are not exhaustive security audits, identity verification, secret scanning, or proof that requirements are implemented correctly.

The package has no runtime dependencies, but still relies on Node.js, git, the operating system, and optionally Claude Code. Keep those components updated and apply normal repository, workstation, and review security controls.

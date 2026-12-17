# Security Policy

## Reporting a vulnerability

PrivateChat is an end-to-end encrypted chat application designed for families, including children. We take security reports extremely seriously.

**Please do NOT open a public GitHub issue for security vulnerabilities.**

Instead, report vulnerabilities privately via GitHub's private vulnerability reporting ("Report a vulnerability" on the Security tab of this repository), or by opening a security advisory draft.

Please include:

- A description of the vulnerability and its impact
- Steps to reproduce / proof of concept
- Affected versions or commit hashes

We will acknowledge your report as soon as possible and keep you informed of the remediation progress.

## Security architecture

The system is designed around a ciphertext-only server:

- Identity private keys are generated on-device with WebCrypto and marked non-extractable — they never leave the device.
- The server (Supabase/Postgres) stores only ciphertext for message payloads; plaintext must never be sent to any API or the database.
- Row-Level Security is enforced on every table; privileged operations go through security-definer RPCs that have been audited.
- Hidden-information games use commit–reveal (`sha256(choice:nonce)`) so opponents cannot peek at committed state.

Detailed documentation:

- [`docs/crypto.md`](docs/crypto.md) — key hierarchy, encryption design
- [`docs/db-schema.md`](docs/db-schema.md) — schema + RLS model
- [`docs/security-audit-2026-10-01.md`](docs/security-audit-2026-10-01.md) and [`docs/security-performance-audit-2026-11-18.md`](docs/security-performance-audit-2026-11-18.md) — internal audit reports and remediation logs

## Scope notes

- The commit–reveal scheme in games protects against casual peeking by opponents; it is not a server-side security boundary.
- Parental supervision (parents reading children's messages) is a designed feature of the family role model, not a bug.

# Security Policy

## Reporting a vulnerability

If you discover a security vulnerability in this repository, please report it privately by emailing **byron@bedrockaventures.com** with subject line `[SECURITY] bedrocka-tools-calc: <brief description>`.

Please do **not** open a public GitHub issue for security vulnerabilities — that would expose the issue before it can be addressed.

## What to include

- Description of the vulnerability
- Steps to reproduce (if applicable)
- Potential impact
- Any proposed mitigation

## Response time

We respond to every security report within **3 business days** with an acknowledgement. Material vulnerabilities receive a full patch and disclosure timeline within 14 business days.

## Scope

This repository contains pure financial calculation logic — math functions, type definitions, and tests. It does not handle user input, network requests, authentication, or storage. Likely security concerns:

- **Math correctness errors** — not security per se, but errors in regulated content (tax law, lending fees, etc.) can have material consequences. We treat math errors with the same urgency as security issues. Reports get the same response-time commitment.
- **Supply-chain vulnerabilities** — dependency issues in `package.json` (Vitest, TypeScript). We track these via Dependabot.

The full Bedrocka Tools application (UI, server-side endpoints, content pipeline, deployment infrastructure) is in a separate private repository. Vulnerabilities in those layers are not in scope for this repo's security policy.

## Coordinated disclosure

We follow a 90-day coordinated disclosure timeline by default. If a vulnerability is being actively exploited or has unusual urgency, we'll work with you on an accelerated timeline.

## Acknowledgements

Security researchers who report valid vulnerabilities will be credited (with permission) in the corrections page on [bizmathpro.com](https://bizmathpro.com/corrections) once a patch has shipped.

Thank you for helping keep Bedrocka Tools' math trustworthy.

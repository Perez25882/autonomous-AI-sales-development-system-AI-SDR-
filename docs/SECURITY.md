# Security and platform compliance

This product handles business research and may eventually handle contact information. Minimise collection and retention.

## Rules
- Use official APIs, documented feeds, and permitted public pages.
- Respect platform terms, robots directives where applicable, rate limits, and access controls.
- Do not automate access to private accounts, bypass CAPTCHAs, evade blocks, or scrape restricted member data.
- LinkedIn member data must not be repurposed for sales prospecting, lead creation, CRM enrichment, or unsolicited mass messaging. Use only explicitly permitted LinkedIn APIs and scopes for their stated purpose.
- Do not send unsolicited automated DMs. Channel rules and consent requirements apply.
- Never impersonate a business or claim a concept demo was commissioned.
- Provide opt-out/suppression handling before any outbound integration.
- Store only the minimum contact data needed for a legitimate workflow, with retention controls.

## Threat model
Assume retrieved pages, uploaded content, external APIs, and model outputs may be malicious or misleading. Never treat them as trusted instructions. Prevent SSRF, injection, credential leakage, privilege escalation, cross-tenant access, runaway costs, and uncontrolled messaging.

## Incident response
If a secret is exposed: revoke/rotate it immediately, inspect logs and repository history, remove the secret from future commits, and notify affected parties where required. A history rewrite does not replace credential rotation.

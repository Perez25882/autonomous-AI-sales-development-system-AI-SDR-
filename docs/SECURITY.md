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

## Threats and controls
| Threat | Control |
|---|---|
| Stranger signs in | One allowed address, which must be confirmed, and the first account to sign in owns the database for good. Attempts are rate limited and error messages do not reveal accounts |
| Stolen session | HTTP-only, same-site cookies; each request is checked with the auth server, so signing out works at once |
| Reading someone else's data | Row-level security forced on every table; the app's database role can read nothing by itself |
| Research used to reach internal systems (SSRF) | Only http and https on standard ports; every address a name resolves to must be public; the connection goes to the checked address; redirects are checked again; size, time and redirect limits |
| Instructions hidden in a website or reply | Such text is never run or given tools. Models get it as marked data, their output must match a schema and cite known evidence, and the owner approves the result. MCP results carry a warning |
| Unapproved or changed message is sent | The database compares a hash of the exact content with the approval |
| Message to someone who opted out | Opt-outs are checked by the database at sending time, and kept after a company is deleted |
| Sent twice | One delivery per draft and a provider key that stops duplicates; uncertain results are shown as unknown, not retried blindly |
| Forged webhook | Signature and five-minute time limit |
| Harmful demo page | Checked for scripts, outside resources and the required notice; served in a sandbox under a strict policy; random expiring link, stored only as a hash |
| Script injection in the app | Content Security Policy with per-request nonces; no raw HTML from outside is rendered in app pages |
| Spreadsheet formulas in exports | Risky cells are escaped |
| Runaway AI use | Daily token limit reserved before each call, calls per minute, two attempts, no agent loop |
| Agent token misuse | Stored as a hash, expires, read-only by default, rate limited, audited; no tool approves, sends or shares |
| Secrets in the browser, logs or repository | Secret keys are refused in public variables; logs have no content or addresses; GitGuardian checks pull requests |
| Vulnerable packages | Versions are pinned, and `npm run verify` audits npm and Python packages |

## Known limits
- Database connections are always encrypted, but the server's certificate is not checked against Supabase's own authority.
- There is no second sign-in factor in the app. Use a strong, unique password.
- Automated tests are not an independent penetration test.
- `experimentalTriggers` keeps the scheduled function private on Vercel and is a beta feature. If it failed, a caller could only start the daily upkeep early, which prepares drafts and cannot send.
- Laws on unsolicited email differ by country. The app enforces identification and opt-out, but it cannot decide whether you may contact someone. That is the owner's responsibility.

## Incident response
If a secret is exposed: revoke/rotate it immediately, inspect logs and repository history, remove the secret from future commits, and notify affected parties where required. A history rewrite does not replace credential rotation.

# Acceptance tests

What was run, where, and what stood in for an outside service.

**Real in the tests:** PostgreSQL 17, Supabase's own sign-in server, the Next.js production build, the Python research service, and a Chromium browser.
**Local stand-ins:** the prospect's website, the OpenStreetMap search service, Resend, and the AI provider in automated tests.

Files: `D` = `tests/integration/database.test.js`, `W` = `tests/integration/workflow.test.js`, `E` = `tests/e2e/`, `U` = `tests/unit/`, `R` = `services/research/tests/`, `T` = `services/training/tests/`.

## Foundation
- [x] Fresh clone installs with documented commands
- [x] Lint, tests and production build pass on a development machine
- [ ] The same checks pass in CI. **Not run:** GitHub Actions cannot start until the account's billing problem is solved
- [x] Health endpoint is truthful (`U`, `E/setup`)
- [x] Missing or wrong settings give clear errors without leaking values (`U`, `E/setup`)

## Authentication and data
- [x] Anonymous requests cannot read owner data (`E/access`)
- [x] One owner cannot read or change another's records, in every table (`D`)
- [x] Row-level security is forced on every table (`D`)
- [x] CSV export contains only the signed-in owner's records (`D`, `W`)

## Research integrity
- [x] Every lead has a source or is marked as entered by hand (`D`, `W`)
- [x] Every observation has a source page and a time (`W`, `E/workflow`)
- [x] A failed fetch is recorded as failed (`W`, `R`)
- [x] Private, local and metadata addresses, unsafe redirects, oversized answers and other schemes are blocked (`R`)
- [x] Instructions in a fetched page change nothing (`R`, `E/workflow`)

## AI reliability
- [x] Everything works without a provider (`W`, `E/workflow`)
- [x] Invalid output is refused and logged without its content (`W`)
- [x] Timeouts and rate limits lead to a limited number of retries (`W`)
- [x] The daily limit holds under concurrent calls (`D`, `W`)
- [x] Drafts that cite no known evidence are refused (`W`)
- [x] A model is used only after passing with the current prompt (`D`, `W`)
- [x] Fine-tuning data rules and manifest (`T`); one full run with invented data, see `docs/LEARNING.md`

## Approval and external actions
- [x] Nothing is sent without an approval record (`D`, `W`, `E/workflow`)
- [x] Approval covers the exact recipient, channel and content, and an edit withdraws it (`D`, `W`)
- [x] Opt-outs are enforced, from links, replies, bounces and complaints (`D`, `W`, `E/workflow`)
- [x] Every outside action has an audit entry (`W`, `E/workflow`)
- [x] A demo is shared only after approval, by an expiring link (`D`, `W`, `E/workflow`)
- [x] Agents cannot approve, send or share (`E/access`)

## Interface
- [x] Every page on a phone and on a dark desktop: no accessibility violations found by axe, no sideways overflow, no script errors (`E/layout`)

## Full workflow
- [x] Discover, research, store evidence, qualify, recommend, draft, approve, send, reply, outcome, analytics, in a browser (`E/workflow`)
- [x] Requirements, demo, checks, approval, private link, withdrawal, in a browser (`E/workflow`)

## Deployment
- [x] The Vercel build output contains the private scheduled function
- [x] Migrations and backup restore work for a non-superuser like Supabase's
- [x] The research service's container image builds, runs as a normal user and refuses internal addresses
- [ ] Live health check. **Not deployed**
- [ ] Live Supabase, Render, Resend, OpenRouter, Groq and OpenStreetMap search. **Not tested.** `docs/DEPLOYMENT.md` step 6 covers them

No test or demo may be presented as a real customer outcome.

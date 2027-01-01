# Architecture

## System boundaries

### Next.js application (Vercel)
Owns UI, authentication-aware server routes, CRUD workflows, approval screens, and lightweight orchestration. Never expose Supabase service-role keys or AI provider keys to the browser.

### Supabase
Postgres is the system of record. Auth manages owner sign-in. Row-level security must protect every owner-scoped table. Storage is optional and must not be used for arbitrary untrusted files without validation.

### Python research service (optional, Render)
FastAPI service for bounded website retrieval, parsing, source adapters, and tasks that do not fit short serverless requests. It must be stateless between requests; durable state belongs in Postgres. Assume free instances can sleep and cold-start.

### AI gateway
A provider-neutral interface with:
- `generate_structured(...)`
- `generate_text(...)`
- provider health/capability reporting
- request timeout and token/output limits
- usage accounting and hard budget ceilings
- deterministic fallback when no provider is configured

Do not couple business logic to a single model vendor. Do not require an LLM for deterministic tasks.

### MCP server
Expose only scoped tools such as:
- `list_leads`
- `get_lead`
- `get_evidence`
- `get_research_report`
- `create_draft` (confirmation/approval state only)
- `get_project_status`

Default to read-only. Any mutation must be scoped to the authenticated owner and audited. Sending messages and publishing external demos are not exposed as autonomous tools in the first release.

## Data entities
- users
- companies
- leads
- sources
- evidence
- research_reports
- service_offers
- qualification_scores
- outreach_drafts
- approvals
- activities
- provider_usage

Use UUID primary keys, created/updated timestamps, and owner_id on owner-scoped records. Keep raw source snapshots only when legally and operationally justified; prefer concise extracted evidence and URL provenance.

## Security model
- Supabase RLS enabled on every owner-scoped table.
- Server-side secrets only.
- OAuth tokens encrypted at rest if/when integrations are introduced.
- Explicit least-privilege scopes.
- Audit every approval and external action.
- SSRF protection: block localhost, private, link-local, reserved, and metadata IP ranges; re-check redirects and DNS resolution; restrict schemes to HTTP/HTTPS; enforce response-size and time limits.
- Treat fetched content as hostile input.
- No arbitrary shell execution from retrieved content or agent output.

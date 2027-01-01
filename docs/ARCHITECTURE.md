# Architecture

```
Browser ── Next.js app (Vercel) ──┬── Postgres + Auth (Supabase)   the only store of data
                                  ├── Research service (Render)    stateless, reads websites
Claude Code ── /api/mcp ──────────┤── Resend                       sends approved email
Resend ── /api/webhooks/resend ───┘── OpenRouter / Groq / Ollama   optional
```

## Parts

### Next.js application
Pages, server actions and API routes. All keys stay on the server. The browser never talks to Supabase: session tokens are in HTTP-only cookies and the server asks the auth server about them on each request.

### Supabase
Postgres is the only system of record. Firebase is not used, because a second store would duplicate it.

- Tables are in schema `app`, which Supabase's public data API does not expose.
- The server connects as `app_server`. That role cannot read any table. Each transaction switches to `app_user` and names one owner, and row-level security limits it to that owner.
- No service-role key is used anywhere.
- Work that has no signed-in owner, such as webhooks and the schedule, goes through a few narrow database functions.

### Research service
Python and FastAPI. It fetches a few pages of one website or runs one map search, returns the result, and stores nothing. It can sleep when idle; the app waits, then retries a limited number of times.

### Background jobs
Discovery, research, drafting, reply labelling, demos and evaluations are rows in `app.jobs`. A job starts right after the request that created it. If the server stops, the daily schedule picks the job up again. Attempts are limited and a key prevents doing the same work twice.

### AI gateway
One interface for three providers. `src/server/ai/gateway.js`:
- reserves the worst-case number of tokens against a daily limit before each call, also under concurrency
- limits calls per minute, time, response size and attempts (two)
- validates output against a schema and then against task rules, such as "cites known evidence"
- falls back to a template or rule when anything fails

A model is used only if it passed an evaluation **with the prompt in use now** and the owner then turned it on. Changing a prompt switches the task back to its template until the model is evaluated again.

### MCP server
`/api/mcp`, stateless, with a token per client. Read tools: `list_leads`, `get_lead`, `get_research_report`, `get_evidence`, `get_project_status`, `get_demo_brief`. Tokens created with write access also get `create_outreach_draft` and `submit_demo`, which only prepare work for approval. There is no tool to approve, send, share, query, or run commands. Every call is audited.

## Rules held by the database
These hold even if the application has a bug.

- An approval records a hash of the exact channel, recipient, subject and text. Changing any of them withdraws it.
- A delivery cannot be created without a matching approval, to someone who opted out, above the daily limit, or without the sender's name and postal address.
- A demo cannot be shared without an approval of that exact page.
- A model or a learned scoring formula cannot be active without a passing evaluation.
- The audit log cannot be changed or deleted by the application.

## Data
| Migration | Tables |
|---|---|
| `0001_foundation` | owners, audit_events |
| `0002_crm` | services, companies, sources, contacts, leads, activities |
| `0003_research` | jobs, research_reports, evidence, scoring_models, qualification_scores, recommendations |
| `0004_outreach` | approvals, drafts, suppressions, deliveries, messages, follow_ups, outcomes, demos |
| `0005_intelligence` | ai_usage, datasets, dataset_examples, training_runs, models, evaluations, mcp_tokens |

Page content is not stored, only short excerpts that support an observation.

## Scoring
Default weights: fit 20, observed need 30, ability to help 30, evidence quality 10, reachable 10. Every factor states its reason and links its evidence. `docs/LEARNING.md` explains how weights can be learned from real outcomes.

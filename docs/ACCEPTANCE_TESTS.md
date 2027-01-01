# Acceptance tests

## Foundation
- Fresh clone installs with documented commands.
- Lint, tests, and production build pass in CI.
- Health endpoint returns a truthful status.
- Missing environment variables produce actionable errors, not secret leakage.

## Authentication and data
- Anonymous requests cannot read owner data.
- Owner A cannot read or mutate Owner B records.
- RLS is enabled and tested for every owner-scoped table.
- CSV export contains only the authenticated owner's records.

## Research integrity
- Every lead has a source or is explicitly marked manually entered.
- Every extracted claim links to a source URL and retrieval timestamp.
- A failed fetch is recorded as failed, not silently treated as success.
- Private IP, localhost, metadata endpoints, unsafe redirects, oversized responses, and unsupported schemes are blocked.
- Prompt injection in a fetched page cannot change system instructions or trigger tools.

## AI reliability
- App core functions without an AI provider.
- Invalid structured output is rejected and logged safely.
- Provider timeout and rate limit produce bounded retries.
- Hard usage budget cannot be exceeded by an agent loop.
- Model-generated facts are not accepted without evidence.

## Approval and external actions
- No external message is sent without an explicit approval record.
- Approval is tied to exact recipient, channel, and content version.
- Editing content after approval invalidates the approval.
- Opt-out and suppression rules are enforced.
- Every external action has an audit event.

## Deployment
- Production build passes.
- Live health check passes.
- Secrets are configured only in provider dashboards.
- No test or demo is presented as a real customer outcome.

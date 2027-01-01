# Deployment setup

## GitHub
1. Create a new repository under `Perez25882`.
2. Keep it private during initial development; make it public after reviewing secrets, licence, docs, and data handling.
3. Connect Claude Code to GitHub with the official Claude GitHub connection.
4. Protect `main`; use feature branches and pull requests.

## Claude Code from phone
1. Open the Claude mobile app.
2. Open the Code tab (or use https://claude.ai/code in a browser).
3. Connect GitHub when prompted and grant access only to this repository.
4. Start a cloud session on the repository.
5. Ask Claude to read `CLAUDE.md` and all docs before editing.
6. Ask it to execute M0 only, then report commands, test results, branch, and commit/PR.

Cloud session availability depends on Claude plan and account permissions. Do not paste credentials into chat.

## Vercel
No deployment exists yet. Before the first one, check Vercel's current terms to confirm that your plan, the free Hobby plan in particular, permits commercial use.

1. Import the GitHub repository into Vercel. The application is at the repository root and the framework preset is Next.js; no build overrides are needed.
2. Set the Node.js version to 24.x.
3. Add environment variables in Project Settings only when they are needed. M0 needs none. `.env.example` lists the supported names.
4. Enable preview deployments, and keep Deployment Protection on for previews.
5. Deploy from a feature branch first; promote only after checking the preview.

Verify a deployment:

```bash
curl -i https://<deployment-host>/api/health
```

Expect HTTP 200 and `"status":"ok"`. A protected preview returns a Vercel login response instead, so open it in a signed-in browser.

### Configuration failures
- The build stops with `Invalid environment configuration`, naming the variable and the fix but never the value.
- If configuration becomes invalid at runtime, `/api/health` returns 503 and the server log has a `configuration_invalid` event naming the variable.
- A secret or `service_role` key in a `NEXT_PUBLIC_` variable is rejected. Rotate that key in Supabase, because it may already have been exposed.
- `NEXT_PUBLIC_` values can be fixed into the build, so redeploy after changing them.

## Supabase
1. Create a project.
2. Apply committed migrations.
3. Configure Auth redirect URLs for local, preview, and production origins.
4. Add public project URL and anon/publishable key to the app's environment.
5. Add service-role key only to trusted server-side environments if absolutely necessary; never expose it to the browser.
6. Verify RLS policies before importing real data.

## Render
Do not add Render until M3 proves a longer-running Python service is needed. If used on a free instance, expect idle spin-down and cold starts. Do not rely on local disk for durable data. Use Supabase for persistence.

## Free-tier reality
Free plans have quotas, sleep/pausing rules, and feature limits. Check current provider dashboards before deployment. Do not assume background workers, scheduled execution, outbound email, or always-on uptime are free.

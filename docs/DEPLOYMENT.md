# Deployment

Nothing is deployed. Run `npm run verify` first; deploy only a commit that passed. Each step below needs the owner. Do them in this order, and use a preview before production.

Enter keys only in provider dashboards. Never put them in the repository or a chat.

## Cost
Every service here has a free plan, with limits that change; check them before you rely on them.
- **Vercel Hobby is for personal, non-commercial use.** Selling services with it probably needs Pro. Any host that runs Node.js also works.
- **Supabase** pauses inactive free projects and limits how many you can have active.
- **Render** free services sleep when idle and take about a minute to wake.
- **Resend** limits free emails per day and month and needs a domain you own.
- **OpenRouter and Groq** free models have daily limits. Ollama is free but needs a computer that is on and reachable over HTTPS.

## 1. Supabase
1. Create or choose a project for this product only.
2. Copy the direct or session-pooler connection string and apply the migrations from your computer:
   ```bash
   MIGRATION_DATABASE_URL='postgres://...' npm run db:migrate
   ```
3. In the SQL editor, let the app's restricted role sign in. Generate a long password:
   ```sql
   alter role app_server login password 'a-long-random-password';
   ```
4. Build `DATABASE_URL` from the **transaction pooler** string (port 6543), with the user `app_server.<project-ref>` and that password. The app refuses an administrator here.
5. Authentication settings:
   - Create your own user with a strong password and a confirmed address, then **turn off new sign-ups**.
   - Site URL: the app's address. Redirect URL: `https://<app>/auth/confirm`.
   - Optional: to open sign-in links on another device, set the magic link template's link to `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}`.
   - Turn on leaked-password protection if your plan has it.

Leave schema `app` out of the exposed API schemas. The service-role key is not needed.

## 2. Research service (optional)
Without it you can still add leads and record observations by hand.

1. In Render, create a Blueprint from `render.yaml`. It defines one free Docker service and generates its key. It does not deploy by itself on later pushes.
2. Copy the service address to `RESEARCH_SERVICE_URL` and the generated key to `RESEARCH_API_KEY` in the app.

## 3. Email (optional)
1. In Resend, verify a domain you own, with SPF, DKIM and DMARC.
2. Create a key, and set `RESEND_API_KEY` and `RESEND_FROM_EMAIL`. Collecting replies needs a full-access key, because a sending-only key cannot read received email.
3. Add a webhook to `https://<app>/api/webhooks/resend` for `email.delivered`, `email.bounced`, `email.complained`, `email.suppressed` and `email.received`. Put its signing secret in `RESEND_WEBHOOK_SECRET`.
4. To collect replies, set up receiving on a subdomain and set `RESEND_INBOUND_DOMAIN`. Otherwise replies go to your sender address and you paste them in.
5. In the app's Settings, enter your sender name and postal address. Sending is refused without them.

## 4. AI (optional)
Set any of `OPENROUTER_API_KEY`, `GROQ_API_KEY` and `OLLAMA_BASE_URL`. Then add and evaluate a model in **AI and learning**; until one passes, templates and rules are used.

## 5. Vercel
1. Import the repository. The app is at its root and needs no build overrides. Choose Node.js 24.x.
2. Add the variables listed in `.env.example`, except `MIGRATION_DATABASE_URL`. Set every variable of a group, or none.
3. `vercel.json` turns off automatic deployments from Git, so a push or merge deploys nothing. Deploy on purpose with `vercel deploy`, or remove that setting later.
4. `vercel.json` also defines a daily schedule at 06:00 UTC. It calls a private function, so it needs no secret. Schedules start active in production and inactive in previews.

Hosting elsewhere: run `npm run build` and `npm start`, and call `POST /api/cron` daily with `Authorization: Bearer <CRON_SECRET>`.

## 6. Check the deployment
1. `curl -i https://<app>/api/health` returns 200 and `"status":"ok"`.
2. Open a private page in a private window; you must be sent to sign-in.
3. Sign in, then run every connection test in **Settings**.
4. Add your own website as a lead, research it, approve a draft to **your own address**, and send it. Reply, and use the unsubscribe link.
5. Run the schedule once from Vercel's dashboard.

Steps 3 to 5 are the first use of the live services. Local tests used stand-ins for some of them; see `docs/ACCEPTANCE_TESTS.md`.

## 7. Connect Claude Code (optional)
1. In Settings, create an agent token. Leave writing off unless you want drafts or demos prepared.
2. On your computer:
   ```bash
   claude mcp add --transport http revenue-operations https://<app>/api/mcp --header "Authorization: Bearer <token>"
   ```

## Configuration errors
- The build stops with `Invalid environment configuration`, naming the variable and the fix but never the value.
- If configuration becomes invalid later, `/api/health` returns 503 and the log has `configuration_invalid`.
- If a secret key was ever in a `NEXT_PUBLIC_` variable, replace it at Supabase. It may have been exposed.
- `NEXT_PUBLIC_` values are fixed when the app is built, so redeploy after changing them.

## GitHub
The repository is public on purpose. Protect `main`, use pull requests, and turn on secret scanning with push protection. Do not make GitHub Actions a required check: it is optional, and `npm run verify` on a development machine is the release gate.

# Running it

## Monitor
- Check `/api/health` with an uptime monitor. Do not rely on page status codes: a page that fails while loading shows an error screen with status 200.
- **Settings** tests each connection when you ask.
- **Activity** lists recent jobs, failures and audit events.
- Logs are single-line JSON with an `event` field, without message text, addresses or keys. Useful events: `configuration_invalid`, `ai_call`, `schedule_finished`, `owner_mismatch`. No external error tracker is included.

## Back up
Supabase's free plan has no automatic backups that you can restore, so take one at least weekly. Use an administrator connection, not `app_server`:

```bash
pg_dump "$MIGRATION_DATABASE_URL" --schema=app --schema=private --schema=app_migrations --format=custom --file=backup.dump
```

The file contains contact details. Encrypt it and keep it outside the repository.

To restore into a **new** project:
1. Create the roles: `create role app_user nologin noinherit; create role app_server nologin noinherit; grant app_user to app_server; alter role app_server set statement_timeout = '15s';`
2. `pg_restore --dbname="$NEW_DATABASE_URL" --exit-on-error backup.dump`. On Supabase, add `--no-owner`.
3. `npm run db:migrate` must report `Already up to date.`
4. Give `app_server` a new password and continue with `docs/DEPLOYMENT.md`.

Sign-in accounts are in Supabase Auth and are not in this backup. A new project gives the owner a new id, so the old data stays hidden until an administrator updates it. Restoring to the same project avoids this.

## Export
**Settings** downloads CSV files for leads, contacts, messages, evidence, outcomes, opt-outs and the audit log.

## Delete
- Deleting a lead removes its company, contacts, evidence, messages and derived training examples. Opt-outs are kept, so the person is not contacted again.
- Archived leads are deleted after the retention period in Settings (two years by default).

## When something goes wrong
| Problem | What to do |
|---|---|
| Delivery says **unknown** | Resend did not answer, so the email may have been sent. Check Resend, then retry from the lead. The same key stops a duplicate, and the app refuses after 23 hours because Resend forgets keys after 24 |
| Jobs stay queued | The schedule is not running. Check it in Vercel, or call `/api/cron` |
| Research says the service is starting | A free Render instance was asleep. Try again after a minute |
| Cannot sign in | The address must equal `OWNER_EMAIL` and be confirmed. The first account to sign in owns the database; `owner_mismatch` in the log means another account did |
| A key leaked | Revoke it at the provider first, then replace it in the dashboard and redeploy |
| An agent token leaked | Revoke it in Settings; it stops at once |
| A bad release | Roll back in Vercel. Migrations only go forward: fix with a new one |
| Stop all sending now | Set the daily send limit to 0 in Settings, or remove the Resend key |

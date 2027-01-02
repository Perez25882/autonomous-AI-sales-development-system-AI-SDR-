import { Check, CheckGroup, Field, Form } from '../../../components/form.jsx';
import { Badge, Empty, Page, Section, When } from '../../../components/ui.jsx';
import { CHANNELS, INDUSTRIES } from '../../../lib/catalogue.js';
import { read } from '../../../server/auth.js';
import { getConfig } from '../../../server/config.js';
import { EXPORT_NAMES } from '../../../server/crm.js';
import * as actions from '../../actions.js';

export const metadata = { title: 'Settings' };
const REASONS = { unsubscribed: 'Used the unsubscribe link', replied_stop: 'Asked in a reply', bounced: 'Address does not work', complained: 'Marked as spam', owner: 'Added by you' };

export default async function SettingsPage() {
  const { owner, tokens, suppressions, webhook } = await read(async (sql) => ({
    owner: (await sql`select * from app.owners`)[0],
    tokens: await sql`select * from app.mcp_tokens order by created_at desc limit 50`,
    suppressions: await sql`select * from app.suppressions order by created_at desc limit 200`,
    webhook: (await sql`select max(created_at) as at from app.audit_events where actor = 'webhook'`)[0].at,
  }));
  const config = getConfig();
  const integrations = [
    ['Database and sign-in', true, 'Supabase. Connected, or this page would not load.'],
    ['Website research', config.research, 'Reads public websites and searches OpenStreetMap.'],
    ['Email sending', config.email, config.email ? <>Resend, from {config.email.from}. {webhook ? <>Last delivery event or reply <When at={webhook} time />.</> : 'No delivery event has arrived yet.'}</> : 'Resend. Without it, you can copy messages and record them as sent.'],
    ['Email replies', config.email?.inboundDomain, config.email?.inboundDomain ? `Collected at ${config.email.inboundDomain}.` : 'Replies go to your own inbox. Paste them on the lead page.'],
    ['OpenRouter', config.ai.openrouter, 'Optional AI provider.'], ['Groq', config.ai.groq, 'Optional AI provider.'], ['Ollama', config.ai.ollama, 'Optional models on your own machine.'],
    ['Daily schedule', config.cronSecret, 'Prepares follow-up drafts, retries stuck tasks, and deletes old records.'],
  ];
  return (
    <Page title="Settings">
      <Section title="Profile and limits">
        <Form action={actions.saveSettings} submit="Save settings">
          <Field label="Business name" name="business_name" defaultValue={owner.business_name} maxLength={200} />
          <Field label="Sender name" name="sender_name" defaultValue={owner.sender_name} maxLength={200} help="Shown to everyone you email." />
          <Field label="Postal address" name="sender_address" defaultValue={owner.sender_address} maxLength={500} help="Shown in every email. Many countries require it." />
          <CheckGroup legend="Target types of business" name="target_industries" options={Object.entries(INDUSTRIES)} selected={owner.target_industries} />
          <Field label="Target countries" name="target_countries" defaultValue={owner.target_countries.join(', ')} placeholder="GH, NG, GB" help="Two-letter codes. Leave empty for anywhere." />
          <div className="pair">
            <Field label="Emails per day, at most" name="daily_send_limit" type="number" min={0} max={200} defaultValue={owner.daily_send_limit} />
            <Field label="AI tokens per day, at most" name="ai_daily_token_limit" type="number" min={0} max={10000000} defaultValue={owner.ai_daily_token_limit} />
          </div>
          <Field label="Days to keep archived companies" name="retention_days" type="number" min={30} max={3650} defaultValue={owner.retention_days} />
          <Check name="ai_enabled" label="Allow AI for the tasks you have approved a model for" defaultChecked={owner.ai_enabled} />
        </Form>
      </Section>
      <Section title="Connections" note="“Configured” means the settings are present. Use the button to test them.">
        <ul className="list">{integrations.map(([name, on, detail]) => <li key={name} className="row"><span><strong>{name}</strong><br /><small>{detail}</small></span><Badge status={on ? 'active' : 'retired'}>{on ? 'Configured' : 'Not configured'}</Badge></li>)}</ul>
        <Form action={actions.testIntegrations} submit="Test connections" pending="Testing…" quiet />
      </Section>
      <Section title="Agent access" note="Lets an assistant such as Claude Code read leads and demo briefs through MCP at /api/mcp. It can never approve, send, or share anything.">
        {tokens.length > 0 && <ul className="list">{tokens.map((token) => {
          const ended = token.revoked_at || token.expires_at < new Date();
          return <li key={token.id} className="row"><span><strong>{token.name}</strong> · {token.can_write ? 'Read, draft messages, and submit demos' : 'Read only'}<br /><small>{token.revoked_at ? 'Revoked' : <>Expires <When at={token.expires_at} /></>}{token.last_used_at && <> · last used <When at={token.last_used_at} time /></>}</small></span>{!ended && <Form action={actions.revokeToken} submit="Revoke" quiet inline label={`Revoke ${token.name}`}><input type="hidden" name="id" value={token.id} /></Form>}</li>;
        })}</ul>}
        <Form action={actions.createToken} submit="Create a token" label="Create a token">
          <div className="pair"><Field label="Name" name="name" required maxLength={100} placeholder="My laptop" /><Field label="Days until it expires" name="days" type="number" min={1} max={365} defaultValue={30} /></div>
          <Check name="can_write" label="Also allow drafting messages and submitting demo pages for your review" />
        </Form>
      </Section>
      <Section title="Do not contact" note="These addresses are blocked for good. To add one, open the lead and choose “Do not contact”.">
        {suppressions.length ? <ul className="list compact">{suppressions.map((item) => <li key={item.id} className="row"><span>{item.address} <small>{CHANNELS[item.channel]} · {REASONS[item.reason]}</small></span><small><When at={item.created_at} /></small></li>)}</ul> : <Empty>No one has opted out.</Empty>}
      </Section>
      <Section title="Export your data" note="CSV files that open in any spreadsheet. Each download is recorded in the audit trail.">
        <ul className="list compact">{EXPORT_NAMES.map((name) => <li key={name}><a href={`/api/export/${name}`}>{name[0].toUpperCase() + name.slice(1)}</a></li>)}</ul>
      </Section>
    </Page>
  );
}

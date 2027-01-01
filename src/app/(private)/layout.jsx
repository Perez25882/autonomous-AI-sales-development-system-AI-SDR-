import Link from 'next/link';
import { Nav } from '../../components/nav.jsx';
import { APP_NAME } from '../../lib/app.js';
import { getSystemStatus } from '../../lib/status.js';
import { read } from '../../server/auth.js';
import { signOut } from '../actions.js';

function Setup({ status }) {
  return (
    <main className="narrow">
      <h1>{APP_NAME}</h1>
      {status === 'misconfigured' ? (
        <div className="notice" role="alert">
          <strong>Configuration needs attention</strong>
          <p>A setting is missing or invalid. The server log names the variable and how to fix it.</p>
        </div>
      ) : (
        <div className="message">
          <h2>Setup is not finished</h2>
          <p>No database or sign-in is connected yet, so there is nothing to show. Follow docs/DEPLOYMENT.md, set the variables listed in .env.example, and restart.</p>
        </div>
      )}
    </main>
  );
}

export default async function PrivateLayout({ children }) {
  const { configured, status } = getSystemStatus(process.env);
  if (!configured) return <Setup status={status} />;
  const [{ waiting }] = await read((sql) => sql`
    select ((select count(*) from app.drafts d join app.leads l on l.id = d.lead_id where d.status in ('draft', 'approved') and l.archived_at is null)
      + (select count(*) from app.demos where status = 'ready'))::int as waiting`);
  return (
    <div className="shell">
      <a className="skip" href="#content">Skip to content</a>
      <header className="site-header">
        <Link href="/" className="brand">{APP_NAME}</Link>
        <form action={signOut}><button type="submit" className="button-text">Sign out</button></form>
      </header>
      <Nav waiting={waiting} />
      <main id="content">{children}</main>
    </div>
  );
}

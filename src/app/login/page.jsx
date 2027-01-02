import { redirect } from 'next/navigation';
import { Field, Form } from '../../components/form.jsx';
import { APP_NAME } from '../../lib/app.js';
import { getOwner } from '../../server/auth.js';
import { getConfig } from '../../server/config.js';
import { signIn } from '../actions.js';

export const metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }) {
  if (!getConfig().core) redirect('/');
  if (await getOwner()) redirect('/');
  const { failed } = await searchParams;
  return (
    <main className="narrow">
      <h1>{APP_NAME}</h1>
      <p className="note">This is a private workspace with one account.</p>
      {failed && <p className="callout state-bad" role="alert">That link is invalid or has expired. Ask for a new one.</p>}
      <Form action={signIn} submit="Sign in" pending="Signing in…" label="Sign in with a password">
        <input type="hidden" name="method" value="password" />
        <Field label="Email" name="email" type="email" required autoComplete="username" />
        <Field label="Password" name="password" type="password" required autoComplete="current-password" />
      </Form>
      <details>
        <summary>Email me a link instead</summary>
        <Form action={signIn} submit="Send the link" pending="Sending…" label="Sign in with a link">
          <input type="hidden" name="method" value="link" />
          <Field label="Email" name="email" type="email" required autoComplete="username" />
        </Form>
      </details>
    </main>
  );
}

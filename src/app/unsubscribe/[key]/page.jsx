import { Form } from '../../../components/form.jsx';
import { confirmUnsubscribe } from './actions.js';

export const metadata = { title: 'Stop emails' };

/** A button, because mail scanners open links and must not unsubscribe people. */
export default async function UnsubscribePage({ params }) {
  const { key } = await params;
  return (
    <main className="narrow">
      <h1>Stop these emails</h1>
      <p>Press the button and you will not be emailed again.</p>
      <Form action={confirmUnsubscribe} submit="Stop emails" pending="Saving…"><input type="hidden" name="key" value={key} /></Form>
    </main>
  );
}

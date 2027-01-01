import { Field, Form } from '../../../../components/form.jsx';
import { Page } from '../../../../components/ui.jsx';
import { INDUSTRIES } from '../../../../lib/catalogue.js';
import { requireOwner } from '../../../../server/auth.js';
import { getConfig } from '../../../../server/config.js';
import { createLead } from '../../../actions.js';

export const metadata = { title: 'Add company' };

export default async function NewLeadPage() {
  await requireOwner();
  return (
    <Page title="Add company" intro={getConfig().research ? 'If there is a website, it is read and scored straight away.' : 'The research service is not configured, so the website will not be read yet.'}>
      <Form action={createLead} submit="Add company" pending="Adding…">
        <Field label="Company name" name="name" required maxLength={300} autoComplete="off" />
        <Field label="Website" name="website" inputMode="url" placeholder="example.com" autoComplete="off" help="Their own site. Leave empty if there is none." />
        <Field label="Type of business" name="industry" options={[['', 'Not set'], ...Object.entries(INDUSTRIES)]} />
        <div className="pair">
          <Field label="City" name="city" maxLength={200} />
          <Field label="Country code" name="country" maxLength={2} placeholder="GH" />
        </div>
      </Form>
    </Page>
  );
}

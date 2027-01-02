import { Field, Form } from '../../../../components/form.jsx';
import { Page } from '../../../../components/ui.jsx';
import { INDUSTRIES } from '../../../../lib/catalogue.js';
import { requireOwner } from '../../../../server/auth.js';
import { importLeads } from '../../../actions.js';

export const metadata = { title: 'Import companies' };

export default async function ImportPage() {
  await requireOwner();
  return (
    <Page title="Import companies" intro="Import a list you are entitled to use. Companies you already have are skipped.">
      <Form action={importLeads} submit="Import" pending="Importing…" resetOnSuccess>
        <Field label="CSV file" name="file" type="file" accept=".csv,text/csv" required help="Up to 500 rows. The first line names the columns: name (required), website, industry, city, country." />
      </Form>
      <p className="note">Industry must be one of: {Object.keys(INDUSTRIES).join(', ')}. Country is a two-letter code, such as GH.</p>
    </Page>
  );
}

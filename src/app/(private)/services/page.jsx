import { Check, CheckGroup, Field, Form } from '../../../components/form.jsx';
import { Badge, Empty, Page, Section } from '../../../components/ui.jsx';
import { PROBLEM_CATEGORIES } from '../../../lib/catalogue.js';
import { read } from '../../../server/auth.js';
import { saveService } from '../../actions.js';

export const metadata = { title: 'Services' };

function ServiceForm({ service, submit }) {
  return (
    <Form action={saveService} submit={submit} resetOnSuccess={!service}>
      {service && <input type="hidden" name="id" value={service.id} />}
      <Field label="Name" name="name" required maxLength={200} defaultValue={service?.name} />
      <Field label="What it does" name="description" rows={2} defaultValue={service?.description} help="Used word for word in drafts, so write it as you would say it to a customer." />
      <Field label="Price note (private)" name="price_note" maxLength={200} defaultValue={service?.price_note} />
      <CheckGroup legend="Problems it fixes" name="addresses" options={Object.entries(PROBLEM_CATEGORIES)} selected={service?.addresses} />
      <Check name="enabled" label="Recommend this service" defaultChecked={service?.enabled ?? true} />
    </Form>
  );
}

export default async function ServicesPage() {
  const services = await read((sql) => sql`select s.*, (select count(*) from app.recommendations r where r.service_id = s.id)::int as fits from app.services s order by s.enabled desc, s.name`);
  return (
    <Page title="Services" intro="What you sell. A service is recommended only when a problem it fixes was seen on a company’s website.">
      <Section title="Your services">
        {services.length ? services.map((service) => (
          <details key={service.id} className="card"><summary><strong>{service.name}</strong> <Badge status={service.enabled ? 'active' : 'retired'}>{service.enabled ? 'Recommended' : 'Off'}</Badge> <small>Fits {service.fits} {service.fits === 1 ? 'lead' : 'leads'}</small></summary><ServiceForm service={service} submit="Save" /></details>
        )) : <Empty>No services yet. Nothing can be recommended until you add one.</Empty>}
      </Section>
      <Section title="Add a service"><ServiceForm submit="Add service" /></Section>
    </Page>
  );
}

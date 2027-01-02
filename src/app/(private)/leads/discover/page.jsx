import Link from 'next/link';
import { Field, Form } from '../../../../components/form.jsx';
import { JobWatcher } from '../../../../components/job-watcher.jsx';
import { Badge, Empty, Outside, Page, Section, When } from '../../../../components/ui.jsx';
import { INDUSTRIES } from '../../../../lib/catalogue.js';
import { read } from '../../../../server/auth.js';
import { getConfig } from '../../../../server/config.js';
import { discoverLeads } from '../../../actions.js';

export const metadata = { title: 'Find companies' };

export default async function DiscoverPage() {
  const jobs = await read((sql) => sql`select * from app.jobs where kind = 'discover' order by created_at desc limit 10`);
  const live = jobs.filter((job) => ['queued', 'running'].includes(job.status));
  return (
    <Page title="Find companies" intro={<>Searches <Outside href="https://www.openstreetmap.org/copyright">OpenStreetMap</Outside>, a public map. Coverage varies by city, and only companies that are on the map can be found.</>}>
      {getConfig().research ? (
        <Form action={discoverLeads} submit="Search" pending="Starting…">
          <Field label="Type of business" name="category" options={Object.entries(INDUSTRIES)} />
          <div className="pair">
            <Field label="City" name="city" required maxLength={100} placeholder="Accra" />
            <Field label="Country code" name="country" required maxLength={2} placeholder="GH" />
          </div>
          <Field label="At most" name="limit" type="number" min={1} max={50} defaultValue={20} />
        </Form>
      ) : <Empty>The research service is not configured, so search is unavailable. You can still <Link href="/leads/new">add</Link> or <Link href="/leads/import">import</Link> companies.</Empty>}
      <JobWatcher jobs={live}>Searching…</JobWatcher>
      <Section title="Recent searches">
        {jobs.length ? (
          <ul className="list">{jobs.map((job) => (
            <li key={job.id} className="row">
              <span>{INDUSTRIES[job.payload.category]} in {job.payload.city}, {job.payload.country}<br /><small><When at={job.created_at} time /></small></span>
              <span className="row-end">{job.status === 'succeeded' ? `Found ${job.result.found}, added ${job.result.added}` : job.status === 'failed' ? <span className="state-bad">{job.error}</span> : <Badge status={job.status} />}</span>
            </li>))}
          </ul>
        ) : <Empty>No searches yet.</Empty>}
      </Section>
    </Page>
  );
}

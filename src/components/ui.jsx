import Link from 'next/link';
import { LEAD_STATUSES } from '../lib/catalogue.js';

const DATE = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const TIME = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });

export function When({ at, time = false }) {
  const date = new Date(at);
  return <time dateTime={date.toISOString()}>{(time ? TIME : DATE).format(date)}{time && ' UTC'}</time>;
}

export function Page({ title, intro, actions, children }) {
  return (
    <>
      <div className="page-head">
        <div><h1>{title}</h1>{intro && <p>{intro}</p>}</div>
        {actions && <div className="page-actions">{actions}</div>}
      </div>
      {children}
    </>
  );
}

export function Section({ title, note, children, id }) {
  const heading = id ?? `s-${title.toLowerCase().replace(/[^a-z]+/g, '-')}`;
  return (
    <section aria-labelledby={heading}>
      <h2 id={heading}>{title}</h2>
      {note && <p className="note">{note}</p>}
      {children}
    </section>
  );
}

export function Empty({ children }) {
  return <p className="empty">{children}</p>;
}

const TONES = {
  won: 'good', interested: 'good', proposal: 'good', approved: 'good', sent: 'good', delivered: 'good', shared: 'good', ready: 'good', active: 'good', complete: 'good',
  lost: 'idle', disqualified: 'idle', rejected: 'idle', revoked: 'idle', retired: 'idle', failed: 'bad', bounced: 'bad', complained: 'bad', unknown: 'bad',
};
export function Badge({ status, children }) {
  return <span className={`badge badge-${TONES[status] ?? 'plain'}`}>{children ?? LEAD_STATUSES[status] ?? status.replaceAll('_', ' ')}</span>;
}

/** Links only to web addresses, whatever was stored. */
export function Outside({ href, children }) {
  if (!/^https?:\/\//i.test(href ?? '')) return <span>{children ?? href}</span>;
  return <a href={href} target="_blank" rel="noopener noreferrer nofollow">{children ?? href.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</a>;
}

/** Page links that keep the current filters. */
export function Pager({ path, params, page, hasMore }) {
  if (page === 1 && !hasMore) return null;
  const link = (next) => `${path}?${new URLSearchParams({ ...params, page: next })}`;
  return (
    <nav className="pager" aria-label="Pages">
      {page > 1 ? <Link href={link(page - 1)}>Previous</Link> : <span />}
      <span>Page {page}</span>
      {hasMore ? <Link href={link(page + 1)}>Next</Link> : <span />}
    </nav>
  );
}

/** One-hue bars. Every value is written beside its bar, so the chart is also its table. */
export function Bars({ rows, label, unit = '' }) {
  const most = Math.max(1, ...rows.map((row) => row.value));
  return (
    <table className="bars">
      <caption className="visually-hidden">{label}</caption>
      <tbody>
        {rows.map((row) => (
          <tr key={row.name}>
            <th scope="row">{row.name}</th>
            <td className="bar-cell" aria-hidden="true">
              <svg viewBox="0 0 100 8" preserveAspectRatio="none"><title>{`${row.name}: ${row.value}${unit}`}</title><rect width={row.value ? Math.max(1, (row.value / most) * 100) : 0} height="8" /></svg>
            </td>
            <td className="bar-value">{row.value}{unit}{row.note && <small> {row.note}</small>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Stats({ items }) {
  return (
    <dl className="stats">
      {items.map(({ name, value, note, href }) => (
        <div key={name}><dt>{href ? <Link href={href}>{name}</Link> : name}</dt><dd>{value}</dd>{note && <dd className="help">{note}</dd>}</div>
      ))}
    </dl>
  );
}

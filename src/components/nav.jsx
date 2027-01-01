'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const ITEMS = [
  ['/', 'Today'], ['/leads', 'Leads'], ['/approvals', 'Approvals'], ['/conversations', 'Conversations'], ['/demos', 'Demos'],
  ['/services', 'Services'], ['/analytics', 'Analytics'], ['/learning', 'AI and learning'], ['/activity', 'Activity'], ['/settings', 'Settings'],
];

export function Nav({ waiting }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="nav">
      <ul>
        {ITEMS.map(([href, text]) => (
          <li key={href}>
            <Link href={href} aria-current={(href === '/' ? path === '/' : path.startsWith(href)) ? 'page' : undefined}>
              {text}{href === '/approvals' && waiting > 0 && <span className="count" aria-label={`${waiting} waiting`}>{waiting}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { checkJobs } from '../app/actions.js';

/** Refreshes the page when background work finishes. Slows down, then stops after ten minutes. */
export function JobWatcher({ jobs, children = 'Working…' }) {
  const router = useRouter();
  const key = jobs.map((job) => `${job.id}:${job.status}`).join(',');

  useEffect(() => {
    if (!key) return undefined;
    const ids = key.split(',').map((item) => item.split(':')[0]);
    const started = Date.now();
    let timer;
    const poll = async () => {
      try {
        const now = await checkJobs(ids);
        if (now.some((job) => job.status === 'succeeded' || job.status === 'failed')) {
          router.refresh();
          return;
        }
      } catch {
        // A dropped connection is retried below.
      }
      const waited = Date.now() - started;
      if (waited < 600_000) timer = setTimeout(poll, waited < 20_000 ? 1500 : 8000);
    };
    timer = setTimeout(poll, 1000);
    return () => clearTimeout(timer);
  }, [key, router]);

  return key ? <p className="working" role="status">{children}</p> : null;
}

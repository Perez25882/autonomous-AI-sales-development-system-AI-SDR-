import postgres from 'postgres';

let client;

/** Encrypts every connection that leaves this machine, whatever the URL says. */
export const tlsFor = (url) => (['localhost', '127.0.0.1'].includes(new URL(url).hostname) ? false : 'require');

/** Lazily connects as app_server, a role that cannot read any table by itself. */
function connection() {
  if (!client) {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
    client = postgres(process.env.DATABASE_URL, {
      // Supabase's transaction pooler does not support prepared statements.
      prepare: false,
      max: 5,
      idle_timeout: 20,
      connect_timeout: 10,
      connection: { application_name: 'web' },
      ssl: tlsFor(process.env.DATABASE_URL),
    });
  }
  return client;
}

/**
 * Runs `work` in a transaction limited by row-level security to one owner.
 * This is the only way the application reads or writes owner data.
 */
export function withOwner(ownerId, work) {
  return connection().begin(async (sql) => {
    await sql`select set_config('role', 'app_user', true), set_config('app.owner_id', ${ownerId}, true)`;
    return work(sql);
  });
}

/** Access to the handful of functions granted to app_server. No tables. */
export function serverSql() {
  return connection();
}

export async function closeDatabase() {
  const open = client;
  client = undefined;
  await open?.end({ timeout: 5 });
}

/** Turns rule violations raised by the database into text that is safe to show. */
export function describeDatabaseError(error) {
  if (error?.code === '23514' && !error.constraint_name) return error.message;
  if (error?.code === '23505') return 'That record already exists.';
  if (['23514', '23502', '23503', '22P02', '22001'].includes(error?.code)) {
    return 'The database rejected those details as invalid.';
  }
  return null;
}

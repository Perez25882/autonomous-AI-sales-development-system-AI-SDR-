// Applies db/migrations in order. Run with a privileged connection, never the
// runtime one: MIGRATION_DATABASE_URL=... npm run db:migrate
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import postgres from 'postgres';
import { tlsFor } from '../src/server/db.js';

const DIRECTORY = new URL('../db/migrations/', import.meta.url);

export async function migrate(url) {
  const sql = postgres(url, { max: 1, onnotice: () => {}, prepare: false, ssl: tlsFor(url) });
  const applied = [];
  try {
    await sql`create schema if not exists app_migrations`;
    await sql`create table if not exists app_migrations.history (
      name text primary key, checksum text not null, applied_at timestamptz not null default now())`;
    const files = (await readdir(DIRECTORY)).filter((name) => name.endsWith('.sql')).sort();
    for (const name of files) {
      const source = await readFile(new URL(name, DIRECTORY), 'utf8');
      const checksum = createHash('sha256').update(source).digest('hex');
      await sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtext('app_migrations'))`;
        const [done] = await tx`select checksum from app_migrations.history where name = ${name}`;
        if (done) {
          if (done.checksum !== checksum) {
            throw new Error(`${name} changed after it was applied. Add a new migration instead.`);
          }
          return;
        }
        await tx.unsafe(source);
        await tx`insert into app_migrations.history (name, checksum) values (${name}, ${checksum})`;
        applied.push(name);
      });
    }
    return applied;
  } finally {
    await sql.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) {
    console.error('Set MIGRATION_DATABASE_URL to a connection that can create schemas and roles.');
    process.exit(1);
  }
  try {
    const applied = await migrate(url);
    console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Already up to date.');
  } catch (error) {
    console.error(`Migration failed: ${error.message}`);
    process.exit(1);
  }
}

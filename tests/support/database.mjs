import postgres from 'postgres';
import { migrate } from '../../scripts/migrate.mjs';

const ADMIN_URL = process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:54329/postgres';

/**
 * Creates an empty database, migrated by a role with the same powers as
 * Supabase's `postgres` role: it can bypass RLS but is not a superuser.
 */
export async function createDatabase(name) {
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`
    do $$ begin
      if not exists (select from pg_roles where rolname = 'migrator') then
        create role migrator login password 'migrator' createrole bypassrls;
      end if;
    end $$`);
  await admin.unsafe(`drop database if exists ${name} with (force)`);
  await admin.unsafe(`create database ${name} owner migrator`);
  const url = (user) => {
    const parsed = new URL(ADMIN_URL);
    parsed.username = user;
    parsed.password = user;
    parsed.pathname = `/${name}`;
    return parsed.href;
  };
  await migrate(url('migrator'));
  await admin.unsafe(`alter role app_server login password 'app_server'`);
  await admin.end();
  return { serverUrl: url('app_server'), migratorUrl: url('migrator') };
}

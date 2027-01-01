create role supabase_auth_admin login createrole password 'postgres';
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth authorization supabase_auth_admin;
alter role supabase_auth_admin set search_path = 'auth';
grant create on database postgres to supabase_auth_admin;

-- The anon (not signed in) role still held full table rights on the inventory and finance
-- schemas from old migrations. Row-level security already refuses it (every policy is for
-- signed-in users), so nothing was readable; the rights are removed so a future policy
-- mistake cannot open these tables to the public key. The backend uses the service role and
-- signed-in users keep their access. No data is changed.

revoke all on all tables in schema inventory from anon;
revoke all on all tables in schema finance from anon;
revoke all on all sequences in schema inventory from anon;
revoke all on all sequences in schema finance from anon;
revoke execute on all functions in schema inventory from anon;
revoke execute on all functions in schema finance from anon;
revoke usage on schema inventory from anon;
revoke usage on schema finance from anon;

alter default privileges in schema inventory revoke all on tables from anon;
alter default privileges in schema finance revoke all on tables from anon;
alter default privileges in schema inventory revoke execute on functions from anon;
alter default privileges in schema finance revoke execute on functions from anon;

/* eslint-disable @typescript-eslint/no-require-imports -- Destructive historical SQL only in a guarded fresh native test database. */
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {prepareBundle}=require('../../scripts/prepare-telegram-migration-bundle.cjs')

exports.prepareFullLinkDatabase=async function(db){
 const name=(await db.query('SELECT current_database() AS name')).rows[0].name
 assert.match(name,/^audit_concurrency_[a-f0-9]{12}$/,'Only the native runner disposable database is allowed')
 const existing=(await db.query("SELECT count(*)::int AS n FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m')")).rows[0].n
 assert.equal(existing,0,'Historical initial SQL requires a fresh empty test schema')
 // Minimal Auth substitutes; this does not emulate hosted Supabase Auth/PostgREST.
 // Table grants mimic the inspected Supabase defaults before explicit hardening.
 await db.exec(`CREATE SCHEMA auth; CREATE SCHEMA extensions;
  CREATE TABLE auth.users(id uuid PRIMARY KEY);
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS 'SELECT NULL::uuid';
  GRANT USAGE ON SCHEMA public,extensions TO anon,authenticated,service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon,authenticated,service_role;`)
 for(const migration of ['20260808120000_initial_schema.sql','20260819120000_update_lead_type_rewrite_comment.sql',
  '20260821183037_add_viewer_selected_type.sql','20261118160000_archive_abandoned_test_sessions.sql',
  '20261212150000_revoke_client_table_ddl.sql','20261212160000_revoke_remaining_client_table_ddl.sql']){
  await db.exec(fs.readFileSync(path.join(__dirname,'../migrations',migration),'utf8'))
 }
 const baseline=(await db.query(`SELECT
  (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r') AS tables,
  (SELECT pg_get_expr(d.adbin,d.adrelid) FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid=d.adrelid AND a.attnum=d.adnum WHERE d.adrelid='public.test_sessions'::regclass AND a.attname='version') AS version_default,
  (SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN (VALUES('anon'),('authenticated')) r(role) WHERE n.nspname='public' AND c.relkind='r' AND (has_table_privilege(r.role,c.oid,'TRUNCATE') OR has_table_privilege(r.role,c.oid,'REFERENCES') OR has_table_privilege(r.role,c.oid,'TRIGGER'))) AS unsafe_client_grants`)).rows[0]
 assert.equal(baseline.tables,10);assert.equal(baseline.version_default,"'v0.4'::text");assert.equal(baseline.unsafe_client_grants,0)
 const access=(await db.query(`WITH tables AS (
  SELECT c.oid,c.relname,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p'))
  SELECT
   (SELECT md5(string_agg(t.relname||'|'||r.role||'|'||p.priv||'|'||has_table_privilege(r.role,t.oid,p.priv)::text,',' ORDER BY t.relname,r.role,p.priv)) FROM tables t CROSS JOIN (VALUES('anon'),('authenticated'),('service_role')) r(role) CROSS JOIN (VALUES('SELECT'),('INSERT'),('UPDATE'),('DELETE')) p(priv)) AS dml,
   (SELECT md5(string_agg(relname||'|'||relrowsecurity::text||'|'||relforcerowsecurity::text,',' ORDER BY relname)) FROM tables) AS rls,
   (SELECT md5(string_agg(schemaname||'|'||tablename||'|'||policyname||'|'||roles::text||'|'||cmd||'|'||permissive||'|'||COALESCE(qual,'')||'|'||COALESCE(with_check,''),',' ORDER BY tablename,policyname)) FROM pg_policies WHERE schemaname='public') AS policies`)).rows[0]
 assert.deepEqual(access,{
  dml:'598f19d43282b1fde5243bce90262ecf',
  rls:'ac03ec783dbc578c9e5eef726e258edc',
  policies:'a95a3619977f8056460774f0559db0e5',
 },'Legacy access metadata must match the captured production catalog')
 await db.exec(`INSERT INTO public.test_sessions(id,status,result) VALUES
  ('00000000-0000-4000-8000-000000000099','completed','{"type":3,"wing":2}');`)
 const bundle=prepareBundle().sql
 // Inject a late failure only in the disposable test copy: earlier DDL must roll back.
 const broken=bundle.replace('CREATE TABLE public.telegram_link_registrations (','SELECT 1/0;\nCREATE TABLE public.telegram_link_registrations (')
 assert.notEqual(broken,bundle)
 await assert.rejects(db.exec(broken),error=>error.code==='22012')
 await db.exec('ROLLBACK')
 const rolledBack=(await db.query(`SELECT to_regclass('public.telegram_result_handoffs') IS NULL AS no_table,
  NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='test_sessions' AND column_name='completed_at') AS no_column,
  (SELECT count(*)::int FROM public.test_sessions) AS sessions`)).rows[0]
 assert.deepEqual(rolledBack,{no_table:true,no_column:true,sessions:1})
 await db.exec(bundle)
 await assert.rejects(db.exec(bundle),error=>error.code==='P0001'&&error.message==='handoff_bundle_preflight_failed')
 await db.exec('ROLLBACK')
 console.log('PASS: atomic bundle late-failure rollback and whole-package replay refusal')
}

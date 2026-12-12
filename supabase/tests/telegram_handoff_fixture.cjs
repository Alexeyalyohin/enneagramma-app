/* eslint-disable @typescript-eslint/no-require-imports -- Disposable SQL fixture, never a production connection. */
const fs = require('node:fs')
const path = require('node:path')

exports.applyHandoffMigrations = async function (db) {
  for (const migration of ['20261208190000_telegram_result_handoffs.sql', '20261208200000_link_telegram_result_handoffs.sql',
    '20261209090000_order_lead_result_writers.sql', '20261209100000_read_telegram_current_result.sql',
    '20261209110000_bind_browser_handoff_owner.sql', '20261212120000_track_telegram_link_registration.sql',
    '20261212130000_read_telegram_registration_work.sql', '20261212140000_budget_chatplace_requests.sql']) {
    await db.exec(fs.readFileSync(path.join(__dirname, '../migrations', migration), 'utf8'))
  }
}

exports.prepareLinkDatabase = async function (db, { createRoles = true } = {}) {
  await db.exec(`
    ${createRoles ? 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;' : ''}
    CREATE TABLE public.leads (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), phone text, telegram_id bigint,
      source text NOT NULL DEFAULT 'test', enneagram_type smallint, wing smallint,
      subscribed_telegram boolean NOT NULL DEFAULT false,
      consent_152fz boolean NOT NULL DEFAULT false, consent_at timestamptz,
      CHECK (phone IS NOT NULL OR telegram_id IS NOT NULL)
    );
    CREATE UNIQUE INDEX idx_leads_telegram_id ON public.leads(telegram_id) WHERE telegram_id IS NOT NULL;
    CREATE TABLE public.test_sessions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lead_id uuid REFERENCES public.leads(id), status text NOT NULL,
      result jsonb, answers jsonb DEFAULT '[]', version text DEFAULT 'v1.1', axis_scores jsonb,
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
    );
    ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.test_sessions ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA public TO service_role, anon, authenticated;
    GRANT SELECT, INSERT, UPDATE ON public.leads, public.test_sessions TO service_role;
  `)
  // This historical completed session has no reliable completion timestamp.
  await db.exec(`INSERT INTO public.test_sessions(id,status,result) VALUES
    ('00000000-0000-4000-8000-000000000099','completed','{"type":3,"wing":2}');`)
  await exports.applyHandoffMigrations(db)
}

-- Independent hardening of the two tables inspected in production.
-- Does not enable Telegram integration or change row access policies.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.leads, public.test_sessions
  FROM anon, authenticated;
COMMIT;

-- Remaining seven legacy tables verified through the live catalog.
-- Preserve SELECT/DML, service_role, RLS and all row policies.
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE
  public.profiles,
  public.club_subscriptions,
  public.payments,
  public.waitlist_entries,
  public.telegram_access_grants,
  public.events,
  public.type_descriptions
FROM anon, authenticated;
COMMIT;

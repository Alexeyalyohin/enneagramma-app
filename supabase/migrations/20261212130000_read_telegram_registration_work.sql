-- Offline internal snapshot only. Does not select a batch or enable a worker.
BEGIN;
CREATE FUNCTION public.read_telegram_link_registration_work(p_attempt_id uuid)
RETURNS TABLE(attempt_id uuid, code_hash text, state text, provider_link_id uuid, expired boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT r.attempt_id, r.code_hash, r.state, r.provider_link_id,
    r.expires_at <= statement_timestamp() AS expired
  FROM public.telegram_link_registrations r WHERE r.attempt_id=p_attempt_id;
$$;
REVOKE ALL ON FUNCTION public.read_telegram_link_registration_work(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.read_telegram_link_registration_work(uuid) TO service_role;
COMMIT;

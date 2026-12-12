BEGIN;

ALTER TABLE public.test_sessions
  ADD COLUMN browser_owner_hash text CHECK (browser_owner_hash ~ '^[a-f0-9]{64}$'),
  ADD COLUMN browser_owner_expires_at timestamptz,
  ADD CONSTRAINT test_session_owner_pair CHECK (
    (browser_owner_hash IS NULL AND browser_owner_expires_at IS NULL)
    OR (browser_owner_hash IS NOT NULL AND browser_owner_expires_at IS NOT NULL)
  );

CREATE FUNCTION public.guard_test_session_browser_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.browser_owner_expires_at := CASE WHEN NEW.browser_owner_hash IS NULL THEN NULL
      ELSE statement_timestamp() + interval '30 days' END;
  ELSIF NEW.browser_owner_hash IS DISTINCT FROM OLD.browser_owner_hash
    OR (OLD.browser_owner_expires_at IS NOT NULL AND
      (NEW.browser_owner_expires_at IS NULL OR NEW.browser_owner_expires_at > OLD.browser_owner_expires_at)) THEN
    RAISE EXCEPTION 'session_owner_immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_test_session_browser_owner BEFORE INSERT OR UPDATE OF browser_owner_hash, browser_owner_expires_at
  ON public.test_sessions FOR EACH ROW EXECUTE FUNCTION public.guard_test_session_browser_owner();

CREATE FUNCTION public.issue_owned_telegram_result_handoff(
  p_owner_hash text, p_code_hash text, p_session_id uuid, p_selected_type smallint, p_consent_version text
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_session public.test_sessions%ROWTYPE;
BEGIN
  IF p_owner_hash IS NULL OR p_owner_hash !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'handoff_unavailable'; END IF;
  -- Prevent deletion; do not conflict with non-key claim/link updates.
  SELECT s.* INTO v_session FROM public.test_sessions s WHERE s.id = p_session_id FOR KEY SHARE;
  IF NOT FOUND OR v_session.browser_owner_hash IS DISTINCT FROM p_owner_hash
    OR v_session.browser_owner_expires_at IS NULL OR v_session.browser_owner_expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'handoff_unavailable';
  END IF;
  PERFORM public.issue_telegram_result_handoff(p_code_hash, p_session_id, p_selected_type, p_consent_version);
END;
$$;

-- Replace the old overload so omitting proof cannot bypass protection.
DROP FUNCTION public.attach_test_session_to_lead(uuid, uuid, boolean);
CREATE FUNCTION public.attach_test_session_to_lead(
  p_session_id uuid, p_lead_id uuid, p_allow_new_binding boolean DEFAULT false, p_owner_hash text DEFAULT NULL
) RETURNS TABLE (session_id uuid, selected_type smallint, applied boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_session public.test_sessions%ROWTYPE;
  v_lead public.leads%ROWTYPE;
BEGIN
  SELECT s.* INTO v_session FROM public.test_sessions s WHERE s.id = p_session_id FOR NO KEY UPDATE;
  IF NOT FOUND OR (v_session.lead_id IS NOT NULL AND v_session.lead_id <> p_lead_id)
    OR p_lead_id IS NULL THEN RAISE EXCEPTION 'session_link_unavailable'; END IF;
  IF v_session.browser_owner_hash IS NOT NULL AND
    (v_session.browser_owner_hash IS DISTINCT FROM p_owner_hash OR v_session.browser_owner_expires_at <= clock_timestamp()) THEN
    RAISE EXCEPTION 'session_link_unavailable';
  END IF;
  SELECT l.* INTO v_lead FROM public.leads l WHERE l.id = p_lead_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'session_link_unavailable'; END IF;
  IF v_session.lead_id IS NULL THEN
    IF p_allow_new_binding IS DISTINCT FROM true OR v_lead.telegram_id IS NOT NULL
      OR v_lead.chatplace_client_id IS NOT NULL THEN RAISE EXCEPTION 'session_link_unavailable'; END IF;
    UPDATE public.test_sessions s SET lead_id = p_lead_id WHERE s.id = p_session_id;
  END IF;
  RETURN QUERY SELECT r.session_id, r.selected_type, r.applied FROM public.refresh_lead_test_result(p_lead_id) r;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_test_session_browser_owner() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.issue_owned_telegram_result_handoff(text, text, uuid, smallint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.attach_test_session_to_lead(uuid, uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guard_test_session_browser_owner() TO service_role;
GRANT EXECUTE ON FUNCTION public.issue_owned_telegram_result_handoff(text, text, uuid, smallint, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.attach_test_session_to_lead(uuid, uuid, boolean, text) TO service_role;
COMMIT;

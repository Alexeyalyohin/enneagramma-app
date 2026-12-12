-- Apply after the two handoff migrations, before deploying the new writers.
BEGIN;

CREATE FUNCTION public.refresh_lead_test_result(p_lead_id uuid)
RETURNS TABLE (session_id uuid, selected_type smallint, applied boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_lead public.leads%ROWTYPE;
  v_latest record;
  v_type smallint;
  v_wing smallint;
  v_changed boolean := false;
BEGIN
  SELECT l.* INTO v_lead FROM public.leads l WHERE l.id = p_lead_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lead_result_unavailable'; END IF;
  SELECT s.id, s.completed_at, s.result, h.selected_type AS handoff_type INTO v_latest
    FROM public.test_sessions s LEFT JOIN public.telegram_result_handoffs h
      ON h.session_id = s.id AND h.claimed_client_id = v_lead.chatplace_client_id
        AND h.claimed_telegram_id = v_lead.telegram_id
    WHERE s.lead_id = p_lead_id AND s.status = 'completed' AND s.completed_at IS NOT NULL
    ORDER BY s.completed_at DESC, s.id DESC LIMIT 1;
  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::uuid, NULL::smallint, false;
    RETURN;
  END IF;
  IF (v_latest.result->>'type') IS NULL OR (v_latest.result->>'type') !~ '^[1-9]$' THEN
    RAISE EXCEPTION 'lead_result_unavailable';
  END IF;
  v_type := COALESCE(v_latest.handoff_type, (v_latest.result->>'type')::smallint);
  IF NOT COALESCE(v_type::text IN (v_latest.result->>'type', v_latest.result->>'runner_up'), false) THEN
    RAISE EXCEPTION 'lead_result_unavailable';
  END IF;
  v_wing := NULL;
  IF v_type::text = v_latest.result->>'type' AND (v_latest.result->>'wing') ~ '^[1-9]$' THEN
    IF (v_latest.result->>'wing')::smallint IN (mod(v_type + 7, 9) + 1, mod(v_type, 9) + 1) THEN
      v_wing := (v_latest.result->>'wing')::smallint;
    END IF;
  END IF;
  IF (v_lead.test_result_completed_at IS NULL OR v_latest.completed_at > v_lead.test_result_completed_at
      OR (v_latest.completed_at = v_lead.test_result_completed_at AND v_lead.test_result_session_id IS NOT NULL
        AND v_latest.id > v_lead.test_result_session_id)
      OR v_latest.id = v_lead.test_result_session_id)
    AND (v_lead.enneagram_type IS DISTINCT FROM v_type OR v_lead.wing IS DISTINCT FROM v_wing
      OR v_lead.test_result_session_id IS DISTINCT FROM v_latest.id
      OR v_lead.test_result_completed_at IS DISTINCT FROM v_latest.completed_at) THEN
    UPDATE public.leads l SET enneagram_type = v_type, wing = v_wing,
      test_result_session_id = v_latest.id, test_result_completed_at = v_latest.completed_at WHERE l.id = p_lead_id;
    v_changed := true;
  END IF;
  SELECT l.* INTO v_lead FROM public.leads l WHERE l.id = p_lead_id;
  IF v_lead.test_result_session_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.test_sessions s
    WHERE s.id = v_lead.test_result_session_id AND s.lead_id = p_lead_id) THEN
    RETURN QUERY SELECT NULL::uuid, NULL::smallint, false;
    RETURN;
  END IF;
  RETURN QUERY SELECT v_lead.test_result_session_id, v_lead.enneagram_type, v_changed;
END;
$$;

CREATE FUNCTION public.attach_test_session_to_lead(p_session_id uuid, p_lead_id uuid, p_allow_new_binding boolean DEFAULT false)
RETURNS TABLE (session_id uuid, selected_type smallint, applied boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_session public.test_sessions%ROWTYPE;
  v_lead public.leads%ROWTYPE;
BEGIN
  SELECT s.* INTO v_session FROM public.test_sessions s WHERE s.id = p_session_id FOR NO KEY UPDATE;
  IF NOT FOUND OR (v_session.lead_id IS NOT NULL AND v_session.lead_id <> p_lead_id)
    OR p_lead_id IS NULL THEN RAISE EXCEPTION 'session_link_unavailable'; END IF;
  SELECT l.* INTO v_lead FROM public.leads l WHERE l.id = p_lead_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'session_link_unavailable'; END IF;
  IF v_session.lead_id IS NULL THEN
    -- This boolean is a trusted server fact from resolveLead.created, not a form field.
    IF p_allow_new_binding IS DISTINCT FROM true OR v_lead.telegram_id IS NOT NULL
      OR v_lead.chatplace_client_id IS NOT NULL THEN RAISE EXCEPTION 'session_link_unavailable'; END IF;
    UPDATE public.test_sessions s SET lead_id = p_lead_id WHERE s.id = p_session_id;
  END IF;
  RETURN QUERY SELECT r.session_id, r.selected_type, r.applied FROM public.refresh_lead_test_result(p_lead_id) r;
END;
$$;

CREATE OR REPLACE FUNCTION public.link_telegram_result_handoff(p_code_hash text, p_client_id uuid, p_telegram_id bigint)
RETURNS TABLE (session_id uuid, selected_type smallint)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_receipt record;
  v_handoff public.telegram_result_handoffs%ROWTYPE;
  v_session public.test_sessions%ROWTYPE;
  v_lead public.leads%ROWTYPE;
  v_current record;
BEGIN
  SELECT * INTO v_receipt FROM public.claim_telegram_result_handoff(p_code_hash, p_client_id, p_telegram_id);
  SELECT h.* INTO v_handoff FROM public.telegram_result_handoffs h WHERE h.session_id = v_receipt.session_id;
  SELECT s.* INTO v_session FROM public.test_sessions s WHERE s.id = v_receipt.session_id FOR NO KEY UPDATE;
  IF NOT FOUND OR v_session.completed_at IS NULL OR v_session.status <> 'completed' THEN
    RAISE EXCEPTION 'handoff_unavailable';
  END IF;
  IF v_session.lead_id IS NOT NULL THEN
    SELECT l.* INTO v_lead FROM public.leads l WHERE l.id = v_session.lead_id FOR UPDATE;
    IF NOT FOUND OR v_lead.telegram_id IS DISTINCT FROM p_telegram_id
      OR (v_lead.chatplace_client_id IS NOT NULL AND v_lead.chatplace_client_id <> p_client_id) THEN
      RAISE EXCEPTION 'handoff_unavailable';
    END IF;
    UPDATE public.leads l SET chatplace_client_id = p_client_id WHERE l.id = v_lead.id;
  ELSE
    INSERT INTO public.leads AS l (telegram_id, chatplace_client_id, source)
      VALUES (p_telegram_id, p_client_id, 'test')
    ON CONFLICT (telegram_id) WHERE telegram_id IS NOT NULL DO UPDATE
      SET chatplace_client_id = EXCLUDED.chatplace_client_id
      WHERE l.chatplace_client_id IS NULL OR l.chatplace_client_id = p_client_id
    RETURNING l.* INTO v_lead;
    IF NOT FOUND THEN RAISE EXCEPTION 'handoff_unavailable'; END IF;
  END IF;
  UPDATE public.leads l SET consent_152fz = true,
    consent_at = CASE WHEN l.consent_152fz THEN COALESCE(l.consent_at, v_handoff.consent_at) ELSE v_handoff.consent_at END
    WHERE l.id = v_lead.id;
  UPDATE public.test_sessions s SET lead_id = v_lead.id WHERE s.id = v_session.id;
  SELECT * INTO v_current FROM public.refresh_lead_test_result(v_lead.id);
  IF v_current.session_id IS NULL THEN RAISE EXCEPTION 'handoff_unavailable'; END IF;
  RETURN QUERY SELECT v_current.session_id, v_current.selected_type;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'handoff_unavailable';
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_lead_test_result(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.attach_test_session_to_lead(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.link_telegram_result_handoff(text, uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_lead_test_result(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.attach_test_session_to_lead(uuid, uuid, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.link_telegram_result_handoff(text, uuid, bigint) TO service_role;
COMMIT;

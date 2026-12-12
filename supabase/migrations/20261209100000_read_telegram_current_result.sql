BEGIN;

-- Pure selector shared by writes and the requested /mytype read.
CREATE FUNCTION public.select_lead_test_result(p_lead_id uuid)
RETURNS TABLE (session_id uuid, selected_type smallint, wing smallint, completed_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_latest record;
  v_type smallint;
  v_wing smallint;
BEGIN
  SELECT s.id, s.completed_at, s.result, h.selected_type AS handoff_type INTO v_latest
    FROM public.leads l JOIN public.test_sessions s ON s.lead_id = l.id
    LEFT JOIN public.telegram_result_handoffs h ON h.session_id = s.id
      AND h.claimed_client_id = l.chatplace_client_id AND h.claimed_telegram_id = l.telegram_id
    WHERE l.id = p_lead_id AND s.status = 'completed' AND s.completed_at IS NOT NULL
    ORDER BY s.completed_at DESC, s.id DESC LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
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
  RETURN QUERY SELECT v_latest.id, v_type, v_wing, v_latest.completed_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.refresh_lead_test_result(p_lead_id uuid)
RETURNS TABLE (session_id uuid, selected_type smallint, applied boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_lead public.leads%ROWTYPE;
  v_latest record;
  v_changed boolean := false;
BEGIN
  SELECT l.* INTO v_lead FROM public.leads l WHERE l.id = p_lead_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'lead_result_unavailable'; END IF;
  SELECT * INTO v_latest FROM public.select_lead_test_result(p_lead_id);
  IF NOT FOUND THEN
    RETURN QUERY SELECT NULL::uuid, NULL::smallint, false;
    RETURN;
  END IF;
  IF (v_lead.test_result_completed_at IS NULL OR v_latest.completed_at > v_lead.test_result_completed_at
      OR (v_latest.completed_at = v_lead.test_result_completed_at AND v_lead.test_result_session_id IS NOT NULL
        AND v_latest.session_id > v_lead.test_result_session_id)
      OR v_latest.session_id = v_lead.test_result_session_id)
    AND (v_lead.enneagram_type IS DISTINCT FROM v_latest.selected_type OR v_lead.wing IS DISTINCT FROM v_latest.wing
      OR v_lead.test_result_session_id IS DISTINCT FROM v_latest.session_id
      OR v_lead.test_result_completed_at IS DISTINCT FROM v_latest.completed_at) THEN
    UPDATE public.leads l SET enneagram_type = v_latest.selected_type, wing = v_latest.wing,
      test_result_session_id = v_latest.session_id, test_result_completed_at = v_latest.completed_at WHERE l.id = p_lead_id;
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

CREATE FUNCTION public.get_telegram_current_result(p_client_id uuid, p_telegram_id bigint)
RETURNS TABLE (session_id uuid, selected_type smallint, completed_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_lead public.leads%ROWTYPE;
BEGIN
  IF p_client_id IS NULL OR p_telegram_id IS NULL OR p_telegram_id NOT BETWEEN 1 AND 9007199254740991 THEN
    RETURN;
  END IF;
  SELECT l.* INTO v_lead FROM public.leads l WHERE l.chatplace_client_id = p_client_id
    AND l.telegram_id = p_telegram_id AND l.consent_152fz;
  IF NOT FOUND THEN RETURN; END IF;
  RETURN QUERY SELECT r.session_id, r.selected_type, r.completed_at
    FROM public.select_lead_test_result(v_lead.id) r
    WHERE v_lead.test_result_completed_at IS NULL OR r.completed_at > v_lead.test_result_completed_at
      OR (r.completed_at = v_lead.test_result_completed_at AND v_lead.test_result_session_id IS NOT NULL
        AND r.session_id >= v_lead.test_result_session_id);
END;
$$;

REVOKE ALL ON FUNCTION public.select_lead_test_result(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refresh_lead_test_result(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_telegram_current_result(uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.select_lead_test_result(uuid), public.refresh_lead_test_result(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_telegram_current_result(uuid, bigint) TO service_role;
COMMIT;

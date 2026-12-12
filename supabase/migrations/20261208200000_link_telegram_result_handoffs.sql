-- Offline preparation. No backfill guesses and no marketing subscription changes.
BEGIN;

ALTER TABLE public.test_sessions ADD COLUMN completed_at timestamptz;
CREATE FUNCTION public.stamp_test_completion() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.completed_at IS NOT NULL THEN
    NEW.completed_at := OLD.completed_at;
  ELSIF NEW.status = 'completed' AND NEW.result IS NOT NULL
    AND (TG_OP = 'INSERT' OR OLD.status <> 'completed' OR OLD.result IS NULL) THEN
    NEW.completed_at := statement_timestamp();
  ELSE
    NEW.completed_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stamp_test_completion BEFORE INSERT OR UPDATE ON public.test_sessions
  FOR EACH ROW EXECUTE FUNCTION public.stamp_test_completion();

CREATE FUNCTION public.require_handoff_completion_time() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.test_sessions s
    WHERE s.id = NEW.session_id AND s.completed_at IS NOT NULL AND s.status = 'completed') THEN
    RAISE EXCEPTION 'handoff_unavailable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER require_handoff_completion_time BEFORE INSERT OR UPDATE OF code_hash
  ON public.telegram_result_handoffs FOR EACH ROW EXECUTE FUNCTION public.require_handoff_completion_time();

ALTER TABLE public.leads
  ADD COLUMN chatplace_client_id uuid UNIQUE,
  ADD COLUMN test_result_session_id uuid REFERENCES public.test_sessions(id) ON DELETE SET NULL,
  ADD COLUMN test_result_completed_at timestamptz;

CREATE FUNCTION public.link_telegram_result_handoff(
  p_code_hash text, p_client_id uuid, p_telegram_id bigint
) RETURNS TABLE (session_id uuid, selected_type smallint)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_receipt record;
  v_handoff public.telegram_result_handoffs%ROWTYPE;
  v_session public.test_sessions%ROWTYPE;
  v_lead public.leads%ROWTYPE;
  v_latest record;
  v_type smallint;
  v_wing smallint;
BEGIN
  -- The nested claim and all following writes share this transaction.
  SELECT * INTO v_receipt FROM public.claim_telegram_result_handoff(p_code_hash, p_client_id, p_telegram_id);
  SELECT h.* INTO v_handoff FROM public.telegram_result_handoffs h WHERE h.session_id = v_receipt.session_id;
  -- Allow foreign-key KEY SHARE on the session while serializing its non-key writes.
  SELECT s.* INTO v_session FROM public.test_sessions s WHERE s.id = v_receipt.session_id FOR NO KEY UPDATE;
  IF NOT FOUND OR v_session.completed_at IS NULL OR v_session.status <> 'completed' THEN
    RAISE EXCEPTION 'handoff_unavailable';
  END IF;

  IF v_session.lead_id IS NOT NULL THEN
    SELECT l.* INTO v_lead FROM public.leads l WHERE l.id = v_session.lead_id FOR UPDATE;
    -- A result code is not proof of phone ownership. Never merge identities here.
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

  -- Serialize at the lead, then choose the latest reliably dated linked result.
  -- Never order by session creation, mutable updated_at, delivery time or confidence.
  SELECT s.id, s.completed_at, s.result, h.selected_type AS handoff_type INTO v_latest
    FROM public.test_sessions s LEFT JOIN public.telegram_result_handoffs h
      ON h.session_id = s.id AND h.claimed_client_id = p_client_id AND h.claimed_telegram_id = p_telegram_id
    WHERE s.lead_id = v_lead.id AND s.status = 'completed' AND s.completed_at IS NOT NULL
    ORDER BY s.completed_at DESC, s.id DESC LIMIT 1;
  IF NOT FOUND OR (v_latest.result->>'type') IS NULL OR (v_latest.result->>'type') !~ '^[1-9]$' THEN
    RAISE EXCEPTION 'handoff_unavailable';
  END IF;
  v_type := COALESCE(v_latest.handoff_type, (v_latest.result->>'type')::smallint);
  IF NOT COALESCE(v_type::text IN (v_latest.result->>'type', v_latest.result->>'runner_up'), false) THEN
    RAISE EXCEPTION 'handoff_unavailable';
  END IF;
  -- An alternative has no computed wing. Do not copy the original type's wing.
  v_wing := NULL;
  IF v_type::text = v_latest.result->>'type' AND (v_latest.result->>'wing') ~ '^[1-9]$' THEN
    IF (v_latest.result->>'wing')::smallint IN (mod(v_type + 7, 9) + 1, mod(v_type, 9) + 1) THEN
      v_wing := (v_latest.result->>'wing')::smallint;
    END IF;
  END IF;
  IF v_lead.test_result_completed_at IS NULL OR v_latest.completed_at > v_lead.test_result_completed_at
    OR (v_latest.completed_at = v_lead.test_result_completed_at AND v_lead.test_result_session_id IS NOT NULL
      AND v_latest.id > v_lead.test_result_session_id)
    OR (v_latest.id = v_lead.test_result_session_id AND v_latest.handoff_type IS NOT NULL) THEN
    UPDATE public.leads l SET enneagram_type = v_type, wing = v_wing,
      test_result_session_id = v_latest.id, test_result_completed_at = v_latest.completed_at WHERE l.id = v_lead.id;
  END IF;
  -- Always return the current result, including after a delayed older delivery.
  SELECT l.* INTO v_lead FROM public.leads l WHERE l.id = v_lead.id;
  IF v_lead.test_result_session_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.test_sessions s
    WHERE s.id = v_lead.test_result_session_id AND s.lead_id = v_lead.id) THEN
    RAISE EXCEPTION 'handoff_unavailable';
  END IF;
  RETURN QUERY SELECT v_lead.test_result_session_id, v_lead.enneagram_type;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'handoff_unavailable';
END;
$$;

REVOKE ALL ON FUNCTION public.stamp_test_completion() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.require_handoff_completion_time() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.link_telegram_result_handoff(text, uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stamp_test_completion(), public.require_handoff_completion_time() TO service_role;
GRANT EXECUTE ON FUNCTION public.link_telegram_result_handoff(text, uuid, bigint) TO service_role;
COMMIT;

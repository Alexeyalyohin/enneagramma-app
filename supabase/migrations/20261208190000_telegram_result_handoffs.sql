-- Prepared offline only. No public API or working Telegram link uses this yet.
-- Service-only reservation of a completed result, not a lead/subscription update.
BEGIN;

CREATE TABLE public.telegram_result_handoffs (
  session_id uuid PRIMARY KEY REFERENCES public.test_sessions(id) ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  selected_type smallint NOT NULL CHECK (selected_type BETWEEN 1 AND 9),
  issued_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  consent_at timestamptz NOT NULL,
  consent_version text NOT NULL CHECK (length(btrim(consent_version)) BETWEEN 1 AND 80),
  claimed_client_id uuid,
  claimed_telegram_id bigint CHECK (claimed_telegram_id BETWEEN 1 AND 9007199254740991),
  claimed_at timestamptz,
  CHECK (expires_at = issued_at + interval '15 minutes'),
  CHECK (consent_at = issued_at),
  CHECK ((claimed_at IS NULL AND claimed_client_id IS NULL AND claimed_telegram_id IS NULL)
    OR (claimed_at IS NOT NULL AND claimed_client_id IS NOT NULL AND claimed_telegram_id IS NOT NULL))
);
ALTER TABLE public.telegram_result_handoffs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.telegram_result_handoffs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.telegram_result_handoffs TO service_role;

CREATE FUNCTION public.issue_telegram_result_handoff(
  p_code_hash text, p_session_id uuid, p_selected_type smallint, p_consent_version text
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_session public.test_sessions%ROWTYPE;
  v_now timestamptz := statement_timestamp();
  v_count integer;
BEGIN
  IF p_code_hash IS NULL OR p_code_hash !~ '^[a-f0-9]{64}$'
    OR p_selected_type IS NULL OR p_selected_type NOT BETWEEN 1 AND 9
    OR p_consent_version IS NULL OR length(btrim(p_consent_version)) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'handoff_unavailable';
  END IF;
  SELECT * INTO v_session FROM public.test_sessions WHERE id = p_session_id;
  IF NOT FOUND OR v_session.status <> 'completed' OR v_session.result IS NULL
    OR (v_session.result->>'type') IS NULL OR (v_session.result->>'type') !~ '^[1-9]$'
    OR NOT COALESCE(p_selected_type::text IN (v_session.result->>'type', v_session.result->>'runner_up'), false) THEN
    RAISE EXCEPTION 'handoff_unavailable';
  END IF;

  -- One row per session: unclaimed reissue invalidates the old code atomically.
  -- A claimed session cannot acquire another owner through another code.
  INSERT INTO public.telegram_result_handoffs AS h
    (session_id, code_hash, selected_type, issued_at, expires_at, consent_at, consent_version)
  VALUES (p_session_id, p_code_hash, p_selected_type, v_now, v_now + interval '15 minutes', v_now, p_consent_version)
  ON CONFLICT (session_id) DO UPDATE SET
    code_hash = EXCLUDED.code_hash, selected_type = EXCLUDED.selected_type,
    issued_at = EXCLUDED.issued_at, expires_at = EXCLUDED.expires_at,
    consent_at = EXCLUDED.consent_at, consent_version = EXCLUDED.consent_version
  WHERE h.claimed_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN RAISE EXCEPTION 'handoff_unavailable'; END IF;
END;
$$;

CREATE FUNCTION public.claim_telegram_result_handoff(
  p_code_hash text, p_client_id uuid, p_telegram_id bigint
) RETURNS TABLE (session_id uuid, selected_type smallint)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_handoff public.telegram_result_handoffs%ROWTYPE;
BEGIN
  IF p_code_hash IS NULL OR p_code_hash !~ '^[a-f0-9]{64}$' OR p_client_id IS NULL
    OR p_telegram_id IS NULL OR p_telegram_id NOT BETWEEN 1 AND 9007199254740991 THEN
    RAISE EXCEPTION 'handoff_unavailable';
  END IF;
  SELECT h.* INTO v_handoff FROM public.telegram_result_handoffs h
    WHERE h.code_hash = p_code_hash FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'handoff_unavailable'; END IF;
  IF v_handoff.claimed_at IS NOT NULL THEN
    -- Retries after expiry may read the same receipt, never assign another owner.
    IF v_handoff.claimed_client_id <> p_client_id OR v_handoff.claimed_telegram_id <> p_telegram_id THEN
      RAISE EXCEPTION 'handoff_unavailable';
    END IF;
  ELSE
    -- Check the clock after acquiring the lock: a lock wait cannot extend TTL.
    IF v_handoff.expires_at <= clock_timestamp() OR NOT EXISTS (
      SELECT 1 FROM public.test_sessions s WHERE s.id = v_handoff.session_id
        AND s.status = 'completed' AND s.result IS NOT NULL
        AND COALESCE(v_handoff.selected_type::text IN (s.result->>'type', s.result->>'runner_up'), false)
    ) THEN RAISE EXCEPTION 'handoff_unavailable'; END IF;
    UPDATE public.telegram_result_handoffs h SET claimed_client_id = p_client_id,
      claimed_telegram_id = p_telegram_id, claimed_at = clock_timestamp()
      WHERE h.session_id = v_handoff.session_id;
  END IF;
  RETURN QUERY SELECT v_handoff.session_id, v_handoff.selected_type;
END;
$$;

REVOKE ALL ON FUNCTION public.issue_telegram_result_handoff(text, uuid, smallint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_telegram_result_handoff(text, uuid, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_telegram_result_handoff(text, uuid, smallint, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_telegram_result_handoff(text, uuid, bigint) TO service_role;
COMMIT;

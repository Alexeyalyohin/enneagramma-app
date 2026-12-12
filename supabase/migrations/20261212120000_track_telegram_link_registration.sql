-- Offline prerequisite only: no worker, external call or public endpoint is enabled.
BEGIN;

CREATE TABLE public.telegram_link_registrations (
  attempt_id uuid PRIMARY KEY,
  code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  session_id uuid REFERENCES public.test_sessions(id) ON DELETE SET NULL,
  state text NOT NULL CHECK (state IN ('pending', 'uncertain', 'registered', 'rejected', 'inactive')),
  provider_link_id uuid UNIQUE,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL,
  CHECK ((state IN ('registered', 'inactive') AND provider_link_id IS NOT NULL)
    OR (state IN ('pending', 'uncertain', 'rejected') AND provider_link_id IS NULL))
);
CREATE INDEX telegram_link_registration_live ON public.telegram_link_registrations(state)
  WHERE state IN ('pending', 'uncertain', 'registered');
ALTER TABLE public.telegram_link_registrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.telegram_link_registrations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.telegram_link_registrations TO service_role;

-- True authorizes exactly one remote POST after this transaction commits.
-- False includes a lost/retried acquisition receipt: never resend POST on that basis.
CREATE FUNCTION public.begin_telegram_link_registration(
  p_code_hash text, p_attempt_id uuid, p_max_live_links integer
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_handoff public.telegram_result_handoffs%ROWTYPE;
BEGIN
  IF p_code_hash IS NULL OR p_code_hash !~ '^[a-f0-9]{64}$' OR p_attempt_id IS NULL
    OR p_max_live_links IS NULL OR p_max_live_links NOT BETWEEN 1 AND 10000 THEN RETURN false; END IF;
  -- Shared across app processes, and automatically released at transaction end.
  -- Not a provider API/minute limiter; the caller must supply one fixed server cap.
  PERFORM pg_catalog.pg_advisory_xact_lock(6121201::bigint);
  IF EXISTS (SELECT 1 FROM public.telegram_link_registrations r
    WHERE r.code_hash = p_code_hash OR r.attempt_id = p_attempt_id) THEN RETURN false; END IF;
  SELECT h.* INTO v_handoff FROM public.telegram_result_handoffs h
    WHERE h.code_hash = p_code_hash FOR UPDATE;
  IF NOT FOUND OR v_handoff.claimed_at IS NOT NULL OR v_handoff.expires_at <= clock_timestamp() THEN RETURN false; END IF;
  -- Expired pending/uncertain/registered links still occupy capacity until remote
  -- non-creation or successful deactivation is positively recorded.
  IF (SELECT count(*) FROM public.telegram_link_registrations r
    WHERE r.state IN ('pending', 'uncertain', 'registered')) >= p_max_live_links THEN RETURN false; END IF;
  INSERT INTO public.telegram_link_registrations(attempt_id,code_hash,session_id,state,expires_at)
    VALUES(p_attempt_id,p_code_hash,v_handoff.session_id,'pending',v_handoff.expires_at);
  RETURN true;
END;
$$;

-- Server caller records only verified adapter outcomes. A positive read receipt
-- may reconcile uncertain -> registered; absence/timeout never proves rejection.
-- Inactive requires the same remote ID and acknowledged remote deactivation.
CREATE FUNCTION public.record_telegram_link_registration(
  p_attempt_id uuid, p_state text, p_provider_link_id uuid DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_registration public.telegram_link_registrations%ROWTYPE;
BEGIN
  IF p_state IS NULL OR p_state NOT IN ('uncertain','registered','rejected','inactive')
    OR ((p_state IN ('registered','inactive')) <> (p_provider_link_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'link_registration_unavailable';
  END IF;
  SELECT r.* INTO v_registration FROM public.telegram_link_registrations r
    WHERE r.attempt_id = p_attempt_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'link_registration_unavailable'; END IF;
  IF v_registration.state = p_state AND v_registration.provider_link_id IS NOT DISTINCT FROM p_provider_link_id THEN RETURN; END IF;
  IF NOT ((v_registration.state = 'pending' AND p_state IN ('uncertain','registered','rejected'))
    OR (v_registration.state = 'uncertain' AND p_state = 'registered')
    OR (v_registration.state = 'registered' AND p_state = 'inactive'
      AND v_registration.provider_link_id = p_provider_link_id)) THEN
    RAISE EXCEPTION 'link_registration_unavailable';
  END IF;
  UPDATE public.telegram_link_registrations r SET state=p_state,
    provider_link_id=p_provider_link_id, updated_at=clock_timestamp() WHERE r.attempt_id=p_attempt_id;
END;
$$;

CREATE FUNCTION public.guard_registered_handoff_rotation() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF OLD.code_hash IS DISTINCT FROM NEW.code_hash AND EXISTS (
    SELECT 1 FROM public.telegram_link_registrations r WHERE r.code_hash=OLD.code_hash
      AND r.state IN ('pending','uncertain','registered')
  ) THEN RAISE EXCEPTION 'handoff_unavailable'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_registered_handoff_rotation BEFORE UPDATE OF code_hash
  ON public.telegram_result_handoffs FOR EACH ROW EXECUTE FUNCTION public.guard_registered_handoff_rotation();

REVOKE ALL ON FUNCTION public.begin_telegram_link_registration(text,uuid,integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_telegram_link_registration(uuid,text,uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_registered_handoff_rotation() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_telegram_link_registration(text,uuid,integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_telegram_link_registration(uuid,text,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.guard_registered_handoff_rotation() TO service_role;
COMMIT;

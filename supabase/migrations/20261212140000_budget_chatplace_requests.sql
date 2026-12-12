-- Offline, app-wide budget for one ChatPlace project. Does not enable requests.
BEGIN;
CREATE TABLE public.chatplace_request_budget (
  singleton boolean PRIMARY KEY CHECK (singleton),
  request_starts timestamptz[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(request_starts) <= 60),
  effective_limit smallint NOT NULL DEFAULT 60 CHECK (effective_limit BETWEEN 1 AND 60),
  blocked_until timestamptz NOT NULL DEFAULT '-infinity'
);
INSERT INTO public.chatplace_request_budget(singleton) VALUES(true);
ALTER TABLE public.chatplace_request_budget ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chatplace_request_budget FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.chatplace_request_budget TO service_role;

CREATE FUNCTION public.acquire_chatplace_request_slot(p_limit integer)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_budget public.chatplace_request_budget%ROWTYPE;
  v_now timestamptz; v_starts timestamptz[]; v_limit smallint;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 60 THEN RETURN false; END IF;
  SELECT b.* INTO v_budget FROM public.chatplace_request_budget b WHERE b.singleton FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  v_now := clock_timestamp();
  SELECT coalesce(array_agg(t.started ORDER BY t.started), '{}'::timestamptz[])
    INTO v_starts FROM pg_catalog.unnest(v_budget.request_starts) AS t(started)
    WHERE t.started > v_now-interval '60 seconds';
  v_limit := CASE WHEN cardinality(v_starts)=0 THEN p_limit
    ELSE least(v_budget.effective_limit,p_limit) END;
  UPDATE public.chatplace_request_budget SET request_starts=v_starts, effective_limit=v_limit WHERE singleton;
  IF v_budget.blocked_until > v_now OR cardinality(v_starts) >= v_limit THEN RETURN false; END IF;
  UPDATE public.chatplace_request_budget SET request_starts=array_append(v_starts,v_now) WHERE singleton;
  RETURN true;
END;
$$;

CREATE FUNCTION public.defer_chatplace_requests(p_seconds integer, p_retry_at timestamptz DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_until timestamptz; v_now timestamptz;
BEGIN
  IF p_seconds IS NULL OR p_seconds NOT BETWEEN 60 AND 86400 THEN RAISE EXCEPTION 'request_budget_unavailable'; END IF;
  PERFORM 1 FROM public.chatplace_request_budget WHERE singleton FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'request_budget_unavailable'; END IF;
  v_now := clock_timestamp();
  v_until := greatest(v_now+pg_catalog.make_interval(secs => p_seconds),
    least(coalesce(p_retry_at,'-infinity'::timestamptz),v_now+interval '24 hours'));
  UPDATE public.chatplace_request_budget SET blocked_until=greatest(blocked_until,v_until) WHERE singleton;
END;
$$;
REVOKE ALL ON FUNCTION public.acquire_chatplace_request_slot(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.defer_chatplace_requests(integer,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_chatplace_request_slot(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.defer_chatplace_requests(integer,timestamptz) TO service_role;
COMMIT;

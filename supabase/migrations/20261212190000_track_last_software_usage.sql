-- Migration: Track exact date & time of last software usage per company for Super Admin Usage tab
--
-- 1. Adds `last_used_at` column on `public.entreprise`.
-- 2. Adds `public.touch_entreprise_activity()` RPC (called throttled from client sessions) so even
--    read-only / active PWA sessions update `entreprise.last_used_at`.
-- 3. Upgrades `public.get_entreprise_usage_stats()` (same return signature, 100% backwards-compatible)
--    so `last_activity` reflects the most recent timestamp across:
--      - `entreprise.last_used_at`
--      - any company member's `auth.users.last_sign_in_at`
--      - latest deposit creation or withdrawal (`depots.created_at`, `depots.date_retrait`)
--      - latest payment advance (`depot_avances.created_at`)
--      - latest client creation (`clients.created_at`)
--      - latest expense (`depenses.created_at`)
--      - fallback `entreprise.created_at`

ALTER TABLE public.entreprise
  ADD COLUMN IF NOT EXISTS last_used_at timestamptz;

CREATE OR REPLACE FUNCTION public.touch_entreprise_activity()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_tenant_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;

  v_tenant_id := public.get_tenant_id();
  IF v_tenant_id IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.entreprise
  SET last_used_at = now()
  WHERE user_id = v_tenant_id
    AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute');
END;
$$;

REVOKE EXECUTE ON FUNCTION public.touch_entreprise_activity() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.touch_entreprise_activity() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_entreprise_usage_stats()
RETURNS TABLE (
  entreprise_id integer,
  ent_nom text,
  ent_statut text,
  total_clients bigint,
  total_depots bigint,
  depots_commande bigint,
  depots_en_cours bigint,
  depots_collecte bigint,
  depots_retire bigint,
  total_articles bigint,
  total_boutiques bigint,
  total_revenue numeric,
  last_activity timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Access denied: super admin only';
  END IF;

  RETURN QUERY
  SELECT
    e.id AS entreprise_id,
    e.nom AS ent_nom,
    e.statut AS ent_statut,
    COALESCE(c.cnt, 0) AS total_clients,
    COALESCE(d.cnt, 0) AS total_depots,
    COALESCE(d.cmd, 0) AS depots_commande,
    COALESCE(d.enc, 0) AS depots_en_cours,
    COALESCE(d.col, 0) AS depots_collecte,
    COALESCE(d.ret, 0) AS depots_retire,
    COALESCE(a.cnt, 0) AS total_articles,
    COALESCE(b.cnt, 0) AS total_boutiques,
    COALESCE(d.rev, 0) AS total_revenue,
    GREATEST(
      COALESCE(e.last_used_at, '-infinity'::timestamptz),
      COALESCE(m.last_sign_in, '-infinity'::timestamptz),
      COALESCE(d.last_act, '-infinity'::timestamptz),
      COALESCE(av.last_act, '-infinity'::timestamptz),
      COALESCE(c.last_act, '-infinity'::timestamptz),
      COALESCE(dp.last_act, '-infinity'::timestamptz),
      COALESCE(e.created_at, now())
    ) AS last_activity
  FROM public.entreprise e
  LEFT JOIN (
    SELECT tenant_id, COUNT(*) AS cnt, MAX(created_at) AS last_act
    FROM public.clients
    GROUP BY tenant_id
  ) c ON c.tenant_id = e.user_id
  LEFT JOIN (
    SELECT
      tenant_id,
      COUNT(*) AS cnt,
      COUNT(*) FILTER (WHERE statut = 'COMMANDE') AS cmd,
      COUNT(*) FILTER (WHERE statut = 'EN_COURS') AS enc,
      COUNT(*) FILTER (WHERE statut = 'COLLECTE') AS col,
      COUNT(*) FILTER (WHERE statut = 'RETIRE') AS ret,
      COALESCE(SUM(total), 0) AS rev,
      MAX(GREATEST(created_at, COALESCE(date_retrait, created_at))) AS last_act
    FROM public.depots
    GROUP BY tenant_id
  ) d ON d.tenant_id = e.user_id
  LEFT JOIN (
    SELECT tenant_id, MAX(created_at) AS last_act
    FROM public.depot_avances
    GROUP BY tenant_id
  ) av ON av.tenant_id = e.user_id
  LEFT JOIN (
    SELECT tenant_id, MAX(created_at) AS last_act
    FROM public.depenses
    GROUP BY tenant_id
  ) dp ON dp.tenant_id = e.user_id
  LEFT JOIN (
    SELECT
      em.tenant_id,
      MAX(au.last_sign_in_at) AS last_sign_in
    FROM public.entreprise_members em
    JOIN auth.users au ON au.id = em.user_id
    GROUP BY em.tenant_id
  ) m ON m.tenant_id = e.user_id
  LEFT JOIN (
    SELECT tenant_id, COUNT(*) AS cnt
    FROM public.articles
    GROUP BY tenant_id
  ) a ON a.tenant_id = e.user_id
  LEFT JOIN (
    SELECT tenant_id, COUNT(*) AS cnt
    FROM public.boutiques
    GROUP BY tenant_id
  ) b ON b.tenant_id = e.user_id
  ORDER BY COALESCE(d.cnt, 0) DESC, e.nom ASC;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_entreprise_usage_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_entreprise_usage_stats() TO authenticated;

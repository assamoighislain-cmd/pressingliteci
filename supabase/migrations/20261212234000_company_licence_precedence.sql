-- Migration: Company-level exploitation licence takes precedence over per-boutique licences
--
-- Rule:
--   - A row in `public.licences` with `boutique_id IS NULL` is a company-wide exploitation licence
--     ("Licence Entreprise").
--   - If an active company-wide licence exists (statut IN ('active', 'demo') AND date_fin >= CURRENT_DATE),
--     it AUTOMATICALLY takes precedence over individual boutique licences and covers ALL boutiques
--     of that company.
--   - Otherwise, each boutique is checked against its own per-boutique licence (`boutique_id = b.id`).

-- Guarantee at most one company-wide licence row per entreprise (where boutique_id IS NULL)
CREATE UNIQUE INDEX IF NOT EXISTS licences_entreprise_global_uniq
  ON public.licences (entreprise_id)
  WHERE boutique_id IS NULL;

-- ─── 1. Update get_licence_status(p_boutique_id uuid DEFAULT NULL) ───
DROP FUNCTION IF EXISTS public.get_licence_status();
DROP FUNCTION IF EXISTS public.get_licence_status(uuid);

CREATE OR REPLACE FUNCTION public.get_licence_status(p_boutique_id uuid DEFAULT NULL)
RETURNS TABLE (
  statut text,
  date_fin date,
  type_licence text,
  boutique_id uuid,
  licence_scope text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant_id uuid;
  v_entreprise_id integer;
  v_target_boutique_id uuid := p_boutique_id;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;

  SELECT em.tenant_id INTO v_tenant_id
  FROM public.entreprise_members em
  WHERE em.user_id = auth.uid()
  ORDER BY CASE WHEN em.role = 'admin' THEN 0 ELSE 1 END
  LIMIT 1;

  IF v_tenant_id IS NULL THEN
    SELECT e.user_id INTO v_tenant_id
    FROM public.entreprise e
    WHERE e.user_id = auth.uid()
    LIMIT 1;
  END IF;

  IF v_tenant_id IS NULL THEN
    RETURN;
  END IF;

  SELECT e.id INTO v_entreprise_id
  FROM public.entreprise e
  WHERE e.user_id = v_tenant_id
  LIMIT 1;

  IF v_entreprise_id IS NULL THEN
    RETURN;
  END IF;

  -- PRIORITY 1: Active company-wide exploitation licence (boutique_id IS NULL) ALWAYS takes precedence
  -- over per-boutique licences and unlocks every boutique of the enterprise.
  RETURN QUERY
  SELECT
    l.statut::text,
    l.date_fin,
    l.type_licence::text,
    l.boutique_id,
    'entreprise'::text AS licence_scope
  FROM public.licences l
  WHERE l.entreprise_id = v_entreprise_id
    AND l.boutique_id IS NULL
    AND l.statut IN ('active', 'demo')
    AND l.date_fin >= CURRENT_DATE
  ORDER BY l.date_fin DESC, l.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN;
  END IF;

  -- PRIORITY 2: No active company-wide licence -> verify the requested (or default) boutique licence
  IF v_target_boutique_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.boutiques b
      WHERE b.id = v_target_boutique_id
        AND b.tenant_id = v_tenant_id
    ) THEN
      RETURN;
    END IF;
  ELSE
    SELECT b.id INTO v_target_boutique_id
    FROM public.boutiques b
    WHERE b.tenant_id = v_tenant_id
    ORDER BY b.is_default DESC, b.created_at ASC
    LIMIT 1;
  END IF;

  RETURN QUERY
  SELECT
    l.statut::text,
    l.date_fin,
    l.type_licence::text,
    l.boutique_id,
    'boutique'::text AS licence_scope
  FROM public.licences l
  WHERE l.entreprise_id = v_entreprise_id
    AND l.boutique_id = v_target_boutique_id
    AND l.statut IN ('active', 'demo')
    AND l.date_fin >= CURRENT_DATE
  ORDER BY l.date_fin DESC, l.created_at DESC
  LIMIT 1;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_licence_status(uuid) TO authenticated;

-- ─── 2. Update get_boutiques_licence_statuses() with company-wide precedence ───
DROP FUNCTION IF EXISTS public.get_boutiques_licence_statuses();

CREATE OR REPLACE FUNCTION public.get_boutiques_licence_statuses()
RETURNS TABLE (
  boutique_id uuid,
  boutique_nom text,
  ville text,
  is_default boolean,
  licence_id uuid,
  cle_licence text,
  type_licence text,
  statut text,
  date_debut date,
  date_fin date,
  prix numeric,
  is_active boolean,
  days_left integer,
  licence_scope text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant_id uuid;
  v_entreprise_id integer;
  v_company_lic public.licences;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;

  SELECT em.tenant_id INTO v_tenant_id
  FROM public.entreprise_members em
  WHERE em.user_id = auth.uid()
  ORDER BY CASE WHEN em.role = 'admin' THEN 0 ELSE 1 END
  LIMIT 1;

  IF v_tenant_id IS NULL THEN
    SELECT e.user_id INTO v_tenant_id
    FROM public.entreprise e
    WHERE e.user_id = auth.uid()
    LIMIT 1;
  END IF;

  IF v_tenant_id IS NULL THEN
    RETURN;
  END IF;

  SELECT e.id INTO v_entreprise_id
  FROM public.entreprise e
  WHERE e.user_id = v_tenant_id
  LIMIT 1;

  IF v_entreprise_id IS NULL THEN
    RETURN;
  END IF;

  -- Check for an active company-wide licence first (takes precedence over per-boutique licences)
  SELECT l.* INTO v_company_lic
  FROM public.licences l
  WHERE l.entreprise_id = v_entreprise_id
    AND l.boutique_id IS NULL
    AND l.statut IN ('active', 'demo')
    AND l.date_fin >= CURRENT_DATE
  ORDER BY l.date_fin DESC, l.created_at DESC
  LIMIT 1;

  IF v_company_lic.id IS NOT NULL THEN
    RETURN QUERY
    SELECT
      b.id AS boutique_id,
      b.nom AS boutique_nom,
      b.ville AS ville,
      b.is_default AS is_default,
      v_company_lic.id AS licence_id,
      v_company_lic.cle_licence AS cle_licence,
      v_company_lic.type_licence::text AS type_licence,
      v_company_lic.statut::text AS statut,
      v_company_lic.date_debut AS date_debut,
      v_company_lic.date_fin AS date_fin,
      v_company_lic.prix AS prix,
      true AS is_active,
      (v_company_lic.date_fin - CURRENT_DATE)::integer AS days_left,
      'entreprise'::text AS licence_scope
    FROM public.boutiques b
    WHERE b.tenant_id = v_tenant_id
    ORDER BY b.is_default DESC, b.created_at ASC;
    RETURN;
  END IF;

  -- Otherwise return each boutique's individual licence status
  RETURN QUERY
  SELECT
    b.id AS boutique_id,
    b.nom AS boutique_nom,
    b.ville AS ville,
    b.is_default AS is_default,
    l.id AS licence_id,
    l.cle_licence AS cle_licence,
    l.type_licence::text AS type_licence,
    COALESCE(
      CASE
        WHEN l.id IS NULL THEN 'expired'
        WHEN l.statut = 'revoked' THEN 'revoked'
        WHEN l.date_fin < CURRENT_DATE THEN 'expired'
        ELSE l.statut::text
      END,
      'expired'
    ) AS statut,
    l.date_debut AS date_debut,
    l.date_fin AS date_fin,
    l.prix AS prix,
    (l.id IS NOT NULL AND l.statut IN ('active', 'demo') AND l.date_fin >= CURRENT_DATE) AS is_active,
    CASE
      WHEN l.date_fin IS NULL THEN 0
      ELSE (l.date_fin - CURRENT_DATE)::integer
    END AS days_left,
    CASE
      WHEN l.id IS NOT NULL THEN 'boutique'::text
      ELSE 'none'::text
    END AS licence_scope
  FROM public.boutiques b
  LEFT JOIN LATERAL (
    SELECT lic.*
    FROM public.licences lic
    WHERE lic.entreprise_id = v_entreprise_id
      AND lic.boutique_id = b.id
    ORDER BY lic.date_fin DESC, lic.created_at DESC
    LIMIT 1
  ) l ON true
  WHERE b.tenant_id = v_tenant_id
  ORDER BY b.is_default DESC, b.created_at ASC;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_boutiques_licence_statuses() TO authenticated;

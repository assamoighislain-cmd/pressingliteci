-- Migration: Per-boutique exploitation licences & Global Monnaie payment tracking + automatic licence activation.
--
-- Plans (per boutique):
--   - demo         : 30 jours (0 FCFA) — créé automatiquement pour la boutique principale
--   - mensuelle    : 1 mois   (10 000 FCFA / boutique)
--   - semestrielle : 6 mois   (50 000 FCFA / boutique)
--   - annuelle     : 12 mois  (100 000 FCFA / boutique)
--
-- Security:
--   - `licence_paiements` is readable by company members (own tenant) & Super Admin.
--   - Only `service_role` (Edge Functions after Global Monnaie verification / webhook HMAC)
--     or Super Admin can write/confirm payments and invoke `activate_boutique_licences_from_payment`.

-- ─── 1. Extend public.licences for per-boutique licensing & billing periods ───
ALTER TABLE public.licences
  ADD COLUMN IF NOT EXISTS boutique_id uuid REFERENCES public.boutiques(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS duree_mois integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS paiement_id uuid;

-- Expand type_licence constraint to support mensuelle, semestrielle, annuelle, demo
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.licences'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%type_licence%'
  LOOP
    EXECUTE format('ALTER TABLE public.licences DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.licences
  ADD CONSTRAINT licences_type_licence_check
  CHECK (type_licence IN ('demo', 'mensuelle', 'semestrielle', 'annuelle'));

-- Drop legacy single-licence-per-entreprise unique index/constraint so each boutique can have its own licence
DROP INDEX IF EXISTS public.licences_entreprise_id_uniq;
ALTER TABLE public.licences DROP CONSTRAINT IF EXISTS licences_entreprise_id_key;
ALTER TABLE public.licences DROP CONSTRAINT IF EXISTS licences_entreprise_id_uniq;

-- Existing company-wide licences remain boutique_id IS NULL (they take precedence over boutique licences)
-- Enforce at most one company-wide licence per entreprise, and at most one licence per (entreprise_id, boutique_id)
CREATE UNIQUE INDEX IF NOT EXISTS licences_entreprise_global_uniq
  ON public.licences (entreprise_id)
  WHERE boutique_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS licences_entreprise_boutique_uniq
  ON public.licences (entreprise_id, boutique_id)
  WHERE boutique_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_licences_boutique_id
  ON public.licences (boutique_id);

-- ─── 2. Create public.licence_paiements table (Global Monnaie transactions) ───
CREATE TABLE IF NOT EXISTS public.licence_paiements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entreprise_id integer NOT NULL REFERENCES public.entreprise(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL,
  boutique_ids uuid[] NOT NULL,
  formule text NOT NULL CHECK (formule IN ('mensuelle', 'semestrielle', 'annuelle')),
  duree_mois integer NOT NULL CHECK (duree_mois IN (1, 6, 12)),
  tarif_mensuel numeric NOT NULL DEFAULT 10000 CHECK (tarif_mensuel > 0),
  montant_total numeric NOT NULL CHECK (montant_total > 0),
  devise text NOT NULL DEFAULT 'XOF',
  provider text NOT NULL DEFAULT 'global_monnaie',
  operateur text NOT NULL DEFAULT 'global_monnaie',
  telephone text,
  transaction_ref text UNIQUE NOT NULL,
  provider_transaction_id text,
  payment_url text,
  statut text NOT NULL DEFAULT 'pending' CHECK (statut IN ('pending', 'paid', 'failed', 'cancelled', 'expired')),
  paid_at timestamptz,
  activated_at timestamptz,
  raw_response jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_licence_paiements_tenant
  ON public.licence_paiements (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_licence_paiements_entreprise
  ON public.licence_paiements (entreprise_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_licence_paiements_statut
  ON public.licence_paiements (statut);

-- Link licences.paiement_id -> licence_paiements.id
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.licences'::regclass
      AND conname = 'licences_paiement_id_fkey'
  ) THEN
    ALTER TABLE public.licences
      ADD CONSTRAINT licences_paiement_id_fkey
      FOREIGN KEY (paiement_id) REFERENCES public.licence_paiements(id) ON DELETE SET NULL;
  END IF;
END $$;

-- RLS for licence_paiements: tenant members can only READ their own payments; writes are Super Admin / service_role only
ALTER TABLE public.licence_paiements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "select_licence_paiements" ON public.licence_paiements;
CREATE POLICY "select_licence_paiements" ON public.licence_paiements
  FOR SELECT TO authenticated
  USING (public.is_super_admin() OR public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "insert_licence_paiements_super_admin" ON public.licence_paiements;
CREATE POLICY "insert_licence_paiements_super_admin" ON public.licence_paiements
  FOR INSERT TO authenticated
  WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS "update_licence_paiements_super_admin" ON public.licence_paiements;
CREATE POLICY "update_licence_paiements_super_admin" ON public.licence_paiements
  FOR UPDATE TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS "delete_licence_paiements_super_admin" ON public.licence_paiements;
CREATE POLICY "delete_licence_paiements_super_admin" ON public.licence_paiements
  FOR DELETE TO authenticated
  USING (public.is_super_admin());

-- Ensure Realtime publication covers licences and licence_paiements for instant auto-unlock
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'licence_paiements'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.licence_paiements;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'licences'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.licences;
    END IF;
  END IF;
END $$;

-- ─── 3. Helper: resolve caller tenant_id & entreprise_id ───
-- Updated get_licence_status(p_boutique_id uuid DEFAULT NULL)
-- Backwards compatible with 0-argument calls AND supports per-boutique checks.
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

  -- PRIORITY 1: Active company-wide licence (boutique_id IS NULL) takes precedence over per-boutique licences
  RETURN QUERY
  SELECT l.statut::text, l.date_fin, l.type_licence::text, l.boutique_id, 'entreprise'::text AS licence_scope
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

  -- PRIORITY 2: Boutique-specific licence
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
  SELECT l.statut::text, l.date_fin, l.type_licence::text, l.boutique_id, 'boutique'::text AS licence_scope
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

-- ─── 4. RPC: get_boutiques_licence_statuses() for the current tenant ───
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

  -- Active company-wide licence takes precedence and covers all boutiques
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

-- ─── 5. Atomic automatic activation RPC called after Global Monnaie payment confirmation ───
CREATE OR REPLACE FUNCTION public.activate_boutique_licences_from_payment(
  p_payment_id uuid,
  p_provider_tx_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_payment public.licence_paiements;
  v_boutique_id uuid;
  v_existing public.licences;
  v_new_start date;
  v_new_end date;
  v_key text;
  v_unit_price numeric;
  v_activated_count integer := 0;
BEGIN
  -- Strict authorization: only Edge Functions (service_role) or Super Admin can activate paid licences
  IF auth.role() <> 'service_role' AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Accès refusé : activation réservée au système de paiement vérifié ou au Super Administrateur.';
  END IF;

  SELECT * INTO v_payment
  FROM public.licence_paiements
  WHERE id = p_payment_id
  FOR UPDATE;

  IF v_payment.id IS NULL THEN
    RAISE EXCEPTION 'Paiement introuvable (%).', p_payment_id;
  END IF;

  -- Idempotency: if already activated, return immediately without extending dates twice
  IF v_payment.activated_at IS NOT NULL THEN
    RETURN jsonb_build_object(
      'already_activated', true,
      'payment_id', v_payment.id,
      'activated_count', COALESCE(array_length(v_payment.boutique_ids, 1), 0)
    );
  END IF;

  v_unit_price := CASE v_payment.formule
    WHEN 'mensuelle' THEN 10000
    WHEN 'semestrielle' THEN 50000
    WHEN 'annuelle' THEN 100000
    ELSE ROUND(v_payment.montant_total / GREATEST(COALESCE(array_length(v_payment.boutique_ids, 1), 1), 1))
  END;

  FOREACH v_boutique_id IN ARRAY v_payment.boutique_ids
  LOOP
    -- Verify boutique belongs to payment tenant
    IF NOT EXISTS (
      SELECT 1 FROM public.boutiques
      WHERE id = v_boutique_id AND tenant_id = v_payment.tenant_id
    ) THEN
      CONTINUE;
    END IF;

    SELECT * INTO v_existing
    FROM public.licences
    WHERE entreprise_id = v_payment.entreprise_id
      AND boutique_id = v_boutique_id
    LIMIT 1;

    IF v_existing.id IS NOT NULL THEN
      -- Extend seamlessly from existing expiry date if still active, otherwise start today
      IF v_existing.statut IN ('active', 'demo') AND v_existing.date_fin >= CURRENT_DATE THEN
        v_new_start := v_existing.date_debut;
        v_new_end := (v_existing.date_fin + make_interval(months => v_payment.duree_mois))::date;
      ELSE
        v_new_start := CURRENT_DATE;
        v_new_end := (CURRENT_DATE + make_interval(months => v_payment.duree_mois))::date;
      END IF;

      UPDATE public.licences
      SET
        date_debut = v_new_start,
        date_fin = v_new_end,
        statut = 'active',
        type_licence = v_payment.formule,
        duree_mois = v_payment.duree_mois,
        prix = v_unit_price,
        paiement_id = v_payment.id
      WHERE id = v_existing.id;
    ELSE
      v_key := 'PRS-' || to_char(CURRENT_DATE, 'YYYY') || '-' ||
        upper(substr(md5(random()::text || clock_timestamp()::text || v_boutique_id::text), 1, 8));
      v_new_start := CURRENT_DATE;
      v_new_end := (CURRENT_DATE + make_interval(months => v_payment.duree_mois))::date;

      INSERT INTO public.licences (
        entreprise_id,
        boutique_id,
        cle_licence,
        date_debut,
        date_fin,
        statut,
        type_licence,
        duree_mois,
        prix,
        paiement_id,
        created_by
      )
      VALUES (
        v_payment.entreprise_id,
        v_boutique_id,
        v_key,
        v_new_start,
        v_new_end,
        'active',
        v_payment.formule,
        v_payment.duree_mois,
        v_unit_price,
        v_payment.id,
        v_payment.created_by
      );
    END IF;

    v_activated_count := v_activated_count + 1;
  END LOOP;

  -- Mark payment as paid and activated
  UPDATE public.licence_paiements
  SET
    statut = 'paid',
    provider_transaction_id = COALESCE(NULLIF(trim(COALESCE(p_provider_tx_id, '')), ''), provider_transaction_id),
    paid_at = COALESCE(paid_at, now()),
    activated_at = now(),
    updated_at = now()
  WHERE id = v_payment.id;

  -- Upgrade company status from 'demo' to 'active' upon first paid licence
  UPDATE public.entreprise
  SET statut = 'active'
  WHERE id = v_payment.entreprise_id
    AND statut = 'demo';

  RETURN jsonb_build_object(
    'already_activated', false,
    'payment_id', v_payment.id,
    'activated_count', v_activated_count
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.activate_boutique_licences_from_payment(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.activate_boutique_licences_from_payment(uuid, text) TO service_role;

-- ─── 6. Update ensure_trial_licence & signup_create_entreprise to bind demo licence to default boutique ───
CREATE OR REPLACE FUNCTION public.ensure_trial_licence()
RETURNS public.licences
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_entreprise_id integer;
  v_boutique_id uuid;
  v_cle text;
  v_result public.licences;
BEGIN
  SELECT e.id INTO v_entreprise_id
  FROM public.entreprise e
  WHERE e.user_id = auth.uid()
  LIMIT 1;

  IF v_entreprise_id IS NULL THEN
    RAISE EXCEPTION 'Aucune entreprise trouvée pour cet utilisateur.';
  END IF;

  SELECT b.id INTO v_boutique_id
  FROM public.boutiques b
  WHERE b.tenant_id = auth.uid()
  ORDER BY b.is_default DESC, b.created_at ASC
  LIMIT 1;

  IF v_boutique_id IS NULL THEN
    INSERT INTO public.boutiques (tenant_id, nom, is_default)
    VALUES (auth.uid(), 'Boutique principale', true)
    RETURNING id INTO v_boutique_id;
  END IF;

  SELECT * INTO v_result
  FROM public.licences
  WHERE entreprise_id = v_entreprise_id
    AND (boutique_id = v_boutique_id OR boutique_id IS NULL)
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_result.id IS NOT NULL THEN
    RETURN v_result;
  END IF;

  v_cle := 'DEMO-' || EXTRACT(YEAR FROM CURRENT_DATE)::text || '-' ||
    upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));

  INSERT INTO public.licences (
    entreprise_id, boutique_id, cle_licence, date_debut, date_fin, statut, type_licence, duree_mois, prix, created_by
  )
  VALUES (
    v_entreprise_id, v_boutique_id, v_cle, CURRENT_DATE, (CURRENT_DATE + INTERVAL '30 days')::date, 'active', 'demo', 1, 0, auth.uid()
  )
  ON CONFLICT (entreprise_id, boutique_id) WHERE boutique_id IS NOT NULL DO NOTHING
  RETURNING * INTO v_result;

  IF v_result.id IS NULL THEN
    SELECT * INTO v_result
    FROM public.licences
    WHERE entreprise_id = v_entreprise_id AND boutique_id = v_boutique_id
    LIMIT 1;
  END IF;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.signup_create_entreprise(entreprise_nom text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_clean_nom text := trim(COALESCE(entreprise_nom, ''));
  v_existing_tenant_id uuid;
  v_user_email text;
  v_full_name text;
  v_contact text;
  v_ent_id bigint;
  v_boutique_id uuid;
  v_key text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Utilisateur non authentifié';
  END IF;

  IF v_clean_nom = '' THEN
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM public.join_requests WHERE user_id = v_user_id AND status = 'pending') THEN
    RETURN;
  END IF;

  SELECT user_id INTO v_existing_tenant_id
  FROM public.entreprise
  WHERE lower(trim(nom)) = lower(v_clean_nom)
    AND user_id <> v_user_id
  ORDER BY CASE WHEN statut IN ('active', 'demo') THEN 0 ELSE 1 END, id ASC
  LIMIT 1;

  IF v_existing_tenant_id IS NOT NULL THEN
    SELECT email,
           NULLIF(trim(COALESCE(raw_user_meta_data ->> 'full_name', '')), ''),
           NULLIF(trim(COALESCE(raw_user_meta_data ->> 'contact', '')), '')
    INTO v_user_email, v_full_name, v_contact
    FROM auth.users
    WHERE id = v_user_id;

    INSERT INTO public.join_requests (tenant_id, user_id, user_email, full_name, contact, requested_role, status)
    VALUES (v_existing_tenant_id, v_user_id, COALESCE(v_user_email, ''), v_full_name, v_contact, 'commercial', 'pending')
    ON CONFLICT DO NOTHING;
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM public.entreprise_members WHERE user_id = v_user_id) THEN
    SELECT id INTO v_ent_id FROM public.entreprise WHERE user_id = v_user_id LIMIT 1;
  ELSE
    INSERT INTO public.entreprise (user_id, nom, statut)
    VALUES (v_user_id, v_clean_nom, 'pending')
    ON CONFLICT (user_id) DO UPDATE SET nom = EXCLUDED.nom
    RETURNING id INTO v_ent_id;

    INSERT INTO public.entreprise_members (tenant_id, user_id, role)
    VALUES (v_user_id, v_user_id, 'admin')
    ON CONFLICT DO NOTHING;
  END IF;

  -- Guarantee the initial demo boutique exists for this company
  SELECT id INTO v_boutique_id
  FROM public.boutiques
  WHERE tenant_id = v_user_id
  ORDER BY is_default DESC, created_at ASC
  LIMIT 1;

  IF v_boutique_id IS NULL THEN
    INSERT INTO public.boutiques (tenant_id, nom, is_default)
    VALUES (v_user_id, 'Boutique principale', true)
    RETURNING id INTO v_boutique_id;
  END IF;

  IF v_ent_id IS NOT NULL AND v_boutique_id IS NOT NULL THEN
    v_key := 'DEMO-' || to_char(CURRENT_DATE, 'YYYY') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
    INSERT INTO public.licences (
      entreprise_id, boutique_id, cle_licence, date_debut, date_fin, statut, type_licence, duree_mois, prix, created_by
    )
    VALUES (
      v_ent_id, v_boutique_id, v_key, CURRENT_DATE, (CURRENT_DATE + INTERVAL '30 days')::date, 'active', 'demo', 1, 0, v_user_id
    )
    ON CONFLICT (entreprise_id, boutique_id) WHERE boutique_id IS NOT NULL DO NOTHING;
  END IF;
END;
$$;

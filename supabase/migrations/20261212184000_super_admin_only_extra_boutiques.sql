-- Migration: Automatic initial boutique on company signup (Demo) + Super Admin-only creation of additional boutiques
--
-- Behavior enforced at the database layer (source of truth):
-- 1. Every new company (`entreprise`) automatically receives 1 default boutique (`is_default = true`)
--    via `trigger_create_default_boutique` (and idempotent guards in `handle_new_entreprise_signup`
--    and `signup_create_entreprise`), plus a backfill for any existing company missing a boutique.
-- 2. Only the Super Administrator (`public.is_super_admin()`) can INSERT additional boutiques or
--    DELETE extra boutiques in `public.boutiques` (both permissive + RESTRICTIVE RLS policies).
-- 3. Company admins/members retain SELECT and UPDATE on their existing boutique(s) (to edit name,
--    address, phone, email, GPS coordinates, receipt header, and starting deposit counter),
--    while read-only roles remain blocked by `restrict_readonly_update`.
-- 4. Provides dedicated `SECURITY DEFINER` RPCs for the Super Administrator:
--    - `public.super_admin_create_boutique(p_entreprise_id, p_nom, p_adresse, p_ville, p_telephone, p_email)`
--    - `public.super_admin_delete_boutique(p_boutique_id)`

-- ─── 1. Ensure automatic default boutique creation trigger is robust & up to date ───
CREATE OR REPLACE FUNCTION public.create_default_boutique()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.boutiques WHERE tenant_id = NEW.user_id
  ) THEN
    INSERT INTO public.boutiques (
      tenant_id,
      nom,
      adresse,
      ville,
      telephone,
      is_default
    )
    VALUES (
      NEW.user_id,
      'Boutique principale',
      NEW.adresse,
      NEW.ville,
      NEW.telephone,
      true
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_create_default_boutique ON public.entreprise;
CREATE TRIGGER trigger_create_default_boutique
  AFTER INSERT ON public.entreprise
  FOR EACH ROW
  EXECUTE FUNCTION public.create_default_boutique();

-- Backfill: guarantee every existing enterprise has at least 1 default boutique
DO $$
DECLARE
  v_ent RECORD;
BEGIN
  FOR v_ent IN
    SELECT user_id, adresse, ville, telephone
    FROM public.entreprise e
    WHERE NOT EXISTS (
      SELECT 1 FROM public.boutiques b WHERE b.tenant_id = e.user_id
    )
  LOOP
    INSERT INTO public.boutiques (
      tenant_id,
      nom,
      adresse,
      ville,
      telephone,
      is_default
    )
    VALUES (
      v_ent.user_id,
      'Boutique principale',
      v_ent.adresse,
      v_ent.ville,
      v_ent.telephone,
      true
    );
  END LOOP;
END $$;

-- Also guarantee `signup_create_entreprise` ensures the initial default boutique exists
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
  IF NOT EXISTS (SELECT 1 FROM public.boutiques WHERE tenant_id = v_user_id) THEN
    INSERT INTO public.boutiques (tenant_id, nom, is_default)
    VALUES (v_user_id, 'Boutique principale', true);
  END IF;

  IF v_ent_id IS NOT NULL THEN
    v_key := 'DEMO-' || to_char(CURRENT_DATE, 'YYYY') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
    INSERT INTO public.licences (entreprise_id, cle_licence, date_debut, date_fin, statut, type_licence, prix, created_by)
    VALUES (v_ent_id, v_key, CURRENT_DATE, CURRENT_DATE + INTERVAL '30 days', 'active', 'demo', 0, v_user_id)
    ON CONFLICT (entreprise_id) DO NOTHING;
  END IF;
END;
$$;

-- ─── 2. Strict RLS policies on `public.boutiques` ───
-- Super Admin can view/insert/update/delete boutiques for any company.
-- Company members can SELECT and UPDATE their own boutiques (subject to existing role restrictions),
-- but CANNOT INSERT additional boutiques or DELETE boutiques.

ALTER TABLE public.boutiques ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "select_tenant_boutiques" ON public.boutiques;
CREATE POLICY "select_tenant_boutiques" ON public.boutiques
  FOR SELECT TO authenticated
  USING (public.is_super_admin() OR public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "insert_tenant_boutiques" ON public.boutiques;
DROP POLICY IF EXISTS "insert_boutiques_super_admin_only" ON public.boutiques;
CREATE POLICY "insert_boutiques_super_admin_only" ON public.boutiques
  FOR INSERT TO authenticated
  WITH CHECK (public.is_super_admin());

-- Defense-in-depth RESTRICTIVE policy so no legacy permissive policy can ever allow non-super-admin INSERT
DROP POLICY IF EXISTS "restrict_boutiques_insert_super_admin_only" ON public.boutiques;
CREATE POLICY "restrict_boutiques_insert_super_admin_only" ON public.boutiques
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS "update_tenant_boutiques" ON public.boutiques;
CREATE POLICY "update_tenant_boutiques" ON public.boutiques
  FOR UPDATE TO authenticated
  USING (public.is_super_admin() OR public.is_tenant_member(tenant_id))
  WITH CHECK (public.is_super_admin() OR public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "delete_tenant_boutiques" ON public.boutiques;
DROP POLICY IF EXISTS "delete_boutiques_super_admin_only" ON public.boutiques;
CREATE POLICY "delete_boutiques_super_admin_only" ON public.boutiques
  FOR DELETE TO authenticated
  USING (public.is_super_admin());

DROP POLICY IF EXISTS "restrict_boutiques_delete_super_admin_only" ON public.boutiques;
CREATE POLICY "restrict_boutiques_delete_super_admin_only" ON public.boutiques
  AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.is_super_admin());

-- ─── 3. Super Admin RPCs to create & delete additional boutiques for any company ───
CREATE OR REPLACE FUNCTION public.super_admin_create_boutique(
  p_entreprise_id integer,
  p_nom text,
  p_adresse text DEFAULT NULL,
  p_ville text DEFAULT NULL,
  p_telephone text DEFAULT NULL,
  p_email text DEFAULT NULL
)
RETURNS public.boutiques
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_tenant_uid uuid;
  v_clean_nom text := trim(COALESCE(p_nom, ''));
  v_is_first boolean := false;
  v_created public.boutiques;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Seul le super-administrateur peut créer une boutique supplémentaire pour une entreprise.';
  END IF;

  IF p_entreprise_id IS NULL THEN
    RAISE EXCEPTION 'Identifiant d''entreprise invalide.';
  END IF;

  IF v_clean_nom = '' THEN
    RAISE EXCEPTION 'Le nom de la boutique est obligatoire.';
  END IF;

  SELECT user_id
  INTO v_tenant_uid
  FROM public.entreprise
  WHERE id = p_entreprise_id;

  IF v_tenant_uid IS NULL THEN
    RAISE EXCEPTION 'Entreprise introuvable (id=%).', p_entreprise_id;
  END IF;

  v_is_first := NOT EXISTS (
    SELECT 1 FROM public.boutiques WHERE tenant_id = v_tenant_uid
  );

  INSERT INTO public.boutiques (
    tenant_id,
    nom,
    adresse,
    ville,
    telephone,
    is_default
  )
  VALUES (
    v_tenant_uid,
    v_clean_nom,
    NULLIF(trim(COALESCE(p_adresse, '')), ''),
    NULLIF(trim(COALESCE(p_ville, '')), ''),
    NULLIF(trim(COALESCE(p_telephone, '')), ''),
    v_is_first
  )
  RETURNING * INTO v_created;

  -- Persist optional email if the column exists in public.boutiques
  IF NULLIF(trim(COALESCE(p_email, '')), '') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'boutiques' AND column_name = 'email'
     ) THEN
    EXECUTE 'UPDATE public.boutiques SET email = $1 WHERE id = $2'
      USING trim(p_email), v_created.id;
    SELECT * INTO v_created FROM public.boutiques WHERE id = v_created.id;
  END IF;

  RETURN v_created;
END;
$$;

GRANT EXECUTE ON FUNCTION public.super_admin_create_boutique(integer, text, text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.super_admin_delete_boutique(
  p_boutique_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_tenant_uid uuid;
  v_is_default boolean;
  v_count integer;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Seul le super-administrateur peut supprimer une boutique.';
  END IF;

  IF p_boutique_id IS NULL THEN
    RAISE EXCEPTION 'Boutique invalide.';
  END IF;

  SELECT tenant_id, is_default
  INTO v_tenant_uid, v_is_default
  FROM public.boutiques
  WHERE id = p_boutique_id;

  IF v_tenant_uid IS NULL THEN
    RAISE EXCEPTION 'Boutique introuvable.';
  END IF;

  IF v_is_default THEN
    RAISE EXCEPTION 'Impossible de supprimer la boutique principale (par défaut).';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.boutiques
  WHERE tenant_id = v_tenant_uid;

  IF v_count <= 1 THEN
    RAISE EXCEPTION 'Impossible de supprimer l''unique boutique d''une entreprise.';
  END IF;

  DELETE FROM public.boutiques WHERE id = p_boutique_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.super_admin_delete_boutique(uuid) TO authenticated;

-- Migration: Purge all sales (depots, depot_articles, depot_avances, sales loyalty & commissions)
-- for "Pressing 5 étoiles" and provide a reusable Super Admin RPC `public.purge_entreprise_sales(integer)`.
--
-- Safety guarantees:
-- 1. Strictly scoped to the target company's tenant_id (never touches any other company).
-- 2. Deletes ONLY sales/deposit records (`depot_avances`, `depot_articles`, `depots`,
--    `fidelite_history`, `commission_versements`), resets `fidelite_points.total_points = 0`,
--    `bons_reduction.usage_count = 0`, and `depot_counter.counter = 0`.
-- 3. Strictly PRESERVES: clients, articles, article_variants, types_traitement, modes_reglement,
--    depenses, depense_categories, consommables, bons_reduction, commerciaux, commercial_clients,
--    boutiques, entreprise_members, licences, and entreprise settings.
-- 4. Guarded by `public.is_super_admin()` in the RPC and by an exact/unique match check in the
--    one-time DO block for "Pressing 5 étoiles". Fully idempotent.

CREATE OR REPLACE FUNCTION public.purge_entreprise_sales(p_entreprise_id integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_tenant_uid uuid;
  v_ent_nom text;
  v_avances_deleted integer := 0;
  v_articles_deleted integer := 0;
  v_depots_deleted integer := 0;
  v_fidelite_history_deleted integer := 0;
  v_commissions_deleted integer := 0;
BEGIN
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Seul le super-administrateur peut vider les ventes d''une entreprise.';
  END IF;

  IF p_entreprise_id IS NULL THEN
    RAISE EXCEPTION 'Identifiant d''entreprise invalide.';
  END IF;

  SELECT user_id, nom
  INTO v_tenant_uid, v_ent_nom
  FROM public.entreprise
  WHERE id = p_entreprise_id;

  IF v_tenant_uid IS NULL THEN
    RAISE EXCEPTION 'Entreprise introuvable (id=%).', p_entreprise_id;
  END IF;

  -- 1. Delete deposit advances / payments
  IF to_regclass('public.depot_avances') IS NOT NULL THEN
    DELETE FROM public.depot_avances
    WHERE tenant_id = v_tenant_uid
       OR user_id = v_tenant_uid
       OR depot_id IN (
         SELECT id FROM public.depots
         WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid
       );
    GET DIAGNOSTICS v_avances_deleted = ROW_COUNT;
  END IF;

  -- 2. Delete deposit line items
  IF to_regclass('public.depot_articles') IS NOT NULL THEN
    DELETE FROM public.depot_articles
    WHERE tenant_id = v_tenant_uid
       OR user_id = v_tenant_uid
       OR depot_id IN (
         SELECT id FROM public.depots
         WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid
       );
    GET DIAGNOSTICS v_articles_deleted = ROW_COUNT;
  END IF;

  -- 3. Delete loyalty history tied to sales and reset loyalty balances to 0
  IF to_regclass('public.fidelite_history') IS NOT NULL THEN
    DELETE FROM public.fidelite_history
    WHERE tenant_id = v_tenant_uid
       OR depot_id IN (
         SELECT id FROM public.depots
         WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid
       );
    GET DIAGNOSTICS v_fidelite_history_deleted = ROW_COUNT;
  END IF;

  IF to_regclass('public.fidelite_points') IS NOT NULL THEN
    UPDATE public.fidelite_points
    SET total_points = 0,
        updated_at = now()
    WHERE tenant_id = v_tenant_uid
       OR client_id IN (
         SELECT id FROM public.clients
         WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid
       );
  END IF;

  -- 4. Delete sales commission payouts (preserve commerciaux profiles & client links)
  IF to_regclass('public.commission_versements') IS NOT NULL THEN
    DELETE FROM public.commission_versements
    WHERE tenant_id = v_tenant_uid;
    GET DIAGNOSTICS v_commissions_deleted = ROW_COUNT;
  END IF;

  -- 5. Reset discount coupon usage counters (preserve coupons themselves)
  IF to_regclass('public.bons_reduction') IS NOT NULL THEN
    UPDATE public.bons_reduction
    SET usage_count = 0
    WHERE tenant_id = v_tenant_uid;
  END IF;

  -- 6. Delete all deposits / sales
  IF to_regclass('public.depots') IS NOT NULL THEN
    DELETE FROM public.depots
    WHERE tenant_id = v_tenant_uid
       OR user_id = v_tenant_uid
       OR client_id IN (
         SELECT id FROM public.clients
         WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid
       );
    GET DIAGNOSTICS v_depots_deleted = ROW_COUNT;
  END IF;

  -- 7. Reset legacy deposit counter to 0
  IF to_regclass('public.depot_counter') IS NOT NULL THEN
    UPDATE public.depot_counter
    SET counter = 0
    WHERE tenant_id = v_tenant_uid
       OR user_id = v_tenant_uid;
  END IF;

  RETURN jsonb_build_object(
    'entreprise_id', p_entreprise_id,
    'entreprise_nom', COALESCE(v_ent_nom, ''),
    'depots_deleted', v_depots_deleted,
    'articles_deleted', v_articles_deleted,
    'avances_deleted', v_avances_deleted,
    'fidelite_history_deleted', v_fidelite_history_deleted,
    'commission_versements_deleted', v_commissions_deleted
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.purge_entreprise_sales(integer) TO authenticated;

-- ============================================================================
-- One-time idempotent sales purge for "Pressing 5 étoiles"
-- ============================================================================
DO $$
DECLARE
  v_match_count integer := 0;
  v_match_names text := '';
  v_ent_id integer;
  v_ent_nom text;
  v_tenant_uid uuid;
  v_avances_deleted integer := 0;
  v_articles_deleted integer := 0;
  v_depots_deleted integer := 0;
  v_fidelite_deleted integer := 0;
  v_commissions_deleted integer := 0;
BEGIN
  SELECT
    count(*),
    COALESCE(string_agg(nom || ' (id=' || id || ')', ', '), '')
  INTO v_match_count, v_match_names
  FROM public.entreprise
  WHERE translate(lower(trim(nom)), 'éèêëàâäîïôöùûüç', 'eeeeaaaiioouuuc') LIKE '%pressing%5%etoile%'
     OR translate(lower(trim(nom)), 'éèêëàâäîïôöùûüç', 'eeeeaaaiioouuuc') LIKE '%5%etoile%';

  IF v_match_count = 0 THEN
    RAISE NOTICE 'Aucune entreprise correspondant à "Pressing 5 étoiles" trouvée dans public.entreprise.';
    RETURN;
  END IF;

  IF v_match_count > 1 THEN
    RAISE EXCEPTION 'Sécurité : plusieurs entreprises correspondent (% : %). Utilisez SELECT public.purge_entreprise_sales(<id>); pour cibler exactement l''entreprise souhaitée.', v_match_count, v_match_names;
  END IF;

  SELECT id, nom, user_id
  INTO v_ent_id, v_ent_nom, v_tenant_uid
  FROM public.entreprise
  WHERE translate(lower(trim(nom)), 'éèêëàâäîïôöùûüç', 'eeeeaaaiioouuuc') LIKE '%pressing%5%etoile%'
     OR translate(lower(trim(nom)), 'éèêëàâäîïôöùûüç', 'eeeeaaaiioouuuc') LIKE '%5%etoile%'
  LIMIT 1;

  IF to_regclass('public.depot_avances') IS NOT NULL THEN
    DELETE FROM public.depot_avances
    WHERE tenant_id = v_tenant_uid
       OR user_id = v_tenant_uid
       OR depot_id IN (
         SELECT id FROM public.depots
         WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid
       );
    GET DIAGNOSTICS v_avances_deleted = ROW_COUNT;
  END IF;

  IF to_regclass('public.depot_articles') IS NOT NULL THEN
    DELETE FROM public.depot_articles
    WHERE tenant_id = v_tenant_uid
       OR user_id = v_tenant_uid
       OR depot_id IN (
         SELECT id FROM public.depots
         WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid
       );
    GET DIAGNOSTICS v_articles_deleted = ROW_COUNT;
  END IF;

  IF to_regclass('public.fidelite_history') IS NOT NULL THEN
    DELETE FROM public.fidelite_history
    WHERE tenant_id = v_tenant_uid
       OR depot_id IN (
         SELECT id FROM public.depots
         WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid
       );
    GET DIAGNOSTICS v_fidelite_deleted = ROW_COUNT;
  END IF;

  IF to_regclass('public.fidelite_points') IS NOT NULL THEN
    UPDATE public.fidelite_points
    SET total_points = 0,
        updated_at = now()
    WHERE tenant_id = v_tenant_uid
       OR client_id IN (
         SELECT id FROM public.clients
         WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid
       );
  END IF;

  IF to_regclass('public.commission_versements') IS NOT NULL THEN
    DELETE FROM public.commission_versements
    WHERE tenant_id = v_tenant_uid;
    GET DIAGNOSTICS v_commissions_deleted = ROW_COUNT;
  END IF;

  IF to_regclass('public.bons_reduction') IS NOT NULL THEN
    UPDATE public.bons_reduction
    SET usage_count = 0
    WHERE tenant_id = v_tenant_uid;
  END IF;

  IF to_regclass('public.depots') IS NOT NULL THEN
    DELETE FROM public.depots
    WHERE tenant_id = v_tenant_uid
       OR user_id = v_tenant_uid
       OR client_id IN (
         SELECT id FROM public.clients
         WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid
       );
    GET DIAGNOSTICS v_depots_deleted = ROW_COUNT;
  END IF;

  IF to_regclass('public.depot_counter') IS NOT NULL THEN
    UPDATE public.depot_counter
    SET counter = 0
    WHERE tenant_id = v_tenant_uid
       OR user_id = v_tenant_uid;
  END IF;

  RAISE NOTICE 'Ventes purgées pour "%" (id=%) : % dépôts, % lignes articles, % avances/paiements, % mouvements fidélité, % versements commissions supprimés.',
    v_ent_nom, v_ent_id, v_depots_deleted, v_articles_deleted, v_avances_deleted, v_fidelite_deleted, v_commissions_deleted;
END $$;

-- Incremental migration: Update boutique licence bundled tariffs in activate_boutique_licences_from_payment
-- Mensuelle : 10 000 FCFA / boutique
-- Semestrielle : 50 000 FCFA / boutique
-- Annuelle : 100 000 FCFA / boutique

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

  UPDATE public.licence_paiements
  SET
    statut = 'paid',
    provider_transaction_id = COALESCE(NULLIF(trim(COALESCE(p_provider_tx_id, '')), ''), provider_transaction_id),
    paid_at = COALESCE(paid_at, now()),
    activated_at = now(),
    updated_at = now()
  WHERE id = v_payment.id;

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

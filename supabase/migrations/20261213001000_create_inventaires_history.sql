-- Migration: Monthly Stock Inventory & Virtual vs Physical Reconciliation History
-- Stores timestamped monthly inventory audits per tenant & boutique so teams can compare
-- virtual deposit stock against physical garments on racks and consult full historical records.

CREATE TABLE IF NOT EXISTS public.inventaires (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  boutique_id uuid REFERENCES public.boutiques(id) ON DELETE SET NULL,
  periode_mois text NOT NULL CHECK (periode_mois ~ '^\d{4}-\d{2}$'),
  date_inventaire timestamptz NOT NULL DEFAULT now(),
  titre text NOT NULL,
  statut text NOT NULL DEFAULT 'valide' CHECK (statut IN ('brouillon', 'valide')),
  nb_depots_virtuels integer NOT NULL DEFAULT 0,
  nb_depots_physiques integer NOT NULL DEFAULT 0,
  nb_depots_presents integer NOT NULL DEFAULT 0,
  nb_depots_manquants integer NOT NULL DEFAULT 0,
  nb_depots_ecart_pieces integer NOT NULL DEFAULT 0,
  total_pieces_virtuelles integer NOT NULL DEFAULT 0,
  total_pieces_physiques integer NOT NULL DEFAULT 0,
  ecart_pieces integer NOT NULL DEFAULT 0,
  valeur_virtuelle numeric NOT NULL DEFAULT 0,
  valeur_ecart numeric NOT NULL DEFAULT 0,
  lignes jsonb NOT NULL DEFAULT '[]'::jsonb,
  observations text,
  realise_par text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_inventaires_tenant_boutique_date
  ON public.inventaires (tenant_id, boutique_id, date_inventaire DESC);

CREATE INDEX IF NOT EXISTS idx_inventaires_tenant_periode
  ON public.inventaires (tenant_id, periode_mois DESC);

ALTER TABLE public.inventaires ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "select_tenant_inventaires" ON public.inventaires;
CREATE POLICY "select_tenant_inventaires" ON public.inventaires
  FOR SELECT TO authenticated
  USING (public.is_super_admin() OR public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "insert_tenant_inventaires" ON public.inventaires;
CREATE POLICY "insert_tenant_inventaires" ON public.inventaires
  FOR INSERT TO authenticated
  WITH CHECK (public.is_super_admin() OR public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "update_tenant_inventaires" ON public.inventaires;
CREATE POLICY "update_tenant_inventaires" ON public.inventaires
  FOR UPDATE TO authenticated
  USING (public.is_super_admin() OR public.is_tenant_member(tenant_id))
  WITH CHECK (public.is_super_admin() OR public.is_tenant_member(tenant_id));

DROP POLICY IF EXISTS "delete_tenant_inventaires" ON public.inventaires;
CREATE POLICY "delete_tenant_inventaires" ON public.inventaires
  FOR DELETE TO authenticated
  USING (public.is_super_admin() OR public.is_tenant_member(tenant_id));

-- Enforce read-only role restrictions (e.g. associe) consistently with all operational tables
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'current_user_can_write_operational'
  ) THEN
    DROP POLICY IF EXISTS "restrict_readonly_insert" ON public.inventaires;
    CREATE POLICY "restrict_readonly_insert" ON public.inventaires
      AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (public.current_user_can_write_operational());

    DROP POLICY IF EXISTS "restrict_readonly_update" ON public.inventaires;
    CREATE POLICY "restrict_readonly_update" ON public.inventaires
      AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (public.current_user_can_write_operational())
      WITH CHECK (public.current_user_can_write_operational());

    DROP POLICY IF EXISTS "restrict_readonly_delete" ON public.inventaires;
    CREATE POLICY "restrict_readonly_delete" ON public.inventaires
      AS RESTRICTIVE FOR DELETE TO authenticated
      USING (public.current_user_can_write_operational());
  END IF;
END $$;

-- Add to Realtime publication idempotently
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'inventaires'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.inventaires;
    END IF;
  END IF;
END $$;

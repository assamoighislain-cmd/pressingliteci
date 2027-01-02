/*
# Enforce strict per-boutique invoice/deposit isolation (RLS)

## Purpose
Ensure that any non-admin member assigned to a boutique (`public.get_member_boutique_id() IS NOT NULL`)
can only read, create, update, or delete invoices (`depots`), billed items (`depot_articles`),
and advance payments (`depot_avances`) belonging to their own boutique.

Company admins (`public.get_member_boutique_id() IS NULL`) retain full access across all
boutiques in their tenant so they can switch between points of sale and manage the company.

## Notes
- For `depot_articles` and `depot_avances`, an `EXISTS` fallback checks the parent `depots` row
  so legacy child rows whose `boutique_id` is NULL remain accessible strictly to the owning boutique.
*/

-- ─── depots ───────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "select_tenant_depots" ON public.depots;
DROP POLICY IF EXISTS "insert_tenant_depots" ON public.depots;
DROP POLICY IF EXISTS "update_tenant_depots" ON public.depots;
DROP POLICY IF EXISTS "delete_tenant_depots" ON public.depots;

CREATE POLICY "select_tenant_depots" ON public.depots
  FOR SELECT TO authenticated
  USING (
    is_tenant_member(tenant_id)
    AND (
      public.get_member_boutique_id() IS NULL
      OR boutique_id = public.get_member_boutique_id()
    )
  );

CREATE POLICY "insert_tenant_depots" ON public.depots
  FOR INSERT TO authenticated
  WITH CHECK (
    is_tenant_member(tenant_id)
    AND (
      public.get_member_boutique_id() IS NULL
      OR boutique_id = public.get_member_boutique_id()
    )
  );

CREATE POLICY "update_tenant_depots" ON public.depots
  FOR UPDATE TO authenticated
  USING (
    is_tenant_member(tenant_id)
    AND (
      public.get_member_boutique_id() IS NULL
      OR boutique_id = public.get_member_boutique_id()
    )
  )
  WITH CHECK (
    is_tenant_member(tenant_id)
    AND (
      public.get_member_boutique_id() IS NULL
      OR boutique_id = public.get_member_boutique_id()
    )
  );

CREATE POLICY "delete_tenant_depots" ON public.depots
  FOR DELETE TO authenticated
  USING (
    is_tenant_member(tenant_id)
    AND (
      public.get_member_boutique_id() IS NULL
      OR boutique_id = public.get_member_boutique_id()
    )
  );

-- ─── depot_articles ───────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "select_tenant_depot_articles" ON public.depot_articles;
DROP POLICY IF EXISTS "insert_tenant_depot_articles" ON public.depot_articles;
DROP POLICY IF EXISTS "update_tenant_depot_articles" ON public.depot_articles;
DROP POLICY IF EXISTS "delete_tenant_depot_articles" ON public.depot_articles;

CREATE POLICY "select_tenant_depot_articles" ON public.depot_articles
  FOR SELECT TO authenticated
  USING (
    is_tenant_member(tenant_id)
    AND (
      public.get_member_boutique_id() IS NULL
      OR boutique_id = public.get_member_boutique_id()
      OR EXISTS (
        SELECT 1
        FROM public.depots d
        WHERE d.id = depot_articles.depot_id
          AND d.tenant_id = depot_articles.tenant_id
          AND d.boutique_id = public.get_member_boutique_id()
      )
    )
  );

CREATE POLICY "insert_tenant_depot_articles" ON public.depot_articles
  FOR INSERT TO authenticated
  WITH CHECK (
    is_tenant_member(tenant_id)
    AND (
      public.get_member_boutique_id() IS NULL
      OR boutique_id = public.get_member_boutique_id()
      OR EXISTS (
        SELECT 1
        FROM public.depots d
        WHERE d.id = depot_articles.depot_id
          AND d.tenant_id = depot_articles.tenant_id
          AND d.boutique_id = public.get_member_boutique_id()
      )
    )
  );

CREATE POLICY "update_tenant_depot_articles" ON public.depot_articles
  FOR UPDATE TO authenticated
  USING (
    is_tenant_member(tenant_id)
    AND (
      public.get_member_boutique_id() IS NULL
      OR boutique_id = public.get_member_boutique_id()
      OR EXISTS (
        SELECT 1
        FROM public.depots d
        WHERE d.id = depot_articles.depot_id
          AND d.tenant_id = depot_articles.tenant_id
          AND d.boutique_id = public.get_member_boutique_id()
      )
    )
  )
  WITH CHECK (
    is_tenant_member(tenant_id)
    AND (
      public.get_member_boutique_id() IS NULL
      OR boutique_id = public.get_member_boutique_id()
      OR EXISTS (
        SELECT 1
        FROM public.depots d
        WHERE d.id = depot_articles.depot_id
          AND d.tenant_id = depot_articles.tenant_id
          AND d.boutique_id = public.get_member_boutique_id()
      )
    )
  );

CREATE POLICY "delete_tenant_depot_articles" ON public.depot_articles
  FOR DELETE TO authenticated
  USING (
    is_tenant_member(tenant_id)
    AND (
      public.get_member_boutique_id() IS NULL
      OR boutique_id = public.get_member_boutique_id()
      OR EXISTS (
        SELECT 1
        FROM public.depots d
        WHERE d.id = depot_articles.depot_id
          AND d.tenant_id = depot_articles.tenant_id
          AND d.boutique_id = public.get_member_boutique_id()
      )
    )
  );

-- ─── depot_avances ────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "select_tenant_depot_avances" ON public.depot_avances;
DROP POLICY IF EXISTS "insert_tenant_depot_avances" ON public.depot_avances;
DROP POLICY IF EXISTS "update_tenant_depot_avances" ON public.depot_avances;
DROP POLICY IF EXISTS "delete_tenant_depot_avances" ON public.depot_avances;

CREATE POLICY "select_tenant_depot_avances" ON public.depot_avances
  FOR SELECT TO authenticated
  USING (
    is_tenant_member(tenant_id)
    AND (
      public.get_member_boutique_id() IS NULL
      OR boutique_id = public.get_member_boutique_id()
      OR EXISTS (
        SELECT 1
        FROM public.depots d
        WHERE d.id = depot_avances.depot_id
          AND d.tenant_id = depot_avances.tenant_id
          AND d.boutique_id = public.get_member_boutique_id()
      )
    )
  );

CREATE POLICY "insert_tenant_depot_avances" ON public.depot_avances
  FOR INSERT TO authenticated
  WITH CHECK (
    is_tenant_member(tenant_id)
    AND (
      public.get_member_boutique_id() IS NULL
      OR boutique_id = public.get_member_boutique_id()
      OR EXISTS (
        SELECT 1
        FROM public.depots d
        WHERE d.id = depot_avances.depot_id
          AND d.tenant_id = depot_avances.tenant_id
          AND d.boutique_id = public.get_member_boutique_id()
      )
    )
  );

CREATE POLICY "update_tenant_depot_avances" ON public.depot_avances
  FOR UPDATE TO authenticated
  USING (
    is_tenant_member(tenant_id)
    AND (
      public.get_member_boutique_id() IS NULL
      OR boutique_id = public.get_member_boutique_id()
      OR EXISTS (
        SELECT 1
        FROM public.depots d
        WHERE d.id = depot_avances.depot_id
          AND d.tenant_id = depot_avances.tenant_id
          AND d.boutique_id = public.get_member_boutique_id()
      )
    )
  )
  WITH CHECK (
    is_tenant_member(tenant_id)
    AND (
      public.get_member_boutique_id() IS NULL
      OR boutique_id = public.get_member_boutique_id()
      OR EXISTS (
        SELECT 1
        FROM public.depots d
        WHERE d.id = depot_avances.depot_id
          AND d.tenant_id = depot_avances.tenant_id
          AND d.boutique_id = public.get_member_boutique_id()
      )
    )
  );

CREATE POLICY "delete_tenant_depot_avances" ON public.depot_avances
  FOR DELETE TO authenticated
  USING (
    is_tenant_member(tenant_id)
    AND (
      public.get_member_boutique_id() IS NULL
      OR boutique_id = public.get_member_boutique_id()
      OR EXISTS (
        SELECT 1
        FROM public.depots d
        WHERE d.id = depot_avances.depot_id
          AND d.tenant_id = depot_avances.tenant_id
          AND d.boutique_id = public.get_member_boutique_id()
      )
    )
  );

import { supabase } from '@/lib/supabase';
import type { Boutique, LicenceType } from '@/types';

export const BOUTIQUE_MONTHLY_PRICE_XOF = 10_000;

export type BillingPlanId = 'mensuelle' | 'semestrielle' | 'annuelle';

export const LICENCE_PLAN_PRICES_XOF: Record<BillingPlanId, number> = {
  mensuelle: 10_000,
  semestrielle: 50_000,
  annuelle: 100_000,
};

export interface LicencePlanOption {
  id: BillingPlanId;
  months: number;
  pricePerBoutique: number;
  labelFr: string;
  labelEn: string;
  durationFr: string;
  durationEn: string;
  badgeFr?: string;
  badgeEn?: string;
}

export const LICENCE_PLANS: LicencePlanOption[] = [
  {
    id: 'mensuelle',
    months: 1,
    pricePerBoutique: LICENCE_PLAN_PRICES_XOF.mensuelle,
    labelFr: 'Mensuel',
    labelEn: 'Monthly',
    durationFr: '1 mois',
    durationEn: '1 month',
  },
  {
    id: 'semestrielle',
    months: 6,
    pricePerBoutique: LICENCE_PLAN_PRICES_XOF.semestrielle,
    labelFr: 'Semestriel',
    labelEn: '6 Months',
    durationFr: '6 mois',
    durationEn: '6 months',
    badgeFr: '-10 000 FCFA',
    badgeEn: 'Save 10,000 FCFA',
  },
  {
    id: 'annuelle',
    months: 12,
    pricePerBoutique: LICENCE_PLAN_PRICES_XOF.annuelle,
    labelFr: 'Annuel',
    labelEn: 'Annual',
    durationFr: '12 mois',
    durationEn: '12 months',
    badgeFr: '-20 000 FCFA',
    badgeEn: 'Save 20,000 FCFA',
  },
];

export type GlobalMonnaieOperator =
  | 'global_monnaie'
  | 'orange_money'
  | 'mtn_momo'
  | 'moov_money'
  | 'wave';

export const GLOBAL_MONNAIE_OPERATORS: Array<{
  id: GlobalMonnaieOperator;
  label: string;
  hintFr: string;
  hintEn: string;
}> = [
  {
    id: 'global_monnaie',
    label: 'Global Monnaie',
    hintFr: 'Portefeuille / Passerelle unifiée',
    hintEn: 'Unified wallet / gateway',
  },
  {
    id: 'orange_money',
    label: 'Orange Money',
    hintFr: 'Via Global Monnaie',
    hintEn: 'Via Global Monnaie',
  },
  {
    id: 'mtn_momo',
    label: 'MTN MoMo',
    hintFr: 'Via Global Monnaie',
    hintEn: 'Via Global Monnaie',
  },
  {
    id: 'moov_money',
    label: 'Moov Money',
    hintFr: 'Via Global Monnaie',
    hintEn: 'Via Global Monnaie',
  },
  {
    id: 'wave',
    label: 'Wave',
    hintFr: 'Via Global Monnaie',
    hintEn: 'Via Global Monnaie',
  },
];

export type LicenceScope = 'entreprise' | 'boutique' | 'none';

export interface BoutiqueLicenceStatus {
  boutique_id: string;
  boutique_nom: string;
  ville: string | null;
  is_default: boolean;
  licence_id: string | null;
  cle_licence: string | null;
  type_licence: LicenceType | null;
  statut: 'active' | 'demo' | 'expired' | 'revoked';
  date_debut: string | null;
  date_fin: string | null;
  prix: number | null;
  is_active: boolean;
  days_left: number;
  licence_scope?: LicenceScope;
}

export interface LicencePaiementRecord {
  id: string;
  entreprise_id: number;
  tenant_id: string;
  boutique_ids: string[];
  formule: BillingPlanId;
  duree_mois: number;
  tarif_mensuel: number;
  montant_total: number;
  devise: string;
  provider: string;
  operateur: string;
  telephone: string | null;
  transaction_ref: string;
  provider_transaction_id: string | null;
  payment_url: string | null;
  statut: 'pending' | 'paid' | 'failed' | 'cancelled' | 'expired';
  paid_at: string | null;
  activated_at: string | null;
  created_at: string;
}

export interface InitiatePaymentResponse {
  ok?: boolean;
  gateway_configured?: boolean;
  paid?: boolean;
  activated?: boolean;
  payment_id?: string;
  transaction_ref?: string;
  montant_total?: number;
  devise?: string;
  statut?: string;
  payment_url?: string | null;
  ussd_instruction?: string | null;
  message?: string;
  error?: string;
}

export interface VerifyPaymentResponse {
  ok?: boolean;
  gateway_configured?: boolean;
  paid?: boolean;
  activated?: boolean;
  statut?: string;
  transaction_ref?: string;
  payment_id?: string;
  error?: string;
}

export function formatLicenceTypeLabel(
  type: string | null | undefined,
  lang: 'fr' | 'en' = 'fr',
): string {
  switch (type) {
    case 'demo':
      return lang === 'fr' ? 'Démo' : 'Demo';
    case 'mensuelle':
      return lang === 'fr' ? 'Mensuelle' : 'Monthly';
    case 'semestrielle':
      return lang === 'fr' ? 'Semestrielle' : '6 Months';
    case 'annuelle':
      return lang === 'fr' ? 'Annuelle' : 'Annual';
    default:
      return lang === 'fr' ? 'Licence' : 'License';
  }
}

export function getLicenceTypeBadgeClasses(type: string | null | undefined): string {
  switch (type) {
    case 'demo':
      return 'bg-sky-100 text-sky-700 border-sky-200';
    case 'mensuelle':
      return 'bg-teal-100 text-teal-700 border-teal-200';
    case 'semestrielle':
      return 'bg-indigo-100 text-indigo-700 border-indigo-200';
    case 'annuelle':
      return 'bg-violet-100 text-violet-700 border-violet-200';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

export function getPlanMonths(plan: BillingPlanId): number {
  if (plan === 'semestrielle') return 6;
  if (plan === 'annuelle') return 12;
  return 1;
}

export function getPlanPricePerBoutique(plan: BillingPlanId): number {
  return LICENCE_PLAN_PRICES_XOF[plan] ?? BOUTIQUE_MONTHLY_PRICE_XOF;
}

export function computeLicenceTotalXof(plan: BillingPlanId, boutiqueCount: number): number {
  const safeCount = Math.max(0, Math.floor(boutiqueCount));
  return getPlanPricePerBoutique(plan) * safeCount;
}

export function isSafeExternalPaymentUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === 'https:' ||
      (parsed.protocol === 'http:' && parsed.hostname === 'localhost')
    );
  } catch {
    return false;
  }
}

export interface ActiveLicenceInfo {
  statut: string;
  date_fin: string;
  type_licence: string;
  boutique_id?: string | null;
  licence_scope?: LicenceScope;
}

function getLocalIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isCompanyWideLicence(info: ActiveLicenceInfo | null | undefined): boolean {
  if (!info) return false;
  return info.licence_scope === 'entreprise' || info.boutique_id === null || info.boutique_id === undefined;
}

export function isLicenceCurrentlyActive(info: ActiveLicenceInfo | null | undefined): boolean {
  if (!info) return false;
  if (info.statut !== 'active' && info.statut !== 'demo') return false;
  if (typeof info.date_fin !== 'string' || info.date_fin.length < 10) return false;
  return info.date_fin.slice(0, 10) >= getLocalIsoDate();
}

function baseLicenceCacheKey(tenantId: string): string {
  return `offline_licence_${tenantId}`;
}

function boutiqueLicenceCacheKey(tenantId: string, boutiqueId?: string | null): string {
  return boutiqueId ? `offline_licence_${tenantId}_${boutiqueId}` : `offline_licence_${tenantId}`;
}

function parseCachedActiveLicence(raw: string | null): ActiveLicenceInfo | null {
  if (!raw || raw === 'null') return null;
  try {
    const parsed = JSON.parse(raw) as ActiveLicenceInfo | null;
    return isLicenceCurrentlyActive(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Reads an active cached licence from localStorage.
 * Always checks the company-wide cache key first so a stale per-boutique entry
 * can never shadow an active company-wide licence.
 * Never returns `null` (lockout) from cache — returns `undefined` instead.
 */
export function readCachedLicence(
  tenantId: string,
  boutiqueId?: string | null,
): ActiveLicenceInfo | undefined {
  try {
    const baseKey = baseLicenceCacheKey(tenantId);
    const baseRaw = localStorage.getItem(baseKey);
    const baseLic = parseCachedActiveLicence(baseRaw);
    if (baseLic && isCompanyWideLicence(baseLic)) {
      return baseLic;
    }

    if (boutiqueId) {
      const bKey = boutiqueLicenceCacheKey(tenantId, boutiqueId);
      const bRaw = localStorage.getItem(bKey);
      if (bRaw === 'null') {
        localStorage.removeItem(bKey);
      }
      const bLic = parseCachedActiveLicence(bRaw);
      if (bLic) return bLic;
    }

    if (baseRaw === 'null') {
      localStorage.removeItem(baseKey);
    }
    return baseLic ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Safely persists licence status in localStorage without ever writing literal `"null"` lockouts.
 * Writing an active company-wide licence refreshes the base key and clears stale per-boutique keys.
 */
export function writeCachedLicence(
  tenantId: string,
  info: ActiveLicenceInfo | null,
  boutiqueId?: string | null,
): void {
  try {
    const baseKey = baseLicenceCacheKey(tenantId);
    if (info && isLicenceCurrentlyActive(info)) {
      if (isCompanyWideLicence(info)) {
        localStorage.setItem(baseKey, JSON.stringify(info));
        const prefix = `${baseKey}_`;
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i += 1) {
          const k = localStorage.key(i);
          if (k && k.startsWith(prefix)) {
            keysToRemove.push(k);
          }
        }
        keysToRemove.forEach((k) => localStorage.removeItem(k));
      } else {
        localStorage.setItem(boutiqueLicenceCacheKey(tenantId, boutiqueId), JSON.stringify(info));
      }
      return;
    }

    if (info === null) {
      // Confirmed online that neither a company-wide nor this boutique's licence is active
      localStorage.removeItem(baseKey);
      if (boutiqueId) {
        localStorage.removeItem(boutiqueLicenceCacheKey(tenantId, boutiqueId));
      }
    }
  } catch {
    // Ignore storage quota/access errors
  }
}

function normalizeLicenceRpcRow(data: unknown): ActiveLicenceInfo | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') return null;
  const candidate = row as Partial<ActiveLicenceInfo>;
  if (candidate.statut !== 'active' && candidate.statut !== 'demo') return null;
  if (typeof candidate.date_fin !== 'string' || !candidate.date_fin) return null;
  return {
    statut: candidate.statut,
    date_fin: candidate.date_fin,
    type_licence: candidate.type_licence || 'licence',
    boutique_id: candidate.boutique_id ?? null,
    licence_scope: candidate.licence_scope,
  };
}

function isSignatureMissingError(err: { message?: string; code?: string } | null | undefined): boolean {
  if (!err) return false;
  const msg = (err.message || '').toLowerCase();
  return (
    err.code === 'PGRST202' ||
    err.code === '42883' ||
    msg.includes('function') ||
    msg.includes('p_boutique_id') ||
    msg.includes('does not exist')
  );
}

/**
 * Fetches the active licence for a specific boutique via `get_licence_status(p_boutique_id)`.
 * Double-checks session validity, company-wide licence (`p_boutique_id: null`), and
 * `get_boutiques_licence_statuses()` before ever confirming `{ ok: true, licence: null }`.
 * Returns `{ ok: false }` on network/auth errors so callers never accidentally lock out users.
 */
export async function fetchActiveBoutiqueLicence(
  boutiqueId?: string | null,
): Promise<{ ok: true; licence: ActiveLicenceInfo | null } | { ok: false }> {
  try {
    const res = await supabase.rpc('get_licence_status', {
      p_boutique_id: boutiqueId ?? null,
    });

    if (!res.error) {
      const primary = normalizeLicenceRpcRow(res.data);
      if (primary) {
        return { ok: true, licence: primary };
      }

      // Guard against transient unauthenticated race where auth.uid() is NULL and RPC returns 0 rows without error
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr || !sessionData.session?.access_token) {
        return { ok: false };
      }

      // Double-check 1: Explicit company-wide lookup if boutiqueId was supplied (protects against stale boutiqueId)
      if (boutiqueId) {
        const companyRes = await supabase.rpc('get_licence_status', {
          p_boutique_id: null,
        });
        if (companyRes.error) {
          if (!isSignatureMissingError(companyRes.error)) {
            return { ok: false };
          }
        } else {
          const companyRow = normalizeLicenceRpcRow(companyRes.data);
          if (companyRow && isCompanyWideLicence(companyRow)) {
            return { ok: true, licence: companyRow };
          }
        }
      }

      // Double-check 2: Verify via get_boutiques_licence_statuses() for any active company-wide licence
      // or an active licence matching the requested boutiqueId
      const statusRes = await supabase.rpc('get_boutiques_licence_statuses');
      if (statusRes.error) {
        if (!isSignatureMissingError(statusRes.error)) {
          return { ok: false };
        }
      } else if (Array.isArray(statusRes.data)) {
        const rows = statusRes.data as BoutiqueLicenceStatus[];
        const activeCompanyRow = rows.find(
          (r) => r.licence_scope === 'entreprise' && Boolean(r.is_active) && Boolean(r.date_fin),
        );
        if (activeCompanyRow && activeCompanyRow.date_fin) {
          return {
            ok: true,
            licence: {
              statut: activeCompanyRow.statut === 'demo' ? 'demo' : 'active',
              date_fin: activeCompanyRow.date_fin,
              type_licence: activeCompanyRow.type_licence || 'annuelle',
              boutique_id: null,
              licence_scope: 'entreprise',
            },
          };
        }

        if (boutiqueId) {
          const matchingRow = rows.find(
            (r) => r.boutique_id === boutiqueId && Boolean(r.is_active) && Boolean(r.date_fin),
          );
          if (matchingRow && matchingRow.date_fin) {
            return {
              ok: true,
              licence: {
                statut: matchingRow.statut === 'demo' ? 'demo' : 'active',
                date_fin: matchingRow.date_fin,
                type_licence: matchingRow.type_licence || 'mensuelle',
                boutique_id: matchingRow.boutique_id,
                licence_scope: 'boutique',
              },
            };
          }
        } else {
          const defaultRow = rows.find((r) => r.is_default) ?? rows[0];
          if (defaultRow && Boolean(defaultRow.is_active) && defaultRow.date_fin) {
            return {
              ok: true,
              licence: {
                statut: defaultRow.statut === 'demo' ? 'demo' : 'active',
                date_fin: defaultRow.date_fin,
                type_licence: defaultRow.type_licence || 'mensuelle',
                boutique_id: defaultRow.licence_scope === 'entreprise' ? null : defaultRow.boutique_id,
                licence_scope: defaultRow.licence_scope === 'entreprise' ? 'entreprise' : 'boutique',
              },
            };
          }
        }
      }

      return { ok: true, licence: null };
    }

    // If function signature doesn't accept p_boutique_id yet (legacy DB), fall back to 0-arg call
    if (isSignatureMissingError(res.error)) {
      const legacyRes = await supabase.rpc('get_licence_status');
      if (legacyRes.error) return { ok: false };
      return { ok: true, licence: normalizeLicenceRpcRow(legacyRes.data) };
    }

    return { ok: false };
  } catch {
    return { ok: false };
  }
}

export async function fetchBoutiquesLicenceStatuses(
  fallbackBoutiques: Boutique[] = [],
): Promise<BoutiqueLicenceStatus[]> {
  try {
    const { data, error } = await supabase.rpc('get_boutiques_licence_statuses');
    if (!error && Array.isArray(data)) {
      return (data as BoutiqueLicenceStatus[]).map((row) => ({
        ...row,
        prix: row.prix != null ? Number(row.prix) : null,
        days_left: Number(row.days_left ?? 0),
        is_active: Boolean(row.is_active),
      }));
    }
  } catch {
    // Fallback below if migration has not been applied yet
  }

  // Graceful legacy fallback when DB has not yet applied per-boutique RPC
  let legacyLic: { statut: string; date_fin: string; type_licence: string } | null = null;
  try {
    const { data } = await supabase.rpc('get_licence_status');
    const row = Array.isArray(data) ? data[0] : data;
    if (row && row.date_fin) legacyLic = row;
  } catch {
    // ignore
  }

  const nowMs = Date.now();
  const daysLeft = legacyLic?.date_fin
    ? Math.ceil((new Date(legacyLic.date_fin).getTime() - nowMs) / (1000 * 60 * 60 * 24))
    : 0;
  const isActive = Boolean(legacyLic && daysLeft >= 0);

  return fallbackBoutiques.map((b) => ({
    boutique_id: b.id,
    boutique_nom: b.nom,
    ville: b.ville ?? null,
    is_default: b.is_default,
    licence_id: null,
    cle_licence: null,
    type_licence: (legacyLic?.type_licence as LicenceType) ?? null,
    statut: isActive ? (legacyLic?.type_licence === 'demo' ? 'demo' : 'active') : 'expired',
    date_debut: null,
    date_fin: legacyLic?.date_fin ?? null,
    prix: null,
    is_active: isActive,
    days_left: daysLeft,
    licence_scope: isActive ? 'entreprise' : 'none',
  }));
}

export async function fetchLicencePaiements(): Promise<LicencePaiementRecord[]> {
  try {
    const { data, error } = await supabase
      .from('licence_paiements')
      .select(
        'id, entreprise_id, tenant_id, boutique_ids, formule, duree_mois, tarif_mensuel, montant_total, devise, provider, operateur, telephone, transaction_ref, provider_transaction_id, payment_url, statut, paid_at, activated_at, created_at',
      )
      .order('created_at', { ascending: false })
      .limit(50);
    if (error || !Array.isArray(data)) return [];
    return (data as LicencePaiementRecord[]).map((p) => ({
      ...p,
      tarif_mensuel: Number(p.tarif_mensuel),
      montant_total: Number(p.montant_total),
    }));
  } catch {
    return [];
  }
}

export async function initiateGlobalMonnaiePayment(params: {
  boutiqueIds: string[];
  formule: BillingPlanId;
  operateur: GlobalMonnaieOperator;
  telephone: string;
}): Promise<InitiatePaymentResponse> {
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    return { error: 'Session expirée. Veuillez vous reconnecter.' };
  }

  const returnUrl =
    typeof window !== 'undefined' && window.location.origin.startsWith('http')
      ? window.location.origin
      : undefined;

  const { data, error } = await supabase.functions.invoke('global-monnaie-payment', {
    body: {
      action: 'initiate',
      boutique_ids: params.boutiqueIds,
      formule: params.formule,
      operateur: params.operateur,
      telephone: params.telephone,
      return_url: returnUrl,
    },
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (error) {
    // Try to extract detailed server JSON message from FunctionsHttpError
    const errAny = error as { context?: Response; message?: string };
    if (errAny.context && typeof errAny.context.json === 'function') {
      try {
        const body = (await errAny.context.json()) as { error?: string };
        if (body?.error) return { error: body.error };
      } catch {
        // ignore JSON parse errors
      }
    }
    return {
      error:
        errAny.message ||
        'Impossible de contacter le service de paiement Global Monnaie. Vérifiez que la fonction Supabase est déployée.',
    };
  }

  return (data as InitiatePaymentResponse) ?? { error: 'Réponse invalide du serveur de paiement.' };
}

export async function verifyGlobalMonnaiePayment(params: {
  paymentId?: string;
  transactionRef?: string;
}): Promise<VerifyPaymentResponse> {
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    return { error: 'Session expirée.' };
  }

  const { data, error } = await supabase.functions.invoke('global-monnaie-payment', {
    body: {
      action: 'verify',
      payment_id: params.paymentId,
      transaction_ref: params.transactionRef,
    },
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (error) {
    return { error: error.message || 'Erreur lors de la vérification du paiement.' };
  }

  return (data as VerifyPaymentResponse) ?? { paid: false };
}

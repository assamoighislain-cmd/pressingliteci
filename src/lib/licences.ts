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

/**
 * Fetches the active licence for a specific boutique via `get_licence_status(p_boutique_id)`.
 * Falls back gracefully to legacy 0-arg `get_licence_status()` if the new migration is not yet applied.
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
      const rows = res.data as ActiveLicenceInfo[] | null;
      return { ok: true, licence: rows && rows.length > 0 ? rows[0] : null };
    }
    // If function signature doesn't accept p_boutique_id yet (legacy DB), fall back to 0-arg call
    const msg = (res.error.message || '').toLowerCase();
    if (msg.includes('function') || msg.includes('p_boutique_id') || res.error.code === 'PGRST202') {
      const legacyRes = await supabase.rpc('get_licence_status');
      if (legacyRes.error) return { ok: false };
      const rows = legacyRes.data as ActiveLicenceInfo[] | null;
      return { ok: true, licence: rows && rows.length > 0 ? rows[0] : null };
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

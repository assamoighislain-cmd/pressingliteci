import { useEffect, useState, useCallback, useRef } from 'react';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { supabase } from '@/lib/supabase';
import { notifyRealtimeMutation } from '@/lib/realtimeSync';
import {
  GLOBAL_MONNAIE_OPERATORS,
  LICENCE_PLANS,
  computeLicenceTotalXof,
  fetchBoutiquesLicenceStatuses,
  fetchLicencePaiements,
  formatLicenceTypeLabel,
  getLicenceTypeBadgeClasses,
  initiateGlobalMonnaiePayment,
  isSafeExternalPaymentUrl,
  verifyGlobalMonnaiePayment,
  type BillingPlanId,
  type BoutiqueLicenceStatus,
  type GlobalMonnaieOperator,
  type LicencePaiementRecord,
} from '@/lib/licences';
import type { Boutique } from '@/types';
import {
  Store,
  KeyRound,
  Smartphone,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Loader2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  CreditCard,
  LogOut,
  Check,
  Calendar,
  Info,
  Sparkles,
} from 'lucide-react';

interface LicencePaymentPanelProps {
  /** 'page' renders inside the normal Layout; 'blocking' renders the full-screen paywall for an expired boutique */
  mode?: 'page' | 'blocking';
  /** Optional boutique id to pre-select for renewal */
  preselectedBoutiqueId?: string | null;
  /** Called immediately after payment confirms & licences are automatically activated */
  onActivated?: () => void;
  /** Optional callback to switch boutique when another boutique is still active */
  onSwitchBoutique?: (boutique: Boutique) => void;
}

interface ActiveCheckout {
  paymentId: string;
  transactionRef: string;
  montantTotal: number;
  paymentUrl: string | null;
  ussdInstruction: string | null;
  gatewayConfigured: boolean;
  message: string | null;
  statut: 'pending' | 'paid' | 'failed';
}

export default function LicencePaymentPanel({
  mode = 'page',
  preselectedBoutiqueId = null,
  onActivated,
  onSwitchBoutique,
}: LicencePaymentPanelProps) {
  const { boutiques, currentBoutique, setBoutique, signOut, tenantId } = useAuth();
  const { lang } = useI18n();

  const [statuses, setStatuses] = useState<BoutiqueLicenceStatus[]>([]);
  const [paiements, setPaiements] = useState<LicencePaiementRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedBoutiqueIds, setSelectedBoutiqueIds] = useState<string[]>([]);
  const [selectedPlan, setSelectedPlan] = useState<BillingPlanId>('mensuelle');
  const [operateur, setOperateur] = useState<GlobalMonnaieOperator>('global_monnaie');
  const [telephone, setTelephone] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkout, setCheckout] = useState<ActiveCheckout | null>(null);
  const [justActivated, setJustActivated] = useState(false);
  const [autoUnlocking, setAutoUnlocking] = useState(false);

  const pollTimerRef = useRef<number | null>(null);
  const onActivatedRef = useRef(onActivated);
  onActivatedRef.current = onActivated;
  const autoUnlockedRef = useRef(false);

  const loadData = useCallback(async () => {
    const [nextStatuses, nextPaiements] = await Promise.all([
      fetchBoutiquesLicenceStatuses(boutiques),
      fetchLicencePaiements(),
    ]);
    setStatuses(nextStatuses);
    setPaiements(nextPaiements);

    if (mode === 'blocking') {
      const targetId = preselectedBoutiqueId ?? currentBoutique?.id ?? null;
      const hasActiveCompany = nextStatuses.some(
        (s) => s.licence_scope === 'entreprise' && s.is_active,
      );
      const targetIsActive = Boolean(
        targetId && nextStatuses.some((s) => s.boutique_id === targetId && s.is_active),
      );
      if (hasActiveCompany || targetIsActive) {
        setAutoUnlocking(true);
        setLoading(false);
        if (!autoUnlockedRef.current) {
          autoUnlockedRef.current = true;
          onActivatedRef.current?.();
        }
        return;
      }
      autoUnlockedRef.current = false;
      setAutoUnlocking(false);
    }

    setLoading(false);

    // Pre-select target boutique if nothing selected yet
    setSelectedBoutiqueIds((prev) => {
      if (prev.length > 0) return prev;
      if (preselectedBoutiqueId && nextStatuses.some((s) => s.boutique_id === preselectedBoutiqueId)) {
        return [preselectedBoutiqueId];
      }
      if (currentBoutique?.id && nextStatuses.some((s) => s.boutique_id === currentBoutique.id)) {
        return [currentBoutique.id];
      }
      const expiredIds = nextStatuses.filter((s) => !s.is_active).map((s) => s.boutique_id);
      if (expiredIds.length > 0) return expiredIds;
      return nextStatuses.length > 0 ? [nextStatuses[0].boutique_id] : [];
    });
  }, [boutiques, currentBoutique?.id, preselectedBoutiqueId, mode]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleActivationSuccess = useCallback(async () => {
    setJustActivated(true);
    setCheckout((prev) => (prev ? { ...prev, statut: 'paid' } : prev));
    notifyRealtimeMutation('licences', true);
    await loadData();
    if (onActivated) {
      onActivated();
    }
  }, [loadData, onActivated]);

  // Subscribe to Realtime updates on licences & licence_paiements for instant automatic unlock
  useEffect(() => {
    if (!tenantId) return;
    const channel = supabase
      .channel(`licence-auto-activate-${tenantId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'licence_paiements', filter: `tenant_id=eq.${tenantId}` },
        (payload) => {
          const row = payload.new as { statut?: string; id?: string } | undefined;
          if (row?.statut === 'paid') {
            void handleActivationSuccess();
          } else {
            void loadData();
          }
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'licences' },
        () => {
          void loadData();
          if (checkout?.statut === 'pending') {
            void checkCurrentCheckout(true);
          }
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, checkout?.paymentId, checkout?.statut]);

  const checkCurrentCheckout = useCallback(
    async (silent = false) => {
      if (!checkout || checkout.statut !== 'pending') return;
      if (!silent) setVerifying(true);
      try {
        const res = await verifyGlobalMonnaiePayment({
          paymentId: checkout.paymentId,
          transactionRef: checkout.transactionRef,
        });
        if (res.paid || res.activated) {
          await handleActivationSuccess();
        } else if (res.statut === 'failed' || res.statut === 'cancelled' || res.statut === 'expired') {
          setCheckout((prev) => (prev ? { ...prev, statut: 'failed' } : prev));
          setError(
            lang === 'fr'
              ? 'Le paiement Global Monnaie a échoué ou a été annulé. Vous pouvez réessayer.'
              : 'Global Monnaie payment failed or was cancelled. Please try again.',
          );
        }
      } finally {
        if (!silent) setVerifying(false);
      }
    },
    [checkout, handleActivationSuccess, lang],
  );

  // Automatic status polling every 4 seconds while a Global Monnaie checkout is pending
  useEffect(() => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (checkout && checkout.statut === 'pending' && checkout.gatewayConfigured) {
      pollTimerRef.current = window.setInterval(() => {
        void checkCurrentCheckout(true);
      }, 4000);
    }
    return () => {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [checkout, checkCurrentCheckout]);

  function toggleBoutique(id: string) {
    setSelectedBoutiqueIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function selectAllBoutiques() {
    setSelectedBoutiqueIds(statuses.map((s) => s.boutique_id));
  }

  const totalAmount = computeLicenceTotalXof(selectedPlan, selectedBoutiqueIds.length);
  const currentPlanObj = LICENCE_PLANS.find((p) => p.id === selectedPlan) ?? LICENCE_PLANS[0];
  const activeCompanyLicence =
    statuses.find((s) => s.licence_scope === 'entreprise' && s.is_active) ?? null;

  const activeOtherBoutiques = boutiques.filter((b) => {
    if (b.id === currentBoutique?.id) return false;
    const st = statuses.find((s) => s.boutique_id === b.id);
    return Boolean(st?.is_active);
  });

  async function handleSubmitPayment(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setJustActivated(false);

    if (selectedBoutiqueIds.length === 0) {
      setError(
        lang === 'fr'
          ? 'Veuillez sélectionner au moins une boutique à renouveler.'
          : 'Please select at least one boutique to renew.',
      );
      return;
    }

    const cleanDigits = telephone.replace(/\D/g, '');
    if (cleanDigits.length < 8) {
      setError(
        lang === 'fr'
          ? 'Veuillez saisir un numéro Global Monnaie / Mobile Money valide (au moins 8 chiffres).'
          : 'Please enter a valid Global Monnaie / Mobile Money phone number (at least 8 digits).',
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await initiateGlobalMonnaiePayment({
        boutiqueIds: selectedBoutiqueIds,
        formule: selectedPlan,
        operateur,
        telephone: telephone.trim(),
      });

      if (res.error) {
        setError(res.error);
        return;
      }

      if (res.paid || res.activated) {
        await handleActivationSuccess();
        return;
      }

      setCheckout({
        paymentId: res.payment_id || '',
        transactionRef: res.transaction_ref || '',
        montantTotal: Number(res.montant_total ?? totalAmount),
        paymentUrl: isSafeExternalPaymentUrl(res.payment_url) ? (res.payment_url ?? null) : null,
        ussdInstruction: res.ussd_instruction ?? null,
        gatewayConfigured: res.gateway_configured !== false,
        message: res.message ?? null,
        statut: 'pending',
      });
      await loadData();
    } finally {
      setSubmitting(false);
    }
  }

  function formatDateFr(iso: string | null): string {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-US', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }

  const boutiqueNameById = new Map(statuses.map((s) => [s.boutique_id, s.boutique_nom]));

  if (mode === 'blocking' && (loading || autoUnlocking || activeCompanyLicence)) {
    const showActiveCompany = Boolean(activeCompanyLicence || autoUnlocking);
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-8">
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center space-y-4">
          {showActiveCompany ? (
            <>
              <div className="w-12 h-12 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center mx-auto">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-lg font-bold text-slate-900">
                  {activeCompanyLicence
                    ? lang === 'fr'
                      ? 'Licence Entreprise active'
                      : 'Active Company License'
                    : lang === 'fr'
                      ? 'Licence d’exploitation active'
                      : 'Active Operating License'}
                </h1>
                <p className="text-sm text-slate-500">
                  {lang === 'fr'
                    ? 'Ouverture automatique de votre espace en cours…'
                    : 'Opening your workspace automatically…'}
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-2">
                <Loader2 className="w-4 h-4 text-indigo-600 animate-spin" />
                <button
                  type="button"
                  onClick={() => onActivatedRef.current?.()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold transition-colors"
                >
                  {lang === 'fr' ? 'Accéder à mon espace' : 'Open workspace'}
                </button>
              </div>
            </>
          ) : (
            <>
              <Loader2 className="w-7 h-7 text-sky-500 animate-spin mx-auto" />
              <div className="space-y-1">
                <h1 className="text-base font-semibold text-slate-900">
                  {lang === 'fr'
                    ? 'Vérification de votre licence…'
                    : 'Checking your license…'}
                </h1>
                <p className="text-xs text-slate-500">
                  {lang === 'fr'
                    ? 'Merci de patienter un instant.'
                    : 'Please wait a moment.'}
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  const content = (
    <div className="space-y-6">
      {/* Header / Blocking Banner */}
      {mode === 'blocking' ? (
        <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-sky-950 rounded-2xl p-6 text-white shadow-lg">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-xl bg-amber-400/20 border border-amber-300/30 flex items-center justify-center flex-shrink-0">
                <KeyRound className="w-6 h-6 text-amber-300" />
              </div>
              <div>
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {lang === 'fr' ? 'Licence d’exploitation requise' : 'Operating license required'}
                </span>
                <h1 className="text-xl sm:text-2xl font-bold mt-1">
                  {currentBoutique
                    ? lang === 'fr'
                      ? `Renouvelez la licence de « ${currentBoutique.nom} »`
                      : `Renew the license for "${currentBoutique.nom}"`
                    : lang === 'fr'
                      ? 'Renouvelez votre licence d’exploitation'
                      : 'Renew your operating license'}
                </h1>
                <p className="text-sm text-slate-300 mt-1 max-w-2xl">
                  {lang === 'fr'
                    ? 'Forfait par boutique : 10 000 FCFA / mois, 50 000 FCFA / semestre ou 100 000 FCFA / an. Payez directement par Global Monnaie pour activer automatiquement votre licence et reprendre immédiatement votre activité.'
                    : 'Rate per boutique: 10,000 FCFA / month, 50,000 FCFA / 6 months, or 100,000 FCFA / year. Pay directly via Global Monnaie to activate your license automatically.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void signOut()}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white transition-colors self-start sm:self-center flex-shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              {lang === 'fr' ? 'Se déconnecter' : 'Log out'}
            </button>
          </div>

          {activeOtherBoutiques.length > 0 && (
            <div className="mt-4 pt-4 border-t border-white/10 flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-300">
                {lang === 'fr'
                  ? 'Ou basculer vers une autre boutique déjà active :'
                  : 'Or switch to another active boutique:'}
              </span>
              {activeOtherBoutiques.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => {
                    if (onSwitchBoutique) onSwitchBoutique(b);
                    else setBoutique(b);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 text-xs font-medium text-emerald-100 transition-colors"
                >
                  <Store className="w-3.5 h-3.5" />
                  {b.nom}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">
              {lang === 'fr' ? 'Licences d’exploitation & Paiement' : 'Operating Licenses & Payment'}
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              {lang === 'fr'
                ? '10 000 FCFA / mois · 50 000 FCFA / semestre · 100 000 FCFA / an par boutique — règlement Global Monnaie avec activation automatique.'
                : '10,000 FCFA / month · 50,000 FCFA / 6 months · 100,000 FCFA / year per boutique — pay via Global Monnaie with automatic activation.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 transition-colors self-start"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {lang === 'fr' ? 'Actualiser' : 'Refresh'}
          </button>
        </div>
      )}

      {/* Active Company-Wide Licence Priority Banner */}
      {activeCompanyLicence && (
        <div className="rounded-2xl bg-indigo-50 border border-indigo-200 p-4 sm:p-5 flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-indigo-100 text-indigo-600 flex items-center justify-center flex-shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm sm:text-base font-bold text-indigo-950">
              {lang === 'fr'
                ? 'Licence d’exploitation Entreprise active (prioritaire)'
                : 'Active Company-Wide Operating License (Priority)'}
            </h2>
            <p className="text-xs sm:text-sm text-indigo-800 mt-1">
              {lang === 'fr'
                ? `Votre entreprise bénéficie d’une licence ${formatLicenceTypeLabel(activeCompanyLicence.type_licence, 'fr').toLowerCase()} valide jusqu’au ${formatDateFr(activeCompanyLicence.date_fin)} (${activeCompanyLicence.days_left}j restants). Elle prime sur les licences individuelles et couvre automatiquement toutes vos boutiques.`
                : `Your company has an active ${formatLicenceTypeLabel(activeCompanyLicence.type_licence, 'en').toLowerCase()} license valid until ${formatDateFr(activeCompanyLicence.date_fin)} (${activeCompanyLicence.days_left}d left). It takes precedence over individual boutique licenses and covers all your boutiques.`}
            </p>
          </div>
        </div>
      )}

      {/* Automatic Activation Success Banner */}
      {justActivated && (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-5 flex items-start gap-4">
          <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-600 flex items-center justify-center flex-shrink-0">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div className="flex-1">
            <h2 className="text-base font-bold text-emerald-900">
              {lang === 'fr'
                ? 'Paiement confirmé — Licence activée automatiquement !'
                : 'Payment confirmed — License activated automatically!'}
            </h2>
            <p className="text-sm text-emerald-700 mt-1">
              {lang === 'fr'
                ? 'Votre boutique est immédiatement débloquée et prête à l’exploitation.'
                : 'Your boutique is immediately unlocked and ready for use.'}
            </p>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="w-6 h-6 text-sky-500 animate-spin" />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left column: Boutiques & Plan Selection */}
          <div className="lg:col-span-7 space-y-5">
            {/* Step 1: Select Boutiques */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="w-6 h-6 rounded-full bg-sky-100 text-sky-700 text-xs font-bold flex items-center justify-center">
                    1
                  </span>
                  <h2 className="text-base font-semibold text-slate-900">
                    {lang === 'fr' ? 'Sélectionnez les boutiques' : 'Select boutiques'}
                  </h2>
                </div>
                {statuses.length > 1 && (
                  <button
                    type="button"
                    onClick={selectAllBoutiques}
                    className="text-xs font-medium text-sky-600 hover:text-sky-700"
                  >
                    {lang === 'fr' ? 'Tout sélectionner' : 'Select all'}
                  </button>
                )}
              </div>

              <div className="space-y-2.5">
                {statuses.map((st) => {
                  const checked = selectedBoutiqueIds.includes(st.boutique_id);
                  const isExpiringSoon = st.is_active && st.days_left <= 7;
                  return (
                    <button
                      key={st.boutique_id}
                      type="button"
                      onClick={() => toggleBoutique(st.boutique_id)}
                      className={`w-full text-left rounded-xl border p-4 transition-all flex items-center justify-between gap-3 ${
                        checked
                          ? 'border-sky-500 bg-sky-50/60 ring-1 ring-sky-200'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center flex-shrink-0 transition-colors ${
                            checked
                              ? 'bg-sky-500 border-sky-500 text-white'
                              : 'bg-white border-slate-300'
                          }`}
                        >
                          {checked && <Check className="w-3.5 h-3.5" />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-sm text-slate-900 truncate">
                              {st.boutique_nom}
                            </span>
                            {st.is_default && (
                              <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-medium text-slate-600">
                                {lang === 'fr' ? 'Principale' : 'Primary'}
                              </span>
                            )}
                            {st.licence_scope === 'entreprise' && st.is_active && (
                              <span className="px-2 py-0.5 rounded bg-indigo-100 border border-indigo-200 text-[10px] font-semibold text-indigo-700">
                                {lang === 'fr' ? 'Licence entreprise (prioritaire)' : 'Company license (priority)'}
                              </span>
                            )}
                            {st.type_licence && (
                              <span
                                className={`px-2 py-0.5 rounded border text-[10px] font-medium ${getLicenceTypeBadgeClasses(st.type_licence)}`}
                              >
                                {formatLicenceTypeLabel(st.type_licence, lang)}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 mt-1 text-xs text-slate-500 flex-wrap">
                            {st.is_active ? (
                              <span
                                className={`inline-flex items-center gap-1 font-medium ${
                                  isExpiringSoon ? 'text-amber-600' : 'text-emerald-600'
                                }`}
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {lang === 'fr'
                                  ? `Active jusqu’au ${formatDateFr(st.date_fin)} (${st.days_left}j)`
                                  : `Active until ${formatDateFr(st.date_fin)} (${st.days_left}d)`}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-medium text-red-600">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                {st.date_fin
                                  ? lang === 'fr'
                                    ? `Expirée le ${formatDateFr(st.date_fin)}`
                                    : `Expired on ${formatDateFr(st.date_fin)}`
                                  : lang === 'fr'
                                    ? 'Aucune licence active'
                                    : 'No active license'}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="text-right flex-shrink-0">
                        <p className="text-xs font-bold text-slate-900">
                          {currentPlanObj.pricePerBoutique.toLocaleString('fr-FR')} FCFA
                        </p>
                        <p className="text-[11px] text-slate-400">
                          / {lang === 'fr' ? currentPlanObj.durationFr : currentPlanObj.durationEn}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 2: Choose Billing Period */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-center gap-2.5">
                <span className="w-6 h-6 rounded-full bg-sky-100 text-sky-700 text-xs font-bold flex items-center justify-center">
                  2
                </span>
                <h2 className="text-base font-semibold text-slate-900">
                  {lang === 'fr' ? 'Choisissez la périodicité' : 'Choose billing period'}
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {LICENCE_PLANS.map((plan) => {
                  const active = selectedPlan === plan.id;
                  return (
                    <button
                      key={plan.id}
                      type="button"
                      onClick={() => setSelectedPlan(plan.id)}
                      className={`relative text-left rounded-xl border p-4 transition-all ${
                        active
                          ? 'border-sky-500 bg-sky-50/70 ring-1 ring-sky-200'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      {(plan.badgeFr || plan.badgeEn) && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-600 text-[10px] font-semibold text-white mb-2">
                          <Sparkles className="w-2.5 h-2.5" />
                          {lang === 'fr' ? plan.badgeFr : plan.badgeEn}
                        </span>
                      )}
                      <p className="text-sm font-bold text-slate-900">
                        {lang === 'fr' ? plan.labelFr : plan.labelEn}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {lang === 'fr' ? plan.durationFr : plan.durationEn}
                      </p>
                      <p className="text-lg font-extrabold text-sky-700 mt-2.5">
                        {plan.pricePerBoutique.toLocaleString('fr-FR')}{' '}
                        <span className="text-xs font-semibold text-slate-500">FCFA</span>
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {lang === 'fr' ? 'par boutique' : 'per boutique'}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right column: Global Monnaie Checkout */}
          <div className="lg:col-span-5 space-y-4">
            <form
              onSubmit={handleSubmitPayment}
              className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="w-6 h-6 rounded-full bg-emerald-100 text-emerald-700 text-xs font-bold flex items-center justify-center">
                    3
                  </span>
                  <h2 className="text-base font-semibold text-slate-900">
                    {lang === 'fr' ? 'Paiement Global Monnaie' : 'Global Monnaie Payment'}
                  </h2>
                </div>
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
              </div>

              {/* Operator selection */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">
                  {lang === 'fr' ? 'Canal Global Monnaie' : 'Global Monnaie channel'}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {GLOBAL_MONNAIE_OPERATORS.map((op) => {
                    const selected = operateur === op.id;
                    return (
                      <button
                        key={op.id}
                        type="button"
                        onClick={() => setOperateur(op.id)}
                        className={`px-3 py-2 rounded-lg border text-left transition-all ${
                          selected
                            ? 'border-emerald-500 bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <p className="text-xs font-semibold">{op.label}</p>
                        <p className="text-[10px] opacity-75 truncate">
                          {lang === 'fr' ? op.hintFr : op.hintEn}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Mobile Money phone number */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  {lang === 'fr'
                    ? 'Numéro de téléphone Global Monnaie / Mobile Money *'
                    : 'Global Monnaie / Mobile Money phone number *'}
                </label>
                <div className="relative">
                  <Smartphone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="tel"
                    required
                    value={telephone}
                    onChange={(e) => setTelephone(e.target.value)}
                    placeholder="+225 07 00 00 00 00"
                    className="w-full pl-10 pr-3 py-2.5 rounded-lg border border-slate-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-transparent"
                  />
                </div>
              </div>

              {/* Summary calculation */}
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>{lang === 'fr' ? 'Forfait / boutique' : 'Rate / boutique'}</span>
                  <span className="font-medium">
                    {currentPlanObj.pricePerBoutique.toLocaleString('fr-FR')} FCFA /{' '}
                    {lang === 'fr' ? currentPlanObj.durationFr : currentPlanObj.durationEn}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>{lang === 'fr' ? 'Formule' : 'Plan'}</span>
                  <span className="font-medium">
                    {lang === 'fr'
                      ? `${currentPlanObj.labelFr} (${currentPlanObj.durationFr})`
                      : `${currentPlanObj.labelEn} (${currentPlanObj.durationEn})`}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>{lang === 'fr' ? 'Boutiques sélectionnées' : 'Selected boutiques'}</span>
                  <span className="font-semibold text-slate-900">{selectedBoutiqueIds.length}</span>
                </div>
                <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900">
                    {lang === 'fr' ? 'Total à payer' : 'Total due'}
                  </span>
                  <span className="text-xl font-extrabold text-emerald-700">
                    {totalAmount.toLocaleString('fr-FR')} FCFA
                  </span>
                </div>
              </div>

              {error && (
                <div className="rounded-lg bg-red-50 border border-red-200 p-3 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-600 flex-shrink-0 mt-0.5" />
                  <p className="text-xs text-red-700">{error}</p>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || selectedBoutiqueIds.length === 0}
                className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CreditCard className="w-4 h-4" />
                )}
                {submitting
                  ? lang === 'fr'
                    ? 'Connexion à Global Monnaie…'
                    : 'Connecting to Global Monnaie…'
                  : lang === 'fr'
                    ? `Payer ${totalAmount.toLocaleString('fr-FR')} FCFA via Global Monnaie`
                    : `Pay ${totalAmount.toLocaleString('fr-FR')} FCFA via Global Monnaie`}
              </button>

              <p className="text-[11px] text-slate-400 text-center">
                {lang === 'fr'
                  ? 'Activation automatique et immédiate dès confirmation du paiement Global Monnaie.'
                  : 'Automatic and immediate activation upon Global Monnaie payment confirmation.'}
              </p>
            </form>

            {/* Active Checkout Tracker */}
            {checkout && checkout.statut === 'pending' && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 space-y-3">
                <div className="flex items-start gap-3">
                  <Clock className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-bold text-amber-900">
                      {checkout.gatewayConfigured
                        ? lang === 'fr'
                          ? 'En attente de confirmation Global Monnaie'
                          : 'Waiting for Global Monnaie confirmation'
                        : lang === 'fr'
                          ? 'Demande enregistrée (Passerelle à finaliser)'
                          : 'Request recorded (Gateway setup required)'}
                    </h3>
                    <p className="text-xs text-amber-800 mt-1">
                      {lang === 'fr' ? 'Référence :' : 'Reference:'}{' '}
                      <code className="font-mono font-semibold">{checkout.transactionRef}</code> ·{' '}
                      <strong>{checkout.montantTotal.toLocaleString('fr-FR')} FCFA</strong>
                    </p>
                    {checkout.ussdInstruction && (
                      <p className="text-xs text-amber-900 mt-2 bg-white/80 rounded-lg p-2.5 border border-amber-200">
                        {checkout.ussdInstruction}
                      </p>
                    )}
                    {!checkout.gatewayConfigured && checkout.message && (
                      <div className="mt-2 bg-white/90 rounded-lg p-3 border border-amber-200 text-xs text-slate-700 flex items-start gap-2">
                        <Info className="w-4 h-4 text-sky-600 flex-shrink-0 mt-0.5" />
                        <span>{checkout.message}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  {checkout.paymentUrl && (
                    <a
                      href={checkout.paymentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      {lang === 'fr' ? 'Finaliser sur Global Monnaie' : 'Complete on Global Monnaie'}
                    </a>
                  )}
                  <button
                    type="button"
                    disabled={verifying}
                    onClick={() => void checkCurrentCheckout(false)}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-semibold hover:bg-amber-100 transition-colors disabled:opacity-50"
                  >
                    {verifying ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    {lang === 'fr' ? 'Vérifier le paiement' : 'Verify payment'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Payment History (in full page mode) */}
      {mode === 'page' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-slate-400" />
              <h2 className="text-sm font-semibold text-slate-900">
                {lang === 'fr' ? 'Historique des paiements Global Monnaie' : 'Global Monnaie payment history'}
              </h2>
            </div>
            <span className="text-xs text-slate-400">{paiements.length}</span>
          </div>

          {paiements.length === 0 ? (
            <div className="py-10 text-center">
              <CreditCard className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm text-slate-400">
                {lang === 'fr'
                  ? 'Aucun paiement Global Monnaie enregistré pour le moment.'
                  : 'No Global Monnaie payments recorded yet.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-100 text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">{lang === 'fr' ? 'Date' : 'Date'}</th>
                    <th className="px-4 py-3 font-medium">{lang === 'fr' ? 'Référence' : 'Reference'}</th>
                    <th className="px-4 py-3 font-medium">{lang === 'fr' ? 'Boutique(s)' : 'Boutique(s)'}</th>
                    <th className="px-4 py-3 font-medium">{lang === 'fr' ? 'Formule' : 'Plan'}</th>
                    <th className="px-4 py-3 font-medium">{lang === 'fr' ? 'Montant' : 'Amount'}</th>
                    <th className="px-4 py-3 font-medium">{lang === 'fr' ? 'Statut' : 'Status'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paiements.map((p) => {
                    const names = (p.boutique_ids || [])
                      .map((id) => boutiqueNameById.get(id) || 'Boutique')
                      .join(', ');
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/60">
                        <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                          {formatDateFr(p.created_at)}
                        </td>
                        <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                          {p.transaction_ref}
                        </td>
                        <td className="px-4 py-3 text-slate-700 max-w-[200px] truncate" title={names}>
                          {names || `${p.boutique_ids?.length ?? 1} boutique(s)`}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded border text-[11px] font-medium ${getLicenceTypeBadgeClasses(p.formule)}`}
                          >
                            {formatLicenceTypeLabel(p.formule, lang)}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">
                          {p.montant_total.toLocaleString('fr-FR')} FCFA
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {p.statut === 'paid' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-medium">
                              <CheckCircle2 className="w-3 h-3" />
                              {lang === 'fr' ? 'Payé & Activé' : 'Paid & Active'}
                            </span>
                          ) : p.statut === 'pending' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-700 font-medium">
                              <Clock className="w-3 h-3" />
                              {lang === 'fr' ? 'En attente' : 'Pending'}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-50 border border-red-200 text-red-700 font-medium">
                              <AlertTriangle className="w-3 h-3" />
                              {lang === 'fr' ? 'Échoué' : 'Failed'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );

  if (mode === 'blocking') {
    return (
      <div className="min-h-screen bg-slate-50 py-8 px-4">
        <div className="max-w-5xl mx-auto">{content}</div>
      </div>
    );
  }

  return content;
}

import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { useOfflineStatus } from '@/hooks/useOfflineStatus';
import { useRealtimeSync } from '@/hooks/useRealtimeSync';
import { usePushNotifications, playApprovalSound, notifyCompanyDemoLicencePush } from '@/hooks/usePushNotifications';
import { notifyRealtimeMutation } from '@/lib/realtimeSync';
import { buildWhatsAppUrl, type LicenceType } from '@/types';
import {
  BOUTIQUE_MONTHLY_PRICE_XOF,
  formatLicenceTypeLabel,
  getLicenceTypeBadgeClasses,
  type LicencePaiementRecord,
} from '@/lib/licences';
import { createOrAttachCompanyMember, generateTemporaryPassword, adminResetMemberPassword, verifyMemberLogin, buildMemberPasswordResetSql, adminDeleteMemberAccount } from '@/lib/memberCreator';
import { Building2, UserPlus, Crown, Loader2, X, Check, Shield, Mail, Users, ChevronDown, ChevronRight, Trash2, UserCog, Pencil, Phone, User, KeyRound, Calendar, Plus, Ban, Copy, TrendingUp, AlertTriangle, Clock, BarChart3, UserCheck, Search, Filter, ArrowUpDown, MapPin, Navigation, Activity, ShoppingBag, Package, Store, DollarSign, ArrowDownUp, MessageCircle, Send, ExternalLink, BellRing, BellOff, Volume2, Truck, ArrowRightLeft, Lock, Eye, EyeOff, Sparkles, Calculator, Eraser, Star, RefreshCw, CreditCard, CheckCircle2 } from 'lucide-react';

type WhatsAppTemplateType = 'approval' | 'licence' | 'reminder' | 'custom';

interface Member {
  id: string;
  user_id: string;
  role: string;
  email: string;
  full_name: string | null;
  contact: string | null;
}

interface Licence {
  id: string;
  entreprise_id: number;
  boutique_id?: string | null;
  cle_licence: string;
  date_debut: string;
  date_fin: string;
  statut: 'active' | 'expired' | 'revoked' | 'demo';
  type_licence: LicenceType;
  duree_mois?: number | null;
  created_at: string;
  prix?: number | null;
}

interface SuperAdminBoutique {
  id: string;
  tenant_id: string;
  nom: string;
  adresse?: string | null;
  ville?: string | null;
  telephone?: string | null;
  email?: string | null;
  is_default: boolean;
  created_at?: string;
}

interface EntrepriseRow {
  id: number;
  nom: string;
  user_id: string;
  email: string;
  statut: 'active' | 'demo' | 'suspended' | 'pending';
  members: Member[];
  licences: Licence[];
  boutiques: SuperAdminBoutique[];
  created_at?: string;
  latitude?: number | null;
  longitude?: number | null;
  adresse?: string | null;
  ville?: string | null;
  telephone?: string | null;
}

interface UsageStats {
  entreprise_id: number;
  ent_nom: string;
  ent_statut: string;
  total_clients: number;
  total_depots: number;
  depots_commande: number;
  depots_en_cours: number;
  depots_collecte: number;
  depots_retire: number;
  total_articles: number;
  total_boutiques: number;
  total_revenue: number;
  last_activity: string;
}

interface JoinRequest {
  id: string;
  tenant_id: string;
  user_id: string;
  user_email: string;
  full_name: string | null;
  contact: string | null;
  requested_role: string;
  status: string;
  created_at: string;
  entreprise_nom: string;
}

const ROLE_COLORS: Record<string, string> = {
  admin: 'bg-amber-100 text-amber-700 border-amber-200',
  gerant: 'bg-sky-100 text-sky-700 border-sky-200',
  comptable: 'bg-emerald-100 text-emerald-700 border-emerald-200',
  associe: 'bg-indigo-100 text-indigo-700 border-indigo-200',
  commercial: 'bg-slate-100 text-slate-600 border-slate-200',
  collecteur: 'bg-orange-100 text-orange-700 border-orange-200',
};

const ROLE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  admin: Crown,
  gerant: Shield,
  comptable: Calculator,
  associe: Eye,
  commercial: UserCog,
  collecteur: Truck,
};

export default function SuperAdminPage() {
  const { isSuperAdmin, user } = useAuth();
  const { t, lang } = useI18n();
  const { isOnline } = useOfflineStatus();
  const pushStatus = usePushNotifications();

  const ROLE_LABELS: Record<string, string> = {
    admin: lang === 'fr' ? 'Administrateur' : 'Administrator',
    gerant: lang === 'fr' ? 'Gérant' : 'Manager',
    comptable: lang === 'fr' ? 'Comptable' : 'Accountant',
    associe: lang === 'fr' ? 'Associé (Consultation)' : 'Partner (Read-only)',
    commercial: lang === 'fr' ? 'Commercial' : 'Sales',
    collecteur: lang === 'fr' ? 'Collecteur' : 'Collector',
  };
  const [entreprises, setEntreprises] = useState<EntrepriseRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [showCreateEntreprise, setShowCreateEntreprise] = useState(false);
  const [showAddMember, setShowAddMember] = useState<number | null>(null);
  const [adminEmail, setAdminEmail] = useState('');
  const [entrepriseNom, setEntrepriseNom] = useState('');
  const [memberMode, setMemberMode] = useState<'create' | 'attach'>('create');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberPassword, setMemberPassword] = useState('');
  const [showMemberPassword, setShowMemberPassword] = useState(false);
  const [memberFullName, setMemberFullName] = useState('');
  const [memberContact, setMemberContact] = useState('');
  const [memberRole, setMemberRole] = useState('commercial');
  const [createdMemberCreds, setCreatedMemberCreds] = useState<{
    entrepriseNom: string;
    email: string;
    password?: string;
    fullName?: string;
    contact?: string;
    role: string;
    needsEmailConfirmation?: boolean;
    loginVerified?: boolean;
  } | null>(null);
  const [copiedMemberCreds, setCopiedMemberCreds] = useState(false);
  const [copiedMemberPwOnly, setCopiedMemberPwOnly] = useState(false);
  const [resetPwMember, setResetPwMember] = useState<{ member: Member; entrepriseNom: string } | null>(null);
  const [resetPwValue, setResetPwValue] = useState('');
  const [resetPwMissingRpc, setResetPwMissingRpc] = useState(false);
  const [copiedResetSql, setCopiedResetSql] = useState(false);
  const [testingMemberLogin, setTestingMemberLogin] = useState(false);
  const [memberLoginTestResult, setMemberLoginTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [editMember, setEditMember] = useState<Member | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editContact, setEditContact] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [transferMember, setTransferMember] = useState<{ member: Member; fromEntreprise: EntrepriseRow } | null>(null);
  const [transferTargetEntId, setTransferTargetEntId] = useState('');
  const [transferRole, setTransferRole] = useState('commercial');
  const [deleteEmptySourceEnt, setDeleteEmptySourceEnt] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [purgeSalesFallback, setPurgeSalesFallback] = useState<{
    entrepriseId: number;
    nom: string;
    sql: string;
  } | null>(null);
  const [copiedPurgeSql, setCopiedPurgeSql] = useState(false);
  const [createBoutiqueFor, setCreateBoutiqueFor] = useState<EntrepriseRow | null>(null);
  const [newBoutiqueNom, setNewBoutiqueNom] = useState('');
  const [newBoutiqueVille, setNewBoutiqueVille] = useState('');
  const [newBoutiqueAdresse, setNewBoutiqueAdresse] = useState('');
  const [newBoutiqueTelephone, setNewBoutiqueTelephone] = useState('');
  const [newBoutiqueEmail, setNewBoutiqueEmail] = useState('');
  const [boutiqueMissingRpcSql, setBoutiqueMissingRpcSql] = useState<string | null>(null);
  const [copiedBoutiqueSql, setCopiedBoutiqueSql] = useState(false);
  const [showLicenceModal, setShowLicenceModal] = useState<number | null>(null);
  const [licenceType, setLicenceType] = useState<LicenceType>('mensuelle');
  const [licenceBoutiqueId, setLicenceBoutiqueId] = useState<string>('');
  const [licenceStart, setLicenceStart] = useState('');
  const [licenceEnd, setLicenceEnd] = useState('');
  const [generatingLicence, setGeneratingLicence] = useState(false);
  const [licencePrix, setLicencePrix] = useState(String(BOUTIQUE_MONTHLY_PRICE_XOF));
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [editLicence, setEditLicence] = useState<Licence | null>(null);
  const [editLicenceType, setEditLicenceType] = useState<LicenceType>('mensuelle');
  const [editLicenceBoutiqueId, setEditLicenceBoutiqueId] = useState<string>('');
  const [editLicenceStart, setEditLicenceStart] = useState('');
  const [editLicenceEnd, setEditLicenceEnd] = useState('');
  const [editLicencePrix, setEditLicencePrix] = useState('');
  const [editLicenceStatut, setEditLicenceStatut] = useState<'active' | 'expired' | 'revoked' | 'demo'>('active');
  const [savingLicenceEdit, setSavingLicenceEdit] = useState(false);
  const [licencePaiements, setLicencePaiements] = useState<LicencePaiementRecord[]>([]);
  const [activatingPaymentId, setActivatingPaymentId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'entreprises' | 'licences' | 'join_requests' | 'usage'>('entreprises');
  const [usageStats, setUsageStats] = useState<UsageStats[]>([]);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageSortBy, setUsageSortBy] = useState<'depots' | 'revenue' | 'clients' | 'articles' | 'activity' | 'name'>('depots');
  const [licenceFilter, setLicenceFilter] = useState<'all' | 'active' | 'expiring' | 'expired' | 'revoked' | 'demo'>('all');
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [statutFilter, setStatutFilter] = useState<'all' | 'active' | 'demo' | 'suspended' | 'pending'>('all');
  const [licenceFilterEnt, setLicenceFilterEnt] = useState<'all' | 'with_active' | 'demo' | 'expiring' | 'expired' | 'no_licence'>('all');
  const [sortBy, setSortBy] = useState<'name' | 'name_desc' | 'members' | 'licence_end'>('name');

  // Super Admin realtime approval sound alert & push test state
  const [newPendingAlert, setNewPendingAlert] = useState<{ id: number; nom: string } | null>(null);
  const [pushTestStatus, setPushTestStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [testingPush, setTestingPush] = useState(false);
  const knownPendingIdsRef = useRef<Set<number> | null>(null);

  // WhatsApp composer & approved companies broadcast state
  const [whatsAppTarget, setWhatsAppTarget] = useState<EntrepriseRow | null>(null);
  const [whatsAppPhone, setWhatsAppPhone] = useState('');
  const [whatsAppTemplate, setWhatsAppTemplate] = useState<WhatsAppTemplateType>('approval');
  const [whatsAppMessage, setWhatsAppMessage] = useState('');
  const [whatsAppJustApproved, setWhatsAppJustApproved] = useState(false);
  const [savingPhone, setSavingPhone] = useState(false);
  const [showApprovedWhatsAppModal, setShowApprovedWhatsAppModal] = useState(false);
  const [broadcastSearch, setBroadcastSearch] = useState('');
  const [broadcastTemplate, setBroadcastTemplate] = useState<WhatsAppTemplateType>('approval');
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [sentWhatsAppIds, setSentWhatsAppIds] = useState<number[]>([]);
  const [inlinePhones, setInlinePhones] = useState<Record<number, string>>({});

  const allLicences = entreprises.flatMap((e) =>
    e.licences.map((lic) => {
      const matchedBoutique = lic.boutique_id
        ? e.boutiques.find((b) => b.id === lic.boutique_id)
        : null;
      return {
        ...lic,
        entrepriseNom: e.nom,
        entrepriseEmail: e.email,
        boutiqueNom: matchedBoutique?.nom ?? null,
        isCompanyWide: !lic.boutique_id,
      };
    })
  );

  const now = new Date();
  const in30Days = new Date();
  in30Days.setDate(in30Days.getDate() + 30);

  const isLicenceActiveStatus = (s: string) => s === 'active' || s === 'demo';
  const activeLicences = allLicences.filter((l) => isLicenceActiveStatus(l.statut));
  const expiringLicences = activeLicences.filter((l) => new Date(l.date_fin) <= in30Days && new Date(l.date_fin) >= now);
  const expiredLicences = allLicences.filter((l) => l.statut === 'expired' || (isLicenceActiveStatus(l.statut) && new Date(l.date_fin) < now));
  const paidLicences = allLicences.filter((l) => l.type_licence !== 'demo');
  const demoLicences = allLicences.filter((l) => l.type_licence === 'demo' || l.statut === 'demo');
  const revokedLicences = allLicences.filter((l) => l.statut === 'revoked');

  const entreprisesWithoutActiveLicence = entreprises.filter((e) =>
    !e.licences.some((l) => isLicenceActiveStatus(l.statut) && new Date(l.date_fin) >= now)
  );

  const filteredEntreprises = (() => {
    const q = searchQuery.trim().toLowerCase();
    let list = entreprises.filter((e) => {
      if (q) {
        const inName = e.nom.toLowerCase().includes(q);
        const inEmail = e.email.toLowerCase().includes(q);
        const inPhone = (e.telephone ?? '').toLowerCase().includes(q);
        const inMembers = e.members.some((m) => (m.full_name?.toLowerCase().includes(q) || m.email.toLowerCase().includes(q) || (m.contact ?? '').toLowerCase().includes(q)));
        if (!inName && !inEmail && !inPhone && !inMembers) return false;
      }
      if (statutFilter !== 'all' && e.statut !== statutFilter) return false;
      if (licenceFilterEnt === 'with_active' && !e.licences.some((l) => isLicenceActiveStatus(l.statut) && new Date(l.date_fin) >= now)) return false;
      if (licenceFilterEnt === 'demo' && !e.licences.some((l) => l.type_licence === 'demo' || l.statut === 'demo')) return false;
      if (licenceFilterEnt === 'expiring' && !e.licences.some((l) => isLicenceActiveStatus(l.statut) && new Date(l.date_fin) <= in30Days && new Date(l.date_fin) >= now)) return false;
      if (licenceFilterEnt === 'expired' && !e.licences.some((l) => l.statut === 'expired' || (isLicenceActiveStatus(l.statut) && new Date(l.date_fin) < now))) return false;
      if (licenceFilterEnt === 'no_licence' && e.licences.some((l) => isLicenceActiveStatus(l.statut) && new Date(l.date_fin) >= now)) return false;
      return true;
    });
    list = [...list].sort((a, b) => {
      if (sortBy === 'name') return a.nom.localeCompare(b.nom);
      if (sortBy === 'name_desc') return b.nom.localeCompare(a.nom);
      if (sortBy === 'members') return b.members.length - a.members.length;
      if (sortBy === 'licence_end') {
        const aEnd = a.licences.filter((l) => isLicenceActiveStatus(l.statut)).map((l) => new Date(l.date_fin).getTime()).sort()[0] ?? Infinity;
        const bEnd = b.licences.filter((l) => isLicenceActiveStatus(l.statut)).map((l) => new Date(l.date_fin).getTime()).sort()[0] ?? Infinity;
        return aEnd - bEnd;
      }
      return 0;
    });
    return list;
  })();

  const filteredLicences = licenceFilter === 'all' ? allLicences
    : licenceFilter === 'active' ? activeLicences.filter((l) => new Date(l.date_fin) >= now)
    : licenceFilter === 'expiring' ? expiringLicences
    : licenceFilter === 'expired' ? expiredLicences
    : licenceFilter === 'revoked' ? revokedLicences
    : demoLicences;

  useEffect(() => {
    if (isSuperAdmin) {
      loadEntreprises();
      loadJoinRequests();
      loadLicencePaiements();
    }
  }, [isSuperAdmin]);

  useRealtimeSync(['entreprise', 'licences', 'join_requests', 'entreprise_members', 'boutiques'], () => {
    if (!isSuperAdmin || !isOnline) return;
    void loadEntreprises(true);
    void loadJoinRequests();
    void loadLicencePaiements();
  });

  // Dedicated realtime listener for newly created pending companies -> immediate audible approval alert
  useEffect(() => {
    if (!isSuperAdmin || !isOnline) return;
    const channel = supabase
      .channel('super-admin-new-entreprise-alerts')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'entreprise' },
        (payload) => {
          const created = payload.new as { id?: number; nom?: string; statut?: string } | null;
          if (!created?.id) return;
          if (created.statut === 'pending') {
            if (!knownPendingIdsRef.current) {
              knownPendingIdsRef.current = new Set([created.id]);
            } else if (!knownPendingIdsRef.current.has(created.id)) {
              knownPendingIdsRef.current.add(created.id);
              playApprovalSound();
              setNewPendingAlert({ id: created.id, nom: created.nom ?? 'Nouvelle entreprise' });
            }
          }
          void loadEntreprises(true);
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuperAdmin, isOnline]);

  useEffect(() => {
    if (isSuperAdmin && activeTab === 'usage' && usageStats.length === 0) {
      loadUsageStats();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuperAdmin, activeTab]);

  async function loadLicencePaiements() {
    try {
      const { data, error: pErr } = await supabase
        .from('licence_paiements')
        .select('id, entreprise_id, tenant_id, boutique_ids, formule, duree_mois, tarif_mensuel, montant_total, devise, provider, operateur, telephone, transaction_ref, provider_transaction_id, payment_url, statut, paid_at, activated_at, created_at')
        .order('created_at', { ascending: false })
        .limit(50);
      if (pErr || !Array.isArray(data)) return;
      setLicencePaiements(
        (data as LicencePaiementRecord[]).map((row) => ({
          ...row,
          tarif_mensuel: Number(row.tarif_mensuel),
          montant_total: Number(row.montant_total),
        })),
      );
    } catch {
      // Table may not exist before migration is applied
    }
  }

  async function handleSuperAdminActivatePayment(paymentId: string) {
    if (!isOnline) return;
    setActivatingPaymentId(paymentId);
    setError(null);
    setSuccess(null);
    try {
      const { error: rpcErr } = await supabase.rpc('activate_boutique_licences_from_payment', {
        p_payment_id: paymentId,
      });
      if (rpcErr) {
        setError(rpcErr.message);
      } else {
        notifyRealtimeMutation('licences', true);
        setSuccess(
          lang === 'fr'
            ? 'Paiement confirmé et licence(s) boutique activée(s) automatiquement.'
            : 'Payment confirmed and boutique license(s) activated automatically.',
        );
        await Promise.all([loadEntreprises(true), loadLicencePaiements()]);
      }
    } finally {
      setActivatingPaymentId(null);
    }
  }

  async function loadUsageStats() {
    setUsageLoading(true);
    setError(null);
    try {
      const { data, error: rpcError } = await supabase.rpc('get_entreprise_usage_stats');
      if (rpcError) {
        setError(rpcError.message);
        setUsageStats([]);
      } else {
        setUsageStats((data as UsageStats[]) ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Erreur lors du chargement des statistiques' : 'Error loading usage stats'));
    } finally {
      setUsageLoading(false);
    }
  }

  async function loadJoinRequests() {
    const { data, error } = await supabase
      .from('join_requests')
      .select('id, tenant_id, user_id, user_email, full_name, contact, requested_role, status, created_at')
      .eq('status', 'pending')
      .order('created_at', { ascending: false });

    if (error) {
      setJoinRequests([]);
      return;
    }

    const requests = data ?? [];
    const tenantIds = [...new Set(requests.map((r: { tenant_id: string }) => r.tenant_id))];
    const tenantMap: Record<string, string> = {};
    if (tenantIds.length > 0) {
      const { data: entrepisesData } = await supabase
        .from('entreprise')
        .select('user_id, nom')
        .in('user_id', tenantIds);
      for (const e of (entrepisesData as { user_id: string; nom: string }[]) ?? []) {
        tenantMap[e.user_id] = e.nom;
      }
    }

    setJoinRequests(
      requests.map((r: { id: string; tenant_id: string; user_id: string; user_email: string; full_name: string | null; contact: string | null; requested_role: string; status: string; created_at: string }) => ({
        ...r,
        entreprise_nom: tenantMap[r.tenant_id] ?? '—',
      })),
    );
  }

  async function loadEntreprises(silent = false) {
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    const { data, error } = await supabase.from('entreprise').select('*').order('nom');
    if (error) {
      if (!silent) {
        setError(error.message);
        setEntreprises([]);
        setLoading(false);
      }
      return;
    }

    const rows = data ?? [];
    const enriched: EntrepriseRow[] = await Promise.all(
      rows.map(async (e) => {
        const { data: membersData } = await supabase
          .from('entreprise_members')
          .select('id, user_id, role, full_name, contact')
          .eq('tenant_id', e.user_id)
          .order('created_at', { ascending: true });

        const memberRows = membersData ?? [];
        const userIds = memberRows.map((m: { user_id: string }) => m.user_id);
        let emailMap: Record<string, string> = {};
        if (userIds.length > 0) {
          const { data: emailData } = await supabase.rpc('get_member_emails', { user_ids: userIds });
          for (const em of (emailData as { user_id: string; email: string }[]) ?? []) {
            emailMap[em.user_id] = em.email;
          }
        }

        const members: Member[] = memberRows.map((m: { id: string; user_id: string; role: string; full_name: string | null; contact: string | null }) => ({
          id: m.id,
          user_id: m.user_id,
          role: m.role,
          full_name: m.full_name,
          contact: m.contact,
          email: emailMap[m.user_id] ?? '—',
        }));

        // Load licences for this entreprise
        const { data: licencesData } = await supabase
          .from('licences')
          .select('*')
          .eq('entreprise_id', e.id)
          .order('created_at', { ascending: false });

        // Load boutiques for this entreprise
        const { data: boutiquesData } = await supabase
          .from('boutiques')
          .select('id, tenant_id, nom, adresse, ville, telephone, is_default, created_at')
          .eq('tenant_id', e.user_id)
          .order('is_default', { ascending: false })
          .order('created_at', { ascending: true });

        return {
          ...e,
          email: emailMap[e.user_id] ?? '—',
          members,
          licences: (licencesData as Licence[]) ?? [],
          boutiques: (boutiquesData as SuperAdminBoutique[]) ?? [],
        };
      }),
    );

    const pendingRows = enriched.filter((e) => e.statut === 'pending');
    if (knownPendingIdsRef.current === null) {
      knownPendingIdsRef.current = new Set(pendingRows.map((e) => e.id));
    } else {
      const newlyPending = pendingRows.find((e) => !knownPendingIdsRef.current!.has(e.id));
      pendingRows.forEach((e) => knownPendingIdsRef.current!.add(e.id));
      if (newlyPending) {
        playApprovalSound();
        setNewPendingAlert({ id: newlyPending.id, nom: newlyPending.nom });
      }
    }

    setEntreprises(enriched);
    if (!silent) setLoading(false);
  }

  function addDaysIso(isoDate: string, days: number): string {
    const base = isoDate ? new Date(`${isoDate}T00:00:00`) : new Date();
    if (Number.isNaN(base.getTime())) {
      const fallback = new Date();
      fallback.setDate(fallback.getDate() + days);
      return fallback.toISOString().slice(0, 10);
    }
    base.setDate(base.getDate() + days);
    return base.toISOString().slice(0, 10);
  }

  function addMonthsIso(isoDate: string, months: number): string {
    const base = isoDate ? new Date(`${isoDate}T00:00:00`) : new Date();
    if (Number.isNaN(base.getTime())) {
      const fallback = new Date();
      fallback.setMonth(fallback.getMonth() + months);
      return fallback.toISOString().slice(0, 10);
    }
    base.setMonth(base.getMonth() + months);
    return base.toISOString().slice(0, 10);
  }

  function addYearsIso(isoDate: string, years: number): string {
    return addMonthsIso(isoDate, years * 12);
  }

  function computeLicenceEndForType(startIso: string, type: LicenceType): string {
    if (type === 'demo') return addDaysIso(startIso, 30);
    if (type === 'mensuelle') return addMonthsIso(startIso, 1);
    if (type === 'semestrielle') return addMonthsIso(startIso, 6);
    return addYearsIso(startIso, 1);
  }

  function defaultPriceForType(type: LicenceType): string {
    if (type === 'demo') return '0';
    if (type === 'mensuelle') return '10000';
    if (type === 'semestrielle') return '50000';
    return '100000';
  }

  function buildUniqueLicenceKey(type: LicenceType): string {
    const year = new Date().getFullYear();
    const bytes = new Uint8Array(4);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 4; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    return `${type === 'demo' ? 'DEMO' : 'PRS'}-${year}-${hex}`;
  }

  async function ensureDemo30DaysLicence(entrepriseId: number, normalizeNewTrial = false): Promise<void> {
    const today = new Date().toISOString().slice(0, 10);
    const in30 = addDaysIso(today, 30);

    const { data: existingList } = await supabase
      .from('licences')
      .select('id, type_licence, statut, date_debut, date_fin, prix')
      .eq('entreprise_id', entrepriseId);

    const existing = (existingList as Licence[] | null)?.[0];
    if (!existing) {
      await supabase.from('licences').insert({
        entreprise_id: entrepriseId,
        cle_licence: buildUniqueLicenceKey('demo'),
        date_debut: today,
        date_fin: in30,
        statut: 'active',
        type_licence: 'demo',
        prix: 0,
        created_by: user?.id ?? null,
      });
      notifyRealtimeMutation('licences', true);
      return;
    }

    if (normalizeNewTrial && existing.type_licence !== 'demo' && (existing.prix == null || Number(existing.prix) === 0)) {
      const diffDays = Math.round(
        (new Date(existing.date_fin).getTime() - new Date(existing.date_debut).getTime()) / (1000 * 60 * 60 * 24),
      );
      if (diffDays <= 35) {
        await supabase
          .from('licences')
          .update({ type_licence: 'demo', prix: 0 })
          .eq('id', existing.id);
        notifyRealtimeMutation('licences', true);
      }
    }
  }

  async function handleCreateEntreprise() {
    if (!isOnline) return;
    if (!adminEmail.trim() || !entrepriseNom.trim()) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    const trimmedNom = entrepriseNom.trim();
    const trimmedEmail = adminEmail.trim().toLowerCase();

    // Strictly prevent duplicate company creation
    const existingDuplicate = entreprises.find(
      (e) => e.nom.trim().toLowerCase() === trimmedNom.toLowerCase(),
    );
    if (existingDuplicate) {
      setSubmitting(false);
      setShowCreateEntreprise(false);
      setExpandedId(existingDuplicate.id);
      setError(
        lang === 'fr'
          ? `Doublon bloqué : l'entreprise « ${existingDuplicate.nom} » existe déjà. Dépliez sa fiche ci-dessous et cliquez sur « Créer / Ajouter un utilisateur » pour y rattacher ce membre.`
          : `Duplicate blocked: company "${existingDuplicate.nom}" already exists. Expand it below and click "Create / Add user" to attach this member.`,
      );
      return;
    }

    try {
      const { error } = await supabase.rpc('create_entreprise_admin', {
        admin_email: trimmedEmail,
        entreprise_nom: trimmedNom,
      });

      if (error) {
        setError(error.message);
      } else {
        // Ensure the newly created company immediately has an active 30-day Demo licence
        const { data: createdEnt } = await supabase
          .from('entreprise')
          .select('id, user_id')
          .eq('nom', trimmedNom)
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (createdEnt?.id) {
          await ensureDemo30DaysLicence(createdEnt.id as number, true);
          if (createdEnt.user_id) {
            const demoEndIso = addDaysIso(new Date().toISOString().slice(0, 10), 30);
            void notifyCompanyDemoLicencePush({
              tenantId: String(createdEnt.user_id),
              entrepriseNom: trimmedNom,
              dateFin: demoEndIso,
              lang,
              showLocalNotification: false,
            });
          }
        }

        setSuccess(
          lang === 'fr'
            ? `Entreprise créée : ${trimmedNom} (${trimmedEmail}) — Licence Démo 30 jours activée et notification Push envoyée`
            : `Company created: ${trimmedNom} (${trimmedEmail}) — 30-day Demo license activated and Push sent`,
        );
        setAdminEmail('');
        setEntrepriseNom('');
        setShowCreateEntreprise(false);
        await loadEntreprises();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Erreur lors de la création' : 'Error during creation'));
    } finally {
      setSubmitting(false);
    }
  }

  function openAddMemberModal(entId: number) {
    setShowAddMember(entId);
    setMemberMode('create');
    setMemberEmail('');
    setMemberFullName('');
    setMemberContact('');
    setMemberPassword(generateTemporaryPassword(10));
    setShowMemberPassword(true);
    setMemberRole('commercial');
    setError(null);
  }

  async function handleAddMember(tenantId: string, entrepriseNom: string) {
    if (!isOnline) return;
    if (!memberEmail.trim()) return;
    if (memberMode === 'create' && memberPassword.trim().length < 6) {
      setError(lang === 'fr' ? 'Le mot de passe doit contenir au moins 6 caractères.' : 'Password must be at least 6 characters.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      const res = await createOrAttachCompanyMember({
        mode: memberMode,
        scope: 'super_admin',
        email: memberEmail,
        password: memberMode === 'create' ? memberPassword : undefined,
        fullName: memberFullName,
        contact: memberContact,
        role: memberRole,
        targetTenantId: tenantId,
      });

      if (res.error) {
        setError(res.error);
      } else {
        const otherCompany = res.memberUserId
          ? entreprises.find(
              (ent) => ent.user_id !== tenantId && ent.members.some((m) => m.user_id === res.memberUserId),
            )
          : undefined;
        const duplicateHint = otherCompany
          ? (lang === 'fr'
              ? ` — Attention : cet utilisateur appartient aussi à « ${otherCompany.nom} » (pensez à le retirer de son ancienne entreprise ou à supprimer le doublon).`
              : ` — Note: this user also belongs to "${otherCompany.nom}" (remove them from the old company or delete the duplicate).`)
          : '';

        if (res.createdNewAccount || res.passwordUpdated) {
          setCreatedMemberCreds({
            entrepriseNom,
            email: res.email,
            password: res.password,
            fullName: memberFullName.trim() || undefined,
            contact: memberContact.trim() || undefined,
            role: memberRole,
            needsEmailConfirmation: res.needsEmailConfirmation,
            loginVerified: res.loginVerified,
          });
          setSuccess(
            `${lang === 'fr' ? 'Membre prêt dans' : 'Member ready in'} « ${entrepriseNom} » : ${res.email} (${ROLE_LABELS[memberRole] ?? memberRole})${duplicateHint}`,
          );
        } else if (res.alreadyExisted) {
          setCreatedMemberCreds(null);
          setSuccess(
            `${lang === 'fr' ? 'Compte existant rattaché à' : 'Existing account attached to'} « ${entrepriseNom} » : ${res.email} (${ROLE_LABELS[memberRole] ?? memberRole}) — son ancien mot de passe est toujours actif.${duplicateHint}`,
          );
          if (res.passwordResetMissingRpc && res.memberUserId && memberPassword.trim().length >= 6) {
            setResetPwMember({
              entrepriseNom,
              member: {
                id: res.memberUserId,
                user_id: res.memberUserId,
                role: memberRole,
                email: res.email,
                full_name: memberFullName.trim() || null,
                contact: memberContact.trim() || null,
              },
            });
            setResetPwValue(memberPassword.trim());
            setResetPwMissingRpc(true);
            setCopiedResetSql(false);
            setMemberLoginTestResult(null);
          }
        } else {
          setCreatedMemberCreds(null);
          setSuccess(
            `${res.email} ${lang === 'fr' ? 'ajouté à' : 'added to'} ${entrepriseNom} ${lang === 'fr' ? 'en tant que' : 'as'} ${ROLE_LABELS[memberRole] ?? memberRole}${duplicateHint}`,
          );
        }

        setMemberEmail('');
        setMemberFullName('');
        setMemberContact('');
        setMemberPassword('');
        setMemberRole('commercial');
        setShowAddMember(null);
        await loadEntreprises();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'fr' ? "Erreur lors de l'ajout" : 'Error during addition'));
    } finally {
      setSubmitting(false);
    }
  }

  function openResetMemberPwModal(member: Member, entNom: string) {
    setResetPwMember({ member, entrepriseNom: entNom });
    setResetPwValue(generateTemporaryPassword(10));
    setResetPwMissingRpc(false);
    setCopiedResetSql(false);
    setMemberLoginTestResult(null);
    setError(null);
  }

  async function handleTestMemberLoginSuperAdmin() {
    if (!resetPwMember || resetPwValue.trim().length < 6) return;
    setTestingMemberLogin(true);
    setMemberLoginTestResult(null);
    try {
      const res = await verifyMemberLogin(resetPwMember.member.email, resetPwValue);
      if (res.ok) {
        setMemberLoginTestResult({
          ok: true,
          text:
            lang === 'fr'
              ? `Connexion vérifiée ! « ${resetPwMember.member.email} » peut se connecter immédiatement avec ce mot de passe.`
              : `Login verified! "${resetPwMember.member.email}" can sign in immediately with this password.`,
        });
      } else {
        setMemberLoginTestResult({
          ok: false,
          text:
            lang === 'fr'
              ? `Échec de connexion (${res.error ?? 'identifiants invalides'}) : ce mot de passe ne correspond pas à celui enregistré dans Supabase pour « ${resetPwMember.member.email} ». Cliquez sur « Activer & appliquer » ou exécutez le SQL ci-dessous.`
              : `Login failed (${res.error ?? 'invalid credentials'}): this password does not match what is stored in Supabase for "${resetPwMember.member.email}". Click "Activate & apply" or run the SQL below.`,
        });
      }
    } finally {
      setTestingMemberLogin(false);
    }
  }

  async function handleResetMemberPasswordSuperAdmin() {
    if (!resetPwMember || resetPwValue.trim().length < 6) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    setResetPwMissingRpc(false);
    try {
      const res = await adminResetMemberPassword(resetPwMember.member.user_id, resetPwValue);
      if (res.error) {
        if (res.missingRpc) {
          setResetPwMissingRpc(true);
        } else {
          setError(res.error);
        }
      } else {
        setCreatedMemberCreds({
          entrepriseNom: resetPwMember.entrepriseNom,
          email: resetPwMember.member.email,
          password: resetPwValue.trim(),
          fullName: resetPwMember.member.full_name ?? undefined,
          contact: resetPwMember.member.contact ?? undefined,
          role: resetPwMember.member.role,
          needsEmailConfirmation: false,
          loginVerified: true,
        });
        setSuccess(
          lang === 'fr'
            ? `Mot de passe réinitialisé et compte confirmé pour ${resetPwMember.member.email}.`
            : `Password reset and account confirmed for ${resetPwMember.member.email}.`,
        );
        setResetPwMember(null);
      }
    } finally {
      setSubmitting(false);
    }
  }

  function openTransferModal(member: Member, fromEntreprise: EntrepriseRow) {
    const candidates = entreprises.filter((ent) => ent.id !== fromEntreprise.id);
    const sameNameActive = candidates.find(
      (ent) =>
        ent.nom.trim().toLowerCase() === fromEntreprise.nom.trim().toLowerCase() &&
        (ent.statut === 'active' || ent.statut === 'demo'),
    );
    const sameNameAny = candidates.find(
      (ent) => ent.nom.trim().toLowerCase() === fromEntreprise.nom.trim().toLowerCase(),
    );
    const firstActive = candidates.find((ent) => ent.statut === 'active' || ent.statut === 'demo');
    const defaultTarget = sameNameActive ?? sameNameAny ?? firstActive ?? candidates[0];

    const isPendingSingleDuplicate = fromEntreprise.statut === 'pending' && fromEntreprise.members.length <= 1;
    setTransferMember({ member, fromEntreprise });
    setTransferTargetEntId(defaultTarget ? String(defaultTarget.id) : '');
    setTransferRole(isPendingSingleDuplicate ? 'commercial' : (member.role || 'commercial'));
    setDeleteEmptySourceEnt(isPendingSingleDuplicate);
  }

  async function handleTransferMember() {
    if (!isOnline || !transferMember || !transferTargetEntId) return;
    const targetEnt = entreprises.find((ent) => String(ent.id) === transferTargetEntId);
    if (!targetEnt) return;

    const { member, fromEntreprise } = transferMember;
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      // 1. Insert or update membership in target company (e.g. Ecoclair)
      const { error: upsertErr } = await supabase
        .from('entreprise_members')
        .upsert(
          {
            tenant_id: targetEnt.user_id,
            user_id: member.user_id,
            role: transferRole,
            full_name: member.full_name,
            contact: member.contact,
          },
          { onConflict: 'tenant_id,user_id' },
        );

      if (upsertErr) {
        setError(upsertErr.message);
        return;
      }

      // 2. Remove old membership so get_tenant_id() cleanly resolves to the target company
      const { error: deleteMemberErr } = await supabase
        .from('entreprise_members')
        .delete()
        .eq('id', member.id);

      if (deleteMemberErr) {
        setError(deleteMemberErr.message);
        return;
      }

      // 3. Optionally clean up the empty pending duplicate company
      let deletedDuplicateNote = '';
      if (deleteEmptySourceEnt && fromEntreprise.statut === 'pending' && fromEntreprise.members.length <= 1) {
        const { error: delEntErr } = await supabase.rpc('delete_entreprise', { entreprise_id: fromEntreprise.id });
        let deletedOk = !delEntErr;
        if (!deletedOk) {
          await supabase.from('join_requests').delete().eq('tenant_id', fromEntreprise.user_id);
          await supabase.from('entreprise_members').delete().eq('tenant_id', fromEntreprise.user_id);
          await supabase.from('licences').delete().eq('entreprise_id', fromEntreprise.id);
          const { data: deletedRows, error: directErr } = await supabase
            .from('entreprise')
            .delete()
            .eq('id', fromEntreprise.id)
            .select('id');
          deletedOk = !directErr && Boolean(deletedRows && deletedRows.length > 0);
        }
        if (deletedOk) {
          deletedDuplicateNote =
            lang === 'fr'
              ? ` (doublon en attente « ${fromEntreprise.nom} » supprimé)`
              : ` (pending duplicate "${fromEntreprise.nom}" deleted)`;
        }
      }

      notifyRealtimeMutation('entreprise_members', true);
      notifyRealtimeMutation('entreprise', true);
      setSuccess(
        lang === 'fr'
          ? `${member.full_name || member.email} a été rattaché(e) à « ${targetEnt.nom} » en tant que ${ROLE_LABELS[transferRole] ?? transferRole}${deletedDuplicateNote}`
          : `${member.full_name || member.email} has been moved to "${targetEnt.nom}" as ${ROLE_LABELS[transferRole] ?? transferRole}${deletedDuplicateNote}`,
      );
      setTransferMember(null);
      setExpandedId(targetEnt.id);
      await loadEntreprises();
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Erreur lors du transfert' : 'Error during transfer'));
    } finally {
      setSubmitting(false);
    }
  }

  async function executeDeleteEntreprise(entrepriseId: number, nom: string) {
    if (!isOnline) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      const targetEnt = entreprises.find((ent) => ent.id === entrepriseId);
      const { error: rpcError } = await supabase.rpc('delete_entreprise', { entreprise_id: entrepriseId });

      if (rpcError) {
        // Fallback: delete via Super Admin RLS policies + ON DELETE CASCADE
        const tenantUid = targetEnt?.user_id;
        if (tenantUid) {
          await supabase.from('join_requests').delete().eq('tenant_id', tenantUid);
          await supabase.from('entreprise_members').delete().eq('tenant_id', tenantUid);
        }
        await supabase.from('licences').delete().eq('entreprise_id', entrepriseId);
        const { data: deletedRows, error: directErr } = await supabase
          .from('entreprise')
          .delete()
          .eq('id', entrepriseId)
          .select('id');

        if (directErr || !deletedRows || deletedRows.length === 0) {
          setError(
            directErr?.message ||
              rpcError.message ||
              (lang === 'fr'
                ? `Impossible de supprimer l'entreprise « ${nom} » (droits insuffisants ou données liées).`
                : `Unable to delete company "${nom}" (insufficient permissions or linked records).`),
          );
          return;
        }
      }

      notifyRealtimeMutation('entreprise', true);
      notifyRealtimeMutation('entreprise_members', true);
      notifyRealtimeMutation('licences', true);
      setSuccess(
        lang === 'fr'
          ? `Entreprise « ${nom} » supprimée avec toutes ses données`
          : `Company "${nom}" deleted with all its data`,
      );
      setExpandedId(null);
      await loadEntreprises(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : (lang === 'fr' ? 'Erreur lors de la suppression' : 'Error during deletion'),
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handleDeleteEntreprise(entrepriseId: number, nom: string) {
    if (!isOnline) return;
    setConfirmAction({
      title: lang === 'fr' ? "Supprimer l'entreprise ?" : 'Delete company?',
      message:
        lang === 'fr'
          ? `Supprimer définitivement l'entreprise « ${nom} » et TOUTES ses données (clients, dépôts, articles, boutiques, licences, membres) ? Cette action est irréversible.`
          : `Permanently delete company "${nom}" and ALL its data (clients, deposits, items, shops, licenses, members)? This action is irreversible.`,
      confirmLabel: lang === 'fr' ? 'Supprimer définitivement' : 'Delete permanently',
      onConfirm: () => executeDeleteEntreprise(entrepriseId, nom),
    });
  }

  function buildPurgeSalesSql(entrepriseId: number, entrepriseNom: string): string {
    const safeComment = entrepriseNom.replace(/[\r\n]/g, ' ').trim();
    const safeId = Math.trunc(Number(entrepriseId));
    return `-- Suppression de toutes les ventes pour : ${safeComment} (id=${safeId})
DO $$
DECLARE
  v_tenant_uid uuid;
BEGIN
  SELECT user_id INTO v_tenant_uid FROM public.entreprise WHERE id = ${safeId};
  IF v_tenant_uid IS NULL THEN
    RAISE EXCEPTION 'Entreprise introuvable (id=${safeId})';
  END IF;

  IF to_regclass('public.depot_avances') IS NOT NULL THEN
    DELETE FROM public.depot_avances
    WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid
       OR depot_id IN (SELECT id FROM public.depots WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid);
  END IF;
  IF to_regclass('public.depot_articles') IS NOT NULL THEN
    DELETE FROM public.depot_articles
    WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid
       OR depot_id IN (SELECT id FROM public.depots WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid);
  END IF;
  IF to_regclass('public.fidelite_history') IS NOT NULL THEN
    DELETE FROM public.fidelite_history
    WHERE tenant_id = v_tenant_uid
       OR depot_id IN (SELECT id FROM public.depots WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid);
  END IF;
  IF to_regclass('public.fidelite_points') IS NOT NULL THEN
    UPDATE public.fidelite_points SET total_points = 0, updated_at = now()
    WHERE tenant_id = v_tenant_uid
       OR client_id IN (SELECT id FROM public.clients WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid);
  END IF;
  IF to_regclass('public.commission_versements') IS NOT NULL THEN
    DELETE FROM public.commission_versements WHERE tenant_id = v_tenant_uid;
  END IF;
  IF to_regclass('public.bons_reduction') IS NOT NULL THEN
    UPDATE public.bons_reduction SET usage_count = 0 WHERE tenant_id = v_tenant_uid;
  END IF;
  IF to_regclass('public.depots') IS NOT NULL THEN
    DELETE FROM public.depots
    WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid
       OR client_id IN (SELECT id FROM public.clients WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid);
  END IF;
  IF to_regclass('public.depot_counter') IS NOT NULL THEN
    UPDATE public.depot_counter SET counter = 0 WHERE tenant_id = v_tenant_uid OR user_id = v_tenant_uid;
  END IF;
END $$;`;
  }

  async function executePurgeEntrepriseSales(entrepriseId: number, nom: string) {
    if (!isOnline) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      const { data, error: rpcError } = await supabase.rpc('purge_entreprise_sales', {
        p_entreprise_id: entrepriseId,
      });

      if (rpcError) {
        const msg = rpcError.message || '';
        const isMissingRpc =
          rpcError.code === '42883' ||
          rpcError.code === 'PGRST202' ||
          /purge_entreprise_sales|could not find the function|does not exist/i.test(msg);

        if (isMissingRpc) {
          setCopiedPurgeSql(false);
          setPurgeSalesFallback({
            entrepriseId,
            nom,
            sql: buildPurgeSalesSql(entrepriseId, nom),
          });
          return;
        }

        setError(msg || (lang === 'fr' ? `Impossible de vider les ventes de « ${nom} ».` : `Unable to purge sales for "${nom}".`));
        return;
      }

      const result = (data ?? {}) as {
        depots_deleted?: number;
        articles_deleted?: number;
        avances_deleted?: number;
      };
      notifyRealtimeMutation('depots', true);
      notifyRealtimeMutation('depot_articles', true);
      notifyRealtimeMutation('depot_avances', true);
      setSuccess(
        lang === 'fr'
          ? `Toutes les ventes de « ${nom} » ont été supprimées (${result.depots_deleted ?? 0} dépôts, ${result.articles_deleted ?? 0} lignes articles, ${result.avances_deleted ?? 0} avances).`
          : `All sales for "${nom}" have been deleted (${result.depots_deleted ?? 0} deposits, ${result.articles_deleted ?? 0} item lines, ${result.avances_deleted ?? 0} advances).`,
      );
      await loadEntreprises(true);
      if (usageStats.length > 0) {
        await loadUsageStats();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : (lang === 'fr' ? 'Erreur lors de la suppression des ventes' : 'Error purging sales'),
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handlePurgeEntrepriseSales(entrepriseId: number, nom: string) {
    if (!isOnline) return;
    setConfirmAction({
      title: lang === 'fr' ? 'Vider toutes les ventes ?' : 'Purge all sales?',
      message:
        lang === 'fr'
          ? `Supprimer définitivement TOUTES les ventes de « ${nom} » (dépôts, articles de dépôts, avances/paiements, historique fidélité et versements de commissions) ? Les clients, le catalogue, les boutiques, les licences et les comptes utilisateurs seront conservés. Cette action est irréversible.`
          : `Permanently delete ALL sales for "${nom}" (deposits, deposit items, payments, loyalty history and commission payouts)? Clients, catalog, shops, licenses and user accounts will be preserved. This action is irreversible.`,
      confirmLabel: lang === 'fr' ? 'Vider les ventes' : 'Purge sales',
      onConfirm: () => executePurgeEntrepriseSales(entrepriseId, nom),
    });
  }

  function openCreateBoutiqueModal(ent: EntrepriseRow) {
    setCreateBoutiqueFor(ent);
    setNewBoutiqueNom('');
    setNewBoutiqueVille(ent.ville ?? '');
    setNewBoutiqueAdresse('');
    setNewBoutiqueTelephone('');
    setNewBoutiqueEmail('');
    setBoutiqueMissingRpcSql(null);
    setCopiedBoutiqueSql(false);
    setError(null);
  }

  function sqlLiteral(val: string | null | undefined): string {
    const clean = val?.trim();
    if (!clean) return 'NULL';
    return `'${clean.replace(/'/g, "''")}'`;
  }

  function buildCreateBoutiqueSql(
    entrepriseId: number,
    entrepriseNom: string,
    nom: string,
    adresse: string,
    ville: string,
    telephone: string,
  ): string {
    const safeComment = entrepriseNom.replace(/[\r\n]/g, ' ').trim();
    const safeId = Math.trunc(Number(entrepriseId));
    return `-- Création d'une boutique supplémentaire pour : ${safeComment} (id=${safeId})
INSERT INTO public.boutiques (tenant_id, nom, adresse, ville, telephone, is_default)
SELECT e.user_id, ${sqlLiteral(nom)}, ${sqlLiteral(adresse)}, ${sqlLiteral(ville)}, ${sqlLiteral(telephone)}, false
FROM public.entreprise e
WHERE e.id = ${safeId};`;
  }

  async function handleCreateBoutiqueForEntreprise() {
    if (!isOnline || !createBoutiqueFor) return;
    const cleanNom = newBoutiqueNom.trim();
    if (!cleanNom) {
      setError(lang === 'fr' ? 'Le nom de la boutique est obligatoire.' : 'Boutique name is required.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccess(null);
    setBoutiqueMissingRpcSql(null);

    try {
      const { error: rpcError } = await supabase.rpc('super_admin_create_boutique', {
        p_entreprise_id: createBoutiqueFor.id,
        p_nom: cleanNom,
        p_adresse: newBoutiqueAdresse.trim() || null,
        p_ville: newBoutiqueVille.trim() || null,
        p_telephone: newBoutiqueTelephone.trim() || null,
        p_email: newBoutiqueEmail.trim() || null,
      });

      if (rpcError) {
        const msg = rpcError.message || '';
        const isMissingRpc =
          rpcError.code === '42883' ||
          rpcError.code === 'PGRST202' ||
          /super_admin_create_boutique|could not find the function|does not exist/i.test(msg);

        if (isMissingRpc) {
          // Try direct insert if RLS already allows Super Admin
          const { error: directErr } = await supabase.from('boutiques').insert({
            tenant_id: createBoutiqueFor.user_id,
            nom: cleanNom,
            adresse: newBoutiqueAdresse.trim() || null,
            ville: newBoutiqueVille.trim() || null,
            telephone: newBoutiqueTelephone.trim() || null,
            is_default: createBoutiqueFor.boutiques.length === 0,
          });
          if (directErr) {
            setBoutiqueMissingRpcSql(
              buildCreateBoutiqueSql(
                createBoutiqueFor.id,
                createBoutiqueFor.nom,
                cleanNom,
                newBoutiqueAdresse,
                newBoutiqueVille,
                newBoutiqueTelephone,
              ),
            );
            return;
          }
        } else {
          setError(msg || (lang === 'fr' ? 'Impossible de créer cette boutique.' : 'Unable to create boutique.'));
          return;
        }
      }

      notifyRealtimeMutation('boutiques', true);
      setSuccess(
        lang === 'fr'
          ? `Boutique supplémentaire « ${cleanNom} » créée pour ${createBoutiqueFor.nom}.`
          : `Additional boutique "${cleanNom}" created for ${createBoutiqueFor.nom}.`,
      );
      setCreateBoutiqueFor(null);
      await loadEntreprises(true);
      if (usageStats.length > 0) {
        await loadUsageStats();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : (lang === 'fr' ? 'Erreur lors de la création de la boutique' : 'Error creating boutique'),
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function executeDeleteBoutiqueForEntreprise(boutique: SuperAdminBoutique, entNom: string) {
    if (!isOnline) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      const { error: rpcError } = await supabase.rpc('super_admin_delete_boutique', {
        p_boutique_id: boutique.id,
      });

      if (rpcError) {
        const msg = rpcError.message || '';
        const isMissingRpc =
          rpcError.code === '42883' ||
          rpcError.code === 'PGRST202' ||
          /super_admin_delete_boutique|could not find the function|does not exist/i.test(msg);

        if (isMissingRpc) {
          const { error: directErr } = await supabase.from('boutiques').delete().eq('id', boutique.id);
          if (directErr) {
            setError(directErr.message);
            return;
          }
        } else {
          setError(msg);
          return;
        }
      }

      notifyRealtimeMutation('boutiques', true);
      setSuccess(
        lang === 'fr'
          ? `Boutique « ${boutique.nom} » supprimée de ${entNom}.`
          : `Boutique "${boutique.nom}" removed from ${entNom}.`,
      );
      await loadEntreprises(true);
      if (usageStats.length > 0) {
        await loadUsageStats();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : (lang === 'fr' ? 'Erreur lors de la suppression de la boutique' : 'Error deleting boutique'),
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handleDeleteBoutiqueForEntreprise(boutique: SuperAdminBoutique, entNom: string) {
    if (!isOnline || boutique.is_default) return;
    setConfirmAction({
      title: lang === 'fr' ? 'Supprimer cette boutique ?' : 'Delete this boutique?',
      message:
        lang === 'fr'
          ? `Supprimer la boutique « ${boutique.nom} » de l'entreprise « ${entNom} » ? Les données déjà enregistrées seront conservées mais ne seront plus rattachées à cette boutique.`
          : `Delete boutique "${boutique.nom}" from "${entNom}"? Existing records will be kept but no longer linked to this boutique.`,
      confirmLabel: lang === 'fr' ? 'Supprimer la boutique' : 'Delete boutique',
      onConfirm: () => executeDeleteBoutiqueForEntreprise(boutique, entNom),
    });
  }

  function getEntreprisePhone(e: EntrepriseRow): string {
    if (e.telephone?.trim()) return e.telephone.trim();
    const adminMember = e.members.find((m) => m.role === 'admin' && m.contact?.trim());
    if (adminMember?.contact) return adminMember.contact.trim();
    const anyMember = e.members.find((m) => m.contact?.trim());
    if (anyMember?.contact) return anyMember.contact.trim();
    return '';
  }

  function buildEntrepriseWhatsAppMessage(
    e: EntrepriseRow,
    template: WhatsAppTemplateType,
    specificLicence?: Licence,
  ): string {
    const appUrl = window.location.origin;
    const activeLic =
      specificLicence ??
      e.licences.find((l) => l.statut === 'active' || l.statut === 'demo') ??
      e.licences[0];

    if (lang === 'fr') {
      const header = `*PressingLite*\nTel: +225 01 02 20 20 62\nEmail: contact@pressinglite.com\n`;
      if (template === 'approval') {
        return `${header}\nBonjour *${e.nom}*,\n\nVotre entreprise a été *approuvée et activée* par l'administrateur sur *PressingLite*.\n\nVous pouvez dès maintenant vous connecter à votre espace :\nLien : ${appUrl}\nCompte : ${e.email}\n\nBonne utilisation de PressingLite !`;
      }
      if (template === 'licence') {
        const licLines = activeLic
          ? `\nClé de licence : *${activeLic.cle_licence}*\nType : ${formatLicenceTypeLabel(activeLic.type_licence, 'fr')}\nValidité : du ${activeLic.date_debut} au *${activeLic.date_fin}*`
          : '';
        return `${header}\nBonjour *${e.nom}*,\n\nVoici les informations de votre licence d'exploitation *PressingLite* :${licLines}\n\nAccès plateforme : ${appUrl}\nMerci de votre confiance !`;
      }
      if (template === 'reminder') {
        const endStr = activeLic ? ` le *${activeLic.date_fin}*` : ' prochainement';
        return `${header}\nBonjour *${e.nom}*,\n\nNous vous rappelons que votre licence *PressingLite* arrive à échéance${endStr}.\n\nContactez-nous pour procéder au renouvellement et conserver un accès continu à vos données.\n\nLien : ${appUrl}`;
      }
      return `${header}\nBonjour *${e.nom}*,\n\n`;
    } else {
      const header = `*PressingLite*\nTel: +225 01 02 20 20 62\nEmail: contact@pressinglite.com\n`;
      if (template === 'approval') {
        return `${header}\nHello *${e.nom}*,\n\nYour company has been *approved and activated* by the Super Administrator on *PressingLite*.\n\nYou can now sign in to your workspace:\nURL: ${appUrl}\nAccount: ${e.email}\n\nWelcome to PressingLite!`;
      }
      if (template === 'licence') {
        const licLines = activeLic
          ? `\nLicense Key: *${activeLic.cle_licence}*\nType: ${formatLicenceTypeLabel(activeLic.type_licence, 'en')}\nValidity: ${activeLic.date_debut} to *${activeLic.date_fin}*`
          : '';
        return `${header}\nHello *${e.nom}*,\n\nHere are your *PressingLite* license details:${licLines}\n\nWorkspace URL: ${appUrl}\nThank you for choosing PressingLite!`;
      }
      if (template === 'reminder') {
        const endStr = activeLic ? ` on *${activeLic.date_fin}*` : ' soon';
        return `${header}\nHello *${e.nom}*,\n\nThis is a friendly reminder that your *PressingLite* license expires${endStr}.\n\nPlease contact us to renew and maintain uninterrupted access.\n\nURL: ${appUrl}`;
      }
      return `${header}\nHello *${e.nom}*,\n\n`;
    }
  }

  function getDefaultBroadcastTemplate(template: WhatsAppTemplateType): string {
    const appUrl = window.location.origin;
    if (lang === 'fr') {
      const header = `*PressingLite*\nTel: +225 01 02 20 20 62\nEmail: contact@pressinglite.com\n`;
      if (template === 'approval') {
        return `${header}\nBonjour *{nom}*,\n\nVotre entreprise est approuvée et active sur *PressingLite*.\nVous pouvez vous connecter sur ${appUrl} avec votre compte ({email}).\n\nNotre équipe reste à votre écoute !`;
      }
      if (template === 'reminder') {
        return `${header}\nBonjour *{nom}*,\n\nPensez à vérifier la validité de votre licence *PressingLite* afin d'assurer la continuité de votre activité.\n\nAccès : ${appUrl}`;
      }
      return `${header}\nBonjour *{nom}*,\n\nInformation importante concernant votre espace *PressingLite* (${appUrl}) :\n`;
    } else {
      const header = `*PressingLite*\nTel: +225 01 02 20 20 62\nEmail: contact@pressinglite.com\n`;
      if (template === 'approval') {
        return `${header}\nHello *{nom}*,\n\nYour company is approved and active on *PressingLite*.\nYou can sign in at ${appUrl} using your account ({email}).\n\nOur team is available if you need assistance!`;
      }
      if (template === 'reminder') {
        return `${header}\nHello *{nom}*,\n\nPlease check your *PressingLite* license validity to ensure uninterrupted service.\n\nAccess: ${appUrl}`;
      }
      return `${header}\nHello *{nom}*,\n\nImportant update regarding your *PressingLite* workspace (${appUrl}):\n`;
    }
  }

  function openWhatsAppModal(
    e: EntrepriseRow,
    template: WhatsAppTemplateType = 'approval',
    options?: { justApproved?: boolean; licence?: Licence; overridePhone?: string },
  ) {
    const resolvedPhone = options?.overridePhone ?? getEntreprisePhone(e);
    setWhatsAppTarget(e);
    setWhatsAppPhone(resolvedPhone);
    setWhatsAppTemplate(template);
    setWhatsAppMessage(buildEntrepriseWhatsAppMessage(e, template, options?.licence));
    setWhatsAppJustApproved(Boolean(options?.justApproved));
  }

  function openApprovedBroadcastModal() {
    setBroadcastTemplate('approval');
    setBroadcastMessage(getDefaultBroadcastTemplate('approval'));
    setBroadcastSearch('');
    setShowApprovedWhatsAppModal(true);
  }

  async function handleSaveEntreprisePhone(entrepriseId: number, phoneValue: string) {
    if (!isOnline || !phoneValue.trim()) return;
    setSavingPhone(true);
    setError(null);
    try {
      const trimmed = phoneValue.trim();
      const { error: updErr } = await supabase
        .from('entreprise')
        .update({ telephone: trimmed })
        .eq('id', entrepriseId);
      if (updErr) {
        setError(updErr.message);
      } else {
        notifyRealtimeMutation('entreprise', true);
        setEntreprises((prev) =>
          prev.map((ent) => (ent.id === entrepriseId ? { ...ent, telephone: trimmed } : ent)),
        );
        setWhatsAppTarget((prev) => (prev && prev.id === entrepriseId ? { ...prev, telephone: trimmed } : prev));
        setSuccess(lang === 'fr' ? 'Numéro WhatsApp enregistré pour cette entreprise' : 'WhatsApp number saved for this company');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Erreur lors de la sauvegarde du numéro' : 'Error saving phone number'));
    } finally {
      setSavingPhone(false);
    }
  }

  async function handleChangeEntrepriseStatut(entrepriseId: number, newStatut: string) {
    if (!isOnline) return;
    setError(null);
    setSuccess(null);
    const prevEnt = entreprises.find((e) => e.id === entrepriseId);
    try {
      const { error } = await supabase
        .from('entreprise')
        .update({ statut: newStatut })
        .eq('id', entrepriseId);
      if (error) {
        setError(error.message);
      } else {
        notifyRealtimeMutation('entreprise', true);
        const updatedStatut = newStatut as EntrepriseRow['statut'];
        setEntreprises((prev) =>
          prev.map((e) => (e.id === entrepriseId ? { ...e, statut: updatedStatut } : e)),
        );
        setSuccess(lang === 'fr' ? 'Statut de l\'entreprise mis à jour' : 'Company status updated');
        if (prevEnt && prevEnt.statut === 'pending' && (updatedStatut === 'active' || updatedStatut === 'demo')) {
          openWhatsAppModal({ ...prevEnt, statut: updatedStatut }, 'approval', { justApproved: true });
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Erreur lors du changement de statut' : 'Error during status change'));
    }
  }

  async function handleValidateEntreprise(entrepriseId: number, nom: string) {
    if (!isOnline) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const { error } = await supabase
        .from('entreprise')
        .update({ statut: 'active' })
        .eq('id', entrepriseId);
      if (error) {
        setError(error.message);
      } else {
        // Guarantee a 30-day Demo licence is active when approving a new company
        await ensureDemo30DaysLicence(entrepriseId, true);
        notifyRealtimeMutation('entreprise', true);
        if (newPendingAlert?.id === entrepriseId) {
          setNewPendingAlert(null);
        }
        const targetEnt = entreprises.find((e) => e.id === entrepriseId);
        if (targetEnt?.user_id) {
          const demoEndIso = addDaysIso(new Date().toISOString().slice(0, 10), 30);
          void notifyCompanyDemoLicencePush({
            tenantId: targetEnt.user_id,
            entrepriseNom: nom,
            dateFin: demoEndIso,
            lang,
            showLocalNotification: false,
          });
        }
        setSuccess(
          lang === 'fr'
            ? `« ${nom} » approuvée et activée (Licence Démo 30 jours active — notification Push envoyée)`
            : `"${nom}" approved and activated (30-day Demo license active — Push sent)`,
        );
        setEntreprises((prev) =>
          prev.map((e) => (e.id === entrepriseId ? { ...e, statut: 'active' } : e)),
        );
        await loadEntreprises(true);
        if (targetEnt) {
          openWhatsAppModal({ ...targetEnt, statut: 'active' }, 'approval', { justApproved: true });
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Erreur lors de la validation' : 'Error during validation'));
    } finally {
      setSubmitting(false);
    }
  }

  function handleRemoveMember(memberId: string, tenantId: string, memberUserId: string, memberEmail: string) {
    if (!isOnline) return;
    setConfirmAction({
      title: lang === 'fr' ? 'Supprimer ce compte ?' : 'Delete this account?',
      message:
        lang === 'fr'
          ? `Supprimer « ${memberEmail} » de l'entreprise ainsi que son compte et son mot de passe ? Les dépôts et clients de l'entreprise seront conservés.`
          : `Delete "${memberEmail}" from the company along with their account and password? Company deposits and clients will be preserved.`,
      confirmLabel: lang === 'fr' ? 'Supprimer le compte' : 'Delete account',
      onConfirm: async () => {
        setSubmitting(true);
        setError(null);
        try {
          const rpcRes = await adminDeleteMemberAccount(memberUserId, tenantId);
          if (rpcRes.error && rpcRes.missingRpc) {
            const { error } = await supabase
              .from('entreprise_members')
              .delete()
              .eq('id', memberId);
            if (error) {
              setError(error.message);
            } else {
              notifyRealtimeMutation('entreprise_members', true);
              setSuccess(
                lang === 'fr'
                  ? `Membre retiré de l'entreprise (exécutez la migration SQL sur Supabase pour supprimer aussi le mot de passe).`
                  : 'Member removed from company (run the SQL migration on Supabase to also wipe the password).',
              );
              await loadEntreprises(true);
            }
          } else if (rpcRes.error) {
            setError(rpcRes.error);
          } else {
            notifyRealtimeMutation('entreprise_members', true);
            setSuccess(
              rpcRes.authAccountDeleted
                ? lang === 'fr'
                  ? `Compte « ${memberEmail} » et mot de passe supprimés définitivement.`
                  : `Account "${memberEmail}" and password permanently deleted.`
                : lang === 'fr'
                  ? 'Membre retiré'
                  : 'Member removed',
            );
            await loadEntreprises(true);
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Erreur lors de la suppression' : 'Error during deletion'));
        } finally {
          setSubmitting(false);
        }
      },
    });
  }

  async function handleChangeRole(memberId: string, newRole: string) {
    if (!isOnline) return;
    setError(null);
    try {
      const { error } = await supabase
        .from('entreprise_members')
        .update({ role: newRole })
        .eq('id', memberId);
      if (error) {
        setError(error.message);
      } else {
        setEntreprises((prev) =>
          prev.map((e) => ({
            ...e,
            members: e.members.map((m) => (m.id === memberId ? { ...m, role: newRole } : m)),
          })),
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Erreur lors du changement de rôle' : 'Error during role change'));
    }
  }

  function openEditModal(m: Member) {
    setEditMember(m);
    setEditFullName(m.full_name ?? '');
    setEditContact(m.contact ?? '');
    setEditEmail(m.email);
  }

  async function handleSaveEdit() {
    if (!isOnline) return;
    if (!editMember) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      const { error } = await supabase
        .from('entreprise_members')
        .update({ full_name: editFullName.trim() || null, contact: editContact.trim() || null })
        .eq('id', editMember.id);

      if (error) {
        setError(error.message);
      } else {
        setSuccess(lang === 'fr' ? 'Profil mis à jour' : 'Profile updated');
        setEditMember(null);
        await loadEntreprises();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Erreur lors de l\'enregistrement' : 'Error during saving'));
    } finally {
      setSubmitting(false);
    }
  }

  function openLicenceModal(entrepriseId: number, targetBoutiqueId?: string) {
    const ent = entreprises.find((e) => e.id === entrepriseId);
    const hasExistingDemo = ent?.licences.some((l) => l.type_licence === 'demo');
    const defaultType: LicenceType = hasExistingDemo ? 'mensuelle' : 'demo';
    const today = new Date().toISOString().slice(0, 10);
    setLicenceType(defaultType);
    // '' = Toute l'entreprise (prioritaire sur les licences par boutique)
    setLicenceBoutiqueId(targetBoutiqueId ?? '');
    setLicenceStart(today);
    setLicenceEnd(computeLicenceEndForType(today, defaultType));
    setLicencePrix(defaultPriceForType(defaultType));
    setShowLicenceModal(entrepriseId);
  }

  function handleSelectLicenceType(nextType: LicenceType) {
    setLicenceType(nextType);
    const baseStart = licenceStart || new Date().toISOString().slice(0, 10);
    setLicenceEnd(computeLicenceEndForType(baseStart, nextType));
    setLicencePrix(defaultPriceForType(nextType));
  }

  function handleLicenceStartChange(nextStart: string) {
    setLicenceStart(nextStart);
    if (!nextStart) return;
    setLicenceEnd(computeLicenceEndForType(nextStart, licenceType));
  }

  async function handleGenerateLicence(entrepriseId: number) {
    if (!isOnline) return;
    setGeneratingLicence(true);
    setError(null);
    setSuccess(null);

    try {
      const newKey = buildUniqueLicenceKey(licenceType);
      const parsedPrix = parseFloat(licencePrix) || 0;
      const dureeMois =
        licenceType === 'annuelle' ? 12 : licenceType === 'semestrielle' ? 6 : 1;
      const ent = entreprises.find((e) => e.id === entrepriseId);
      // Empty string means company-wide licence (boutique_id = null -> takes precedence over boutique licences)
      const resolvedBoutiqueId = licenceBoutiqueId ? licenceBoutiqueId : null;

      // Check if a licence already exists for this scope (company-wide or specific boutique)
      const existingForScope = ent?.licences.find((l) =>
        resolvedBoutiqueId ? l.boutique_id === resolvedBoutiqueId : !l.boutique_id,
      );

      let saveErr: { message: string } | null = null;
      if (existingForScope) {
        const res = await supabase
          .from('licences')
          .update({
            cle_licence: newKey,
            date_debut: licenceStart,
            date_fin: licenceEnd,
            statut: 'active',
            type_licence: licenceType,
            duree_mois: dureeMois,
            prix: parsedPrix,
            boutique_id: resolvedBoutiqueId,
          })
          .eq('id', existingForScope.id);
        saveErr = res.error;
      } else {
        const res = await supabase.from('licences').insert({
          entreprise_id: entrepriseId,
          boutique_id: resolvedBoutiqueId,
          cle_licence: newKey,
          date_debut: licenceStart,
          date_fin: licenceEnd,
          statut: 'active',
          type_licence: licenceType,
          duree_mois: dureeMois,
          prix: parsedPrix,
          created_by: user?.id ?? null,
        });
        saveErr = res.error;
      }

      // Legacy DB fallback if migration hasn't added boutique_id/duree_mois yet
      if (saveErr && /boutique_id|duree_mois|licences_entreprise_id_uniq/i.test(saveErr.message)) {
        const legacyType = licenceType === 'demo' ? 'demo' : 'annuelle';
        const fallbackRes = await supabase
          .from('licences')
          .upsert(
            {
              entreprise_id: entrepriseId,
              cle_licence: newKey,
              date_debut: licenceStart,
              date_fin: licenceEnd,
              statut: 'active',
              type_licence: legacyType,
              prix: parsedPrix,
              created_by: user?.id ?? null,
            },
            { onConflict: 'entreprise_id' },
          );
        saveErr = fallbackRes.error;
      }

      if (saveErr) {
        setError(saveErr.message);
      } else {
        notifyRealtimeMutation('licences', true);
        setSuccess(
          lang === 'fr'
            ? `Licence ${formatLicenceTypeLabel(licenceType, 'fr')} générée et activée avec succès`
            : `${formatLicenceTypeLabel(licenceType, 'en')} license generated and activated`,
        );
        setShowLicenceModal(null);
        await loadEntreprises(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Erreur lors de la génération' : 'Error during generation'));
    } finally {
      setGeneratingLicence(false);
    }
  }

  function handleRevokeLicence(licenceId: string) {
    if (!isOnline) return;
    setConfirmAction({
      title: lang === 'fr' ? 'Révoquer la licence ?' : 'Revoke license?',
      message:
        lang === 'fr'
          ? "Révoquer cette licence ? L'entreprise perdra l'accès."
          : 'Revoke this license? The company will lose access.',
      confirmLabel: lang === 'fr' ? 'Révoquer' : 'Revoke',
      onConfirm: async () => {
        setSubmitting(true);
        setError(null);
        try {
          const { error } = await supabase.rpc('revoke_licence', { p_licence_id: licenceId });
          if (error) {
            setError(error.message);
          } else {
            notifyRealtimeMutation('licences', true);
            setSuccess(lang === 'fr' ? 'Licence révoquée' : 'License revoked');
            await loadEntreprises(true);
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Erreur lors de la révocation' : 'Error during revocation'));
        } finally {
          setSubmitting(false);
        }
      },
    });
  }

  function openEditLicenceModal(lic: Licence) {
    setEditLicence(lic);
    setEditLicenceType(lic.type_licence || 'mensuelle');
    setEditLicenceBoutiqueId(lic.boutique_id ?? '');
    setEditLicenceStart(lic.date_debut);
    setEditLicenceEnd(lic.date_fin);
    setEditLicencePrix(lic.prix != null ? String(lic.prix) : '');
    setEditLicenceStatut(lic.statut);
  }

  async function handleSaveLicenceEdit() {
    if (!isOnline) return;
    if (!editLicence) return;
    setSavingLicenceEdit(true);
    setError(null);
    setSuccess(null);

    try {
      let updates: Record<string, unknown> = {
        type_licence: editLicenceType,
        boutique_id: editLicenceBoutiqueId ? editLicenceBoutiqueId : null,
        date_debut: editLicenceStart,
        date_fin: editLicenceEnd,
        statut: editLicenceStatut,
      };
      if (editLicencePrix.trim() !== '') {
        updates.prix = parseFloat(editLicencePrix) || 0;
      }

      let droppedBoutiqueId = false;
      let updateErr: { message: string } | null = null;

      for (let attempt = 0; attempt < 4; attempt++) {
        const res = await supabase
          .from('licences')
          .update(updates)
          .eq('id', editLicence.id);
        updateErr = res.error;
        if (!updateErr) break;

        const msg = updateErr.message || '';
        const missingColMatch = msg.match(
          /Could not find the '([^']+)' column of 'licences' in the schema cache/i,
        );
        const missingCol = missingColMatch?.[1];
        if (missingCol && missingCol in updates) {
          if (missingCol === 'boutique_id') droppedBoutiqueId = true;
          const next = { ...updates };
          delete next[missingCol];
          updates = next;
          continue;
        }
        if (/boutique_id/i.test(msg) && 'boutique_id' in updates) {
          droppedBoutiqueId = true;
          const next = { ...updates };
          delete next.boutique_id;
          updates = next;
          continue;
        }
        if (
          /licences_type_licence_check|type_licence/i.test(msg) &&
          updates.type_licence !== 'demo' &&
          updates.type_licence !== 'annuelle'
        ) {
          updates = { ...updates, type_licence: 'annuelle' };
          continue;
        }
        break;
      }

      if (updateErr) {
        setError(updateErr.message);
      } else {
        notifyRealtimeMutation('licences', true);
        if (droppedBoutiqueId && editLicenceBoutiqueId) {
          setSuccess(
            lang === 'fr'
              ? 'Licence modifiée (affectation boutique ignorée : colonne boutique_id absente de la base)'
              : 'License updated (store assignment skipped: boutique_id column missing in database)',
          );
        } else {
          setSuccess(lang === 'fr' ? 'Licence modifiée avec succès' : 'License updated successfully');
        }
        setEditLicence(null);
        await loadEntreprises(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Erreur lors de la modification' : 'Error during update'));
    } finally {
      setSavingLicenceEdit(false);
    }
  }

  function handleDeleteLicence(licenceId: string) {
    if (!isOnline) return;
    setConfirmAction({
      title: lang === 'fr' ? 'Supprimer la licence ?' : 'Delete license?',
      message:
        lang === 'fr'
          ? 'Supprimer définitivement cette licence ?'
          : 'Permanently delete this license?',
      confirmLabel: lang === 'fr' ? 'Supprimer' : 'Delete',
      onConfirm: async () => {
        setSubmitting(true);
        setError(null);
        try {
          const { error } = await supabase.from('licences').delete().eq('id', licenceId);
          if (error) {
            setError(error.message);
          } else {
            notifyRealtimeMutation('licences', true);
            setSuccess(lang === 'fr' ? 'Licence supprimée' : 'License deleted');
            await loadEntreprises(true);
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Erreur lors de la suppression' : 'Error during deletion'));
        } finally {
          setSubmitting(false);
        }
      },
    });
  }

  async function handleApproveJoinRequest(requestId: string) {
    if (!isOnline) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const { error } = await supabase.rpc('super_admin_approve_join_request', { p_request_id: requestId });
      if (error) {
        setError(error.message);
      } else {
        setSuccess(lang === 'fr' ? 'Demande approuvée — utilisateur ajouté à l\'entreprise' : 'Request approved — user added to company');
        await loadJoinRequests();
        await loadEntreprises();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Erreur lors de l\'approbation' : 'Error during approval'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRejectJoinRequest(requestId: string) {
    if (!isOnline) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const { error } = await supabase.rpc('super_admin_reject_join_request', { p_request_id: requestId });
      if (error) {
        setError(error.message);
      } else {
        setSuccess(lang === 'fr' ? 'Demande rejetée' : 'Request rejected');
        await loadJoinRequests();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : (lang === 'fr' ? 'Erreur lors du rejet' : 'Error during rejection'));
    } finally {
      setSubmitting(false);
    }
  }

  function copyLicenceKey(key: string) {
    navigator.clipboard.writeText(key);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  }

  function getLicenceStatusBadge(statut: string) {
    switch (statut) {
      case 'active':
        return 'bg-emerald-100 text-emerald-700 border-emerald-200';
      case 'demo':
        return 'bg-sky-100 text-sky-700 border-sky-200';
      case 'expired':
        return 'bg-amber-100 text-amber-700 border-amber-200';
      case 'revoked':
        return 'bg-red-100 text-red-700 border-red-200';
      default:
        return 'bg-slate-100 text-slate-600 border-slate-200';
    }
  }

  function getLicenceStatusLabel(statut: string) {
    switch (statut) {
      case 'active': return 'Active';
      case 'demo': return lang === 'fr' ? 'Démo' : 'Demo';
      case 'expired': return lang === 'fr' ? 'Expirée' : 'Expired';
      case 'revoked': return lang === 'fr' ? 'Révoquée' : 'Revoked';
      default: return statut;
    }
  }

  if (!isSuperAdmin) {
    return (
      <div className="max-w-2xl mx-auto">
        <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-8 text-center">
          <Shield className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <h2 className="text-lg font-semibold text-slate-900">{lang === 'fr' ? 'Accès restreint' : 'Restricted access'}</h2>
          <p className="text-sm text-slate-500 mt-1">
            {lang === 'fr' ? 'Cette page est réservée au super-administrateur de la plateforme.' : 'This page is reserved for the platform super-administrator.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {!isOnline && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-red-800">
              {lang === 'fr' ? 'Hors ligne — actions administratives désactivées' : 'Offline — admin actions disabled'}
            </p>
            <p className="text-xs text-red-600 mt-0.5">
              {lang === 'fr'
                ? "Vous êtes hors ligne. Les actions (approuver, suspendre, générer une licence, etc.) ne seront pas enregistrées. Reconnectez-vous avant de continuer."
                : 'You are offline. Actions (approve, suspend, generate licence, etc.) will not be saved. Reconnect before continuing.'}
            </p>
          </div>
        </div>
      )}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">{lang === 'fr' ? 'Super Administration' : 'Super Administration'}</h2>
          <p className="text-sm text-slate-500 mt-1">
            {lang === 'fr' ? 'Gérez les entreprises, leurs administrateurs et leurs utilisateurs.' : 'Manage companies, their administrators and their users.'}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={openApprovedBroadcastModal}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 transition-colors shadow-sm"
          >
            <MessageCircle className="w-4 h-4" />
            {lang === 'fr' ? 'WhatsApp entreprises approuvées' : 'WhatsApp approved companies'}
            <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-full bg-white/20 text-xs font-semibold">
              {entreprises.filter((e) => e.statut === 'active' || e.statut === 'demo').length}
            </span>
          </button>
          <button
            onClick={() => setShowCreateEntreprise(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-sky-500 text-white text-sm font-medium hover:bg-sky-600 transition-colors"
          >
            <Building2 className="w-4 h-4" /> {lang === 'fr' ? 'Créer une entreprise' : 'Create company'}
          </button>
        </div>
      </div>

      {/* Live audible approval alert banner when a new pending company registers */}
      {newPendingAlert && (
        <div className="rounded-xl bg-amber-50 border-2 border-amber-300 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center flex-shrink-0 animate-pulse">
              <BellRing className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-amber-900">
                {lang === 'fr' ? "Nouvelle entreprise en attente d'approbation !" : 'New company awaiting approval!'}
              </p>
              <p className="text-xs text-amber-800 truncate">
                {lang === 'fr'
                  ? `« ${newPendingAlert.nom} » vient de s'inscrire (Licence Démo 30 jours prête).`
                  : `"${newPendingAlert.nom}" just signed up (30-day Demo license ready).`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => {
                void handleValidateEntreprise(newPendingAlert.id, newPendingAlert.nom);
              }}
              disabled={submitting || !isOnline}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors disabled:opacity-50"
            >
              <Check className="w-3.5 h-3.5" />
              {lang === 'fr' ? 'Approuver maintenant' : 'Approve now'}
            </button>
            <button
              type="button"
              onClick={() => setNewPendingAlert(null)}
              className="p-2 rounded-lg text-amber-700 hover:bg-amber-100 transition-colors"
              aria-label="Fermer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Super Admin Background Push & Sound Notification Status Bar */}
      <div className="bg-white rounded-xl border border-slate-200/80 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${
              pushStatus.subscribed && pushStatus.permission === 'granted'
                ? 'bg-emerald-50 text-emerald-600 border border-emerald-100'
                : pushStatus.permission === 'denied'
                  ? 'bg-red-50 text-red-600 border border-red-100'
                  : 'bg-amber-50 text-amber-600 border border-amber-100'
            }`}
          >
            {pushStatus.permission === 'denied' ? (
              <BellOff className="w-4 h-4" />
            ) : (
              <BellRing className="w-4 h-4" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-sm font-semibold text-slate-900">
                {lang === 'fr' ? "Notifications sonores d'approbation" : 'Approval sound & push alerts'}
              </p>
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold border ${
                  pushStatus.subscribed && pushStatus.permission === 'granted'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : pushStatus.permission === 'denied'
                      ? 'bg-red-50 text-red-700 border-red-200'
                      : 'bg-amber-50 text-amber-700 border-amber-200'
                }`}
              >
                {pushStatus.subscribed && pushStatus.permission === 'granted'
                  ? (lang === 'fr' ? 'Actives (même appli fermée)' : 'Active (even when closed)')
                  : pushStatus.permission === 'denied'
                    ? (lang === 'fr' ? 'Bloquées' : 'Blocked')
                    : (lang === 'fr' ? 'À activer' : 'Inactive')}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {pushStatus.permission === 'denied'
                ? (lang === 'fr'
                    ? "Autorisez les notifications dans les paramètres du navigateur pour être alerté même quand l'appli est fermée."
                    : 'Allow notifications in browser settings to receive alerts even when the app is closed.')
                : pushTestStatus
                  ? pushTestStatus.text
                  : pushStatus.error
                    ? pushStatus.error
                    : (lang === 'fr'
                        ? "Recevez une alerte sonore instantanée dès qu'une entreprise est créée, même lorsque le logiciel est fermé."
                        : 'Receive an instant audible alert whenever a company registers, even when the app is closed.')}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {(!pushStatus.subscribed || pushStatus.permission !== 'granted') && pushStatus.supported && pushStatus.permission !== 'denied' && (
            <button
              type="button"
              onClick={async () => {
                setPushTestStatus(null);
                const ok = await pushStatus.enableNotifications();
                if (ok) {
                  setPushTestStatus({
                    ok: true,
                    text: lang === 'fr'
                      ? 'Notifications Push & sonores activées sur cet appareil (même appli fermée).'
                      : 'Sound & Push notifications enabled on this device (even when closed).',
                  });
                }
              }}
              disabled={pushStatus.subscribing || !isOnline}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 transition-colors disabled:opacity-50"
            >
              {pushStatus.subscribing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BellRing className="w-3.5 h-3.5" />}
              {lang === 'fr' ? 'Activer les alertes' : 'Enable alerts'}
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              setTestingPush(true);
              setPushTestStatus(null);
              try {
                const res = await pushStatus.sendTestPush(lang);
                setPushTestStatus({ ok: res.ok, text: res.message });
              } finally {
                setTestingPush(false);
              }
            }}
            disabled={testingPush || !isOnline}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 text-xs font-medium hover:bg-slate-100 transition-colors disabled:opacity-50"
          >
            {testingPush ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Volume2 className="w-3.5 h-3.5 text-sky-600" />}
            {lang === 'fr' ? 'Tester son & push' : 'Test sound & push'}
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 bg-slate-100 rounded-lg p-1">
        <button
          onClick={() => setActiveTab('entreprises')}
          className={`flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-md text-sm font-medium transition-all ${activeTab === 'entreprises' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500 hover:text-slate-700'}`}
        >
          <Building2 className="w-4 h-4" /> {lang === 'fr' ? 'Entreprises' : 'Companies'} <span className="text-xs text-slate-400">({entreprises.length})</span>
          {entreprises.some((e) => e.statut === 'pending') && (
            <span className="text-xs font-bold text-amber-600">
              ({entreprises.filter((e) => e.statut === 'pending').length} {lang === 'fr' ? 'à valider' : 'pending'})
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveTab('licences')}
          className={`flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-md text-sm font-medium transition-all ${activeTab === 'licences' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500 hover:text-slate-700'}`}
        >
          <BarChart3 className="w-4 h-4" /> {lang === 'fr' ? 'Ventes licences' : 'License sales'} <span className="text-xs text-slate-400">({allLicences.length})</span>
        </button>
        <button
          onClick={() => setActiveTab('join_requests')}
          className={`flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-md text-sm font-medium transition-all ${activeTab === 'join_requests' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500 hover:text-slate-700'}`}
        >
          <UserCheck className="w-4 h-4" /> {lang === 'fr' ? "Demandes" : 'Requests'} {joinRequests.length > 0 && <span className="text-xs font-bold text-amber-600">({joinRequests.length})</span>}
        </button>
        <button
          onClick={() => setActiveTab('usage')}
          className={`flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-md text-sm font-medium transition-all ${activeTab === 'usage' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500 hover:text-slate-700'}`}
        >
          <Activity className="w-4 h-4" /> {lang === 'fr' ? 'Utilisation' : 'Usage'}
        </button>
      </div>

      {error && (
        <div className="rounded-lg bg-red-50 border border-red-200 p-3 flex items-start gap-2">
          <X className="w-4 h-4 text-red-500 mt-0.5 flex-shrink-0" />
          <p className="text-sm text-red-600">{error}</p>
        </div>
      )}

      {success && (
        <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3 flex items-start gap-2">
          <Check className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0" />
          <p className="text-sm text-emerald-600">{success}</p>
        </div>
      )}

      {/* Create entreprise modal */}
      {showCreateEntreprise && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={() => setShowCreateEntreprise(false)} />
          <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">{lang === 'fr' ? 'Créer une entreprise' : 'Create company'}</h3>
              <button onClick={() => setShowCreateEntreprise(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              {lang === 'fr' ? "L'utilisateur doit d'abord créer un compte avec cet email, puis vous pourrez le désigner comme administrateur de la nouvelle entreprise." : 'The user must first create an account with this email, then you can designate them as administrator of the new company.'}
            </p>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">{lang === 'fr' ? "Email de l'administrateur" : 'Administrator email'}</label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="email"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="admin@exemple.com"
                  className="w-full pl-10 pr-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">{t('auth.companyName')}</label>
              <div className="relative">
                <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  value={entrepriseNom}
                  onChange={(e) => setEntrepriseNom(e.target.value)}
                  placeholder="Ex: Pressing du Centre"
                  className="w-full pl-10 pr-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
                />
              </div>
            </div>
            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setShowCreateEntreprise(false)}
                className="px-4 py-2.5 rounded-lg border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 transition-colors"
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={handleCreateEntreprise}
                disabled={submitting || !adminEmail.trim() || !entrepriseNom.trim()}
                className="flex-1 px-4 py-2.5 rounded-lg bg-sky-500 text-white text-sm font-medium hover:bg-sky-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Crown className="w-4 h-4" />}
                {submitting ? (lang === 'fr' ? 'Création…' : 'Creating…') : (lang === 'fr' ? 'Créer' : 'Create')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create / Attach member modal */}
      {showAddMember !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4 py-6 overflow-y-auto">
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={() => setShowAddMember(null)} />
          <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4 my-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {lang === 'fr' ? 'Créer ou rattacher un utilisateur' : 'Create or attach user'}
              </h3>
              <button onClick={() => setShowAddMember(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs font-medium text-sky-700 bg-sky-50 border border-sky-100 rounded-lg px-3 py-2">
              {lang === 'fr' ? 'Entreprise cible :' : 'Target company:'}{' '}
              <strong>{entreprises.find((e) => e.id === showAddMember)?.nom}</strong>
            </p>

            {/* Mode tabs */}
            <div className="flex gap-1 p-1 bg-slate-100 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setMemberMode('create');
                  if (!memberPassword) setMemberPassword(generateTemporaryPassword(10));
                }}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-all ${
                  memberMode === 'create' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {lang === 'fr' ? 'Créer un nouveau membre' : 'Create new member'}
              </button>
              <button
                type="button"
                onClick={() => setMemberMode('attach')}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-all ${
                  memberMode === 'attach' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {lang === 'fr' ? 'Compte déjà existant' : 'Existing account'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'fr' ? 'Nom et prénoms' : 'Full name'}
                </label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="text"
                    value={memberFullName}
                    onChange={(e) => setMemberFullName(e.target.value)}
                    placeholder={lang === 'fr' ? 'Ex: Kouassi Jean' : 'e.g. John Doe'}
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'fr' ? 'Téléphone' : 'Phone'}
                </label>
                <div className="relative">
                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="tel"
                    value={memberContact}
                    onChange={(e) => setMemberContact(e.target.value)}
                    placeholder="+225 07..."
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">{lang === 'fr' ? "Email de l'utilisateur" : 'User email'} *</label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="email"
                  value={memberEmail}
                  onChange={(e) => setMemberEmail(e.target.value)}
                  placeholder="utilisateur@exemple.com"
                  className="w-full pl-10 pr-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
                />
              </div>
            </div>

            {memberMode === 'create' && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-sm font-medium text-slate-700">
                    {lang === 'fr' ? 'Mot de passe provisoire' : 'Temporary password'} *
                  </label>
                  <button
                    type="button"
                    onClick={() => setMemberPassword(generateTemporaryPassword(10))}
                    className="inline-flex items-center gap-1 text-xs text-sky-600 hover:text-sky-700 font-medium"
                  >
                    <Sparkles className="w-3 h-3" />
                    {lang === 'fr' ? 'Générer' : 'Generate'}
                  </button>
                </div>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type={showMemberPassword ? 'text' : 'password'}
                    value={memberPassword}
                    onChange={(e) => setMemberPassword(e.target.value)}
                    minLength={6}
                    placeholder="Minimum 6 caractères"
                    className="w-full pl-10 pr-10 py-2.5 rounded-lg border border-slate-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
                  />
                  <button
                    type="button"
                    onClick={() => setShowMemberPassword((s) => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showMemberPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">{lang === 'fr' ? 'Rôle' : 'Role'}</label>
              <select
                value={memberRole}
                onChange={(e) => setMemberRole(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent bg-white"
              >
                <option value="admin">{ROLE_LABELS.admin}</option>
                <option value="gerant">{ROLE_LABELS.gerant}</option>
                <option value="comptable">{ROLE_LABELS.comptable}</option>
                <option value="associe">{ROLE_LABELS.associe}</option>
                <option value="commercial">{ROLE_LABELS.commercial}</option>
                <option value="collecteur">{ROLE_LABELS.collecteur}</option>
              </select>
            </div>
            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setShowAddMember(null)}
                className="px-4 py-2.5 rounded-lg border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 transition-colors"
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={() => {
                  const ent = entreprises.find((e) => e.id === showAddMember);
                  if (ent) handleAddMember(ent.user_id, ent.nom);
                }}
                disabled={
                  submitting ||
                  !memberEmail.trim() ||
                  (memberMode === 'create' && memberPassword.trim().length < 6)
                }
                className="flex-1 px-4 py-2.5 rounded-lg bg-sky-500 text-white text-sm font-medium hover:bg-sky-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
                {submitting
                  ? (lang === 'fr' ? 'Traitement…' : 'Processing…')
                  : memberMode === 'create'
                    ? (lang === 'fr' ? 'Créer le membre' : 'Create member')
                    : (lang === 'fr' ? 'Rattacher' : 'Attach')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Transfer / Reattach member modal */}
      {transferMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={() => setTransferMember(null)} />
          <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-100 text-sky-600 flex items-center justify-center flex-shrink-0">
                  <ArrowRightLeft className="w-4 h-4" />
                </div>
                <h3 className="text-base font-semibold text-slate-900">
                  {lang === 'fr' ? 'Transférer / Rattacher à une entreprise' : 'Transfer / Reattach to company'}
                </h3>
              </div>
              <button onClick={() => setTransferMember(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1">
              <p className="text-sm font-semibold text-slate-900">
                {transferMember.member.full_name || transferMember.member.email}
              </p>
              <p className="text-xs text-slate-500">{transferMember.member.email}</p>
              <p className="text-xs text-slate-500">
                {lang === 'fr' ? 'Entreprise actuelle :' : 'Current company:'}{' '}
                <span className="font-medium text-slate-700">{transferMember.fromEntreprise.nom}</span>
              </p>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                {lang === 'fr' ? 'Entreprise de destination' : 'Destination company'}
              </label>
              <select
                value={transferTargetEntId}
                onChange={(e) => setTransferTargetEntId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent bg-white"
              >
                <option value="">{lang === 'fr' ? '— Choisir une entreprise —' : '— Select a company —'}</option>
                {entreprises
                  .filter((ent) => ent.id !== transferMember.fromEntreprise.id)
                  .sort((a, b) => {
                    const aActive = a.statut === 'active' || a.statut === 'demo' ? 0 : 1;
                    const bActive = b.statut === 'active' || b.statut === 'demo' ? 0 : 1;
                    if (aActive !== bActive) return aActive - bActive;
                    return a.nom.localeCompare(b.nom);
                  })
                  .map((ent) => (
                    <option key={ent.id} value={String(ent.id)}>
                      {ent.nom} ({ent.statut === 'pending' ? (lang === 'fr' ? 'En attente' : 'Pending') : ent.statut === 'demo' ? (lang === 'fr' ? 'Démo' : 'Demo') : ent.statut === 'suspended' ? (lang === 'fr' ? 'Suspendue' : 'Suspended') : 'Active'})
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                {lang === 'fr' ? 'Rôle dans la nouvelle entreprise' : 'Role in destination company'}
              </label>
              <select
                value={transferRole}
                onChange={(e) => setTransferRole(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent bg-white"
              >
                <option value="admin">{ROLE_LABELS.admin}</option>
                <option value="gerant">{ROLE_LABELS.gerant}</option>
                <option value="comptable">{ROLE_LABELS.comptable}</option>
                <option value="associe">{ROLE_LABELS.associe}</option>
                <option value="commercial">{ROLE_LABELS.commercial}</option>
                <option value="collecteur">{ROLE_LABELS.collecteur}</option>
              </select>
            </div>

            {transferMember.fromEntreprise.statut === 'pending' && transferMember.fromEntreprise.members.length <= 1 && (
              <label className="flex items-start gap-2.5 rounded-xl bg-amber-50 border border-amber-200 p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deleteEmptySourceEnt}
                  onChange={(e) => setDeleteEmptySourceEnt(e.target.checked)}
                  className="mt-0.5 rounded border-amber-300 text-amber-600 focus:ring-amber-500"
                />
                <span className="text-xs text-amber-900">
                  {lang === 'fr'
                    ? `Supprimer aussi l'entreprise en attente « ${transferMember.fromEntreprise.nom} » après le transfert (doublon créé par erreur à l'inscription).`
                    : `Also delete the pending company "${transferMember.fromEntreprise.nom}" after transfer (duplicate created on signup).`}
                </span>
              </label>
            )}

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setTransferMember(null)}
                className="px-4 py-2.5 rounded-lg border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 transition-colors"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={handleTransferMember}
                disabled={submitting || !transferTargetEntId}
                className="flex-1 px-4 py-2.5 rounded-lg bg-sky-500 text-white text-sm font-medium hover:bg-sky-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowRightLeft className="w-4 h-4" />}
                {submitting
                  ? (lang === 'fr' ? 'Transfert…' : 'Transferring…')
                  : (lang === 'fr' ? 'Rattacher maintenant' : 'Transfer now')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-app destructive action confirmation modal (works reliably in iframes & PWAs) */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
          <div
            className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm"
            onClick={() => { if (!submitting) setConfirmAction(null); }}
          />
          <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-red-100 text-red-600 flex items-center justify-center flex-shrink-0">
                  <Trash2 className="w-4 h-4" />
                </div>
                <h3 className="text-base font-semibold text-slate-900">{confirmAction.title}</h3>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmAction(null)}
                className="text-slate-400 hover:text-slate-600 disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">{confirmAction.message}</p>
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmAction(null)}
                className="flex-1 px-4 py-2.5 rounded-lg border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors disabled:opacity-50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={async () => {
                  const fn = confirmAction.onConfirm;
                  await fn();
                  setConfirmAction(null);
                }}
                className="flex-1 px-4 py-2.5 rounded-lg bg-red-600 text-white text-sm font-medium hover:bg-red-700 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                {submitting ? (lang === 'fr' ? 'Suppression…' : 'Deleting…') : confirmAction.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset member password & confirm account modal */}
      {resetPwMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={() => setResetPwMember(null)} />
          <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-600" />
                <h3 className="text-base font-semibold text-slate-900">
                  {lang === 'fr' ? 'Mot de passe & activation' : 'Password & activation'}
                </h3>
              </div>
              <button onClick={() => setResetPwMember(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              {lang === 'fr'
                ? `Définissez un nouveau mot de passe pour « ${resetPwMember.member.email} » (${resetPwMember.entrepriseNom}) et confirmez son compte pour une connexion immédiate.`
                : `Set a new password for "${resetPwMember.member.email}" (${resetPwMember.entrepriseNom}) and confirm their account for immediate sign-in.`}
            </p>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-sm font-medium text-slate-700">
                  {lang === 'fr' ? 'Nouveau mot de passe' : 'New password'}
                </label>
                <button
                  type="button"
                  onClick={() => setResetPwValue(generateTemporaryPassword(10))}
                  className="inline-flex items-center gap-1 text-xs text-sky-600 hover:text-sky-700 font-medium"
                >
                  <Sparkles className="w-3 h-3" /> {lang === 'fr' ? 'Générer' : 'Generate'}
                </button>
              </div>
              <input
                type="text"
                value={resetPwValue}
                onChange={(e) => { setResetPwValue(e.target.value); setMemberLoginTestResult(null); }}
                minLength={6}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            {memberLoginTestResult && (
              <div className={`rounded-xl border p-3 text-xs ${
                memberLoginTestResult.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-700'
              }`}>
                {memberLoginTestResult.text}
              </div>
            )}

            {resetPwMissingRpc && (() => {
              const sqlSnippet = buildMemberPasswordResetSql(resetPwMember.member.email, resetPwValue);
              return (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-2">
                  <p className="text-xs font-medium text-amber-900">
                    {lang === 'fr'
                      ? 'La migration SQL n’est pas encore exécutée sur Supabase. Exécutez cette commande dans Supabase → SQL Editor pour appliquer ce mot de passe immédiatement (puis cliquez sur « Tester ») :'
                      : 'The SQL migration is not yet applied on Supabase. Run this in Supabase → SQL Editor to apply this password immediately (then click "Test"):'}
                  </p>
                  <pre className="text-[11px] font-mono bg-white border border-amber-200 rounded-lg p-2.5 overflow-x-auto text-slate-800 whitespace-pre-wrap">{sqlSnippet}</pre>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(sqlSnippet);
                      setCopiedResetSql(true);
                      setTimeout(() => setCopiedResetSql(false), 2000);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700"
                  >
                    {copiedResetSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedResetSql ? (lang === 'fr' ? 'SQL copié !' : 'SQL copied!') : (lang === 'fr' ? 'Copier le SQL' : 'Copy SQL')}
                  </button>
                </div>
              );
            })()}

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => setResetPwMember(null)}
                className="px-3.5 py-2.5 rounded-lg border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleTestMemberLoginSuperAdmin()}
                disabled={testingMemberLogin || resetPwValue.trim().length < 6}
                className="px-3.5 py-2.5 rounded-lg border border-sky-200 bg-sky-50 text-sky-700 text-sm font-medium hover:bg-sky-100 disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                {testingMemberLogin ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                {lang === 'fr' ? 'Tester' : 'Test'}
              </button>
              <button
                type="button"
                onClick={() => void handleResetMemberPasswordSuperAdmin()}
                disabled={submitting || resetPwValue.trim().length < 6}
                className="flex-1 px-4 py-2.5 rounded-lg bg-sky-500 text-white text-sm font-medium hover:bg-sky-600 disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
                {lang === 'fr' ? 'Activer & appliquer' : 'Activate & apply'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Purge sales SQL fallback modal (when RPC migration is not yet deployed) */}
      {purgeSalesFallback && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={() => setPurgeSalesFallback(null)} />
          <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-100 flex items-center justify-center">
                  <Eraser className="w-4 h-4 text-amber-700" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {lang === 'fr'
                      ? `Script SQL — Vider les ventes de « ${purgeSalesFallback.nom} »`
                      : `SQL Script — Purge sales for "${purgeSalesFallback.nom}"`}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {lang === 'fr'
                      ? 'La fonction SQL purge_entreprise_sales n’est pas encore déployée sur Supabase.'
                      : 'The purge_entreprise_sales SQL function is not yet deployed on Supabase.'}
                  </p>
                </div>
              </div>
              <button onClick={() => setPurgeSalesFallback(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 space-y-2.5">
              <p className="text-xs text-amber-900">
                {lang === 'fr'
                  ? 'Copiez ce script et exécutez-le dans Supabase → SQL Editor pour supprimer immédiatement toutes les ventes de cette entreprise tout en conservant ses clients, son catalogue et son équipe :'
                  : 'Copy this script and run it in Supabase → SQL Editor to immediately delete all sales for this company while keeping its clients, catalog and team:'}
              </p>
              <pre className="text-[11px] font-mono bg-white border border-amber-200 rounded-lg p-3 overflow-x-auto text-slate-800 whitespace-pre-wrap max-h-72">{purgeSalesFallback.sql}</pre>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPurgeSalesFallback(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50"
              >
                {t('common.close')}
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(purgeSalesFallback.sql);
                  setCopiedPurgeSql(true);
                  setTimeout(() => setCopiedPurgeSql(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-600 text-white text-sm font-medium hover:bg-amber-700"
              >
                {copiedPurgeSql ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                {copiedPurgeSql ? (lang === 'fr' ? 'SQL copié !' : 'SQL copied!') : (lang === 'fr' ? 'Copier le SQL' : 'Copy SQL')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create additional boutique modal (Super Admin only) */}
      {createBoutiqueFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={() => setCreateBoutiqueFor(null)} />
          <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-100 flex items-center justify-center">
                  <Store className="w-4 h-4 text-sky-600" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {lang === 'fr' ? 'Ajouter une boutique supplémentaire' : 'Add additional boutique'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {createBoutiqueFor.nom} ({createBoutiqueFor.boutiques.length}{' '}
                    {lang === 'fr'
                      ? `boutique${createBoutiqueFor.boutiques.length > 1 ? 's' : ''} actuelle${createBoutiqueFor.boutiques.length > 1 ? 's' : ''}`
                      : `current shop${createBoutiqueFor.boutiques.length > 1 ? 's' : ''}`})
                  </p>
                </div>
              </div>
              <button onClick={() => setCreateBoutiqueFor(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  {lang === 'fr' ? 'Nom de la boutique *' : 'Boutique name *'}
                </label>
                <div className="relative">
                  <Store className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="text"
                    value={newBoutiqueNom}
                    onChange={(e) => setNewBoutiqueNom(e.target.value)}
                    placeholder={lang === 'fr' ? 'Ex: Boutique Cocody, Agence Marcory…' : 'e.g. Downtown Branch'}
                    className="w-full pl-10 pr-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    {lang === 'fr' ? 'Ville' : 'City'}
                  </label>
                  <input
                    type="text"
                    value={newBoutiqueVille}
                    onChange={(e) => setNewBoutiqueVille(e.target.value)}
                    placeholder={lang === 'fr' ? 'Ex: Abidjan' : 'e.g. Abidjan'}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    {lang === 'fr' ? 'Téléphone' : 'Phone'}
                  </label>
                  <div className="relative">
                    <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input
                      type="tel"
                      value={newBoutiqueTelephone}
                      onChange={(e) => setNewBoutiqueTelephone(e.target.value)}
                      placeholder="+225 07 00 00 00"
                      className="w-full pl-10 pr-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  {lang === 'fr' ? 'Adresse' : 'Address'}
                </label>
                <div className="relative">
                  <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="text"
                    value={newBoutiqueAdresse}
                    onChange={(e) => setNewBoutiqueAdresse(e.target.value)}
                    placeholder={lang === 'fr' ? 'Quartier, rue, repère…' : 'Street, landmark…'}
                    className="w-full pl-10 pr-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  {lang === 'fr' ? 'Email (optionnel)' : 'Email (optional)'}
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="email"
                    value={newBoutiqueEmail}
                    onChange={(e) => setNewBoutiqueEmail(e.target.value)}
                    placeholder="agence@pressing.com"
                    className="w-full pl-10 pr-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
                  />
                </div>
              </div>
            </div>

            {boutiqueMissingRpcSql && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-2">
                <p className="text-xs font-medium text-amber-900">
                  {lang === 'fr'
                    ? 'La migration SQL (super_admin_create_boutique) n’est pas encore exécutée sur Supabase. Vous pouvez copier et exécuter cette requête dans Supabase → SQL Editor :'
                    : 'The SQL migration (super_admin_create_boutique) is not yet applied on Supabase. Copy and run this query in Supabase → SQL Editor:'}
                </p>
                <pre className="text-[11px] font-mono bg-white border border-amber-200 rounded-lg p-2.5 overflow-x-auto text-slate-800 whitespace-pre-wrap">{boutiqueMissingRpcSql}</pre>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(boutiqueMissingRpcSql);
                    setCopiedBoutiqueSql(true);
                    setTimeout(() => setCopiedBoutiqueSql(false), 2000);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700"
                >
                  {copiedBoutiqueSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedBoutiqueSql ? (lang === 'fr' ? 'SQL copié !' : 'SQL copied!') : (lang === 'fr' ? 'Copier le SQL' : 'Copy SQL')}
                </button>
              </div>
            )}

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setCreateBoutiqueFor(null)}
                className="px-4 py-2.5 rounded-lg border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 transition-colors"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleCreateBoutiqueForEntreprise()}
                disabled={submitting || !newBoutiqueNom.trim()}
                className="flex-1 px-4 py-2.5 rounded-lg bg-sky-500 text-white text-sm font-medium hover:bg-sky-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                {submitting
                  ? (lang === 'fr' ? 'Création…' : 'Creating…')
                  : (lang === 'fr' ? 'Créer la boutique' : 'Create boutique')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit member modal */}
      {editMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={() => setEditMember(null)} />
          <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">{lang === 'fr' ? 'Modifier le profil' : 'Edit profile'}</h3>
              <button onClick={() => setEditMember(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">{t('auth.email')}</label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input type="email" value={editEmail} disabled className="w-full pl-10 pr-3 py-2.5 rounded-lg border border-slate-200 text-sm bg-slate-50 text-slate-400" />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">{lang === 'fr' ? 'Nom et prénoms' : 'Full name'}</label>
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input type="text" value={editFullName} onChange={(e) => setEditFullName(e.target.value)} placeholder={lang === 'fr' ? 'Jean Dupont' : 'John Doe'} className="w-full pl-10 pr-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent" />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">{lang === 'fr' ? 'Contact' : 'Contact'}</label>
              <div className="relative">
                <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input type="tel" value={editContact} onChange={(e) => setEditContact(e.target.value)} placeholder="+225 07 00 00 00" className="w-full pl-10 pr-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent" />
              </div>
            </div>
            <div className="flex gap-3 pt-2">
              <button onClick={() => setEditMember(null)} className="px-4 py-2.5 rounded-lg border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 transition-colors">{t('common.cancel')}</button>
              <button onClick={handleSaveEdit} disabled={submitting} className="flex-1 px-4 py-2.5 rounded-lg bg-sky-500 text-white text-sm font-medium hover:bg-sky-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                {submitting ? (lang === 'fr' ? 'Enregistrement…' : 'Saving…') : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Licence sales dashboard */}
      {activeTab === 'licences' && (
        <div className="space-y-4">
          {/* KPI cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <button onClick={() => setLicenceFilter('all')} className={`text-left p-4 rounded-xl border transition-all ${licenceFilter === 'all' ? 'border-sky-300 bg-sky-50 ring-1 ring-sky-200' : 'border-slate-100 bg-white hover:border-slate-200'}`}>
              <div className="flex items-center gap-2 mb-2">
                <div className="w-8 h-8 rounded-lg bg-sky-100 flex items-center justify-center"><BarChart3 className="w-4 h-4 text-sky-600" /></div>
              </div>
              <p className="text-2xl font-bold text-slate-900">{allLicences.length}</p>
              <p className="text-xs text-slate-500 mt-0.5">{lang === 'fr' ? 'Total licences' : 'Total licenses'}</p>
            </button>
            <button onClick={() => setLicenceFilter('active')} className={`text-left p-4 rounded-xl border transition-all ${licenceFilter === 'active' ? 'border-emerald-300 bg-emerald-50 ring-1 ring-emerald-200' : 'border-slate-100 bg-white hover:border-slate-200'}`}>
              <div className="flex items-center gap-2 mb-2">
                <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center"><TrendingUp className="w-4 h-4 text-emerald-600" /></div>
              </div>
              <p className="text-2xl font-bold text-emerald-600">{activeLicences.filter((l) => new Date(l.date_fin) >= now).length}</p>
              <p className="text-xs text-slate-500 mt-0.5">{lang === 'fr' ? 'Actives' : 'Active'}</p>
            </button>
            <button onClick={() => setLicenceFilter('expiring')} className={`text-left p-4 rounded-xl border transition-all ${licenceFilter === 'expiring' ? 'border-amber-300 bg-amber-50 ring-1 ring-amber-200' : 'border-slate-100 bg-white hover:border-slate-200'}`}>
              <div className="flex items-center gap-2 mb-2">
                <div className="w-8 h-8 rounded-lg bg-amber-100 flex items-center justify-center"><AlertTriangle className="w-4 h-4 text-amber-600" /></div>
              </div>
              <p className="text-2xl font-bold text-amber-600">{expiringLicences.length}</p>
              <p className="text-xs text-slate-500 mt-0.5">{lang === 'fr' ? 'Expirent < 30j' : 'Expiring < 30d'}</p>
            </button>
            <button onClick={() => setLicenceFilter('expired')} className={`text-left p-4 rounded-xl border transition-all ${licenceFilter === 'expired' ? 'border-red-300 bg-red-50 ring-1 ring-red-200' : 'border-slate-100 bg-white hover:border-slate-200'}`}>
              <div className="flex items-center gap-2 mb-2">
                <div className="w-8 h-8 rounded-lg bg-red-100 flex items-center justify-center"><Clock className="w-4 h-4 text-red-600" /></div>
              </div>
              <p className="text-2xl font-bold text-red-600">{expiredLicences.length}</p>
              <p className="text-xs text-slate-500 mt-0.5">{lang === 'fr' ? 'Expirées' : 'Expired'}</p>
            </button>
            <button onClick={() => setLicenceFilter('demo')} className={`text-left p-4 rounded-xl border transition-all ${licenceFilter === 'demo' ? 'border-sky-300 bg-sky-50 ring-1 ring-sky-200' : 'border-slate-100 bg-white hover:border-slate-200'}`}>
              <div className="flex items-center gap-2 mb-2">
                <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center"><Shield className="w-4 h-4 text-slate-500" /></div>
              </div>
              <p className="text-2xl font-bold text-slate-900">{demoLicences.length}</p>
              <p className="text-xs text-slate-500 mt-0.5">{lang === 'fr' ? 'Démo' : 'Demo'}</p>
            </button>
            <button onClick={() => setLicenceFilter('revoked')} className={`text-left p-4 rounded-xl border transition-all ${licenceFilter === 'revoked' ? 'border-red-300 bg-red-50 ring-1 ring-red-200' : 'border-slate-100 bg-white hover:border-slate-200'}`}>
              <div className="flex items-center gap-2 mb-2">
                <div className="w-8 h-8 rounded-lg bg-red-100 flex items-center justify-center"><Ban className="w-4 h-4 text-red-600" /></div>
              </div>
              <p className="text-2xl font-bold text-red-600">{revokedLicences.length}</p>
              <p className="text-xs text-slate-500 mt-0.5">{lang === 'fr' ? 'Révoquées' : 'Revoked'}</p>
            </button>
          </div>

          {/* Secondary stats */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="flex items-center gap-3 bg-white rounded-xl border border-slate-100 p-3">
              <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center flex-shrink-0"><TrendingUp className="w-4 h-4 text-emerald-600" /></div>
              <div>
                <p className="text-lg font-bold text-emerald-600">{allLicences.reduce((sum, l) => sum + (Number(l.prix) || 0), 0).toLocaleString('fr-FR')}</p>
                <p className="text-xs text-slate-500">{lang === 'fr' ? 'CA total (FCFA)' : 'Total rev. (FCFA)'}</p>
              </div>
            </div>
            <div className="flex items-center gap-3 bg-white rounded-xl border border-slate-100 p-3">
              <div className="w-8 h-8 rounded-lg bg-sky-100 flex items-center justify-center flex-shrink-0"><KeyRound className="w-4 h-4 text-sky-600" /></div>
              <div>
                <p className="text-lg font-bold text-slate-900">{paidLicences.length}</p>
                <p className="text-xs text-slate-500">{lang === 'fr' ? 'Licences payantes' : 'Paid licenses'}</p>
              </div>
            </div>
            <div className="flex items-center gap-3 bg-white rounded-xl border border-slate-100 p-3">
              <div className="w-8 h-8 rounded-lg bg-red-100 flex items-center justify-center flex-shrink-0"><AlertTriangle className="w-4 h-4 text-red-500" /></div>
              <div>
                <p className="text-lg font-bold text-red-600">{entreprisesWithoutActiveLicence.length}</p>
                <p className="text-xs text-slate-500">{lang === 'fr' ? 'Sans licence' : 'No license'}</p>
              </div>
            </div>
          </div>

          {/* Entreprises without active licence */}
          {entreprisesWithoutActiveLicence.length > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-4">
              <div className="flex items-center gap-2 mb-2">
                <AlertTriangle className="w-4 h-4 text-red-500" />
                <p className="text-sm font-semibold text-red-700">
                  {lang === 'fr' ? 'Entreprises sans licence active' : 'Companies without active license'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {entreprisesWithoutActiveLicence.map((e) => (
                  <span key={e.id} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white rounded-lg border border-red-200 text-xs font-medium text-red-700">
                    <Building2 className="w-3 h-3" /> {e.nom}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Filtered licence list */}
          <div className="bg-white rounded-xl border border-slate-100 shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <p className="text-sm font-semibold text-slate-700">
                {licenceFilter === 'all' ? (lang === 'fr' ? 'Toutes les licences' : 'All licenses')
                  : licenceFilter === 'active' ? (lang === 'fr' ? 'Licences actives' : 'Active licenses')
                  : licenceFilter === 'expiring' ? (lang === 'fr' ? 'Expirent bientôt' : 'Expiring soon')
                  : licenceFilter === 'expired' ? (lang === 'fr' ? 'Licences expirées' : 'Expired licenses')
                  : licenceFilter === 'revoked' ? (lang === 'fr' ? 'Licences révoquées' : 'Revoked licenses')
                  : (lang === 'fr' ? 'Licences démo' : 'Demo licenses')}
                {' '}({filteredLicences.length})
              </p>
              {licenceFilter !== 'all' && (
                <button onClick={() => setLicenceFilter('all')} className="text-xs text-sky-600 hover:text-sky-700 font-medium">
                  {lang === 'fr' ? 'Voir tout' : 'See all'}
                </button>
              )}
            </div>
            {filteredLicences.length === 0 ? (
              <div className="py-8 text-center">
                <KeyRound className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                <p className="text-sm text-slate-400">{lang === 'fr' ? 'Aucune licence dans cette catégorie.' : 'No licenses in this category.'}</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredLicences.map((lic) => {
                  const daysLeft = Math.ceil((new Date(lic.date_fin).getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
                  return (
                    <div key={lic.id} className="flex items-center justify-between p-4 hover:bg-slate-50/50 transition-colors">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${getLicenceStatusBadge(daysLeft < 0 ? 'expired' : lic.statut)}`}>
                          <KeyRound className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-semibold text-slate-900">{lic.entrepriseNom}</p>
                            {lic.isCompanyWide ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-xs font-semibold text-indigo-700">
                                <Building2 className="w-3 h-3" />
                                {lang === 'fr' ? 'Entreprise (prioritaire)' : 'Company-wide (priority)'}
                              </span>
                            ) : lic.boutiqueNom ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700">
                                <Store className="w-3 h-3 text-slate-400" />
                                {lic.boutiqueNom}
                              </span>
                            ) : null}
                            <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border ${getLicenceStatusBadge(daysLeft < 0 ? 'expired' : lic.statut)}`}>
                              {daysLeft < 0 ? (lang === 'fr' ? 'Expirée' : 'Expired') : getLicenceStatusLabel(lic.statut)}
                            </span>
                            <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border ${getLicenceTypeBadgeClasses(lic.type_licence)}`}>
                              {formatLicenceTypeLabel(lic.type_licence, lang)}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 mt-1 flex-wrap">
                            <span className="flex items-center gap-1 text-xs text-slate-400">
                              <Calendar className="w-3 h-3" />
                              {lic.date_debut} → {lic.date_fin}
                            </span>
                            {lic.statut === 'active' && daysLeft >= 0 && (
                              <span className={`text-xs font-medium ${daysLeft <= 30 ? 'text-amber-600' : daysLeft <= 60 ? 'text-sky-600' : 'text-emerald-600'}`}>
                                {daysLeft} {lang === 'fr' ? 'jours restants' : 'days left'}
                              </span>
                            )}
                            <code className="text-xs font-mono text-slate-400">{lic.cle_licence}</code>
                            {lic.prix != null && (
                              <span className="text-xs font-semibold text-slate-600">{Number(lic.prix).toLocaleString('fr-FR')} FCFA</span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 flex-shrink-0 ml-2">
                        <button
                          onClick={() => openEditLicenceModal(lic)}
                          className="p-2 rounded-lg text-slate-300 hover:text-sky-600 hover:bg-sky-50 transition-colors"
                          title={lang === 'fr' ? 'Modifier' : 'Edit'}
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        {lic.statut === 'active' && (
                          <button
                            onClick={() => handleRevokeLicence(lic.id)}
                            className="p-2 rounded-lg text-slate-300 hover:text-amber-600 hover:bg-amber-50 transition-colors"
                            title={lang === 'fr' ? 'Révoquer' : 'Revoke'}
                          >
                            <Ban className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          onClick={() => handleDeleteLicence(lic.id)}
                          className="p-2 rounded-lg text-slate-300 hover:text-red-500 hover:bg-red-50 transition-colors"
                          title={lang === 'fr' ? 'Supprimer' : 'Delete'}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Global Monnaie payments reconciliation panel */}
          <div className="bg-white rounded-xl border border-slate-100 shadow-sm overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-emerald-600" />
                <p className="text-sm font-semibold text-slate-700">
                  {lang === 'fr'
                    ? `Paiements Global Monnaie (${licencePaiements.length})`
                    : `Global Monnaie Payments (${licencePaiements.length})`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadLicencePaiements()}
                className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 hover:text-sky-700"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {lang === 'fr' ? 'Actualiser' : 'Refresh'}
              </button>
            </div>
            {licencePaiements.length === 0 ? (
              <div className="py-8 text-center">
                <CreditCard className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                <p className="text-sm text-slate-400">
                  {lang === 'fr'
                    ? 'Aucun paiement Global Monnaie enregistré.'
                    : 'No Global Monnaie payments recorded yet.'}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {licencePaiements.map((p) => {
                  const ent = entreprises.find((x) => x.id === p.entreprise_id);
                  const boutiqueNames = (p.boutique_ids || [])
                    .map((bid) => ent?.boutiques.find((b) => b.id === bid)?.nom || 'Boutique')
                    .join(', ');
                  return (
                    <div key={p.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/50">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-slate-900">
                            {ent?.nom ?? `Entreprise #${p.entreprise_id}`}
                          </span>
                          <code className="text-xs font-mono text-slate-500">{p.transaction_ref}</code>
                          <span className={`inline-flex px-2 py-0.5 rounded border text-xs font-medium ${getLicenceTypeBadgeClasses(p.formule)}`}>
                            {formatLicenceTypeLabel(p.formule, lang)}
                          </span>
                          {p.statut === 'paid' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-700">
                              <CheckCircle2 className="w-3 h-3" />
                              {lang === 'fr' ? 'Payé & Activé' : 'Paid & Active'}
                            </span>
                          ) : p.statut === 'pending' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-xs font-medium text-amber-700">
                              <Clock className="w-3 h-3" />
                              {lang === 'fr' ? 'En attente' : 'Pending'}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                              {lang === 'fr' ? 'Échoué' : 'Failed'}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 mt-1">
                          <strong>{p.montant_total.toLocaleString('fr-FR')} FCFA</strong>
                          {' · '}
                          {boutiqueNames || `${p.boutique_ids?.length ?? 1} boutique(s)`}
                          {p.telephone ? ` · ${p.telephone}` : ''}
                          {' · '}
                          {new Date(p.created_at).toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US')}
                        </p>
                      </div>
                      {p.statut === 'pending' && (
                        <button
                          type="button"
                          disabled={activatingPaymentId === p.id}
                          onClick={() => void handleSuperAdminActivatePayment(p.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors disabled:opacity-50 self-start sm:self-center flex-shrink-0"
                        >
                          {activatingPaymentId === p.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Check className="w-3.5 h-3.5" />
                          )}
                          {lang === 'fr' ? 'Confirmer & Activer' : 'Confirm & Activate'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'join_requests' && (
        <div className="space-y-4">
          {joinRequests.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-12 text-center">
              <UserCheck className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              <p className="text-sm text-slate-400">{lang === 'fr' ? 'Aucune demande en attente.' : 'No pending requests.'}</p>
            </div>
          ) : (
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100">
                <p className="text-sm font-semibold text-slate-700">
                  {lang === 'fr' ? 'Demandes d\'adhésion en attente' : 'Pending join requests'} ({joinRequests.length})
                </p>
                <p className="text-xs text-slate-400 mt-0.5">
                  {lang === 'fr' ? 'Ces utilisateurs se sont inscrits avec un nom d\'entreprise existant.' : 'These users signed up with an existing company name.'}
                </p>
              </div>
              <div className="divide-y divide-slate-100">
                {joinRequests.map((req) => (
                  <div key={req.id} className="flex items-center justify-between p-4 hover:bg-slate-50/50 transition-colors">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-lg bg-amber-50 flex items-center justify-center flex-shrink-0">
                        <User className="w-5 h-5 text-amber-600" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">{req.full_name || req.user_email}</p>
                        <div className="flex items-center gap-3 mt-0.5 flex-wrap">
                          {req.full_name && <span className="flex items-center gap-1 text-xs text-slate-500"><Mail className="w-3 h-3" />{req.user_email}</span>}
                          {req.contact && <span className="flex items-center gap-1 text-xs text-slate-400"><Phone className="w-3 h-3" />{req.contact}</span>}
                          <span className="flex items-center gap-1 text-xs text-slate-500">
                            <Building2 className="w-3 h-3" />{req.entreprise_nom}
                          </span>
                          <span className="text-xs text-slate-400">
                            {new Date(req.created_at).toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-US')}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button
                        onClick={() => handleApproveJoinRequest(req.id)}
                        disabled={submitting}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-500 text-white text-xs font-medium hover:bg-emerald-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                        {lang === 'fr' ? 'Approuver' : 'Approve'}
                      </button>
                      <button
                        onClick={() => handleRejectJoinRequest(req.id)}
                        disabled={submitting}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-200 text-red-600 text-xs font-medium hover:bg-red-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <X className="w-3.5 h-3.5" />
                        {lang === 'fr' ? 'Rejeter' : 'Reject'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'usage' && (
        <UsageTab
          stats={usageStats}
          loading={usageLoading}
          sortBy={usageSortBy}
          setSortBy={setUsageSortBy}
          onRefresh={loadUsageStats}
          lang={lang}
        />
      )}

      {activeTab === 'entreprises' && <>
      {/* Pending validation banner */}
      {(() => {
        const pending = entreprises.filter((e) => e.statut === 'pending');
        if (pending.length === 0) return null;
        return (
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-amber-100 flex items-center justify-center flex-shrink-0">
                <Clock className="w-4 h-4 text-amber-600" />
              </div>
              <p className="text-sm font-semibold text-amber-800">
                {lang === 'fr'
                  ? `${pending.length} entreprise${pending.length > 1 ? 's' : ''} en attente de validation`
                  : `${pending.length} compan${pending.length > 1 ? 'ies' : 'y'} pending validation`}
              </p>
            </div>
            <div className="space-y-2">
              {pending.map((e) => {
                const hasGps = e.latitude != null && e.longitude != null;
                const mapUrl = hasGps
                  ? `https://www.openstreetmap.org/export/embed.html?bbox=${e.longitude! - 0.01},${e.latitude! - 0.008},${e.longitude! + 0.01},${e.latitude! + 0.008}&layer=mapnik&marker=${e.latitude},${e.longitude}`
                  : null;
                const gmapsUrl = hasGps
                  ? `https://www.google.com/maps?q=${e.latitude},${e.longitude}`
                  : null;
                return (
                <div key={e.id} className="bg-white rounded-lg border border-amber-100 p-3 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-amber-50 flex items-center justify-center flex-shrink-0">
                        <Building2 className="w-4 h-4 text-amber-600" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">{e.nom}</p>
                        <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                          <span className="flex items-center gap-1 text-xs text-slate-500 truncate"><Crown className="w-3 h-3 text-amber-500 flex-shrink-0" />{e.email}</span>
                          <span className="flex items-center gap-1 text-xs text-slate-400 flex-shrink-0"><Users className="w-3 h-3" />{e.members.length}</span>
                          {e.created_at && (
                            <span className="text-xs text-slate-400 flex-shrink-0">{new Date(e.created_at).toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-US')}</span>
                          )}
                          {hasGps && (
                            <span className="flex items-center gap-1 text-xs text-sky-600 font-medium flex-shrink-0">
                              <MapPin className="w-3 h-3" />
                              {e.latitude!.toFixed(4)}, {e.longitude!.toFixed(4)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0 sm:ml-2">
                      <button
                        onClick={() => handleValidateEntreprise(e.id, e.nom)}
                        disabled={submitting}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-500 text-white text-xs font-medium hover:bg-emerald-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                        {lang === 'fr' ? 'Valider & notifier' : 'Validate & notify'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openWhatsAppModal(e, 'approval')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-green-500 text-white text-xs font-medium hover:bg-green-600 transition-colors"
                        title={lang === 'fr' ? 'Envoyer un message WhatsApp' : 'Send WhatsApp message'}
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        WhatsApp
                      </button>
                      <button
                        onClick={() => handleDeleteEntreprise(e.id, e.nom)}
                        disabled={submitting}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-200 text-red-600 text-xs font-medium hover:bg-red-50 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <X className="w-3.5 h-3.5" />
                        {lang === 'fr' ? 'Refuser' : 'Reject'}
                      </button>
                    </div>
                  </div>
                  {mapUrl && (
                    <div className="space-y-1.5">
                      <iframe
                        src={mapUrl}
                        className="w-full h-48 rounded-lg border border-slate-200"
                        title={`Map — ${e.nom}`}
                        loading="lazy"
                      />
                      {gmapsUrl && (
                        <a
                          href={gmapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs text-sky-600 hover:text-sky-700 font-medium"
                        >
                          <Navigation className="w-3.5 h-3.5" />
                          {lang === 'fr' ? 'Voir sur Google Maps' : 'View on Google Maps'}
                        </a>
                      )}
                    </div>
                  )}
                </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Created member credentials card */}
      {createdMemberCreds && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-emerald-900 flex items-center gap-2 flex-wrap">
                <span>
                  {lang === 'fr'
                    ? `Nouveau membre créé dans « ${createdMemberCreds.entrepriseNom} »`
                    : `New member created in "${createdMemberCreds.entrepriseNom}"`}
                </span>
                {createdMemberCreds.loginVerified && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[11px] font-medium">
                    <Check className="w-3 h-3" />
                    {lang === 'fr' ? 'Connexion vérifiée' : 'Login verified'}
                  </span>
                )}
              </p>
              <p className="text-xs text-emerald-700 mt-0.5">
                {lang === 'fr'
                  ? "Transmettez ces identifiants au membre : il peut se connecter directement via « Connexion »."
                  : 'Share these credentials with the member: they can sign in directly via "Sign In".'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCreatedMemberCreds(null)}
              className="text-emerald-600 hover:text-emerald-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="rounded-lg bg-white border border-emerald-200 p-3 text-xs font-mono space-y-1 text-slate-800">
            <div><span className="text-slate-400">Email :</span> <strong>{createdMemberCreds.email}</strong></div>
            {createdMemberCreds.password && (
              <div className="flex items-center justify-between gap-2">
                <div><span className="text-slate-400">{lang === 'fr' ? 'Mot de passe :' : 'Password:'}</span> <strong>{createdMemberCreds.password}</strong></div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(createdMemberCreds.password ?? '');
                    setCopiedMemberPwOnly(true);
                    setTimeout(() => setCopiedMemberPwOnly(false), 1800);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-sans text-[11px] font-medium"
                >
                  {copiedMemberPwOnly ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  {copiedMemberPwOnly ? (lang === 'fr' ? 'Copié' : 'Copied') : (lang === 'fr' ? 'Copier' : 'Copy')}
                </button>
              </div>
            )}
            <div><span className="text-slate-400">{lang === 'fr' ? 'Rôle :' : 'Role:'}</span> <strong>{ROLE_LABELS[createdMemberCreds.role] ?? createdMemberCreds.role}</strong></div>
          </div>
          {createdMemberCreds.needsEmailConfirmation && (
            <div className="rounded-lg bg-amber-50 border border-amber-300 p-3 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
              <p className="text-xs text-amber-900">
                {lang === 'fr'
                  ? `Attention : Supabase exige une confirmation d'email pour « ${createdMemberCreds.email} ». Si cette adresse n'a pas de boîte mail, confirmez-la dans Supabase → Authentication → Users ou désactivez « Confirm email » dans Authentication → Providers → Email.`
                  : `Warning: Supabase requires email confirmation for "${createdMemberCreds.email}". Confirm it in Supabase → Authentication → Users or disable "Confirm email" in Authentication → Providers → Email.`}
              </p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                const text =
                  lang === 'fr'
                    ? `Bonjour${createdMemberCreds.fullName ? ` ${createdMemberCreds.fullName}` : ''},\nVoici vos identifiants PressingLite (${createdMemberCreds.entrepriseNom}) :\nLien : ${window.location.origin}\nEmail : ${createdMemberCreds.email}\nMot de passe : ${createdMemberCreds.password ?? '(votre mot de passe habituel)'}`
                    : `Hello${createdMemberCreds.fullName ? ` ${createdMemberCreds.fullName}` : ''},\nHere are your PressingLite credentials (${createdMemberCreds.entrepriseNom}):\nURL: ${window.location.origin}\nEmail: ${createdMemberCreds.email}\nPassword: ${createdMemberCreds.password ?? '(your existing password)'}`;
                navigator.clipboard.writeText(text);
                setCopiedMemberCreds(true);
                setTimeout(() => setCopiedMemberCreds(false), 2000);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 transition-colors"
            >
              {copiedMemberCreds ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedMemberCreds ? (lang === 'fr' ? 'Copié !' : 'Copied!') : (lang === 'fr' ? 'Copier les identifiants' : 'Copy credentials')}
            </button>
            {createdMemberCreds.contact && createdMemberCreds.contact.replace(/[^\d]/g, '').length >= 8 && (
              <a
                href={buildWhatsAppUrl(
                  createdMemberCreds.contact,
                  lang === 'fr'
                    ? `Bonjour${createdMemberCreds.fullName ? ` ${createdMemberCreds.fullName}` : ''},\n\nVotre compte membre pour *${createdMemberCreds.entrepriseNom}* sur PressingLite a été créé.\nLien : ${window.location.origin}\nEmail : ${createdMemberCreds.email}\nMot de passe : ${createdMemberCreds.password ?? '(votre mot de passe habituel)'}`
                    : `Hello${createdMemberCreds.fullName ? ` ${createdMemberCreds.fullName}` : ''},\n\nYour team account for *${createdMemberCreds.entrepriseNom}* on PressingLite is ready.\nURL: ${window.location.origin}\nEmail: ${createdMemberCreds.email}\nPassword: ${createdMemberCreds.password ?? '(your existing password)'}`,
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-600 text-white text-xs font-medium hover:bg-green-700 transition-colors"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                {lang === 'fr' ? 'Envoyer par WhatsApp' : 'Send via WhatsApp'}
              </a>
            )}
          </div>
        </div>
      )}

      {/* Duplicate company names alert banner */}
      {(() => {
        const nameCounts = new Map<string, EntrepriseRow[]>();
        for (const ent of entreprises) {
          const key = ent.nom.trim().toLowerCase();
          if (!key) continue;
          const arr = nameCounts.get(key) ?? [];
          arr.push(ent);
          nameCounts.set(key, arr);
        }
        const duplicateGroups = Array.from(nameCounts.values()).filter((g) => g.length > 1);
        if (duplicateGroups.length === 0) return null;
        return (
          <div className="rounded-xl bg-amber-50 border border-amber-300 p-4 space-y-2">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-amber-900">
                  {lang === 'fr'
                    ? `${duplicateGroups.length} doublon(s) d'entreprise détecté(s)`
                    : `${duplicateGroups.length} duplicate company name(s) detected`}
                </p>
                <p className="text-xs text-amber-800 mt-0.5">
                  {lang === 'fr'
                    ? "Cliquez sur un doublon ci-dessous pour filtrer ses fiches, rattacher le membre à la vraie entreprise et supprimer la fiche en double."
                    : 'Click a duplicate below to filter its entries, transfer the member to the main company, and remove the duplicate.'}
                </p>
                <div className="flex flex-wrap gap-2 mt-2">
                  {duplicateGroups.map((group) => (
                    <button
                      key={group[0].nom}
                      type="button"
                      onClick={() => {
                        setSearchQuery(group[0].nom);
                        setStatutFilter('all');
                        const pendingDup = group.find((g) => g.statut === 'pending') ?? group[1];
                        if (pendingDup) setExpandedId(pendingDup.id);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 transition-colors"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      {group[0].nom} ({group.length}×)
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Search & filter bar */}
      <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-3 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-wrap">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={lang === 'fr' ? 'Rechercher par nom, email ou membre…' : 'Search by name, email or member…'}
              className="w-full pl-10 pr-9 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
            />
            {searchQuery && (
              <button onClick={() => setSearchQuery('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <Filter className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
              <select
                value={statutFilter}
                onChange={(e) => setStatutFilter(e.target.value as 'all' | 'active' | 'demo' | 'suspended')}
                className="pl-9 pr-8 py-2.5 rounded-lg border border-slate-200 text-sm font-medium text-slate-600 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent bg-white"
              >
                <option value="all">{lang === 'fr' ? 'Tous statuts' : 'All statuses'}</option>
                <option value="pending">{lang === 'fr' ? 'En attente' : 'Pending'}</option>
                <option value="active">{lang === 'fr' ? 'Actives' : 'Active'}</option>
                <option value="demo">{lang === 'fr' ? 'Démo' : 'Demo'}</option>
                <option value="suspended">{lang === 'fr' ? 'Suspendues' : 'Suspended'}</option>
              </select>
            </div>
            <select
              value={licenceFilterEnt}
              onChange={(e) => setLicenceFilterEnt(e.target.value as 'all' | 'with_active' | 'demo' | 'expiring' | 'expired' | 'no_licence')}
              className="px-3 py-2.5 rounded-lg border border-slate-200 text-sm font-medium text-slate-600 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent bg-white"
            >
              <option value="all">{lang === 'fr' ? 'Toutes licences' : 'All licenses'}</option>
              <option value="with_active">{lang === 'fr' ? 'Licence active' : 'Active license'}</option>
              <option value="demo">{lang === 'fr' ? 'Licence Démo' : 'Demo license'}</option>
              <option value="expiring">{lang === 'fr' ? 'Expirent < 30j' : 'Expiring < 30d'}</option>
              <option value="expired">{lang === 'fr' ? 'Licence expirée' : 'Expired license'}</option>
              <option value="no_licence">{lang === 'fr' ? 'Sans licence' : 'No license'}</option>
            </select>
            <div className="relative">
              <ArrowUpDown className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'name' | 'name_desc' | 'members' | 'licence_end')}
                className="pl-9 pr-8 py-2.5 rounded-lg border border-slate-200 text-sm font-medium text-slate-600 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent bg-white"
              >
                <option value="name">{lang === 'fr' ? 'Nom A→Z' : 'Name A→Z'}</option>
                <option value="name_desc">{lang === 'fr' ? 'Nom Z→A' : 'Name Z→A'}</option>
                <option value="members">{lang === 'fr' ? 'Plus de membres' : 'Most members'}</option>
                <option value="licence_end">{lang === 'fr' ? 'Licence fin proche' : 'License ending soon'}</option>
              </select>
            </div>
          </div>
        </div>
        {(searchQuery || statutFilter !== 'all' || licenceFilterEnt !== 'all') && (
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500">
              {filteredEntreprises.length} / {entreprises.length} {lang === 'fr' ? 'entreprises' : 'companies'}
            </p>
            <button
              onClick={() => { setSearchQuery(''); setStatutFilter('all'); setLicenceFilterEnt('all'); }}
              className="text-xs text-sky-600 hover:text-sky-700 font-medium"
            >
              {lang === 'fr' ? 'Réinitialiser' : 'Reset'}
            </button>
          </div>
        )}
      </div>

      {/* Entreprises list */}
      <div className="bg-white rounded-xl border border-slate-100 shadow-sm overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-6 h-6 text-sky-500 animate-spin" />
          </div>
        ) : entreprises.length === 0 ? (
          <div className="py-12 text-center">
            <Building2 className="w-10 h-10 text-slate-300 mx-auto mb-2" />
            <p className="text-sm text-slate-400">{lang === 'fr' ? 'Aucune entreprise pour le moment.' : 'No company yet.'}</p>
          </div>
        ) : filteredEntreprises.length === 0 ? (
          <div className="py-12 text-center">
            <Search className="w-10 h-10 text-slate-300 mx-auto mb-2" />
            <p className="text-sm text-slate-400">{lang === 'fr' ? 'Aucune entreprise ne correspond à votre recherche.' : 'No company matches your search.'}</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredEntreprises.map((e) => {
              const isExpanded = expandedId === e.id;
              return (
                <div key={e.id}>
                  {/* Entreprise header row */}
                  <button
                    onClick={() => setExpandedId(isExpanded ? null : e.id)}
                    className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 hover:bg-slate-50/50 transition-colors text-left"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-lg bg-sky-50 flex items-center justify-center flex-shrink-0">
                        <Building2 className="w-5 h-5 text-sky-600" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">{e.nom}</p>
                        <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                          <span className="flex items-center gap-1 text-xs text-slate-500 truncate">
                            <Crown className="w-3 h-3 text-amber-500 flex-shrink-0" />
                            {e.email}
                          </span>
                          <span className="flex items-center gap-1 text-xs text-slate-400 flex-shrink-0">
                            <Users className="w-3 h-3" />
                            {e.members.length} {lang === 'fr' ? `membre${e.members.length > 1 ? 's' : ''}` : `member${e.members.length > 1 ? 's' : ''}`}
                          </span>
                          <span className="flex items-center gap-1 text-xs text-sky-600 font-medium flex-shrink-0">
                            <Store className="w-3 h-3" />
                            {e.boutiques.length} {lang === 'fr' ? `boutique${e.boutiques.length > 1 ? 's' : ''}` : `shop${e.boutiques.length > 1 ? 's' : ''}`}
                          </span>
                          {getEntreprisePhone(e) && (
                            <span className="flex items-center gap-1 text-xs text-emerald-600 font-medium flex-shrink-0">
                              <Phone className="w-3 h-3" />
                              {getEntreprisePhone(e)}
                            </span>
                          )}
                          {e.latitude != null && e.longitude != null && (
                            <span className="flex items-center gap-0.5 text-xs text-sky-500 font-medium flex-shrink-0">
                              <MapPin className="w-3 h-3" />GPS
                            </span>
                          )}
                          <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border flex-shrink-0 ${e.statut === 'pending' ? 'bg-amber-100 text-amber-700 border-amber-200' : e.statut === 'demo' ? 'bg-sky-100 text-sky-700 border-sky-200' : e.statut === 'suspended' ? 'bg-red-100 text-red-700 border-red-200' : 'bg-emerald-100 text-emerald-700 border-emerald-200'}`}>
                            {e.statut === 'pending' ? (lang === 'fr' ? 'En attente' : 'Pending') : e.statut === 'demo' ? (lang === 'fr' ? 'Démo' : 'Demo') : e.statut === 'suspended' ? (lang === 'fr' ? 'Suspendue' : 'Suspended') : (lang === 'fr' ? 'Active' : 'Active')}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0 self-end sm:self-auto">
                      <select
                        onClick={(ev) => ev.stopPropagation()}
                        value={e.statut}
                        onChange={(ev) => handleChangeEntrepriseStatut(e.id, ev.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent bg-white"
                      >
                        <option value="pending">{lang === 'fr' ? 'En attente' : 'Pending'}</option>
                        <option value="active">{lang === 'fr' ? 'Active' : 'Active'}</option>
                        <option value="demo">{lang === 'fr' ? 'Démo' : 'Demo'}</option>
                        <option value="suspended">{lang === 'fr' ? 'Suspendue' : 'Suspended'}</option>
                      </select>
                      {e.statut === 'pending' && (
                        <button
                          onClick={(ev) => {
                            ev.stopPropagation();
                            handleValidateEntreprise(e.id, e.nom);
                          }}
                          disabled={submitting}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 text-white text-xs font-medium hover:bg-emerald-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                          title={lang === 'fr' ? 'Valider et notifier via WhatsApp' : 'Validate and notify via WhatsApp'}
                        >
                          <Check className="w-3.5 h-3.5" />
                          {lang === 'fr' ? 'Valider' : 'Validate'}
                        </button>
                      )}
                      {(e.statut === 'active' || e.statut === 'demo' || e.statut === 'pending') && (
                        <button
                          type="button"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            openWhatsAppModal(e, 'approval');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-500 text-white text-xs font-medium hover:bg-green-600 transition-colors"
                          title={lang === 'fr' ? 'Envoyer un message WhatsApp à cette entreprise' : 'Send WhatsApp message to this company'}
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          WhatsApp
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          handlePurgeEntrepriseSales(e.id, e.nom);
                        }}
                        disabled={submitting}
                        className="p-2 rounded-lg text-slate-300 hover:text-amber-600 hover:bg-amber-50 transition-colors disabled:opacity-50"
                        title={lang === 'fr' ? 'Vider toutes les ventes (conserve clients, catalogue et équipe)' : 'Purge all sales (keeps clients, catalog and team)'}
                      >
                        <Eraser className="w-4 h-4" />
                      </button>
                      <button
                        onClick={(ev) => {
                          ev.stopPropagation();
                          handleDeleteEntreprise(e.id, e.nom);
                        }}
                        disabled={submitting}
                        className="p-2 rounded-lg text-slate-300 hover:text-red-500 hover:bg-red-50 transition-colors disabled:opacity-50"
                        title={lang === 'fr' ? "Supprimer l'entreprise" : 'Delete company'}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                      {isExpanded ? (
                        <ChevronDown className="w-5 h-5 text-slate-400" />
                      ) : (
                        <ChevronRight className="w-5 h-5 text-slate-400" />
                      )}
                    </div>
                  </button>

                  {/* Expanded members list */}
                  {isExpanded && (
                    <div className="bg-slate-50/30 border-t border-slate-100 px-4 py-3 space-y-2">
                      {e.statut === 'pending' && e.members.length === 1 && (() => {
                        const matchingEnt = entreprises.find(
                          (other) =>
                            other.id !== e.id &&
                            other.nom.trim().toLowerCase() === e.nom.trim().toLowerCase(),
                        );
                        return (
                          <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="flex items-start gap-2 min-w-0">
                              <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                              <p className="text-xs text-amber-900">
                                {matchingEnt
                                  ? (lang === 'fr'
                                      ? `Doublon détecté : une entreprise « ${matchingEnt.nom} » existe déjà. Rattachez cet utilisateur à son équipe au lieu de valider une nouvelle entreprise.`
                                      : `Duplicate detected: company "${matchingEnt.nom}" already exists. Attach this user to that team instead of approving a duplicate.`)
                                  : (lang === 'fr'
                                      ? 'Cet utilisateur devait-il rejoindre une entreprise existante ? Vous pouvez le rattacher directement.'
                                      : 'Should this user belong to an existing company? You can transfer them directly.')}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => openTransferModal(e.members[0], e)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 transition-colors flex-shrink-0 self-end sm:self-auto"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5" />
                              {matchingEnt
                                ? (lang === 'fr' ? `Rattacher à ${matchingEnt.nom}` : `Attach to ${matchingEnt.nom}`)
                                : (lang === 'fr' ? 'Rattacher à une entreprise' : 'Attach to company')}
                            </button>
                          </div>
                        );
                      })()}
                      {e.members.map((m) => {
                        const RoleIcon = ROLE_ICONS[m.role] ?? UserCog;
                        return (
                          <div key={m.id} className="bg-white rounded-lg border border-slate-100 p-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${ROLE_COLORS[m.role] ?? ROLE_COLORS.commercial}`}>
                                <RoleIcon className="w-4 h-4" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-slate-900 truncate">{m.full_name || m.email}</p>
                                <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                                  {m.full_name && <span className="flex items-center gap-1 text-xs text-slate-500 truncate"><Mail className="w-3 h-3 flex-shrink-0" />{m.email}</span>}
                                  {m.contact && <span className="flex items-center gap-1 text-xs text-slate-400 flex-shrink-0"><Phone className="w-3 h-3" />{m.contact}</span>}
                                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium border flex-shrink-0 ${ROLE_COLORS[m.role] ?? ROLE_COLORS.commercial}`}>{ROLE_LABELS[m.role] ?? m.role}</span>
                                </div>
                              </div>
                              <div className="flex items-center gap-1 flex-shrink-0">
                                {m.contact && (
                                  <button
                                    type="button"
                                    onClick={() => openWhatsAppModal(e, 'approval', { overridePhone: m.contact! })}
                                    className="p-2 rounded-lg text-green-600 hover:bg-green-50 transition-colors"
                                    title={lang === 'fr' ? 'Contacter sur WhatsApp' : 'Contact via WhatsApp'}
                                  >
                                    <MessageCircle className="w-4 h-4" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openTransferModal(m, e)}
                                  className="p-2 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-amber-50 transition-colors"
                                  title={lang === 'fr' ? 'Transférer vers une autre entreprise' : 'Transfer to another company'}
                                >
                                  <ArrowRightLeft className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openResetMemberPwModal(m, e.nom)}
                                  className="p-2 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-amber-50 transition-colors"
                                  title={lang === 'fr' ? 'Mot de passe & activation' : 'Password & activation'}
                                >
                                  <KeyRound className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => openEditModal(m)}
                                  className="p-2 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-50 transition-colors"
                                  title={lang === 'fr' ? 'Modifier le profil' : 'Edit profile'}
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  onClick={() => handleRemoveMember(m.id, e.user_id, m.user_id, m.email)}
                                  className="p-2 rounded-lg text-slate-300 hover:text-red-500 hover:bg-red-50 transition-colors"
                                  title={lang === 'fr' ? 'Supprimer le compte' : 'Delete account'}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 mt-2 pl-11">
                              <select
                                value={m.role}
                                onChange={(ev) => handleChangeRole(m.id, ev.target.value)}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent bg-white"
                              >
                                <option value="admin">{ROLE_LABELS.admin}</option>
                                <option value="gerant">{ROLE_LABELS.gerant}</option>
                                <option value="comptable">{ROLE_LABELS.comptable}</option>
                                <option value="associe">{ROLE_LABELS.associe}</option>
                                <option value="commercial">{ROLE_LABELS.commercial}</option>
                                <option value="collecteur">{ROLE_LABELS.collecteur}</option>
                              </select>
                            </div>
                          </div>
                        );
                      })}
                      <button
                        onClick={() => openAddMemberModal(e.id)}
                        className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border border-dashed border-slate-300 text-sm font-medium text-sky-600 hover:bg-sky-50 hover:border-sky-300 transition-colors"
                      >
                        <UserPlus className="w-4 h-4" />
                        {lang === 'fr' ? 'Créer / Ajouter un utilisateur' : 'Create / Add user'}
                      </button>

                      {/* GPS location section */}
                      {e.latitude != null && e.longitude != null && (() => {
                        const mapUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${e.longitude! - 0.01},${e.latitude! - 0.008},${e.longitude! + 0.01},${e.latitude! + 0.008}&layer=mapnik&marker=${e.latitude},${e.longitude}`;
                        const gmapsUrl = `https://www.google.com/maps?q=${e.latitude},${e.longitude}`;
                        return (
                          <div className="mt-3 pt-3 border-t border-slate-200">
                            <div className="flex items-center justify-between mb-2">
                              <div className="flex items-center gap-2">
                                <MapPin className="w-4 h-4 text-sky-600" />
                                <p className="text-sm font-semibold text-slate-700">{lang === 'fr' ? 'Position GPS' : 'GPS location'}</p>
                              </div>
                              <a
                                href={gmapsUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 text-xs text-sky-600 hover:text-sky-700 font-medium"
                              >
                                <Navigation className="w-3.5 h-3.5" />
                                {lang === 'fr' ? 'Google Maps' : 'Google Maps'}
                              </a>
                            </div>
                            <iframe
                              src={mapUrl}
                              className="w-full h-48 rounded-lg border border-slate-200"
                              title={`Map — ${e.nom}`}
                              loading="lazy"
                            />
                          </div>
                        );
                      })()}

                      {/* Boutiques section (Super Admin-only creation of extra boutiques) */}
                      <div className="mt-3 pt-3 border-t border-slate-200">
                        <div className="flex items-center justify-between mb-2 gap-2">
                          <div className="flex items-center gap-2">
                            <Store className="w-4 h-4 text-sky-600" />
                            <p className="text-sm font-semibold text-slate-700">
                              {lang === 'fr' ? 'Boutiques / Agences' : 'Boutiques / Branches'}
                            </p>
                            <span className="text-xs text-slate-400">({e.boutiques.length})</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => openCreateBoutiqueModal(e)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500 text-white text-xs font-medium hover:bg-sky-600 transition-colors"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            {lang === 'fr' ? 'Ajouter une boutique' : 'Add boutique'}
                          </button>
                        </div>

                        {e.boutiques.length === 0 ? (
                          <p className="text-xs text-slate-400 py-2 text-center bg-white rounded-lg border border-slate-100">
                            {lang === 'fr'
                              ? 'Aucune boutique trouvée (ou migration RLS boutiques non encore exécutée). Cliquez sur « Ajouter une boutique » pour en créer une.'
                              : 'No boutique found (or boutiques RLS migration not applied yet). Click "Add boutique" to create one.'}
                          </p>
                        ) : (
                          <div className="space-y-2">
                            {e.boutiques.map((b) => (
                              <div key={b.id} className="flex items-center justify-between bg-white rounded-lg border border-slate-100 p-3 gap-3">
                                <div className="flex items-center gap-3 min-w-0">
                                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${b.is_default ? 'bg-amber-50 text-amber-600 border border-amber-200' : 'bg-sky-50 text-sky-600 border border-sky-100'}`}>
                                    <Store className="w-4 h-4" />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <p className="text-sm font-medium text-slate-900 truncate">{b.nom}</p>
                                      {b.is_default && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200">
                                          <Star className="w-3 h-3" />
                                          {lang === 'fr' ? 'Principale (Démo)' : 'Primary (Demo)'}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-2.5 mt-0.5 flex-wrap text-xs text-slate-400">
                                      {b.ville && (
                                        <span className="inline-flex items-center gap-1">
                                          <MapPin className="w-3 h-3" />
                                          {[b.adresse, b.ville].filter(Boolean).join(', ')}
                                        </span>
                                      )}
                                      {!b.ville && b.adresse && (
                                        <span className="inline-flex items-center gap-1">
                                          <MapPin className="w-3 h-3" />
                                          {b.adresse}
                                        </span>
                                      )}
                                      {b.telephone && (
                                        <span className="inline-flex items-center gap-1">
                                          <Phone className="w-3 h-3" />
                                          {b.telephone}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>
                                {!b.is_default && e.boutiques.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteBoutiqueForEntreprise(b, e.nom)}
                                    disabled={submitting}
                                    className="p-2 rounded-lg text-slate-300 hover:text-red-500 hover:bg-red-50 transition-colors flex-shrink-0 disabled:opacity-50"
                                    title={lang === 'fr' ? 'Supprimer cette boutique' : 'Delete this boutique'}
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Licences section */}
                      <div className="mt-3 pt-3 border-t border-slate-200">
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <KeyRound className="w-4 h-4 text-sky-600" />
                            <p className="text-sm font-semibold text-slate-700">{lang === 'fr' ? "Licences d'exploitation" : 'Licenses'}</p>
                            <span className="text-xs text-slate-400">({e.licences.length})</span>
                          </div>
                          <button
                            onClick={() => openLicenceModal(e.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500 text-white text-xs font-medium hover:bg-sky-600 transition-colors"
                          >
                            <Plus className="w-3.5 h-3.5" /> {lang === 'fr' ? 'Générer' : 'Generate'}
                          </button>
                        </div>

                        {e.licences.length === 0 ? (
                          <p className="text-xs text-slate-400 py-2 text-center bg-white rounded-lg border border-slate-100">
                            {lang === 'fr' ? 'Aucune licence. Cliquez sur « Générer » pour en créer une.' : 'No license. Click "Generate" to create one.'}
                          </p>
                        ) : (
                          <div className="space-y-2">
                            {e.licences.map((lic) => (
                              <div key={lic.id} className="flex items-center justify-between bg-white rounded-lg border border-slate-100 p-3">
                                <div className="flex items-center gap-3 min-w-0">
                                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${getLicenceStatusBadge(lic.statut)}`}>
                                    <KeyRound className="w-4 h-4" />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <code className="text-xs font-mono font-semibold text-slate-900 truncate">{lic.cle_licence}</code>
                                      <button
                                        onClick={() => copyLicenceKey(lic.cle_licence)}
                                        className="p-1 rounded text-slate-300 hover:text-sky-600 hover:bg-sky-50 transition-colors flex-shrink-0"
                                        title={lang === 'fr' ? 'Copier' : 'Copy'}
                                      >
                                        {copiedKey === lic.cle_licence ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                                      </button>
                                    </div>
                                    <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                                      {!lic.boutique_id ? (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-xs font-semibold text-indigo-700">
                                          <Building2 className="w-3 h-3" />
                                          {lang === 'fr' ? 'Entreprise (prioritaire)' : 'Company-wide (priority)'}
                                        </span>
                                      ) : (() => {
                                        const linkedB = e.boutiques.find((b) => b.id === lic.boutique_id);
                                        return linkedB ? (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700">
                                            <Store className="w-3 h-3 text-slate-400" />
                                            {linkedB.nom}
                                          </span>
                                        ) : null;
                                      })()}
                                      <span className="flex items-center gap-1 text-xs text-slate-400">
                                        <Calendar className="w-3 h-3" />
                                        {lic.date_debut} → {lic.date_fin}
                                      </span>
                                      <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border ${getLicenceStatusBadge(lic.statut)}`}>
                                        {getLicenceStatusLabel(lic.statut)}
                                      </span>
                                      <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border ${getLicenceTypeBadgeClasses(lic.type_licence)}`}>
                                        {formatLicenceTypeLabel(lic.type_licence, lang)}
                                      </span>
                                    </div>
                                    {lic.prix != null && (
                                      <p className="text-xs font-semibold text-emerald-600 mt-1">{Number(lic.prix).toLocaleString('fr-FR')} FCFA</p>
                                    )}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1 flex-shrink-0 ml-2">
                                  <button
                                    type="button"
                                    onClick={() => openEditLicenceModal(lic)}
                                    className="p-2 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-50 transition-colors"
                                    title={lang === 'fr' ? 'Modifier cette licence' : 'Edit this license'}
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openWhatsAppModal(e, 'licence', { licence: lic })}
                                    className="p-2 rounded-lg text-green-600 hover:bg-green-50 transition-colors"
                                    title={lang === 'fr' ? 'Envoyer cette licence par WhatsApp' : 'Send this license via WhatsApp'}
                                  >
                                    <MessageCircle className="w-4 h-4" />
                                  </button>
                                  {lic.statut === 'active' && (
                                    <button
                                      onClick={() => handleRevokeLicence(lic.id)}
                                      className="p-2 rounded-lg text-slate-300 hover:text-amber-600 hover:bg-amber-50 transition-colors"
                                      title={lang === 'fr' ? 'Révoquer' : 'Revoke'}
                                    >
                                      <Ban className="w-4 h-4" />
                                    </button>
                                  )}
                                  <button
                                    onClick={() => handleDeleteLicence(lic.id)}
                                    className="p-2 rounded-lg text-slate-300 hover:text-red-500 hover:bg-red-50 transition-colors"
                                    title={lang === 'fr' ? 'Supprimer' : 'Delete'}
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
      </>}

      {/* Generate licence modal */}
      {showLicenceModal !== null && (() => {
        const targetEnt = entreprises.find((e) => e.id === showLicenceModal);
        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={() => setShowLicenceModal(null)} />
          <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">{lang === 'fr' ? 'Générer une licence d’exploitation' : 'Generate operating license'}</h3>
              <button onClick={() => setShowLicenceModal(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              {targetEnt?.nom} — {lang === 'fr' ? '10 000 FCFA/mois · 50 000 FCFA/semestre · 100 000 FCFA/an.' : '10,000 FCFA/mo · 50,000 FCFA/6mo · 100,000 FCFA/yr.'}
            </p>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                {lang === 'fr' ? 'Portée de la licence' : 'License scope'}
              </label>
              <select
                value={licenceBoutiqueId}
                onChange={(e) => setLicenceBoutiqueId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                <option value="">
                  {lang === 'fr'
                    ? 'Toute l’entreprise — toutes les boutiques (prioritaire)'
                    : 'Entire company — all boutiques (priority)'}
                </option>
                {(targetEnt?.boutiques ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {lang === 'fr' ? `Boutique : ${b.nom}` : `Boutique: ${b.nom}`}
                    {b.is_default ? (lang === 'fr' ? ' (Principale)' : ' (Primary)') : ''}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-400 mt-1">
                {licenceBoutiqueId === ''
                  ? (lang === 'fr'
                      ? 'Une licence définie pour l’entreprise prime automatiquement sur les licences par boutique.'
                      : 'A company-wide license automatically takes precedence over per-boutique licenses.')
                  : (lang === 'fr'
                      ? 'Valable uniquement pour cette boutique (sauf si une licence entreprise active existe).'
                      : 'Applies only to this boutique (unless an active company-wide license exists).')}
              </p>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                {lang === 'fr' ? 'Formule de licence' : 'License plan'}
              </label>
              <div className="grid grid-cols-2 gap-2">
                {([
                  { id: 'demo' as LicenceType, titleFr: 'Démo', titleEn: 'Demo', subFr: '30 jours · 0 FCFA', subEn: '30 days · 0 FCFA' },
                  { id: 'mensuelle' as LicenceType, titleFr: 'Mensuelle', titleEn: 'Monthly', subFr: '1 mois · 10 000 FCFA', subEn: '1 month · 10,000 FCFA' },
                  { id: 'semestrielle' as LicenceType, titleFr: 'Semestrielle', titleEn: '6 Months', subFr: '6 mois · 50 000 FCFA', subEn: '6 months · 50,000 FCFA' },
                  { id: 'annuelle' as LicenceType, titleFr: 'Annuelle', titleEn: 'Annual', subFr: '12 mois · 100 000 FCFA', subEn: '12 months · 100,000 FCFA' },
                ]).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectLicenceType(opt.id)}
                    className={`px-3 py-2 rounded-lg border text-sm font-medium transition-all text-left ${
                      licenceType === opt.id
                        ? 'border-sky-500 bg-sky-50 text-sky-700 ring-1 ring-sky-200'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-semibold">{lang === 'fr' ? opt.titleFr : opt.titleEn}</div>
                    <div className="text-[11px] opacity-75">{lang === 'fr' ? opt.subFr : opt.subEn}</div>
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">{lang === 'fr' ? 'Date de début' : 'Start date'}</label>
                <input
                  type="date"
                  value={licenceStart}
                  onChange={(e) => handleLicenceStartChange(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">{lang === 'fr' ? 'Date de fin' : 'End date'}</label>
                <input
                  type="date"
                  value={licenceEnd}
                  onChange={(e) => setLicenceEnd(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">{lang === 'fr' ? 'Prix (FCFA)' : 'Price (FCFA)'}</label>
              <input
                type="number"
                value={licencePrix}
                onChange={(e) => setLicencePrix(e.target.value)}
                min="0"
                step="1000"
                className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
              />
            </div>
            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setShowLicenceModal(null)}
                className="px-4 py-2.5 rounded-lg border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 transition-colors"
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={() => handleGenerateLicence(showLicenceModal)}
                disabled={generatingLicence || !licenceStart || !licenceEnd}
                className="flex-1 px-4 py-2.5 rounded-lg bg-sky-500 text-white text-sm font-medium hover:bg-sky-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {generatingLicence ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
                {generatingLicence
                  ? (lang === 'fr' ? 'Génération…' : 'Generating…')
                  : (lang === 'fr' ? 'Activer la licence' : 'Activate license')}
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Edit licence modal */}
      {editLicence && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={() => setEditLicence(null)} />
          <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">{lang === 'fr' ? 'Modifier la licence' : 'Edit license'}</h3>
              <button onClick={() => setEditLicence(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex items-center gap-2 bg-slate-50 rounded-lg p-3">
              <KeyRound className="w-4 h-4 text-slate-400 flex-shrink-0" />
              <code className="text-xs font-mono font-semibold text-slate-700 truncate">{editLicence.cle_licence}</code>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                {lang === 'fr' ? 'Portée de la licence' : 'License scope'}
              </label>
              <select
                value={editLicenceBoutiqueId}
                onChange={(e) => setEditLicenceBoutiqueId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                <option value="">
                  {lang === 'fr'
                    ? 'Toute l’entreprise — toutes les boutiques (prioritaire)'
                    : 'Entire company — all boutiques (priority)'}
                </option>
                {(entreprises.find((x) => x.id === editLicence.entreprise_id)?.boutiques ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {lang === 'fr' ? `Boutique : ${b.nom}` : `Boutique: ${b.nom}`}
                    {b.is_default ? (lang === 'fr' ? ' (Principale)' : ' (Primary)') : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">
                {lang === 'fr' ? 'Formule de licence' : 'License plan'}
              </label>
              <div className="grid grid-cols-2 gap-2">
                {([
                  { id: 'demo' as LicenceType, labelFr: 'Démo (30j)', labelEn: 'Demo (30d)' },
                  { id: 'mensuelle' as LicenceType, labelFr: 'Mensuelle (10 000)', labelEn: 'Monthly (10,000)' },
                  { id: 'semestrielle' as LicenceType, labelFr: 'Semestrielle (50 000)', labelEn: '6 Months (50,000)' },
                  { id: 'annuelle' as LicenceType, labelFr: 'Annuelle (100 000)', labelEn: 'Annual (100,000)' },
                ]).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setEditLicenceType(opt.id);
                      if (editLicenceStart) setEditLicenceEnd(computeLicenceEndForType(editLicenceStart, opt.id));
                      setEditLicencePrix(defaultPriceForType(opt.id));
                    }}
                    className={`px-3 py-2 rounded-lg border text-xs font-medium transition-all ${
                      editLicenceType === opt.id
                        ? 'border-sky-500 bg-sky-50 text-sky-700 ring-1 ring-sky-200'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {lang === 'fr' ? opt.labelFr : opt.labelEn}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">{lang === 'fr' ? 'Date de début' : 'Start date'}</label>
                <input
                  type="date"
                  value={editLicenceStart}
                  onChange={(e) => setEditLicenceStart(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">{lang === 'fr' ? 'Date de fin' : 'End date'}</label>
                <input
                  type="date"
                  value={editLicenceEnd}
                  onChange={(e) => setEditLicenceEnd(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
                />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">{lang === 'fr' ? 'Statut' : 'Status'}</label>
              <select
                value={editLicenceStatut}
                onChange={(e) => setEditLicenceStatut(e.target.value as 'active' | 'expired' | 'revoked' | 'demo')}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent bg-white"
              >
                <option value="active">{lang === 'fr' ? 'Active' : 'Active'}</option>
                <option value="demo">{lang === 'fr' ? 'Démo' : 'Demo'}</option>
                <option value="expired">{lang === 'fr' ? 'Expirée' : 'Expired'}</option>
                <option value="revoked">{lang === 'fr' ? 'Révoquée' : 'Revoked'}</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">{lang === 'fr' ? 'Prix (FCFA)' : 'Price (FCFA)'}</label>
              <input
                type="number"
                value={editLicencePrix}
                onChange={(e) => setEditLicencePrix(e.target.value)}
                min="0"
                step="1000"
                placeholder="0"
                className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent"
              />
            </div>
            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setEditLicence(null)}
                className="px-4 py-2.5 rounded-lg border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 transition-colors"
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={handleSaveLicenceEdit}
                disabled={savingLicenceEdit || !editLicenceStart || !editLicenceEnd}
                className="flex-1 px-4 py-2.5 rounded-lg bg-sky-500 text-white text-sm font-medium hover:bg-sky-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {savingLicenceEdit ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                {savingLicenceEdit ? (lang === 'fr' ? 'Enregistrement…' : 'Saving…') : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Individual WhatsApp Composer Modal (auto-opened after company approval or on click) */}
      {whatsAppTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4 py-6 overflow-y-auto">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm"
            onClick={() => {
              setWhatsAppTarget(null);
              setWhatsAppJustApproved(false);
            }}
          />
          <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-lg p-6 space-y-4 my-auto">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-green-100 flex items-center justify-center flex-shrink-0">
                  <MessageCircle className="w-5 h-5 text-green-600" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {lang === 'fr' ? `Message WhatsApp — ${whatsAppTarget.nom}` : `WhatsApp Message — ${whatsAppTarget.nom}`}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {whatsAppTarget.email}
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setWhatsAppTarget(null);
                  setWhatsAppJustApproved(false);
                }}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {whatsAppJustApproved && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 flex items-center gap-2.5">
                <Check className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                <p className="text-xs font-medium text-emerald-800">
                  {lang === 'fr'
                    ? `« ${whatsAppTarget.nom} » est maintenant approuvée ! Envoyez-lui sa confirmation d'activation sur WhatsApp.`
                    : `"${whatsAppTarget.nom}" is now approved! Send them their activation confirmation on WhatsApp.`}
                </p>
              </div>
            )}

            {/* Recipient phone input + member contact chips */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                {lang === 'fr' ? 'Numéro WhatsApp du destinataire' : 'Recipient WhatsApp number'}
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                  <input
                    type="tel"
                    value={whatsAppPhone}
                    onChange={(e) => setWhatsAppPhone(e.target.value)}
                    placeholder={lang === 'fr' ? 'Ex: +225 07 00 00 00 00' : 'e.g. +225 07 00 00 00 00'}
                    className="w-full pl-10 pr-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent"
                  />
                </div>
                {whatsAppPhone.trim() && whatsAppPhone.trim() !== (whatsAppTarget.telephone ?? '').trim() && (
                  <button
                    type="button"
                    onClick={() => handleSaveEntreprisePhone(whatsAppTarget.id, whatsAppPhone)}
                    disabled={savingPhone || !isOnline}
                    className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-50 flex items-center gap-1.5 flex-shrink-0"
                    title={lang === 'fr' ? "Enregistrer ce numéro sur la fiche de l'entreprise" : 'Save this phone number to company profile'}
                  >
                    {savingPhone ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5 text-emerald-600" />}
                    {lang === 'fr' ? 'Mémoriser' : 'Save'}
                  </button>
                )}
              </div>
              {!whatsAppPhone.trim() && (
                <p className="text-xs text-amber-600">
                  {lang === 'fr'
                    ? "Aucun numéro enregistré pour cette entreprise. Saisissez le numéro WhatsApp ci-dessus (avec indicatif, ex: +225...)."
                    : 'No phone number on file for this company. Enter the WhatsApp number above (with country code, e.g. +225...).'}
                </p>
              )}
              {(() => {
                const contacts = [
                  ...(whatsAppTarget.telephone?.trim()
                    ? [{ label: lang === 'fr' ? 'Entreprise' : 'Company', phone: whatsAppTarget.telephone.trim() }]
                    : []),
                  ...whatsAppTarget.members
                    .filter((m) => m.contact?.trim())
                    .map((m) => ({
                      label: m.full_name || ROLE_LABELS[m.role] || m.email,
                      phone: m.contact!.trim(),
                    })),
                ];
                if (contacts.length <= 1) return null;
                return (
                  <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                    <span className="text-[11px] text-slate-400">
                      {lang === 'fr' ? 'Contacts disponibles :' : 'Available contacts:'}
                    </span>
                    {contacts.map((c, idx) => (
                      <button
                        key={`${c.phone}-${idx}`}
                        type="button"
                        onClick={() => setWhatsAppPhone(c.phone)}
                        className={`px-2 py-0.5 rounded text-xs border transition-colors ${
                          whatsAppPhone.trim() === c.phone
                            ? 'bg-green-50 border-green-300 text-green-700 font-medium'
                            : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {c.label}: {c.phone}
                      </button>
                    ))}
                  </div>
                );
              })()}
            </div>

            {/* Template selector */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                {lang === 'fr' ? 'Modèle de message' : 'Message template'}
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {([
                  { id: 'approval', labelFr: 'Approbation', labelEn: 'Approval' },
                  { id: 'licence', labelFr: 'Licence', labelEn: 'License' },
                  { id: 'reminder', labelFr: 'Rappel fin', labelEn: 'Renewal' },
                  { id: 'custom', labelFr: 'Personnalisé', labelEn: 'Custom' },
                ] as { id: WhatsAppTemplateType; labelFr: string; labelEn: string }[]).map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setWhatsAppTemplate(tpl.id);
                      setWhatsAppMessage(buildEntrepriseWhatsAppMessage(whatsAppTarget, tpl.id));
                    }}
                    className={`px-2.5 py-2 rounded-lg text-xs font-medium border transition-colors ${
                      whatsAppTemplate === tpl.id
                        ? 'bg-green-50 border-green-300 text-green-700'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {lang === 'fr' ? tpl.labelFr : tpl.labelEn}
                  </button>
                ))}
              </div>
            </div>

            {/* Editable message body */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                {lang === 'fr' ? 'Contenu du message' : 'Message content'}
              </label>
              <textarea
                rows={7}
                value={whatsAppMessage}
                onChange={(e) => setWhatsAppMessage(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent resize-y"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setWhatsAppTarget(null);
                  setWhatsAppJustApproved(false);
                }}
                className="px-4 py-2.5 rounded-lg border border-slate-200 text-slate-600 text-sm font-medium hover:bg-slate-50 transition-colors"
              >
                {t('common.cancel')}
              </button>
              {whatsAppPhone.replace(/[^\d]/g, '').length >= 8 && whatsAppMessage.trim() ? (
                <a
                  href={buildWhatsAppUrl(whatsAppPhone, whatsAppMessage)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    setSentWhatsAppIds((prev) => (prev.includes(whatsAppTarget.id) ? prev : [...prev, whatsAppTarget.id]));
                    setWhatsAppTarget(null);
                    setWhatsAppJustApproved(false);
                  }}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-green-600 text-white text-sm font-semibold hover:bg-green-700 transition-colors shadow-sm"
                >
                  <Send className="w-4 h-4" />
                  {lang === 'fr' ? 'Envoyer sur WhatsApp' : 'Send on WhatsApp'}
                  <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-slate-200 text-slate-400 text-sm font-semibold cursor-not-allowed"
                >
                  <Send className="w-4 h-4" />
                  {lang === 'fr' ? 'Envoyer sur WhatsApp' : 'Send on WhatsApp'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Approved Companies WhatsApp Directory / Broadcast Modal */}
      {showApprovedWhatsAppModal && (() => {
        const approvedList = entreprises.filter((e) => {
          if (e.statut !== 'active' && e.statut !== 'demo') return false;
          if (!broadcastSearch.trim()) return true;
          const q = broadcastSearch.trim().toLowerCase();
          return (
            e.nom.toLowerCase().includes(q) ||
            e.email.toLowerCase().includes(q) ||
            getEntreprisePhone(e).toLowerCase().includes(q)
          );
        });

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center px-4 py-6 overflow-y-auto">
            <div
              className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm"
              onClick={() => setShowApprovedWhatsAppModal(false)}
            />
            <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-2xl p-6 space-y-4 my-auto max-h-[90vh] flex flex-col">
              <div className="flex items-start justify-between gap-3 flex-shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-green-100 flex items-center justify-center flex-shrink-0">
                    <MessageCircle className="w-5 h-5 text-green-600" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">
                      {lang === 'fr' ? 'WhatsApp — Entreprises approuvées' : 'WhatsApp — Approved Companies'}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {lang === 'fr'
                        ? 'Personnalisez le message (variables {nom} et {email}) puis cliquez sur Envoyer pour chaque entreprise approuvée.'
                        : 'Customize the message ({nom} and {email} placeholders) then click Send for each approved company.'}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setShowApprovedWhatsAppModal(false)}
                  className="text-slate-400 hover:text-slate-600"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Template pills + message editor */}
              <div className="space-y-2 flex-shrink-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {([
                    { id: 'approval', labelFr: 'Confirmation approbation', labelEn: 'Approval confirmation' },
                    { id: 'reminder', labelFr: 'Rappel licence', labelEn: 'License reminder' },
                    { id: 'custom', labelFr: 'Annonce générale', labelEn: 'General announcement' },
                  ] as { id: WhatsAppTemplateType; labelFr: string; labelEn: string }[]).map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        setBroadcastTemplate(tpl.id);
                        setBroadcastMessage(getDefaultBroadcastTemplate(tpl.id));
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        broadcastTemplate === tpl.id
                          ? 'bg-green-50 border-green-300 text-green-700'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {lang === 'fr' ? tpl.labelFr : tpl.labelEn}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={4}
                  value={broadcastMessage}
                  onChange={(e) => setBroadcastMessage(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent resize-y"
                />
              </div>

              {/* Search bar */}
              <div className="relative flex-shrink-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  value={broadcastSearch}
                  onChange={(e) => setBroadcastSearch(e.target.value)}
                  placeholder={lang === 'fr' ? 'Filtrer les entreprises approuvées…' : 'Filter approved companies…'}
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent"
                />
              </div>

              {/* Approved companies list */}
              <div className="overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-xl flex-1 min-h-[180px]">
                {approvedList.length === 0 ? (
                  <div className="py-10 text-center text-sm text-slate-400">
                    {lang === 'fr' ? 'Aucune entreprise approuvée trouvée.' : 'No approved company found.'}
                  </div>
                ) : (
                  approvedList.map((e) => {
                    const defaultPhone = getEntreprisePhone(e);
                    const currentPhone = inlinePhones[e.id] !== undefined ? inlinePhones[e.id] : defaultPhone;
                    const validDigits = currentPhone.replace(/[^\d]/g, '').length >= 8;
                    const personalizedMsg = broadcastMessage
                      .replace(/\{nom\}/g, e.nom)
                      .replace(/\{email\}/g, e.email);
                    const wasSent = sentWhatsAppIds.includes(e.id);

                    return (
                      <div key={e.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-slate-50/60">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-semibold text-slate-900 truncate">{e.nom}</p>
                            <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium border ${e.statut === 'demo' ? 'bg-sky-50 text-sky-700 border-sky-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                              {e.statut === 'demo' ? (lang === 'fr' ? 'Démo' : 'Demo') : 'Active'}
                            </span>
                            {wasSent && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-green-100 text-green-700 text-[11px] font-semibold">
                                <Check className="w-3 h-3" /> {lang === 'fr' ? 'Envoyé' : 'Sent'}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 truncate">{e.email}</p>
                        </div>

                        <div className="flex items-center gap-2 flex-shrink-0">
                          <input
                            type="tel"
                            value={currentPhone}
                            onChange={(ev) => setInlinePhones((prev) => ({ ...prev, [e.id]: ev.target.value }))}
                            placeholder="+225 07..."
                            className="w-36 sm:w-40 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-green-500"
                          />
                          {currentPhone.trim() && currentPhone.trim() !== (e.telephone ?? '').trim() && (
                            <button
                              type="button"
                              onClick={() => handleSaveEntreprisePhone(e.id, currentPhone)}
                              disabled={savingPhone || !isOnline}
                              className="p-1.5 rounded-lg border border-slate-200 text-emerald-600 hover:bg-emerald-50 transition-colors"
                              title={lang === 'fr' ? 'Mémoriser ce numéro' : 'Save phone'}
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {validDigits && personalizedMsg.trim() ? (
                            <a
                              href={buildWhatsAppUrl(currentPhone, personalizedMsg)}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => setSentWhatsAppIds((prev) => (prev.includes(e.id) ? prev : [...prev, e.id]))}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-600 text-white text-xs font-medium hover:bg-green-700 transition-colors"
                            >
                              <Send className="w-3.5 h-3.5" />
                              {lang === 'fr' ? 'Envoyer' : 'Send'}
                            </a>
                          ) : (
                            <button
                              type="button"
                              disabled
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 text-slate-400 text-xs font-medium cursor-not-allowed"
                            >
                              <Send className="w-3.5 h-3.5" />
                              {lang === 'fr' ? 'Numéro requis' : 'Phone needed'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="flex items-center justify-between pt-1 flex-shrink-0">
                <span className="text-xs text-slate-400">
                  {sentWhatsAppIds.length > 0
                    ? (lang === 'fr' ? `${sentWhatsAppIds.length} message(s) ouvert(s) sur WhatsApp` : `${sentWhatsAppIds.length} message(s) opened in WhatsApp`)
                    : ''}
                </span>
                <button
                  type="button"
                  onClick={() => setShowApprovedWhatsAppModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors"
                >
                  {lang === 'fr' ? 'Fermer' : 'Close'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

function formatUsageDateTime(
  iso: string | null | undefined,
  fr: boolean,
): { dateTimeLabel: string; relativeLabel: string; daysSince: number } {
  if (!iso) {
    return { dateTimeLabel: '—', relativeLabel: fr ? 'Aucune donnée' : 'No data', daysSince: 9999 };
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return { dateTimeLabel: '—', relativeLabel: fr ? 'Aucune donnée' : 'No data', daysSince: 9999 };
  }

  const locale = fr ? 'fr-FR' : 'en-US';
  const datePart = d.toLocaleDateString(locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
  const timePart = d.toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: !fr,
  });
  const dateTimeLabel = fr ? `${datePart} à ${timePart}` : `${datePart}, ${timePart}`;

  const now = new Date();
  const diffMs = Math.max(0, now.getTime() - d.getTime());
  const minsSince = Math.floor(diffMs / 60000);
  const hoursSince = Math.floor(diffMs / 3600000);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const daysSince = Math.max(0, Math.round((startOfToday - startOfTarget) / 86400000));

  let relativeLabel: string;
  if (minsSince < 2) {
    relativeLabel = fr ? "À l'instant" : 'Just now';
  } else if (minsSince < 60) {
    relativeLabel = fr ? `Il y a ${minsSince} min` : `${minsSince}m ago`;
  } else if (daysSince === 0) {
    relativeLabel = fr ? `Aujourd'hui (il y a ${hoursSince}h)` : `Today (${hoursSince}h ago)`;
  } else if (daysSince === 1) {
    relativeLabel = fr ? 'Hier' : 'Yesterday';
  } else if (daysSince < 30) {
    relativeLabel = fr ? `Il y a ${daysSince} j` : `${daysSince}d ago`;
  } else if (daysSince < 365) {
    const months = Math.floor(daysSince / 30);
    relativeLabel = fr ? `Il y a ${months} mois` : `${months}mo ago`;
  } else {
    const years = Math.floor(daysSince / 365);
    relativeLabel = fr ? `Il y a ${years} an${years > 1 ? 's' : ''}` : `${years}y ago`;
  }

  return { dateTimeLabel, relativeLabel, daysSince };
}

function UsageTab({
  stats,
  loading,
  sortBy,
  setSortBy,
  onRefresh,
  lang,
}: {
  stats: UsageStats[];
  loading: boolean;
  sortBy: 'depots' | 'revenue' | 'clients' | 'articles' | 'activity' | 'name';
  setSortBy: (v: 'depots' | 'revenue' | 'clients' | 'articles' | 'activity' | 'name') => void;
  onRefresh: () => void;
  lang: 'fr' | 'en';
}) {
  const fr = lang === 'fr';

  const sorted = [...stats].sort((a, b) => {
    switch (sortBy) {
      case 'depots': return b.total_depots - a.total_depots;
      case 'revenue': return Number(b.total_revenue) - Number(a.total_revenue);
      case 'clients': return b.total_clients - a.total_clients;
      case 'articles': return b.total_articles - a.total_articles;
      case 'activity': return new Date(b.last_activity).getTime() - new Date(a.last_activity).getTime();
      case 'name': return a.ent_nom.localeCompare(b.ent_nom);
    }
  });

  const mostRecentUsage = stats.reduce<UsageStats | null>((latest, cur) => {
    if (!cur.last_activity) return latest;
    if (!latest || !latest.last_activity) return cur;
    return new Date(cur.last_activity).getTime() > new Date(latest.last_activity).getTime() ? cur : latest;
  }, null);

  const totals = {
    depots: stats.reduce((s, e) => s + e.total_depots, 0),
    revenue: stats.reduce((s, e) => s + Number(e.total_revenue), 0),
    clients: stats.reduce((s, e) => s + e.total_clients, 0),
    articles: stats.reduce((s, e) => s + e.total_articles, 0),
    boutiques: stats.reduce((s, e) => s + e.total_boutiques, 0),
    commande: stats.reduce((s, e) => s + e.depots_commande, 0),
    enCours: stats.reduce((s, e) => s + e.depots_en_cours, 0),
    collecte: stats.reduce((s, e) => s + e.depots_collecte, 0),
    retire: stats.reduce((s, e) => s + e.depots_retire, 0),
  };

  const idleCompanies = stats.filter((e) => e.total_depots === 0);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="w-6 h-6 text-sky-500 animate-spin" />
      </div>
    );
  }

  if (stats.length === 0) {
    return (
      <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-12 text-center">
        <Activity className="w-10 h-10 text-slate-300 mx-auto mb-2" />
        <p className="text-sm text-slate-400">{fr ? 'Aucune donnée d\'utilisation disponible.' : 'No usage data available.'}</p>
      </div>
    );
  }

  const latestFormatted = mostRecentUsage ? formatUsageDateTime(mostRecentUsage.last_activity, fr) : null;

  return (
    <div className="space-y-4">
      {/* Last software usage banner */}
      {mostRecentUsage && latestFormatted && (
        <div className="bg-white rounded-xl border border-sky-200/80 shadow-sm p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-100 flex items-center justify-center flex-shrink-0">
              <Clock className="w-5 h-5 text-sky-600" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-sky-700">
                {fr ? 'Dernière utilisation du logiciel' : 'Last software usage'}
              </p>
              <div className="flex items-center gap-2 flex-wrap mt-0.5">
                <span className="text-sm sm:text-base font-bold text-slate-900 font-mono">
                  {latestFormatted.dateTimeLabel}
                </span>
                <span className="text-xs text-slate-500">
                  — <strong className="font-semibold text-slate-700">{mostRecentUsage.ent_nom}</strong> ({latestFormatted.relativeLabel})
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors flex-shrink-0 self-start sm:self-auto"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {fr ? 'Actualiser' : 'Refresh'}
          </button>
        </div>
      )}

      {/* KPI cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="p-4 rounded-xl border border-slate-100 bg-white">
          <div className="w-8 h-8 rounded-lg bg-sky-100 flex items-center justify-center mb-2"><ShoppingBag className="w-4 h-4 text-sky-600" /></div>
          <p className="text-2xl font-bold text-slate-900">{totals.depots.toLocaleString('fr-FR')}</p>
          <p className="text-xs text-slate-500 mt-0.5">{fr ? 'Dépôts' : 'Deposits'}</p>
        </div>
        <div className="p-4 rounded-xl border border-slate-100 bg-white">
          <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center mb-2"><DollarSign className="w-4 h-4 text-emerald-600" /></div>
          <p className="text-2xl font-bold text-emerald-600">{Number(totals.revenue).toLocaleString('fr-FR')}</p>
          <p className="text-xs text-slate-500 mt-0.5">{fr ? 'CA total (FCFA)' : 'Total rev. (FCFA)'}</p>
        </div>
        <div className="p-4 rounded-xl border border-slate-100 bg-white">
          <div className="w-8 h-8 rounded-lg bg-violet-100 flex items-center justify-center mb-2"><Users className="w-4 h-4 text-violet-600" /></div>
          <p className="text-2xl font-bold text-slate-900">{totals.clients.toLocaleString('fr-FR')}</p>
          <p className="text-xs text-slate-500 mt-0.5">{fr ? 'Clients' : 'Clients'}</p>
        </div>
        <div className="p-4 rounded-xl border border-slate-100 bg-white">
          <div className="w-8 h-8 rounded-lg bg-amber-100 flex items-center justify-center mb-2"><Package className="w-4 h-4 text-amber-600" /></div>
          <p className="text-2xl font-bold text-slate-900">{totals.articles.toLocaleString('fr-FR')}</p>
          <p className="text-xs text-slate-500 mt-0.5">{fr ? 'Articles' : 'Items'}</p>
        </div>
        <div className="p-4 rounded-xl border border-slate-100 bg-white">
          <div className="w-8 h-8 rounded-lg bg-sky-100 flex items-center justify-center mb-2"><Store className="w-4 h-4 text-sky-600" /></div>
          <p className="text-2xl font-bold text-slate-900">{totals.boutiques}</p>
          <p className="text-xs text-slate-500 mt-0.5">{fr ? 'Boutiques' : 'Shops'}</p>
        </div>
      </div>

      {/* Status breakdown */}
      <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-4">
        <p className="text-sm font-semibold text-slate-700 mb-3">{fr ? 'Répartition des dépôts par statut' : 'Deposit status breakdown'}</p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="flex items-center gap-2">
            <div className="w-3 h-3 rounded-full bg-sky-400 flex-shrink-0" />
            <div>
              <p className="text-sm font-bold text-slate-900">{totals.commande}</p>
              <p className="text-xs text-slate-500">{fr ? 'Commandes' : 'Orders'}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-3 h-3 rounded-full bg-amber-400 flex-shrink-0" />
            <div>
              <p className="text-sm font-bold text-slate-900">{totals.enCours}</p>
              <p className="text-xs text-slate-500">{fr ? 'En traitement' : 'Processing'}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-3 h-3 rounded-full bg-violet-400 flex-shrink-0" />
            <div>
              <p className="text-sm font-bold text-slate-900">{totals.collecte}</p>
              <p className="text-xs text-slate-500">{fr ? 'Collectés' : 'Collected'}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-3 h-3 rounded-full bg-emerald-400 flex-shrink-0" />
            <div>
              <p className="text-sm font-bold text-slate-900">{totals.retire}</p>
              <p className="text-xs text-slate-500">{fr ? 'Retirés' : 'Picked up'}</p>
            </div>
          </div>
        </div>
        {(totals.depots > 0) && (
          <div className="mt-3 h-2 rounded-full bg-slate-100 overflow-hidden flex">
            <div className="bg-sky-400" style={{ width: `${(totals.commande / totals.depots) * 100}%` }} />
            <div className="bg-amber-400" style={{ width: `${(totals.enCours / totals.depots) * 100}%` }} />
            <div className="bg-violet-400" style={{ width: `${(totals.collecte / totals.depots) * 100}%` }} />
            <div className="bg-emerald-400" style={{ width: `${(totals.retire / totals.depots) * 100}%` }} />
          </div>
        )}
      </div>

      {/* Sort selector */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <p className="text-sm font-semibold text-slate-700">
          {fr ? 'Utilisation par entreprise' : 'Usage by company'} <span className="text-slate-400 font-normal">({stats.length})</span>
        </p>
        <div className="flex items-center gap-2">
          <ArrowDownUp className="w-3.5 h-3.5 text-slate-400" />
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'depots' | 'revenue' | 'clients' | 'articles' | 'activity' | 'name')}
            className="px-3 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-600 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent bg-white"
          >
            <option value="depots">{fr ? 'Plus de dépôts' : 'Most deposits'}</option>
            <option value="revenue">{fr ? 'Plus grand CA' : 'Highest revenue'}</option>
            <option value="clients">{fr ? 'Plus de clients' : 'Most clients'}</option>
            <option value="articles">{fr ? 'Plus d\'articles' : 'Most items'}</option>
            <option value="activity">{fr ? 'Dernière utilisation (récent → ancien)' : 'Last used (recent → old)'}</option>
            <option value="name">{fr ? 'Nom A→Z' : 'Name A→Z'}</option>
          </select>
        </div>
      </div>

      {/* Usage table — desktop */}
      <div className="hidden md:block bg-white rounded-xl border border-slate-100 shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-100">
            <tr className="text-left text-[11px] font-semibold text-slate-500 uppercase tracking-wide whitespace-nowrap">
              <th className="px-3 py-2.5">{fr ? 'Entreprise' : 'Company'}</th>
              <th className="px-2.5 py-2.5 text-right">{fr ? 'Dépôts' : 'Deposits'}</th>
              <th className="px-2.5 py-2.5 text-right">{fr ? 'Clients' : 'Clients'}</th>
              <th className="px-2.5 py-2.5 text-right">{fr ? 'Articles' : 'Items'}</th>
              <th className="px-2.5 py-2.5 text-right">{fr ? 'Boutiques' : 'Shops'}</th>
              <th className="px-2.5 py-2.5 text-right">CA (FCFA)</th>
              <th className="px-3 py-2.5 text-right">{fr ? 'Dernière utilisation' : 'Last used'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-50">
            {sorted.map((e) => {
              const formatted = formatUsageDateTime(e.last_activity, fr);
              const isActive = formatted.daysSince <= 7;
              return (
                <tr key={e.entreprise_id} className="hover:bg-slate-50/50 transition-colors">
                  <td className="px-3 py-2.5 max-w-[240px] lg:max-w-[300px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <Building2 className="w-4 h-4 text-sky-400 flex-shrink-0" />
                      <span className="font-medium text-slate-900 truncate" title={e.ent_nom}>
                        {e.ent_nom}
                      </span>
                      <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border flex-shrink-0 ${e.ent_statut === 'active' ? 'bg-emerald-50 text-emerald-600 border-emerald-200' : e.ent_statut === 'demo' ? 'bg-sky-50 text-sky-600 border-sky-200' : e.ent_statut === 'suspended' ? 'bg-red-50 text-red-600 border-red-200' : 'bg-amber-50 text-amber-600 border-amber-200'}`}>
                        {e.ent_statut === 'pending' ? (fr ? 'Attente' : 'Pending') : e.ent_statut === 'demo' ? (fr ? 'Démo' : 'Demo') : e.ent_statut === 'suspended' ? (fr ? 'Susp.' : 'Susp.') : (fr ? 'Active' : 'Active')}
                      </span>
                    </div>
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-medium text-slate-700 whitespace-nowrap tabular-nums">
                    {e.total_depots.toLocaleString('fr-FR')}
                  </td>
                  <td className="px-2.5 py-2.5 text-right text-slate-600 whitespace-nowrap tabular-nums">
                    {e.total_clients.toLocaleString('fr-FR')}
                  </td>
                  <td className="px-2.5 py-2.5 text-right text-slate-600 whitespace-nowrap tabular-nums">
                    {e.total_articles.toLocaleString('fr-FR')}
                  </td>
                  <td className="px-2.5 py-2.5 text-right text-slate-600 whitespace-nowrap tabular-nums">
                    {e.total_boutiques}
                  </td>
                  <td className="px-2.5 py-2.5 text-right font-medium text-emerald-600 whitespace-nowrap tabular-nums">
                    {Number(e.total_revenue).toLocaleString('fr-FR')}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    <p className={`text-xs font-mono ${isActive ? 'text-emerald-700 font-semibold' : formatted.daysSince <= 30 ? 'text-slate-700 font-medium' : 'text-slate-500'}`}>
                      {formatted.dateTimeLabel}
                    </p>
                    <p className={`text-[11px] mt-0.5 ${isActive ? 'text-emerald-600' : 'text-slate-400'}`}>
                      {formatted.relativeLabel}
                    </p>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Usage cards — mobile & tablet */}
      <div className="md:hidden space-y-2">
        {sorted.map((e) => {
          const formatted = formatUsageDateTime(e.last_activity, fr);
          const isActive = formatted.daysSince <= 7;
          return (
            <div key={e.entreprise_id} className="bg-white rounded-xl border border-slate-100 shadow-sm p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Building2 className="w-4 h-4 text-sky-400 flex-shrink-0" />
                  <span className="text-sm font-semibold text-slate-900 truncate">{e.ent_nom}</span>
                </div>
                <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border flex-shrink-0 ${e.ent_statut === 'active' ? 'bg-emerald-50 text-emerald-600 border-emerald-200' : e.ent_statut === 'demo' ? 'bg-sky-50 text-sky-600 border-sky-200' : e.ent_statut === 'suspended' ? 'bg-red-50 text-red-600 border-red-200' : 'bg-amber-50 text-amber-600 border-amber-200'}`}>
                  {e.ent_statut === 'pending' ? (fr ? 'Attente' : 'Pending') : e.ent_statut === 'demo' ? (fr ? 'Démo' : 'Demo') : e.ent_statut === 'suspended' ? (fr ? 'Susp.' : 'Susp.') : (fr ? 'Active' : 'Active')}
                </span>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 text-center">
                <div className="bg-slate-50 rounded-lg py-1.5 px-1">
                  <p className="text-sm font-bold text-slate-900 tabular-nums">{e.total_depots.toLocaleString('fr-FR')}</p>
                  <p className="text-[10px] text-slate-500">{fr ? 'Dépôts' : 'Deposits'}</p>
                </div>
                <div className="bg-slate-50 rounded-lg py-1.5 px-1">
                  <p className="text-sm font-bold text-slate-900 tabular-nums">{e.total_clients.toLocaleString('fr-FR')}</p>
                  <p className="text-[10px] text-slate-500">{fr ? 'Clients' : 'Clients'}</p>
                </div>
                <div className="bg-slate-50 rounded-lg py-1.5 px-1">
                  <p className="text-sm font-bold text-slate-900 tabular-nums">{e.total_articles.toLocaleString('fr-FR')}</p>
                  <p className="text-[10px] text-slate-500">{fr ? 'Articles' : 'Items'}</p>
                </div>
                <div className="bg-slate-50 rounded-lg py-1.5 px-1">
                  <p className="text-sm font-bold text-slate-900 tabular-nums">{e.total_boutiques}</p>
                  <p className="text-[10px] text-slate-500">{fr ? 'Boutiques' : 'Shops'}</p>
                </div>
                <div className="bg-slate-50 rounded-lg py-1.5 px-1 col-span-2 sm:col-span-1">
                  <p className="text-sm font-bold text-emerald-600 tabular-nums">{Number(e.total_revenue).toLocaleString('fr-FR')}</p>
                  <p className="text-[10px] text-slate-500">CA (FCFA)</p>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-50 text-xs">
                <span className={`inline-flex items-center gap-1.5 font-mono ${isActive ? 'text-emerald-700 font-semibold' : 'text-slate-600'}`}>
                  <Clock className="w-3.5 h-3.5 flex-shrink-0" />
                  {formatted.dateTimeLabel}
                </span>
                <span className={isActive ? 'text-emerald-600 font-medium' : 'text-slate-400'}>
                  {formatted.relativeLabel}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Idle companies summary */}
      {idleCompanies.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
          <div className="flex items-center gap-2 mb-1">
            <Clock className="w-4 h-4 text-amber-600 flex-shrink-0" />
            <p className="text-sm font-semibold text-amber-800">
              {fr ? `${idleCompanies.length} entreprise${idleCompanies.length > 1 ? 's' : ''} sans activité` : `${idleCompanies.length} compan${idleCompanies.length > 1 ? 'ies' : 'y'} with no activity`}
            </p>
          </div>
          <p className="text-xs text-amber-700">
            {fr ? 'Aucun dépôt enregistré. ' : 'No deposits recorded. '}
            {idleCompanies.slice(0, 5).map((e) => e.ent_nom).join(', ')}
            {idleCompanies.length > 5 && ` ${fr ? 'et' : 'and'} ${idleCompanies.length - 5} ${fr ? 'autres' : 'more'}`}
          </p>
        </div>
      )}
    </div>
  );
}
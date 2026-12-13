import { useState, useEffect, useMemo, useCallback } from 'react';
import { useI18n } from '@/lib/i18n';
import { useAuth } from '@/lib/auth';
import { db } from '@/lib/db';
import { useRealtimeSync } from '@/hooks/useRealtimeSync';
import {
  DepotWithArticles,
  TypeTraitement,
  Entreprise,
  formatPrice,
  formatDateShort,
  getTraitementLabelById,
} from '@/types';
import { PrintableReport, printReport, type ReportData } from '@/components/PrintableReport';
import {
  computeInventaireTotals,
  computePointageStatut,
  deleteInventaireRecord,
  fetchInventairesHistory,
  formatPeriodeMoisLabel,
  saveInventaireRecord,
  type InventaireLigne,
  type InventaireRecord,
} from '@/lib/inventaires';
import { exportInventoryAuditPdf, exportVirtualStockPdf } from '@/lib/inventairePdf';
import {
  PackageSearch,
  Search,
  Printer,
  FileDown,
  Shirt,
  ChevronDown,
  Clock,
  Calendar,
  Wallet,
  Boxes,
  Loader2,
  ClipboardCheck,
  History,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RotateCcw,
  CheckCheck,
  Save,
  Trash2,
  User,
  FileText,
  Filter,
  Info,
} from 'lucide-react';

type ActiveTab = 'stock' | 'audit' | 'history';
type AuditFilter = 'all' | 'pending' | 'matched' | 'discrepancy';

interface LineAuditDraft {
  piecesPhysiques: number | null;
  observation: string;
}

function getCurrentPeriodeMois(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function formatDateTime(iso: string, lang: 'fr' | 'en'): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function Inventaire() {
  const { lang } = useI18n();
  const { tenantId, currentBoutique, user, role, isSuperAdmin } = useAuth();

  const isReadOnly = role === 'associe';
  const canDeleteHistory =
    !isReadOnly && (isSuperAdmin || role === 'admin' || role === 'gerant');

  const [activeTab, setActiveTab] = useState<ActiveTab>('stock');
  const [depots, setDepots] = useState<DepotWithArticles[]>([]);
  const [typesTraitement, setTypesTraitement] = useState<TypeTraitement[]>([]);
  const [entreprise, setEntreprise] = useState<Entreprise | null>(null);
  const [history, setHistory] = useState<InventaireRecord[]>([]);
  const [operatorName, setOperatorName] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [exportingPdf, setExportingPdf] = useState<string | null>(null);

  // Feedback banner
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);

  // Tab 1: Virtual Stock state
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Tab 2: Monthly Physical vs Virtual Reconciliation state
  const [periodeMois, setPeriodeMois] = useState<string>(getCurrentPeriodeMois);
  const [customTitleEdited, setCustomTitleEdited] = useState(false);
  const [auditTitle, setAuditTitle] = useState<string>(() =>
    `Inventaire mensuel — ${formatPeriodeMoisLabel(getCurrentPeriodeMois(), 'fr')}`,
  );
  const [generalNotes, setGeneralNotes] = useState('');
  const [drafts, setDrafts] = useState<Record<string, LineAuditDraft>>({});
  const [auditSearch, setAuditSearch] = useState('');
  const [auditFilter, setAuditFilter] = useState<AuditFilter>('all');
  const [savingAudit, setSavingAudit] = useState(false);

  // Tab 3: History state
  const [historySearch, setHistorySearch] = useState('');
  const [historyMonthFilter, setHistoryMonthFilter] = useState<string>('all');
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [onlyDiscrepanciesByHistory, setOnlyDiscrepanciesByHistory] = useState<
    Record<string, boolean>
  >({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Auto-update default title when period or language changes unless user customized it
  useEffect(() => {
    if (!customTitleEdited) {
      const label = formatPeriodeMoisLabel(periodeMois, lang);
      setAuditTitle(
        lang === 'fr' ? `Inventaire mensuel — ${label}` : `Monthly inventory — ${label}`,
      );
    }
  }, [periodeMois, lang, customTitleEdited]);

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [stock, types, ent, memberName, hist] = await Promise.all([
          db.getDepotsForRetrait(),
          db.getTypesTraitement(),
          db.getEntreprise(),
          db.getCurrentMemberName(),
          tenantId
            ? fetchInventairesHistory(tenantId, currentBoutique?.id ?? null)
            : Promise.resolve([]),
        ]);
        setDepots(stock);
        setTypesTraitement(types);
        setEntreprise(ent);
        setOperatorName(memberName || user?.email || '');
        setHistory(hist);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [tenantId, currentBoutique?.id, user?.email],
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useRealtimeSync(['depots', 'depot_articles', 'inventaires'], () => {
    void loadData(true);
  });

  // --- Tab 1: Virtual Stock Derived Data ---
  const filteredStock = useMemo(() => {
    const lower = searchTerm.trim().toLowerCase();
    if (!lower) return depots;
    return depots.filter(
      (d) =>
        (d.numero ?? '').toLowerCase().includes(lower) ||
        (d.client?.nom ?? '').toLowerCase().includes(lower),
    );
  }, [depots, searchTerm]);

  const totalPieces = useMemo(
    () =>
      filteredStock.reduce(
        (sum, d) => sum + d.articles.reduce((s, a) => s + a.nb_pieces * a.quantite, 0),
        0,
      ),
    [filteredStock],
  );
  const totalValue = useMemo(
    () => filteredStock.reduce((sum, d) => sum + Number(d.total || 0), 0),
    [filteredStock],
  );

  const reportData: ReportData = useMemo(
    () => ({
      title: lang === 'fr' ? 'Inventaire des dépôts en stock' : 'Stock inventory',
      subtitle:
        lang === 'fr'
          ? `${filteredStock.length} dépôt(s) — ${totalPieces} pièce(s)`
          : `${filteredStock.length} deposit(s) — ${totalPieces} item(s)`,
      entreprise,
      columns: [
        {
          key: 'numero',
          label: lang === 'fr' ? 'N° Dépôt' : 'Deposit #',
          align: 'left',
          render: (row) => String(row.numero ?? '—'),
        },
        {
          key: 'client',
          label: lang === 'fr' ? 'Client' : 'Client',
          align: 'left',
          render: (row) => String(row.client_nom ?? '—'),
        },
        {
          key: 'articles',
          label: lang === 'fr' ? 'Articles' : 'Items',
          align: 'left',
          render: (row) => String(row.articles_list ?? ''),
        },
        {
          key: 'pieces',
          label: lang === 'fr' ? 'Pièces' : 'Pieces',
          align: 'center',
          render: (row) => String(row.pieces ?? 0),
        },
        {
          key: 'date_depot',
          label: lang === 'fr' ? 'Déposé le' : 'Deposited',
          align: 'center',
          render: (row) => formatDateShort(String(row.date_depot ?? null)),
        },
        {
          key: 'retrait',
          label: lang === 'fr' ? 'Retrait prévu' : 'Pickup',
          align: 'center',
          render: (row) => formatDateShort(String(row.date_retrait_prevue ?? null)),
        },
        {
          key: 'total',
          label: lang === 'fr' ? 'Montant' : 'Amount',
          align: 'right',
          render: (row) => formatPrice(Number(row.total ?? 0)),
        },
      ],
      rows: filteredStock.map((d) => ({
        numero: d.numero ?? '—',
        client_nom: d.client?.nom ?? '—',
        articles_list: d.articles
          .map((a) => `${a.designation} (${a.nb_pieces * a.quantite})`)
          .join(', '),
        pieces: d.articles.reduce((s, a) => s + a.nb_pieces * a.quantite, 0),
        date_depot: d.date_depot,
        date_retrait_prevue: d.date_retrait_prevue,
        total: d.total,
      })),
      summaryRows: [
        {
          label: lang === 'fr' ? 'Total dépôts' : 'Total deposits',
          value: String(filteredStock.length),
        },
        {
          label: lang === 'fr' ? 'Total pièces' : 'Total pieces',
          value: String(totalPieces),
        },
        {
          label: lang === 'fr' ? 'Valeur totale' : 'Total value',
          value: formatPrice(totalValue),
          highlight: true,
        },
      ],
      periodLabel:
        lang === 'fr'
          ? 'Dépôts actuellement en traitement'
          : 'Deposits currently in processing',
    }),
    [filteredStock, entreprise, lang, totalPieces, totalValue],
  );

  // --- Tab 2: Monthly Audit Lines & Totals ---
  const auditLines: InventaireLigne[] = useMemo(() => {
    return depots.map((d) => {
      const piecesVirtuelles = d.articles.reduce((s, a) => s + a.nb_pieces * a.quantite, 0);
      const draft = drafts[d.id];
      const piecesPhysiques = draft ? draft.piecesPhysiques : null;
      const statut = computePointageStatut(piecesVirtuelles, piecesPhysiques);
      const ecart = (piecesPhysiques === null ? 0 : piecesPhysiques) - piecesVirtuelles;
      const articlesResume = d.articles
        .map((a) => `${a.designation} (${a.nb_pieces * a.quantite})`)
        .join(', ');

      return {
        depot_id: d.id,
        numero: d.numero ?? '—',
        client_nom: d.client?.nom ?? '—',
        date_depot: d.date_depot ?? null,
        date_retrait_prevue: d.date_retrait_prevue ?? null,
        articles_resume: articlesResume,
        pieces_virtuelles: piecesVirtuelles,
        pieces_physiques: piecesPhysiques,
        ecart_pieces: ecart,
        statut_pointage: statut,
        montant: Number(d.total || 0),
        observation: draft?.observation ?? '',
      };
    });
  }, [depots, drafts]);

  const auditTotals = useMemo(() => computeInventaireTotals(auditLines), [auditLines]);

  const auditCounts = useMemo(() => {
    let pending = 0;
    let matched = 0;
    let discrepancy = 0;
    for (const l of auditLines) {
      if (l.statut_pointage === 'non_pointe') pending += 1;
      else if (l.statut_pointage === 'conforme') matched += 1;
      else discrepancy += 1;
    }
    const counted = auditLines.length - pending;
    const progressPct =
      auditLines.length === 0 ? 100 : Math.round((counted / auditLines.length) * 100);
    return { pending, matched, discrepancy, counted, progressPct };
  }, [auditLines]);

  const filteredAuditLines = useMemo(() => {
    const lower = auditSearch.trim().toLowerCase();
    return auditLines.filter((l) => {
      if (auditFilter === 'pending' && l.statut_pointage !== 'non_pointe') return false;
      if (auditFilter === 'matched' && l.statut_pointage !== 'conforme') return false;
      if (
        auditFilter === 'discrepancy' &&
        l.statut_pointage !== 'ecart_pieces' &&
        l.statut_pointage !== 'manquant'
      ) {
        return false;
      }
      if (!lower) return true;
      return (
        l.numero.toLowerCase().includes(lower) ||
        l.client_nom.toLowerCase().includes(lower) ||
        l.articles_resume.toLowerCase().includes(lower)
      );
    });
  }, [auditLines, auditFilter, auditSearch]);

  const existingForSelectedMonth = useMemo(
    () => history.filter((h) => h.periode_mois === periodeMois),
    [history, periodeMois],
  );

  // --- Tab 3: History Filtering ---
  const availableHistoryMonths = useMemo(() => {
    const unique = Array.from(new Set(history.map((h) => h.periode_mois))).sort((a, b) =>
      b.localeCompare(a),
    );
    return unique;
  }, [history]);

  const filteredHistory = useMemo(() => {
    const lower = historySearch.trim().toLowerCase();
    return history.filter((rec) => {
      if (historyMonthFilter !== 'all' && rec.periode_mois !== historyMonthFilter) {
        return false;
      }
      if (!lower) return true;
      const inMeta =
        rec.titre.toLowerCase().includes(lower) ||
        formatPeriodeMoisLabel(rec.periode_mois, lang).toLowerCase().includes(lower) ||
        (rec.realise_par ?? '').toLowerCase().includes(lower) ||
        (rec.observations ?? '').toLowerCase().includes(lower);
      if (inMeta) return true;
      return rec.lignes.some(
        (l) =>
          l.numero.toLowerCase().includes(lower) ||
          l.client_nom.toLowerCase().includes(lower),
      );
    });
  }, [history, historyMonthFilter, historySearch, lang]);

  // --- Handlers ---
  const setLinePhysicalPieces = (depotId: string, value: number | null) => {
    if (isReadOnly) return;
    setDrafts((prev) => ({
      ...prev,
      [depotId]: {
        piecesPhysiques: value === null ? null : Math.max(0, Math.floor(value)),
        observation: prev[depotId]?.observation ?? '',
      },
    }));
  };

  const setLineObservation = (depotId: string, observation: string) => {
    if (isReadOnly) return;
    setDrafts((prev) => ({
      ...prev,
      [depotId]: {
        piecesPhysiques: prev[depotId]?.piecesPhysiques ?? null,
        observation,
      },
    }));
  };

  const handleMarkAllMatched = () => {
    if (isReadOnly) return;
    const next: Record<string, LineAuditDraft> = {};
    for (const d of depots) {
      const pieces = d.articles.reduce((s, a) => s + a.nb_pieces * a.quantite, 0);
      next[d.id] = {
        piecesPhysiques: pieces,
        observation: drafts[d.id]?.observation ?? '',
      };
    }
    setDrafts(next);
  };

  const handleResetAudit = () => {
    if (isReadOnly) return;
    setDrafts({});
    setGeneralNotes('');
  };

  const buildPreviewAuditRecord = (): InventaireRecord => {
    const nowIso = new Date().toISOString();
    const finalizedLines: InventaireLigne[] = auditLines.map((l) => {
      const pp = l.pieces_physiques === null ? 0 : l.pieces_physiques;
      const statut = computePointageStatut(l.pieces_virtuelles, pp);
      return {
        ...l,
        pieces_physiques: pp,
        ecart_pieces: pp - l.pieces_virtuelles,
        statut_pointage: statut,
      };
    });
    const totals = computeInventaireTotals(finalizedLines);
    return {
      id: 'preview',
      tenant_id: tenantId ?? '',
      boutique_id: currentBoutique?.id ?? null,
      periode_mois: periodeMois,
      date_inventaire: nowIso,
      titre:
        auditTitle.trim() ||
        `${lang === 'fr' ? 'Inventaire mensuel' : 'Monthly inventory'} — ${formatPeriodeMoisLabel(periodeMois, lang)}`,
      statut: 'valide',
      ...totals,
      lignes: finalizedLines,
      observations: generalNotes.trim() || null,
      realise_par: operatorName || user?.email || null,
      created_by: user?.id ?? null,
      created_at: nowIso,
    };
  };

  const handleExportVirtualPdf = async () => {
    setExportingPdf('virtual');
    try {
      await exportVirtualStockPdf({
        depots: filteredStock,
        entreprise,
        boutique: currentBoutique,
        lang,
      });
    } finally {
      setExportingPdf(null);
    }
  };

  const handleExportAuditPdf = async (record: InventaireRecord, key: string) => {
    setExportingPdf(key);
    try {
      await exportInventoryAuditPdf({
        inventaire: record,
        entreprise,
        boutique: currentBoutique,
        lang,
      });
    } finally {
      setExportingPdf(null);
    }
  };

  const handleSaveAudit = async () => {
    if (isReadOnly || !tenantId) return;
    setSavingAudit(true);
    setFeedback(null);
    try {
      const finalizedLines: InventaireLigne[] = auditLines.map((l) => {
        const pp = l.pieces_physiques === null ? 0 : l.pieces_physiques;
        return {
          ...l,
          pieces_physiques: pp,
          ecart_pieces: pp - l.pieces_virtuelles,
          statut_pointage: computePointageStatut(l.pieces_virtuelles, pp),
        };
      });

      const result = await saveInventaireRecord({
        tenant_id: tenantId,
        boutique_id: currentBoutique?.id ?? null,
        periode_mois: periodeMois,
        titre:
          auditTitle.trim() ||
          `${lang === 'fr' ? 'Inventaire mensuel' : 'Monthly inventory'} — ${formatPeriodeMoisLabel(periodeMois, lang)}`,
        lignes: finalizedLines,
        observations: generalNotes.trim() || null,
        realise_par: operatorName || user?.email || null,
        created_by: user?.id ?? null,
      });

      if (result.error || !result.data) {
        setFeedback({
          type: 'error',
          message:
            result.error ||
            (lang === 'fr'
              ? "Impossible d'enregistrer l'inventaire."
              : 'Unable to save inventory.'),
        });
        return;
      }

      const updatedHistory = await fetchInventairesHistory(
        tenantId,
        currentBoutique?.id ?? null,
      );
      setHistory(updatedHistory);
      setDrafts({});
      setGeneralNotes('');
      setExpandedHistoryId(result.data.id);
      setActiveTab('history');

      if (result.savedLocallyOnly) {
        setFeedback({
          type: 'warning',
          message:
            lang === 'fr'
              ? "Inventaire enregistré localement sur cet appareil (synchronisation cloud disponible dès l'application de la migration SQL)."
              : 'Inventory saved locally on this device (cloud sync will activate once the SQL migration is applied).',
        });
      } else {
        setFeedback({
          type: 'success',
          message:
            lang === 'fr'
              ? `Inventaire « ${result.data.titre} » archivé avec succès dans l'historique.`
              : `Inventory "${result.data.titre}" archived in history.`,
        });
      }
    } finally {
      setSavingAudit(false);
    }
  };

  const handleDeleteHistory = async (recId: string) => {
    if (!canDeleteHistory || !tenantId) return;
    setDeletingId(recId);
    setFeedback(null);
    try {
      const { error } = await deleteInventaireRecord(
        recId,
        tenantId,
        currentBoutique?.id ?? null,
      );
      if (error) {
        setFeedback({ type: 'error', message: error });
        return;
      }
      setHistory((prev) => prev.filter((r) => r.id !== recId));
      setConfirmDeleteId(null);
      if (expandedHistoryId === recId) setExpandedHistoryId(null);
      setFeedback({
        type: 'success',
        message:
          lang === 'fr'
            ? "L'inventaire a été supprimé de l'historique."
            : 'Inventory removed from history.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-8 h-8 text-sky-500 animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-sky-500 to-cyan-600 flex items-center justify-center shadow-sm flex-shrink-0">
            <PackageSearch className="w-5 h-5 text-white" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {lang === 'fr' ? 'Inventaire des dépôts' : 'Deposits Inventory'}
            </h2>
            <p className="text-sm text-slate-500">
              {lang === 'fr'
                ? 'Stock virtuel en temps réel, pointage physique mensuel et historique archivé'
                : 'Live virtual stock, monthly physical reconciliation and archived history'}
            </p>
          </div>
        </div>

        {/* Context quick actions for Stock tab */}
        {activeTab === 'stock' && (
          <div className="flex flex-wrap items-center gap-2">
            {filteredStock.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={handleExportVirtualPdf}
                  disabled={exportingPdf === 'virtual'}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors shadow-sm disabled:opacity-60"
                >
                  {exportingPdf === 'virtual' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <FileDown className="w-4 h-4" />
                  )}
                  {lang === 'fr' ? 'Exporter PDF' : 'Export PDF'}
                </button>
                <button
                  type="button"
                  onClick={printReport}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors"
                >
                  <Printer className="w-4 h-4" />
                  {lang === 'fr' ? 'Imprimer' : 'Print'}
                </button>
              </>
            )}
            {!isReadOnly && (
              <button
                type="button"
                onClick={() => {
                  setFeedback(null);
                  setActiveTab('audit');
                }}
                className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-sky-500 text-white text-sm font-medium hover:bg-sky-600 transition-colors shadow-sm"
              >
                <ClipboardCheck className="w-4 h-4" />
                {lang === 'fr' ? 'Inventaire mensuel' : 'Monthly audit'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Navigation Tabs */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-1.5 flex flex-wrap gap-1.5 shadow-sm">
        <button
          type="button"
          onClick={() => setActiveTab('stock')}
          className={`flex-1 min-w-[140px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-all ${
            activeTab === 'stock'
              ? 'bg-sky-500 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <Boxes className="w-4 h-4" />
          <span>{lang === 'fr' ? 'Stock virtuel' : 'Virtual stock'}</span>
          <span
            className={`px-2 py-0.5 rounded-full text-xs font-bold ${
              activeTab === 'stock' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {depots.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`flex-1 min-w-[160px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-all ${
            activeTab === 'audit'
              ? 'bg-sky-500 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <ClipboardCheck className="w-4 h-4" />
          <span>
            {lang === 'fr' ? 'Inventaire mensuel' : 'Monthly stocktake'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={`flex-1 min-w-[150px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-all ${
            activeTab === 'history'
              ? 'bg-sky-500 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <History className="w-4 h-4" />
          <span>{lang === 'fr' ? 'Historique' : 'History'}</span>
          <span
            className={`px-2 py-0.5 rounded-full text-xs font-bold ${
              activeTab === 'history' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {history.length}
          </span>
        </button>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm flex items-start justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : feedback.type === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" />
            ) : feedback.type === 'warning' ? (
              <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            ) : (
              <XCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-semibold underline opacity-75 hover:opacity-100 flex-shrink-0"
          >
            {lang === 'fr' ? 'Fermer' : 'Dismiss'}
          </button>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: LIVE VIRTUAL STOCK                                             */}
      {/* ===================================================================== */}
      {activeTab === 'stock' && (
        <div className="space-y-5">
          {/* Summary cards */}
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-4 text-center">
              <div className="w-10 h-10 rounded-lg bg-sky-50 flex items-center justify-center mx-auto mb-2">
                <Boxes className="w-5 h-5 text-sky-600" />
              </div>
              <p className="text-xs text-slate-400 uppercase tracking-wide">
                {lang === 'fr' ? 'Dépôts' : 'Deposits'}
              </p>
              <p className="text-xl font-bold text-slate-900 mt-0.5">{filteredStock.length}</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-4 text-center">
              <div className="w-10 h-10 rounded-lg bg-cyan-50 flex items-center justify-center mx-auto mb-2">
                <Shirt className="w-5 h-5 text-cyan-600" />
              </div>
              <p className="text-xs text-slate-400 uppercase tracking-wide">
                {lang === 'fr' ? 'Pièces' : 'Pieces'}
              </p>
              <p className="text-xl font-bold text-slate-900 mt-0.5">{totalPieces}</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-4 text-center">
              <div className="w-10 h-10 rounded-lg bg-emerald-50 flex items-center justify-center mx-auto mb-2">
                <Wallet className="w-5 h-5 text-emerald-600" />
              </div>
              <p className="text-xs text-slate-400 uppercase tracking-wide">
                {lang === 'fr' ? 'Valeur' : 'Value'}
              </p>
              <p className="text-xl font-bold text-emerald-600 mt-0.5">{formatPrice(totalValue)}</p>
            </div>
          </div>

          {/* Search */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={
                lang === 'fr'
                  ? 'Rechercher par numéro ou client…'
                  : 'Search by number or client…'
              }
              className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 focus:border-transparent bg-white"
            />
          </div>

          {/* List */}
          {filteredStock.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-10 text-center">
              <PackageSearch className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <p className="text-sm text-slate-400">
                {lang === 'fr'
                  ? 'Aucun dépôt en stock actuellement.'
                  : 'No deposits currently in stock.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredStock.map((depot) => {
                const isExpanded = expandedId === depot.id;
                const nbArticles = depot.articles.length;
                const nbPieces = depot.articles.reduce(
                  (s, a) => s + a.nb_pieces * a.quantite,
                  0,
                );
                const traitementLabel = getTraitementLabelById(
                  depot.type_traitement_id,
                  typesTraitement,
                  depot.traitement,
                );
                return (
                  <div
                    key={depot.id}
                    className="bg-white rounded-xl border border-slate-100 shadow-sm overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : depot.id)}
                      className="w-full flex items-center justify-between px-5 py-4 hover:bg-slate-50/50 transition-colors text-left"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-lg bg-sky-50 flex items-center justify-center flex-shrink-0">
                          <Shirt className="w-5 h-5 text-sky-600" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900">
                            {depot.numero ?? (lang === 'fr' ? 'Sans numéro' : 'No number')}
                          </p>
                          <p className="text-xs text-slate-500 mt-0.5 truncate">
                            {depot.client?.nom ?? '—'}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-4 flex-shrink-0">
                        <div className="hidden sm:flex flex-col items-end">
                          <span className="text-xs text-slate-400">
                            {lang === 'fr' ? 'Pièces' : 'Pieces'}
                          </span>
                          <span className="text-sm font-semibold text-slate-700">{nbPieces}</span>
                        </div>
                        <div className="hidden sm:flex flex-col items-end">
                          <span className="text-xs text-slate-400">
                            {lang === 'fr' ? 'Articles' : 'Items'}
                          </span>
                          <span className="text-sm font-semibold text-slate-700">{nbArticles}</span>
                        </div>
                        <div className="flex flex-col items-end">
                          <span className="text-xs text-slate-400">
                            {lang === 'fr' ? 'Montant' : 'Amount'}
                          </span>
                          <span className="text-sm font-bold text-sky-600">
                            {formatPrice(Number(depot.total))}
                          </span>
                        </div>
                        <ChevronDown
                          className={`w-5 h-5 text-slate-400 transition-transform ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </div>
                    </button>

                    <div className="px-5 py-2.5 border-t border-slate-50 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-500">
                      <span className="flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5" />
                        {lang === 'fr' ? 'Déposé le' : 'Deposited'}{' '}
                        {formatDateShort(depot.date_depot)}
                      </span>
                      {depot.date_retrait_prevue && (
                        <span className="flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5" />
                          {lang === 'fr' ? 'Retrait prévu' : 'Pickup'}{' '}
                          {formatDateShort(depot.date_retrait_prevue)}
                        </span>
                      )}
                      <span className="flex items-center gap-1.5">
                        <Shirt className="w-3.5 h-3.5" />
                        {traitementLabel} (×{depot.coefficient})
                      </span>
                    </div>

                    {isExpanded && (
                      <div className="px-5 py-3 bg-slate-50/50 border-t border-slate-50">
                        <p className="text-xs font-semibold text-slate-600 uppercase tracking-wide mb-2.5">
                          {lang === 'fr' ? 'Détail des articles' : 'Article details'}
                        </p>
                        <div className="space-y-2">
                          {depot.articles.map((art) => {
                            const details = [
                              art.couleur,
                              art.signe_particulier,
                              art.griffe,
                            ].filter((d) => d && d !== 'AUCUN');
                            return (
                              <div
                                key={art.id}
                                className="flex items-start justify-between gap-3 bg-white rounded-lg border border-slate-100 px-3 py-2.5"
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="text-sm font-medium text-slate-800">
                                    {art.designation}
                                  </p>
                                  <p className="text-xs text-slate-400 mt-0.5">
                                    {art.quantite} × {art.nb_pieces}{' '}
                                    {lang === 'fr' ? 'pcs' : 'pcs'}
                                    {details.length > 0 && ` · ${details.join(' · ')}`}
                                  </p>
                                </div>
                                <span className="text-sm font-semibold text-slate-700 flex-shrink-0">
                                  {formatPrice(Number(art.prix_total))}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {filteredStock.length > 0 && <PrintableReport data={reportData} />}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: MONTHLY VIRTUAL VS PHYSICAL RECONCILIATION                     */}
      {/* ===================================================================== */}
      {activeTab === 'audit' && (
        <div className="space-y-5">
          {isReadOnly && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 flex items-center gap-2.5">
              <Info className="w-4 h-4 flex-shrink-0" />
              <span>
                {lang === 'fr'
                  ? "Votre profil est en lecture seule : vous pouvez consulter le stock et l'historique ou exporter en PDF, mais la validation d'un inventaire est réservée à l'équipe opérationnelle."
                  : 'Your profile is read-only: you can view stock, inspect history, and export PDFs, while saving new audits is restricted to operational staff.'}
              </span>
            </div>
          )}

          {/* Period & Metadata Setup */}
          <div className="bg-white rounded-xl border border-slate-200/80 shadow-sm p-4 sm:p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {lang === 'fr'
                    ? 'Comparatif Stock Virtuel vs Stock Physique'
                    : 'Virtual vs Physical Stock Reconciliation'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {lang === 'fr'
                    ? 'Pointez chaque dépôt réellement présent sur les portants pour identifier les écarts avant archivage.'
                    : 'Verify every deposit physically present on racks to detect variances before archiving.'}
                </p>
              </div>
              {existingForSelectedMonth.length > 0 && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-50 border border-sky-200 text-sky-700 text-xs font-semibold">
                  <History className="w-3.5 h-3.5" />
                  {lang === 'fr'
                    ? `${existingForSelectedMonth.length} inventaire(s) déjà archivé(s) pour ce mois`
                    : `${existingForSelectedMonth.length} audit(s) already archived for this month`}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  {lang === 'fr' ? "Mois de l'inventaire" : 'Inventory month'}
                </label>
                <input
                  type="month"
                  value={periodeMois}
                  disabled={isReadOnly}
                  onChange={(e) => setPeriodeMois(e.target.value || getCurrentPeriodeMois())}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 bg-white disabled:bg-slate-50"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  {lang === 'fr' ? "Intitulé de l'inventaire" : 'Audit title'}
                </label>
                <input
                  type="text"
                  value={auditTitle}
                  disabled={isReadOnly}
                  onChange={(e) => {
                    setCustomTitleEdited(true);
                    setAuditTitle(e.target.value);
                  }}
                  placeholder={
                    lang === 'fr'
                      ? 'Ex: Inventaire mensuel — Décembre 2026'
                      : 'Ex: Monthly inventory — December 2026'
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 bg-white disabled:bg-slate-50"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                {lang === 'fr'
                  ? 'Observations générales (optionnel)'
                  : 'General notes (optional)'}
              </label>
              <textarea
                rows={2}
                value={generalNotes}
                disabled={isReadOnly}
                onChange={(e) => setGeneralNotes(e.target.value)}
                placeholder={
                  lang === 'fr'
                    ? 'Remarques sur les écarts constatés, dépôts en attente de repassage, actions correctives…'
                    : 'Notes on variances observed, items in ironing, corrective actions…'
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 bg-white disabled:bg-slate-50 resize-none"
              />
            </div>
          </div>

          {/* 4 Live Comparison KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-4">
              <p className="text-xs font-medium text-slate-400 uppercase tracking-wide">
                {lang === 'fr' ? 'Stock virtuel' : 'Virtual stock'}
              </p>
              <p className="text-lg font-bold text-slate-900 mt-1">
                {auditTotals.nb_depots_virtuels}{' '}
                <span className="text-xs font-medium text-slate-500">
                  {lang === 'fr' ? 'dép.' : 'dep.'}
                </span>{' '}
                · {auditTotals.total_pieces_virtuelles}{' '}
                <span className="text-xs font-medium text-slate-500">pcs</span>
              </p>
              <p className="text-xs font-semibold text-sky-600 mt-1">
                {formatPrice(auditTotals.valeur_virtuelle)}
              </p>
            </div>

            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-4">
              <p className="text-xs font-medium text-slate-400 uppercase tracking-wide">
                {lang === 'fr' ? 'Stock physique' : 'Physical stock'}
              </p>
              <p className="text-lg font-bold text-emerald-700 mt-1">
                {auditTotals.nb_depots_presents}{' '}
                <span className="text-xs font-medium text-slate-500">
                  {lang === 'fr' ? 'présents' : 'present'}
                </span>{' '}
                · {auditTotals.total_pieces_physiques}{' '}
                <span className="text-xs font-medium text-slate-500">pcs</span>
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {auditCounts.counted} / {auditLines.length}{' '}
                {lang === 'fr' ? 'dépôts pointés' : 'deposits checked'} ({auditCounts.progressPct}
                %)
              </p>
            </div>

            <div
              className={`rounded-xl border shadow-sm p-4 ${
                auditTotals.ecart_pieces === 0 && auditTotals.nb_depots_manquants === 0
                  ? 'bg-emerald-50/70 border-emerald-200'
                  : 'bg-red-50/70 border-red-200'
              }`}
            >
              <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
                {lang === 'fr' ? 'Écart pièces' : 'Piece variance'}
              </p>
              <p
                className={`text-lg font-bold mt-1 ${
                  auditTotals.ecart_pieces === 0
                    ? 'text-emerald-700'
                    : auditTotals.ecart_pieces < 0
                      ? 'text-red-600'
                      : 'text-amber-700'
                }`}
              >
                {auditTotals.ecart_pieces > 0 ? '+' : ''}
                {auditTotals.ecart_pieces} pcs
              </p>
              <p className="text-xs text-slate-600 mt-1">
                {auditTotals.nb_depots_manquants}{' '}
                {lang === 'fr' ? 'manquant(s)' : 'missing'} ·{' '}
                {auditTotals.nb_depots_ecart_pieces}{' '}
                {lang === 'fr' ? 'écart(s) pcs' : 'piece diff'}
              </p>
            </div>

            <div
              className={`rounded-xl border shadow-sm p-4 ${
                auditTotals.valeur_ecart > 0
                  ? 'bg-amber-50/70 border-amber-200'
                  : 'bg-white border-slate-100'
              }`}
            >
              <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
                {lang === 'fr' ? 'Valeur des écarts' : 'Variance value'}
              </p>
              <p
                className={`text-lg font-bold mt-1 ${
                  auditTotals.valeur_ecart > 0 ? 'text-amber-700' : 'text-slate-900'
                }`}
              >
                {formatPrice(auditTotals.valeur_ecart)}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {auditTotals.valeur_ecart === 0 && auditCounts.pending === 0
                  ? lang === 'fr'
                    ? 'Stock 100% conforme'
                    : '100% matched stock'
                  : lang === 'fr'
                    ? 'Estimation sur pièces manquantes'
                    : 'Estimated missing value'}
              </p>
            </div>
          </div>

          {/* Progress bar + Quick bulk controls */}
          <div className="bg-white rounded-xl border border-slate-200/80 shadow-sm p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                <span>
                  {lang === 'fr' ? 'Progression du pointage :' : 'Counting progress:'}
                </span>
                <span className="text-sky-600">
                  {auditCounts.counted} / {auditLines.length} ({auditCounts.progressPct}%)
                </span>
              </div>
              {!isReadOnly && depots.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleMarkAllMatched}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold hover:bg-emerald-100 transition-colors"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    {lang === 'fr' ? 'Tout marquer conforme' : 'Mark all matched'}
                  </button>
                  <button
                    type="button"
                    onClick={handleResetAudit}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-600 text-xs font-semibold hover:bg-slate-100 transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {lang === 'fr' ? 'Réinitialiser' : 'Reset'}
                  </button>
                </div>
              )}
            </div>

            <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-sky-500 to-emerald-500 transition-all duration-300"
                style={{ width: `${auditCounts.progressPct}%` }}
              />
            </div>

            {/* Search & filter row */}
            <div className="flex flex-col md:flex-row gap-2.5 pt-1">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder={
                    lang === 'fr'
                      ? 'Filtrer par N° dépôt, client ou article…'
                      : 'Filter by deposit #, client or item…'
                  }
                  className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 bg-white"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    {
                      id: 'all' as const,
                      label: lang === 'fr' ? 'Tous' : 'All',
                      count: auditLines.length,
                    },
                    {
                      id: 'pending' as const,
                      label: lang === 'fr' ? 'Non pointés' : 'Pending',
                      count: auditCounts.pending,
                    },
                    {
                      id: 'matched' as const,
                      label: lang === 'fr' ? 'Conformes' : 'Matched',
                      count: auditCounts.matched,
                    },
                    {
                      id: 'discrepancy' as const,
                      label: lang === 'fr' ? 'Écarts' : 'Variances',
                      count: auditCounts.discrepancy,
                    },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setAuditFilter(f.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      auditFilter === f.id
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {f.label} ({f.count})
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Line-by-line counting cards */}
          {depots.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-10 text-center">
              <PackageSearch className="w-12 h-12 text-slate-300 mx-auto mb-3" />
              <p className="text-sm text-slate-500">
                {lang === 'fr'
                  ? "Aucun dépôt en stock virtuel actuellement. Vous pouvez tout de même archiver un inventaire à zéro pour ce mois."
                  : 'No virtual deposits currently in stock. You can still archive a zero-stock inventory for this month.'}
              </p>
            </div>
          ) : filteredAuditLines.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-8 text-center text-sm text-slate-400">
              {lang === 'fr'
                ? 'Aucun dépôt ne correspond à ce filtre.'
                : 'No deposits match this filter.'}
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredAuditLines.map((line) => {
                const isMatched = line.statut_pointage === 'conforme';
                const isMissing = line.statut_pointage === 'manquant';
                const isDiff = line.statut_pointage === 'ecart_pieces';
                const isPending = line.statut_pointage === 'non_pointe';

                const borderClass = isMatched
                  ? 'border-emerald-200 bg-emerald-50/20'
                  : isMissing
                    ? 'border-red-200 bg-red-50/30'
                    : isDiff
                      ? 'border-amber-200 bg-amber-50/30'
                      : 'border-slate-200/80 bg-white';

                return (
                  <div
                    key={line.depot_id}
                    className={`rounded-xl border shadow-sm p-4 transition-colors ${borderClass}`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      {/* Deposit info */}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900">{line.numero}</span>
                          <span className="text-xs font-medium text-slate-600">
                            {line.client_nom}
                          </span>
                          <span className="text-xs text-slate-400">
                            · {formatDateShort(line.date_depot)}
                          </span>
                          <span className="text-xs font-semibold text-sky-700">
                            · {formatPrice(line.montant)}
                          </span>
                          {/* Status pill */}
                          {isMatched && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[11px] font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              {lang === 'fr' ? 'Conforme' : 'Matched'}
                            </span>
                          )}
                          {isDiff && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-semibold">
                              <AlertTriangle className="w-3 h-3" />
                              {lang === 'fr' ? 'Écart' : 'Diff'} ({line.ecart_pieces > 0 ? '+' : ''}
                              {line.ecart_pieces})
                            </span>
                          )}
                          {isMissing && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100 text-red-700 text-[11px] font-semibold">
                              <XCircle className="w-3 h-3" />
                              {lang === 'fr' ? 'Manquant' : 'Missing'}
                            </span>
                          )}
                          {isPending && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[11px] font-semibold">
                              {lang === 'fr' ? 'Non pointé' : 'Pending'}
                            </span>
                          )}
                        </div>
                        {line.articles_resume && (
                          <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                            {line.articles_resume}
                          </p>
                        )}
                      </div>

                      {/* Virtual vs Physical Controls */}
                      <div className="flex flex-wrap items-center gap-2.5 flex-shrink-0">
                        <div className="px-3 py-1.5 rounded-lg bg-slate-100 text-center min-w-[78px]">
                          <p className="text-[10px] uppercase tracking-wide text-slate-400 font-semibold">
                            {lang === 'fr' ? 'Virtuel' : 'Virtual'}
                          </p>
                          <p className="text-sm font-bold text-slate-800">
                            {line.pieces_virtuelles} pcs
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <label className="text-[11px] font-semibold text-slate-500">
                            {lang === 'fr' ? 'Physique' : 'Physical'}
                          </label>
                          <input
                            type="number"
                            min={0}
                            disabled={isReadOnly}
                            value={line.pieces_physiques === null ? '' : line.pieces_physiques}
                            placeholder="—"
                            onChange={(e) => {
                              const raw = e.target.value;
                              if (raw === '') {
                                setLinePhysicalPieces(line.depot_id, null);
                              } else {
                                const parsed = Number(raw);
                                if (Number.isFinite(parsed)) {
                                  setLinePhysicalPieces(line.depot_id, parsed);
                                }
                              }
                            }}
                            className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-300 text-sm font-bold text-center text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-500 bg-white disabled:bg-slate-50"
                          />
                        </div>

                        {!isReadOnly && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setLinePhysicalPieces(line.depot_id, line.pieces_virtuelles)
                              }
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                isMatched
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-white border border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                              }`}
                            >
                              {lang === 'fr' ? 'Conforme' : 'Match'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setLinePhysicalPieces(line.depot_id, 0)}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                isMissing
                                  ? 'bg-red-600 text-white'
                                  : 'bg-white border border-red-200 text-red-600 hover:bg-red-50'
                              }`}
                            >
                              {lang === 'fr' ? 'Manquant' : 'Missing'}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Observation line */}
                    {!isReadOnly && (
                      <div className="mt-3 pt-2.5 border-t border-slate-100">
                        <input
                          type="text"
                          value={line.observation}
                          onChange={(e) => setLineObservation(line.depot_id, e.target.value)}
                          placeholder={
                            lang === 'fr'
                              ? 'Observation sur ce dépôt (ex: pièce au repassage, rendu sans ticket…)'
                              : 'Note for this deposit (e.g. item at ironing, picked up without scan…)'
                          }
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-200/80 text-xs text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Bottom validation & PDF export bar */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-600">
              {auditCounts.pending > 0 ? (
                <span className="flex items-center gap-1.5 text-amber-700 font-medium">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                  {lang === 'fr'
                    ? `${auditCounts.pending} dépôt(s) non pointé(s) : ils seront comptabilisés comme manquants (0 pièce) si vous validez maintenant.`
                    : `${auditCounts.pending} unchecked deposit(s): they will be recorded as missing (0 pieces) if you save now.`}
                </span>
              ) : (
                <span className="flex items-center gap-1.5 text-emerald-700 font-medium">
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                  {lang === 'fr'
                    ? "Tous les dépôts sont pointés. Vous pouvez exporter le PV en PDF et l'archiver dans l'historique."
                    : 'All deposits are checked. You can export the PDF report and archive it in history.'}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={() => handleExportAuditPdf(buildPreviewAuditRecord(), 'audit-preview')}
                disabled={exportingPdf === 'audit-preview'}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors disabled:opacity-60"
              >
                {exportingPdf === 'audit-preview' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileDown className="w-4 h-4" />
                )}
                {lang === 'fr' ? 'Exporter PDF' : 'Export PDF'}
              </button>

              {!isReadOnly && (
                <button
                  type="button"
                  onClick={handleSaveAudit}
                  disabled={savingAudit}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-sky-500 text-white text-sm font-semibold hover:bg-sky-600 transition-colors shadow-sm disabled:opacity-60"
                >
                  {savingAudit ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  {lang === 'fr'
                    ? "Valider et archiver l'inventaire"
                    : 'Validate & archive audit'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: INVENTORY HISTORY                                              */}
      {/* ===================================================================== */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          {/* Filters bar */}
          <div className="bg-white rounded-xl border border-slate-200/80 shadow-sm p-3.5 flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder={
                  lang === 'fr'
                    ? 'Rechercher par mois, titre, responsable, client ou N° dépôt…'
                    : 'Search by month, title, officer, client or deposit #…'
                }
                className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 bg-white"
              />
            </div>

            <div className="flex items-center gap-2">
              <Filter className="w-4 h-4 text-slate-400 flex-shrink-0" />
              <select
                value={historyMonthFilter}
                onChange={(e) => setHistoryMonthFilter(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-200 text-sm bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                <option value="all">
                  {lang === 'fr' ? 'Tous les mois' : 'All months'} ({history.length})
                </option>
                {availableHistoryMonths.map((m) => (
                  <option key={m} value={m}>
                    {formatPeriodeMoisLabel(m, lang)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Empty state */}
          {filteredHistory.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-100 shadow-sm p-10 text-center space-y-3">
              <History className="w-12 h-12 text-slate-300 mx-auto" />
              <div>
                <p className="text-sm font-semibold text-slate-700">
                  {history.length === 0
                    ? lang === 'fr'
                      ? 'Aucun inventaire mensuel archivé pour le moment'
                      : 'No monthly inventory archived yet'
                    : lang === 'fr'
                      ? 'Aucun inventaire ne correspond à votre recherche'
                      : 'No inventory matches your filter'}
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  {lang === 'fr'
                    ? "Lancez un inventaire mensuel pour comparer le stock virtuel et le stock physique et conserver l'historique."
                    : 'Run a monthly stocktake to compare virtual and physical stock and keep a permanent audit history.'}
                </p>
              </div>
              {!isReadOnly && history.length === 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('audit')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-500 text-white text-sm font-semibold hover:bg-sky-600 transition-colors"
                >
                  <ClipboardCheck className="w-4 h-4" />
                  {lang === 'fr' ? 'Démarrer le premier inventaire' : 'Start first audit'}
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredHistory.map((rec) => {
                const isExpanded = expandedHistoryId === rec.id;
                const onlyDiscrepancies = Boolean(onlyDiscrepanciesByHistory[rec.id]);
                const hasDiscrepancy =
                  rec.ecart_pieces !== 0 ||
                  rec.nb_depots_manquants > 0 ||
                  rec.nb_depots_ecart_pieces > 0;
                const displayedLines = onlyDiscrepancies
                  ? rec.lignes.filter((l) => l.statut_pointage !== 'conforme')
                  : rec.lignes;

                return (
                  <div
                    key={rec.id}
                    className="bg-white rounded-xl border border-slate-200/80 shadow-sm overflow-hidden"
                  >
                    {/* Card top summary */}
                    <div className="p-4 sm:p-5 space-y-3.5">
                      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-sky-50 text-sky-700 text-xs font-bold border border-sky-200/70">
                              <Calendar className="w-3 h-3" />
                              {formatPeriodeMoisLabel(rec.periode_mois, lang)}
                            </span>
                            {hasDiscrepancy ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-red-50 text-red-700 text-xs font-semibold border border-red-200">
                                <AlertTriangle className="w-3 h-3" />
                                {lang === 'fr' ? 'Écarts détectés' : 'Variances found'}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-semibold border border-emerald-200">
                                <CheckCircle2 className="w-3 h-3" />
                                {lang === 'fr' ? '100% Conforme' : '100% Matched'}
                              </span>
                            )}
                            {rec.id.startsWith('local-') && (
                              <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[11px] font-semibold border border-amber-200">
                                {lang === 'fr' ? 'Local' : 'Local'}
                              </span>
                            )}
                          </div>
                          <h4 className="text-base font-bold text-slate-900">{rec.titre}</h4>
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                            <span className="flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5" />
                              {formatDateTime(rec.date_inventaire, lang)}
                            </span>
                            {rec.realise_par && (
                              <span className="flex items-center gap-1">
                                <User className="w-3.5 h-3.5" />
                                {rec.realise_par}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Actions */}
                        <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                          <button
                            type="button"
                            onClick={() => handleExportAuditPdf(rec, rec.id)}
                            disabled={exportingPdf === rec.id}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors disabled:opacity-60"
                          >
                            {exportingPdf === rec.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <FileDown className="w-3.5 h-3.5" />
                            )}
                            PDF
                          </button>

                          <button
                            type="button"
                            onClick={() => setExpandedHistoryId(isExpanded ? null : rec.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold hover:bg-slate-200 transition-colors"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            {isExpanded
                              ? lang === 'fr'
                                ? 'Masquer'
                                : 'Hide'
                              : lang === 'fr'
                                ? 'Voir le détail'
                                : 'View details'}
                            <ChevronDown
                              className={`w-3.5 h-3.5 transition-transform ${
                                isExpanded ? 'rotate-180' : ''
                              }`}
                            />
                          </button>

                          {canDeleteHistory &&
                            (confirmDeleteId === rec.id ? (
                              <div className="inline-flex items-center gap-1 bg-red-50 border border-red-200 rounded-lg px-2 py-1">
                                <button
                                  type="button"
                                  disabled={deletingId === rec.id}
                                  onClick={() => handleDeleteHistory(rec.id)}
                                  className="px-2 py-1 rounded bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50"
                                >
                                  {deletingId === rec.id ? '…' : lang === 'fr' ? 'Confirmer' : 'Confirm'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1 rounded text-slate-600 text-xs font-medium hover:bg-white"
                                >
                                  {lang === 'fr' ? 'Annuler' : 'Cancel'}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(rec.id)}
                                title={lang === 'fr' ? 'Supprimer cet inventaire' : 'Delete audit'}
                                className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            ))}
                        </div>
                      </div>

                      {/* 4-metric comparison strip */}
                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                        <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2.5">
                          <p className="text-[11px] font-medium text-slate-400 uppercase">
                            {lang === 'fr' ? 'Stock virtuel' : 'Virtual'}
                          </p>
                          <p className="text-sm font-bold text-slate-900 mt-0.5">
                            {rec.nb_depots_virtuels} dép. · {rec.total_pieces_virtuelles} pcs
                          </p>
                          <p className="text-xs text-sky-700 font-medium">
                            {formatPrice(rec.valeur_virtuelle)}
                          </p>
                        </div>

                        <div className="rounded-lg bg-emerald-50/50 border border-emerald-100 px-3 py-2.5">
                          <p className="text-[11px] font-medium text-slate-500 uppercase">
                            {lang === 'fr' ? 'Stock physique' : 'Physical'}
                          </p>
                          <p className="text-sm font-bold text-emerald-700 mt-0.5">
                            {rec.nb_depots_presents} dép. · {rec.total_pieces_physiques} pcs
                          </p>
                          <p className="text-xs text-slate-500">
                            {lang === 'fr' ? 'Constatés sur place' : 'Counted on racks'}
                          </p>
                        </div>

                        <div
                          className={`rounded-lg border px-3 py-2.5 ${
                            hasDiscrepancy
                              ? 'bg-red-50/60 border-red-100'
                              : 'bg-slate-50 border-slate-100'
                          }`}
                        >
                          <p className="text-[11px] font-medium text-slate-500 uppercase">
                            {lang === 'fr' ? 'Écart pièces' : 'Piece diff'}
                          </p>
                          <p
                            className={`text-sm font-bold mt-0.5 ${
                              rec.ecart_pieces === 0
                                ? 'text-emerald-700'
                                : rec.ecart_pieces < 0
                                  ? 'text-red-600'
                                  : 'text-amber-700'
                            }`}
                          >
                            {rec.ecart_pieces > 0 ? '+' : ''}
                            {rec.ecart_pieces} pcs
                          </p>
                          <p className="text-xs text-slate-500">
                            {rec.nb_depots_manquants}{' '}
                            {lang === 'fr' ? 'manquant(s)' : 'missing'} ·{' '}
                            {rec.nb_depots_ecart_pieces}{' '}
                            {lang === 'fr' ? 'écart(s) pcs' : 'diff'}
                          </p>
                        </div>

                        <div className="rounded-lg bg-amber-50/50 border border-amber-100 px-3 py-2.5">
                          <p className="text-[11px] font-medium text-slate-500 uppercase">
                            {lang === 'fr' ? 'Valeur écarts' : 'Variance value'}
                          </p>
                          <p
                            className={`text-sm font-bold mt-0.5 ${
                              rec.valeur_ecart > 0 ? 'text-amber-700' : 'text-slate-800'
                            }`}
                          >
                            {formatPrice(rec.valeur_ecart)}
                          </p>
                          <p className="text-xs text-slate-500">
                            {rec.lignes.length}{' '}
                            {lang === 'fr' ? 'ligne(s) auditée(s)' : 'line(s) audited'}
                          </p>
                        </div>
                      </div>

                      {rec.observations && (
                        <div className="rounded-lg bg-slate-50 border border-slate-200/70 px-3 py-2 text-xs text-slate-600">
                          <span className="font-semibold text-slate-700">
                            {lang === 'fr' ? 'Observations : ' : 'Notes: '}
                          </span>
                          {rec.observations}
                        </div>
                      )}
                    </div>

                    {/* Expanded line-by-line table */}
                    {isExpanded && (
                      <div className="border-t border-slate-100 bg-slate-50/50 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-bold uppercase tracking-wide text-slate-600">
                            {lang === 'fr'
                              ? 'Détail comparatif par dépôt'
                              : 'Deposit-by-deposit comparison'}
                          </p>
                          {hasDiscrepancy && (
                            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={onlyDiscrepancies}
                                onChange={(e) =>
                                  setOnlyDiscrepanciesByHistory((prev) => ({
                                    ...prev,
                                    [rec.id]: e.target.checked,
                                  }))
                                }
                                className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                              />
                              {lang === 'fr'
                                ? 'Afficher uniquement les écarts'
                                : 'Show variances only'}
                            </label>
                          )}
                        </div>

                        {displayedLines.length === 0 ? (
                          <p className="text-xs text-slate-400 py-4 text-center">
                            {lang === 'fr'
                              ? 'Aucune ligne à afficher.'
                              : 'No lines to display.'}
                          </p>
                        ) : (
                          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead>
                                <tr className="bg-slate-900 text-white">
                                  <th className="py-2.5 px-3 font-semibold">
                                    {lang === 'fr' ? 'N° Dépôt' : 'Deposit #'}
                                  </th>
                                  <th className="py-2.5 px-3 font-semibold">Client</th>
                                  <th className="py-2.5 px-3 font-semibold text-center">
                                    {lang === 'fr' ? 'Virtuel' : 'Virtual'}
                                  </th>
                                  <th className="py-2.5 px-3 font-semibold text-center">
                                    {lang === 'fr' ? 'Physique' : 'Physical'}
                                  </th>
                                  <th className="py-2.5 px-3 font-semibold text-center">
                                    {lang === 'fr' ? 'Écart' : 'Diff'}
                                  </th>
                                  <th className="py-2.5 px-3 font-semibold text-center">
                                    {lang === 'fr' ? 'Statut' : 'Status'}
                                  </th>
                                  <th className="py-2.5 px-3 font-semibold text-right">
                                    {lang === 'fr' ? 'Montant' : 'Amount'}
                                  </th>
                                  <th className="py-2.5 px-3 font-semibold">
                                    {lang === 'fr' ? 'Observation' : 'Note'}
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {displayedLines.map((l) => {
                                  const rowBg =
                                    l.statut_pointage === 'manquant' ||
                                    l.statut_pointage === 'non_pointe'
                                      ? 'bg-red-50/60'
                                      : l.statut_pointage === 'ecart_pieces'
                                        ? 'bg-amber-50/60'
                                        : 'bg-white';
                                  return (
                                    <tr key={l.depot_id} className={rowBg}>
                                      <td className="py-2 px-3 font-bold text-slate-900 whitespace-nowrap">
                                        {l.numero}
                                      </td>
                                      <td className="py-2 px-3 text-slate-700">
                                        <div className="font-medium">{l.client_nom}</div>
                                        {l.articles_resume && (
                                          <div className="text-[11px] text-slate-400 truncate max-w-[220px]">
                                            {l.articles_resume}
                                          </div>
                                        )}
                                      </td>
                                      <td className="py-2 px-3 text-center font-semibold text-slate-800">
                                        {l.pieces_virtuelles}
                                      </td>
                                      <td className="py-2 px-3 text-center font-semibold text-slate-800">
                                        {l.pieces_physiques ?? 0}
                                      </td>
                                      <td
                                        className={`py-2 px-3 text-center font-bold ${
                                          l.ecart_pieces === 0
                                            ? 'text-emerald-600'
                                            : l.ecart_pieces < 0
                                              ? 'text-red-600'
                                              : 'text-amber-700'
                                        }`}
                                      >
                                        {l.ecart_pieces > 0 ? '+' : ''}
                                        {l.ecart_pieces}
                                      </td>
                                      <td className="py-2 px-3 text-center whitespace-nowrap">
                                        {l.statut_pointage === 'conforme' ? (
                                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-semibold">
                                            {lang === 'fr' ? 'Conforme' : 'Matched'}
                                          </span>
                                        ) : l.statut_pointage === 'ecart_pieces' ? (
                                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                                            {lang === 'fr' ? 'Écart pcs' : 'Piece diff'}
                                          </span>
                                        ) : (
                                          <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-semibold">
                                            {lang === 'fr' ? 'Manquant' : 'Missing'}
                                          </span>
                                        )}
                                      </td>
                                      <td className="py-2 px-3 text-right font-medium text-slate-700 whitespace-nowrap">
                                        {formatPrice(l.montant)}
                                      </td>
                                      <td className="py-2 px-3 text-slate-500 max-w-[220px]">
                                        {l.observation || '—'}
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
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

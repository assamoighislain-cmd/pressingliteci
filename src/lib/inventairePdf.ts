import { jsPDF } from 'jspdf';
import {
  formatDateShort,
  resolveReceiptHeader,
  type Boutique,
  type DepotWithArticles,
  type Entreprise,
} from '@/types';
import {
  formatPeriodeMoisLabel,
  type InventaireRecord,
} from '@/lib/inventaires';

const MARGIN_X = 14;

const COLORS = {
  ink: [15, 23, 42] as [number, number, number],
  body: [51, 65, 85] as [number, number, number],
  muted: [100, 116, 139] as [number, number, number],
  line: [226, 232, 240] as [number, number, number],
  tint: [248, 250, 252] as [number, number, number],
  headerBg: [15, 23, 42] as [number, number, number],
  skyBg: [240, 249, 255] as [number, number, number],
  skyText: [3, 105, 161] as [number, number, number],
  emeraldBg: [236, 253, 245] as [number, number, number],
  emeraldText: [5, 150, 105] as [number, number, number],
  amberBg: [255, 251, 235] as [number, number, number],
  amberText: [180, 83, 9] as [number, number, number],
  redBg: [254, 242, 242] as [number, number, number],
  redText: [220, 38, 38] as [number, number, number],
};

function sanitize(raw: string): string {
  return String(raw ?? '')
    .replace(/\u2019|\u2018/g, "'")
    .replace(/\u201c|\u201d/g, '"')
    .replace(/\u2013|\u2014/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u0153/g, 'oe')
    .replace(/\u0152/g, 'OE')
    .replace(/\u00a0|\u202f/g, ' ')
    .replace(/\u2212/g, '-');
}

function fmtAmount(n: number): string {
  if (!Number.isFinite(n)) return '0 FCFA';
  const rounded = Math.round(n);
  const absStr = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${rounded < 0 ? '-' : ''}${absStr} FCFA`;
}

function slug(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || 'PressingLite'
  );
}

interface PdfLogoAsset {
  dataUrl: string;
  aspect: number;
}

function loadPdfLogo(url?: string | null): Promise<PdfLogoAsset | null> {
  const cleanUrl = url?.trim();
  if (!cleanUrl || typeof window === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v: PdfLogoAsset | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(v);
    };
    const timer = window.setTimeout(() => finish(null), 2500);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) return finish(null);
        const scale = Math.min(1, 360 / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return finish(null);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        finish({ dataUrl: canvas.toDataURL('image/png'), aspect: w / h });
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = cleanUrl;
  });
}

function drawDocumentHeader(opts: {
  doc: jsPDF;
  title: string;
  subtitle: string;
  badge: string;
  entreprise: Entreprise | null;
  boutique: Boutique | null;
  logo: PdfLogoAsset | null;
}): number {
  const { doc, title, subtitle, badge, entreprise, boutique, logo } = opts;
  const pageW = doc.internal.pageSize.getWidth();
  const headerInfo = resolveReceiptHeader(entreprise, boutique);

  let leftX = MARGIN_X;
  if (logo) {
    const maxH = 13;
    const maxW = 22;
    let drawW = maxH * logo.aspect;
    let drawH = maxH;
    if (drawW > maxW) {
      drawW = maxW;
      drawH = maxW / logo.aspect;
    }
    doc.addImage(logo.dataUrl, 'PNG', MARGIN_X, 12, drawW, drawH);
    leftX = MARGIN_X + drawW + 4;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...COLORS.ink);
  doc.text(sanitize(headerInfo.nom || entreprise?.nom || 'PressingLite'), leftX, 16.5);

  const contactParts = [
    headerInfo.adresse,
    headerInfo.ville,
    headerInfo.telephone ? `Tel: ${headerInfo.telephone}` : null,
  ].filter(Boolean);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...COLORS.muted);
  if (contactParts.length > 0) {
    doc.text(sanitize(contactParts.join(' · ')), leftX, 21.5);
  }
  if (boutique?.nom && headerInfo.nom !== boutique.nom) {
    doc.text(sanitize(`Boutique : ${boutique.nom}`), leftX, 25.5);
  }

  // Right title block
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...COLORS.ink);
  doc.text(sanitize(title), pageW - MARGIN_X, 16.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...COLORS.body);
  doc.text(sanitize(subtitle), pageW - MARGIN_X, 21.5, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...COLORS.skyText);
  doc.text(sanitize(badge), pageW - MARGIN_X, 25.8, { align: 'right' });

  doc.setDrawColor(...COLORS.line);
  doc.setLineWidth(0.4);
  doc.line(MARGIN_X, 29.5, pageW - MARGIN_X, 29.5);

  return 34;
}

function addPageFooters(doc: jsPDF, lang: 'fr' | 'en', leftNote: string): void {
  const totalPages = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const dateStr = new Date().toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US');

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(...COLORS.line);
    doc.setLineWidth(0.3);
    doc.line(MARGIN_X, pageH - 13, pageW - MARGIN_X, pageH - 13);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...COLORS.muted);
    doc.text(
      sanitize(`${leftNote} · ${lang === 'fr' ? 'Édité le' : 'Generated'} ${dateStr}`),
      MARGIN_X,
      pageH - 8.5,
    );
    doc.text(`Page ${i} / ${totalPages}`, pageW - MARGIN_X, pageH - 8.5, { align: 'right' });
  }
}

/**
 * Exports the current virtual stock of deposits in processing to a clean A4 PDF.
 */
export async function exportVirtualStockPdf(params: {
  depots: DepotWithArticles[];
  entreprise: Entreprise | null;
  boutique: Boutique | null;
  lang: 'fr' | 'en';
}): Promise<void> {
  const { depots, entreprise, boutique, lang } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const usableW = pageW - MARGIN_X * 2;
  const logo = await loadPdfLogo(entreprise?.logo_url);

  const totalPieces = depots.reduce(
    (sum, d) => sum + d.articles.reduce((s, a) => s + a.nb_pieces * a.quantite, 0),
    0,
  );
  const totalValue = depots.reduce((sum, d) => sum + Number(d.total || 0), 0);
  const todayIso = new Date().toISOString().slice(0, 10);

  let y = drawDocumentHeader({
    doc,
    title: lang === 'fr' ? 'INVENTAIRE STOCK VIRTUEL' : 'VIRTUAL STOCK INVENTORY',
    subtitle:
      lang === 'fr'
        ? 'Dépôts actuellement en traitement'
        : 'Deposits currently in processing',
    badge: `${depots.length} ${lang === 'fr' ? 'dépôt(s)' : 'deposit(s)'} · ${totalPieces} ${lang === 'fr' ? 'pièce(s)' : 'piece(s)'}`,
    entreprise,
    boutique,
    logo,
  });

  // KPI strip
  const boxGap = 3;
  const boxW = (usableW - boxGap * 2) / 3;
  const kpis = [
    {
      label: lang === 'fr' ? 'Dépôts en stock' : 'Deposits in stock',
      value: String(depots.length),
      bg: COLORS.skyBg,
      fg: COLORS.skyText,
    },
    {
      label: lang === 'fr' ? 'Total pièces virtuelles' : 'Total virtual pieces',
      value: String(totalPieces),
      bg: COLORS.tint,
      fg: COLORS.ink,
    },
    {
      label: lang === 'fr' ? 'Valeur totale en stock' : 'Total stock value',
      value: fmtAmount(totalValue),
      bg: COLORS.emeraldBg,
      fg: COLORS.emeraldText,
    },
  ];

  kpis.forEach((k, idx) => {
    const x = MARGIN_X + idx * (boxW + boxGap);
    doc.setFillColor(...k.bg);
    doc.roundedRect(x, y, boxW, 14, 2, 2, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...COLORS.muted);
    doc.text(sanitize(k.label), x + 3, y + 5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(...k.fg);
    doc.text(sanitize(k.value), x + 3, y + 11);
  });
  y += 19;

  // Table columns
  const cols = [
    { label: lang === 'fr' ? 'N° Dépôt' : 'Deposit #', w: 28, align: 'left' as const },
    { label: 'Client', w: 38, align: 'left' as const },
    { label: lang === 'fr' ? 'Articles' : 'Items', w: 56, align: 'left' as const },
    { label: lang === 'fr' ? 'Pièces' : 'Pcs', w: 14, align: 'center' as const },
    { label: lang === 'fr' ? 'Déposé' : 'Date', w: 20, align: 'center' as const },
    { label: lang === 'fr' ? 'Montant' : 'Amount', w: 26, align: 'right' as const },
  ];

  const drawTableHeader = () => {
    doc.setFillColor(...COLORS.headerBg);
    doc.rect(MARGIN_X, y, usableW, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(255, 255, 255);
    let cx = MARGIN_X;
    cols.forEach((c) => {
      const tx =
        c.align === 'right' ? cx + c.w - 2 : c.align === 'center' ? cx + c.w / 2 : cx + 2;
      doc.text(sanitize(c.label), tx, y + 5, { align: c.align });
      cx += c.w;
    });
    y += 7.5;
  };

  drawTableHeader();

  depots.forEach((d, idx) => {
    const pieces = d.articles.reduce((s, a) => s + a.nb_pieces * a.quantite, 0);
    const articlesStr = sanitize(
      d.articles.map((a) => `${a.designation} (${a.nb_pieces * a.quantite})`).join(', ') || '—',
    );
    const wrappedArticles = doc.splitTextToSize(articlesStr, cols[2].w - 4) as string[];
    const rowH = Math.max(7, wrappedArticles.length * 3.8 + 3);

    if (y + rowH > pageH - 22) {
      doc.addPage();
      y = 16;
      drawTableHeader();
    }

    if (idx % 2 === 1) {
      doc.setFillColor(...COLORS.tint);
      doc.rect(MARGIN_X, y, usableW, rowH, 'F');
    }
    doc.setDrawColor(...COLORS.line);
    doc.setLineWidth(0.2);
    doc.line(MARGIN_X, y + rowH, MARGIN_X + usableW, y + rowH);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...COLORS.ink);

    let cx = MARGIN_X;
    // N° Dépôt
    doc.setFont('helvetica', 'bold');
    doc.text(sanitize(d.numero || '—').slice(0, 18), cx + 2, y + 4.6);
    cx += cols[0].w;

    // Client
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLORS.body);
    doc.text(sanitize(d.client?.nom || '—').slice(0, 24), cx + 2, y + 4.6);
    cx += cols[1].w;

    // Articles
    doc.text(wrappedArticles, cx + 2, y + 4.4);
    cx += cols[2].w;

    // Pieces
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLORS.ink);
    doc.text(String(pieces), cx + cols[3].w / 2, y + 4.6, { align: 'center' });
    cx += cols[3].w;

    // Date
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLORS.muted);
    doc.text(sanitize(formatDateShort(d.date_depot)), cx + cols[4].w / 2, y + 4.6, {
      align: 'center',
    });
    cx += cols[4].w;

    // Amount
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLORS.ink);
    doc.text(sanitize(fmtAmount(Number(d.total || 0))), cx + cols[5].w - 2, y + 4.6, {
      align: 'right',
    });

    y += rowH;
  });

  // Total row
  if (y + 12 > pageH - 20) {
    doc.addPage();
    y = 16;
  }
  doc.setFillColor(...COLORS.skyBg);
  doc.rect(MARGIN_X, y + 1, usableW, 8.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...COLORS.ink);
  doc.text(
    sanitize(lang === 'fr' ? `TOTAL (${depots.length} dépôts)` : `TOTAL (${depots.length} deposits)`),
    MARGIN_X + 3,
    y + 6.5,
  );
  doc.text(
    String(totalPieces),
    MARGIN_X + cols[0].w + cols[1].w + cols[2].w + cols[3].w / 2,
    y + 6.5,
    { align: 'center' },
  );
  doc.text(sanitize(fmtAmount(totalValue)), MARGIN_X + usableW - 2, y + 6.5, { align: 'right' });

  addPageFooters(
    doc,
    lang,
    boutique?.nom ? `${entreprise?.nom || 'PressingLite'} — ${boutique.nom}` : entreprise?.nom || 'PressingLite',
  );

  doc.save(`Inventaire-Stock-${slug(boutique?.nom || entreprise?.nom || 'PressingLite')}-${todayIso}.pdf`);
}

/**
 * Exports a monthly Virtual vs Physical reconciliation inventory audit to a clean A4 PDF.
 * Works both for a freshly completed monthly inventory and for any record from the History tab.
 */
export async function exportInventoryAuditPdf(params: {
  inventaire: InventaireRecord;
  entreprise: Entreprise | null;
  boutique: Boutique | null;
  lang: 'fr' | 'en';
}): Promise<void> {
  const { inventaire, entreprise, boutique, lang } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const usableW = pageW - MARGIN_X * 2;
  const logo = await loadPdfLogo(entreprise?.logo_url);

  const periodeLabel = formatPeriodeMoisLabel(inventaire.periode_mois, lang);
  const auditDateStr = new Date(inventaire.date_inventaire).toLocaleString(
    lang === 'fr' ? 'fr-FR' : 'en-US',
    { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' },
  );

  let y = drawDocumentHeader({
    doc,
    title: lang === 'fr' ? 'PV D’INVENTAIRE MENSUEL' : 'MONTHLY INVENTORY REPORT',
    subtitle: `${inventaire.titre} (${periodeLabel})`,
    badge:
      lang === 'fr'
        ? `Effectué le ${auditDateStr}${inventaire.realise_par ? ` · Par ${inventaire.realise_par}` : ''}`
        : `Completed ${auditDateStr}${inventaire.realise_par ? ` · By ${inventaire.realise_par}` : ''}`,
    entreprise,
    boutique,
    logo,
  });

  // 4-box comparison KPIs (Virtuel vs Physique vs Écarts)
  const boxGap = 2.5;
  const boxW = (usableW - boxGap * 3) / 4;
  const hasDiscrepancy =
    inventaire.ecart_pieces !== 0 || inventaire.nb_depots_manquants > 0 || inventaire.nb_depots_ecart_pieces > 0;

  const kpis = [
    {
      label: lang === 'fr' ? 'Stock Virtuel' : 'Virtual Stock',
      value: `${inventaire.nb_depots_virtuels} dép. / ${inventaire.total_pieces_virtuelles} pcs`,
      sub: fmtAmount(inventaire.valeur_virtuelle),
      bg: COLORS.skyBg,
      fg: COLORS.skyText,
    },
    {
      label: lang === 'fr' ? 'Stock Physique' : 'Physical Stock',
      value: `${inventaire.nb_depots_presents} dép. / ${inventaire.total_pieces_physiques} pcs`,
      sub: lang === 'fr' ? 'Constatés en boutique' : 'Counted on racks',
      bg: COLORS.emeraldBg,
      fg: COLORS.emeraldText,
    },
    {
      label: lang === 'fr' ? 'Écart Pièces' : 'Piece Variance',
      value: `${inventaire.ecart_pieces > 0 ? '+' : ''}${inventaire.ecart_pieces} pcs`,
      sub:
        inventaire.nb_depots_manquants > 0
          ? `${inventaire.nb_depots_manquants} ${lang === 'fr' ? 'dépôt(s) manquant(s)' : 'missing deposit(s)'}`
          : lang === 'fr'
            ? 'Aucun dépôt manquant'
            : 'No missing deposit',
      bg: hasDiscrepancy ? COLORS.redBg : COLORS.emeraldBg,
      fg: hasDiscrepancy ? COLORS.redText : COLORS.emeraldText,
    },
    {
      label: lang === 'fr' ? 'Valeur des écarts' : 'Variance Value',
      value: fmtAmount(inventaire.valeur_ecart),
      sub: hasDiscrepancy
        ? lang === 'fr'
          ? 'À régulariser'
          : 'Needs follow-up'
        : lang === 'fr'
          ? '100% Conforme'
          : '100% Matched',
      bg: inventaire.valeur_ecart > 0 ? COLORS.amberBg : COLORS.tint,
      fg: inventaire.valeur_ecart > 0 ? COLORS.amberText : COLORS.ink,
    },
  ];

  kpis.forEach((k, idx) => {
    const x = MARGIN_X + idx * (boxW + boxGap);
    doc.setFillColor(...k.bg);
    doc.roundedRect(x, y, boxW, 17, 2, 2, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...COLORS.muted);
    doc.text(sanitize(k.label), x + 2.5, y + 4.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(...k.fg);
    doc.text(sanitize(k.value), x + 2.5, y + 10);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(...COLORS.body);
    doc.text(sanitize(k.sub), x + 2.5, y + 14.5);
  });
  y += 22;

  // Comparison table
  const cols = [
    { label: lang === 'fr' ? 'N° Dépôt' : 'Deposit #', w: 25, align: 'left' as const },
    { label: 'Client', w: 32, align: 'left' as const },
    { label: lang === 'fr' ? 'Virtuel' : 'Virtual', w: 15, align: 'center' as const },
    { label: lang === 'fr' ? 'Physique' : 'Physical', w: 16, align: 'center' as const },
    { label: lang === 'fr' ? 'Écart' : 'Diff', w: 14, align: 'center' as const },
    { label: lang === 'fr' ? 'Statut' : 'Status', w: 24, align: 'center' as const },
    { label: lang === 'fr' ? 'Montant' : 'Amount', w: 23, align: 'right' as const },
    { label: lang === 'fr' ? 'Observation' : 'Note', w: 33, align: 'left' as const },
  ];

  const drawTableHeader = () => {
    doc.setFillColor(...COLORS.headerBg);
    doc.rect(MARGIN_X, y, usableW, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(255, 255, 255);
    let cx = MARGIN_X;
    cols.forEach((c) => {
      const tx =
        c.align === 'right' ? cx + c.w - 1.5 : c.align === 'center' ? cx + c.w / 2 : cx + 1.5;
      doc.text(sanitize(c.label), tx, y + 5, { align: c.align });
      cx += c.w;
    });
    y += 7.5;
  };

  drawTableHeader();

  inventaire.lignes.forEach((l, idx) => {
    const obsText = sanitize(l.observation || '—');
    const wrappedObs = doc.splitTextToSize(obsText, cols[7].w - 3) as string[];
    const rowH = Math.max(7, wrappedObs.length * 3.5 + 3);

    if (y + rowH > pageH - 25) {
      doc.addPage();
      y = 16;
      drawTableHeader();
    }

    const isMissing = l.statut_pointage === 'manquant' || l.statut_pointage === 'non_pointe';
    const isDiff = l.statut_pointage === 'ecart_pieces';

    if (isMissing) {
      doc.setFillColor(...COLORS.redBg);
      doc.rect(MARGIN_X, y, usableW, rowH, 'F');
    } else if (isDiff) {
      doc.setFillColor(...COLORS.amberBg);
      doc.rect(MARGIN_X, y, usableW, rowH, 'F');
    } else if (idx % 2 === 1) {
      doc.setFillColor(...COLORS.tint);
      doc.rect(MARGIN_X, y, usableW, rowH, 'F');
    }

    doc.setDrawColor(...COLORS.line);
    doc.setLineWidth(0.2);
    doc.line(MARGIN_X, y + rowH, MARGIN_X + usableW, y + rowH);

    let cx = MARGIN_X;
    doc.setFontSize(7.2);

    // Numero
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLORS.ink);
    doc.text(sanitize(l.numero || '—').slice(0, 16), cx + 1.5, y + 4.5);
    cx += cols[0].w;

    // Client
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLORS.body);
    doc.text(sanitize(l.client_nom || '—').slice(0, 20), cx + 1.5, y + 4.5);
    cx += cols[1].w;

    // Virtual pieces
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLORS.ink);
    doc.text(String(l.pieces_virtuelles), cx + cols[2].w / 2, y + 4.5, { align: 'center' });
    cx += cols[2].w;

    // Physical pieces
    doc.text(
      l.pieces_physiques === null ? '0' : String(l.pieces_physiques),
      cx + cols[3].w / 2,
      y + 4.5,
      { align: 'center' },
    );
    cx += cols[3].w;

    // Diff
    const diffVal = l.ecart_pieces;
    doc.setTextColor(
      ...(diffVal === 0 ? COLORS.emeraldText : diffVal < 0 ? COLORS.redText : COLORS.amberText),
    );
    doc.text(`${diffVal > 0 ? '+' : ''}${diffVal}`, cx + cols[4].w / 2, y + 4.5, {
      align: 'center',
    });
    cx += cols[4].w;

    // Status
    const statusLabel =
      l.statut_pointage === 'conforme'
        ? lang === 'fr'
          ? 'Conforme'
          : 'Matched'
        : l.statut_pointage === 'ecart_pieces'
          ? lang === 'fr'
            ? 'Écart pcs'
            : 'Piece diff'
          : lang === 'fr'
            ? 'Manquant'
            : 'Missing';
    doc.setTextColor(
      ...(l.statut_pointage === 'conforme'
        ? COLORS.emeraldText
        : isDiff
          ? COLORS.amberText
          : COLORS.redText),
    );
    doc.text(sanitize(statusLabel), cx + cols[5].w / 2, y + 4.5, { align: 'center' });
    cx += cols[5].w;

    // Amount
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLORS.body);
    doc.text(sanitize(fmtAmount(l.montant)), cx + cols[6].w - 1.5, y + 4.5, { align: 'right' });
    cx += cols[6].w;

    // Observation
    doc.setTextColor(...COLORS.muted);
    doc.text(wrappedObs, cx + 1.5, y + 4.3);

    y += rowH;
  });

  // Observations & Signature block
  if (inventaire.observations) {
    const obsWrapped = doc.splitTextToSize(sanitize(inventaire.observations), usableW - 8) as string[];
    const boxH = Math.max(12, obsWrapped.length * 4 + 8);
    if (y + boxH + 24 > pageH - 18) {
      doc.addPage();
      y = 18;
    }
    y += 5;
    doc.setFillColor(...COLORS.tint);
    doc.setDrawColor(...COLORS.line);
    doc.roundedRect(MARGIN_X, y, usableW, boxH, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...COLORS.ink);
    doc.text(
      sanitize(lang === 'fr' ? 'Observations générales de l’inventaire :' : 'General inventory notes:'),
      MARGIN_X + 4,
      y + 5,
    );
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(...COLORS.body);
    doc.text(obsWrapped, MARGIN_X + 4, y + 9.5);
    y += boxH;
  }

  if (y + 24 > pageH - 18) {
    doc.addPage();
    y = 20;
  }
  y += 10;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...COLORS.ink);
  doc.text(
    sanitize(lang === 'fr' ? 'Responsable de l’inventaire' : 'Inventory Officer'),
    MARGIN_X + 20,
    y,
  );
  doc.text(
    sanitize(lang === 'fr' ? 'Visa de la Direction' : 'Management Approval'),
    pageW - MARGIN_X - 50,
    y,
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...COLORS.muted);
  if (inventaire.realise_par) {
    doc.text(sanitize(inventaire.realise_par), MARGIN_X + 20, y + 5);
  }
  doc.setDrawColor(...COLORS.line);
  doc.line(MARGIN_X + 12, y + 16, MARGIN_X + 70, y + 16);
  doc.line(pageW - MARGIN_X - 66, y + 16, pageW - MARGIN_X - 10, y + 16);

  addPageFooters(
    doc,
    lang,
    `${boutique?.nom || entreprise?.nom || 'PressingLite'} — ${periodeLabel}`,
  );

  doc.save(
    `Inventaire-${inventaire.periode_mois}-${slug(boutique?.nom || entreprise?.nom || 'PressingLite')}.pdf`,
  );
}

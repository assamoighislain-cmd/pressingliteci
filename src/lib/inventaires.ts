import { supabase } from '@/lib/supabase';
import { notifyRealtimeMutation } from '@/lib/realtimeSync';

export type PointageStatut = 'conforme' | 'ecart_pieces' | 'manquant' | 'non_pointe';

export interface InventaireLigne {
  depot_id: string;
  numero: string;
  client_nom: string;
  date_depot: string | null;
  date_retrait_prevue: string | null;
  articles_resume: string;
  pieces_virtuelles: number;
  pieces_physiques: number | null;
  ecart_pieces: number;
  statut_pointage: PointageStatut;
  montant: number;
  observation: string;
}

export interface InventaireRecord {
  id: string;
  tenant_id: string;
  boutique_id: string | null;
  periode_mois: string; // YYYY-MM
  date_inventaire: string;
  titre: string;
  statut: 'brouillon' | 'valide';
  nb_depots_virtuels: number;
  nb_depots_physiques: number;
  nb_depots_presents: number;
  nb_depots_manquants: number;
  nb_depots_ecart_pieces: number;
  total_pieces_virtuelles: number;
  total_pieces_physiques: number;
  ecart_pieces: number;
  valeur_virtuelle: number;
  valeur_ecart: number;
  lignes: InventaireLigne[];
  observations: string | null;
  realise_par: string | null;
  created_by?: string | null;
  created_at: string;
}

export interface CreateInventaireInput {
  tenant_id: string;
  boutique_id: string | null;
  periode_mois: string;
  titre: string;
  lignes: InventaireLigne[];
  observations: string | null;
  realise_par: string | null;
  created_by: string | null;
}

export function computePointageStatut(
  piecesVirtuelles: number,
  piecesPhysiques: number | null,
): PointageStatut {
  if (piecesPhysiques === null) return 'non_pointe';
  if (piecesPhysiques <= 0 && piecesVirtuelles > 0) return 'manquant';
  if (piecesPhysiques === piecesVirtuelles) return 'conforme';
  return 'ecart_pieces';
}

export function computeInventaireTotals(lignes: InventaireLigne[]) {
  const nb_depots_virtuels = lignes.length;
  let nb_depots_presents = 0;
  let nb_depots_manquants = 0;
  let nb_depots_ecart_pieces = 0;
  let total_pieces_virtuelles = 0;
  let total_pieces_physiques = 0;
  let valeur_virtuelle = 0;
  let valeur_ecart = 0;

  for (const l of lignes) {
    const pv = Math.max(0, Number(l.pieces_virtuelles) || 0);
    const pp = l.pieces_physiques === null ? 0 : Math.max(0, Number(l.pieces_physiques) || 0);
    const montant = Math.max(0, Number(l.montant) || 0);

    total_pieces_virtuelles += pv;
    total_pieces_physiques += pp;
    valeur_virtuelle += montant;

    if (l.statut_pointage === 'conforme') {
      nb_depots_presents += 1;
    } else if (l.statut_pointage === 'ecart_pieces') {
      nb_depots_presents += 1;
      nb_depots_ecart_pieces += 1;
      if (pv > 0 && pp < pv) {
        valeur_ecart += Math.round((montant * (pv - pp)) / pv);
      }
    } else if (l.statut_pointage === 'manquant') {
      nb_depots_manquants += 1;
      valeur_ecart += montant;
    } else {
      // non_pointe treated as missing from physical count
      nb_depots_manquants += 1;
      valeur_ecart += montant;
    }
  }

  return {
    nb_depots_virtuels,
    nb_depots_physiques: nb_depots_presents,
    nb_depots_presents,
    nb_depots_manquants,
    nb_depots_ecart_pieces,
    total_pieces_virtuelles,
    total_pieces_physiques,
    ecart_pieces: total_pieces_physiques - total_pieces_virtuelles,
    valeur_virtuelle,
    valeur_ecart,
  };
}

export function formatPeriodeMoisLabel(periodeMois: string, lang: 'fr' | 'en' = 'fr'): string {
  const match = /^(\d{4})-(\d{2})$/.exec((periodeMois || '').trim());
  if (!match) return periodeMois;
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const d = new Date(year, monthIdx, 1);
  if (Number.isNaN(d.getTime())) return periodeMois;
  const label = d.toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-US', {
    month: 'long',
    year: 'numeric',
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function localCacheKey(tenantId: string, boutiqueId: string | null): string {
  return `pressinglite_inventaires_${tenantId}_${boutiqueId ?? 'all'}`;
}

function readLocalInventaires(tenantId: string, boutiqueId: string | null): InventaireRecord[] {
  try {
    const raw = localStorage.getItem(localCacheKey(tenantId, boutiqueId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as InventaireRecord[]) : [];
  } catch {
    return [];
  }
}

function writeLocalInventaires(
  tenantId: string,
  boutiqueId: string | null,
  records: InventaireRecord[],
): void {
  try {
    localStorage.setItem(localCacheKey(tenantId, boutiqueId), JSON.stringify(records.slice(0, 60)));
  } catch {
    // ignore storage quota
  }
}

export async function fetchInventairesHistory(
  tenantId: string,
  boutiqueId: string | null,
): Promise<InventaireRecord[]> {
  const localRecords = readLocalInventaires(tenantId, boutiqueId);
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return localRecords;
  }

  try {
    let query = supabase
      .from('inventaires')
      .select('*')
      .eq('tenant_id', tenantId)
      .order('date_inventaire', { ascending: false })
      .limit(100);

    if (boutiqueId) {
      query = query.or(`boutique_id.eq.${boutiqueId},boutique_id.is.null`);
    }

    const { data, error } = await query;
    if (error || !Array.isArray(data)) {
      return localRecords;
    }

    const normalized: InventaireRecord[] = data.map((row) => ({
      ...(row as InventaireRecord),
      valeur_virtuelle: Number(row.valeur_virtuelle ?? 0),
      valeur_ecart: Number(row.valeur_ecart ?? 0),
      lignes: Array.isArray(row.lignes) ? (row.lignes as InventaireLigne[]) : [],
    }));
    writeLocalInventaires(tenantId, boutiqueId, normalized);
    return normalized;
  } catch {
    return localRecords;
  }
}

export async function saveInventaireRecord(
  input: CreateInventaireInput,
): Promise<{ data: InventaireRecord | null; savedLocallyOnly?: boolean; error?: string }> {
  const totals = computeInventaireTotals(input.lignes);
  const nowIso = new Date().toISOString();

  const payload = {
    tenant_id: input.tenant_id,
    boutique_id: input.boutique_id,
    periode_mois: input.periode_mois,
    date_inventaire: nowIso,
    titre: input.titre.trim() || `Inventaire — ${input.periode_mois}`,
    statut: 'valide' as const,
    ...totals,
    lignes: input.lignes,
    observations: input.observations?.trim() || null,
    realise_par: input.realise_par?.trim() || null,
    created_by: input.created_by,
  };

  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      const { data, error } = await supabase
        .from('inventaires')
        .insert(payload)
        .select('*')
        .single();

      if (!error && data) {
        const saved: InventaireRecord = {
          ...(data as InventaireRecord),
          valeur_virtuelle: Number(data.valeur_virtuelle ?? 0),
          valeur_ecart: Number(data.valeur_ecart ?? 0),
          lignes: Array.isArray(data.lignes) ? (data.lignes as InventaireLigne[]) : input.lignes,
        };
        const existing = readLocalInventaires(input.tenant_id, input.boutique_id);
        writeLocalInventaires(input.tenant_id, input.boutique_id, [saved, ...existing]);
        notifyRealtimeMutation('inventaires', true);
        return { data: saved };
      }

      // If table not yet migrated on Supabase, gracefully store locally with a clear notice
      const msg = error?.message || '';
      if (!/relation.*inventaires|schema cache|does not exist/i.test(msg)) {
        return { data: null, error: msg || 'Erreur lors de la sauvegarde.' };
      }
    } catch {
      // fall through to local save
    }
  }

  const localRecord: InventaireRecord = {
    id: `local-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`,
    ...payload,
    created_at: nowIso,
  };
  const existing = readLocalInventaires(input.tenant_id, input.boutique_id);
  writeLocalInventaires(input.tenant_id, input.boutique_id, [localRecord, ...existing]);
  return { data: localRecord, savedLocallyOnly: true };
}

export async function deleteInventaireRecord(
  id: string,
  tenantId: string,
  boutiqueId: string | null,
): Promise<{ error?: string }> {
  const existing = readLocalInventaires(tenantId, boutiqueId);
  writeLocalInventaires(
    tenantId,
    boutiqueId,
    existing.filter((r) => r.id !== id),
  );

  if (id.startsWith('local-')) {
    return {};
  }

  try {
    const { error } = await supabase.from('inventaires').delete().eq('id', id);
    if (error) return { error: error.message };
    notifyRealtimeMutation('inventaires', true);
    return {};
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Erreur lors de la suppression.' };
  }
}

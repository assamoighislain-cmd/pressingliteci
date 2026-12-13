// Supabase Edge Function: global-monnaie-payment
// Handles in-app Global Monnaie payment initiation & verification for per-boutique exploitation licences.
// Pricing is strictly computed server-side per boutique:
// Plans: mensuelle (1 month = 10 000 FCFA), semestrielle (6 months = 50 000 FCFA), annuelle (12 months = 100 000 FCFA).

import { createClient } from 'npm:@supabase/supabase-js@2';

const MONTHLY_RATE_XOF = 10_000;

const PLAN_CONFIG: Record<string, { months: number; unitPriceXof: number }> = {
  mensuelle: { months: 1, unitPriceXof: 10_000 },
  semestrielle: { months: 6, unitPriceXof: 50_000 },
  annuelle: { months: 12, unitPriceXof: 100_000 },
};

const ALLOWED_OPERATORS = new Set([
  'global_monnaie',
  'orange_money',
  'mtn_momo',
  'moov_money',
  'wave',
]);

const PAID_STATUSES = new Set([
  'paid',
  'success',
  'succeeded',
  'completed',
  'accepted',
  'approved',
  'ok',
]);

const FAILED_STATUSES = new Set([
  'failed',
  'rejected',
  'refused',
  'cancelled',
  'canceled',
  'expired',
  'error',
]);

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function sanitizeSafeUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === 'localhost')) {
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function sanitizePhone(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[^\d+]/g, '').slice(0, 20);
}

function buildTransactionRef(): string {
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 12);
  return `GM-${stamp}-${rand}`;
}

function extractGatewayStatus(payload: Record<string, unknown>): string {
  const candidates = [
    payload.status,
    payload.state,
    payload.payment_status,
    (payload.data as Record<string, unknown> | undefined)?.status,
    (payload.data as Record<string, unknown> | undefined)?.state,
    (payload.transaction as Record<string, unknown> | undefined)?.status,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) {
      return c.trim().toLowerCase();
    }
  }
  return '';
}

function extractPaymentUrl(payload: Record<string, unknown>): string | null {
  const candidates = [
    payload.payment_url,
    payload.checkout_url,
    payload.redirect_url,
    payload.url,
    (payload.data as Record<string, unknown> | undefined)?.payment_url,
    (payload.data as Record<string, unknown> | undefined)?.checkout_url,
    (payload.data as Record<string, unknown> | undefined)?.url,
  ];
  for (const c of candidates) {
    const safe = sanitizeSafeUrl(c);
    if (safe) return safe;
  }
  return null;
}

function extractProviderTxId(payload: Record<string, unknown>): string | null {
  const candidates = [
    payload.provider_transaction_id,
    payload.transaction_id,
    payload.payment_token,
    payload.reference,
    payload.id,
    (payload.data as Record<string, unknown> | undefined)?.transaction_id,
    (payload.data as Record<string, unknown> | undefined)?.payment_token,
    (payload.data as Record<string, unknown> | undefined)?.id,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim().slice(0, 120);
    if (typeof c === 'number' && Number.isFinite(c)) return String(c);
  }
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Configuration serveur Supabase manquante.' }, 500);
  }

  const authHeader = req.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return jsonResponse({ error: 'Authentification requise.' }, 401);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Verify caller identity via Supabase Auth
  const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
  if (userErr || !userData?.user) {
    return jsonResponse({ error: 'Session expirée ou invalide.' }, 401);
  }
  const caller = userData.user;

  // Check if caller is super admin
  const { data: superAdminRow } = await supabaseAdmin
    .from('super_admins')
    .select('user_id')
    .eq('user_id', caller.id)
    .maybeSingle();
  const isSuperAdmin = Boolean(superAdminRow);

  // Resolve caller's tenant_id & entreprise server-side (never trusted from request body)
  let callerTenantId: string | null = null;
  const { data: memberRows } = await supabaseAdmin
    .from('entreprise_members')
    .select('tenant_id, role')
    .eq('user_id', caller.id);

  if (memberRows && memberRows.length > 0) {
    const adminRow = memberRows.find((m) => m.role === 'admin');
    callerTenantId = (adminRow ?? memberRows[0]).tenant_id;
  } else {
    const { data: ownedEnt } = await supabaseAdmin
      .from('entreprise')
      .select('user_id')
      .eq('user_id', caller.id)
      .maybeSingle();
    if (ownedEnt?.user_id) callerTenantId = ownedEnt.user_id;
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Corps de requête JSON invalide.' }, 400);
  }

  const action = typeof body.action === 'string' ? body.action : 'initiate';

  const gmApiUrl = (Deno.env.get('GLOBAL_MONNAIE_API_URL') || '').trim();
  const gmStatusUrl = (Deno.env.get('GLOBAL_MONNAIE_STATUS_URL') || '').trim();
  const gmApiKey = (Deno.env.get('GLOBAL_MONNAIE_API_KEY') || '').trim();
  const gmMerchantId = (Deno.env.get('GLOBAL_MONNAIE_MERCHANT_ID') || '').trim();
  const gmWebhookUrl =
    (Deno.env.get('GLOBAL_MONNAIE_WEBHOOK_URL') || '').trim() ||
    `${supabaseUrl}/functions/v1/global-monnaie-webhook`;

  // ─── ACTION: INITIATE PAYMENT ───
  if (action === 'initiate') {
    if (!callerTenantId) {
      return jsonResponse({ error: 'Aucune entreprise associée à ce compte.' }, 403);
    }

    const { data: entRow } = await supabaseAdmin
      .from('entreprise')
      .select('id, nom, user_id')
      .eq('user_id', callerTenantId)
      .maybeSingle();

    if (!entRow) {
      return jsonResponse({ error: 'Entreprise introuvable.' }, 404);
    }

    const formule = typeof body.formule === 'string' ? body.formule.trim().toLowerCase() : '';
    const planConfig = PLAN_CONFIG[formule];
    if (!planConfig) {
      return jsonResponse(
        { error: 'Formule invalide. Choisissez mensuelle, semestrielle ou annuelle.' },
        400,
      );
    }
    const dureeMois = planConfig.months;

    const rawBoutiqueIds = Array.isArray(body.boutique_ids) ? body.boutique_ids : [];
    const requestedIds = Array.from(
      new Set(
        rawBoutiqueIds
          .filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x.trim()))
          .map((x) => x.trim()),
      ),
    );

    if (requestedIds.length === 0) {
      return jsonResponse({ error: 'Veuillez sélectionner au moins une boutique.' }, 400);
    }

    // Verify every requested boutique belongs strictly to the caller's tenant
    const { data: validBoutiques, error: bErr } = await supabaseAdmin
      .from('boutiques')
      .select('id, nom')
      .eq('tenant_id', callerTenantId)
      .in('id', requestedIds);

    if (bErr || !validBoutiques || validBoutiques.length !== requestedIds.length) {
      return jsonResponse(
        { error: 'Une ou plusieurs boutiques sélectionnées sont invalides pour votre entreprise.' },
        403,
      );
    }

    const operateurRaw = typeof body.operateur === 'string' ? body.operateur.trim().toLowerCase() : 'global_monnaie';
    const operateur = ALLOWED_OPERATORS.has(operateurRaw) ? operateurRaw : 'global_monnaie';

    const telephone = sanitizePhone(body.telephone);
    if (telephone.replace(/\D/g, '').length < 8) {
      return jsonResponse(
        { error: 'Veuillez saisir un numéro Global Monnaie / Mobile Money valide (au moins 8 chiffres).' },
        400,
      );
    }

    const returnUrl = sanitizeSafeUrl(body.return_url) || '';
    const montantTotal = planConfig.unitPriceXof * validBoutiques.length;
    const transactionRef = buildTransactionRef();

    // Insert pending payment record first
    const { data: paymentRow, error: insErr } = await supabaseAdmin
      .from('licence_paiements')
      .insert({
        entreprise_id: entRow.id,
        tenant_id: callerTenantId,
        boutique_ids: validBoutiques.map((b) => b.id),
        formule,
        duree_mois: dureeMois,
        tarif_mensuel: MONTHLY_RATE_XOF,
        montant_total: montantTotal,
        devise: 'XOF',
        provider: 'global_monnaie',
        operateur,
        telephone,
        transaction_ref: transactionRef,
        statut: 'pending',
        created_by: caller.id,
      })
      .select('*')
      .single();

    if (insErr || !paymentRow) {
      return jsonResponse(
        { error: insErr?.message || 'Impossible de créer la transaction de paiement.' },
        500,
      );
    }

    // If Global Monnaie gateway credentials are not yet configured in Supabase Edge Function secrets,
    // return a clear pending response (never fake/auto-approve unpaid transactions).
    if (!gmApiUrl || !gmApiKey) {
      return jsonResponse({
        ok: true,
        gateway_configured: false,
        payment_id: paymentRow.id,
        transaction_ref: transactionRef,
        montant_total: montantTotal,
        devise: 'XOF',
        statut: 'pending',
        payment_url: null,
        message:
          'Demande de paiement enregistrée. La passerelle Global Monnaie attend la configuration des clés marchandes (GLOBAL_MONNAIE_API_URL et GLOBAL_MONNAIE_API_KEY) dans les secrets Supabase.',
      });
    }

    // Call Global Monnaie API server-side
    try {
      const description = `Licence PressingLite (${formule}, ${validBoutiques.length} boutique${validBoutiques.length > 1 ? 's' : ''}) - ${entRow.nom}`;
      const gatewayPayload: Record<string, unknown> = {
        merchant_id: gmMerchantId || undefined,
        site_id: gmMerchantId || undefined,
        transaction_id: transactionRef,
        transaction_ref: transactionRef,
        amount: montantTotal,
        currency: 'XOF',
        description,
        customer_phone_number: telephone,
        phone: telephone,
        operator: operateur,
        channel: operateur === 'global_monnaie' ? 'MOBILE_MONEY' : operateur.toUpperCase(),
        notify_url: gmWebhookUrl,
        webhook_url: gmWebhookUrl,
        return_url: returnUrl || undefined,
        metadata: {
          payment_id: paymentRow.id,
          entreprise_id: entRow.id,
          formule,
          boutique_count: validBoutiques.length,
        },
      };

      const gwRes = await fetch(gmApiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${gmApiKey}`,
          'X-API-Key': gmApiKey,
        },
        body: JSON.stringify(gatewayPayload),
      });

      const gwText = await gwRes.text();
      let gwJson: Record<string, unknown> = {};
      try {
        gwJson = gwText ? (JSON.parse(gwText) as Record<string, unknown>) : {};
      } catch {
        gwJson = { raw_text: gwText.slice(0, 500) };
      }

      if (!gwRes.ok) {
        await supabaseAdmin
          .from('licence_paiements')
          .update({
            statut: 'failed',
            raw_response: gwJson,
            updated_at: new Date().toISOString(),
          })
          .eq('id', paymentRow.id);

        return jsonResponse(
          {
            error:
              (typeof gwJson.message === 'string' && gwJson.message) ||
              `Erreur de la passerelle Global Monnaie (HTTP ${gwRes.status}).`,
            transaction_ref: transactionRef,
          },
          502,
        );
      }

      const paymentUrl = extractPaymentUrl(gwJson);
      const providerTxId = extractProviderTxId(gwJson);
      const gwStatus = extractGatewayStatus(gwJson);
      const ussdInstruction =
        typeof gwJson.ussd_instruction === 'string'
          ? gwJson.ussd_instruction
          : typeof gwJson.message === 'string'
            ? gwJson.message
            : null;

      await supabaseAdmin
        .from('licence_paiements')
        .update({
          provider_transaction_id: providerTxId,
          payment_url: paymentUrl,
          raw_response: gwJson,
          updated_at: new Date().toISOString(),
        })
        .eq('id', paymentRow.id);

      // If Global Monnaie synchronously returned a confirmed PAID status, activate immediately
      if (PAID_STATUSES.has(gwStatus)) {
        await supabaseAdmin.rpc('activate_boutique_licences_from_payment', {
          p_payment_id: paymentRow.id,
          p_provider_tx_id: providerTxId,
        });
        return jsonResponse({
          ok: true,
          gateway_configured: true,
          paid: true,
          activated: true,
          payment_id: paymentRow.id,
          transaction_ref: transactionRef,
          montant_total: montantTotal,
          devise: 'XOF',
          statut: 'paid',
          payment_url: paymentUrl,
          ussd_instruction: ussdInstruction,
        });
      }

      return jsonResponse({
        ok: true,
        gateway_configured: true,
        paid: false,
        activated: false,
        payment_id: paymentRow.id,
        transaction_ref: transactionRef,
        montant_total: montantTotal,
        devise: 'XOF',
        statut: 'pending',
        payment_url: paymentUrl,
        ussd_instruction: ussdInstruction,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur réseau vers Global Monnaie.';
      await supabaseAdmin
        .from('licence_paiements')
        .update({
          raw_response: { network_error: msg },
          updated_at: new Date().toISOString(),
        })
        .eq('id', paymentRow.id);

      return jsonResponse(
        {
          error: `Impossible de joindre la passerelle Global Monnaie : ${msg}`,
          transaction_ref: transactionRef,
        },
        502,
      );
    }
  }

  // ─── ACTION: VERIFY PAYMENT STATUS ───
  if (action === 'verify') {
    const transactionRef =
      typeof body.transaction_ref === 'string' ? body.transaction_ref.trim() : '';
    const paymentId = typeof body.payment_id === 'string' ? body.payment_id.trim() : '';

    if (!transactionRef && !paymentId) {
      return jsonResponse({ error: 'Référence de transaction requise.' }, 400);
    }

    let query = supabaseAdmin.from('licence_paiements').select('*');
    if (paymentId) {
      query = query.eq('id', paymentId);
    } else {
      query = query.eq('transaction_ref', transactionRef);
    }

    const { data: payment, error: pErr } = await query.maybeSingle();
    if (pErr || !payment) {
      return jsonResponse({ error: 'Transaction introuvable.' }, 404);
    }

    if (!isSuperAdmin && payment.tenant_id !== callerTenantId) {
      return jsonResponse({ error: 'Accès refusé à cette transaction.' }, 403);
    }

    // Already paid -> ensure licences are activated and return immediately
    if (payment.statut === 'paid') {
      if (!payment.activated_at) {
        await supabaseAdmin.rpc('activate_boutique_licences_from_payment', {
          p_payment_id: payment.id,
          p_provider_tx_id: payment.provider_transaction_id,
        });
      }
      return jsonResponse({
        ok: true,
        paid: true,
        activated: true,
        statut: 'paid',
        transaction_ref: payment.transaction_ref,
        payment_id: payment.id,
      });
    }

    if (payment.statut === 'failed' || payment.statut === 'cancelled' || payment.statut === 'expired') {
      return jsonResponse({
        ok: true,
        paid: false,
        activated: false,
        statut: payment.statut,
        transaction_ref: payment.transaction_ref,
        payment_id: payment.id,
      });
    }

    // Poll Global Monnaie status API if configured
    const statusEndpoint = gmStatusUrl || (gmApiUrl ? `${gmApiUrl.replace(/\/+$/, '')}/status` : '');
    if (!statusEndpoint || !gmApiKey) {
      return jsonResponse({
        ok: true,
        gateway_configured: false,
        paid: false,
        activated: false,
        statut: payment.statut,
        transaction_ref: payment.transaction_ref,
        payment_id: payment.id,
      });
    }

    try {
      const checkRes = await fetch(statusEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${gmApiKey}`,
          'X-API-Key': gmApiKey,
        },
        body: JSON.stringify({
          merchant_id: gmMerchantId || undefined,
          site_id: gmMerchantId || undefined,
          transaction_id: payment.transaction_ref,
          transaction_ref: payment.transaction_ref,
          provider_transaction_id: payment.provider_transaction_id || undefined,
        }),
      });

      const checkText = await checkRes.text();
      let checkJson: Record<string, unknown> = {};
      try {
        checkJson = checkText ? (JSON.parse(checkText) as Record<string, unknown>) : {};
      } catch {
        checkJson = { raw_text: checkText.slice(0, 500) };
      }

      const gwStatus = extractGatewayStatus(checkJson);
      const providerTxId = extractProviderTxId(checkJson) || payment.provider_transaction_id;

      if (PAID_STATUSES.has(gwStatus)) {
        const { error: actErr } = await supabaseAdmin.rpc(
          'activate_boutique_licences_from_payment',
          {
            p_payment_id: payment.id,
            p_provider_tx_id: providerTxId,
          },
        );
        if (actErr) {
          return jsonResponse({ error: actErr.message }, 500);
        }
        return jsonResponse({
          ok: true,
          paid: true,
          activated: true,
          statut: 'paid',
          transaction_ref: payment.transaction_ref,
          payment_id: payment.id,
        });
      }

      if (FAILED_STATUSES.has(gwStatus)) {
        await supabaseAdmin
          .from('licence_paiements')
          .update({
            statut: 'failed',
            raw_response: checkJson,
            updated_at: new Date().toISOString(),
          })
          .eq('id', payment.id);

        return jsonResponse({
          ok: true,
          paid: false,
          activated: false,
          statut: 'failed',
          transaction_ref: payment.transaction_ref,
          payment_id: payment.id,
        });
      }

      return jsonResponse({
        ok: true,
        paid: false,
        activated: false,
        statut: 'pending',
        transaction_ref: payment.transaction_ref,
        payment_id: payment.id,
      });
    } catch {
      return jsonResponse({
        ok: true,
        paid: false,
        activated: false,
        statut: payment.statut,
        transaction_ref: payment.transaction_ref,
        payment_id: payment.id,
      });
    }
  }

  return jsonResponse({ error: 'Action non supportée.' }, 400);
});

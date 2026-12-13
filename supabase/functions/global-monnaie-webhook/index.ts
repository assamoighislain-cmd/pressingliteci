// Supabase Edge Function: global-monnaie-webhook
// Server-to-server webhook receiving payment confirmation from Global Monnaie.
// Verifies HMAC-SHA256 signature (constant-time), validates amount & currency,
// and automatically activates the corresponding boutique exploitation licence(s).

import { createClient } from 'npm:@supabase/supabase-js@2';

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

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim().replace(/^sha256=/i, '');
  if (!/^[0-9a-f]+$/i.test(clean) || clean.length % 2 !== 0) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function verifyHmacSha256(
  rawBody: string,
  signatureHeader: string,
  secret: string,
): Promise<boolean> {
  const providedBytes = hexToBytes(signatureHeader);
  if (!providedBytes) return false;

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const expectedBuf = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
  const expectedBytes = new Uint8Array(expectedBuf);
  return timingSafeEqual(expectedBytes, providedBytes);
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const webhookSecret = (Deno.env.get('GLOBAL_MONNAIE_WEBHOOK_SECRET') || '').trim();

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Server configuration error' }, 500);
  }

  // Fail closed if webhook secret is not configured
  if (!webhookSecret) {
    return jsonResponse({ error: 'Webhook secret not configured' }, 503);
  }

  const rawBody = await req.text();
  const signatureHeader =
    req.headers.get('x-global-monnaie-signature') ||
    req.headers.get('x-signature') ||
    req.headers.get('x-token') ||
    '';

  const validSig = await verifyHmacSha256(rawBody, signatureHeader, webhookSecret);
  if (!validSig) {
    return jsonResponse({ error: 'Invalid webhook signature' }, 401);
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload' }, 400);
  }

  const dataObj = (payload.data && typeof payload.data === 'object'
    ? (payload.data as Record<string, unknown>)
    : payload) as Record<string, unknown>;

  const txRefCandidates = [
    payload.transaction_ref,
    payload.transaction_id,
    payload.cpm_trans_id,
    dataObj.transaction_ref,
    dataObj.transaction_id,
  ];
  const transactionRef = txRefCandidates.find(
    (v): v is string => typeof v === 'string' && v.trim().length > 0,
  )?.trim();

  if (!transactionRef) {
    return jsonResponse({ error: 'Missing transaction reference' }, 400);
  }

  const statusCandidates = [
    payload.status,
    payload.state,
    payload.payment_status,
    dataObj.status,
    dataObj.state,
  ];
  const rawStatus = (
    statusCandidates.find((v): v is string => typeof v === 'string' && v.trim().length > 0) || ''
  )
    .trim()
    .toLowerCase();

  const providerTxCandidates = [
    payload.provider_transaction_id,
    payload.reference,
    dataObj.provider_transaction_id,
    dataObj.reference,
    dataObj.id,
  ];
  const providerTxId =
    providerTxCandidates
      .find((v): v is string => typeof v === 'string' && v.trim().length > 0)
      ?.trim()
      .slice(0, 120) || null;

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: payment, error: findErr } = await supabaseAdmin
    .from('licence_paiements')
    .select('*')
    .eq('transaction_ref', transactionRef)
    .maybeSingle();

  if (findErr || !payment) {
    return jsonResponse({ error: 'Transaction not found' }, 404);
  }

  // Validate amount if provided by gateway to prevent underpayment tampering
  const reportedAmount = Number(payload.amount ?? dataObj.amount);
  if (Number.isFinite(reportedAmount) && reportedAmount > 0) {
    if (Math.round(reportedAmount) < Math.round(Number(payment.montant_total))) {
      await supabaseAdmin
        .from('licence_paiements')
        .update({
          statut: 'failed',
          raw_response: { error: 'amount_mismatch', reported: reportedAmount, payload },
          updated_at: new Date().toISOString(),
        })
        .eq('id', payment.id);
      return jsonResponse({ error: 'Amount mismatch' }, 400);
    }
  }

  // Validate currency if provided
  const reportedCurrency = String(payload.currency ?? dataObj.currency ?? '').trim().toUpperCase();
  if (reportedCurrency && reportedCurrency !== 'XOF' && reportedCurrency !== 'FCFA') {
    return jsonResponse({ error: 'Currency mismatch' }, 400);
  }

  if (PAID_STATUSES.has(rawStatus)) {
    const { data: actResult, error: actErr } = await supabaseAdmin.rpc(
      'activate_boutique_licences_from_payment',
      {
        p_payment_id: payment.id,
        p_provider_tx_id: providerTxId,
      },
    );

    if (actErr) {
      return jsonResponse({ error: actErr.message }, 500);
    }

    return jsonResponse({ ok: true, activated: true, result: actResult });
  }

  if (FAILED_STATUSES.has(rawStatus)) {
    await supabaseAdmin
      .from('licence_paiements')
      .update({
        statut: 'failed',
        raw_response: payload,
        updated_at: new Date().toISOString(),
      })
      .eq('id', payment.id);
    return jsonResponse({ ok: true, activated: false, statut: 'failed' });
  }

  return jsonResponse({ ok: true, activated: false, statut: payment.statut });
});

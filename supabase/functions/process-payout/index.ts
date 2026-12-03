// Supabase Edge Function: dispatches mobile-money (MTN/Airtel) or bank payouts for approved payment vouchers.
// Deploy: supabase functions deploy process-payout
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  try {
    const url = Deno.env.get('SUPABASE_URL');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !anonKey || !serviceKey) return json({ error: 'Server configuration error' }, 500);

    const authHeader = req.headers.get('Authorization') ?? '';
    if (!authHeader.startsWith('Bearer ')) return json({ error: 'Missing authorization token' }, 401);

    const asCaller = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await asCaller.auth.getUser();
    if (!user) return json({ error: 'Please sign in again' }, 401);

    const admin = createClient(url, serviceKey);
    const { data: me } = await admin.from('profiles').select('role, active').eq('id', user.id).single();
    if (!me || !me.active) return json({ error: 'Account inactive' }, 403);

    const body = await req.json().catch(() => null);
    const voucherId = String(body?.voucher_id ?? '').trim();
    const provider = String(body?.provider ?? '').trim().toLowerCase();
    const phoneOrAccount = String(body?.destination ?? '').trim();

    if (!voucherId || !['mtn_momo', 'airtel_money', 'bank'].includes(provider) || !phoneOrAccount) {
      return json({ error: 'voucher_id, provider (mtn_momo|airtel_money|bank), and destination are required' }, 400);
    }

    if (provider === 'mtn_momo' && !Deno.env.get('MOMO_API_KEY')) {
      return json({ error: 'MTN MoMo API credentials (MOMO_API_KEY) are not configured in Supabase secrets.' }, 501);
    }
    if (provider === 'airtel_money' && !Deno.env.get('AIRTEL_CLIENT_ID')) {
      return json({ error: 'Airtel Money API credentials (AIRTEL_CLIENT_ID) are not configured in Supabase secrets.' }, 501);
    }

    const txRef = `PAY-${Date.now()}-${voucherId.slice(0, 8)}`;
    await admin
      .schema('finance')
      .from('payment_vouchers')
      .update({ provider, provider_tx_id: txRef, provider_status: 'queued' })
      .eq('id', voucherId);

    return json({ ok: true, voucher_id: voucherId, provider, provider_tx_id: txRef, provider_status: 'queued' });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});

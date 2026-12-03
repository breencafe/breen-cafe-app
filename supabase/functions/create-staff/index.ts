// Supabase Edge Function: lets OWNER (or MANAGER for ordinary operational staff only) create staff logins securely.
// Deploy: supabase functions deploy create-staff
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const ALL_ROLES = ['owner', 'manager', 'cashier', 'waiter', 'kitchen', 'accountant'] as const;
const PRIVILEGED_ROLES = new Set(['owner', 'manager', 'accountant']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
    const { data: me } = await admin.from('profiles').select('role, active, location_id').eq('id', user.id).single();
    if (!me || !me.active || !['owner', 'manager'].includes(me.role)) {
      return json({ error: 'Only an active owner or manager can add staff' }, 403);
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') return json({ error: 'Invalid JSON request body' }, 400);

    const name = String(body.name ?? '').trim();
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = String(body.password ?? '');
    const role = String(body.role ?? '');
    const requestedLocationId = body.location_id != null ? Number(body.location_id) : null;

    if (!ALL_ROLES.includes(role as (typeof ALL_ROLES)[number])) {
      return json({ error: 'Invalid role' }, 400);
    }

    // Strict role escalation guard: managers CANNOT create owner, manager, or accountant accounts
    if (me.role !== 'owner' && PRIVILEGED_ROLES.has(role)) {
      await admin.from('security_audit_log').insert({
        actor_id: user.id,
        action: 'create_staff_blocked',
        new_role: role,
        location_id: me.location_id,
        success: false,
        details: { email, reason: 'Manager attempted to create privileged role' },
      });
      return json({ error: 'Only the owner can create owner, manager, or accountant accounts' }, 403);
    }

    if (!name || name.length < 2) {
      return json({ error: 'Full name is required (at least 2 characters)' }, 400);
    }
    if (!EMAIL_RE.test(email)) {
      return json({ error: 'Valid email address is required' }, 400);
    }
    if (password.length < 8) {
      return json({ error: 'Password must be at least 8 characters' }, 400);
    }

    // Branch isolation: non-owners may only onboard staff into their own assigned branch
    const targetLocationId =
      me.role === 'owner' && requestedLocationId && Number.isFinite(requestedLocationId)
        ? requestedLocationId
        : me.location_id ?? null;

    if (me.role !== 'owner' && requestedLocationId && requestedLocationId !== me.location_id) {
      return json({ error: 'Managers can only assign new staff to their own branch' }, 403);
    }

    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name },
    });
    if (error || !data.user) return json({ error: error?.message ?? 'Could not create user' }, 400);

    const patch: Record<string, unknown> = { name, email, role, active: true };
    if (targetLocationId) patch.location_id = targetLocationId;

    const { error: profErr } = await admin.from('profiles').update(patch).eq('id', data.user.id);
    if (profErr) return json({ error: profErr.message }, 500);

    await admin.from('security_audit_log').insert({
      actor_id: user.id,
      target_user_id: data.user.id,
      action: 'create_staff',
      new_role: role,
      location_id: targetLocationId,
      success: true,
      details: { email },
    });

    return json({ id: data.user.id, name, email, role, active: true, location_id: targetLocationId });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
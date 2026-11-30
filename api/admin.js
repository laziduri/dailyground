/* POST /api/admin  { action, ... }   The orders board (orders.html) talks only to this.
     login   { email, password }      → { access_token, refresh_token, email }   (only for accounts listed in public.admins)
     refresh { refresh_token }        → same
     list                             → { orders }
     move    { id, status, email }    → { order, emailed }   moves an order to another column; email: tell the customer
     note    { id, staff_notes }      → { order }
     resend  { id, kind }             → { order, emailed, error }   sends one of the customer's emails again
     mailstatus { id }                → { status }   where each email got to, from Resend
   Every action but login and refresh needs  Authorization: Bearer <access_token>. */
const B = require('./_lib/backend');
const NEXT = ['new', 'preparing', 'out_for_delivery', 'delivered', 'cancelled'];
const CUSTOMER_MAILS = ['received', 'preparing', 'out_for_delivery', 'delivered', 'cancelled'];
const STAMP = { preparing: 'preparing_at', out_for_delivery: 'out_for_delivery_at', delivered: 'delivered_at' };
const FIELDS = 'id,order_no,created_at,status,name,phone,email,address,unit,postal,delivery_date,notes,items,subtotal,discount,total,payment_intent,paid_at,preparing_at,out_for_delivery_at,delivered_at,staff_notes,emails';

async function signIn(res, grant, body) {
  const r = await B.auth(`/token?grant_type=${grant}`, { body });
  if (!r.ok || !r.data.access_token) {
    const code = r.data.error_code || r.data.code || r.data.error || '', msg = r.data.msg || r.data.message || r.data.error_description || '';
    console.error('staff sign-in refused', r.status || '', code, msg);
    if (grant !== 'password') return res.status(401).json({ error: 'Please sign in again.' });
    if (/email_not_confirmed/i.test(code + msg)) return res.status(401).json({ error: 'This login is not confirmed yet. In Supabase > Authentication > Users, confirm the user (or recreate it with "Auto Confirm User" ticked).' });
    if (/api key|apikey|no_authorization|invalid_api/i.test(code + msg)) return res.status(503).json({ error: 'The website cannot reach Supabase sign-in: check SUPABASE_PUBLISHABLE_KEY in Vercel.' });
    if (/disabled|signups not allowed|provider/i.test(code + msg)) return res.status(401).json({ error: 'Email sign-in is switched off in Supabase > Authentication > Sign In / Providers > Email.' });
    return res.status(401).json({ error: 'Wrong email or password.' });
  }
  const who = await B.adminFrom(r.data.access_token);
  if (!who) return res.status(403).json({ error: 'Signed in, but this login is not in the admins table yet. Run the "insert into public.admins" query in Supabase.' });
  return res.status(200).json({ access_token: r.data.access_token, refresh_token: r.data.refresh_token, email: who.email });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).end(); }
  if (!B.dbReady()) return res.status(503).json({ error: 'The order system is not connected to Supabase yet.' });
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
  b = b || {};

  try {
    if (b.action === 'login') return await signIn(res, 'password', { email: String(b.email || '').trim(), password: String(b.password || '') });
    if (b.action === 'refresh') return await signIn(res, 'refresh_token', { refresh_token: String(b.refresh_token || '') });

    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const who = await B.adminFrom(token);
    if (!who) return res.status(401).json({ error: 'Please sign in again.' });

    if (b.action === 'list') {
      // every paid order (newest 1000): the board, the dashboard and the customer list are all worked out from these
      const orders = await B.db(`/orders?select=${FIELDS}&status=neq.unpaid&order=order_no.desc&limit=1000`);
      return res.status(200).json({ orders });
    }

    const id = encodeURIComponent(String(b.id || ''));
    if (b.action === 'note') {
      const o = await B.db(`/orders?id=eq.${id}&select=${FIELDS}`, { method: 'PATCH', prefer: 'return=representation', body: { staff_notes: String(b.staff_notes || '').slice(0, 2000) || null } });
      return o[0] ? res.status(200).json({ order: o[0] }) : res.status(404).json({ error: 'No such order.' });
    }

    if (b.action === 'move') {
      if (!NEXT.includes(b.status)) return res.status(400).json({ error: 'Unknown column.' });
      const patch = { status: b.status };
      if (STAMP[b.status]) patch[STAMP[b.status]] = new Date().toISOString();
      const rows = await B.db(`/orders?id=eq.${id}&status=neq.unpaid&select=${FIELDS}`, { method: 'PATCH', prefer: 'return=representation', body: patch });
      const o = rows[0];
      if (!o) return res.status(404).json({ error: 'No such order.' });

      const site = B.siteOf(req), sent = [];
      let emailed = false;
      if (b.email && B.MAIL[b.status]) {
        const r = await B.send(o.email, B.MAIL[b.status](o, site));
        emailed = r.ok;
        sent.push(B.logged(b.status, o.email, r, who.email));
      }
      if (b.status === 'delivered') {   // the boss always hears about a delivery
        const r = await B.send(B.NOTIFY, B.MAIL.delivered_notify({ ...o, delivered_by: who.email }, site));
        sent.push(B.logged('delivered_notify', B.NOTIFY, r, who.email));
      }
      let order = o;
      if (sent.length) order = (await B.db(`/orders?id=eq.${id}&select=${FIELDS}`, { method: 'PATCH', prefer: 'return=representation', body: { emails: [...(o.emails || []), ...sent] } }))[0] || o;
      return res.status(200).json({ order, emailed });
    }

    // send one of the customer's emails again (the receipt, or the one for a step the order has reached)
    if (b.action === 'resend') {
      if (!CUSTOMER_MAILS.includes(b.kind)) return res.status(400).json({ error: 'Unknown email.' });
      const o = (await B.db(`/orders?id=eq.${id}&status=neq.unpaid&select=${FIELDS}`))[0];
      if (!o) return res.status(404).json({ error: 'No such order.' });
      const r = await B.send(o.email, B.MAIL[b.kind](o, B.siteOf(req)));
      const order = (await B.db(`/orders?id=eq.${id}&select=${FIELDS}`, { method: 'PATCH', prefer: 'return=representation', body: { emails: [...(o.emails || []), B.logged(b.kind, o.email, r, who.email)] } }))[0] || o;
      return res.status(200).json({ order, emailed: r.ok, error: r.error || null });
    }

    // where each email of an order got to, asked from Resend: { "<resend id>": "delivered" | "bounced" | ... }
    if (b.action === 'mailstatus') {
      const o = (await B.db(`/orders?id=eq.${id}&select=emails`))[0];
      if (!o) return res.status(404).json({ error: 'No such order.' });
      const ids = [...new Set((o.emails || []).map(m => m.id).filter(Boolean))].slice(-12);
      const got = await Promise.all(ids.map(B.mailStatus));
      return res.status(200).json({ status: Object.fromEntries(ids.map((x, i) => [x, got[i]]).filter(x => x[1])) });
    }

    return res.status(400).json({ error: 'Unknown action.' });
  } catch (e) {
    console.error('admin', b.action, e.message);
    return res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
};

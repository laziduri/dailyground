/* POST /api/admin  { action, ... }   The orders board (orders.html) talks only to this.
     login   { email, password }      → { access_token, refresh_token, email }   (only for accounts listed in public.admins)
     refresh { refresh_token }        → same
     list                             → { orders, closed, slots }   closed: the days the kitchen is closed; slots: the delivery times to choose from
     move    { id, status, email }    → { order, emailed }   moves an order to another column; email: tell the customer
     note    { id, staff_notes }      → { order }
     resend  { id, kind }             → { order, emailed, error }   sends one of the customer's emails again
     mailstatus { id }                → { status }   where each email got to, from Resend
     edit    { id, order, before, email } → { order, emailed }   changes the date, delivery or collection, address and contact
                                        details; never the items or the money. before: those details as the form showed them, so two
                                        people can't overwrite each other. email: tell the customer
     create  { order }                → { order }   staff type in an order taken outside the shop: no Stripe, no emails
   Every action but login and refresh needs  Authorization: Bearer <access_token>. */
const B = require('./_lib/backend');
const { CLOSED } = require('./checkout');
const NEXT = ['new', 'preparing', 'out_for_delivery', 'delivered', 'cancelled'];
const CUSTOMER_MAILS = ['received', 'preparing', 'out_for_delivery', 'delivered', 'cancelled'];
const STAMP = { preparing: 'preparing_at', out_for_delivery: 'out_for_delivery_at', delivered: 'delivered_at' };
const FIELDS = 'id,order_no,created_at,status,name,phone,email,address,unit,postal,delivery_date,notes,items,subtotal,discount,total,payment_intent,paid_at,preparing_at,out_for_delivery_at,delivered_at,staff_notes,emails';

const DELIVERY_FEE = 2000;   // flat S$20 delivery (cents). Keep in step with api/checkout.js.
const ADD_STATUS = ['new', 'preparing', 'out_for_delivery', 'delivered'];
const HOURLY_ROOM = 40;      // the database refuses more than 60 new orders an hour (orders_flood_guard); staff stop at 40 so the shop keeps its share
const byId = Object.fromEntries(B.catalogue.products.map(p => [p.id, p]));

const s = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
// Who an order is for, where it goes and when, as typed by staff. Answers { cu } ready to save, or { error } in words staff can act on.
function details(c) {
  const cu = {
    name: s(c.name, 120), phone: s(c.phone, 40), email: s(c.email, 200), address: s(c.address, 300),
    unit: s(c.unit, 40) || null, postal: s(c.postal, 6), delivery_date: s(c.delivery_date, 10),
  };
  if (!cu.name) return { error: 'Add the customer’s name.' };
  if (cu.phone.replace(/\D/g, '').length < 8) return { error: 'Add the customer’s mobile number.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cu.email)) return { error: 'Add the customer’s email address.' };
  const collect = c.fulfilment === 'collection';
  if (collect) Object.assign(cu, { address: B.COLLECT, unit: null, postal: '000000' });   // how a collection order is stored
  else {
    if (cu.address.length < 3 || cu.address === B.COLLECT) return { error: 'Add the delivery address.' };
    if (!/^\d{6}$/.test(cu.postal)) return { error: 'Add a 6-digit postal code.' };
  }
  // any real day, past or future: staff decide, so the shop's two-day rule and closed days do not apply
  const day = new Date(cu.delivery_date + 'T00:00:00Z');
  if (!/^\d{4}-\d\d-\d\d$/.test(cu.delivery_date) || isNaN(day) || day.toISOString().slice(0, 10) !== cu.delivery_date) return { error: 'Choose the delivery or collection date.' };
  const slot = collect ? '' : s(c.time_slot, 40);   // the preferred delivery time, or none
  return { cu, collect, slot };
}

// What differs between an order and its new details, for its history: [{ what, from, to }]
const EDITABLE = ['name', 'phone', 'email', 'address', 'unit', 'postal', 'delivery_date'];
const EDIT_STATUS = ['new', 'preparing', 'out_for_delivery'];   // not once it is done or cancelled
const place = o => o.address === B.COLLECT ? B.COLLECT : [o.address, o.unit, `Singapore ${o.postal}`].filter(Boolean).join(', ');
function changesOf(o, n, slot) {
  const how = x => x.address === B.COLLECT ? B.COLLECT : 'Delivery', out = [];
  const add = (what, from, to) => { if (from !== to) out.push({ what, from, to }); };
  add('date', o.delivery_date, n.delivery_date);
  add('slot', B.slotOf(o), slot);
  add('how', how(o), how(n));
  if (place(o) !== place(n)) {   // the address given up or taken on is kept, so switching to collection never loses it
    const from = how(o) === 'Delivery' ? place(o) : '', to = how(n) === 'Delivery' ? place(n) : '';
    out.push({ what: 'address', from, to });
  }
  add('name', o.name, n.name); add('phone', o.phone, n.phone); add('email', o.email, n.email);
  return out;
}

// An order typed in by staff. Answers { row } ready to save, or { error } in words staff can act on.
function manualOrder(c, by) {
  const lines = [];
  for (const it of Array.isArray(c.items) ? c.items.slice(0, 50) : []) {
    const p = byId[it && it.id], qty = Number(it && it.qty);
    if (!p || !Number.isInteger(qty) || qty < 1 || qty > 500) return { error: 'One of the items is not in the shop any more. Close this form and open it again.' };
    lines.push({ id: p.id, name: p.name, price: p.price, qty });
  }
  if (!lines.length) return { error: 'Add at least one item.' };
  const { cu, collect, slot, error } = details(c);
  if (error) return { error };
  if (slot && !B.SLOTS.includes(slot)) return { error: 'Choose a delivery time from the list.' };
  cu.notes = s(c.notes, 1000) || null;
  const status = ADD_STATUS.includes(c.status) ? c.status : 'new';
  const subtotal = lines.reduce((n, l) => n + l.price * l.qty, 0);
  const full = subtotal + (collect ? 0 : DELIVERY_FEE);
  const paid = c.paid === undefined || c.paid === null || c.paid === '' ? full : Number(c.paid);
  if (!Number.isInteger(paid) || paid < 0 || paid > full) return { error: `Amount paid must be between S$0 and ${B.money(full)}.` };
  return { row: {
    ...cu, status, items: lines, subtotal, total: paid, discount: full - paid, paid_at: new Date().toISOString(),
    emails: B.withSlot([{ kind: 'manual', by, at: new Date().toISOString() }], slot),   // not an email: marks the order as typed in by staff, and by whom
  } };
}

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
      return res.status(200).json({ orders, closed: CLOSED, slots: B.SLOTS });
    }

    if (b.action === 'create') {
      const m = manualOrder(b.order || {}, who.email);
      if (m.error) return res.status(400).json({ error: m.error });
      const hourAgo = new Date(Date.now() - 3600e3).toISOString();
      const recent = await B.db(`/orders?select=id&created_at=gt.${encodeURIComponent(hourAgo)}&limit=${HOURLY_ROOM}`);
      if (recent.length >= HOURLY_ROOM) return res.status(429).json({ error: 'A lot of orders came in this past hour. Wait a little before adding more by hand, so the shop can keep taking orders.' });
      const made = await B.db(`/orders?select=${FIELDS}`, { method: 'POST', prefer: 'return=representation', body: m.row });
      return res.status(200).json({ order: made[0] });
    }

    const id = encodeURIComponent(String(b.id || ''));
    if (b.action === 'note') {
      const o = await B.db(`/orders?id=eq.${id}&select=${FIELDS}`, { method: 'PATCH', prefer: 'return=representation', body: { staff_notes: String(b.staff_notes || '').slice(0, 2000) || null } });
      return o[0] ? res.status(200).json({ order: o[0] }) : res.status(404).json({ error: 'No such order.' });
    }

    if (b.action === 'edit') {
      const o = (await B.db(`/orders?id=eq.${id}&status=neq.unpaid&select=${FIELDS}`))[0];
      if (!o) return res.status(404).json({ error: 'No such order.' });
      if (!EDIT_STATUS.includes(o.status)) return res.status(400).json({ error: 'This order is done or cancelled. Move it back first, then edit it.' });
      const was = b.before || {};
      if (EDITABLE.some(k => (o[k] || '') !== (was[k] || '')) || B.slotOf(o) !== (was.slot || '')) return res.status(409).json({ error: 'Someone else has just changed this order. Close this form and open it again to see the latest.' });
      const { cu, slot, error } = details(b.order || {});
      if (error) return res.status(400).json({ error });
      if (slot && !B.SLOTS.includes(slot) && slot !== B.slotOf(o)) return res.status(400).json({ error: 'Choose a delivery time from the list.' });
      const changes = changesOf(o, cu, slot);
      if (!changes.length) return res.status(400).json({ error: 'Nothing has been changed.' });

      // saved together with its line in the history, and only if the order hasn't moved on in the meantime
      const log = [...B.withSlot(o.emails, slot), { kind: 'edited', by: who.email, at: new Date().toISOString(), changes }];
      const saved = (await B.db(`/orders?id=eq.${id}&status=eq.${o.status}&select=${FIELDS}`, { method: 'PATCH', prefer: 'return=representation', body: { ...cu, emails: log } }))[0];
      if (!saved) return res.status(409).json({ error: 'This order has just moved on. Close this form and open it again to see the latest.' });
      if (!b.email) return res.status(200).json({ order: saved, emailed: false });
      const r = await B.send(saved.email, B.MAIL.changed(saved, B.siteOf(req)));
      const order = (await B.db(`/orders?id=eq.${id}&select=${FIELDS}`, { method: 'PATCH', prefer: 'return=representation', body: { emails: [...log, B.logged('changed', saved.email, r, who.email)] } }).catch(() => []))[0] || saved;
      return res.status(200).json({ order, emailed: r.ok });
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

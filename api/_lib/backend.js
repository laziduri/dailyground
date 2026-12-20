/* Shared server code for the order system. Files in api/_lib are not web addresses (Vercel skips folders starting with _).

   Environment variables (Vercel > Settings > Environment Variables, never in the repo):
     STRIPE_SECRET_KEY         Stripe secret key, or a restricted key with Checkout Sessions: Write and Products: Write
     SUPABASE_URL              https://xxxx.supabase.co           (the Vercel–Supabase link adds this one)
     SUPABASE_SECRET_KEY       sb_secret_...  (or SUPABASE_SERVICE_ROLE_KEY, which the Vercel–Supabase link adds)
     SUPABASE_PUBLISHABLE_KEY  sb_publishable_... (or SUPABASE_ANON_KEY): used only to sign staff in
     RESEND_API_KEY            re_...  from resend.com, after dailyground.co is verified there
   Optional:
     MAIL_FROM     default  Daily Ground <orders@dailyground.co>
     NOTIFY_EMAIL  default  hello@dailyground.co   (new orders and deliveries are reported here)
     REPLY_TO      default  hello@dailyground.co   (where a customer's reply goes)
     SITE_URL      default  the address the request came in on */
const catalogue = require('../../products.json');

const env = (...names) => { for (const n of names) if (process.env[n]) return process.env[n]; return ''; };
const STRIPE = env('STRIPE_SECRET_KEY');
const SB_URL = env('SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL').replace(/\/+$/, '');
const SB_SECRET = env('SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY');
const SB_PUBLIC = env('SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY');
const RESEND = env('RESEND_API_KEY');
const FROM = env('MAIL_FROM') || 'Daily Ground <orders@dailyground.co>';
const NOTIFY = env('NOTIFY_EMAIL') || 'hello@dailyground.co';
const REPLY = env('REPLY_TO') || 'hello@dailyground.co';
const dbReady = () => !!(SB_URL && SB_SECRET);

const siteOf = req => (env('SITE_URL') || `https://${req.headers.host}`).replace(/\/$/, '');
const money = c => `S$${(c / 100).toFixed(2)}`;
const orderRef = o => `DG-${o.order_no}`;
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const longDate = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-SG', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const sgToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);

/* ── Supabase (the backend's own key: skips the table rules, so it only ever runs here) ── */
async function db(path, { method = 'GET', body, prefer } = {}) {
  const headers = { apikey: SB_SECRET, Authorization: `Bearer ${SB_SECRET}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(`${SB_URL}/rest/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  const data = text ? JSON.parse(text) : null;
  if (!r.ok) throw new Error((data && (data.message || data.error)) || `Database error ${r.status}`);
  return data;
}
async function auth(path, { body, token } = {}) {
  const key = SB_PUBLIC || SB_SECRET;
  const r = await fetch(`${SB_URL}/auth/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { apikey: key, Authorization: `Bearer ${token || key}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { ok: r.ok, data: await r.json().catch(() => ({})) };
}
// the signed-in account behind this access token, if it is listed in public.admins
async function adminFrom(token) {
  if (!token || !dbReady()) return null;
  const u = await auth('/user', { token });
  if (!u.ok || !u.data.id) return null;
  const rows = await db(`/admins?select=user_id&user_id=eq.${encodeURIComponent(u.data.id)}`);
  return rows.length ? { id: u.data.id, email: u.data.email } : null;
}

/* ── Stripe ── */
async function stripe(path, form) {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: form ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${STRIPE}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  return { ok: r.ok, data: await r.json().catch(() => ({})) };
}

/* ── Email (Resend). A failed email never undoes an order: it is logged and the call answers { ok: false, error }.
      When Resend accepts it, the answer carries Resend's id, so the back office can ask later whether it was delivered. ── */
async function send(to, mail) {
  if (!RESEND) { console.warn('email skipped (no RESEND_API_KEY):', mail.subject); return { ok: false, error: 'Email is not set up (no RESEND_API_KEY).' }; }
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [to], reply_to: REPLY, subject: mail.subject, html: mail.html, text: mail.text }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { console.error('Resend refused', r.status, d.message || ''); return { ok: false, error: String(d.message || `Resend answered ${r.status}`).slice(0, 200) }; }
    return { ok: true, id: d.id || null };
  } catch (e) { console.error('Resend request failed', e); return { ok: false, error: 'Could not reach Resend.' }; }
}
// one line for an order's email log
const logged = (kind, to, r, by) => ({ kind, to, sent: r.ok, ...(r.id ? { id: r.id } : {}), ...(r.error ? { error: r.error } : {}), ...(by ? { by } : {}), at: new Date().toISOString() });
// where an accepted email got to: 'delivered', 'bounced', 'delivery_delayed', 'complained', 'sent'… (null if Resend won't say)
async function mailStatus(id) {
  if (!RESEND || !id) return null;
  try {
    const r = await fetch(`https://api.resend.com/emails/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${RESEND}` } });
    if (!r.ok) return null;
    return (await r.json()).last_event || null;
  } catch { return null; }
}

/* ── Email wording ── */
const itemsTable = o => (o.items || []).map(l => `
  <tr><td style="padding:10px 0;border-bottom:1px solid #eee">${esc(l.qty)} × ${esc(l.name)}</td>
      <td style="padding:10px 0;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">${money(l.price * l.qty)}</td></tr>`).join('');
const itemsText = o => (o.items || []).map(l => `${l.qty} x ${l.name}  ${money(l.price * l.qty)}`).join('\n');
// Self-collection orders are saved with address "Self collection" (and postal 000000), so no database change is needed.
const COLLECT = 'Self collection';
// where self-collection orders are picked up, shown in every order email (and on the checkout page)
const COLLECT_AT = 'Daily Ground Cafe, 619D Bukit Timah Road, Singapore 269724';
const COLLECT_MAP = 'https://www.google.com/maps/search/?api=1&query=Daily+Ground+Cafe+619D+Bukit+Timah+Road+Singapore+269724';
const isCollect = o => o && o.address === COLLECT;
/* The delivery time a customer prefers, picked at checkout. The words are the value everywhere (checkout.html has the same two).
   It is kept as { kind: 'slot', slot } in the order's "emails" log, beside 'manual' and 'edited', so no database change is needed. */
const SLOTS = ['10am to 2pm', '12pm to 5pm'];
const slotOf = o => isCollect(o) ? '' : ((o.emails || []).find(m => m.kind === 'slot') || {}).slot || '';
const withSlot = (log, slot) => [...(slot ? [{ kind: 'slot', slot }] : []), ...(log || []).filter(m => m.kind !== 'slot')];
const fullAddress = o => isCollect(o) ? COLLECT : [o.address, o.unit, o.postal ? `Singapore ${o.postal}` : ''].filter(Boolean).join(', ');
// what was paid for delivery. Normally 0 for collection; an order staff switched to collection afterwards still shows the fee that was paid
const deliveryFee = o => Math.max(0, (o.total || 0) + (o.discount || 0) - (o.subtotal || 0));
// staff switched this order from collection to delivery (api/admin.js "edit"), so no fee was ever charged: that is not "Free"
const switchedToDelivery = o => !isCollect(o) && (o.emails || []).some(m => m.kind === 'edited' && (m.changes || []).some(c => c.what === 'how' && c.to === 'Delivery'));
// the delivery row of an order's totals: [name, words], or null when there is nothing to say
const feeRow = o => isCollect(o) ? (deliveryFee(o) ? ['Delivery fee paid', money(deliveryFee(o))] : null)
  : ['Delivery', deliveryFee(o) ? money(deliveryFee(o)) : switchedToDelivery(o) ? 'Not charged' : 'Free'];
const how = o => isCollect(o) ? 'Collection' : 'Delivery';
const totals = o => `
  ${feeRow(o) ? `<tr><td style="padding:10px 0">${feeRow(o)[0]}</td><td style="padding:10px 0;text-align:right">${feeRow(o)[1]}</td></tr>` : ''}
  ${o.discount ? `<tr><td style="padding:10px 0">Discount</td><td style="padding:10px 0;text-align:right">−${money(o.discount)}</td></tr>` : ''}
  <tr><td style="padding:12px 0;font-weight:bold">Total paid</td><td style="padding:12px 0;text-align:right;font-weight:bold">${money(o.total)}</td></tr>`;

function layout(site, heading, intro, body) {
  // the header is the name in type, not an image: Hotmail/Outlook block images by default and showed an empty box
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Daily Ground</title></head><body style="margin:0;background:#f4f2ee;font-family:Helvetica,Arial,sans-serif;color:#111">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f2ee;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff">
  <tr><td style="background:#000;padding:28px;text-align:center"><span style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-weight:300;font-size:19px;letter-spacing:7px;text-transform:uppercase;color:#fff">Daily Ground</span></td></tr>
  <tr><td style="padding:34px 30px 8px">
    <h1 style="margin:0 0 14px;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-weight:300;font-size:25px;line-height:1.3;text-transform:uppercase;letter-spacing:4px;color:#111">${heading}</h1>
    <p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#444">${intro}</p>
    ${body}
  </td></tr>
  <tr><td style="padding:24px 30px 30px;font-size:12px;line-height:1.6;color:#888">Daily Ground · Questions? Reply to this email or write to ${esc(REPLY)}</td></tr>
</table></td></tr></table></body></html>`;
}
const orderBlock = o => `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;margin-bottom:22px">${itemsTable(o)}${totals(o)}</table>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:14px;line-height:1.6;background:#f7f7f7">
    <tr><td style="padding:16px 18px">
      <strong>Order</strong> ${esc(orderRef(o))}<br>
      <strong>${how(o)}</strong> ${esc(longDate(o.delivery_date))}<br>
      ${slotOf(o) ? `<strong>Preferred time</strong> ${esc(slotOf(o))}<br>` : ''}
      ${isCollect(o) ? `<strong>Self collection</strong> by ${esc(o.name)}<br><strong>Address</strong> ${esc(COLLECT_AT)} · <a href="${COLLECT_MAP}" style="color:#111">Open in Google Maps</a><br>` : `<strong>To</strong> ${esc(o.name)}, ${esc(fullAddress(o))}<br>`}
      <strong>Mobile</strong> ${esc(o.phone)}
      ${o.notes ? `<br><strong>Notes</strong> ${esc(o.notes)}` : ''}
    </td></tr></table>`;
const orderText = o => `Order ${orderRef(o)}\n\n${itemsText(o)}\n${feeRow(o) ? `${feeRow(o).join(' ')}\n` : ''}${o.discount ? `Discount -${money(o.discount)}\n` : ''}Total paid ${money(o.total)}\n\n${how(o)} ${longDate(o.delivery_date)}\n${slotOf(o) ? `Preferred time ${slotOf(o)}\n` : ''}${isCollect(o) ? `Self collection by ${o.name}\nAddress ${COLLECT_AT}\nMap ${COLLECT_MAP}` : `To ${o.name}, ${fullAddress(o)}`}\nMobile ${o.phone}${o.notes ? `\nNotes ${o.notes}` : ''}`;
const first = o => esc(String(o.name).split(' ')[0]);
const isCny = o => (o.items || []).some(l => String(l.id || '').startsWith('cny-'));
const thanksFor = o => isCny(o) ? 'Thank you for choosing Two Bakers, and happy Lunar New Year.' : 'Thank you for choosing Daily Ground, and merry Christmas.';

const MAIL = {
  // to the customer, once payment arrives
  received: (o, site) => ({
    subject: `Order ${orderRef(o)} received — Daily Ground`,
    html: layout(site, 'Thank you for your order', `Hi ${first(o)}, your payment went through and your order is in. We’ll email you when we start preparing it and again when it’s ${isCollect(o) ? 'ready for collection' : 'on its way'}.`, orderBlock(o)),
    text: `Hi ${o.name}, thank you for your order. We'll email you when we start preparing it and when it's ${isCollect(o) ? 'ready for collection' : 'on its way'}.\n\n${orderText(o)}`,
  }),
  // to the boss, once payment arrives
  notify: (o, site) => ({
    subject: `New order ${orderRef(o)} · ${money(o.total)} · ${isCollect(o) ? 'collect' : 'deliver'} ${longDate(o.delivery_date)}${slotOf(o) ? `, ${slotOf(o)}` : ''}`,
    html: layout(site, `New order ${esc(orderRef(o))}`, `${esc(o.name)} · ${esc(o.email)} · ${esc(o.phone)}<br><a href="${site}/orders" style="color:#111">Open the orders board</a>`, orderBlock(o)),
    text: `New order ${orderRef(o)} from ${o.name} (${o.email}, ${o.phone})\n\n${orderText(o)}\n\nOrders board: ${site}/orders`,
  }),
  preparing: (o, site) => ({
    subject: `We’re preparing your order ${orderRef(o)}`,
    html: layout(site, 'We’re preparing your order', `Hi ${first(o)}, our kitchen has started on your order for ${esc(longDate(o.delivery_date))}.`, orderBlock(o)),
    text: `Hi ${o.name}, our kitchen has started on your order for ${longDate(o.delivery_date)}.\n\n${orderText(o)}`,
  }),
  out_for_delivery: (o, site) => isCollect(o) ? {
    subject: `Your order ${orderRef(o)} is ready for collection`,
    html: layout(site, 'Ready for collection', `Hi ${first(o)}, your order is packed and ready for you to collect at ${esc(COLLECT_AT)}. Reply to this email or message us if you need anything.`, orderBlock(o)),
    text: `Hi ${o.name}, your order is packed and ready for you to collect at ${COLLECT_AT}.\n\n${orderText(o)}`,
  } : ({
    subject: `Your order ${orderRef(o)} is on its way`,
    html: layout(site, 'Your order is on its way', `Hi ${first(o)}, your order has left the kitchen and is on its way to ${esc(fullAddress(o))}.`, orderBlock(o)),
    text: `Hi ${o.name}, your order has left the kitchen and is on its way to ${fullAddress(o)}.\n\n${orderText(o)}`,
  }),
  delivered: (o, site) => isCollect(o) ? {
    subject: `Collected: your order ${orderRef(o)}`,
    html: layout(site, 'Thank you for collecting', `Hi ${first(o)}, your order has been collected. ${thanksFor(o)}`, orderBlock(o)),
    text: `Hi ${o.name}, your order has been collected. ${thanksFor(o)}\n\n${orderText(o)}`,
  } : ({
    subject: `Delivered: your order ${orderRef(o)}`,
    html: layout(site, 'Your order has been delivered', `Hi ${first(o)}, your order has been delivered. ${thanksFor(o)}`, orderBlock(o)),
    text: `Hi ${o.name}, your order has been delivered. ${thanksFor(o)}\n\n${orderText(o)}`,
  }),
  delivered_notify: (o, site) => ({
    subject: `${isCollect(o) ? 'Collected' : 'Delivered'}: ${orderRef(o)} · ${o.name}`,
    html: layout(site, `${esc(orderRef(o))} ${isCollect(o) ? 'collected' : 'delivered'}`, `Marked as ${isCollect(o) ? 'collected' : 'delivered'}${o.delivered_by ? ` by ${esc(o.delivered_by)}` : ''}.`, orderBlock(o)),
    text: `${orderRef(o)} was marked as delivered.\n\n${orderText(o)}`,
  }),
  // staff changed the date, the address or the contact details (only when they tick the box)
  changed: (o, site) => ({
    subject: `Your order ${orderRef(o)} has been updated`,
    html: layout(site, 'Your order has been updated', `Hi ${first(o)}, we’ve updated your order. ${isCollect(o) ? `It’s now for collection on ${esc(longDate(o.delivery_date))} at ${esc(COLLECT_AT)}.` : `It’s now for delivery on ${esc(longDate(o.delivery_date))} to ${esc(fullAddress(o))}.`} Reply to this email if anything looks wrong.`, orderBlock(o)),
    text: `Hi ${o.name}, we've updated your order. ${isCollect(o) ? `It's now for collection on ${longDate(o.delivery_date)} at ${COLLECT_AT}.` : `It's now for delivery on ${longDate(o.delivery_date)} to ${fullAddress(o)}.`} Reply to this email if anything looks wrong.\n\n${orderText(o)}`,
  }),
  cancelled: (o, site) => ({
    subject: `Your order ${orderRef(o)} has been cancelled`,
    html: layout(site, 'Your order has been cancelled', `Hi ${first(o)}, your order has been cancelled. If you paid, the refund goes back to your card. Reply to this email if you have any questions.`, orderBlock(o)),
    text: `Hi ${o.name}, your order ${orderRef(o)} has been cancelled. If you paid, the refund goes back to your card.\n\n${orderText(o)}`,
  }),
};

/* ── A Checkout Session has been paid: the order becomes "new" and both emails go out, exactly once.
      The session is always read back from Stripe, so a made-up message cannot mark anything paid. ── */
async function settle(sessionId, site) {
  if (!/^cs_[A-Za-z0-9_]+$/.test(String(sessionId || ''))) return null;
  const s = await stripe(`checkout/sessions/${encodeURIComponent(sessionId)}`);
  if (!s.ok) return null;
  const id = s.data.metadata && s.data.metadata.order_id;
  if (!id || !dbReady()) return null;
  if (s.data.status === 'expired') {   // never paid: drop it
    await db(`/orders?id=eq.${encodeURIComponent(id)}&status=eq.unpaid`, { method: 'DELETE' }).catch(() => {});
    return null;
  }
  if (s.data.payment_status === 'paid') {
    const done = await db(`/orders?id=eq.${encodeURIComponent(id)}&status=eq.unpaid`, {
      method: 'PATCH', prefer: 'return=representation',
      body: {
        status: 'new', paid_at: new Date().toISOString(), total: s.data.amount_total,
        // a Stripe promo code, plus the early bird saving that api/checkout.js took off the item prices before Stripe
        discount: ((s.data.total_details && s.data.total_details.amount_discount) || 0) + (Number(s.data.metadata.early_bird) || 0),
        payment_intent: s.data.payment_intent || null,
      },
    });
    if (done[0]) {   // only the first caller gets the row back, so the emails cannot go twice
      const o = done[0];
      const [a, b] = await Promise.all([send(o.email, MAIL.received(o, site)), send(NOTIFY, MAIL.notify(o, site))]);
      await db(`/orders?id=eq.${o.id}`, { method: 'PATCH', body: { emails: [...(o.emails || []), logged('received', o.email, a), logged('notify', NOTIFY, b)] } }).catch(() => {});
    }
  }
  return (await db(`/orders?select=order_no,status,name,delivery_date,email,address,emails&id=eq.${encodeURIComponent(id)}`))[0] || null;
}

module.exports = { COLLECT, SLOTS, slotOf, withSlot, catalogue, STRIPE, NOTIFY, dbReady, siteOf, money, orderRef, sgToday, addDays, db, auth, adminFrom, stripe, send, logged, mailStatus, MAIL, settle };

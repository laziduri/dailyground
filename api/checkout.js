/* POST /api/checkout  { items: [{ id, qty }], customer: { fulfilment: 'delivery'|'collection', name, phone, email, address, unit, postal, delivery_date, time_slot, notes } }  →  { url }
   Called by checkout. Prices come from products.json here, never from the browser. The order is saved as
   "unpaid" in Supabase, then the customer is sent to Stripe. It only becomes a real order ("new") when Stripe says
   it is paid (api/stripe-webhook.js, or api/confirm.js when the customer comes back to thanks.html).
   If Supabase is not set up yet, checkout still works and the customer's details travel in the Stripe payment. */
const B = require('./_lib/backend');
const byId = Object.fromEntries(B.catalogue.products.map(p => [p.id, p]));
const DELIVERY_FEE = 2000;   // flat S$20 delivery (cents); self collection is free. Keep in step with checkout.js in the browser.
/* New Year offers, from the numbers in products.json ("offers"); the same sums as deal() in bag.js, and this side decides.
   They count the New Year items (ids starting with offers.range) at full price:
     early bird     a % off every New Year item once they add up to earlyBird.min, until earlyBird.until (Singapore date) if one is set.
                    Stripe is sent the lower item prices, each rounded to the cent, so its page and receipt add up to the same total.
     free delivery  once they add up to freeDelivery.min
   →  { early: cents saved in all, cut(product): cents off one of it, freeDelivery } */
const OFFERS = B.catalogue.offers || null;
function deal(lines) {
  const o = OFFERS, out = { early: 0, cut: () => 0, freeDelivery: false };
  if (!o) return out;
  const mine = lines.filter(l => l.p.id.startsWith(o.range));
  const base = mine.reduce((n, l) => n + l.p.price * l.qty, 0);
  const eb = o.earlyBird;
  if (eb && base >= eb.min && (!eb.until || B.sgToday() <= eb.until)) {
    out.cut = p => p.id.startsWith(o.range) ? p.price - Math.round(p.price * (100 - eb.percent) / 100) : 0;
    out.early = mine.reduce((n, l) => n + out.cut(l.p) * l.qty, 0);
  }
  out.freeDelivery = !!o.freeDelivery && base >= o.freeDelivery.min;
  return out;
}
const LEAD_DAYS = 2;
// days with no delivery or collection (kitchen closed). Keep in step with CLOSED in checkout.js in the browser.
const CLOSED = ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-31', '2027-01-01', '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08'];   // earliest delivery: two days from today (Singapore time)
const bad = (res, error) => res.status(400).json({ error });

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed.' }); }
  if (!B.STRIPE) return res.status(503).json({ error: 'Online payments are not switched on yet.' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  body = body || {};
  if (body.company) return bad(res, 'Something went wrong. Please refresh the page and try again.');   // hidden field only robots fill in

  const items = Array.isArray(body.items) ? body.items : [];
  if (!items.length || items.length > 50) return bad(res, 'Your bag is empty.');
  const lines = [];
  for (const it of items) {
    const p = byId[it && it.id];
    const qty = Number(it && it.qty);
    if (!p || !Number.isInteger(qty) || qty < 1 || qty > 50) return bad(res, 'Something in your bag is no longer available. Please refresh the shop.');
    if (p.soldOut) return bad(res, `${p.name} is sold out. Please remove it from your bag.`);
    lines.push({ p, qty });
  }

  const c = body.customer || {};
  const s = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
  const cu = {
    name: s(c.name, 120), phone: s(c.phone, 40), email: s(c.email, 200), address: s(c.address, 300),
    unit: s(c.unit, 40) || null, postal: s(c.postal, 6), delivery_date: s(c.delivery_date, 10), notes: s(c.notes, 1000) || null,
  };
  if (!cu.name) return bad(res, 'Please add your name.');
  if (cu.phone.replace(/\D/g, '').length < 8) return bad(res, 'Please add a mobile number we can reach you on.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cu.email)) return bad(res, 'Please add an email address for your receipt.');
  const collect = c.fulfilment === 'collection';
  if (collect) Object.assign(cu, { address: B.COLLECT, unit: null, postal: '000000' });   // how a collection order is stored
  else {
    if (cu.address.length < 3 || cu.address === B.COLLECT) return bad(res, 'Please add the delivery address.');
    if (!/^\d{6}$/.test(cu.postal)) return bad(res, 'Please add a 6-digit postal code.');
  }
  const earliest = B.addDays(B.sgToday(), LEAD_DAYS);
  if (!/^\d{4}-\d\d-\d\d$/.test(cu.delivery_date) || isNaN(Date.parse(cu.delivery_date)) || cu.delivery_date < earliest || cu.delivery_date > B.addDays(B.sgToday(), 120)) {
    return bad(res, `Please choose a ${collect ? 'collection' : 'delivery'} date from ${earliest}.`);
  }
  if (CLOSED.includes(cu.delivery_date)) return bad(res, 'We are closed on 24–26 December, 31 December, 1 January and 5–8 February. Please choose another date.');

  // the preferred delivery time. The page asks for one; a page opened before this was added sends none, and still goes through
  const slot = collect ? '' : s(c.time_slot, 40);
  if (slot && !B.SLOTS.includes(slot)) return bad(res, 'Please choose a preferred delivery time.');

  const site = B.siteOf(req);
  const subtotal = lines.reduce((n, l) => n + l.p.price * l.qty, 0);
  const offer = deal(lines);
  const fee = collect || offer.freeDelivery ? 0 : DELIVERY_FEE;

  // save the order first (unpaid), so the payment can point at it
  let order = null;
  if (B.dbReady()) {
    try {
      order = (await B.db('/orders', {
        method: 'POST', prefer: 'return=representation',
        body: { ...cu, ...(slot ? { emails: B.withSlot([], slot) } : {}), status: 'unpaid', subtotal, discount: offer.early, total: subtotal - offer.early + fee, items: lines.map(({ p, qty }) => ({ id: p.id, name: p.name, price: p.price, qty })) },
      }))[0];
    } catch (e) {
      console.error('could not save order', e.message);
      return res.status(500).json({ error: /too many/i.test(e.message) ? e.message : 'We could not take your order just now. Please try again.' });
    }
  }

  const form = new URLSearchParams({
    mode: 'payment',
    success_url: `${site}/thanks?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${site}/checkout`,
    customer_email: cu.email,
    allow_promotion_codes: 'true',   // customers can enter codes created in Stripe (e.g. FEASTBOX)
    expires_at: String(Math.floor(Date.now() / 1000) + 31 * 60),   // an unpaid order is dropped after half an hour
    'payment_intent_data[description]': order ? `Daily Ground order DG-${order.order_no}` : 'Daily Ground order',
    'payment_intent_data[receipt_email]': cu.email,   // Stripe also emails its own receipt: a second, independent email the customer always gets
  });
  const meta = order ? { order_id: order.id, order_no: `DG-${order.order_no}` }
    : { name: cu.name, phone: cu.phone, address: collect ? B.COLLECT : [cu.address, cu.unit, cu.postal].filter(Boolean).join(', ').slice(0, 480), delivery_date: cu.delivery_date, ...(slot ? { time_slot: slot } : {}), notes: (cu.notes || '').slice(0, 480) };
  if (offer.early) meta.early_bird = String(offer.early);   // backend.js settle() adds it to the order's discount once paid
  for (const [k, v] of Object.entries(meta)) { form.set(`metadata[${k}]`, v); form.set(`payment_intent_data[metadata][${k}]`, v); }
  if (order) form.set('client_reference_id', order.id);
  // the delivery fee goes in as Stripe "shipping", so promo codes never discount it; free delivery shows as a S$0 line
  if (!collect) {
    form.set('shipping_options[0][shipping_rate_data][type]', 'fixed_amount');
    form.set('shipping_options[0][shipping_rate_data][display_name]', fee ? 'Delivery' : 'Free delivery');
    form.set('shipping_options[0][shipping_rate_data][fixed_amount][amount]', String(fee));
    form.set('shipping_options[0][shipping_rate_data][fixed_amount][currency]', B.catalogue.currency);
  }

  // Each bake is a real product in Stripe (id "dg-<product id>"), so coupons limited to
  // "specific products" (e.g. cakes only) can match them. If a product can't be made, that line falls back to a one-off name.
  const made = await Promise.all(lines.map(({ p }) => ensureProduct(p, site)));
  lines.forEach(({ p, qty }, i) => {
    const L = `line_items[${i}]`;
    form.set(`${L}[quantity]`, String(qty));
    form.set(`${L}[price_data][currency]`, B.catalogue.currency);
    form.set(`${L}[price_data][unit_amount]`, String(p.price - offer.cut(p)));   // less the early bird, when it applies
    if (made[i]) { form.set(`${L}[price_data][product]`, made[i]); return; }
    form.set(`${L}[price_data][product_data][name]`, p.name);
    form.set(`${L}[price_data][product_data][description]`, p.desc);
    form.set(`${L}[price_data][product_data][images][0]`, `${site}/${p.img}`);
  });

  const r = await B.stripe('checkout/sessions', form).catch(e => ({ ok: false, data: { error: { message: e.message } } }));
  if (!r.ok || !r.data.url) {
    console.error('Stripe error', r.data.error && r.data.error.message);
    if (order) await B.db(`/orders?id=eq.${order.id}&status=eq.unpaid`, { method: 'DELETE' }).catch(() => {});
    return res.status(502).json({ error: 'Checkout could not be opened. Please try again.' });
  }
  if (order) await B.db(`/orders?id=eq.${order.id}`, { method: 'PATCH', body: { stripe_session: r.data.id } }).catch(e => console.error('could not save session id', e.message));
  return res.status(200).json({ url: r.data.url });
};

module.exports.deal = deal;   // for tests
module.exports.CLOSED = CLOSED;   // the back office warns about these days when an order's date is changed

// Creates the Stripe product the first time it is bought, then reuses it. Returns its id, or null if Stripe refused.
async function ensureProduct(p, site) {
  const id = `dg-${p.id}`;
  try {
    const got = await B.stripe(`products/${encodeURIComponent(id)}`);
    if (got.ok) {
      if (got.data.active === false) return null;   // archived in the dashboard: leave it alone
      // renamed in products.json since it was first sold: keep Stripe's payment page and receipts in step
      if (got.data.name !== p.name || got.data.description !== p.desc) {
        const upd = await B.stripe(`products/${encodeURIComponent(id)}`, new URLSearchParams({ name: p.name, description: p.desc }));
        if (!upd.ok) console.error('Stripe product rename failed', upd.data.error && upd.data.error.message);
      }
      return id;
    }
    const made = await B.stripe('products', new URLSearchParams({
      id, name: p.name, description: p.desc, 'images[0]': `${site}/${p.img}`, 'metadata[product_id]': p.id,
    }));
    if (made.ok || (made.data.error && made.data.error.code === 'resource_already_exists')) return id;
    console.error('Stripe product error', made.data.error && made.data.error.message);
  } catch (err) { console.error('Stripe product request failed', err); }
  return null;
}

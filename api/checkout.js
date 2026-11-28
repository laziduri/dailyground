/* POST /api/checkout  { items: [{ id, qty }] }  →  { url }
   Serverless function (Vercel). Prices are looked up here from products.json, never taken from the browser.
   Needs one environment variable set in the hosting dashboard by the account owner:
     STRIPE_SECRET_KEY = a Stripe *restricted* key with "Checkout Sessions: Write"
   Optional: SITE_URL = https://the-live-domain (used for the return pages). */
const catalogue = require('../products.json');
const byId = Object.fromEntries(catalogue.products.map(p => [p.id, p]));

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Method not allowed.' }); }
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return res.status(503).json({ error: 'Online payments are not switched on yet.' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  const items = Array.isArray(body && body.items) ? body.items : [];
  if (!items.length || items.length > 50) return res.status(400).json({ error: 'Your bag is empty.' });

  const site = (process.env.SITE_URL || `https://${req.headers.host}`).replace(/\/$/, '');
  const form = new URLSearchParams({
    mode: 'payment',
    success_url: `${site}/thanks.html?order={CHECKOUT_SESSION_ID}`,
    cancel_url: `${site}/#shop`,
    'shipping_address_collection[allowed_countries][0]': 'SG',
    'phone_number_collection[enabled]': 'true',
    'billing_address_collection': 'auto',
    'allow_promotion_codes': 'true',   // lets customers enter codes created in Stripe (e.g. FEASTBOX)
  });
  let i = 0;
  for (const it of items) {
    const p = byId[it && it.id];
    const qty = Number(it && it.qty);
    if (!p || !Number.isInteger(qty) || qty < 1 || qty > 50) return res.status(400).json({ error: 'Something in your bag is no longer available. Please refresh the shop.' });
    const L = `line_items[${i++}]`;
    form.set(`${L}[quantity]`, String(qty));
    form.set(`${L}[price_data][currency]`, catalogue.currency);
    form.set(`${L}[price_data][unit_amount]`, String(p.price));
    form.set(`${L}[price_data][product_data][name]`, p.name);
    form.set(`${L}[price_data][product_data][description]`, p.desc);
    form.set(`${L}[price_data][product_data][images][0]`, `${site}/${p.img}`);
    form.set(`${L}[price_data][product_data][metadata][product_id]`, p.id);
  }

  try {
    const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    });
    const data = await r.json();
    if (!r.ok) { console.error('Stripe error', data.error && data.error.message); return res.status(502).json({ error: 'Checkout could not be opened. Please try again.' }); }
    return res.status(200).json({ url: data.url });
  } catch (err) {
    console.error('Stripe request failed', err);
    return res.status(502).json({ error: 'Checkout could not be opened. Please try again.' });
  }
};

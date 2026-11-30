/* POST /api/stripe-webhook : Stripe calls this when a checkout is paid or expires.
   Point a webhook at  https://<site>/api/stripe-webhook  (Stripe > Developers > Webhooks) with the events
     checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.expired
   The message itself is never trusted: only the session id is taken from it, and the session is read back from
   Stripe with the secret key before anything changes. So no signing secret is needed. */
const B = require('./_lib/backend');
const EVENTS = ['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.expired'];

module.exports = async (req, res) => {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).end(); }
  if (!B.STRIPE || !B.dbReady()) return res.status(503).send('Not set up');
  let ev = req.body;
  if (typeof ev === 'string') { try { ev = JSON.parse(ev); } catch { ev = null; } }
  if (!ev || !EVENTS.includes(ev.type)) return res.status(200).json({ ignored: true });
  try {
    await B.settle(ev.data && ev.data.object && ev.data.object.id, B.siteOf(req));
    return res.status(200).json({ received: true });
  } catch (e) {
    console.error('webhook failed', e.message);
    return res.status(500).send('Error');   // Stripe tries again later
  }
};

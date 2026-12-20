/* GET /api/confirm?session_id=cs_...  →  { order_no, status, first_name, delivery_date, slot }
   thanks.html calls this when the customer comes back from Stripe. If the payment is done and the webhook has not
   arrived yet, this confirms the order (and sends the emails) itself. Only a little is answered: no address or phone. */
const B = require('./_lib/backend');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!B.STRIPE || !B.dbReady()) return res.status(200).json({});
  try {
    const o = await B.settle(req.query.session_id, B.siteOf(req));
    if (!o) return res.status(200).json({});
    return res.status(200).json({ order_no: `DG-${o.order_no}`, status: o.status, first_name: String(o.name).split(' ')[0], delivery_date: o.delivery_date, slot: B.slotOf(o), email: o.email, collection: o.address === B.COLLECT });
  } catch (e) {
    console.error('confirm failed', e.message);
    return res.status(200).json({});
  }
};

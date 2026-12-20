/* Checkout page: the bag on the right, the customer's details on the left. "Continue to payment" sends the bag and
   the details to /api/checkout, which saves the order and answers with Stripe's payment page. */
(() => {
  const $ = s => document.querySelector(s);
  const { money, esc } = FSG;
  const form = $('#coForm'), pay = $('#coPay'), msg = $('#coMsg'), date = $('#coDate');
  const SAVE = 'dg-details';
  const DELIVERY_FEE = 2000;   // flat S$20 (cents); the server charges the same. New Year offers (FSG.deal in bag.js) can waive it
  const collecting = () => form.elements.fulfilment.value === 'collection';
  $('#year').textContent = new Date().getFullYear();

  // earliest delivery: two days from today in Singapore (the server checks this again)
  const sgToday = new Date(Date.now() + 8 * 3600e3);
  const iso = d => d.toISOString().slice(0, 10);
  const min = new Date(sgToday.getTime() + 2 * 86400e3), max = new Date(sgToday.getTime() + 120 * 86400e3);
  date.min = iso(min); date.max = iso(max);
  // days with no delivery or collection (kitchen closed); the server checks these too
  const CLOSED = ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-31', '2027-01-01', '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08'];
  const CLOSED_TEXT = '24–26 December, 31 December, 1 January and 5–8 February';
  while (CLOSED.includes(iso(min))) min.setTime(min.getTime() + 86400e3);   // the earliest open day
  date.min = iso(min);
  const earliest = min.toLocaleDateString('en-SG', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  // a date in words, for the messages about closed days and dates out of range
  const words = v => new Date(v + 'T12:00:00Z').toLocaleDateString('en-SG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const sayDate = () => {
    const kind = collecting() ? 'collection' : 'delivery', v = date.value;
    $('#coDateHint').textContent = v && CLOSED.includes(v)
      ? `Sorry, we're closed on ${words(v)}. No delivery or collection on ${CLOSED_TEXT}.`
      : v && v >= date.min && v <= date.max
        ? ''   // a good date needs no words
        : `Orders need two days. The earliest ${kind} is ${earliest}. Closed ${CLOSED_TEXT}.`;
    $('#coDateHint').hidden = !$('#coDateHint').textContent;
    $('#coDateHint').classList.toggle('is-bad', !!v && CLOSED.includes(v));
  };
  if (!date.value) date.value = date.min;   // start on the earliest day; the customer can change it
  date.addEventListener('input', sayDate); date.addEventListener('change', sayDate);

  // details typed last time on this device come back (kept only in this browser)
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE)) || {};
    for (const k of ['name', 'phone', 'email', 'address', 'unit', 'postal']) if (saved[k] && form.elements[k]) form.elements[k].value = saved[k];
    if (saved.fulfilment === 'collection') form.elements.fulfilment.value = 'collection';
  } catch { /* nothing saved */ }

  const paint = ls => {
    $('#coLines').innerHTML = ls.length ? ls.map(l => `
      <li class="co-line" data-id="${esc(l.id)}">
        <img src="${esc(l.img)}" alt="" width="64" height="64">
        <div><h3>${esc(l.name)}</h3>
          <div class="cart-qty" role="group" aria-label="Quantity of ${esc(l.name)}">
            <button type="button" data-d="-1" aria-label="One less">−</button><output>${l.qty}</output><button type="button" data-d="1" aria-label="One more">+</button>
          </div>
        </div>
        <span class="co-price">${money(l.price * l.qty)}</span>
      </li>`).join('') : '<li class="cart-empty">Your bag is empty. <a href="/christmas#shop">Back to the shop</a></li>';
    // New Year offers: the early bird saving comes off the items; free delivery drops the S$20 (the server does the same sums)
    const d = FSG.deal(ls);
    const fee = ls.length && !collecting() && !d.freeDelivery ? DELIVERY_FEE : 0;
    $('#coDealRow').hidden = !d.early;
    $('#coDealName').textContent = `Early bird ${d.percent}% off`;
    $('#coDeal').textContent = `−${money(d.early)}`;
    $('#coDelFee').textContent = d.freeDelivery ? 'Free for this order' : 'S$20 flat';
    $('#coFeeName').textContent = collecting() ? 'Self collection' : 'Delivery';
    $('#coFee').textContent = fee ? money(fee) : 'Free';
    $('#coTotal').textContent = money(ls.reduce((s, l) => s + l.price * l.qty, 0) - d.early + fee);
    const hint = FSG.dealHint(d, { delivery: !collecting() });
    $('#coDealHint').hidden = !hint; $('#coDealHint').innerHTML = hint;
    pay.disabled = !ls.length;
  };
  document.addEventListener('fsg:bag', e => paint(e.detail));
  // coming back from Stripe with the browser's back button: the button works again
  addEventListener('pageshow', e => { if (e.persisted) { pay.textContent = 'Continue to payment'; pay.disabled = !FSG.lines().length; } });
  let ready = false;
  FSG.catalogue.then(() => { ready = true; paint(FSG.lines()); });
  // delivery or self collection: collection hides the address and drops the S$20
  const setMode = () => {
    const c = collecting();
    $('#coAddr').hidden = c; $('#coCollectHint').hidden = !c; $('#coSlot').hidden = c;
    $('#coDateLabel').textContent = c ? 'Collection date' : 'Delivery date';
    sayDate(); if (ready) paint(FSG.lines());
  };
  form.addEventListener('change', e => {
    if (e.target.name === 'fulfilment') setMode();
    if (e.target.name === 'time_slot' && e.target.hasAttribute('aria-invalid')) {   // a time is picked now: both boxes lose the red edge
      [...form.elements.time_slot].forEach(x => x.removeAttribute('aria-invalid')); msg.textContent = '';
    }
  });
  setMode();
  $('#coLines').addEventListener('click', e => {
    const b = e.target.closest('button[data-d]'); if (!b) return;
    const l = FSG.lines().find(x => x.id === b.closest('.co-line').dataset.id);
    if (l) FSG.setQty(l.id, l.qty + +b.dataset.d);
  });

  const check = d => {
    if (!d.name) return ['name', 'Please add your name.'];
    if (d.phone.replace(/\D/g, '').length < 8) return ['phone', 'Please add a mobile number we can reach you on.'];
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) return ['email', 'Please add an email address for your receipt.'];
    if (d.fulfilment !== 'collection' && d.address.length < 3) return ['address', 'Please add the delivery address.'];
    if (d.fulfilment !== 'collection' && !/^\d{6}$/.test(d.postal)) return ['postal', 'Please add a 6-digit postal code.'];
    if (!d.delivery_date || d.delivery_date < date.min || d.delivery_date > date.max) {
      const kind = d.fulfilment === 'collection' ? 'collection' : 'delivery';
      const picked = d.delivery_date ? `You picked ${words(d.delivery_date)}. ` : '';
      return ['delivery_date', `${picked}Please choose a ${kind} date between ${earliest} and ${words(date.max)}.`];
    }
    if (CLOSED.includes(d.delivery_date)) return ['delivery_date', `We're closed on ${words(d.delivery_date)}. No delivery or collection on ${CLOSED_TEXT}, please pick another day.`];
    if (d.fulfilment !== 'collection' && !d.time_slot) return ['time_slot', 'Please choose a preferred delivery time.'];
    return null;
  };

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const d = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v).trim()]));
    form.querySelectorAll('[aria-invalid]').forEach(x => x.removeAttribute('aria-invalid'));
    const bad = check(d);
    if (bad) { msg.textContent = bad[1]; const el = form.elements[bad[0]], f = el instanceof RadioNodeList ? el[0] : el; (el instanceof RadioNodeList ? [...el] : [el]).forEach(x => x.setAttribute('aria-invalid', 'true')); f.focus(); return; }
    try { localStorage.setItem(SAVE, JSON.stringify({ fulfilment: d.fulfilment, name: d.name, phone: d.phone, email: d.email, address: d.address, unit: d.unit, postal: d.postal })); } catch { /* private mode */ }

    pay.disabled = true; pay.textContent = 'Opening payment…'; msg.textContent = '';
    try {
      if (d.fulfilment === 'collection') delete d.time_slot;   // picked, then switched to self collection
      const { dg_trap_7q: company, ...customer } = d;   // hidden robot trap; named so browser autofill leaves it alone
      const r = await fetch('/api/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: FSG.lines().map(l => ({ id: l.id, qty: l.qty })), customer, company }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.url) throw new Error(data.error || 'Checkout is not available just now.');
      location.href = data.url;   // Stripe's secure payment page
    } catch (err) {
      msg.textContent = err.message === 'Failed to fetch' ? 'Could not reach checkout. Please try again.' : err.message;
      pay.disabled = false; pay.textContent = 'Continue to payment';
    }
  });
})();

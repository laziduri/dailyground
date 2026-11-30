/* Checkout page: the bag on the right, the customer's details on the left. "Continue to payment" sends the bag and
   the details to /api/checkout, which saves the order and answers with Stripe's payment page. */
(() => {
  const $ = s => document.querySelector(s);
  const { money, esc } = FSG;
  const form = $('#coForm'), pay = $('#coPay'), msg = $('#coMsg'), date = $('#coDate');
  const SAVE = 'dg-details';
  $('#year').textContent = new Date().getFullYear();

  // earliest delivery: two days from today in Singapore (the server checks this again)
  const sgToday = new Date(Date.now() + 8 * 3600e3);
  const iso = d => d.toISOString().slice(0, 10);
  const min = new Date(sgToday.getTime() + 2 * 86400e3), max = new Date(sgToday.getTime() + 120 * 86400e3);
  date.min = iso(min); date.max = iso(max);
  $('#coDateHint').textContent = `Orders need two days. The earliest delivery is ${min.toLocaleDateString('en-SG', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}.`;

  // details typed last time on this device come back (kept only in this browser)
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE)) || {};
    for (const k of ['name', 'phone', 'email', 'address', 'unit', 'postal']) if (saved[k] && form.elements[k]) form.elements[k].value = saved[k];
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
    $('#coTotal').textContent = money(ls.reduce((s, l) => s + l.price * l.qty, 0));
    pay.disabled = !ls.length;
  };
  document.addEventListener('fsg:bag', e => paint(e.detail));
  // coming back from Stripe with the browser's back button: the button works again
  addEventListener('pageshow', e => { if (e.persisted) { pay.textContent = 'Continue to payment'; pay.disabled = !FSG.lines().length; } });
  FSG.catalogue.then(() => paint(FSG.lines()));
  $('#coLines').addEventListener('click', e => {
    const b = e.target.closest('button[data-d]'); if (!b) return;
    const l = FSG.lines().find(x => x.id === b.closest('.co-line').dataset.id);
    if (l) FSG.setQty(l.id, l.qty + +b.dataset.d);
  });

  const check = d => {
    if (!d.name) return ['name', 'Please add your name.'];
    if (d.phone.replace(/\D/g, '').length < 8) return ['phone', 'Please add a mobile number we can reach you on.'];
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) return ['email', 'Please add an email address for your receipt.'];
    if (d.address.length < 3) return ['address', 'Please add the delivery address.'];
    if (!/^\d{6}$/.test(d.postal)) return ['postal', 'Please add a 6-digit postal code.'];
    if (!d.delivery_date || d.delivery_date < date.min || d.delivery_date > date.max) return ['delivery_date', 'Please choose a delivery date from ' + date.min + '.'];
    return null;
  };

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const d = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v).trim()]));
    form.querySelectorAll('[aria-invalid]').forEach(x => x.removeAttribute('aria-invalid'));
    const bad = check(d);
    if (bad) { msg.textContent = bad[1]; const f = form.elements[bad[0]]; f.setAttribute('aria-invalid', 'true'); f.focus(); return; }
    try { localStorage.setItem(SAVE, JSON.stringify({ name: d.name, phone: d.phone, email: d.email, address: d.address, unit: d.unit, postal: d.postal })); } catch { /* private mode */ }

    pay.disabled = true; pay.textContent = 'Opening payment…'; msg.textContent = '';
    try {
      const { company, ...customer } = d;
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

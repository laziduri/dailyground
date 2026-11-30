/* Orders board. Staff sign in with their Supabase account; everything goes through /api/admin.
   Columns: New (paid) → Preparing → Out for delivery → Delivered. Moving an order forward can email the customer;
   marking it delivered also tells hello@dailyground.co. */
(() => {
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const money = c => `S$${(c / 100).toFixed(2)}`;
  const KEY = 'dg-orders-session';
  const COLS = [
    { id: 'new', name: 'New', next: 'preparing', go: 'Start preparing' },
    { id: 'preparing', name: 'Preparing', next: 'out_for_delivery', go: 'Out for delivery', back: 'new' },
    { id: 'out_for_delivery', name: 'Out / ready', next: 'delivered', go: 'Mark delivered', back: 'preparing' },
    { id: 'delivered', name: 'Done', back: 'out_for_delivery' },
  ];
  const NAME = { new: 'New', preparing: 'Preparing', out_for_delivery: 'Out for delivery', delivered: 'Delivered', cancelled: 'Cancelled' };
  const MAILED = { received: 'Receipt', notify: 'New-order alert', preparing: 'Preparing email', out_for_delivery: 'On-its-way / ready email', delivered: 'Delivered / collected email', delivered_notify: 'Done alert', cancelled: 'Cancellation email' };

  let session = null, orders = [], shown = 'new', busy = false;
  try { session = JSON.parse(localStorage.getItem(KEY)); } catch { session = null; }
  const keep = s => { session = s; try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch { /* private mode */ } };

  let toastT;
  const toast = (text, bad) => {
    const t = $('#toast'); t.textContent = text; t.classList.toggle('is-bad', !!bad); t.classList.add('is-on');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('is-on'), 3200);
  };

  async function api(action, data = {}, retry = true) {
    const r = await fetch('/api/admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}) },
      body: JSON.stringify({ action, ...data }),
    });
    const out = await r.json().catch(() => ({}));
    if (r.status === 401 && retry && session && session.refresh_token && action !== 'login') {
      const fresh = await fetch('/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'refresh', refresh_token: session.refresh_token }) });
      const s = await fresh.json().catch(() => ({}));
      if (fresh.ok && s.access_token) { keep(s); return api(action, data, false); }
      keep(null); showLogin(); throw new Error('Please sign in again.');
    }
    if (!r.ok) throw new Error(out.error || 'Something went wrong.');
    return out;
  }

  /* ── sign in ── */
  function showLogin() { $('#board').hidden = true; $('#login').hidden = false; $('#loginForm').elements.email.focus(); }
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, btn = f.querySelector('button');
    btn.disabled = true; $('#loginErr').textContent = '';
    try {
      const s = await api('login', { email: f.elements.email.value, password: f.elements.password.value });
      keep(s); f.reset(); start();
    } catch (err) { $('#loginErr').textContent = err.message; }
    btn.disabled = false;
  });
  $('#signout').addEventListener('click', () => { keep(null); orders = []; showLogin(); });
  $('#reload').addEventListener('click', () => load(true));

  /* ── board ── */
  const sgToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const dayLabel = iso => {
    const t = sgToday(), diff = Math.round((Date.parse(iso) - Date.parse(t)) / 86400e3);
    const d = new Date(iso + 'T12:00:00Z').toLocaleDateString('en-SG', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
    return { text: diff === 0 ? `Today · ${d}` : diff === 1 ? `Tomorrow · ${d}` : diff < 0 ? `${d} (past)` : d, cls: diff <= 0 ? 'is-today' : diff === 1 ? 'is-soon' : '' };
  };
  const COLLECT = 'Self collection';
  const isCollect = o => o.address === COLLECT;
  const fee = o => isCollect(o) ? 0 : Math.max(0, o.total + (o.discount || 0) - o.subtotal);
  // the button and back-link names change for self collection orders
  const GO = { out_for_delivery: 'Ready for collection', delivered: 'Mark collected' };
  const addr = o => [o.address, o.unit, o.postal ? `Singapore ${o.postal}` : ''].filter(Boolean).join(', ');
  const wa = p => { const n = p.replace(/\D/g, ''); return n.length === 8 ? '65' + n : n; };

  const card = o => {
    const col = COLS.find(c => c.id === o.status), day = dayLabel(o.delivery_date), c = isCollect(o);
    const goName = col && col.next ? (c && GO[col.next]) || col.go : '';
    const backName = col && col.back ? (c && col.back === 'out_for_delivery' ? 'Ready for collection' : NAME[col.back]) : '';
    const log = (o.emails || []).filter(m => MAILED[m.kind]).map(m => `<span class="${m.sent ? '' : 'bad'}">${MAILED[m.kind]} ${m.sent ? 'sent' : 'not sent'}</span>`).join(' · ');
    return `
    <article class="oc" data-id="${esc(o.id)}">
      <div class="oc-head"><span class="oc-ref">DG-${esc(o.order_no)}</span><span class="oc-date ${day.cls}">${esc(day.text)}</span></div>
      <p class="oc-how ${c ? 'is-collect' : ''}">${c ? 'Self collection' : `Delivery · ${money(fee(o))}`}</p>
      <p class="oc-name">${esc(o.name)}${o.status === 'cancelled' ? ' · <em>Cancelled</em>' : ''}</p>
      <ul class="oc-items">${(o.items || []).map(l => `<li><span>${esc(l.qty)} × ${esc(l.name)}</span><span>${money(l.price * l.qty)}</span></li>`).join('')}</ul>
      <p class="oc-total"><span>${o.discount ? `Promo −${money(o.discount)} · ` : ''}Paid</span><strong>${money(o.total)}</strong></p>
      <div class="oc-info">
        ${c ? '' : `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr(o))}" target="_blank" rel="noopener">${esc(addr(o))}</a>`}
        <span><a href="tel:${esc(o.phone.replace(/[^\d+]/g, ''))}">${esc(o.phone)}</a> · <a href="https://wa.me/${esc(wa(o.phone))}" target="_blank" rel="noopener">WhatsApp</a></span>
        <a href="mailto:${esc(o.email)}">${esc(o.email)}</a>
      </div>
      ${o.notes ? `<p class="oc-notes">${esc(o.notes)}</p>` : ''}
      <textarea class="oc-staff" rows="1" placeholder="Kitchen note (staff only)" aria-label="Kitchen note for DG-${esc(o.order_no)}">${esc(o.staff_notes || '')}</textarea>
      ${col && col.next ? `
      <div class="oc-act">
        <label class="oc-mail"><input type="checkbox" class="oc-email" checked> Email ${esc(o.name.split(' ')[0])} about it</label>
        <button class="ob-btn ob-btn-solid" data-move="${col.next}" type="button">${goName} →</button>
      </div>` : ''}
      <div class="oc-sub">
        ${col && col.back ? `<button type="button" data-move="${col.back}" data-quiet>← Back to ${backName}</button>` : ''}
        ${o.status === 'cancelled' ? `<button type="button" data-move="new" data-quiet>Restore to New</button>` : ''}
        ${o.status !== 'delivered' && o.status !== 'cancelled' ? `<button type="button" data-move="cancelled">Cancel order</button>` : ''}
      </div>
      ${log ? `<p class="oc-log">${log}</p>` : ''}
    </article>`;
  };

  function paint() {
    const by = id => orders.filter(o => o.status === id);
    $('#tabs').innerHTML = COLS.map(c => `<button type="button" data-tab="${c.id}" aria-pressed="${c.id === shown}">${c.name} · ${by(c.id).length}</button>`).join('');
    $('#cols').innerHTML = COLS.map(c => {
      let list = by(c.id);
      if (c.id === 'delivered') list = list.slice().reverse();   // newest delivery first
      const cancelled = c.id === 'delivered' ? by('cancelled') : [];
      return `<section class="ob-col${c.id === shown ? ' is-shown' : ''}" data-col="${c.id}">
        <h2>${c.name} <span>${list.length}</span></h2>
        ${list.length ? list.map(card).join('') : '<p class="ob-empty">Nothing here.</p>'}
        ${cancelled.length ? `<h2 style="margin-top:22px">Cancelled <span>${cancelled.length}</span></h2>${cancelled.map(card).join('')}` : ''}
      </section>`;
    }).join('');
  }

  async function load(say) {
    if (busy) return;
    try {
      const d = await api('list');
      orders = d.orders || [];
      paint();
      if (say) toast('Up to date');
    } catch (err) { if (session) toast(err.message, true); }
  }

  $('#tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-tab]'); if (!b) return;
    shown = b.dataset.tab; paint(); scrollTo(0, 0);
  });

  $('#cols').addEventListener('click', async e => {
    const b = e.target.closest('[data-move]'); if (!b) return;
    const el = b.closest('.oc'), o = orders.find(x => x.id === el.dataset.id); if (!o) return;
    const to = b.dataset.move, quiet = 'quiet' in b.dataset;
    const box = el.querySelector('.oc-email');
    if (to === 'cancelled' && !confirm(`Cancel order DG-${o.order_no} for ${o.name}?\nRefund the payment in Stripe yourself.`)) return;
    const email = !quiet && (to === 'cancelled' ? confirm(`Email ${o.name} that DG-${o.order_no} is cancelled?`) : !!(box && box.checked));
    const done = isCollect(o) ? 'collected' : 'delivered';
    if (to === 'delivered' && !confirm(`Mark DG-${o.order_no} as ${done}?${email ? `\n${o.name} will get a "${done}" email.` : ''}\nhello@dailyground.co is told too.`)) return;
    busy = true; el.querySelectorAll('button').forEach(x => { x.disabled = true; });
    try {
      const d = await api('move', { id: o.id, status: to, email });
      Object.assign(o, d.order);
      paint();
      toast(`DG-${o.order_no} → ${isCollect(o) ? ({ out_for_delivery: 'Ready for collection', delivered: 'Collected' }[to] || NAME[to]) : NAME[to]}${email ? (d.emailed ? ' · customer emailed' : ' · email NOT sent') : ''}`, email && !d.emailed);
    } catch (err) { toast(err.message, true); paint(); }
    busy = false;
  });

  // kitchen notes save when you leave the box
  $('#cols').addEventListener('focusout', async e => {
    const t = e.target.closest('.oc-staff'); if (!t) return;
    const o = orders.find(x => x.id === t.closest('.oc').dataset.id);
    if (!o || (o.staff_notes || '') === t.value.trim()) return;
    try { const d = await api('note', { id: o.id, staff_notes: t.value.trim() }); o.staff_notes = d.order.staff_notes; toast('Note saved'); }
    catch (err) { toast(err.message, true); }
  });

  function start() {
    $('#login').hidden = true; $('#board').hidden = false;
    $('#who').textContent = session.email || '';
    load();
  }
  // new orders appear on their own every minute (not while someone is typing a note)
  setInterval(() => { if (session && !$('#board').hidden && !document.activeElement.closest('.oc-staff') && !document.hidden) load(); }, 60e3);

  session && session.access_token ? start() : showLogin();
})();

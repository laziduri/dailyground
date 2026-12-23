/* Daily Ground back office (orders.html → /orders). Staff sign in with their Supabase account; every request goes
   through /api/admin. Three sections, picked in the sidebar (a tab bar on phones):
     Dashboard  what's due today, what to bake in the next days, sales, latest orders
     Orders     the board (New → Preparing → Out/Ready → Done) or a searchable list; click an order for everything about it
     Customers  everyone who has ordered, worked out from the orders (by email), with their history
   Moving an order forward can email the customer; finishing it always tells hello@dailyground.co (done on the server). */
(() => {
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const money = c => `S$${((c || 0) / 100).toFixed(2)}`;
  const KEY = 'dg-orders-session', VIEW_KEY = 'dg-orders-view';
  const COLLECT = 'Self collection';
  const COLLECT_AT = 'Daily Ground Cafe, 619D Bukit Timah Road, Singapore 269724';
  const isCollect = o => o.address === COLLECT;
  // what was paid for delivery. Normally 0 for collection; an order switched to collection afterwards still shows the fee that was paid
  const fee = o => Math.max(0, (o.total || 0) + (o.discount || 0) - (o.subtotal || 0));
  // switched from collection to delivery by staff: no fee was ever charged, which is not "Free"
  const switchedToDelivery = o => !isCollect(o) && (o.emails || []).some(m => m.kind === 'edited' && (m.changes || []).some(c => c.what === 'how' && c.to === 'Delivery'));
  // the delivery row of an order's totals: [name, words], or null when there is nothing to say
  const feeRow = o => isCollect(o) ? (fee(o) ? ['Delivery fee paid', money(fee(o))] : null) : ['Delivery', fee(o) ? money(fee(o)) : switchedToDelivery(o) ? 'Not charged' : 'Free'];
  const live = o => o.status !== 'cancelled';
  // the delivery time the customer prefers, '' if none was picked (kept in the order's log, see SLOTS in api/_lib/backend.js)
  const slotOf = o => isCollect(o) ? '' : ((o.emails || []).find(m => m.kind === 'slot') || {}).slot || '';

  // the four steps; self-collection orders use their own words for the last two
  const STEPS = ['new', 'preparing', 'out_for_delivery', 'delivered'];
  const label = (status, o) => {
    if (o && isCollect(o)) { if (status === 'out_for_delivery') return 'Ready to collect'; if (status === 'delivered') return 'Collected'; }
    return { new: 'New', preparing: 'Preparing', out_for_delivery: 'Out for delivery', delivered: 'Delivered', cancelled: 'Cancelled' }[status] || status;
  };
  const GO = { preparing: 'Start preparing', out_for_delivery: 'Out for delivery', delivered: 'Mark delivered' };
  const goLabel = (to, o) => isCollect(o) ? ({ out_for_delivery: 'Ready for collection', delivered: 'Mark collected' }[to] || GO[to]) : GO[to];
  const nextOf = s => STEPS[STEPS.indexOf(s) + 1];
  const prevOf = s => STEPS[STEPS.indexOf(s) - 1];
  const pill = o => `<span class="pill s-${esc(o.status)}">${esc(label(o.status, o))}</span>`;
  const how = o => isCollect(o) ? '<span class="tag collect">COLLECT</span>' : '<span class="tag">DELIVERY</span>';
  const MAILED = { received: 'Receipt', notify: 'New-order alert to boss', preparing: 'Preparing email', out_for_delivery: 'On its way / ready email', changed: 'Order updated email', delivered: 'Delivered / collected email', delivered_notify: 'Done alert to boss', cancelled: 'Cancellation email' };

  /* ── dates (Singapore) ── */
  const sgToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
  const fmtDay = (iso, opt = {}) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-SG', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC', ...opt });
  const fmtTime = ts => ts ? new Date(ts).toLocaleString('en-SG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Singapore' }) : '';
  const sgDate = ts => new Date(Date.parse(ts) + 8 * 3600e3).toISOString().slice(0, 10);
  const when = iso => {
    const d = Math.round((Date.parse(iso) - Date.parse(sgToday())) / 86400e3);
    if (d === 0) return `<span class="when-today">Today</span>`;
    if (d === 1) return `<span class="when-soon">Tomorrow</span>`;
    return esc(fmtDay(iso));
  };
  const addr = o => isCollect(o) ? COLLECT : [o.address, o.unit, o.postal ? `Singapore ${o.postal}` : ''].filter(Boolean).join(', ');
  const wa = p => { const n = String(p).replace(/\D/g, ''); return n.length === 8 ? '65' + n : n; };
  const itemsShort = o => (o.items || []).map(l => `${l.qty}× ${l.name}`).join(', ');

  /* ── state ── */
  let session = null, orders = [], view = 'dashboard', busy = false;
  let ui = { mode: 'board', col: 'new', q: '', status: 'all', cq: '' };
  try { session = JSON.parse(localStorage.getItem(KEY)); } catch { session = null; }
  try { Object.assign(ui, JSON.parse(localStorage.getItem(VIEW_KEY)) || {}); } catch { /* fine */ }
  const keep = s => { session = s; try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch { /* private mode */ } };
  const keepUi = () => { try { localStorage.setItem(VIEW_KEY, JSON.stringify({ mode: ui.mode, col: ui.col })); } catch { /* fine */ } };

  let toastT;
  const toast = (text, bad) => {
    const t = $('#toast'); t.textContent = text; t.classList.toggle('is-bad', !!bad); t.classList.add('is-on');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('is-on'), 3400);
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
  function showLogin() { $('#app').hidden = true; $('#login').hidden = false; closeSheet(); $('#loginForm').elements.email.focus(); }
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
  const signOut = () => { keep(null); orders = []; showLogin(); };
  $('#signout').addEventListener('click', signOut);

  /* ── customers, worked out from the orders ── */
  function customers() {
    const by = new Map();
    for (const o of orders) {
      const k = String(o.email || '').trim().toLowerCase(); if (!k) continue;
      let c = by.get(k);
      if (!c) by.set(k, c = { key: k, email: o.email, name: o.name, phone: o.phone, orders: [], spent: 0, count: 0, first: o.paid_at || o.created_at, last: o.paid_at || o.created_at, addresses: new Set() });
      c.orders.push(o);
      const t = o.paid_at || o.created_at;
      if (t > c.last) { c.last = t; c.name = o.name; c.phone = o.phone; }
      if (t < c.first) c.first = t;
      if (live(o)) { c.spent += o.total || 0; c.count++; }
      if (!isCollect(o)) c.addresses.add(addr(o));
    }
    return [...by.values()].sort((a, b) => b.last.localeCompare(a.last));
  }

  /* ── sections ── */
  const VIEWS = { dashboard: 'Dashboard', orders: 'Orders', customers: 'Customers' };
  function go(v) {
    if (!VIEWS[v]) v = 'dashboard';
    view = v;
    document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('is-on', a.dataset.view === v));
    $('#title').textContent = VIEWS[v];
    render();
    scrollTo(0, 0);
  }
  addEventListener('hashchange', () => go(location.hash.slice(1)));

  function render() {
    const newCount = orders.filter(o => o.status === 'new').length;
    $('#badgeNew').hidden = !newCount; $('#badgeNew').textContent = newCount;
    const refresh = `<button class="btn" type="button" data-act="refresh">Refresh</button><button class="btn mobile-signout" type="button" data-act="signout">Sign out</button>`;
    if (view === 'dashboard') { $('#topAct').innerHTML = refresh; $('#view').innerHTML = dashboard(); }
    if (view === 'orders') {
      $('#topAct').innerHTML = `<div class="seg" role="group" aria-label="Show orders as">
        <button type="button" data-mode="board" aria-pressed="${ui.mode === 'board'}">Board</button>
        <button type="button" data-mode="list" aria-pressed="${ui.mode === 'list'}">List</button></div>
        <button class="btn hide-sm" type="button" data-act="csv-orders">Export</button>${refresh}
        <button class="btn btn-primary" type="button" data-act="add-order">Add order</button>`;
      $('#view').innerHTML = ui.mode === 'board' ? board() : list();
      if (ui.mode === 'list') bindSearch('#oq', v => { ui.q = v; $('#olist').innerHTML = listRows(); });
    }
    if (view === 'customers') {
      $('#topAct').innerHTML = `<button class="btn hide-sm" type="button" data-act="csv-customers">Export</button>${refresh}`;
      $('#view').innerHTML = customersView();
      bindSearch('#cq', v => { ui.cq = v; $('#clist').innerHTML = customerRows(); });
    }
  }
  function bindSearch(sel, fn) {
    const i = $(sel); if (!i) return;
    i.addEventListener('input', () => fn(i.value));
  }

  /* Dashboard */
  function dashboard() {
    const today = sgToday(), paid = orders.filter(live);
    const due = paid.filter(o => o.delivery_date === today && o.status !== 'delivered');
    const toStart = paid.filter(o => o.status === 'new');
    const weekFrom = addDays(today, -6), month = today.slice(0, 7);
    const week = paid.filter(o => o.paid_at && sgDate(o.paid_at) >= weekFrom);
    const mon = paid.filter(o => o.paid_at && sgDate(o.paid_at).slice(0, 7) === month);
    const sum = l => l.reduce((n, o) => n + (o.total || 0), 0);

    // what to bake: the next 7 days, every item added up
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(today, i);
      const list = paid.filter(o => o.delivery_date === d && o.status !== 'delivered');
      if (!list.length) continue;
      const items = new Map();
      for (const o of list) for (const l of o.items || []) items.set(l.name, (items.get(l.name) || 0) + l.qty);
      const col = list.filter(isCollect).length;
      days.push(`<div class="day"><div class="day-head"><b>${i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : esc(fmtDay(d, { weekday: 'long' }))}</b>
        <small>${list.length} order${list.length > 1 ? 's' : ''} · ${list.length - col} delivery · ${col} collect</small></div>
        <ul>${[...items].sort((a, b) => b[1] - a[1]).map(([n, q]) => `<li><span>${esc(n)}</span><span>${q}</span></li>`).join('')}</ul></div>`);
    }

    const recent = orders.slice().sort((a, b) => (b.paid_at || b.created_at).localeCompare(a.paid_at || a.created_at)).slice(0, 8);
    return `
      <div class="grid stats">
        <div class="stat"><span>Due today</span><strong>${due.length}</strong><small>${due.filter(isCollect).length} collection · ${due.filter(o => !isCollect(o)).length} delivery</small></div>
        <div class="stat"><span>New, not started</span><strong>${toStart.length}</strong><small>${toStart.length ? '<a class="link" href="#orders">Open orders →</a>' : 'All caught up'}</small></div>
        <div class="stat"><span>Sales, last 7 days</span><strong>${money(sum(week))}</strong><small>${week.length} order${week.length === 1 ? '' : 's'}</small></div>
        <div class="stat"><span>Sales this month</span><strong>${money(sum(mon))}</strong><small>${mon.length} order${mon.length === 1 ? '' : 's'}</small></div>
      </div>
      <div class="grid two">
        <section class="box"><h2>To bake <small>next 7 days, not yet done</small></h2>${days.join('') || '<p class="empty">Nothing due in the next 7 days.</p>'}</section>
        <section class="box"><h2>Latest orders <a class="link" href="#orders" style="font-size:13px;font-weight:400">See all</a></h2>
          <div class="rows">${recent.map(o => `<button type="button" data-order="${esc(o.id)}">
            <div class="r-main"><b>${esc(o.name)}</b> <small>DG-${esc(o.order_no)} · ${isCollect(o) ? 'Collect' : 'Deliver'} ${esc(fmtDay(o.delivery_date))}</small></div>
            <div class="r-end">${money(o.total)}<br>${pill(o)}</div></button>`).join('') || '<p class="empty">No orders yet. They appear here as soon as a customer pays.</p>'}</div>
        </section>
      </div>`;
  }

  /* Orders: board */
  function board() {
    const since = addDays(sgToday(), -14);
    const cols = STEPS.map(s => {
      let list = orders.filter(o => o.status === s).sort((a, b) => a.delivery_date.localeCompare(b.delivery_date) || a.order_no - b.order_no);
      let more = 0;
      if (s === 'delivered') { const all = list.filter(o => o.delivery_date >= since).reverse(); more = list.length - all.length; list = all; }
      const name = { new: 'New', preparing: 'Preparing', out_for_delivery: 'Out / Ready', delivered: 'Done' }[s];
      return { s, name, list, more };
    });
    const tabs = `<div class="seg board-tabs" role="group" aria-label="Column" style="margin-bottom:14px">${cols.map(c => `<button type="button" data-col="${c.s}" aria-pressed="${ui.col === c.s}">${c.name} · ${c.list.length}</button>`).join('')}</div>`;
    return `<div class="board-tabs-wrap">${tabs}</div><div class="board">${cols.map(c => `
      <section class="col${ui.col === c.s ? ' is-shown' : ''}"><h3>${c.name} <span>${c.list.length}</span></h3>
        ${c.list.map(card).join('') || '<p class="board-more">Nothing here.</p>'}
        ${c.more ? `<p class="board-more">Older ones are in the List view.</p>` : ''}
      </section>`).join('')}</div>`;
  }
  function card(o) {
    const to = nextOf(o.status);
    return `<article class="oc" data-order="${esc(o.id)}">
      <div class="oc-head"><span class="oc-ref">DG-${esc(o.order_no)}</span><span class="oc-date">${when(o.delivery_date)}</span></div>
      <div class="oc-name"><span>${esc(o.name)}</span>${how(o)}</div>
      ${slotOf(o) ? `<div class="oc-slot">Prefers ${esc(slotOf(o))}</div>` : ''}
      <div class="oc-items">${esc(itemsShort(o))}</div>
      <div class="oc-foot"><strong>${money(o.total)}</strong>${to ? `<button class="btn btn-primary oc-go" type="button" data-move="${to}" data-id="${esc(o.id)}">${esc(goLabel(to, o))} →</button>` : ''}</div>
    </article>`;
  }

  /* Orders: list */
  const STATUS_FILTERS = [['all', 'All'], ['new', 'New'], ['preparing', 'Preparing'], ['out_for_delivery', 'Out / Ready'], ['delivered', 'Done'], ['cancelled', 'Cancelled']];
  function list() {
    return `<div class="filters"><input class="field" id="oq" type="search" placeholder="Search name, email, phone or DG number" value="${esc(ui.q)}">
      <div class="seg" role="group" aria-label="Status">${STATUS_FILTERS.map(([k, n]) => `<button type="button" data-status="${k}" aria-pressed="${ui.status === k}">${n}</button>`).join('')}</div></div>
      <div class="table-wrap"><table><thead><tr><th>Order</th><th>For</th><th>Customer</th><th class="hide-sm">Items</th><th class="num">Total</th><th>Status</th></tr></thead>
      <tbody id="olist">${listRows()}</tbody></table></div>`;
  }
  const match = (o, q) => !q || [o.name, o.email, o.phone, `dg-${o.order_no}`, String(o.order_no), o.postal].some(v => String(v || '').toLowerCase().includes(q));
  function listRows() {
    const q = ui.q.trim().toLowerCase();
    const l = orders.filter(o => (ui.status === 'all' || o.status === ui.status) && match(o, q)).sort((a, b) => b.delivery_date.localeCompare(a.delivery_date) || b.order_no - a.order_no);
    return l.map(o => `<tr data-order="${esc(o.id)}">
      <td class="nowrap"><b>DG-${esc(o.order_no)}</b><small>${esc(fmtTime(o.paid_at || o.created_at))}</small></td>
      <td class="nowrap">${when(o.delivery_date)}<small>${isCollect(o) ? 'Collect' : 'Delivery'}${slotOf(o) ? `, ${esc(slotOf(o))}` : ''}</small></td>
      <td>${esc(o.name)}<small>${esc(o.phone)}</small></td>
      <td class="hide-sm">${esc(itemsShort(o))}</td>
      <td class="num">${money(o.total)}</td>
      <td>${pill(o)}</td></tr>`).join('') || `<tr><td colspan="6" class="empty">No orders match.</td></tr>`;
  }

  /* Customers */
  function customersView() {
    return `<div class="filters"><input class="field" id="cq" type="search" placeholder="Search name, email or phone" value="${esc(ui.cq)}"></div>
      <div class="table-wrap"><table><thead><tr><th>Customer</th><th class="hide-sm">Phone</th><th class="num">Orders</th><th class="num">Spent</th><th class="hide-sm">Last order</th></tr></thead>
      <tbody id="clist">${customerRows()}</tbody></table></div>`;
  }
  function customerRows() {
    const q = ui.cq.trim().toLowerCase();
    const l = customers().filter(c => !q || [c.name, c.email, c.phone].some(v => String(v || '').toLowerCase().includes(q)));
    return l.map(c => `<tr data-customer="${esc(c.key)}">
      <td><b>${esc(c.name)}</b><small>${esc(c.email)}</small></td>
      <td class="hide-sm nowrap">${esc(c.phone)}</td>
      <td class="num">${c.count}</td>
      <td class="num">${money(c.spent)}</td>
      <td class="hide-sm nowrap">${esc(fmtTime(c.last))}</td></tr>`).join('') || `<tr><td colspan="5" class="empty">${orders.length ? 'No customers match.' : 'Customers appear here after their first order.'}</td></tr>`;
  }

  /* ── side sheet: one order ── */
  let sheetFor = null;
  const mailSt = {};   // Resend id → last known state
  const mailWord = s => ({ delivered: '✓ Delivered to their email service', sent: 'On its way…', delivery_delayed: 'Delayed, still trying', bounced: '✕ Bounced: the address did not accept it', complained: '✕ Marked as spam by the customer', failed: '✕ Failed to send', opened: '✓ Opened', clicked: '✓ Opened', queued: 'Queued…', scheduled: 'Scheduled' }[s] || '');
  function openOrder(id) {
    const o = orders.find(x => x.id === id); if (!o) return;
    sheetFor = { type: 'order', id };
    const to = nextOf(o.status), back = prevOf(o.status);
    const c = customers().find(x => x.key === String(o.email).toLowerCase());
    $('#sheetTitle').innerHTML = `DG-${esc(o.order_no)} ${pill(o)}`;
    const manual = (o.emails || []).find(m => m.kind === 'manual');
    const times = [[manual ? 'Added by hand' : 'Paid', o.paid_at], ['Preparing', o.preparing_at], [isCollect(o) ? 'Ready to collect' : 'Out for delivery', o.out_for_delivery_at], [isCollect(o) ? 'Collected' : 'Delivered', o.delivered_at]].filter(t => t[1]);
    const mails = (o.emails || []).filter(m => MAILED[m.kind]);
    // the steps and every edit, in the order they happened
    const history = [...times, ...(o.emails || []).filter(m => m.kind === 'edited').map(m => ['Edited', m.at, `${m.by ? ` · ${esc(m.by)}` : ''}${(m.changes || []).map(c => `<br>${changeWord(c)}`).join('')}`])]
      .sort((x, y) => Date.parse(x[1]) - Date.parse(y[1]));
    $('#sheetBody').innerHTML = `
      ${o.status !== 'cancelled' ? `<section class="sec actions">
        ${to ? `<label class="check"><input type="checkbox" id="mailIt" checked> Email ${esc(String(o.name).split(' ')[0])} about it</label>
        <button class="btn btn-primary btn-lg" type="button" data-move="${to}" data-id="${esc(o.id)}">${esc(goLabel(to, o))} →</button>` : `<p>${isCollect(o) ? 'Collected' : 'Delivered'} · all done.</p>`}
        <div class="sublinks">
          ${back ? `<button type="button" data-move="${back}" data-id="${esc(o.id)}" data-quiet>← Back to ${esc(label(back, o))}</button>` : ''}
          ${o.status !== 'delivered' ? `<button type="button" class="danger" data-move="cancelled" data-id="${esc(o.id)}">Cancel order</button>` : ''}
        </div></section>` : `<section class="sec actions"><p>This order was cancelled. Refund it in Stripe if you haven't.</p>
        <div class="sublinks"><button type="button" data-move="new" data-id="${esc(o.id)}" data-quiet>Restore to New</button></div></section>`}

      <section class="sec"><h3>${isCollect(o) ? 'Self collection' : 'Delivery'}</h3>
        <dl class="kv">
          <dt>Date</dt><dd>${when(o.delivery_date)} · ${esc(fmtDay(o.delivery_date, { weekday: 'long', year: 'numeric' }))}</dd>
          ${slotOf(o) ? `<dt>Preferred time</dt><dd>${esc(slotOf(o))}</dd>` : ''}
          ${isCollect(o) ? '' : `<dt>Address</dt><dd><a class="link" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr(o))}" target="_blank" rel="noopener">${esc(addr(o))}</a></dd>`}
        </dl>
        ${o.notes ? `<p class="note" style="margin-top:10px">${esc(o.notes)}</p>` : ''}</section>

      <section class="sec"><h3>Items</h3><div class="lines">
        ${(o.items || []).map(l => `<div><span>${esc(l.qty)} × ${esc(l.name)}</span><span>${money(l.price * l.qty)}</span></div>`).join('')}
        <div class="minor"><span>Subtotal</span><span>${money(o.subtotal)}</span></div>
        ${feeRow(o) ? `<div class="minor"><span>${feeRow(o)[0]}</span><span>${feeRow(o)[1]}</span></div>` : ''}
        ${o.discount ? `<div class="minor"><span>${manual ? 'Not charged' : 'Discount'}</span><span>−${money(o.discount)}</span></div>` : ''}
        <div class="sum"><span>Paid</span><span>${money(o.total)}</span></div></div>
        ${o.payment_intent ? `<p style="margin-top:10px"><a class="link" href="https://dashboard.stripe.com/payments/${encodeURIComponent(o.payment_intent)}" target="_blank" rel="noopener">See payment in Stripe ↗</a></p>` : ''}</section>

      <section class="sec"><h3>Customer</h3><dl class="kv">
        <dt>Name</dt><dd>${esc(o.name)}</dd>
        <dt>Mobile</dt><dd><a class="link" href="tel:${esc(String(o.phone).replace(/[^\d+]/g, ''))}">${esc(o.phone)}</a> · <a class="link" href="https://wa.me/${esc(wa(o.phone))}" target="_blank" rel="noopener">WhatsApp</a></dd>
        <dt>Email</dt><dd><a class="link" href="mailto:${esc(o.email)}">${esc(o.email)}</a></dd>
        ${c ? `<dt>History</dt><dd><button class="link" type="button" data-customer="${esc(c.key)}">${c.count} order${c.count === 1 ? '' : 's'} · ${money(c.spent)} →</button></dd>` : ''}
      </dl></section>

      <section class="sec"><h3>Kitchen note <small style="text-transform:none;letter-spacing:0;font-weight:400">· staff only, saves by itself</small></h3>
        <textarea class="field" id="staffNote" data-id="${esc(o.id)}" placeholder="e.g. no nuts on the tart, call before arriving">${esc(o.staff_notes || '')}</textarea></section>

      <section class="sec"><h3>Emails</h3>
        ${mails.length ? `<ul class="timeline">${mails.map(m => `<li class="${m.sent ? '' : 'bad'}"><b>${esc(MAILED[m.kind])}</b><span>${m.sent ? 'Sent' : 'NOT sent'}${m.at ? ' · ' + esc(fmtTime(m.at)) : ''}${m.error ? `<br>${esc(m.error)}` : ''}${m.id ? `<br><em class="mail-st" data-mail="${esc(m.id)}">${mailWord(mailSt[m.id])}</em>` : ''}</span></li>`).join('')}</ul>` : '<p style="color:var(--dim)">No emails logged for this order.</p>'}
        <div class="sublinks" style="margin-top:12px">
          <button type="button" class="link" data-resend="received" data-id="${esc(o.id)}">Send receipt again</button>
          ${['preparing', 'out_for_delivery', 'delivered', 'cancelled'].includes(o.status) ? `<button type="button" class="link" data-resend="${esc(o.status)}" data-id="${esc(o.id)}">Send “${esc(label(o.status, o))}” email again</button>` : ''}
        </div>
        <p class="mail-tip">“Delivered” means the customer’s email service accepted it. If they can’t see it, ask them to check Junk or Spam for <b>foodscientist.sg</b>.</p>
      </section>

      <section class="sec"><h3>History</h3><ul class="timeline">
        ${history.map(([n, t, more]) => `<li><b>${esc(n)}</b><span>${esc(fmtTime(t))}${more || ''}</span></li>`).join('')}
      </ul>${manual ? `<p class="mail-tip">Typed in by ${esc(manual.by || 'staff')}, not paid through the shop.</p>` : ''}</section>`;
    showSheet();
    // ask Resend where each email got to (delivered, bounced…) and fill it in
    if (mails.some(m => m.id)) api('mailstatus', { id: o.id }).then(d => {
      Object.assign(mailSt, d.status || {});
      document.querySelectorAll('#sheetBody [data-mail]').forEach(el => { el.innerHTML = mailWord(mailSt[el.dataset.mail]); el.classList.toggle('bad', ['bounced', 'complained', 'failed'].includes(mailSt[el.dataset.mail])); });
    }).catch(() => {});
  }

  /* ── print one order: a plain black-on-white form for the kitchen, A4 or a receipt printer.
     Print in the order sheet fills it and opens the print dialog; ⌘P with an order open prints the same.
     With no order open, ⌘P prints the page as before. ── */
  function fillPrint() {
    const o = sheetFor && sheetFor.type === 'order' && orders.find(x => x.id === sheetFor.id);
    document.body.classList.toggle('print-order', !!o);
    if (!o) { $('#printForm').innerHTML = ''; return false; }
    const box = $('#staffNote');   // the kitchen note as typed, even before it has saved
    const kitchen = box && box.dataset.id === o.id ? box.value.trim() : (o.staff_notes || '');
    const manual = (o.emails || []).find(m => m.kind === 'manual');
    const total = (name, value, cls = '') => `<tr class="${cls}"><td colspan="3">${name}</td><td class="num">${value}</td></tr>`;
    $('#printForm').innerHTML = `
      <header class="pf-head">
        <div><p class="pf-brand">Food Scientist Group</p><h1>DG-${esc(o.order_no)}</h1></div>
        <p class="pf-how">${isCollect(o) ? 'Self collection' : 'Delivery'}</p>
      </header>
      ${o.status === 'cancelled' ? '<p class="pf-cancelled">This order was cancelled</p>' : ''}
      <dl class="pf-kv">
        <dt>Date</dt><dd><b>${esc(fmtDay(o.delivery_date, { weekday: 'long', month: 'long', year: 'numeric' }))}</b></dd>
        ${slotOf(o) ? `<dt>Preferred time</dt><dd><b>${esc(slotOf(o))}</b></dd>` : ''}
        <dt>${isCollect(o) ? 'Collect at' : 'Deliver to'}</dt><dd>${esc(isCollect(o) ? COLLECT_AT : addr(o))}</dd>
        <dt>Customer</dt><dd>${esc(o.name)}</dd>
        <dt>Mobile</dt><dd>${esc(o.phone)}</dd>
        <dt>Email</dt><dd>${esc(o.email)}</dd>
      </dl>
      <table class="pf-items">
        <thead><tr><th class="pf-tick"></th><th class="num">Qty</th><th>Item</th><th class="num">Amount</th></tr></thead>
        <tbody>${(o.items || []).map(l => `<tr><td class="pf-tick"><span class="pf-box"></span></td><td class="num pf-qty">${esc(l.qty)}</td><td>${esc(l.name)}</td><td class="num">${money(l.price * l.qty)}</td></tr>`).join('')}</tbody>
        <tfoot>
          ${total('Subtotal', money(o.subtotal))}
          ${feeRow(o) ? total(...feeRow(o)) : ''}
          ${o.discount ? total(manual ? 'Not charged' : 'Discount', `−${money(o.discount)}`) : ''}
          ${total('Paid', money(o.total), 'pf-sum')}
        </tfoot>
      </table>
      ${o.notes ? `<section class="pf-note"><h2>Customer note</h2><p>${esc(o.notes)}</p></section>` : ''}
      ${kitchen ? `<section class="pf-note"><h2>Kitchen note</h2><p>${esc(kitchen)}</p></section>` : ''}
      <p class="pf-foot">${esc(label(o.status, o))}${o.paid_at ? ` · ${manual ? 'Added' : 'Paid'} ${esc(fmtTime(o.paid_at))}` : ''} · Printed ${esc(fmtTime(new Date().toISOString()))}</p>`;
    return true;
  }
  addEventListener('beforeprint', fillPrint);

  /* ── side sheet: one customer ── */
  function openCustomer(key) {
    const c = customers().find(x => x.key === key); if (!c) return;
    sheetFor = { type: 'customer', key };
    $('#sheetTitle').textContent = c.name;
    const list = c.orders.slice().sort((a, b) => b.delivery_date.localeCompare(a.delivery_date));
    $('#sheetBody').innerHTML = `
      <div class="grid" style="grid-template-columns:1fr 1fr">
        <div class="stat"><span>Orders</span><strong>${c.count}</strong></div>
        <div class="stat"><span>Spent</span><strong>${money(c.spent)}</strong></div>
      </div>
      <section class="sec"><h3>Contact</h3><dl class="kv">
        <dt>Mobile</dt><dd><a class="link" href="tel:${esc(String(c.phone).replace(/[^\d+]/g, ''))}">${esc(c.phone)}</a> · <a class="link" href="https://wa.me/${esc(wa(c.phone))}" target="_blank" rel="noopener">WhatsApp</a></dd>
        <dt>Email</dt><dd><a class="link" href="mailto:${esc(c.email)}">${esc(c.email)}</a></dd>
        <dt>Customer since</dt><dd>${esc(fmtTime(c.first))}</dd>
        ${c.addresses.size ? `<dt>Addresses</dt><dd>${[...c.addresses].map(esc).join('<br>')}</dd>` : ''}
      </dl></section>
      <section class="box"><h2>Orders</h2><div class="rows">${list.map(o => `<button type="button" data-order="${esc(o.id)}">
        <div class="r-main"><b>DG-${esc(o.order_no)}</b> <small>${esc(fmtDay(o.delivery_date))} · ${esc(itemsShort(o))}</small></div>
        <div class="r-end">${money(o.total)}<br>${pill(o)}</div></button>`).join('')}</div></section>`;
    showSheet();
  }

  /* ── side sheet: edit an order (the date, delivery or collection, the address, the contact details). Never the items or the money. ── */
  let closed = [], slots = [];   // the days the kitchen is closed and the delivery times to choose from, from the server
  // the delivery time menu in both forms; an older time that is no longer offered stays on the order that has it
  const slotField = now => `<label><span>Preferred delivery time</span><select class="field" name="time_slot" style="width:100%"><option value="">No preference</option>${[...new Set([...slots, now].filter(Boolean))].map(x => `<option${x === now ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>`;
  const EDITABLE = ['name', 'phone', 'email', 'address', 'unit', 'postal', 'delivery_date'];
  const canEdit = o => ['new', 'preparing', 'out_for_delivery'].includes(o.status);
  // one line of an order's history: what changed, from what, to what
  function changeWord(c) {
    const name = { date: 'Date', slot: 'Preferred time', how: 'Type', address: 'Address', name: 'Name', phone: 'Mobile', email: 'Email' }[c.what] || c.what;
    const say = v => !v ? 'none' : c.what === 'date' ? fmtDay(v) : v;
    return `${esc(name)}: ${esc(say(c.from))} → ${esc(say(c.to))}`;
  }
  function openEdit(id) {
    const o = orders.find(x => x.id === id); if (!o || !canEdit(o)) return;
    const c = isCollect(o);
    sheetFor = { type: 'edit', id, before: { ...Object.fromEntries(EDITABLE.map(k => [k, o[k]])), slot: slotOf(o) } };
    $('#sheetTitle').textContent = `Edit DG-${o.order_no}`;
    $('#sheetBody').innerHTML = `<form id="editForm" class="new-form" novalidate>
      <section class="sec"><h3>Delivery or collection</h3>
        <label><span>Date</span><input class="field" name="delivery_date" type="date" value="${esc(o.delivery_date)}"></label>
        <p class="mail-tip" id="editDay" style="margin:0"></p>
        <div class="radios"><label class="check"><input type="radio" name="fulfilment" value="delivery"${c ? '' : ' checked'}> Delivery</label>
          <label class="check"><input type="radio" name="fulfilment" value="collection"${c ? ' checked' : ''}> Self collection</label></div>
        <p class="note" id="editFee" hidden></p>
        <div id="editAddr">
          <label><span>Address</span><input class="field" name="address" autocomplete="off" maxlength="300" value="${c ? '' : esc(o.address)}"></label>
          <div class="pair"><label><span>Unit</span><input class="field" name="unit" autocomplete="off" maxlength="40" placeholder="#01-23" value="${c ? '' : esc(o.unit)}"></label>
            <label><span>Postal code</span><input class="field" name="postal" inputmode="numeric" autocomplete="off" maxlength="6" value="${c ? '' : esc(o.postal)}"></label></div>
          ${slotField(slotOf(o))}
        </div></section>
      <section class="sec"><h3>Customer</h3>
        <label><span>Name</span><input class="field" name="name" autocomplete="off" maxlength="120" value="${esc(o.name)}"></label>
        <label><span>Mobile</span><input class="field" name="phone" type="tel" autocomplete="off" maxlength="40" value="${esc(o.phone)}"></label>
        <label><span>Email</span><input class="field" name="email" type="email" autocomplete="off" maxlength="200" value="${esc(o.email)}"></label></section>
      <p class="mail-tip" style="margin:0">Items and prices can’t be changed here, because the customer has already paid for them.</p>
      <label class="check"><input type="checkbox" id="editMail" checked> Email the customer the updated order</label>
      <p class="err" id="editErr" role="alert"></p>
      <button class="btn btn-primary btn-lg" type="submit">Save changes</button>
      <div class="sublinks"><button type="button" data-edit-back>← Back to the order</button></div></form>`;
    editHints(); showSheet();
  }
  // the address shows for delivery only; a word about odd days, and about money when the type changes
  function editHints() {
    const f = $('#editForm'), o = sheetFor && orders.find(x => x.id === sheetFor.id); if (!f || !o) return;
    const collect = f.elements.fulfilment.value === 'collection', v = f.elements.delivery_date.value;
    $('#editAddr').hidden = collect;
    const day = v ? fmtDay(v, { weekday: 'long', month: 'long', year: 'numeric' }) : '';
    $('#editDay').textContent = !v ? '' : closed.includes(v) ? `${day}. The kitchen is closed that day.` : v < sgToday() ? `${day}. That day has passed.` : `${day}.`;
    $('#editDay').classList.toggle('is-warn', !!v && (closed.includes(v) || v < sgToday()));
    const fees = collect && !isCollect(o) && fee(o) ? `The customer paid ${money(fee(o))} for delivery. Saving doesn’t refund it: if you want to, refund it in Stripe.`
      : !collect && isCollect(o) && !fee(o) ? `No delivery fee was paid with this order. Saving doesn’t charge one: if the usual ${money(DELIVERY_FEE)} applies, collect it from the customer.` : '';
    $('#editFee').hidden = !fees; $('#editFee').textContent = fees;
  }
  document.addEventListener('input', e => {
    const f = e.target.closest('#editForm'); if (!f) return;
    if (e.target.id !== 'editMail') f.dataset.dirty = '';
    editHints();
  });
  document.addEventListener('submit', async e => {
    const f = e.target; if (f.id !== 'editForm') return;
    e.preventDefault();
    const { id, before } = sheetFor, o = orders.find(x => x.id === id), err = $('#editErr'), btn = f.querySelector('button[type=submit]');
    const email = $('#editMail').checked;
    let failed = false;
    err.textContent = ''; busy = true; btn.disabled = true;
    try {
      const d = await api('edit', { id, before, email, order: Object.fromEntries(new FormData(f)) });
      if (o) Object.assign(o, d.order);
      render(); openOrder(id);
      toast(`DG-${d.order.order_no} updated${email ? (d.emailed ? ' · customer emailed' : ' · email NOT sent') : ''}`, email && !d.emailed);
    } catch (x) { err.textContent = x.message; btn.disabled = false; failed = true; }
    busy = false;
    if (failed) load();   // if someone else changed the order, opening the form again shows their version (what is typed here stays)
  });

  /* ── side sheet: add an order by hand (taken by phone, WhatsApp, before the shop opened…). No Stripe, no emails. ── */
  const DELIVERY_FEE = 2000;   // flat S$20 (cents); the server works the total out again
  let catalogue = null;
  const cents = v => Math.round(parseFloat(v) * 100);
  async function openNew() {
    sheetFor = { type: 'new' };
    $('#sheetTitle').textContent = 'Add order';
    $('#sheetBody').innerHTML = '<p class="empty">Loading the products…</p>';
    showSheet();
    try { catalogue = catalogue || (await (await fetch('/products.json')).json()).products; }
    catch { catalogue = null; $('#sheetBody').innerHTML = '<p class="empty">Could not load the products. Close this and try again.</p>'; return; }
    if (!sheetFor || sheetFor.type !== 'new') return;   // closed while loading
    $('#sheetBody').innerHTML = `<form id="newForm" class="new-form" novalidate>
      <p class="mail-tip" style="margin:0">For orders taken outside the shop. Nothing is charged and no email is sent.</p>
      <section class="sec"><h3>Customer</h3>
        <label><span>Name</span><input class="field" name="name" autocomplete="off" maxlength="120"></label>
        <label><span>Mobile</span><input class="field" name="phone" type="tel" autocomplete="off" maxlength="40"></label>
        <label><span>Email</span><input class="field" name="email" type="email" autocomplete="off" maxlength="200"></label></section>
      <section class="sec"><h3>Delivery or collection</h3>
        <div class="radios"><label class="check"><input type="radio" name="fulfilment" value="delivery" checked> Delivery</label>
          <label class="check"><input type="radio" name="fulfilment" value="collection"> Self collection</label></div>
        <div id="newAddr">
          <label><span>Address</span><input class="field" name="address" autocomplete="off" maxlength="300"></label>
          <div class="pair"><label><span>Unit</span><input class="field" name="unit" autocomplete="off" maxlength="40" placeholder="#01-23"></label>
            <label><span>Postal code</span><input class="field" name="postal" inputmode="numeric" autocomplete="off" maxlength="6"></label></div>
          ${slotField('')}
        </div>
        <label><span>Date</span><input class="field" name="delivery_date" type="date" value="${sgToday()}"></label>
        <label><span>Customer’s note</span><input class="field" name="notes" autocomplete="off" maxlength="1000" placeholder="Optional"></label></section>
      <section class="sec"><h3>Items</h3><div class="new-items">
        ${catalogue.map(p => `<label><span>${esc(p.name)} <small>${money(p.price)}${p.soldOut ? ' · sold out in the shop' : ''}</small></span><input class="field" type="number" inputmode="numeric" min="0" max="500" step="1" placeholder="0" data-item="${esc(p.id)}"></label>`).join('')}</div></section>
      <section class="sec"><h3>Payment</h3>
        <div class="lines" id="newSum"></div>
        <label style="margin-top:12px"><span>Amount paid (S$)</span><input class="field" name="paid" type="number" inputmode="decimal" min="0" step="0.01"></label>
        <p class="mail-tip">Enter 0 if nothing was paid. The amount counts towards the sales figures on the dashboard.</p></section>
      <section class="sec"><h3>Put it in</h3>
        <select class="field" name="status" style="width:100%">
          <option value="new">New</option><option value="preparing">Preparing</option><option value="out_for_delivery">Out for delivery / Ready</option><option value="delivered">Done (delivered or collected)</option></select></section>
      <p class="err" id="newErr" role="alert"></p>
      <button class="btn btn-primary btn-lg" type="submit">Add order</button></form>`;
    newSum();
  }
  const newLines = () => [...document.querySelectorAll('#newForm [data-item]')].map(i => ({ id: i.dataset.item, qty: Number(i.value) || 0 })).filter(l => l.qty > 0);
  // the totals under the items; "Amount paid" follows the full total until staff type their own figure
  function newSum() {
    const f = $('#newForm'); if (!f) return;
    const collect = f.elements.fulfilment.value === 'collection';
    $('#newAddr').hidden = collect;
    const sub = newLines().reduce((n, l) => n + (catalogue.find(p => p.id === l.id) || { price: 0 }).price * l.qty, 0);
    const fee = collect ? 0 : DELIVERY_FEE, full = sub + fee;
    const paid = f.elements.paid;
    if (!('typed' in paid.dataset)) paid.value = (full / 100).toFixed(2);
    const short = full - cents(paid.value);
    $('#newSum').innerHTML = `<div class="minor"><span>Subtotal</span><span>${money(sub)}</span></div>
      <div class="minor"><span>${collect ? 'Self collection' : 'Delivery'}</span><span>${fee ? money(fee) : 'Free'}</span></div>
      <div class="sum"><span>Full price</span><span>${money(full)}</span></div>
      ${short > 0 ? `<div class="minor"><span>Not charged</span><span>−${money(short)}</span></div>` : ''}`;
    f.dataset.full = full;
  }
  document.addEventListener('input', e => {
    if (!e.target.closest('#newForm')) return;
    if (e.target.name === 'paid') e.target.dataset.typed = '';
    $('#newForm').dataset.dirty = '';
    newSum();
  });
  document.addEventListener('submit', async e => {
    const f = e.target; if (f.id !== 'newForm') return;
    e.preventDefault();
    const d = Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, String(v).trim()]));
    const items = newLines(), paid = cents(d.paid), full = Number(f.dataset.full), err = $('#newErr');
    err.textContent = '';
    if ([...f.querySelectorAll('[data-item]')].some(i => i.value && !/^\d+$/.test(i.value.trim()))) return void (err.textContent = 'Quantities must be whole numbers.');
    if (!items.length) return void (err.textContent = 'Add at least one item.');
    if (!(paid >= 0) || paid > full) return void (err.textContent = `Amount paid must be between S$0 and ${money(full)}.`);
    const btn = f.querySelector('button[type=submit]');
    busy = true; btn.disabled = true;
    try {
      const r = await api('create', { order: { ...d, items, paid } });
      orders.unshift(r.order);
      render(); openOrder(r.order.id);
      toast(`DG-${r.order.order_no} added`);
    } catch (x) { err.textContent = x.message; btn.disabled = false; }
    busy = false;
  });
  // closing a half-filled form asks first
  const keepForm = () => {
    const f = sheetFor && (sheetFor.type === 'new' ? $('#newForm') : sheetFor.type === 'edit' ? $('#editForm') : null);
    return !!f && 'dirty' in f.dataset && !confirm(sheetFor.type === 'new' ? 'Close without adding this order?' : 'Close without saving your changes?');
  };

  function showSheet() { const o = sheetFor && sheetFor.type === 'order' && orders.find(x => x.id === sheetFor.id); $('#sheetPrint').hidden = !o; $('#sheetEdit').hidden = !o || !canEdit(o); $('#sheet').hidden = false; document.body.style.overflow = 'hidden'; }
  function closeSheet() { $('#sheet').hidden = true; document.body.style.overflow = ''; sheetFor = null; }
  function reopenSheet() {
    if (!sheetFor || sheetFor.type === 'new' || sheetFor.type === 'edit') return;   // a form being filled in is never redrawn
    if (sheetFor.type === 'order') openOrder(sheetFor.id); else openCustomer(sheetFor.key);
  }
  addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#sheet').hidden && !keepForm()) closeSheet(); });

  /* ── moving an order ── */
  async function move(o, to, btn) {
    const quiet = btn && 'quiet' in btn.dataset;
    const inSheet = btn && btn.closest('#sheet');
    const box = inSheet ? $('#mailIt') : null;
    const done = isCollect(o) ? 'collected' : 'delivered';
    if (to === 'cancelled' && !confirm(`Cancel order DG-${o.order_no} for ${o.name}?\nRefund the payment in Stripe yourself.`)) return;
    let email = false;
    if (!quiet) {
      if (to === 'cancelled') email = confirm(`Email ${o.name} that DG-${o.order_no} is cancelled?`);
      else email = box ? box.checked : true;   // quick buttons on the board always email; the order panel has a tick box
    }
    if (to === 'delivered' && !confirm(`Mark DG-${o.order_no} as ${done}?${email ? `\n${o.name} gets a "${done}" email.` : ''}\nhello@dailyground.co is told too.`)) return;
    busy = true; if (btn) btn.disabled = true;
    try {
      const d = await api('move', { id: o.id, status: to, email });
      Object.assign(o, d.order);
      render(); reopenSheet();
      toast(`DG-${o.order_no} → ${label(to, o)}${email ? (d.emailed ? ' · customer emailed' : ' · email NOT sent') : ''}`, email && !d.emailed);
    } catch (err) { toast(err.message, true); if (btn) btn.disabled = false; }
    busy = false;
  }

  async function resend(btn) {
    const o = orders.find(x => x.id === btn.dataset.id); if (!o) return;
    if (!confirm(`Send this email to ${o.email} again?`)) return;
    btn.disabled = true;
    try {
      const d = await api('resend', { id: o.id, kind: btn.dataset.resend });
      Object.assign(o, d.order); reopenSheet();
      toast(d.emailed ? `Sent to ${o.email}` : `NOT sent: ${d.error || 'try again'}`, !d.emailed);
    } catch (err) { toast(err.message, true); btn.disabled = false; }
  }

  /* ── clicks ── */
  document.addEventListener('click', e => {
    const t = e.target;
    if (t.closest('[data-print]')) { if (fillPrint()) window.print(); return; }
    if (t.closest('[data-edit]')) { if (sheetFor && sheetFor.type === 'order') openEdit(sheetFor.id); return; }
    if (t.closest('[data-edit-back]')) return keepForm() ? undefined : openOrder(sheetFor.id);
    if (t.closest('[data-close]')) return keepForm() ? undefined : closeSheet();
    const mv = t.closest('[data-move]');
    if (mv) { e.stopPropagation(); const o = orders.find(x => x.id === mv.dataset.id); if (o) move(o, mv.dataset.move, mv); return; }
    const rs = t.closest('[data-resend]'); if (rs) return resend(rs);
    const od = t.closest('[data-order]'); if (od) return openOrder(od.dataset.order);
    const cu = t.closest('[data-customer]'); if (cu) return openCustomer(cu.dataset.customer);
    const m = t.closest('[data-mode]'); if (m) { ui.mode = m.dataset.mode; keepUi(); return render(); }
    const col = t.closest('[data-col]'); if (col) { ui.col = col.dataset.col; keepUi(); return render(); }
    const st = t.closest('[data-status]'); if (st) { ui.status = st.dataset.status; return render(); }
    const a = t.closest('[data-act]'); if (!a) return;
    if (a.dataset.act === 'refresh') load(true);
    if (a.dataset.act === 'add-order') openNew();
    if (a.dataset.act === 'signout') signOut();
    if (a.dataset.act === 'csv-orders') csv('daily-ground-orders', ['Order', 'Status', 'Type', 'Date', 'Preferred time', 'Name', 'Email', 'Phone', 'Address', 'Items', 'Subtotal', 'Delivery', 'Discount', 'Paid', 'Paid at', 'Notes'],
      orders.map(o => [`DG-${o.order_no}`, label(o.status, o), isCollect(o) ? 'Collection' : 'Delivery', o.delivery_date, slotOf(o), o.name, o.email, o.phone, addr(o), itemsShort(o), o.subtotal / 100, fee(o) / 100, (o.discount || 0) / 100, o.total / 100, fmtTime(o.paid_at), o.notes || '']));
    if (a.dataset.act === 'csv-customers') csv('daily-ground-customers', ['Name', 'Email', 'Phone', 'Orders', 'Spent', 'First order', 'Last order', 'Addresses'],
      customers().map(c => [c.name, c.email, c.phone, c.count, c.spent / 100, fmtTime(c.first), fmtTime(c.last), [...c.addresses].join(' | ')]));
  });

  function csv(name, head, rows) {
    const cell = v => { const s = String(v == null ? '' : v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const blob = new Blob(['﻿' + [head, ...rows].map(r => r.map(cell).join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${name}-${sgToday()}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // kitchen notes save when you leave the box
  document.addEventListener('focusout', async e => {
    const t = e.target; if (t.id !== 'staffNote') return;
    const o = orders.find(x => x.id === t.dataset.id);
    if (!o || (o.staff_notes || '') === t.value.trim()) return;
    try { const d = await api('note', { id: o.id, staff_notes: t.value.trim() }); o.staff_notes = d.order.staff_notes; toast('Note saved'); }
    catch (err) { toast(err.message, true); }
  });

  /* ── loading ── */
  async function load(say) {
    if (busy) return;
    try {
      const d = await api('list');
      const before = new Set(orders.map(o => o.id));
      const fresh = (d.orders || []).filter(o => !before.has(o.id) && o.status === 'new');
      const first = !orders.length;
      orders = d.orders || []; closed = d.closed || []; slots = d.slots || [];
      // keep what's being typed: don't redraw while a kitchen note has focus
      const typing = document.activeElement && document.activeElement.id === 'staffNote';
      if (!typing) { render(); if (sheetFor) reopenSheet(); }
      if (say) toast('Up to date');
      else if (!first && fresh.length) toast(`${fresh.length} new order${fresh.length > 1 ? 's' : ''}`);
    } catch (err) { if (session) toast(err.message, true); }
  }

  function start() {
    $('#login').hidden = true; $('#app').hidden = false;
    $('#who').textContent = session.email || '';
    go(location.hash.slice(1) || 'dashboard');
    load();
  }
  // new orders appear on their own every minute (not while typing)
  setInterval(() => {
    const a = document.activeElement;
    if (session && !$('#app').hidden && !document.hidden && !(a && (a.id === 'staffNote' || a.type === 'search'))) load();
  }, 60e3);

  session && session.access_token ? start() : showLogin();
})();

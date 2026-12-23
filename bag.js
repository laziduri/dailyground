/* Shared bag (cart) for every shop page.
   Products come from products.json. The bag is kept in this browser; checkout sends only product ids + quantities
   to /api/checkout, which looks the prices up again on the server and opens a Stripe checkout page.
   New Year offers (early bird, free delivery) are worked out here for display by deal(); the server decides what is charged.
   Pages use:  FSG.catalogue (promise of products.json), FSG.add(id, qty, { from: img }) (flies the photo into the bag; returns a promise for when it lands), FSG.money(cents), FSG.esc(text), FSG.open() */
window.FSG = (() => {
  const $ = s => document.querySelector(s);
  const money = c => `S$${(c / 100).toFixed(2)}`;
  const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const KEY = 'fsg-bag';
  let byId = {}, cart = {};
  try { cart = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { cart = {}; }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cart)); } catch { /* private mode: bag lasts this visit */ } };

  if (!$('#cart')) document.body.insertAdjacentHTML('beforeend', `
<div class="cart" id="cart" hidden>
  <aside class="cart-panel" role="dialog" aria-modal="true" aria-labelledby="cartTitle">
    <div class="cart-head">
      <h2 id="cartTitle">Your <em>Bag</em></h2>
      <button class="cart-close" id="cartClose" aria-label="Close bag">×</button>
    </div>
    <ul class="cart-list" id="cartList"></ul>
    <div class="cart-foot">
      <p class="cart-sub"><span>Subtotal</span><strong id="cartTotal">S$0.00</strong></p>
      <p class="cart-sub cart-deal" id="cartDeal" hidden><span id="cartDealName">Early bird</span><strong id="cartDealAmt"></strong></p>
      <p class="cart-hint" id="cartHint" hidden></p>
      <p class="cart-note">Delivery details and promo codes are entered at checkout. Payments are processed securely by Stripe.</p>
      <button class="btn btn-solid cart-go" id="cartCheckout" disabled>Checkout</button>
      <p class="cart-msg" id="cartMsg" role="alert"></p>
    </div>
  </aside>
</div>`);

  const bag = $('#bag'), drawer = $('#cart'), list = $('#cartList'), total = $('#cartTotal'), go = $('#cartCheckout'), msg = $('#cartMsg');
  // what can be bought: sold-out products stay in the bag only to be shown and removed, never counted or sent to checkout
  const lines = () => Object.entries(cart).filter(([id, q]) => byId[id] && !byId[id].soldOut && q > 0).map(([id, q]) => ({ ...byId[id], qty: q }));
  const soldOutLines = () => Object.entries(cart).filter(([id, q]) => byId[id] && byId[id].soldOut && q > 0).map(([id]) => byId[id]);

  /* New Year offers, from the numbers in products.json ("offers"). They count the New Year items in the bag at full price:
       early bird     a % off every New Year item once they add up to offers.earlyBird.min (until its last day, if one is set)
       free delivery  once they add up to offers.freeDelivery.min
     api/checkout.js does the same sums on the server and decides. Each item's saving is rounded to the cent per item,
     which is how it is charged.  →  { early, percent, freeDelivery, toEarly, toFree } (cents; to… = how much more is needed) */
  let offers = null;
  const deal = (ls = lines()) => {
    const o = offers, out = { early: 0, percent: 0, freeDelivery: false, toEarly: 0, toFree: 0 };
    if (!o) return out;
    const mine = ls.filter(l => l.id.startsWith(o.range));
    const base = mine.reduce((s, l) => s + l.price * l.qty, 0);
    if (!base) return out;
    const eb = o.earlyBird, today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);   // the date in Singapore
    if (eb && (!eb.until || today <= eb.until)) {
      out.percent = eb.percent;
      if (base >= eb.min) out.early = mine.reduce((s, l) => s + (l.price - Math.round(l.price * (100 - eb.percent) / 100)) * l.qty, 0);
      else out.toEarly = eb.min - base;
    }
    if (o.freeDelivery) { out.freeDelivery = base >= o.freeDelivery.min; if (!out.freeDelivery) out.toFree = o.freeDelivery.min - base; }
    return out;
  };
  // one line on what the next offer still needs, with that offer's round icon in front ('' when nothing is left);
  // delivery: false leaves out free delivery (self collection); done: true says so once delivery is free
  const DEAL_ICON = {
    tag: '<path d="M3.5 12.6V4.5a1 1 0 0 1 1-1h8.1a1 1 0 0 1 .7.3l7.4 7.4a1 1 0 0 1 0 1.4l-8.1 8.1a1 1 0 0 1-1.4 0l-7.4-7.4a1 1 0 0 1-.3-.7Z"/><circle cx="8" cy="8" r="1.4"/><path d="m10.2 15.4 5.2-5.2"/>',
    van: '<path d="M2.5 6.5h11v10h-11z"/><path d="M13.5 9.5h4.2l3.8 3.6v3.4h-8"/><circle cx="7" cy="17.5" r="1.9"/><circle cx="17.2" cy="17.5" r="1.9"/>',
  };
  const dealLine = (icon, text) => `<span class="deal-line"><i class="deal-ico"><svg viewBox="0 0 24 24" aria-hidden="true">${DEAL_ICON[icon]}</svg></i><span>${esc(text)}</span></span>`;
  const dealHint = (d, { delivery = true, done = false } = {}) =>
    d.toEarly ? dealLine('tag', `Early bird: add ${money(d.toEarly)} more for ${d.percent}% off.`)
      : delivery && d.toFree ? dealLine('van', `Add ${money(d.toFree)} more for free delivery.`)
        : done && delivery && d.freeDelivery ? dealLine('van', 'Delivery is free for this order.') : '';

  const paint = () => {
    const ls = lines(), n = ls.reduce((s, l) => s + l.qty, 0);
    if (bag) {
      const c = bag.querySelector('span'); if (c) c.textContent = n;
      bag.setAttribute('aria-label', `Shopping bag, ${n} item${n === 1 ? '' : 's'}`);
    }
    list.innerHTML = ls.length ? ls.map(l => `
      <li class="cart-line" data-id="${esc(l.id)}">
        <img src="${esc(l.img)}" alt="" width="72" height="72">
        <div class="cart-info"><h3>${esc(l.name)}</h3><span>${money(l.price)}</span>
          <div class="cart-qty" role="group" aria-label="Quantity of ${esc(l.name)}">
            <button data-d="-1" aria-label="One less">−</button><output>${l.qty}</output><button data-d="1" aria-label="One more">+</button>
          </div>
        </div>
        <button class="cart-remove" data-d="x" aria-label="Remove ${esc(l.name)}">Remove</button>
      </li>`).join('') + soldOutLines().map(l => `
      <li class="cart-line is-sold-out" data-id="${esc(l.id)}">
        <img src="${esc(l.img)}" alt="" width="72" height="72">
        <div class="cart-info"><h3>${esc(l.name)}</h3><span>Sold out, not included</span></div>
        <button class="cart-remove" data-d="x" aria-label="Remove ${esc(l.name)}">Remove</button>
      </li>`).join('') : (soldOutLines().length ? soldOutLines().map(l => `
      <li class="cart-line is-sold-out" data-id="${esc(l.id)}">
        <img src="${esc(l.img)}" alt="" width="72" height="72">
        <div class="cart-info"><h3>${esc(l.name)}</h3><span>Sold out, not included</span></div>
        <button class="cart-remove" data-d="x" aria-label="Remove ${esc(l.name)}">Remove</button>
      </li>`).join('') : '<li class="cart-empty">Your bag is empty.</li>');
    total.textContent = money(ls.reduce((s, l) => s + l.price * l.qty, 0));
    const d = deal(ls), hint = dealHint(d, { done: true });
    $('#cartDeal').hidden = !d.early;
    $('#cartDealName').textContent = `Early bird ${d.percent}% off`;
    $('#cartDealAmt').textContent = `−${money(d.early)}`;
    $('#cartHint').hidden = !hint; $('#cartHint').innerHTML = hint;
    go.disabled = !ls.length;
    document.dispatchEvent(new CustomEvent('fsg:bag', { detail: ls }));
  };
  const setQty = (id, q) => { if (q > 0) cart[id] = Math.min(q, 50); else delete cart[id]; save(); paint(); };
  const bump = () => { if (bag) { bag.classList.remove('is-bump'); void bag.offsetWidth; bag.classList.add('is-bump'); } };
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  /* the product photo flies from where it was tapped into the bag in the header, then the bag bumps.
     Resolves when it lands (at once if there is nothing to fly, or the visitor prefers less motion). */
  const fly = from => new Promise(done => {
    const src = from && (from.currentSrc || from.poster || from.src);
    const r = from && from.getBoundingClientRect(), t = bag && bag.getBoundingClientRect();
    if (!src || !r || !r.width || !t || !t.width || still.matches || !Element.prototype.animate) { bump(); return done(); }
    const size = Math.min(r.width, r.height, 260), img = new Image();
    img.src = src; img.alt = ''; img.className = 'fly-img';
    Object.assign(img.style, { left: `${r.left + (r.width - size) / 2}px`, top: `${r.top + (r.height - size) / 2}px`, width: `${size}px`, height: `${size}px` });
    document.body.appendChild(img);
    const dx = t.left + t.width / 2 - (r.left + r.width / 2), dy = t.top + t.height / 2 - (r.top + r.height / 2);
    const end = 26 / size, lift = Math.min(160, Math.abs(dx) * .25 + 60);   // up and over, like a toss
    const a = img.animate([
      { transform: 'translate(0,0) scale(1) rotate(0deg)', opacity: 1, borderRadius: '6px' },
      { transform: `translate(${dx * .45}px, ${dy * .45 - lift}px) scale(${(1 + end) / 2.2}) rotate(-8deg)`, opacity: 1, borderRadius: '30%', offset: .45 },
      { transform: `translate(${dx}px, ${dy}px) scale(${end}) rotate(12deg)`, opacity: .2, borderRadius: '50%' }
    ], { duration: 820, easing: 'cubic-bezier(.5,0,.4,1)', fill: 'forwards' });
    const finish = () => { img.remove(); bump(); done(); };
    a.onfinish = finish; a.oncancel = finish;
  });
  const add = (id, qty = 1, { from } = {}) => {
    if (byId[id] && byId[id].soldOut) return Promise.resolve();   // sold out: nothing goes in the bag
    setQty(id, (cart[id] || 0) + qty);
    return fly(from);
  };

  const open = () => { drawer.hidden = false; requestAnimationFrame(() => drawer.classList.add('is-open')); msg.textContent = ''; $('#cartClose').focus(); };
  const close = () => { drawer.classList.remove('is-open'); setTimeout(() => { drawer.hidden = true; }, 450); if (bag) bag.focus(); };
  if (bag) bag.addEventListener('click', open);
  $('#cartClose').addEventListener('click', close);
  drawer.addEventListener('click', e => { if (e.target === drawer) close(); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && !drawer.hidden) close(); });
  list.addEventListener('click', e => {
    const b = e.target.closest('button[data-d]'); if (!b) return;
    const id = b.closest('.cart-line').dataset.id;
    setQty(id, b.dataset.d === 'x' ? 0 : (cart[id] || 0) + +b.dataset.d);
  });

  // the checkout page takes name, number, email and address, then sends the customer to Stripe
  go.addEventListener('click', () => { if (lines().length) location.href = 'checkout'; });

  const catalogue = fetch('products.json').then(r => r.json()).then(d => {
    byId = Object.fromEntries(d.products.map(p => [p.id, p]));
    offers = d.offers || null;
    paint();
    return d;
  });

  /* one product card, used by every grid; the round bag button on a card adds one to the bag */
  const BAG_ICON = '<svg class="bagi" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l-1 13H6L5 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg><svg class="tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 10 17.5 19 7.5"/></svg>';
  const card = (p, { brand = false, size = false } = {}) => {   // size: the pack size (p.serves) under the name
    const href = `product?id=${encodeURIComponent(p.id)}`;
    return `
      <li class="shop-card${p.soldOut ? ' is-sold-out' : ''}">
        <a class="shop-stage" href="${href}"><img src="${esc(p.img)}" alt="${esc(p.name)}" width="480" height="480" loading="lazy"${/assets\/tart-/.test(p.img) ? ' class="is-spin"' : ''}>${p.soldOut ? '<span class="shop-sold">Sold out</span>' : ''}</a>
        ${brand && p.brand ? `<span class="shop-brand">${esc(p.brand)}</span>` : ''}
        <div class="shop-row"><h2><a href="${href}">${esc(p.name)}</a></h2><span class="shop-price">${money(p.price)}</span></div>
        ${size && p.serves ? `<span class="shop-size">${esc(p.serves)}</span>` : ''}
        <p>${esc(p.desc)}</p>
        ${p.soldOut ? '' : `<button class="shop-add" data-id="${esc(p.id)}" aria-label="Add ${esc(p.name)} to bag">${BAG_ICON}</button>`}
      </li>`;
  };
  document.addEventListener('click', e => {
    const b = e.target.closest('.shop-add[data-id]'); if (!b) return;
    add(b.dataset.id, 1, { from: b.closest('.shop-card')?.querySelector('.shop-stage img') });
    b.classList.add('is-added');
    setTimeout(() => b.classList.remove('is-added'), 1400);
  });

  /* scrolling turns things: round tarts (img.is-spin) rotate with the page, and 360° videos (video[data-spin]) turn faster */
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    let lastY = scrollY, queued = false;
    const turn = () => {
      queued = false;
      const y = scrollY, dy = y - lastY; lastY = y;
      document.documentElement.style.setProperty('--spin', (y * .22).toFixed(1));
      document.querySelectorAll('video[data-spin]').forEach(v => {
        if (!v.duration || v.seeking || !v.seekable.length || v.seekable.end(0) < v.duration - .1) return;   // cannot seek (no range support): leave it playing
        v.currentTime = (((v.currentTime + dy * .004) % v.duration) + v.duration) % v.duration;
      });
    };
    addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(turn); } }, { passive: true });
  }

  return { catalogue, add, open, money, esc, card, lines, setQty, deal, dealHint };
})();

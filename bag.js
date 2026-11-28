/* Shared bag (cart) for every shop page.
   Products come from products.json. The bag is kept in this browser; checkout sends only product ids + quantities
   to /api/checkout, which looks the prices up again on the server and opens a Stripe checkout page.
   Pages use:  FSG.catalogue (promise of products.json), FSG.add(id, qty), FSG.money(cents), FSG.esc(text), FSG.open() */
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
      <p class="cart-note">Delivery details and promo codes are entered at checkout. Payments are processed securely by Stripe.</p>
      <button class="btn btn-solid cart-go" id="cartCheckout" disabled>Checkout</button>
      <p class="cart-msg" id="cartMsg" role="alert"></p>
    </div>
  </aside>
</div>`);

  const bag = $('#bag'), drawer = $('#cart'), list = $('#cartList'), total = $('#cartTotal'), go = $('#cartCheckout'), msg = $('#cartMsg');
  const lines = () => Object.entries(cart).filter(([id, q]) => byId[id] && q > 0).map(([id, q]) => ({ ...byId[id], qty: q }));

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
      </li>`).join('') : '<li class="cart-empty">Your bag is empty.</li>';
    total.textContent = money(ls.reduce((s, l) => s + l.price * l.qty, 0));
    go.disabled = !ls.length;
  };
  const setQty = (id, q) => { if (q > 0) cart[id] = Math.min(q, 50); else delete cart[id]; save(); paint(); };
  const add = (id, qty = 1) => {
    setQty(id, (cart[id] || 0) + qty);
    if (bag) { bag.classList.remove('is-bump'); void bag.offsetWidth; bag.classList.add('is-bump'); }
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

  go.addEventListener('click', async () => {
    go.disabled = true; go.textContent = 'Opening checkout…'; msg.textContent = '';
    try {
      const r = await fetch('/api/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: lines().map(l => ({ id: l.id, qty: l.qty })) }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.url) throw new Error(data.error || 'Checkout is not available yet.');
      location.href = data.url;   // Stripe's secure checkout page
    } catch (err) {
      msg.textContent = err.message === 'Failed to fetch' ? 'Could not reach checkout. Please try again.' : err.message;
      go.disabled = false; go.textContent = 'Checkout';
    }
  });

  const catalogue = fetch('products.json').then(r => r.json()).then(d => {
    byId = Object.fromEntries(d.products.map(p => [p.id, p]));
    paint();
    return d;
  });

  /* one product card, used by every grid; the round bag button on a card adds one to the bag */
  const BAG_ICON = '<svg class="bagi" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l-1 13H6L5 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg><svg class="tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 10 17.5 19 7.5"/></svg>';
  const card = (p, { brand = false } = {}) => {
    const href = `product.html?id=${encodeURIComponent(p.id)}`;
    return `
      <li class="shop-card">
        <a class="shop-stage" href="${href}"><img src="${esc(p.img)}" alt="${esc(p.name)}" width="480" height="480" loading="lazy"${/assets\/tart-/.test(p.img) ? ' class="is-spin"' : ''}></a>
        ${brand && p.brand ? `<span class="shop-brand">${esc(p.brand)}</span>` : ''}
        <div class="shop-row"><h2><a href="${href}">${esc(p.name)}</a></h2><span class="shop-price">${money(p.price)}</span></div>
        <p>${esc(p.desc)}</p>
        <button class="shop-add" data-id="${esc(p.id)}" aria-label="Add ${esc(p.name)} to bag">${BAG_ICON}</button>
      </li>`;
  };
  document.addEventListener('click', e => {
    const b = e.target.closest('.shop-add[data-id]'); if (!b) return;
    add(b.dataset.id);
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

  return { catalogue, add, open, money, esc, card };
})();

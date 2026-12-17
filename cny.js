/* Chinese New Year page (/cny): a loader (the gold goat draws itself, then two red doors open), a hero that changes
   scene by itself (pineapple tarts and balls, butter cookies, HUAT Box, egg rolls), and the New Year shop grid.
   Product data and the bag come from bag.js (FSG). Works like christmas.js. */
(() => {
  const $ = s => document.querySelector(s);
  const { money, esc } = FSG;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const link = p => `product?id=${encodeURIComponent(p.id)}`;
  $('#year').textContent = new Date().getFullYear();

  /* ───────── hero: four scenes, switching by themselves; the lines below pick one ───────── */
  const hero = $('#hero'), scenes = [...hero.querySelectorAll('.ny-scene')], dots = [...$('#nyDots').children];
  const HOLD = [7500, 8500, 7500, 7500];
  let at = -1, timer = 0, held = false;
  const go = i => {
    at = (i + scenes.length) % scenes.length;
    scenes.forEach((s, k) => { s.classList.toggle('is-active', k === at); s.toggleAttribute('inert', k !== at); });
    dots.forEach((d, k) => { d.classList.toggle('is-active', k === at); d.setAttribute('aria-current', k === at); d.style.setProperty('--hold', `${HOLD[at]}ms`); });
    clearTimeout(timer);
    if (!reduced && !held) timer = setTimeout(() => go(at + 1), HOLD[at]);
  };
  const hold = on => {
    held = on; hero.classList.toggle('is-held', on); clearTimeout(timer);
    if (!on && !reduced && at >= 0) timer = setTimeout(() => go(at + 1), HOLD[at]);
  };
  dots.forEach((d, k) => d.addEventListener('click', () => go(k)));
  hero.addEventListener('focusin', () => hold(true));
  hero.addEventListener('focusout', () => hold(false));
  document.addEventListener('visibilitychange', () => hold(document.hidden));
  // phones: a sideways swipe changes scene
  let x0 = null;
  hero.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
  hero.addEventListener('touchend', e => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 50) go(at + (dx < 0 ? 1 : -1));
  });

  // the two offers above the shop say what products.json ("offers") says; an early bird past its last day is taken out
  const offersText = d => {
    const o = d.offers || {}, eb = o.earlyBird, fd = o.freeDelivery, list = $('#nsOffers');
    const sg = c => `S$${c % 100 ? (c / 100).toFixed(2) : c / 100}`;
    const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    const until = eb && eb.until ? new Date(eb.until + 'T12:00:00Z').toLocaleDateString('en-SG', { day: 'numeric', month: 'long', timeZone: 'UTC' }) : '';
    const early = !!eb && (!eb.until || today <= eb.until);
    const set = (key, on, title, text) => {
      const li = list.querySelector(`[data-offer="${key}"]`); li.hidden = !on;
      if (on) { li.querySelector('strong').textContent = title; li.querySelector('span').textContent = text; }
    };
    set('early', early, early && `Early Bird ${eb.percent}% Off`, early && `For orders above ${sg(eb.min)}${until ? `, until ${until}` : ''}.`);
    set('free', !!fd, 'Free Delivery', fd && `For orders above ${sg(fd.min)}.`);
    list.hidden = !early && !fd;
  };

  const fill = d => {
    offersText(d);
    const by = Object.fromEntries(d.products.map(p => [p.id, p]));
    hero.querySelectorAll('.ny-items').forEach(ul => {
      ul.innerHTML = ul.dataset.ids.split(' ').filter(id => by[id]).map(id => {
        const p = by[id];
        return `<li><a href="${link(p)}"><span>${esc(p.name)}</span><i>${money(p.price)}</i></a></li>`;
      }).join('');
    });
    const grid = $('#cnyGrid');
    grid.innerHTML = d.products.filter(p => p.id.startsWith('cny-')).map(p => FSG.card(p, { size: true })).join('');
    const io = new IntersectionObserver(entries => {
      const seen = entries.filter(e => e.isIntersecting).map(e => e.target).sort((a, b) => (a.offsetTop - b.offsetTop) || (a.offsetLeft - b.offsetLeft));
      seen.forEach((el, i) => { el.style.setProperty('--d', `${i * 110}ms`); el.classList.add('is-in'); io.unobserve(el); });
    }, { threshold: .12 });
    [...grid.children].forEach(c => io.observe(c));
  };
  const ready = FSG.catalogue.then(fill);
  const startHero = () => ready.then(() => go(0));

  /* ───────── loader: shown on a fresh visit, skipped when coming back from another page of the shop ───────── */
  const nl = $('#nl');
  // a reload or a visit from elsewhere plays it; coming back from a product page or the checkout does not
  let fromShop = false;
  try {
    const nav = (performance.getEntriesByType('navigation')[0] || {}).type;
    fromShop = nav === 'back_forward' || (nav !== 'reload' && !!document.referrer && new URL(document.referrer).host === location.host);
  } catch { fromShop = false; }
  if (!nl || reduced || fromShop || /[?&]noloader\b/.test(location.search)) { if (nl) nl.remove(); startHero(); return; }
  document.body.classList.add('is-loading');
  requestAnimationFrame(() => requestAnimationFrame(() => nl.classList.add('is-in')));
  const open = () => {
    nl.classList.add('is-open');
    document.body.classList.remove('is-loading');
    startHero();
    setTimeout(() => nl.remove(), 1500);
  };
  const loaded = new Promise(r => document.readyState === 'complete' ? r() : addEventListener('load', r, { once: true }));
  const minTime = new Promise(r => setTimeout(r, 3000));
  const maxTime = new Promise(r => setTimeout(r, 6500));
  Promise.race([Promise.all([loaded, minTime, ready]), maxTime]).then(open);
})();

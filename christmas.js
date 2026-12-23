/* Christmas specials page: preloader (snow settling on the logo, then the screen is eaten from the bottom up),
   a hero that keeps switching between four photographs (tarts, logs, cookies, feast box), and the Christmas shop grid.
   Product data and the bag come from bag.js (FSG). */
(() => {
  const $ = s => document.querySelector(s);
  const { money, esc } = FSG;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const link = p => `product?id=${encodeURIComponent(p.id)}`;

  const snow = window.xmasSnow;   // snow.js

  /* ───────── hero: three scenes, switching ───────── */
  const scenes = [...document.querySelectorAll('.xh-scene')], dots = [...document.querySelectorAll('#heroDots button')];
  const HOLD = [7500, 8500, 8500, 9000];
  let at = -1, timer = 0, held = false;
  const go = i => {
    at = (i + scenes.length) % scenes.length;
    scenes.forEach((s, k) => s.classList.toggle('is-active', k === at));
    dots.forEach((d, k) => { d.classList.toggle('is-active', k === at); d.style.setProperty('--hold', `${HOLD[at]}ms`); });
    clearTimeout(timer);
    if (!reduced && !held) timer = setTimeout(() => go(at + 1), HOLD[at]);
  };
  const hero = $('#hero');
  const hold = on => { held = on; hero.classList.toggle('is-held', on); clearTimeout(timer); if (!on && !reduced && at >= 0) timer = setTimeout(() => go(at + 1), HOLD[at]); };
  hero.addEventListener('focusin', () => hold(true));
  hero.addEventListener('focusout', () => hold(false));
  document.addEventListener('visibilitychange', () => hold(document.hidden));

  // the New Year banner's offer line follows products.json ("offers"); it goes once the early bird has ended
  const newYearOffer = d => {
    const el = $('#xnyOffer'), eb = (d.offers || {}).earlyBird; if (!el) return;
    const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    if (!eb || (eb.until && today > eb.until)) return el.remove();
    const until = eb.until ? new Date(eb.until + 'T12:00:00Z').toLocaleDateString('en-SG', { day: 'numeric', month: 'long', timeZone: 'UTC' }) : '';
    el.textContent = `Early bird ${eb.percent}% off orders above S$${eb.min % 100 ? (eb.min / 100).toFixed(2) : eb.min / 100}${until ? `, until ${until}` : ''}.`;
  };

  const fill = d => {
    newYearOffer(d);
    const by = Object.fromEntries(d.products.map(p => [p.id, p]));
    const xmas = d.products.filter(p => p.id.startsWith('xmas-'));

    const items = ids => ids.map(id => {
      const p = by[id];
      return `<li><a href="${link(p)}"><span>${esc(p.name)}</span><i>${p.soldOut ? 'Sold out' : money(p.price)}</i></a></li>`;
    }).join('');
    $('#heroTarts').innerHTML = items(['xmas-apple-cinnamon-tart', 'xmas-chocolate-hazelnut-tart', 'xmas-yuzu-lemon-tart']);
    $('#heroLogs').innerHTML = items(['xmas-hazelnut-chocolate-log', 'xmas-mini-log']);
    $('#heroCookies').innerHTML = items(['xmas-hazelnut-butter-cookies', 'xmas-jasmine-butter-cookies', 'xmas-earl-grey-butter-cookies', 'xmas-sea-salt-espresso-chocolate-cookies']);

    const f = by['xmas-feast-box'];
    $('#heroFeast').innerHTML = `
      <img class="xh-brand xh-brand-dg" src="assets/xmas/logo-dg-white.webp" alt="Daily Ground" width="900" height="866">
      <p class="xh-eye">Daily Ground, ${esc(f.serves.toLowerCase())}</p>
      <h2 class="xh-title">Christmas<br>Feast Box</h2>
      <ul class="xh-items">
        <li><a href="${link(f)}"><span>${esc(f.name)}</span><i>${f.soldOut ? 'Sold out' : money(f.price)}</i></a></li>
        ${['xmas-bbq-pork-ribs', 'xmas-beef-lasagne'].map(id => `<li><a href="${link(by[id])}"><span>${esc(by[id].name)}</span><i>${by[id].soldOut ? 'Sold out' : money(by[id].price)}</i></a></li>`).join('')}
      </ul>
      <div class="xf-cta">
        <a class="xh-more" href="${link(f)}">Order the feast <span class="arrow" aria-hidden="true"></span></a>
      </div>`;

    const grid = $('#xmasGrid');
    grid.innerHTML = xmas.map(p => FSG.card(p, { brand: true })).join('');
    const io = new IntersectionObserver(entries => {
      const seen = entries.filter(e => e.isIntersecting).map(e => e.target).sort((a, b) => (a.offsetTop - b.offsetTop) || (a.offsetLeft - b.offsetLeft));
      seen.forEach((el, i) => { el.style.setProperty('--d', `${i * 110}ms`); el.classList.add('is-in'); io.unobserve(el); });
    }, { threshold: .12 });
    [...grid.children].forEach(c => io.observe(c));
  };
  const ready = FSG.catalogue.then(fill);

  const startHero = () => ready.then(() => go(0));

  /* ───────── preloader ───────── */
  const xl = $('#xl'), fromProduct = /\/product(\.html)?(\?|$)/.test(document.referrer);
  if (!xl || reduced || fromProduct) { if (xl) xl.remove(); startHero(); }
  else {
    document.body.classList.add('is-loading');
    const logo = $('#xlLogo');
    // the logo's pixels, read once it is on screen, so flakes can settle on it
    let mask = null;
    const readMask = () => {
      const r = logo.getBoundingClientRect(), w = Math.round(r.width), h = Math.round(r.height);
      if (!w || !h || !logo.naturalWidth) return;
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d'); x.drawImage(logo, 0, 0, w, h);
      const px = x.getImageData(0, 0, w, h).data, a = new Uint8Array(w * h);
      for (let i = 0; i < a.length; i++) a[i] = px[i * 4 + 3];
      mask = { x: r.left, y: r.top, w, h, a };
    };
    setTimeout(() => xl.classList.add('is-in'), 30);
    if (logo.complete) readMask(); else logo.addEventListener('load', readMask, { once: true });
    const loaderSnow = snow($('#xlSnow'), { density: 1.25, mask: () => mask });
    loaderSnow.start();
    addEventListener('resize', readMask);

    /* the bite: the black screen is nibbled away in scallops, row after row from the bottom up.
       `edge[i]` is how far down the screen is still covered at each x; every bite pulls a circle's worth of it up. */
    const eat = () => {
      const W = innerWidth, H = innerHeight, step = 6, n = Math.ceil(W / step) + 1;
      const edge = new Float32Array(n).fill(H);
      const r = Math.max(70, Math.min(150, Math.min(W, H) * .17));
      const bites = [];
      for (let row = 0, cy = H + r * .35; cy + r > -r * .2; row++, cy -= r * .92) {
        const xs = []; for (let cx = (row % 2 ? r * .2 : r * .9) - r; cx < W + r; cx += r * 1.45) xs.push(cx + (Math.random() - .5) * r * .3);
        if (row % 2) xs.reverse();
        xs.forEach(cx => bites.push([cx, cy + (Math.random() - .5) * r * .25, r * (.85 + Math.random() * .3)]));
      }
      const total = bites.length; let k = 0, heroOn = false;
      const draw = () => {
        let pts = `0px 0px, ${W}px 0px`;
        for (let i = n - 1; i >= 0; i--) pts += `, ${Math.min(W, i * step)}px ${Math.max(0, edge[i]).toFixed(1)}px`;
        xl.style.clipPath = `polygon(${pts})`;
      };
      const bite = () => {
        for (let b = 0; b < 2 && k < total; b++, k++) {
          const [cx, cy, br] = bites[k];
          const i0 = Math.max(0, Math.floor((cx - br) / step)), i1 = Math.min(n - 1, Math.ceil((cx + br) / step));
          for (let i = i0; i <= i1; i++) { const dx = i * step - cx, top = cy - Math.sqrt(Math.max(0, br * br - dx * dx)); if (top < edge[i]) edge[i] = top; }
        }
        draw();
        if (!heroOn && k > total * .55) { heroOn = true; document.body.classList.remove('is-loading'); startHero(); }
        if (k < total) setTimeout(bite, 34);
        else { loaderSnow.destroy(); removeEventListener('resize', readMask); xl.remove(); }
      };
      bite();
    };
    const loaded = new Promise(r => document.readyState === 'complete' ? r() : addEventListener('load', r, { once: true }));
    const minTime = new Promise(r => setTimeout(r, 5000));
    const maxTime = new Promise(r => setTimeout(r, 8000));
    Promise.race([Promise.all([loaded, minTime, ready]), maxTime]).then(eat);
  }
  $('#year').textContent = new Date().getFullYear();
})();

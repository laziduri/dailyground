/* Christmas specials page: preloader (snow settling on the logo, then the screen is eaten from the bottom up),
   a hero that keeps switching between three photographs (tarts, logs, feast box), and the Christmas shop grid.
   Product data and the bag come from bag.js (FSG). */
(() => {
  const $ = s => document.querySelector(s);
  const { money, esc } = FSG;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const link = p => `product.html?id=${encodeURIComponent(p.id)}`;

  /* ───────── snow ─────────
     Flakes drift down a canvas. With a `mask` (the logo's pixels) some flakes land on its top edges and pile up. */
  const snow = (canvas, { density = 1, mask = null } = {}) => {
    const ctx = canvas.getContext('2d'), dpr = Math.min(devicePixelRatio || 1, 2);
    let W = 0, H = 0, flakes = [], raf = 0, last = 0, pile = null, pctx = null, heaps = new Map(), getMask = mask;
    const fit = () => {
      W = canvas.clientWidth; H = canvas.clientHeight;
      if (!W || !H) return;   // not laid out yet (hidden tab): the resize watcher below tries again
      canvas.width = W * dpr; canvas.height = H * dpr;
      const n = Math.round(Math.min(240, (W * H) / 9000) * density);
      flakes = [...Array(n)].map(() => spawn(true));
      if (getMask) { pile = document.createElement('canvas'); pile.width = canvas.width; pile.height = canvas.height; pctx = pile.getContext('2d'); heaps = new Map(); }
    };
    const spawn = anywhere => {
      const r = .8 + Math.random() * 2.4;
      return { x: Math.random() * W, y: anywhere ? Math.random() * H : -8, r, vy: 22 + r * 16 + Math.random() * 14, ph: Math.random() * 6.28, sw: 8 + Math.random() * 22, a: .35 + Math.random() * .6 };
    };
    const solid = (m, x, y) => {
      const mx = Math.round(x - m.x), my = Math.round(y - m.y);
      return mx >= 0 && my >= 0 && mx < m.w && my < m.h && m.a[my * m.w + mx] > 110;
    };
    const frame = t => {
      const dt = Math.min(.05, (t - last) / 1000 || .016); last = t;
      const m = getMask && getMask();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      if (pile && pile.width) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(pile, 0, 0); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
      ctx.fillStyle = '#fff';
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.y += f.vy * dt; f.ph += dt * .9;
        const x = f.x + Math.sin(f.ph) * f.sw;
        // landing: logo ink just below the flake, clear air at the flake → it has reached a top edge
        if (m && pctx && solid(m, x, f.y + f.r + 1) && !solid(m, x, f.y - 1) && Math.random() < .55) {
          const key = Math.round(x / 3) * 4096 + Math.round(f.y / 8), h = heaps.get(key) || 0;
          if (h < 5) {
            heaps.set(key, h + 1);
            pctx.setTransform(dpr, 0, 0, dpr, 0, 0); pctx.fillStyle = 'rgba(255,255,255,.95)';
            pctx.beginPath(); pctx.arc(x, f.y + f.r - h * .9, f.r * 1.05, 0, 6.3); pctx.fill();
            flakes[i] = spawn(false); continue;
          }
        }
        if (f.y > H + 8) { flakes[i] = spawn(false); continue; }
        ctx.globalAlpha = f.a; ctx.beginPath(); ctx.arc(x, f.y, f.r, 0, 6.3); ctx.fill();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    };
    fit();
    const ro = new ResizeObserver(() => { if (canvas.clientWidth !== W || canvas.clientHeight !== H) fit(); });
    ro.observe(canvas);
    return {
      start() { if (!raf && !reduced) raf = requestAnimationFrame(frame); },
      stop() { cancelAnimationFrame(raf); raf = 0; },
      destroy() { this.stop(); ro.disconnect(); },
    };
  };

  /* ───────── hero: three scenes, switching ───────── */
  const scenes = [...document.querySelectorAll('.xh-scene')], dots = [...document.querySelectorAll('#heroDots button')];
  const HOLD = [7500, 8500, 9000];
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

  const fill = d => {
    const by = Object.fromEntries(d.products.map(p => [p.id, p]));
    const xmas = d.products.filter(p => p.id.startsWith('xmas-'));

    const items = ids => ids.map(id => {
      const p = by[id];
      return `<li><a href="${link(p)}"><span>${esc(p.name)}</span><i>${money(p.price)}</i></a></li>`;
    }).join('');
    $('#heroTarts').innerHTML = items(['xmas-apple-cinnamon-tart', 'xmas-chocolate-hazelnut-tart', 'xmas-yuzu-lemon-tart']);
    $('#heroLogs').innerHTML = items(['xmas-hazelnut-chocolate-log', 'xmas-mini-log']);

    const f = by['xmas-feast-box'];
    $('#heroFeast').innerHTML = `
      <p class="xh-eye">Daily Ground, ${esc(f.serves.toLowerCase())}</p>
      <h2 class="xh-title">Christmas<br>Feast Box</h2>
      <ul class="xh-items">
        <li><a href="${link(f)}"><span>${esc(f.name)}</span><i>${money(f.price)}</i></a></li>
        ${['xmas-bbq-pork-ribs', 'xmas-beef-lasagne'].map(id => `<li><a href="${link(by[id])}"><span>${esc(by[id].name)}</span><i>${money(by[id].price)}</i></a></li>`).join('')}
      </ul>
      <div class="xf-cta">
        <a class="xh-more" href="${link(f)}">Order the feast <span class="arrow" aria-hidden="true"></span></a>
        <span class="xf-promo">${esc(f.promo)}</span>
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

  const heroSnow = snow($('#heroSnow'), { density: .22 });
  new IntersectionObserver(([e]) => e.isIntersecting ? heroSnow.start() : heroSnow.stop()).observe(hero);
  const startHero = () => ready.then(() => go(0));

  /* ───────── preloader ───────── */
  const xl = $('#xl'), fromProduct = /product\.html/.test(document.referrer);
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
    const minTime = new Promise(r => setTimeout(r, 4200));
    const maxTime = new Promise(r => setTimeout(r, 7000));
    Promise.race([Promise.all([loaded, minTime, ready]), maxTime]).then(eat);
  }
  $('#year').textContent = new Date().getFullYear();
})();

/* Snow for the Christmas pages.
   window.xmasSnow(canvas, { density, mask }) drives one canvas of falling flakes (used by the preloader, where flakes settle on the logo).
   On load it also starts a light, always-on snowfall fixed behind the page content: it shows through the black background
   but sits underneath photographs, product images and the header, so it never falls across a picture. */
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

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

  window.xmasSnow = snow;

  if (!reduced && document.body.classList.contains('xmas-page') && !document.body.classList.contains('cny-page')) {
    const c = document.createElement('canvas');
    c.className = 'x-bgsnow'; c.setAttribute('aria-hidden', 'true');
    document.body.prepend(c);
    const bg = snow(c, { density: .4 });
    bg.start();
    document.addEventListener('visibilitychange', () => document.hidden ? bg.stop() : bg.start());
  }
})();

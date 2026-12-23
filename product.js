/* Product page: product?id=<product id>. Shows one product from products.json with a quantity picker,
   Add to bag, and a row of other products to go with it. The bag and checkout live in bag.js (FSG). */
(() => {
  const $ = s => document.querySelector(s);
  const { money, esc } = FSG;
  const main = $('#product'), id = new URLSearchParams(location.search).get('id');
  $('#year').textContent = new Date().getFullYear();

  FSG.catalogue.then(d => {
    const p = d.products.find(x => x.id === id);
    if (!p) {
      main.innerHTML = `<section class="pd-none"><h1>We couldn’t find that <em>bake</em></h1>
        <a class="btn btn-line" href="/christmas#shop">Back to the shop <span class="arrow" aria-hidden="true"></span></a></section>`;
      return;
    }
    const xmas = p.id.startsWith('xmas-'), cny = p.id.startsWith('cny-');
    document.title = `${p.name} — ${p.brand || 'Food Scientist Group'}`;

    // what to show: a 360° video first (logs), then photos
    const media = [];
    if (p.video) media.push({ video: p.video, img: p.wide || p.img });
    (p.gallery || [p.img]).forEach(g => media.push({ img: g }));
    const cutout = src => /assets\/(tart-|shop\/)/.test(src);   // transparent cut-outs sit smaller, with a shadow
    const show = m => m.video
      ? `<video src="${esc(m.video)}" poster="${esc(m.img)}" muted loop playsinline autoplay data-spin aria-label="${esc(p.name)} turning"></video>`
      : `<img src="${esc(m.img)}" alt="${esc(p.name)}"${cutout(m.img) ? ' class="is-cutout is-spin"' : ''}>`;

    // go-withs: Christmas items recommend the rest of the Christmas range (a different kind first), bakes recommend their category
    const pool = d.products.filter(x => x.id !== p.id && (xmas ? x.id.startsWith('xmas-') : x.cat === p.cat && !x.id.startsWith('xmas-')));
    const more = xmas || cny ? [...pool.filter(x => x.kind !== p.kind), ...pool.filter(x => x.kind === p.kind)].slice(0, 4) : pool.slice(0, 4);
    const back = xmas ? ['/christmas#shop', 'Christmas specials'] : cny ? ['/cny#shop', 'New Year shop'] : ['/christmas#shop', 'Shop all'];

    main.innerHTML = `
      <section class="pd">
        <a class="text-link pd-back" href="${back[0]}"><span class="arrow" aria-hidden="true"></span> ${back[1]}</a>
        <div class="pd-media">
          <div class="pd-main" id="pdMain">${show(media[0])}</div>
          ${media.length > 1 ? `<div class="pd-thumbs" id="pdThumbs">${media.map((m, i) => `<button data-i="${i}" aria-pressed="${i === 0}" aria-label="View ${i + 1} of ${media.length}"${m.video ? ' class="is-video"' : ''}><img src="${esc(m.img)}" alt=""></button>`).join('')}</div>` : ''}
        </div>
        <div class="pd-info">
          <p class="eyebrow gold">${esc(p.brand || d.categories[p.cat] || '')}</p>
          <h1>${esc(p.name)}</h1>
          <p class="pd-price"><i>${esc(p.serves || 'Price')}</i> <span>${money(p.price)}</span></p>
          <p class="pd-desc">${esc(p.desc)}</p>
          ${p.includes ? `<ul class="xf-list">${p.includes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
          ${p.soldOut ? `<div class="pd-buy"><button class="btn btn-solid" disabled>Sold out</button></div>` : `<div class="pd-buy">
            <div class="cart-qty" role="group" aria-label="Quantity">
              <button id="qLess" aria-label="One less">−</button><output id="qNum">1</output><button id="qMore" aria-label="One more">+</button>
            </div>
            <button class="btn btn-solid" id="pdAdd">Add to bag · <span id="pdSum">${money(p.price)}</span></button>
          </div>`}
          <p class="pd-fine">Delivery details are entered at checkout. Payments are processed securely by Stripe.</p>
        </div>
      </section>
      ${more.length ? `<section class="pd-more">
        <h2>Goes well <em>with</em></h2>
        <ul class="shop-grid xs-grid">${more.map(x => FSG.card(x, { brand: xmas, size: cny })).join('')}</ul>
      </section>` : ''}`;
    main.querySelectorAll('.shop-card').forEach((c, i) => { c.style.setProperty('--d', `${i * 110}ms`); requestAnimationFrame(() => c.classList.add('is-in')); });

    let q = 1;
    if (!p.soldOut) {
    const setQ = n => { q = Math.max(1, Math.min(50, n)); $('#qNum').textContent = q; $('#pdSum').textContent = money(p.price * q); };
    $('#qLess').addEventListener('click', () => setQ(q - 1));
    $('#qMore').addEventListener('click', () => setQ(q + 1));
    $('#pdAdd').addEventListener('click', () => { FSG.add(p.id, q, { from: $('#pdMain img, #pdMain video') }).then(FSG.open); });
    }

    const thumbs = $('#pdThumbs');
    if (thumbs) thumbs.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      $('#pdMain').innerHTML = show(media[+b.dataset.i]);
      [...thumbs.children].forEach(x => x.setAttribute('aria-pressed', x === b));
    });
  });
})();

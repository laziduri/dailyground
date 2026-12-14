/* The shared shop pages (product, checkout, thanks) take the Chinese New Year look when the visitor is shopping the
   New Year range: a cny- product page, a bag holding only New Year items, or a thank-you page after such a checkout.
   Loaded first thing in <body>, before snow.js, which stays off on the New Year look. Links back to /christmas
   become links back to /cny. */
(() => {
  const id = new URLSearchParams(location.search).get('id');
  let bag = {};
  try { bag = JSON.parse(localStorage.getItem('fsg-bag')) || {}; } catch { bag = {}; }
  const ids = Object.keys(bag).filter(k => bag[k] > 0);
  let cny = false;
  if (id) cny = id.startsWith('cny-');                                  // product page
  else if (ids.length) cny = ids.every(k => k.startsWith('cny-'));      // checkout: only New Year items in the bag
  else try { cny = localStorage.getItem('fsg-season') === 'cny'; } catch { cny = false; }   // thanks page, empty bag
  if (!id) try { localStorage.setItem('fsg-season', cny ? 'cny' : 'xmas'); } catch { /* private mode */ }
  if (!cny) return;
  document.body.classList.add('cny-page');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = '#5a0f12';
  const relink = () => document.querySelectorAll('a[href^="/christmas"]').forEach(a => {
    a.setAttribute('href', a.getAttribute('href').replace('/christmas', '/cny'));
    if (a.classList.contains('xd-logo')) a.setAttribute('aria-label', 'Food Scientist Group, Chinese New Year');
  });
  relink();
  document.addEventListener('DOMContentLoaded', relink);
})();

# Daily Ground Christmas Specials

Stand-alone Christmas shop: `index.html` (specials page), `product.html` (product pages), a bag, and Stripe Checkout through `api/checkout.js`.

This folder is generated from `../site` by `python3 build_christmas.py`. Edit the pages there and rebuild, or the next build will overwrite changes made here.

## Hosting (Vercel)
Import this repository in Vercel with no framework and no build command. Then add under Settings → Environment Variables:

- `STRIPE_SECRET_KEY`: a Stripe **restricted** key with "Checkout Sessions: Write". Never commit a key to this repository.
- `SITE_URL` (optional): the live address, for example `https://christmas.example.com`.

Products and prices live in `products.json` (prices in cents). Checkout always uses those prices.

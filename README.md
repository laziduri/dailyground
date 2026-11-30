# Daily Ground Christmas Specials

Stand-alone Christmas shop with ordering:

- `index.html` specials page, `product.html` product pages, a bag
- `checkout.html` takes name, mobile, email, delivery address and date, then opens Stripe to pay
- `thanks.html` shows the order number after payment
- `orders.html` staff board: New → Preparing → Out for delivery → Delivered, with emails at each step

Server code (Vercel functions): `api/checkout.js`, `api/confirm.js`, `api/stripe-webhook.js`, `api/admin.js`, shared code in `api/_lib/backend.js`.
Database setup: `supabase/schema.sql`.

This folder is generated from `../site` by `python3 build_christmas.py`. Edit the pages there and rebuild.

## Environment variables (Vercel > Settings > Environment Variables)
Never commit a key to this repository.

| Name | Value |
|---|---|
| `STRIPE_SECRET_KEY` | Stripe secret key (or a restricted key with Checkout Sessions: Write and Products: Write) |
| `SUPABASE_URL` | `https://xxxx.supabase.co` |
| `SUPABASE_SECRET_KEY` | `sb_secret_...` (or `SUPABASE_SERVICE_ROLE_KEY`) |
| `SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` (or `SUPABASE_ANON_KEY`) |
| `RESEND_API_KEY` | `re_...` (after dailyground.co is verified in Resend) |
| `MAIL_FROM` (optional) | default `Daily Ground <orders@dailyground.co>` |
| `NOTIFY_EMAIL` (optional) | default `hello@dailyground.co` |

Without the Supabase variables, checkout still works: the customer's details travel with the Stripe payment, but
no order is saved and no emails go out.

## Stripe webhook
Stripe > Developers > Webhooks > Add destination: `https://<site>/api/stripe-webhook`, events
`checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`.
No signing secret is needed: the function reads every session back from Stripe before changing anything.

Products and prices live in `products.json` (prices in cents). Checkout always uses those prices.

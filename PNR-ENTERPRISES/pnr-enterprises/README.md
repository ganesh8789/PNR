# PNR ENTERPRISES

Retail and wholesale grocery store with customer login, a separate admin portal, and a PostgreSQL backend. The current deployment configuration uses a free Render web service with Supabase Free Postgres.

## Run it locally

You need Node.js 20 or newer and a PostgreSQL database. Create a Supabase project, open **Connect**, choose **Session pooler**, and use that connection string as `DATABASE_URL`. Render's network is IPv4-only, so the Supabase Free direct connection (IPv6) will not work there. Keep the connection string private; store it in Render's Environment settings for deployment or in a local `.env` file for development:

```bash
npm ci
npm run create-admin -- you@yourmail.com "Your Name"
npm start
```

Open http://localhost:3000. The app creates its tables and adds 38 starter products on first start. Customer accounts and orders are stored in Postgres.

## Security

| Area | How |
|---|---|
| Passwords | Hashed with scrypt and a random salt per password. Plain passwords are never stored or logged. |
| Sessions | Random 256-bit token in an HttpOnly, SameSite=Strict cookie (Secure on HTTPS). Only a hash of the token is stored. Customers stay signed in 7 days, admins 8 hours. |
| Separate roles | Customers use `/api/auth/login`; admins use `/api/auth/admin-login`. Admin routes enforce the role on the server. |
| Brute force | Five wrong passwords lock an account for 15 minutes. Per-IP limits apply too (8 admin tries, 20 customer tries per 15 minutes). |
| Prices and stock | The server calculates prices, fees and stock changes. Order creation and stock deduction use a Postgres transaction. |
| Forged requests | SameSite cookies, Origin checks and JSON-only rules protect data-changing requests. |
| Audit log | Sign-ins, failures, lockouts, password changes, orders and admin edits are logged with request time and IP. |
| Browser protections | Content-Security-Policy, HSTS, no framing and no MIME sniffing (Helmet). |

## Deploy without a paid plan

The checked-in `render.yaml` configures the app to run from this directory on Render Free and sets `DATABASE_URL` as a secret value to add during service setup. In Supabase, open **Connect → Session pooler** and copy the URI into Render's `DATABASE_URL` field. Do not use the direct connection string on Render's IPv4-only network.

Render Free services sleep after inactivity and can take about a minute to start. Supabase Free projects can pause after a week of low database activity and do not include automatic database backups. Export important data regularly.

To create an admin account, run `npm run create-admin` with `DATABASE_URL` set to the Supabase connection string. Admin passwords must be at least 12 characters.

## Backups

`npm run backup` uses `pg_dump` from the PostgreSQL client tools and saves a custom-format dump locally. Set `DATABASE_URL` and optionally `BACKUP_DIR`. It can use the Supabase session-pooler URI. Keep copies outside the server. Supabase Free does not provide automatic backups.

## Day to day

- **Forgot the admin password:** `npm run create-admin -- you@yourmail.com --reset`
- **Wholesale for businesses only:** set `WHOLESALE_BUSINESS_ONLY=true`.
- **Fees and minimums:** edit `pricing` in `server/config.js` (amounts are in paise; 100 paise = ₹1).

## Not included yet

- **Online payment.** Orders accept UPI/cash on delivery or bank transfer.
- **Password reset by email or SMS.** The owner resets an admin password with the command above; customers can change their password while logged in.
- **Phone verification (OTP).** Phone numbers are accepted as IDs but not verified.

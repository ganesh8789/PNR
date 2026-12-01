# PNR ENTERPRISES

Retail and wholesale grocery store with a real backend: customer login, a separate admin login, a SQLite database, and an admin dashboard.

## Run it on your computer

You need Node.js 20 or newer (nodejs.org).

```bash
npm install
npm run create-admin -- you@yourmail.com "Your Name"   # asks for a password (12+ characters)
npm start
```

Open http://localhost:3000. Customers sign up on the site. You log in through **Login → Admin**.

The database is created at `data/pnr.db` on first start, with 38 starter products. Edit or remove them from the dashboard.

## What is secured

| Area | How |
|---|---|
| Passwords | Hashed with scrypt and a random salt per password. Plain passwords are never stored or logged. |
| Sessions | Random 256-bit token in an HttpOnly, SameSite=Strict cookie (Secure on HTTPS). Only a hash of the token is stored, so a copy of the database cannot be used to log in. Customers stay signed in 7 days, admins 8 hours. |
| Two separate doors | Customers use `/api/auth/login`, admins use `/api/auth/admin-login`. An admin account cannot log in as a customer and the reverse. |
| Brute force | 5 wrong passwords lock that account for 15 minutes. Per-device limits apply too (8 admin tries, 20 customer tries per 15 minutes). Wrong ID and wrong password give the same message and take the same time. |
| Admin routes | Every `/api/admin/*` route checks the admin role on the server. Hiding a button is not what protects them. |
| Prices and stock | The server looks up every price, delivery fee and stock level itself. The browser only sends product IDs and quantities, so editing the page cannot change what you are charged. Stock is deducted in one transaction, so two buyers cannot take the last item. |
| Forged requests | SameSite cookies, an Origin check and a JSON-only rule on every change. |
| Injection | All database queries are parameterised. All input is validated. The page escapes everything it displays. |
| Browser protections | Content-Security-Policy, HSTS, no framing, no MIME sniffing (helmet). |
| Audit log | Sign-ins, failed attempts, lockouts, password changes, orders, price and stock edits, with time and device IP. Shown under **Dashboard → Activity**. |
| Passwords changes | Changing a password signs out every other device. |
| Products | "Remove" hides a product but keeps old orders readable. |

## Put it online

The site must run on **HTTPS**, and the database needs a disk that is not wiped on restart.

Any host that runs Node works (Render, Railway, Fly.io, a VPS). Set these environment variables:

```
NODE_ENV=production
TRUST_PROXY=1
FORCE_HTTPS=true
DB_PATH=/var/data/pnr.db        # a persistent disk
```

Then run `npm install`, `npm run create-admin` once on the server (you can set `ADMIN_EMAIL` and `ADMIN_PASSWORD` for that one command), and `npm start`.

**Back up the database.** Run `npm run backup` (saves to `backups/`, keeps the latest 14) on a daily schedule, and copy those files somewhere off the server.

## Day to day

- **Forgot the admin password:** `npm run create-admin -- you@yourmail.com --reset`
- **Tests:** `npm test`
- **Wholesale for businesses only:** set `WHOLESALE_BUSINESS_ONLY=true`. Customers pick "Business" when they sign up.
- **Fees and minimums:** edit `pricing` in `server/config.js` (amounts are in paise, 100 paise = ₹1).

## Not included yet

- **Online payment.** Orders are placed with UPI/cash on delivery or bank transfer. Razorpay or similar can be added later.
- **Password reset by email or SMS.** Today the owner resets an admin password with the command above, and customers use "Change password" while logged in.
- **Phone verification (OTP).** Phone numbers are accepted as IDs but not verified.
- **Many servers.** SQLite suits one server and thousands of orders. A larger setup would move to PostgreSQL.

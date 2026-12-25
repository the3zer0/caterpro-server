# CaterPro server

**Purpose:** the Express API for the CaterPro catering marketplace. It owns
catalog visibility, authorization, booking totals and state transitions,
notifications, analytics, AI package grounding, and payment verification.

**Live URL:** https://caterpro-server-zeta.vercel.app

**Client:** https://caterpro-client-two.vercel.app

## Features and packages

MongoDB native driver, Express 5, Zod request validation, BetterAuth JWT
verification with `jose`, `@google/genai` for server-only AI, and SSLCommerz
sandbox integration. All package, booking, role, and payment authorization
decisions are enforced on the server.

## Environment

Copy `.env.example` to `.env`; do not commit real values.

| Variable | Purpose |
| --- | --- |
| `PORT` | Local listener; Vercel supplies the runtime port. |
| `CLIENT_ORIGIN` | One or more exact client HTTPS origins separated by commas; no paths, wildcards, or trailing slashes. Use `http://localhost:3000` only for local development. |
| `MONGODB_URI`, `MONGODB_DB` | Atlas connection string and database name. |
| `BETTER_AUTH_URL` | Exact public client origin; this is the JWT issuer. |
| `BETTER_AUTH_JWKS_URL` | Client JWKS endpoint: `https://<client-domain>/api/auth/jwks`. |
| `BETTER_AUTH_JWKS` | Optional public JWKS JSON to verify tokens locally when the server cannot fetch the client endpoint. Keep the key set current when BetterAuth rotates keys. |
| `BETTER_AUTH_AUDIENCE` | JWT audience; must exactly match the client configuration, e.g. `caterpro-api`. |
| `ADMIN_EMAIL` | Existing registered account to promote when running `npm run seed:admin`. |
| `DEMO_MANAGER_EMAIL` | Existing manager account that owns the packages added by `npm run seed:demo`. Not needed at runtime. |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Optional Gemini credentials/model; the key remains server-side. |
| `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD` | SSLCommerz sandbox credentials; configure both or neither. |
| `SERVER_PUBLIC_URL` | Exact public HTTPS server origin used for gateway callbacks. |

`CLIENT_ORIGIN` can contain multiple exact origins, for example
`https://<client-domain>,https://www.<client-domain>`. The CORS layer reflects
only a configured origin, permits credentials, and allows the API's
Authorization and Content-Type headers and supported methods. Do not configure
wildcard origins.

## Local setup

1. Use Node.js 22 or newer and npm.
2. `npm ci`
3. Copy `.env.example` to `.env`. Configure MongoDB and the BetterAuth values
   using the same client origin and JWT audience as the client.
4. `npm run dev`
5. In a separate shell, `npm run check` and `npm test`.
6. Confirm `GET http://localhost:4000/api/health` returns
   `{ "success": true, "data": { "status": "ok" } }`.

The MongoDB connection and index initialization are cached for reuse by a
warm serverless function. The Vercel entrypoint is `src/index.js`, which
exports the Express app; `vercel.json` sets the function timeout. Add every variable from the table
to the Vercel project's server environment settings for the intended
deployment environment. Values are not embedded in this repository.

## Authentication and roles

BetterAuth stores users and sessions in MongoDB on the client deployment and
issues signed JWTs containing the user ID, email, role, and active state. The
server verifies signatures from the configured JWKS URL, validates issuer,
audience, and expiry, then reloads the user to confirm the current role and
active state. A role change therefore takes effect on the API immediately;
sign out/in or refresh the session to receive a token containing the new role.
Inactive accounts cannot start a session and are rejected by protected APIs.

### First admin

1. Register the intended administrator through the client.
2. Set `ADMIN_EMAIL` in the server environment to the registered address.
3. In the server checkout, run `npm run seed:admin` once. It promotes that
   existing account to `admin`; it never creates or embeds a password.
4. Sign in again on the client and confirm `/dashboard/admin` is available.

New self-registered accounts receive the `customer` role. Managers are
authorized by an admin. Do not grant roles from client-submitted fields.

### Starter catalog

`DEMO_MANAGER_EMAIL=manager@example.com npm run seed:demo` adds six categories
and eight packages for an existing manager. It can be run again without
creating duplicates, and it does not overwrite existing packages.

## API overview

- `GET /api/health` — deployment health response.
- `GET /api/categories`; `/api/admin/categories` — public category reads and
  admin CRUD.
- `/api/packages`, `/api/packages/:id`, `/api/packages/featured`, and
  `/api/reviews/featured` — public, published catalog and real featured
  reviews.
- `/api/manager/packages` — manager-owned package CRUD.
- `/api/bookings`, `/api/customer/bookings`, `/api/manager/bookings` — customer
  booking creation and role/ownership-scoped booking workflows.
- `/api/customer/stats`, `/api/manager/stats`, `/api/admin/stats` and matching
  `/dashboard` aliases — server-side aggregation data.
- `GET /api/packages/:id/reviews` — reviews of one published package.
- `POST /api/customer/bookings/:id/review` — one review for a completed booking.
- `POST /api/customer/bookings/:id/issue` and
  `PATCH /api/admin/bookings/:id/issue` — report and resolve booking issues.
- `PATCH /api/admin/bookings/:id/cancel` — cancel an inappropriate or
  fraudulent booking with a reason.
- `POST /api/public/contact`, `POST /api/public/newsletter` — rate-limited
  public forms.
- `/api/me`, `/api/notifications` — own profile and notifications.
- `/api/admin/managers`, `/api/admin/customers`, `/api/admin/users`,
  `/api/admin/packages`, `/api/admin/bookings`, and `/api/admin/transactions`
  — admin-only account, moderation, booking, and payment operations.
- `/api/ai/chat` — rate-limited chat grounded in up to eight eligible database
  packages; the server computes any guest total.
- `POST /api/payments/init`, payment callbacks, and customer/manager payment
  routes — server-owned payment initialization, verification, and histories.

Create/update payloads use strict Zod validation. Package ownership,
publication status, timestamps, booking totals, and payment status are
server-controlled. The Express layer returns consistent JSON errors.

## SSLCommerz sandbox flow

Set both sandbox credentials and `SERVER_PUBLIC_URL` to enable payment
initialization. The server sends these callback URLs to SSLCommerz:

```text
https://<server-domain>/api/payments/success
https://<server-domain>/api/payments/fail
https://<server-domain>/api/payments/cancel
https://<server-domain>/api/payments/ipn
```

Callbacks must be publicly reachable over HTTPS. The server validates
successful payments with the SSLCommerz Validation API and checks the stored
transaction ID, amount, currency, and store ID before atomically updating the
booking and transaction. A completed booking is paid after the service; there
is no advance payment. Use MongoDB Atlas or another replica set for the
transactional update.

Payments have **not** been verified with sandbox credentials or public
callbacks on a deployed server. After deployment, test success, failure,
cancellation, IPN retries, and duplicate payment attempts. Do not claim
production payment readiness until those checks pass.

## Deployment checklist

- Configure all server environment variables in Vercel; keep client secrets
  and payment/Gemini keys server-only.
- Set client `BETTER_AUTH_URL` and `NEXT_PUBLIC_APP_URL` to the same deployed
  client origin; add that origin to `CLIENT_ORIGIN`.
- Set `BETTER_AUTH_JWKS_URL` to the deployed client's `/api/auth/jwks`.
- If the API runtime cannot fetch that endpoint, set `BETTER_AUTH_JWKS` to its public JWKS JSON.
- Set `SERVER_PUBLIC_URL` to the deployed API origin before enabling payments.
- Verify `/api/health`, CORS preflight from each intended client origin,
  production JWT verification, all payment callbacks, and reloads of client
  dynamic routes manually after deployment.

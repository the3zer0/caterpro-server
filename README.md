# CaterPro server

Express API using the MongoDB native driver. Copy `.env.example` to `.env` and
configure the MongoDB connection, client origin, and BetterAuth JWT settings.
The JWKS URL defaults to `${BETTER_AUTH_URL}/api/auth/jwks`.

The BetterAuth application must publish signed JWTs with the configured issuer
and audience, plus `id`, `email`, `role`, and `isActive` claims. Protected
requests verify the signature and expiry, then load the current user from the
MongoDB `user` collection. A disabled account is denied, and a role claim that
no longer matches the database is denied until the session token is refreshed.

## Routes

- `GET /api/categories` — public category list.
- `/api/admin/categories` — category list and create/update/delete for admins.
- `/api/manager/packages` — create/list/update/delete for managers; list results
  and mutations are restricted to the authenticated manager's own packages.

Create and update payloads are strict Zod schemas. Package ownership,
publication status, and timestamps are assigned or checked by the server.
Deleting a package with a matching `bookings.packageId` or package snapshot
archives it instead, preserving the package data used by booking history.

Run `npm run dev`, `npm run check`, and `npm test` from this directory.

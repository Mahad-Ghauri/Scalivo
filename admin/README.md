# Scalivo admin panel

The internal web panel for the Scalivo team: businesses, plans and trials, subscription payments,
WhatsApp session health, marketplace and review moderation, and the admin audit log.
What the admin is responsible for, and the rules each screen follows, are in
[ADMIN_RESPONSIBILITIES.md](ADMIN_RESPONSIBILITIES.md).

## How it works

- **Next.js (App Router), server-rendered.** Pages and actions run on the server and call the
  backend's `/admin` API (`backend/src/admin/routes.ts`). The browser never talks to the API.
- **Session:** signing in calls `POST /auth/login`. Only an `admin` account is accepted. The token
  is kept in an httpOnly, `SameSite=Strict` cookie for 8 hours, so page scripts can't read it.
- **Security boundary:** the backend. Every `/admin` route checks the admin role and answers 404 to
  anyone else. The middleware here only redirects signed-out visitors to `/login`.
- **Every write needs a reason** and is recorded in the admin audit log, append-only.
- **Hidden from the public:** every response sends `noindex`, `X-Frame-Options: DENY` and `no-store`.
  Nothing on the public site links here.

## Run it

```bash
cp .env.example .env.local        # point SCALIVO_API_URL at the backend
pnpm --filter @scalivo/admin dev  # http://localhost:3004
```

Admins are created only from the backend, by a developer:

```bash
cd backend
ADMIN_PASSWORD='at least 12 characters' npm run create-admin -- name@scalivo.pk "Full Name"
```

## Checks

```bash
pnpm --filter @scalivo/admin test       # unit and component tests (Vitest)
pnpm --filter @scalivo/admin typecheck
pnpm --filter @scalivo/admin build
pnpm lint                               # from the repo root
```

The admin API itself is covered by `backend/tests/admin.test.ts`.

## Layout

| Path | What |
|---|---|
| `app/login` | Sign in |
| `app/(panel)` | Overview, businesses, business page, payments, reviews, audit log |
| `components/` | Forms (client) and presentational pieces (server) |
| `lib/api.ts` | Server-only API client: session token, timeouts, response validation |
| `lib/actions.ts` | Server actions: validate input, call the API, map errors onto fields |
| `lib/schemas.ts` | zod schemas for every API response |
| `lib/format.ts` | Money, dates (Pakistan time) and labels |

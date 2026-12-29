# EVGO

One app for electric travel in India: book electric bus seats and find, book and pay
for EV chargers, with one login and one wallet. One operator console runs both the
charging network (EVGO-owned and third-party CPOs) and bus operations.

Pilot corridor: **Guntur to Hyderabad**.

Product and technical plan: see [docs/plan.md](docs/plan.md).

## Repository layout

| Path | What | Stack |
| --- | --- | --- |
| `apps/mobile` | Customer app for iOS and Android | Flutter |
| `apps/web` | Customer website (SEO route pages, booking) | Next.js |
| `apps/console` | Operator console (chargers, sessions, tariffs, routes, manifests) | Next.js |
| `services/api` | Core backend, modular monolith | NestJS, Prisma, PostgreSQL + PostGIS |
| `services/ocpp-gateway` | WebSocket server chargers connect to | Node.js, OCPP 1.6J |
| `packages/api-contract` | OpenAPI contract shared by all clients | OpenAPI 3.1 |
| `infra` | Local dev stack | Docker Compose: TimescaleDB/PostGIS, Redis |

## Getting started

Requirements: Node 22, pnpm 9, Docker, Flutter (stable).

```sh
pnpm install
docker compose -f infra/docker-compose.yml up -d   # Postgres + Redis
cp services/api/.env.example services/api/.env
pnpm --filter @evgo/api db:migrate     # create tables
pnpm --filter @evgo/api db:seed        # Guntur to Hyderabad trips and chargers (clears existing rows)

pnpm --filter @evgo/api dev            # http://localhost:3001/v1/health
pnpm --filter @evgo/ocpp-gateway dev   # ws://localhost:9000/ocpp/<chargePointId>
pnpm --filter @evgo/ocpp-gateway simulate   # a virtual 22 kW AC charger that stays connected (see below)
pnpm --filter @evgo/web dev            # http://localhost:3000
pnpm --filter @evgo/console dev        # http://localhost:3002 (refund rules under Cancellation and refunds)

cd apps/mobile && flutter create --org in.evgo --project-name evgo --platforms=android,ios . && flutter run
```

Tests: `pnpm test` (gateway and API; the API tests need Postgres and use the `evgo_test`
database, or `TEST_DATABASE_URL`) and `cd apps/mobile && flutter test`.

Logging in during development: with `OTP_DEV_ECHO=true` the API returns the 6-digit code
in the response and the app shows it under the code field, so no SMS is needed. Adding
money uses a mock payment gateway outside production.

## Charging over OCPP

The app starts and stops real chargers through the OCPP gateway when the API runs with
`CHARGER_CONTROL=gateway` (the default in production). In development the default is
`simulated`: pretend chargers inside the API, no OCPP.

To run the whole path locally:

```sh
CHARGER_CONTROL=gateway pnpm --filter @evgo/api dev
CORE_API_URL=http://localhost:3001/v1 OCPP_LOG=1 pnpm --filter @evgo/ocpp-gateway dev   # OCPP_LOG=1 prints every OCPP message
# Add a charger in the console, then connect a virtual one with the password it shows:
pnpm --filter @evgo/ocpp-gateway simulate ws://localhost:9000/ocpp/<charger ID> --password <password>
```

`pnpm --filter @evgo/ocpp-gateway e2e` tests the full journey with a virtual 22 kW AC charger:
login, start, live meter, stop, wallet and UPI bills, cable pulled, faults, dropped network and
server restarts. It needs an empty database named `evgo_e2e` and a built API
(`pnpm --filter @evgo/api build`).

RFID cards are refused for now, because sessions started by card cannot be billed yet.
`tools/local-test/build.sh kit.zip` builds a kit that runs all of this on one Windows, Mac or Linux computer next to a
charger, with only Node.js installed. `.github/workflows/local-test-kit.yml` tries it on Windows and Mac.

See [docs/connect-a-charger.md](docs/connect-a-charger.md) to connect a real charger.

## Brand

Logo, icon and colours are in [docs/brand](docs/brand/README.md) and `packages/brand/brand.json`.

## Operator settings

Refund rules for cancellations are set per bus operator in the console
(Cancellation and refunds).

### Console sign-in

Everyone signs in to the console with an email and password.

- **Admin**: everything, including console users, shop and refund settings.
- **Station operator**: only their own company's stations and chargers.

Development accounts (from the seed): `admin@evgo.local` / `evgo-admin-dev` and
`operator@partner.local` / `evgo-operator-dev`.

On a new server, create the first admin, then add everyone else under **Console users**:

```bash
pnpm --filter @evgo/api operator:create you@company.in "Your Name"   # prints a temporary password once
```

New users get a temporary password and must choose their own at first sign-in. Five wrong
passwords lock an account for 15 minutes; an admin can reset it. Sign-ins last 12 hours and
end at once when the password is changed or reset, or the account is switched off.
The `ADMIN_API_KEY` header still works for scripts and tests and acts as an admin; the console
no longer uses it.

## First launch: charging paid by UPI, and the charger shop

Bus tickets and the wallet are off in production until `FEATURE_BUS=true` or `FEATURE_WALLET=true`; the apps ask
`GET /app-config` at start, so switching them on needs no new app version. Production settings are listed in
`services/api/.env.example`.

- Login codes go through MSG91. Without its keys production refuses logins. Codes are limited per number, per
  network address and per day.
- `PaymentRecoveryService` runs every minute: it retries failed UPI collections and refunds, releases holds nobody
  used, and closes sessions on chargers silent for an hour. What it cannot fix is under **Payments to check** in the console.
- Customers can delete their account; bills stay without a name or number.
- Hosting on one server, with HTTPS and backups: [infra/server](infra/server/README.md).
- Building for the Play Store and App Store: [docs/app-stores.md](docs/app-stores.md).

## What works today

Phase 1 (login, booking, wallet):

- Phone OTP login: Indian mobile numbers, 6-digit code stored only as a hash, 5-minute
  expiry, 5 wrong attempts lock the code, 30-second resend throttle, 5 codes an hour.
  JWT access tokens. SMS goes through a pluggable sender (console in development).
- Wallet: double-entry ledger in Postgres, balance derived from ledger lines, top-ups
  credited once even if the gateway webhook repeats, row lock so two payments can't
  overspend. Mock gateway in development, Cashfree in production.
- Bus booking: seat map, 10-minute seat holds (one customer wins a contested seat),
  payment from the wallet with a clear shortfall when it is short, tickets, release of
  unpaid holds, cancellation with refund to wallet (90% at 24h+, 50% at 6 to 24h, closed
  under 6h, as a default until operators set their own).
- Trip and charger search now read from the database.
- Flutter: login, seat selection and payment (with "add the shortfall and pay"), trips on
  Home with cancel, wallet balance, add money and history.

Phase 0 skeleton:

- OCPP 1.6J gateway: BootNotification, Heartbeat, StatusNotification, Authorize,
  Start/StopTransaction, MeterValues, plus remote commands to chargers; a charger
  simulator; tests for a full session, blocked cards and auth.
- API: health, bus trip search, and charger search by vehicle segment (2W, 3W, 4W,
  bus, truck); fleet-only depot chargers hidden.
- Data model for the whole MVP in `services/api/prisma/schema.prisma`.
- Flutter app with the four tabs (Home, Travel, Charge, Wallet) calling the API.
- Web and console pages reading from the API.

Not yet built: RFID card charging, the event queue between the OCPP gateway and the API, operator console
pages for bookings and bus trips.

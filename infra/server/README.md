# EVGO on one server

Everything the first launch needs, on any provider that rents a Linux server: AWS, Azure, Google, E2E Networks and others.
Four addresses, each with HTTPS: the API, the charger connection, the console and the website.

## What you need

- A Linux server in India with 2 processors, 4 GB of memory, 60 GB of disk, and [Docker](https://docs.docker.com/engine/install/).
- Ports 80 and 443 open to everyone. Keep SSH open only to your own address. Nothing else needs to be open.
- Four DNS records pointing at the server: `api`, `ocpp`, `console` and `app`.

## First start

```
git clone https://github.com/circarukch/EVGO.git && cd EVGO/infra/server
./setup.sh evgo.earth                # writes .env with fresh secrets
nano .env                            # fill in SMS, payment and support details
docker compose up -d --build         # the first build takes a few minutes
docker compose exec api node_modules/.bin/tsx prisma/create-operator.ts you@example.com "Your Name"
```

The last command prints a password once. Sign in at `https://console.<domain>` and choose your own.
Then add stations, chargers and shop products there. The console shows each charger's address and password.

Until the MSG91 values are in `.env` nobody can log in to the app, and until the Cashfree values are in nobody can pay.
In the Cashfree dashboard, set the webhook to `https://api.<domain>/v1/payments/cashfree/webhook`.

## Every day

| To | Run |
|---|---|
| See if all is well | `docker compose ps`, and point an uptime monitor at `https://api.<domain>/v1/health` |
| Read what happened | `docker compose logs --tail 100 api` |
| See every charger message | set `OCPP_LOG=1` in `.env`, then `docker compose up -d` |
| Apply a change to `.env` | `docker compose up -d` |
| Update | `git pull && docker compose up -d --build`. The app is away for a short time and chargers reconnect by themselves |

## Backups

The database is copied to `infra/server/backups` at every start and every 24 hours.
**A copy on the same server does not survive losing that server.** Copy the folder to storage elsewhere every day.
Old copies are never deleted for you, so check the disk now and then.

To put a copy back into a new, empty server:

```
docker compose up -d db backup
docker compose exec backup bash -c 'pg_restore -h db -U evgo -d evgo --clean --if-exists /backups/<file>.dump'
docker compose up -d
```

## Limits

One server means a short outage during updates, and a longer one if the machine fails. That suits a first launch with a few
stations. For more, move the database to the provider's managed PostgreSQL (`DATABASE_URL`). The charger gateway must stay a
single copy, because it holds the live connections.

`smoke-test.sh` checks all of this on a test computer. CI runs it on every change.

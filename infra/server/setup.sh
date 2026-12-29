#!/usr/bin/env bash
# Writes .env with fresh secrets. Usage: ./setup.sh evgo.earth
set -euo pipefail
cd "$(dirname "$0")"
domain=${1:?usage: ./setup.sh <domain>, for example ./setup.sh evgo.earth}
if [ -e .env ]; then
  echo ".env already exists. Its secrets protect live data, so it is left alone."
  exit 1
fi
secret() { openssl rand -hex 32; }
umask 077
cat > .env <<EOF
# Addresses. Point each of them at this server in your domain's DNS.
API_DOMAIN=api.$domain
OCPP_DOMAIN=ocpp.$domain
CONSOLE_DOMAIN=console.$domain
WEB_DOMAIN=app.$domain

# Secrets made for this server. Keep a copy somewhere safe, never in git.
DB_PASSWORD=$(secret)
JWT_SECRET=$(secret)
ADMIN_API_KEY=$(secret)
GATEWAY_API_KEY=$(secret)

# Login codes by SMS. Nobody can log in to the app until these are set.
MSG91_AUTH_KEY=
MSG91_TEMPLATE_ID=
MSG91_CODE_VARIABLE=OTP

# Payments. Nobody can charge until these are set.
CASHFREE_APP_ID=
CASHFREE_SECRET_KEY=

# Shown in the app and on the website.
SUPPORT_PHONE=
SUPPORT_EMAIL=
SUPPORT_HOURS=

# The map provider's address with {z}/{x}/{y}, and the credit it asks for.
# MAP_TILE_URL=
# MAP_ATTRIBUTION=

# Fixed login for the Apple and Google reviewers: 10 digits and 6 digits. Take it out after review.
# REVIEW_LOGIN_PHONE=
# REVIEW_LOGIN_CODE=

# Set to true when they are ready. No new app version is needed.
FEATURE_BUS=false
FEATURE_WALLET=false
LEGAL_REVIEWED=false
EOF
echo "Wrote $(pwd)/.env. Fill in the blanks, then run: docker compose up -d --build"

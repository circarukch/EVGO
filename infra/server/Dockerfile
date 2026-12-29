# One image for all four services (API, charger gateway, console, website); compose picks the command.
FROM node:22-bookworm
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /evgo
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build
ENV NODE_ENV=production
USER node

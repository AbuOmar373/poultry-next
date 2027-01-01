FROM node:24-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 g++ make ca-certificates \
    && npm install --global pnpm@10.28.0
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY backend/src ./backend/src
COPY backend/tsconfig.json ./backend/
COPY app ./app
COPY next.config.mjs ./
COPY lib ./lib
COPY public ./public
COPY scripts ./scripts
RUN pnpm build

FROM base AS translations
RUN apt-get update && apt-get install -y --no-install-recommends python3-venv ca-certificates
COPY scripts/setup-translation.py ./scripts/
# CI uses the verified models mounted read-only on the server.
RUN --mount=type=bind,target=/context \
    if [ -d /context/.translation/models ]; then \
      mkdir -p .translation && cp -R /context/.translation/models .translation/ && python3 scripts/setup-translation.py; \
    else \
      python3 scripts/setup-translation.py --runtime-only; \
    fi

FROM base AS runtime
# Chromium needs a UTF-8 filesystem locale to preserve Arabic download names.
ENV LANG=C.UTF-8
ENV NODE_ENV=production FARM_CHROMIUM_PATH=/usr/bin/chromium FARM_DATA_DIR=/app/data
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates chromium fonts-noto-core fonts-liberation python3 libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node -m 700 /app/data
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/backend/dist ./backend/dist
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build /app/package.json /app/next.config.mjs ./
COPY --from=build /app/public ./public
COPY --from=build /app/app ./app
COPY --from=build /app/lib ./lib
COPY --from=build /app/scripts ./scripts
COPY --from=translations /app/.translation ./.translation
COPY tests/translation-models.test.mjs ./tests/
RUN chmod 0755 /app/public/i18n
USER node
RUN test -r public/i18n/main.json && test -r backend/dist/main.js && test -x .translation/venv/bin/python
EXPOSE 3000
CMD ["node", "backend/dist/main.js", "--hostname", "0.0.0.0", "--port", "3000"]

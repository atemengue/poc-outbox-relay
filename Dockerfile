# Image unique des processus Node (api, mock-mail, workers, relay).
# Le rôle est choisi par ROLE (voir docker-compose.yml).
#
# Le TypeScript est précompilé en JavaScript (décision du 2026-11-28) : à
# l'exécution, ni tsx ni TypeScript ne sont chargés, et la mémoire mesurée est
# celle de l'application, pas celle du compilateur.

# ── Étape 1 : compilation ────────────────────────────────────────────────
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# ── Étape 2 : exécution (dépendances de production seulement) ───────────
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist

USER node
# node en PID 1 (pas npx) : SIGTERM de « docker compose stop » arrive
# directement au processus, qui s'arrête proprement.
# --enable-source-maps : les traces d'erreur pointent vers src/*.ts.
CMD ["node", "--enable-source-maps", "dist/main.js"]

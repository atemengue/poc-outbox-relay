# Image unique des processus Node (api, mock-mail, workers, relay).
# Le rôle est choisi par ROLE (voir docker-compose.yml). Pas d'étape de
# build : tsx compile le TypeScript au démarrage, comme sur l'hôte.
FROM node:24-alpine

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY tsconfig.json ./
COPY src ./src

USER node
# node en PID 1 (pas npx) : SIGTERM de « docker compose stop » arrive
# directement au processus, qui s'arrête proprement.
CMD ["node", "--import", "tsx", "src/main.ts"]

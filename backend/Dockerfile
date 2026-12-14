# --- build ---
FROM node:22-alpine AS build
WORKDIR /app
RUN apk add --no-cache openssl
COPY package.json package-lock.json* ./
RUN npm ci || npm install
COPY . .
RUN npx prisma generate && npx nest build

# --- runtime ---
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache openssl tini
COPY package.json package-lock.json* ./
RUN (npm ci --omit=dev || npm install --omit=dev) && npm cache clean --force
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/dist ./dist
COPY prisma ./prisma
USER node
EXPOSE 3001
ENTRYPOINT ["/sbin/tini", "--"]
# db push cria/atualiza tabelas; em produção prefira `prisma migrate deploy` (veja docs/PRODUCAO.md).
CMD ["sh", "-c", "npx prisma db push --skip-generate && node prisma/apply-sql.mjs && node dist/main.js"]

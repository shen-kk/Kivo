FROM node:24-bookworm-slim AS build
WORKDIR /kivo
RUN npm install -g pnpm@11.25.0
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/server/package.json apps/server/package.json
RUN pnpm install --filter @kit/server --frozen-lockfile
COPY apps/server/tsconfig.json apps/server/tsconfig.json
COPY apps/server/src/ apps/server/src/
RUN pnpm --filter @kit/server build
FROM node:24-bookworm-slim
WORKDIR /kivo
COPY --from=build /kivo/node_modules ./node_modules
COPY --from=build /kivo/apps/server ./apps/server
COPY project.config.json ./
ENV NODE_ENV=production SERVER_HOST=0.0.0.0 KIVO_DATA_DIR=/data
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 3100
CMD ["node","apps/server/dist/main.js"]

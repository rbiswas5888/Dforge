# DesignForge: the editor, live collaboration, and the local and remote MCP
# endpoints in one container. See docs/agent-native/REMOTE_MCP.md.
#
#   docker build -t designforge .
#   docker run -p 3001:3001 -v designforge-data:/data --env-file .env.production designforge
#
# Secrets (AI keys, identity provider settings) come from the environment at
# run time and are never copied into the image.

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# --legacy-peer-deps: an existing peer-range mismatch between
# @grafana/faro-react and react-router (not used by the server).
RUN npm ci --legacy-peer-deps --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev --legacy-peer-deps --no-audit --no-fund

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3001 \
    COLLAB_DATA_DIR=/data
WORKDIR /app
COPY --from=build /app/package.json /app/serve.js ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/src ./src
COPY --from=build /app/bin ./bin
COPY --from=build /app/config ./config
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/ai/defaults').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "serve.js"]

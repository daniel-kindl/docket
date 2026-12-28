FROM docker.io/library/node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
# The packages bring their binaries, so no script of a package runs.
RUN npm ci --ignore-scripts --no-update-notifier
COPY tsconfig.json tsconfig.server.json vite.config.ts ./
COPY src src
RUN npm run build:server && npm run build:ui && npm prune --omit=dev --ignore-scripts

FROM docker.io/library/node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
ENV NODE_ENV=production DOCKET_DATA=/data DOCKET_LISTEN=0.0.0.0:8420
WORKDIR /app
COPY package.json LICENSE ./
# The font and the logo that the UI contains have licenses of their own.
COPY src/ui/fonts/OFL.txt src/ui/logos/LICENSE-lobe-icons.txt licenses/
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/dist dist
# A new volume takes this owner.
RUN mkdir /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 8420
ENTRYPOINT ["node", "dist/server/main.js"]
CMD ["serve"]

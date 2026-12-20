FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV STATE_FILE=/var/lib/biramail-warmup/state.json
RUN mkdir -p /var/lib/biramail-warmup && chown node:node /var/lib/biramail-warmup
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
USER node
VOLUME /var/lib/biramail-warmup
CMD ["node", "dist/index.js"]

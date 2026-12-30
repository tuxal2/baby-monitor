# slim (glibc) instead of alpine: @roamhq/wrtc only ships glibc binaries
FROM docker.io/library/node:22-slim

LABEL org.opencontainers.image.title="baby-monitor" \
      org.opencontainers.image.description="Baby monitor in the browser (WebRTC, two phones)"

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server.js ./
COPY server/ ./server/
COPY public/ ./public/

ENV NODE_ENV=production \
    PORT=3000

RUN mkdir -p /app/mp3
USER 1000:1000
EXPOSE 3000

CMD ["node", "/app/server.js"]

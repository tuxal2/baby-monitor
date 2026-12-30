# slim (glibc) statt alpine: @roamhq/wrtc liefert nur fertige glibc-Binaries
FROM docker.io/library/node:22-slim

LABEL org.opencontainers.image.title="baby-monitor" \
      org.opencontainers.image.description="Babyphone im Browser (WebRTC, zwei Handys)"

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

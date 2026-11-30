FROM oven/bun:1.4.5
WORKDIR /app
COPY index.html package.json ./
COPY edge-functions/webhook.js ./edge-functions/webhook.js
COPY deploy/shiprr.js ./deploy/shiprr.js
USER bun
CMD ["bun", "run", "/app/deploy/shiprr.js"]

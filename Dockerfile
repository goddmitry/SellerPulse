FROM node:24-bookworm-slim

WORKDIR /app
COPY --chown=node:node analytics.mjs assistant.mjs bot.mjs demo.csv ./
RUN mkdir -p /app/reports && chown node:node /app/reports

USER node
CMD ["node", "--use-system-ca", "bot.mjs"]

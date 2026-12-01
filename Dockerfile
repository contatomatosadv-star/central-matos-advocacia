FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && npm ci --omit=dev && apt-get purge -y make g++ && rm -rf /var/lib/apt/lists/*
COPY src ./src
COPY public ./public
COPY tests ./tests
RUN mkdir -p /dados && chown node:node /dados
ENV DATA_DIR=/dados PORT=3000 NODE_ENV=production
VOLUME ["/dados"]
EXPOSE 3000
USER node
CMD ["node", "src/server.js"]

FROM node:24-bookworm-slim
WORKDIR /app
ENV HOST=0.0.0.0 PORT=4190
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY server.js replay.js metrics.js dashboard.js metrics.test.js style.css index.html ./
RUN npm run build && npm test
USER node
EXPOSE 4190
CMD ["node","server.js"]

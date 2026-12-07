FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
    && mkdir /state \
    && chown node:node /state
COPY server.mjs chat.mjs ./
USER node
CMD ["node", "server.mjs"]

FROM node:18-alpine

WORKDIR /app

COPY package*.json ./

RUN npm ci --only=production

COPY server22.js ./

EXPOSE 3000 3001 3002

CMD ["node", "server22.js"]
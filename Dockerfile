# syntax=docker/dockerfile:1
FROM node
WORKDIR /usr/app
COPY ./ /usr/app
RUN npm install

CMD ["node", "index.js"]

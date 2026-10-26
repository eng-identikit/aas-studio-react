# ---- build ----
FROM node:20-alpine AS build

WORKDIR /app
COPY package*.json ./
RUN npm ci

COPY . .

# URL dell'API visto dal browser. Relativo = stesso host dell'Ingress (/api).
ARG VITE_API_URL=/api
ARG VITE_CHATBOT_URL=
ENV VITE_API_URL=$VITE_API_URL \
    VITE_CHATBOT_URL=$VITE_CHATBOT_URL

RUN npm run build

# ---- runtime ----
FROM nginxinc/nginx-unprivileged:1.27-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 8080

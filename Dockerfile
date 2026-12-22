FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:alpine
ENV OLLAMA_UPSTREAM=ollama:11434
ENV OMNIBOX_LISTEN_PORT=80
COPY deploy/host/nginx.conf.template /etc/nginx/omnibox/default.conf.template
COPY --chmod=755 deploy/host/25-omnibox-nginx.sh /docker-entrypoint.d/25-omnibox-nginx.sh
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80

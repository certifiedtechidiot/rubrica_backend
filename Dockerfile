FROM node:24-alpine

# Install Python 3 + Pillow for /api/tools/crop-diagrams
RUN apk add --no-cache python3 py3-pillow \
 && ln -sf /usr/bin/python3 /usr/bin/python

WORKDIR /app
COPY . .

ENV PORT=8787
EXPOSE 8787

CMD ["node", "server.mjs"]

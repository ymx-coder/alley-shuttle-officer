FROM node:20-alpine
WORKDIR /app
COPY package.json ./
COPY index.html ./
COPY src ./src
COPY server ./server
COPY mcp ./mcp
COPY mcp.json ./
COPY README.md SKILL.md ./
ENV HOST=0.0.0.0
EXPOSE 8765
CMD ["node", "server/index.mjs"]

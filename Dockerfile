FROM node:22-slim
WORKDIR /app
RUN corepack enable
# The local runner (ADR 0002) needs git. Coding-agent CLIs are optional:
#   docker compose build --build-arg HARNESSES="@anthropic-ai/claude-code @openai/codex @github/copilot"
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
ARG HARNESSES=""
RUN if [ -n "$HARNESSES" ]; then npm install -g $HARNESSES; fi
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
ENV NODE_ENV=production PORT=8787
EXPOSE 8787
CMD ["pnpm", "start"]

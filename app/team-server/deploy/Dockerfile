# The team server image (spec 2.13, D16). Build from the repository root:
#   docker build -f app/team-server/deploy/Dockerfile .
# Dockerfile.dockerignore keeps the context to the manifests, contracts and
# this package, so no env file and no node_modules enter the image.
FROM node:22.23.1-bookworm-slim AS build
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY contracts ./contracts
COPY app/team-server ./app/team-server
# The dev dependencies link workspace packages that this context leaves out.
RUN node -e 'const f="app/team-server/package.json",fs=require("fs"),p=JSON.parse(fs.readFileSync(f));delete p.devDependencies;fs.writeFileSync(f,JSON.stringify(p,null,2))' \
 && pnpm --filter @antidetect/team-server --prod --config.frozen-lockfile=false deploy --legacy /out

FROM node:22.23.1-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 8080
# buildTeamServer applies migrations/ under an advisory lock before it listens.
CMD ["node_modules/.bin/tsx", "src/main.ts"]

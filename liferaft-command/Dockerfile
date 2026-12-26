# Life Raft Command in a container. No packages are installed, so nothing but the Node.js image is downloaded.
# For a release, pin the image by its digest: docker build --build-arg NODE_IMAGE=node:22-alpine@sha256:... .
ARG NODE_IMAGE=node:22-alpine
FROM ${NODE_IMAGE}
WORKDIR /app
COPY package.json server.mjs ./
COPY src ./src
COPY web ./web
ENV NODE_ENV=production LR_COMMAND_HOST=0.0.0.0 LR_COMMAND_DATA=/data LR_COMMAND_IMPORT=/import
RUN mkdir -p /data /import && chown 99:100 /data
USER 99:100
VOLUME /data
EXPOSE 4317 4318
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s --retries=3 CMD ["node", "server.mjs", "health"]
STOPSIGNAL SIGTERM
CMD ["node", "server.mjs"]

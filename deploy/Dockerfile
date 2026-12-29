FROM node:24.22.1-bookworm-slim@sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c
RUN apt-get update && apt-get install -y --no-install-recommends git openssh-client openssl \
    && rm -rf /var/lib/apt/lists/* && test "$(node --version)" = v24.22.1
WORKDIR /opt/jig
COPY package.json package-lock.json tsconfig.json .prettierrc.json .prettierignore ./
COPY apps/ apps/
COPY packages/ packages/
COPY vendor/ink/ vendor/ink/
COPY scripts/ scripts/
COPY fixtures/ fixtures/
COPY schemas/ schemas/
COPY qualification/ qualification/
COPY tests/ tests/
COPY deploy/job.sh deploy/run-job.sh deploy/ink-revision deploy/
RUN chmod 755 deploy/*.sh apps/cli/jig tests/fixtures/ink-status.sh \
    && mkdir /opt/runtime && cp -R package*.json tsconfig.json apps packages vendor scripts fixtures /opt/runtime/ \
    && npm ci --no-fund --no-audit --ignore-scripts \
    && cd /opt/runtime && npm ci --omit dev --offline --no-fund --no-audit --ignore-scripts \
    && rm -rf /root/.npm
# The offline challenge embeds its logo in review HTML on both installations.
COPY brand/jig-logo-light.svg brand/jig-logo-light.svg
RUN mkdir /opt/runtime/brand && cp brand/jig-logo-light.svg /opt/runtime/brand/
COPY deploy/gxp-ink /usr/local/bin/gxp-ink
ARG INK_SHA256
ARG INK_REVISION
ARG JIG_REVISION
RUN node -e 'for (const [name,n] of [["INK_SHA256",64],["INK_REVISION",40],["JIG_REVISION",40]]) { const v=process.env[name]; if (!v || v.length!==n || !/^[a-f0-9]+$/.test(v)) throw Error("Invalid "+name) }' \
    && test "$(cat deploy/ink-revision)" = "$INK_REVISION" \
    && test "$(node -p "require('./vendor/ink/pin.json').commit")" = "$INK_REVISION" \
    && printf '%s  /usr/local/bin/gxp-ink\n' "$INK_SHA256" > /opt/verifier.sha256 \
    && sha256sum --check /opt/verifier.sha256 && chmod 755 /usr/local/bin/gxp-ink \
    && printf '%s\n' "$JIG_REVISION" > /opt/jig-revision
USER 1000:1000
ENTRYPOINT ["/usr/bin/env", "-i", "PATH=/usr/local/bin:/usr/bin:/bin", "HOME=/tmp/home", "TMPDIR=/tmp", "GXP_INK_BIN=/usr/local/bin/gxp-ink", "JIG_OFFLINE_JOB=1", "npm_config_offline=true", "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=/dev/null", "/usr/bin/timeout", "--kill-after=10s", "900s", "/opt/jig/deploy/job.sh"]

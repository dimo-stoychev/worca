# docker/computer-use/desktop.Dockerfile — the desktop of an unattended computer-use session: Xvfb 1280x800, openbox,
# Chromium and the Linux computer-use runtime (@worca/computer-use-linux-<arch>), pinned in docker/computer-use/runtime.json.
# One image for both backends: Docker builds it with `docker build -` and E2B builds it as a template, so it is a
# single stage with no context (no COPY, no ADD, no COPY --from; see docker/e2b/e2b.Dockerfile).
# src/core/computer-use/sandbox/desktop-image.mjs fills the double-brace placeholders. No terminal, file manager or editor.
# Pinned by digest, the same multi-arch index as docker/local-sandbox/sandbox.Dockerfile.
FROM node:22-bookworm@sha256:0e5f906573693feaa1e21057ebdcfdb5bd5021f050b2dc7c9deceb629c7da2a8

# hadolint ignore=DL3008
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      xvfb openbox chromium fonts-noto-core fonts-noto-color-emoji fonts-dejavu-core \
      dbus dbus-x11 at-spi2-core libatk-bridge2.0-0 x11-utils xdg-utils \
      ca-certificates curl procps tini \
 && { apt-get purge -y --auto-remove sudo 2>/dev/null || true; } \
 && ! command -v sudo \
 && rm -rf /var/lib/apt/lists/*

# The Linux runtime from npm, at the pinned version, for this machine's arch; the build fails on an integrity mismatch.
# The release bench builds with CU_RUNTIME_SKIP=1 and lays the just-built binary over /opt/worca-cu/bin (the pinned
# package is not published until that bench passes).
ARG CU_RUNTIME_SKIP=0
RUN mkdir -p /opt/worca-cu/bin \
 && if [ "$CU_RUNTIME_SKIP" != 1 ]; then \
      arch="$(dpkg --print-architecture)"; \
      case "$arch" in \
        amd64) pkg=computer-use-linux-x64; want="{{CU_RUNTIME_INTEGRITY_X64}}";; \
        arm64) pkg=computer-use-linux-arm64; want="{{CU_RUNTIME_INTEGRITY_ARM64}}";; \
        *) echo "unsupported arch $arch" >&2; exit 1;; \
      esac; \
      curl -fsSL -o /tmp/cu.tgz "https://registry.npmjs.org/@worca/${pkg}/-/${pkg}-{{CU_RUNTIME_VERSION}}.tgz" \
      && got="sha512-$(openssl dgst -sha512 -binary /tmp/cu.tgz | openssl base64 -A)" \
      && { [ "$got" = "$want" ] || { echo "integrity mismatch for @worca/${pkg}: got $got" >&2; exit 1; }; } \
      && tar --strip-components=1 -xzf /tmp/cu.tgz -C /opt/worca-cu \
      && rm -f /tmp/cu.tgz; \
    fi \
 && ln -s /opt/worca-cu/bin/worca-cu /usr/local/bin/worca-cu

# The users, as in docs/local-sandbox.md: the base image's `node` (uid 1000) renamed to `user`; `worca` (uid 990)
# owns /run/worca.
RUN usermod -l user -d /home/user -m node \
 && groupmod -n user node \
 && groupadd --system --gid 990 worca \
 && useradd --system --uid 990 --gid 990 --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin worca \
 && install -d -o worca -g worca -m 0750 /run/worca \
 && install -d -o user -g user -m 0755 /run/worca-cu \
 && printf '{"chromium":"/usr/bin/chromium"}\n' > /opt/worca-cu/apps.json \
 && chmod 0644 /opt/worca-cu/apps.json

ENV TZ=UTC \
    LANG=C.UTF-8 \
    NO_AT_BRIDGE=0

USER user
WORKDIR /home/user

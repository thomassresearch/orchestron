#!/usr/bin/env bash
set -euo pipefail

case "$1" in
  uv)
    python3 -m venv "$RUNNER_TEMP/remediation-uv"
    tool_bin="$RUNNER_TEMP/remediation-uv/bin"
    "$tool_bin/pip" install --disable-pip-version-check uv==0.11.20
    "$tool_bin/uv" python install 3.13
    printf '%s\n' "$tool_bin" >> "$GITHUB_PATH"
    ;;
  rust)
    rustup toolchain install 1.90.0 --profile minimal
    rustup default 1.90.0
    ;;
  codex)
    # The Codex bubblewrap sandbox needs unprivileged user namespaces.
    for setting in kernel.unprivileged_userns_clone=1 kernel.apparmor_restrict_unprivileged_userns=0; do
      if sysctl -n "${setting%=*}" >/dev/null 2>&1; then
        sudo sysctl -w "$setting"
      fi
    done
    npm install --prefix "$RUNNER_TEMP/remediation-codex" --ignore-scripts @openai/codex@0.174.0
    printf '%s\n' "$RUNNER_TEMP/remediation-codex/node_modules/.bin" >> "$GITHUB_PATH"
    ;;
  audit)
    tool_bin="$RUNNER_TEMP/remediation-audit"
    mkdir -p "$tool_bin"
    curl --fail --location --retry 3 \
      https://github.com/google/osv-scanner/releases/download/v2.6.0/osv-scanner_linux_amd64 \
      --output "$tool_bin/osv-scanner"
    printf 'ca69b3d3cd08f889a49dc0a383122f71cc528b83803671df5fd874d97485b108  %s\n' \
      "$tool_bin/osv-scanner" | sha256sum --check
    chmod +x "$tool_bin/osv-scanner"
    printf '%s\n' "$tool_bin" >> "$GITHUB_PATH"
    ;;
  *)
    exit 2
    ;;
esac

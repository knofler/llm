#!/usr/bin/env bash
# Create training/.venv (git-ignored) with uv. Optional: not needed for the course or the web app.
set -euo pipefail
cd "$(dirname "$0")"
command -v uv >/dev/null || { echo "uv not found: brew install uv  (or curl -LsSf https://astral.sh/uv/install.sh | sh)"; exit 1; }
uv sync --python 3.12
# keep the ~1 GB venv out of Dropbox sync (no-op elsewhere)
[ "$(uname)" = Darwin ] && xattr -w com.dropbox.ignored 1 .venv 2>/dev/null || true
echo "venv ready: training/.venv  ->  run: uv run python smoke.py"

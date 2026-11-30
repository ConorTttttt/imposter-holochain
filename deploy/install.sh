#!/usr/bin/env bash
set -euo pipefail
dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
if ! command -v python3 >/dev/null; then
  echo 'Ubuntu normally includes Python 3. Install python3 from the signed Ubuntu archive and rerun.' >&2
  exit 1
fi
exec python3 -I "$dir/imposter-server" install "$@"

#!/usr/bin/env bash
# Run only on a disposable Ubuntu 24.04 VM with systemd as PID 1.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
if [[ $(id -u) != 0 ]] || [[ ${IMPOSTER_DISPOSABLE_UBUNTU:-} != 1 ]]; then
  echo "Use sudo with IMPOSTER_DISPOSABLE_UBUNTU=1 on a disposable Ubuntu VM." >&2
  exit 1
fi
test -d /run/systemd/system
export PYTHONDONTWRITEBYTECODE=1
base=/srv/imposter-ci-check
test ! -e "$base"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
bind=$(hostname -I | awk '{print $1}')
python3 - "$work/plan.json" "$bind" <<'PY'
import json
import sys
from pathlib import Path
plan = json.loads(Path("deploy/config.example.json").read_text())
plan.update(name="ci-check", directory="/srv/imposter-ci-check", mode="lan",
            bind=sys.argv[2], frontend_origin="https://imposter-ci.test:24443",
            gateway_origin="https://gateway-ci.test:24444", enable_at_boot=False,
            ports={"gateway": 28096, "movement": 28095, "native_a": 33675, "native_b": 33677},
            turn={"host": "turn-ci.test", "port": 23478, "min_port": 49160, "max_port": 49180,
                  "external_ip": None})
Path(sys.argv[1]).write_text(json.dumps(plan))
PY

bash deploy/install.sh --config "$work/plan.json" --dry-run
test ! -e "$base"
mkdir -m 0755 "$base"
touch "$base/preserve"
if bash deploy/install.sh --config "$work/plan.json" --dry-run > "$work/existing" 2>&1; then
  echo "Dry run unexpectedly allowed an unmanaged directory" >&2
  exit 1
fi
grep -Fq 'Existing unmanaged installation' "$work/existing"
test -f "$base/preserve"
rm "$base/preserve"
rmdir "$base"

# Invalid releases must fail before system deployment.
printf invalid > "$work/bad.zip"
python3 - "$work/plan.json" "$work/bad.zip" <<'PY'
import sys
from argparse import Namespace
from pathlib import Path
sys.path.insert(0, "deploy")
import releases
import settings
plan = settings.read_json(sys.argv[1])
try:
    releases.acquire(Namespace(archive=Path(sys.argv[2]), release_url=None, artifact_sha256="0"*64,
                               manifest_sha256="0"*64, revision=plan["revision"]), Path(sys.argv[2]).parent)
except settings.Error as exc:
    assert "checksum" in str(exc)
else:
    raise AssertionError("A bad archive was accepted")
PY

# Exercise real Ubuntu packages, the generated TLS-only proxy and the actual
# coturn process. This fixture has no application state or browser identities.
printf '%s imposter-ci.test gateway-ci.test turn-ci.test\n' "$bind" >> /etc/hosts
python3 - "$work/plan.json" <<'PY'
import sys
from pathlib import Path
sys.path.insert(0, "deploy")
import diagnostics
import host
import operations
import releases
import settings

plan = settings.validate(settings.read_json(sys.argv[1]))
base = Path(plan["directory"])
with host.registry_lock():
    host.check_host(plan, install_dependencies=True)
    host.layout(base, plan)
    secret = releases.digest(base / "config/secrets/gateway")
    host.layout(base, plan)
    assert releases.digest(base / "config/secrets/gateway") == secret

root = base / "releases/bootstrap"
with operations.reviewed_modules() as (_, pkg, site):
    files = {name: (releases.TOOLS / "frontend" / name).read_bytes() for name in pkg.SETUP}
    site.activate_site(root / "web", files)
operations.activate_pointer(base, root)
host.provision_units(base, plan)
systemd_units = [host.SYSTEMD / name for name in host.render_units(base, plan)]
releases.command(["systemd-analyze", "verify", *systemd_units])
host.ctl("start", host.role_unit(plan, "proxy"), host.role_unit(plan, "turn"))
PY

for try in {1..30}; do
  if imposter-server ca --instance ci-check --output "$work/ca.crt" 2>/dev/null; then
    break
  fi
  sleep 1
done
test -s "$work/ca.crt"
curl --noproxy '*' --cacert "$work/ca.crt" --fail --retry 5 --retry-connrefused \
  https://imposter-ci.test:24443/browser-setup.html -o "$work/served.html"
cmp "$work/served.html" release/browser-alpha/frontend/browser-setup.html
status=$(curl --noproxy '*' --cacert "$work/ca.crt" --silent --output /dev/null \
  --write-out '%{http_code}' https://gateway-ci.test:24444/admin/agents)
test "$status" = 404
python3 - "$work/plan.json" <<'PY'
import sys
import time
from pathlib import Path
sys.path.insert(0, "deploy")
import diagnostics
import settings
plan = settings.read_json(sys.argv[1])
deadline = time.monotonic() + 20
while True:
    try:
        diagnostics.turn_probe(Path(plan["directory"]), plan)
        break
    except (ValueError, OSError):
        if time.monotonic() >= deadline:
            raise
        time.sleep(1)
PY

imposter-server status --instance ci-check --json | python3 -c \
  'import json,sys; report=json.load(sys.stdin); assert report["services"]["proxy"]["ActiveState"]=="active"; assert report["services"]["turn"]["ActiveState"]=="active"'
imposter-server uninstall --instance ci-check --yes
test -d "$base/state/gateway"
test -s "$base/config/secrets/gateway"
test ! -e /etc/systemd/system/imposter-ci-check-proxy.service
printf '%s\n' 'Ubuntu installer preflight, dependencies, supervised TLS proxy, coturn allocation and preserving uninstall passed.'

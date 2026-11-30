#!/usr/bin/env bash
# Exercise a fresh, installer-managed systemd stack on a GitHub-hosted Ubuntu runner.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
test "${GITHUB_ACTIONS:-}" = true
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test "${RELEASE_REVISION:-}" = 8dc851efeaefe6103b6aa256749bc1aa96b48730
test $# = 2
mode=$1
hwc=$(realpath "$2")
umask 077
work="$RUNNER_TEMP/installed-multiplayer"
evidence="$RUNNER_TEMP/installed-evidence"
base=/srv/imposter-hosted-test
name=hosted-test
unit="imposter-$name"
mkdir -p "$work" "$evidence"
runner="$PWD/deploy/installed-multiplayer-probe.py"

if [[ $mode == prepare ]]; then
  test ! -e "$base"
  # The production validators exclude the control's CI hostname. Change only
  # this throwaway checkout, preserving canonical HTTPS and normal TLS checks.
  python3 - <<'PY'
from pathlib import Path
for file, token in (
    ("deploy/settings.py", 'and host != "dev-test-bootstrap2.holochain.org",'),
    ("release/browser-alpha/deploy.py", "and host != CI_BOOTSTRAP,"),
):
    path = Path(file)
    text = path.read_text()
    assert text.count(token) == 1
    path.write_text(text.replace(token, 'and (host != "dev-test-bootstrap2.holochain.org" or '
                                     '(not origin and value == "https://dev-test-bootstrap2.holochain.org/")),'))
PY
  bind=$(hostname -I | awk '{print $1}')
  printf '%s game-lab.test gateway-lab.test\n' "$bind" | sudo tee -a /etc/hosts >/dev/null
  jq --arg bind "$bind" --arg base "$base" --arg revision "$RELEASE_REVISION" '
    . + {name:"hosted-test", directory:$base, bind:$bind, revision:$revision,
         frontend_origin:"https://game-lab.test:27443", gateway_origin:"https://gateway-lab.test:27444",
         bootstrap_url:"https://dev-test-bootstrap2.holochain.org/", relay_url:"https://dev-test-bootstrap2.holochain.org/"}
  ' deploy/config.example.json > "$work/plan.json"

  for role in native gateway; do
    sudo install -d "/etc/systemd/system/$unit-$role.service.d"
    printf '%s\n' '[Service]' 'Environment=RUST_LOG=warn,kitsune2=debug,iroh::_events::relay::connected=debug' |
      sudo tee "/etc/systemd/system/$unit-$role.service.d/90-acceptance.conf" >/dev/null
  done

  sudo bash deploy/install.sh --config "$work/plan.json" --yes > "$work/bootstrap.local.log" 2>&1 ||
    { echo 'INSTALLER_BOOTSTRAP=FAIL'; exit 1; }
  for attempt in {1..30}; do
    if sudo imposter-server ca --instance "$name" --output "$work/frontend-ca.crt" 2>/dev/null; then break; fi
    sleep 1
  done
  sudo install -m 0644 "$work/frontend-ca.crt" /usr/local/share/ca-certificates/imposter-hosted-frontend.crt
  sudo update-ca-certificates >/dev/null
  mkdir -p "$HOME/.pki/nssdb"
  if [[ ! -f "$HOME/.pki/nssdb/cert9.db" ]]; then
    certutil -N --empty-password -d "sql:$HOME/.pki/nssdb"
  fi
  certutil -A -d "sql:$HOME/.pki/nssdb" -n 'Imposter hosted frontend' -t 'C,,' -i "$work/frontend-ca.crt"
  for profile in host guest-a guest-b firefox; do mkdir "$work/$profile"; done
  certutil -N --empty-password -d "sql:$work/firefox"
  certutil -A -d "sql:$work/firefox" -n 'Imposter hosted frontend' -t 'C,,' -i "$work/frontend-ca.crt"

  chrome="$hwc/packages/extension/dist-chrome"
  python3 - "$chrome" "$work" <<'PY'
from pathlib import Path
import sys
sys.path.insert(0, "release/browser-alpha")
from package import archive_extension
archive_extension(Path(sys.argv[1]), Path(sys.argv[2]) / "chromium-hwc.zip")
PY
  curl --silent --show-error --fail https://game-lab.test:27443/chromium-hwc.zip -o "$work/served-hwc.zip"
  cmp "$work/chromium-hwc.zip" "$work/served-hwc.zip"
  jq -n --arg work "$work" --arg hwc "$hwc" --arg chrome "$chrome" --arg runner "$runner" '{
    mode:"operator", installedRunner:$runner, frontend:"https://game-lab.test:27443",
    gateway:"https://gateway-lab.test:27444", profiles:([$work] | [.[0]+"/host", .[0]+"/guest-a", .[0]+"/guest-b", .[0]+"/firefox"]),
    hwc:$hwc, chromiumExtension:$chrome, hostFile:($work+"/host-proof")
  }' > "$work/browsers.json"
  node ci/alpha-operator/mixed-browser.mjs installed-enrol "$work/browsers.json" "$evidence/enrolment.json"
  host=$(cut -d . -f 1 < "$work/host-proof")
  printf 'OPERATOR_HOST_KEY=%s\nOPERATOR_NETWORK_SEED=g1.%s.%s\n' "$host" "$host" "$(openssl rand -hex 16)" >> "$GITHUB_ENV"
  exit
fi

case "$mode" in preflight|lobby|round) ;; *) exit 2 ;; esac
distribution="$RUNNER_TEMP/distribution"
bundle="$RUNNER_TEMP/operator-release"
manifest=$(jq -er .manifest_sha256 "$distribution/release-record.json")
archive_sha=$(jq -er .artifact_sha256 "$distribution/release-record.json")
/usr/bin/time -f 'elapsed_seconds=%e peak_rss_kib=%M cpu=%P' -o "$evidence/install-resources.txt" \
  sudo bash deploy/install.sh --config "$work/plan.json" --yes --archive "$distribution/imposter-operator.tar.gz" \
    --artifact-sha256 "$archive_sha" --manifest-sha256 "$manifest" --host-proof-file "$work/host-proof" \
    > "$work/install.local.log" 2>&1 || { echo 'INSTALLER_ACTIVATION=FAIL'; exit 1; }
jq -e --arg sha "$manifest" \
  '.phase == "installed" and .active_release.manifest_sha256 == $sha' \
  <(sudo imposter-server status --instance "$name" --json) >/dev/null
jq -e --arg host "$OPERATOR_HOST_KEY" --arg seed "$OPERATOR_NETWORK_SEED" \
  '.game.host_agent_pub_key == $host and .game.network_seed == $seed' "$bundle/release-manifest.json" >/dev/null
sudo imposter-server doctor --instance "$name" --json > "$work/doctor.local.json"
jq -e 'all(.checks[]; .ok)' "$work/doctor.local.json" >/dev/null
jq '{checks: (.checks | map_values(.ok)), multiplayer_acceptance}' "$work/doctor.local.json" > "$evidence/infrastructure.json"
cmp "$work/chromium-hwc.zip" "$bundle/chromium-hwc.zip"
unzip -q "$bundle/firefox-desktop-hwc.zip" -d "$work/firefox-extension"
jq --arg path "$work/firefox-extension" --arg dna "$(jq -er .game.dna_hash "$bundle/release-manifest.json")" \
  --arg host "$OPERATOR_HOST_KEY" --arg seed "$OPERATOR_NETWORK_SEED" \
  '. + {firefoxExtension:$path, dna:$dna, host:$host, seed:$seed}' "$work/browsers.json" > "$work/round.json"

sudo python3 -I "$runner" network "$evidence/network.json"
"$RUNNER_TEMP/geckodriver" --host 127.0.0.1 --port 4444 > "$work/geckodriver.local.log" 2>&1 &
driver=$!
trap 'kill "$driver" 2>/dev/null || true' EXIT
for attempt in {1..30}; do
  if curl -fsS http://127.0.0.1:4444/status | jq -e .value.ready >/dev/null; then break; fi
  sleep 1
done
node ci/alpha-operator/mixed-browser.mjs "$mode" "$work/round.json" "$evidence/browser-stages.json"

#!/usr/bin/env bash
# Own a nested disposable VM for the installed terminal history and TURN test.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
test "${ACCEPTANCE_STAGE:-}" = reboot
test $# = 1
umask 077
work="$RUNNER_TEMP/imposter-qemu"
workspace=/home/ubuntu/acceptance
port=2223
install -d -m 0700 "$work"
guest() { ssh -F "$work/ssh.conf" candidate "$@"; }
guest_environment="PATH=$workspace/tools:/usr/bin:/bin GITHUB_ACTIONS=true RUNNER_ENVIRONMENT=github-hosted ACCEPTANCE_STAGE=reboot RELEASE_REVISION=$RELEASE_REVISION GITHUB_WORKSPACE=$workspace RUNNER_TEMP=$workspace/runtime GITHUB_ENV=$workspace/input.env PLAYWRIGHT_BROWSERS_PATH=$workspace/playwright FIREFOX_BIN=$workspace/firefox/firefox PYTHONDONTWRITEBYTECODE=1"
collect() {
  # Only the runner's anonymous reports are copied out of the guest.
  for part in installed-evidence installed-evidence-after; do
    if guest "test -d ~/acceptance/runtime/$part"; then
      mkdir -p "$RUNNER_TEMP/installed-evidence/$part"
      guest "tar -C ~/acceptance/runtime/$part -cf - ." |
        tar -C "$RUNNER_TEMP/installed-evidence/$part" -xf -
    fi
  done
}
vm_timeout() {
  local deadline=$((SECONDS + 420))
  while (( SECONDS < deadline )); do
    if guest 'true' >/dev/null 2>&1; then return 0; fi
    sleep 3
  done
  echo 'DISPOSABLE_VM_SSH=FAIL'
  return 1
}

case "$1" in
prepare)
  sudo apt-get update
  sudo apt-get install -y qemu-system-x86 qemu-utils cloud-image-utils
  image=noble-server-cloudimg-amd64.img
  image_url=https://cloud-images.ubuntu.com/noble/current
  curl -fsS --retry 3 "$image_url/SHA256SUMS" -o "$work/SHA256SUMS"
  curl -fsS --retry 3 "$image_url/$image" -o "$work/$image"
  (cd "$work" && awk -v wanted="$image" '$2 == "*" wanted || $2 == wanted' SHA256SUMS | sha256sum --check)
  qemu-img create -f qcow2 -F qcow2 -b "$work/$image" "$work/candidate.qcow2" 58G

  ssh-keygen -q -t ed25519 -N '' -f "$work/login"
  ssh-keygen -q -t ed25519 -N '' -f "$work/host"
  {
    printf '%s\n' '#cloud-config' 'ssh_pwauth: false' 'users: [default]' 'ssh_authorized_keys:'
    printf '  - %s\n' "$(cut -d ' ' -f 1-2 "$work/login.pub")"
    printf '%s\n' 'ssh_keys:' '  ed25519_private: |'
    sed 's/^/    /' "$work/host"
    printf '  ed25519_public: %s\n' "$(cut -d ' ' -f 1-2 "$work/host.pub")"
  } > "$work/user-data"
  printf 'instance-id: imposter-reboot-ci\nlocal-hostname: imposter-reboot-ci\n' > "$work/meta-data"
  cloud-localds "$work/seed.img" "$work/user-data" "$work/meta-data"
  printf '[127.0.0.1]:%s %s\n' "$port" "$(cut -d ' ' -f 1-2 "$work/host.pub")" > "$work/known_hosts"
  cat > "$work/ssh.conf" <<CFG
Host candidate
    HostName 127.0.0.1
    Port $port
    User ubuntu
    IdentityFile $work/login
    UserKnownHostsFile $work/known_hosts
    StrictHostKeyChecking yes
    IdentitiesOnly yes
    BatchMode yes
    ConnectTimeout 4
CFG
  mkdir -p "$RUNNER_TEMP/installed-evidence"
  if [[ -c /dev/kvm ]]; then
    accel=(-accel kvm -cpu host)
    printf '%s\n' 'KVM' > "$RUNNER_TEMP/installed-evidence/vm-acceleration.txt"
  else
    accel=(-accel tcg,thread=multi -cpu max)
    printf '%s\n' 'TCG' > "$RUNNER_TEMP/installed-evidence/vm-acceleration.txt"
  fi
  sudo qemu-system-x86_64 "${accel[@]}" -m 10240 -smp 4 -display none -daemonize \
    -pidfile "$work/qemu.pid" -serial "file:$work/serial.local.log" \
    -drive "file=$work/candidate.qcow2,if=virtio,format=qcow2" -cdrom "$work/seed.img" \
    -nic "user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:$port-:22"
  vm_timeout
  guest 'cloud-init status --wait'
  guest 'mkdir -p ~/acceptance/runtime ~/acceptance/tools && sudo install -d /nix'
  echo 'DISPOSABLE_UBUNTU_VM_BOOTED=PASS'
  tar -C "$GITHUB_WORKSPACE" --exclude=.git -cf - installer-checks hwc | guest 'tar -C ~/acceptance -xf -'
  tar -C "$HOME/.cache" -cf - ms-playwright | guest 'tar -C ~/acceptance -xf - && mv ~/acceptance/ms-playwright ~/acceptance/playwright'
  tar -C "$(dirname "$(realpath "$FIREFOX_BIN")")" -cf - . | guest 'mkdir -p ~/acceptance/firefox && tar -C ~/acceptance/firefox -xf -'
  scp -F "$work/ssh.conf" "$(command -v node)" candidate:acceptance/tools/node
  scp -F "$work/ssh.conf" "$RUNNER_TEMP/geckodriver" candidate:acceptance/runtime/geckodriver
  guest "sudo apt-get update && sudo apt-get install -y jq libnss3-tools pulseaudio pulseaudio-utils unzip time && \
    $guest_environment $workspace/tools/node $workspace/hwc/node_modules/playwright/cli.js install-deps chromium firefox && \
    $workspace/firefox/firefox --headless --version"
  trap collect EXIT
  guest "$guest_environment bash $workspace/installer-checks/deploy/test-installed-multiplayer.sh prepare $workspace/hwc"
  guest 'cat ~/acceptance/input.env' | while IFS= read -r line; do
    if [[ ! $line =~ ^(OPERATOR_HOST_KEY=uhCAk[A-Za-z0-9_-]{48}|OPERATOR_NETWORK_SEED=g1\.uhCAk[A-Za-z0-9_-]{48}\.[0-9a-f]{32})$ ]]; then
      exit 1
    fi
    printf '%s\n' "$line"
  done >> "$GITHUB_ENV"
  ;;
run)
  trap collect EXIT
  tar -C "$GITHUB_WORKSPACE" -cf - source/ui/package.json source/ui/node_modules |
    guest 'tar -C ~/acceptance -xf -'
  tar -C "$RUNNER_TEMP" -cf - distribution operator-release |
    guest 'tar -C ~/acceptance/runtime -xf -'
  guest "set -a; source $workspace/input.env; set +a; $guest_environment bash \
    $workspace/installer-checks/deploy/test-installed-multiplayer.sh reboot $workspace/hwc"
  guest "sudo env IMPOSTER_DISPOSABLE_UBUNTU=1 python3 $workspace/installer-checks/deploy/test-vm-reboot.py \
    before hosted-test $workspace/private-vm.json"
  previous_boot=$(guest 'cat /proc/sys/kernel/random/boot_id')
  guest 'sudo systemctl reboot' || true
  deadline=$((SECONDS + 420))
  boot_changed=false
  while (( SECONDS < deadline )); do
    current_boot=$(guest 'cat /proc/sys/kernel/random/boot_id' 2>/dev/null || true)
    if [[ -n $current_boot && $current_boot != "$previous_boot" ]]; then
      boot_changed=true
      break
    fi
    sleep 3
  done
  "$boot_changed"
  echo 'NESTED_VM_NEW_KERNEL_BOOT=PASS'
  guest 'for attempt in {1..90}; do
    if sudo imposter-server doctor --instance hosted-test --json >/dev/null 2>&1; then exit 0; fi
    sleep 2
  done
  echo "POST_REBOOT_INSTALLED_HEALTH=FAIL"
  exit 1'
  guest "sudo env IMPOSTER_DISPOSABLE_UBUNTU=1 python3 $workspace/installer-checks/deploy/test-vm-reboot.py \
    after hosted-test $workspace/private-vm.json"
  guest "set -a; source $workspace/input.env; set +a; $guest_environment bash \
    $workspace/installer-checks/deploy/test-installed-multiplayer.sh history $workspace/hwc"
  ;;
*) exit 2 ;;
esac

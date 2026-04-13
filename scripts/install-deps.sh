#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

SYSTEM_ONLY=0
WORKSPACE_ONLY=0
SKIP_BUILD=0
ASSUME_YES=0

log() {
  printf '[install-deps] %s\n' "$*"
}

warn() {
  printf '[install-deps] warning: %s\n' "$*" >&2
}

die() {
  printf '[install-deps] error: %s\n' "$*" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Usage: scripts/install-deps.sh [options]

Installs system dependencies and JavaScript workspace dependencies for SteamDeck-DualBoot.

Options:
  --system-only     Install only OS-level packages
  --workspace-only  Install only pnpm workspace dependencies
  --skip-build      Skip "pnpm build" after installing workspace dependencies
  -y, --yes         Non-interactive mode where supported
  -h, --help        Show this help text

Notes:
  - SteamOS is Arch-based. System package installation may require:
      sudo steamos-readonly disable
  - This script does not modify partitions or EFI state.
  - It installs tools required by the project, then runs "pnpm install".
EOF
}

while (($# > 0)); do
  case "$1" in
    --system-only)
      SYSTEM_ONLY=1
      ;;
    --workspace-only)
      WORKSPACE_ONLY=1
      ;;
    --skip-build)
      SKIP_BUILD=1
      ;;
    -y|--yes)
      ASSUME_YES=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "Unknown option: $1"
      ;;
  esac
  shift
done

if [[ "${SYSTEM_ONLY}" -eq 1 && "${WORKSPACE_ONLY}" -eq 1 ]]; then
  die "--system-only and --workspace-only cannot be used together."
fi

require_command() {
  command -v "$1" >/dev/null 2>&1 || die "Required command not found: $1"
}

run_as_root() {
  if [[ "$(id -u)" -eq 0 ]]; then
    "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo "$@"
  else
    die "This step requires root privileges, and sudo is not available."
  fi
}

detect_os() {
  if [[ -r /etc/os-release ]]; then
    . /etc/os-release
    OS_ID="${ID:-unknown}"
    OS_LIKE="${ID_LIKE:-}"
    PRETTY_NAME_VALUE="${PRETTY_NAME:-unknown}"
  else
    OS_ID="unknown"
    OS_LIKE=""
    PRETTY_NAME_VALUE="unknown"
  fi
}

install_arch_packages() {
  local packages=(
    nodejs
    npm
    pnpm
    util-linux
    parted
    gptfdisk
    efibootmgr
    e2fsprogs
    btrfs-progs
    gawk
    sed
    grep
    git
  )

  local args=(-Sy --needed)
  if [[ "${ASSUME_YES}" -eq 1 ]]; then
    args+=("--noconfirm")
  fi

  if [[ "${OS_ID}" == "steamos" ]]; then
    warn "SteamOS detected. If pacman fails due to a read-only root filesystem, run:"
    warn "  sudo steamos-readonly disable"
  fi

  log "Installing Arch-based packages: ${packages[*]}"
  run_as_root pacman "${args[@]}" "${packages[@]}"
}

install_debian_packages() {
  local packages=(
    curl
    ca-certificates
    git
    nodejs
    npm
    util-linux
    parted
    gdisk
    efibootmgr
    e2fsprogs
    btrfs-progs
    gawk
    sed
    grep
  )

  local update_args=()
  local install_args=(-y)
  if [[ "${ASSUME_YES}" -eq 0 ]]; then
    install_args=()
  fi

  log "Refreshing apt package metadata"
  run_as_root apt-get update "${update_args[@]}"
  log "Installing Debian-based packages: ${packages[*]}"
  run_as_root apt-get install "${install_args[@]}" "${packages[@]}"
}

install_system_dependencies() {
  detect_os
  log "Detected OS: ${PRETTY_NAME_VALUE}"

  if command -v pacman >/dev/null 2>&1; then
    install_arch_packages
    return
  fi

  if command -v apt-get >/dev/null 2>&1; then
    install_debian_packages
    return
  fi

  die "Unsupported package manager. This script currently supports pacman and apt-get."
}

ensure_corepack_and_pnpm() {
  require_command node

  if ! command -v corepack >/dev/null 2>&1; then
    die "corepack is not available. Install a Node.js distribution that includes corepack."
  fi

  log "Enabling corepack"
  corepack enable

  if ! command -v pnpm >/dev/null 2>&1; then
    log "Activating pnpm through corepack"
    corepack prepare pnpm@10.4.1 --activate
  fi

  require_command pnpm
}

check_node_version() {
  local version major
  version="$(node -p 'process.versions.node')"
  major="${version%%.*}"

  if [[ "${major}" -lt 22 ]]; then
    warn "Detected Node.js ${version}. The project expects Node.js 22+."
    warn "The install will continue, but build or runtime issues are possible."
  else
    log "Detected Node.js ${version}"
  fi
}

install_workspace_dependencies() {
  ensure_corepack_and_pnpm
  check_node_version

  log "Installing workspace dependencies with pnpm"
  (
    cd "${REPO_ROOT}"
    pnpm install
  )

  if [[ "${SKIP_BUILD}" -eq 0 ]]; then
    log "Building the workspace"
    (
      cd "${REPO_ROOT}"
      pnpm build
    )
  fi
}

main() {
  if [[ "${WORKSPACE_ONLY}" -eq 0 ]]; then
    install_system_dependencies
  fi

  if [[ "${SYSTEM_ONLY}" -eq 0 ]]; then
    install_workspace_dependencies
  fi

  log "Dependency installation finished."
}

main

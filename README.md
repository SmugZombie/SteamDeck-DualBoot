# SteamDeck-DualBoot

Safety-first Steam Deck dual-boot preparation for shrinking the SteamOS data partition, leaving clean unallocated space for a second OS, and managing a graphical UEFI boot manager.

## Warning

This project modifies partition tables, filesystems, and EFI boot state.
That can cause data loss, boot failure, or a fully unbootable device if anything goes wrong.
Do not use it without a verified backup and a recovery path you understand.

`inspect` is non-destructive.
`plan` is non-destructive.
`apply`, `install-bootmanager`, `repair`, and `uninstall-bootmanager` can change system state.

## Repository Tree

```text
.
├── apps
│   └── cli
│       └── src
│           └── index.ts
├── assets
│   └── clover
│       ├── CLOVERX64.efi
│       ├── README.md
│       └── config.plist
├── packages
│   ├── bootmanagers
│   │   └── src
│   │       ├── clover-provider.ts
│   │       ├── index.ts
│   │       ├── provider.ts
│   │       └── refind-provider.ts
│   ├── core
│   │   └── src
│   │       ├── command-runner.ts
│   │       ├── filesystem-strategies.ts
│   │       ├── health.ts
│   │       ├── index.ts
│   │       ├── json-file-store.ts
│   │       └── recovery.ts
│   ├── disk
│   │   └── src
│   │       ├── disk-inspector.ts
│   │       ├── index.ts
│   │       ├── parsers.ts
│   │       ├── resize-executor.ts
│   │       └── resize-planner.ts
│   ├── efi
│   │   └── src
│   │       ├── efi-service.ts
│   │       └── index.ts
│   ├── platform-steamdeck
│   │   └── src
│   │       ├── index.ts
│   │       └── steamdeck-detector.ts
│   └── shared
│       └── src
│           ├── errors.ts
│           ├── format.ts
│           ├── index.ts
│           ├── json.ts
│           ├── logger.ts
│           └── models.ts
├── tests
│   ├── command-runner.test.ts
│   ├── parsers.integration.test.ts
│   ├── provider-interface.test.ts
│   ├── resize-planner.test.ts
│   └── steamdeck-detector.test.ts
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── tsconfig.json
└── vitest.config.ts
```

## Supported Scope

- Steam Deck inspection and destructive-operation gating through `SteamDeckDetector`
- GPT-based disk inspection using `lsblk`, `blkid`, `parted`, and `sgdisk`
- Safe resize planning for `ext4` and `btrfs`
- Saved JSON plan files and recovery note generation
- Step-by-step apply that revalidates before touching partitions
- EFI mounting and `efibootmgr` integration through a dedicated service
- Clover provider with project-managed metadata and fail-closed install behavior
- rEFInd provider scaffold through the same provider interface
- CLI-first architecture with reusable services for a later GUI

## Unsupported Scope

- Installing Windows, another Linux distro, or distro-specific drivers
- Inventing custom partition manipulation outside standard Linux tooling
- Automatically bypassing ambiguous hardware or partition state
- Running destructive operations on systems that do not confidently identify as Steam Deck hardware
- Shipping a real Clover EFI binary in this repository

## Install

1. Install Node.js 22+ and `pnpm`.
2. Install Linux tools used by the services:
   `lsblk`, `findmnt`, `blkid`, `parted`, `sgdisk`, `efibootmgr`, `mount`, `umount`, `resize2fs`, and `btrfs`.
3. Install workspace dependencies:

```bash
./scripts/install-deps.sh
```

Manual alternative:

```bash
pnpm install
pnpm build
```

Run the CLI during development:

```bash
pnpm dev inspect
```

Run the built CLI:

```bash
node apps/cli/dist/index.js inspect
```

## Development

```bash
pnpm install
pnpm build
pnpm test
```

There is also a helper installer:

```bash
./scripts/install-deps.sh
./scripts/install-deps.sh --system-only
./scripts/install-deps.sh --workspace-only
```

The CLI stays thin by design. All risky logic lives in reusable services under `packages/*`.

## Command Examples

Inspect only:

```bash
pnpm dev inspect
```

Create a plan for 120 GiB of unallocated space:

```bash
pnpm dev plan --free-gib 120
```

Create a plan using a percentage:

```bash
pnpm dev plan --percent 30
```

Apply a saved plan:

```bash
pnpm dev apply --plan-file ./steamdeck-dualboot-plan-123456.json
```

Install Clover after replacing the placeholder EFI loader:

```bash
pnpm dev install-bootmanager --provider clover
```

Health and repair:

```bash
pnpm dev doctor
pnpm dev repair --provider clover
pnpm dev uninstall-bootmanager --provider clover
```

## Dry-Run Examples

```bash
pnpm dev --dry-run inspect
pnpm dev --dry-run plan --free-gib 80
pnpm dev --dry-run apply --plan-file ./steamdeck-dualboot-plan-123456.json --yes-text "SHRINK /dev/nvme0n1p8"
pnpm dev --dry-run install-bootmanager --provider clover
```

## Recovery Notes

- `plan` writes a human-readable recovery text file next to the generated plan.
- `apply` writes a second recovery text file describing the finished run.
- Boot manager install stores project metadata in `EFI/steamdeck-dualboot/metadata.json`.
- `uninstall-bootmanager` checks that metadata before removing project-managed Clover assets.

## Safety Model

- Inspection never modifies the system.
- Planning and execution are separated by a saved `ResizePlan`.
- Apply refuses to improvise outside the saved plan.
- Destructive operations require:
  - Steam Deck validation
  - GPT validation
  - EFI validation
  - plan replay validation
  - explicit typed confirmation
  - step-by-step execution
- Unsupported or ambiguous state stops the workflow immediately.
- `assets/clover/CLOVERX64.efi` is a placeholder, so real Clover install is blocked until you replace it with a real loader.

## Architecture Overview

- `apps/cli`: `commander` CLI, prompts, text formatting, and JSON/plain-text output
- `packages/shared`: domain models, zod schemas, formatting helpers, and errors
- `packages/core`: typed command runner, JSON file helpers, recovery note helpers, and filesystem strategy interfaces
- `packages/platform-steamdeck`: Steam Deck hardware detection
- `packages/disk`: inspection, Linux command parsers, planning, and plan-bound execution
- `packages/efi`: EFI partition mounting, metadata, and boot entry handling
- `packages/bootmanagers`: provider abstraction with Clover and rEFInd implementations

## Future GUI Plan

The current architecture is intended to power a future Tauri + React GUI without moving destructive logic into the frontend.
The GUI can call the same reusable services for:

- system inspection
- plan generation
- explicit plan review
- apply progress display
- doctor and repair flows

## TODOs For Real Hardware Validation

- Verify Steam Deck model coverage across LCD and OLED variants with more DMI samples
- Validate live `btrfs` resize behavior on current SteamOS images
- Validate the safest supported workflow for `ext4` shrinking on Deck recovery media
- Replace the placeholder Clover asset workflow with a vetted asset distribution strategy
- Complete real bundled rEFInd asset support behind the existing provider interface

#!/usr/bin/env bash
# From the checkout root. Read committed sources, not host node_modules or dist.
set -euo pipefail
sha=$(git -C "$PWD" rev-parse --verify "${1:-HEAD}^{commit}")
probe="$PWD/tooling/governance/node-toolchain-compatibility"
for arch in arm64 amd64; do
  echo "source=$sha linux/$arch"
  git -C "$PWD" archive "$sha" |
    docker --context desktop-linux run -i --rm --name "fluo-4888-$arch-$$" \
      --platform "linux/$arch" --cpus 4 --memory 6g \
      --mount "type=bind,src=$probe,dst=/probe,readonly" \
      node:24.21.0-bookworm timeout 3600 bash /probe/linux.sh "${arch/amd64/x64}"
done

#!/usr/bin/env bash
# Only inside run.sh's disposable container.
set -euo pipefail
arch=$1
test "$(node -p 'process.platform + "/" + process.arch')" = "linux/$arch"
test "$(node -v)" = v24.21.0
test "$(npm -v)" = 11.19.0
export CI=true npm_config_manage_package_manager_versions=false
cd "$(mktemp -d)"
root=$PWD
dd of=source.tar bs=1M status=none
tar -xf source.tar tooling/ci/environment.lock.json
lock=./tooling/ci/environment.lock.json
pnpm_sha=$(node -p "require('$lock').pnpm.sha512")
if [[ $arch == x64 ]]; then
  pnpm_sha=15b5e3cc5c56c51c66360783e8cebf6081d0b80fb3dff872be53ea0afadf7bc68dd2f7a4bfe414a7b16bbad230a9dda2aa1392b995901c24ee95174257f433ea
fi
curl -fsSL --max-time 120 "https://registry.npmjs.org/@pnpm/exe.linux-$arch/-/exe.linux-$arch-12.31.0.tgz" -o pnpm.tgz
echo "$pnpm_sha  pnpm.tgz" | sha512sum -c -
tar -xzf pnpm.tgz --strip-components=1 package/pnpm
export PATH="$root:$PATH"
test "$(pnpm -v)" = 12.31.0
echo "pnpm=$(command -v pnpm) 12.31.0 npm=$(realpath "$(command -v npm)") 11.19.0"

get_node() {
  local version=$1 file="node-v$1-linux-$arch.tar.xz" url="https://nodejs.org/dist/v$1"
  mkdir "$version"
  curl -fsSL --max-time 120 "$url/$file" -o "$file"
  curl -fsSL --max-time 30 "$url/SHASUMS256.txt" | grep -F "  $file" | sha256sum -c -
  if [[ $arch == arm64 && -n ${2:-} ]]; then
    echo "$(node -p "require('$lock').node.$2.sha256")  $file" | sha256sum -c -
  fi
  tar -xJf "$file" -C "$version" --strip-components=2 "${file%.tar.xz}/bin/node"
  test "$("$version/node" -v)" = "v$version"
}

get_node 24.11.0 compat24
get_node 26.10.0 compat26
packages=(auth config core di diagnostics http persistence platform-nodejs runtime testing validation vite)
filters=()
for package in "${packages[@]}"; do filters+=(--filter "@fluojs/$package"); done
for role in primary compat24 compat26; do
  version=$(node -p "require('$lock').node.$role.version")
  mkdir "$role" "$role-packs"
  tar -xf source.tar -C "$role"
  (
    if [[ $role != primary ]]; then export PATH="$root/$version:$PATH"; fi
    cd "$role"
    echo "$role $(node -v) $(command -v node)"
    test "$(node -v)" = "v$version"
    pnpm install --frozen-lockfile
    pnpm -r "${filters[@]}" run build
    for package in "${packages[@]}"; do
      pnpm -C "packages/$package" pack --silent --out "$root/$role-packs/$package.tgz"
    done
    echo "$role install=0 build=0 pack=0"
    if [[ $role == primary ]]; then
      node tooling/testing/node-runtime-floor.mjs --bundle --dist --output "$root/floor"
      cp tooling/testing/node-runtime-floor.mjs "$root/floor/"
      (cd "$root/floor" && "$root/24.11.0/node" node-runtime-floor.mjs runtime-floor-exercise.mjs)
      echo "floor $root/24.11.0/node bundle=0 runtime=0"
    fi
    cd "$root"
    node /probe/consumer.mjs "$role-packs" supported
  )
done

for version in 24.{0..10}.0 25.9.0 27.0.0-alpha.0.6.0; do
  get_node "$version"
  PATH="$root/$version:$PATH" node /probe/consumer.mjs primary-packs control
done

#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ "$(uname -s)" != Darwin ]]; then
 echo "Нужна macOS." >&2
 exit 1
fi
for tool in node npm cargo rustc xcrun; do
 if ! command -v "$tool" >/dev/null; then
   echo "Не установлен $tool. Нужны Node.js 22.12+, Rust stable и Xcode Command Line Tools." >&2
   exit 1
 fi
done
xcrun --find clang >/dev/null
test -f dist/index.html
if [[ "$(uname -m)" == arm64 ]]; then
 target=arm64
else
 target=x64
fi
node scripts/tdlib.mjs "$target"
codesign --force --sign - src-tauri/tdlib/libtdjson.dylib
npm install --prefix .build-tools --ignore-scripts --no-audit --no-fund @tauri-apps/cli@2.13.1
cargo test --locked --release --manifest-path src-tauri/Cargo.toml
node .build-tools/node_modules/@tauri-apps/cli/tauri.js build --ci --bundles app,dmg --config '{"build":{"beforeBuildCommand":""},"bundle":{"macOS":{"signingIdentity":"-"}}}'
node scripts/mcp-smoke.mjs src-tauri/target/release/bundle/macos/Contact.app/Contents/MacOS/contact
printf '\nГотово. Файл установки находится в %s/src-tauri/target/release/bundle/dmg/\n' "$PWD"

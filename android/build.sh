#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
cd "$ROOT"

if [ -x "./gradlew" ]; then
  if command -v aapt2 >/dev/null 2>&1 && [ "$(uname -m)" = "aarch64" ]; then
    exec ./gradlew -Pandroid.aapt2FromMavenOverride="$(command -v aapt2)" assembleDebug
  fi
  exec ./gradlew assembleDebug
fi
if command -v gradle >/dev/null 2>&1; then
  if command -v aapt2 >/dev/null 2>&1 && [ "$(uname -m)" = "aarch64" ]; then
    exec gradle -Pandroid.aapt2FromMavenOverride="$(command -v aapt2)" assembleDebug
  fi
  exec gradle assembleDebug
fi

echo "Gradle is missing."
echo "Install Android Studio/SDK and run: gradle wrapper --gradle-version 8.7"
echo "Then run: ./gradlew assembleDebug"
exit 1

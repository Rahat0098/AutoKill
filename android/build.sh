#!/usr/bin/env sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
cd "$ROOT"

if [ -x "./gradlew" ]; then
  exec ./gradlew assembleDebug
fi
if command -v gradle >/dev/null 2>&1; then
  exec gradle assembleDebug
fi

echo "Gradle is missing."
echo "Install Android Studio/SDK and run: gradle wrapper --gradle-version 8.7"
echo "Then run: ./gradlew assembleDebug"
exit 1

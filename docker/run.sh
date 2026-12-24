#!/usr/bin/env bash
# Runs a command inside the build container (Node 24 + JDK 21) using your Android SDK.
set -e
cd "$(dirname "$0")/.."
podman image exists mudflap-build || podman build -t mudflap-build -f docker/Containerfile docker
exec podman run --rm --init --network host --security-opt label=disable \
  -v "$PWD":/work -v mudflap-cache:/cache -v "${ANDROID_SDK:-$HOME/Android/Sdk}":/sdk:ro \
  -e HOME=/cache -e ANDROID_HOME=/sdk -e GRADLE_USER_HOME=/cache/gradle -e ANDROID_USER_HOME=/work/.android \
  -w /work mudflap-build bash -c "$*"

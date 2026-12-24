#!/usr/bin/env bash
set -euo pipefail

xattr -rc native-juce || true

build_arch() {
  local ARCH="$1"
  local LABEL="$2"
  local BUILD_DIR="build-mac-${ARCH}"
  local OUT_DIR="stageon-mac-out-${ARCH}"
  local EXTRA_ARGS=()

  if [ -d "build-mac-x86_64/_deps/juce-src" ]; then
    EXTRA_ARGS+=("-DFETCHCONTENT_SOURCE_DIR_JUCE=$PWD/build-mac-x86_64/_deps/juce-src")
  fi
  if [ -d "build-mac-x86_64/_deps/stb-src" ]; then
    EXTRA_ARGS+=("-DFETCHCONTENT_SOURCE_DIR_STB=$PWD/build-mac-x86_64/_deps/stb-src")
  fi

  echo "=== Configuring macOS ${LABEL} (${ARCH}) ==="
  cmake -S native-juce -B "$BUILD_DIR" -G Xcode \
    -DCMAKE_OSX_ARCHITECTURES="$ARCH" \
    -DCMAKE_OSX_DEPLOYMENT_TARGET="12.0" \
    -DCMAKE_XCODE_ATTRIBUTE_ONLY_ACTIVE_ARCH=NO \
    -DCMAKE_XCODE_ATTRIBUTE_CODE_SIGNING_ALLOWED=NO \
    -DCMAKE_XCODE_ATTRIBUTE_CODE_SIGN_IDENTITY="" \
    -DCMAKE_XCODE_ATTRIBUTE_CODE_SIGN_STYLE=Manual \
    ${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"}

  echo "=== Building macOS ${LABEL} (${ARCH}) Release ==="
  cmake --build "$BUILD_DIR" --config Release --target StageOn_Standalone StageOn_VST3 --parallel 4

  rm -rf "$OUT_DIR"
  mkdir -p "$OUT_DIR/app" "$OUT_DIR/vst3"

  cp -R "$BUILD_DIR"/*_artefacts/Release/Standalone/*.app "$OUT_DIR/app/"
  cp -R "$BUILD_DIR"/*_artefacts/Release/VST3/*.vst3 "$OUT_DIR/vst3/"

  xattr -cr "$OUT_DIR" || true
  for bundle in "$OUT_DIR"/app/*.app "$OUT_DIR"/vst3/*.vst3; do
    [ -e "$bundle" ] || continue
    codesign --force --deep --sign - "$bundle"
  done

  local APP_BUNDLE VST3_BUNDLE
  APP_BUNDLE="$(ls -d "$OUT_DIR"/app/*.app | head -n 1)"
  VST3_BUNDLE="$(ls -d "$OUT_DIR"/vst3/*.vst3 | head -n 1)"

  ditto -c -k --sequesterRsrc --keepParent "$APP_BUNDLE" "Stage-On-macOS-${LABEL}-App.zip"
  ditto -c -k --sequesterRsrc --keepParent "$VST3_BUNDLE" "Stage-On-macOS-${LABEL}-VST3.zip"
  ls -lh "Stage-On-macOS-${LABEL}-"*.zip
}

build_arch x86_64 Intel
build_arch arm64 ARM64

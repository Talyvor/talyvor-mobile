Pod::Spec.new do |s|
  s.name           = 'TalyvorMls'
  s.version        = '1.0.0'
  s.summary        = "Talyvor Chat's encryption (native/mls), its keys sealed by the Secure Enclave or the Keychain"
  s.license        = 'BUSL-1.1'
  s.author         = 'Talyvor'
  s.homepage       = 'https://github.com/Talyvor/talyvor-mobile'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/Talyvor/talyvor-mobile.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '*.{swift,h}'
  s.public_header_files = 'talyvor_mls.h'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule', 'ENABLE_USER_SCRIPT_SANDBOXING' => 'NO' }
  # The app links native/mls's static library, built for this build's platform and architectures by the phase below.
  s.user_target_xcconfig = {
    'LIBRARY_SEARCH_PATHS' => '$(inherited) "$(PODS_CONFIGURATION_BUILD_DIR)/TalyvorMlsRust"',
    'OTHER_LDFLAGS' => '$(inherited) -ltalyvor_mls',
  }
  # Cargo runs with a clean environment (Xcode's SDKROOT would point the host's build scripts at the iPhone's SDK), from
  # rustup's usual place or CARGO_HOME.
  s.script_phase = {
    name: 'Build native/mls',
    execution_position: :before_compile,
    always_out_of_date: '1',
    script: <<~'SH',
      set -euo pipefail
      cd "$PODS_TARGET_SRCROOT/../../../native/mls"
      out="$PODS_CONFIGURATION_BUILD_DIR/TalyvorMlsRust"
      mkdir -p "$out"
      libs=()
      for arch in $ARCHS; do
        case "$PLATFORM_NAME:$arch" in
          iphoneos:arm64) target=aarch64-apple-ios ;;
          iphonesimulator:arm64) target=aarch64-apple-ios-sim ;;
          iphonesimulator:x86_64) target=x86_64-apple-ios ;;
          *) echo "error: native/mls has no Rust target for $PLATFORM_NAME $arch"; exit 1 ;;
        esac
        env -i HOME="$HOME" ${CARGO_HOME:+CARGO_HOME="$CARGO_HOME"} ${RUSTUP_HOME:+RUSTUP_HOME="$RUSTUP_HOME"} \
          PATH="${CARGO_HOME:-$HOME/.cargo}/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
          cargo build --locked --release --target "$target"
        libs+=("target/$target/release/libtalyvor_mls.a")
      done
      lipo -create "${libs[@]}" -output "$out/libtalyvor_mls.a"
    SH
  }
end

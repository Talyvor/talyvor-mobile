# native/mls

Talyvor Chat's end-to-end encryption core (B68.27): [OpenMLS](https://github.com/openmls/openmls) 0.9.2,
pinned exactly, on its RustCrypto provider, ciphersuite `MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519`
(RFC 9420 suite 1). No network: the app carries every message to and from Lens's delivery service.

```sh
cargo test                       # the MLS behaviour, between devices
cargo build --release --target aarch64-apple-ios       # libtalyvor_mls.a for the iOS device
cargo build --release --target aarch64-apple-ios-sim   # and the simulator
cargo build --release --target aarch64-linux-android   # libtalyvor_mls.so for Android (NDK clang as linker, see ci.yml)
```

`rust-toolchain.toml` pins the compiler and lists every iOS and Android target. The app's native module
(`modules/talyvor-mls`, B68.28) reaches the crate through `src/ffi.rs`: one call taking an operation and a list
of byte strings, as C for Swift and as JNI for Kotlin. It links the static library on iOS (the pod's build phase
runs Cargo) and the shared one on Android (the module's Gradle build runs Cargo for each ABI it packs), and keeps
`Device::save`'s bytes sealed under the phone's own key store: the Secure Enclave or Keychain on iOS, the Android
Keystore on Android, usable only while the phone is unlocked. Building the app therefore needs rustup.

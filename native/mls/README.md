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
(B68.28) links the static library on iOS and the shared one on Android, and keeps `Device::save`'s bytes
encrypted under the phone's own key store.

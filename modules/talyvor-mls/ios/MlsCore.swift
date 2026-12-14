import Foundation

// B68.28 — one chat device: native/mls through its C call, saved to its vault after every change. The saved state holds
// the private keys, so it goes only between Rust and the vault: the app's JavaScript can't ask for it.

/// native/mls/src/ffi.rs's operations.
enum MlsOp: UInt32 {
  case create = 1, load, save, who, keyPackages, lastResortKeyPackage, trust, forget, createGroup, addMembers,
       removeMembers, mergePendingCommit, discardPendingCommit, join, encrypt, receive, exportSecret, members, epoch,
       approveDevice, setBackupSecret, sealBackup, openBackup, signCode, verifyCode, signSession, leave, forgetGroup, commitLeaves,
       linkWeb, signIn

  /// Only the core loads and saves.
  var fromApp: Bool { self != .load && self != .save }

  /// Changes the device's keys or groups, so the vault is written after it.
  var changes: Bool {
    switch self {
    case .save, .load, .who, .exportSecret, .members, .epoch, .approveDevice, .sealBackup, .signCode, .verifyCode, .signSession, .linkWeb, .signIn: return false
    default: return true
    }
  }
}

final class MlsCore {
  private let session: OpaquePointer
  private let vault: MlsVault
  private let lock = NSLock()
  private var opened = false

  init(vault: MlsVault) {
    self.vault = vault
    session = talyvor_mls_new()
  }

  deinit { talyvor_mls_free(session) }

  /// This phone's chat device from its vault, or nil when it has none yet: its identity, signature key and credential.
  func open() throws -> [Data]? {
    lock.lock()
    defer { lock.unlock() }
    if !opened, let state = try vault.read() {
      _ = try run(.load, [state])
      opened = true
    }
    return opened ? try run(.who, []) : nil
  }

  /// A new device named identity, replacing any this phone had, sealed before it answers.
  func create(identity: Data) throws -> [Data] {
    lock.lock()
    defer { lock.unlock() }
    _ = try run(.create, [identity])
    try seal()
    opened = true
    return try run(.who, [])
  }

  /// One operation the app may ask for. One that changes the device is sealed before it answers, so nothing it
  /// answers (a message to send, say) is ever ahead of what the phone kept.
  func call(_ op: MlsOp, _ args: [Data]) throws -> [Data] {
    guard op.fromApp else { throw MlsVaultError(description: "the app can't ask for that") }
    lock.lock()
    defer { lock.unlock() }
    if !opened {
      guard let state = try vault.read() else { throw MlsVaultError(description: "this phone has no chat device yet") }
      _ = try run(.load, [state])
      opened = true
    }
    let out = try run(op, args)
    if op.changes { try seal() }
    return out
  }

  /// Forgets the device: the vault's file and key go, and a fresh session holds nothing.
  func erase() {
    lock.lock()
    defer { lock.unlock() }
    vault.erase()
    opened = false
  }

  private func seal() throws {
    try vault.write(try run(.save, [])[0])
  }

  private func run(_ op: MlsOp, _ args: [Data]) throws -> [Data] {
    var input = MlsCore.encode(args)
    defer { input.resetBytes(in: 0..<input.count) }
    var out = TalyvorMlsBuffer(data: nil, len: 0)
    let status = input.withUnsafeBytes { raw in
      talyvor_mls_call(session, op.rawValue, raw.bindMemory(to: UInt8.self).baseAddress, raw.count, &out)
    }
    defer { talyvor_mls_buffer_free(out) }
    let bytes = out.data.map { Data(bytes: $0, count: out.len) } ?? Data()
    guard status == 0 else { throw MlsVaultError(description: String(decoding: bytes, as: UTF8.self)) }
    return try MlsCore.decode(bytes)
  }

  static func encode(_ items: [Data]) -> Data {
    var out = Data()
    for item in items {
      withUnsafeBytes(of: UInt32(item.count).bigEndian) { out.append(contentsOf: $0) }
      out.append(item)
    }
    return out
  }

  static func decode(_ bytes: Data) throws -> [Data] {
    var items: [Data] = []
    var i = bytes.startIndex
    while i < bytes.endIndex {
      guard bytes.endIndex - i >= 4 else { throw MlsVaultError(description: "MLS answered in a shape it never does") }
      let len = bytes[i..<i + 4].reduce(0) { $0 << 8 | Int($1) }
      i += 4
      guard bytes.endIndex - i >= len else { throw MlsVaultError(description: "MLS answered in a shape it never does") }
      items.append(Data(bytes[i..<i + len]))
      i += len
    }
    return items
  }
}

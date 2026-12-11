import ExpoModulesCore

// B68.28 — Talyvor Chat's encryption for the app (modules/talyvor-mls/index.ts): this phone's one chat device, its keys
// sealed by MlsVault. Every byte string is base64url. The saved state never crosses to JavaScript.

final class MlsException: GenericException<String> {
  override var code: String { "ERR_TALYVOR_MLS" }
  override var reason: String { param }
}

private func base64url(_ d: Data) -> String {
  d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
    .replacingOccurrences(of: "=", with: "")
}

private func fromBase64url(_ s: String) throws -> Data {
  var b = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
  b += String(repeating: "=", count: (4 - b.count % 4) % 4)
  guard let d = Data(base64Encoded: b) else { throw MlsException("an argument is not base64url") }
  return d
}

private func who(_ out: [Data]) -> [String: String] {
  ["identity": base64url(out[0]), "signatureKey": base64url(out[1]), "credential": base64url(out[2])]
}

public final class TalyvorMlsModule: Module {
  private lazy var core = MlsCore(vault: MlsVault(name: "device"))

  private func guarded<T>(_ body: () throws -> T) throws -> T {
    do { return try body() } catch let e as MlsVaultError { throw MlsException(e.description) }
  }

  public func definition() -> ModuleDefinition {
    Name("TalyvorMls")

    // This phone's chat device, or null when it has none yet.
    AsyncFunction("open") { () throws -> [String: String]? in
      try self.guarded { try self.core.open().map(who) }
    }

    // A new chat device named identity, replacing any this phone had.
    AsyncFunction("create") { (identity: String) throws -> [String: String] in
      let id = try fromBase64url(identity)
      return try self.guarded { who(try self.core.create(identity: id)) }
    }

    // One of native/mls/src/ffi.rs's operations, by number; loading and saving the state are refused.
    AsyncFunction("call") { (op: Int, args: [String]) throws -> [String] in
      guard let mlsOp = MlsOp(rawValue: UInt32(clamping: op)) else { throw MlsException("no such operation") }
      let bytes = try args.map(fromBase64url)
      return try self.guarded { try self.core.call(mlsOp, bytes).map(base64url) }
    }

    // Forgets this phone's chat device and its keys.
    AsyncFunction("erase") {
      self.core.erase()
    }
  }
}

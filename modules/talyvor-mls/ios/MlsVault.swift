import CryptoKit
import Foundation
import Security

// B68.28 — where the chat device's saved state lives: a file sealed (ECIES, P-256 with AES-GCM) under a key the Secure
// Enclave holds, or the Keychain where the phone has no Enclave (the simulator). The key is usable only while the phone
// is unlocked and never leaves this phone; the file is kept out of backups and closed while the phone is locked.
// Nothing here logs.

struct MlsVaultError: Error, CustomStringConvertible {
  let description: String
}

final class MlsVault {
  static let algorithm = SecKeyAlgorithm.eciesEncryptionCofactorVariableIVX963SHA256AESGCM
  private static let magic = Data("TLVSEAL1".utf8)

  let tag: Data
  let file: URL

  /// `name` tells two vaults apart (the app keeps one, "device"); `directory` defaults to Application Support.
  init(name: String, directory: URL? = nil) {
    tag = Data("com.talyvor.mls.\(name)".utf8)
    let base = directory ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    file = base.appendingPathComponent("talyvor-mls", isDirectory: true).appendingPathComponent("\(name).sealed")
  }

  /// The state written last, or nil when none was.
  func read() throws -> Data? {
    guard let sealed = try? Data(contentsOf: file) else { return nil }
    guard sealed.starts(with: Self.magic), let key = try privateKey() else {
      throw MlsVaultError(description: "the chat keys on this phone can't be opened")
    }
    var err: Unmanaged<CFError>?
    guard let state = SecKeyCreateDecryptedData(key, Self.algorithm, sealed.dropFirst(Self.magic.count) as CFData, &err) as Data?
    else { throw MlsVaultError(description: "the chat keys on this phone can't be opened") }
    return state
  }

  /// Seals state and replaces the file with it, at once.
  func write(_ state: Data) throws {
    let key = try privateKey() ?? makeKey()
    var err: Unmanaged<CFError>?
    guard let pub = SecKeyCopyPublicKey(key), SecKeyIsAlgorithmSupported(pub, .encrypt, Self.algorithm),
          let sealed = SecKeyCreateEncryptedData(pub, Self.algorithm, state as CFData, &err) as Data?
    else { throw MlsVaultError(description: "the chat keys could not be sealed") }
    var dir = file.deletingLastPathComponent()
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try dir.setResourceValues(values)
    try (Self.magic + sealed).write(to: file, options: [.atomic, .completeFileProtection])
  }

  /// Deletes the file and the key: what was sealed can't be opened again.
  func erase() {
    try? FileManager.default.removeItem(at: file)
    SecItemDelete([kSecClass as String: kSecClassKey, kSecAttrApplicationTag as String: tag] as CFDictionary)
  }

  /// The sealing key, or nil when there is none. Locked, the Keychain refuses it.
  func privateKey() throws -> SecKey? {
    let q: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrApplicationTag as String: tag,
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecReturnRef as String: true,
    ]
    var item: CFTypeRef?
    switch SecItemCopyMatching(q as CFDictionary, &item) {
    case errSecSuccess: return (item as! SecKey)
    case errSecItemNotFound: return nil
    case errSecInteractionNotAllowed: throw MlsVaultError(description: "unlock this phone to open your chats")
    default: throw MlsVaultError(description: "the phone's key store did not answer")
    }
  }

  /// The sealing key's Keychain attributes, or nil when there is none.
  func keyAttributes() -> [String: Any]? {
    let q: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrApplicationTag as String: tag,
      kSecReturnAttributes as String: true,
    ]
    var item: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess else { return nil }
    return item as? [String: Any]
  }

  private func makeKey() throws -> SecKey {
    var err: Unmanaged<CFError>?
    let failed = MlsVaultError(description: "the phone's key store did not make the chat key")
    if SecureEnclave.isAvailable {
      guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, .privateKeyUsage, &err)
      else { throw MlsVaultError(description: "the chat key's access control could not be made") }
      let attrs: [String: Any] = [
        kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
        kSecAttrKeySizeInBits as String: 256,
        kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
        kSecPrivateKeyAttrs as String: [
          kSecAttrIsPermanent as String: true,
          kSecAttrApplicationTag as String: tag,
          kSecAttrAccessControl as String: access,
        ],
      ]
      guard let key = SecKeyCreateRandomKey(attrs as CFDictionary, &err) else { throw failed }
      return key
    }
    // Without an Enclave the key is made in memory and added to the Keychain by SecItemAdd, which keeps its protection
    // class: SecKeyCreateRandomKey stored a permanent key as accessible always, whatever its attributes asked.
    guard let key = SecKeyCreateRandomKey([kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
                                           kSecAttrKeySizeInBits as String: 256] as CFDictionary, &err) else { throw failed }
    let add: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecValueRef as String: key,
      kSecAttrApplicationTag as String: tag,
      kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
    ]
    guard SecItemAdd(add as CFDictionary, nil) == errSecSuccess else { throw failed }
    return key
  }
}

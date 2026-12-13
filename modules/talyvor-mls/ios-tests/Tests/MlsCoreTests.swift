import CryptoKit
import Security
import XCTest

// B68.28 — on the simulator: two phones' chat devices register, send and receive through a delivery service played
// here as Lens does it (B68.21, B68.22: it stores and forwards and never opens a message), with every key sealed by the
// phone's key store and nowhere else.

/// Lens's key directory and delivery service, as the test plays them.
final class DeliveryStub {
  struct Registered { let credential: Data; let signatureKey: Data; var keyPackages: [Data] }
  private(set) var devices: [String: Registered] = [:]
  private var messages: [Data: [Data]] = [:]
  private var mailboxes: [String: [Data]] = [:]

  func register(credential: Data, signatureKey: Data) -> String {
    let id = "cdev_\(devices.count + 1)"
    devices[id] = Registered(credential: credential, signatureKey: signatureKey, keyPackages: [])
    return id
  }

  func upload(_ device: String, _ packages: [Data]) { devices[device]!.keyPackages += packages }

  /// One key package of device, handed out once, with what it registered.
  func claim(_ device: String) -> (credential: Data, signatureKey: Data, keyPackage: Data) {
    let d = devices[device]!
    devices[device]!.keyPackages.removeFirst()
    return (d.credential, d.signatureKey, d.keyPackages[0])
  }

  func post(_ group: Data, _ message: Data, welcome: Data? = nil, to: [String] = []) {
    messages[group, default: []].append(message)
    if let welcome { for d in to { mailboxes[d, default: []].append(welcome) } }
  }

  func fetch(_ group: Data, after: Int) -> [Data] { Array(messages[group, default: []].dropFirst(after)) }

  func welcomes(_ device: String) -> [Data] { mailboxes.removeValue(forKey: device) ?? [] }
}

final class MlsCoreTests: XCTestCase {
  private var dir: URL!
  private var vaults: [MlsVault] = []

  override func setUpWithError() throws {
    dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  }

  override func tearDown() {
    vaults.forEach { $0.erase() }
    try? FileManager.default.removeItem(at: dir)
  }

  private func vault(_ name: String) -> MlsVault {
    let v = MlsVault(name: "\(name)-\(UUID().uuidString)", directory: dir)
    vaults.append(v)
    return v
  }

  /// A phone's device made and registered with the stub, its key packages uploaded, as the app does.
  private func phone(_ name: String, _ lens: DeliveryStub, vault v: MlsVault) throws -> (core: MlsCore, id: String) {
    let core = MlsCore(vault: v)
    XCTAssertNil(try core.open())
    let who = try core.create(identity: Data("\(name)-phone".utf8))
    let id = lens.register(credential: who[2], signatureKey: who[1])
    lens.upload(id, try core.call(.keyPackages, [Data([0, 0, 0, 5])]))
    return (core, id)
  }

  func testTwoPhonesRegisterSendAndReceiveThroughTheDeliveryService() throws {
    let lens = DeliveryStub()
    let bobVault = vault("bob")
    let (alice, _) = try phone("alice", lens, vault: vault("alice"))
    let (bob, bobID) = try phone("bob", lens, vault: bobVault)
    XCTAssertEqual(lens.devices[bobID]!.keyPackages.count, 5)

    // Alice claims one of Bob's key packages, trusts the device Lens vouches for, and makes their chat.
    let claimed = lens.claim(bobID)
    XCTAssertEqual(try alice.call(.trust, [claimed.credential, claimed.signatureKey]), [Data("bob-phone".utf8)])
    let aliceWho = try alice.open()!
    _ = try bob.call(.trust, [aliceWho[2], aliceWho[1]])
    let group = try alice.call(.createGroup, [])[0]
    let added = try alice.call(.addMembers, [group, claimed.keyPackage])
    lens.post(group, added[0], welcome: added[1], to: [bobID])
    _ = try alice.call(.mergePendingCommit, [group])
    XCTAssertEqual(try bob.call(.join, [lens.welcomes(bobID)[0]]), [group])

    // A message each way; Lens holds only ciphertext.
    lens.post(group, try alice.call(.encrypt, [group, Data("Lunch at one?".utf8)])[0])
    let toBob = lens.fetch(group, after: 1)
    XCTAssertEqual(toBob.count, 1)
    XCTAssertNil(toBob[0].range(of: Data("Lunch".utf8)))
    XCTAssertEqual(try bob.call(.receive, [toBob[0]]), [Data("application".utf8), Data("alice-phone".utf8), Data("Lunch at one?".utf8)])

    // Bob's phone starts again: its device comes back from the key store and answers.
    let bobAgain = MlsCore(vault: bobVault)
    XCTAssertEqual(try bobAgain.open()?[0], Data("bob-phone".utf8))
    lens.post(group, try bobAgain.call(.encrypt, [group, Data("Yes".utf8)])[0])
    XCTAssertEqual(try alice.call(.receive, [lens.fetch(group, after: 2)[0]])[2], Data("Yes".utf8))
    // The same message again is refused.
    XCTAssertThrowsError(try alice.call(.receive, [lens.fetch(group, after: 2)[0]]))
  }

  /// B68.86 — Carol leaves: her phone posts its own Remove and forgets the group. Alice and Bob both commit it; Lens
  /// keeps Bob's and answers Alice's 409, so it is committed once, and Carol's phone reads nothing after.
  func testALeaveIsCommittedOnceByWhoeverReadsItFirstAndTheLeaverReadsNothingAfter() throws {
    let lens = DeliveryStub()
    let bobVault = vault("bob")
    let (alice, _) = try phone("alice", lens, vault: vault("alice"))
    let (bob, bobID) = try phone("bob", lens, vault: bobVault)
    let (carol, carolID) = try phone("carol", lens, vault: vault("carol"))
    let whos = [try alice.open()!, try bob.open()!, try carol.open()!]
    for core in [alice, bob, carol] { for who in whos { _ = try core.call(.trust, [who[2], who[1]]) } }
    let group = try alice.call(.createGroup, [])[0]
    let added = try alice.call(.addMembers, [group, lens.claim(bobID).keyPackage, lens.claim(carolID).keyPackage])
    lens.post(group, added[0], welcome: added[1], to: [bobID, carolID])
    _ = try alice.call(.mergePendingCommit, [group])
    XCTAssertEqual(try bob.call(.join, [lens.welcomes(bobID)[0]]), [group])
    XCTAssertEqual(try carol.call(.join, [lens.welcomes(carolID)[0]]), [group])

    lens.post(group, try carol.call(.leave, [group])[0])
    _ = try carol.call(.forgetGroup, [group])
    let asked = lens.fetch(group, after: 1)[0]
    XCTAssertEqual(try alice.call(.receive, [asked]), [Data("leaving".utf8), Data("carol-phone".utf8)])
    XCTAssertEqual(try bob.call(.receive, [asked]), [Data("leaving".utf8), Data("carol-phone".utf8)])

    // Bob's phone starts again before it commits: the ask was kept in the vault with the group.
    let bobAgain = MlsCore(vault: bobVault)
    let bobs = try bobAgain.call(.commitLeaves, [group])
    let alices = try alice.call(.commitLeaves, [group])
    lens.post(group, bobs[0])
    _ = try bobAgain.call(.mergePendingCommit, [group])
    _ = try alice.call(.discardPendingCommit, [group])
    let commit = try alice.call(.receive, [bobs[0]])
    XCTAssertEqual(commit[0], Data("commit".utf8))
    XCTAssertEqual(try MlsCore.decode(commit[5]), [Data("carol-phone".utf8)])
    XCTAssertThrowsError(try alice.call(.commitLeaves, [group]))
    XCTAssertThrowsError(try bobAgain.call(.receive, [alices[0]]))
    XCTAssertEqual(try alice.call(.members, [group]), [Data("alice-phone".utf8), Data("bob-phone".utf8)])

    lens.post(group, try alice.call(.encrypt, [group, Data("Carol has gone".utf8)])[0])
    let after = lens.fetch(group, after: 3)[0]
    XCTAssertEqual(try bobAgain.call(.receive, [after])[2], Data("Carol has gone".utf8))
    XCTAssertThrowsError(try carol.call(.receive, [bobs[0]]))
    XCTAssertThrowsError(try carol.call(.receive, [after]))
  }

  func testTheKeysAreSealedByTheKeyStoreAndNeverHandedToTheApp() throws {
    let v = vault("sealed")
    let core = MlsCore(vault: v)
    let who = try core.create(identity: Data("sealed-phone".utf8))
    _ = try core.call(.keyPackages, [Data([0, 0, 0, 3])])

    // On disk: only the sealed file, holding neither the state's marker nor any of its readable parts.
    let sealed = try Data(contentsOf: v.file)
    XCTAssertTrue(sealed.starts(with: Data("TLVSEAL1".utf8)))
    for plain in [Data("TLVMLS".utf8), Data("sealed-phone".utf8), who[1]] { XCTAssertNil(sealed.range(of: plain)) }
    let state = try XCTUnwrap(v.read())
    XCTAssertTrue(state.starts(with: Data("TLVMLS".utf8)))
    #if !targetEnvironment(simulator)
      // The simulator keeps no data protection class: it reads this file's back as nil (measured in ci.yml's mls-ios).
      XCTAssertEqual(try FileManager.default.attributesOfItem(atPath: v.file.path)[.protectionKey] as? FileProtectionType,
                     FileProtectionType.complete)
    #endif
    XCTAssertEqual(try v.file.deletingLastPathComponent().resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)

    // The sealing key: in the Secure Enclave where there is one (Apple silicon's simulator has one, its key reads back
    // as com.apple.setoken), its WhenUnlockedThisDeviceOnly class held by its access control; otherwise a Keychain key
    // of that class.
    let attrs = try XCTUnwrap(v.keyAttributes())
    if SecureEnclave.isAvailable {
      XCTAssertEqual(attrs[kSecAttrTokenID as String] as? String, kSecAttrTokenIDSecureEnclave as String)
      XCTAssertNotNil(attrs[kSecAttrAccessControl as String])
    } else {
      XCTAssertNil(attrs[kSecAttrTokenID as String])
      XCTAssertEqual(attrs[kSecAttrAccessible as String] as? String, kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String)
    }

    // The app can't ask for the state, nor slip one in.
    XCTAssertThrowsError(try core.call(.save, []))
    XCTAssertThrowsError(try core.call(.load, [state]))
  }

  func testErasedOrTamperedKeysCannotBeOpened() throws {
    let v = vault("erased")
    _ = try MlsCore(vault: v).create(identity: Data("erased-phone".utf8))
    var sealed = try Data(contentsOf: v.file)
    sealed[sealed.count - 1] ^= 1
    try sealed.write(to: v.file)
    XCTAssertThrowsError(try MlsCore(vault: v).open())

    v.erase()
    XCTAssertNil(v.keyAttributes())
    XCTAssertNil(try MlsCore(vault: v).open())
  }
}

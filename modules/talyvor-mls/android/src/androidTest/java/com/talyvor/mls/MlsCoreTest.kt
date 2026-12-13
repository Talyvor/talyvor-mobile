package com.talyvor.mls

import android.app.KeyguardManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID

// B68.28 — on the emulator: two phones' chat devices register, send and receive through a delivery service played here
// as Lens does it (B68.21, B68.22: it stores and forwards and never opens a message), with every key sealed by the
// phone's key store and nowhere else.

/** Lens's key directory and delivery service, as the test plays them. */
class DeliveryStub {
  class Registered(val credential: ByteArray, val signatureKey: ByteArray, val keyPackages: MutableList<ByteArray> = mutableListOf())

  val devices = mutableMapOf<String, Registered>()
  private val messages = mutableMapOf<String, MutableList<ByteArray>>()
  private val mailboxes = mutableMapOf<String, MutableList<ByteArray>>()

  fun register(credential: ByteArray, signatureKey: ByteArray) = "cdev_${devices.size + 1}".also { devices[it] = Registered(credential, signatureKey) }

  fun upload(device: String, packages: List<ByteArray>) = devices.getValue(device).keyPackages.addAll(packages)

  /** One key package of device, handed out once, with what it registered. */
  fun claim(device: String) = devices.getValue(device).let { Triple(it.credential, it.signatureKey, it.keyPackages.removeAt(0)) }

  fun post(group: ByteArray, message: ByteArray, welcome: ByteArray? = null, to: List<String> = emptyList()) {
    messages.getOrPut(group.toHex()) { mutableListOf() }.add(message)
    if (welcome != null) to.forEach { mailboxes.getOrPut(it) { mutableListOf() }.add(welcome) }
  }

  fun fetch(group: ByteArray, after: Int) = messages[group.toHex()].orEmpty().drop(after)

  fun welcomes(device: String) = mailboxes.remove(device).orEmpty()

  private fun ByteArray.toHex() = joinToString("") { "%02x".format(it) }
}

private fun utf8(s: String) = s.toByteArray()

private operator fun ByteArray.contains(needle: ByteArray) = (0..size - needle.size).any { i -> needle.indices.all { this[i + it] == needle[it] } }

@RunWith(AndroidJUnit4::class)
class MlsCoreTest {
  private val context = InstrumentationRegistry.getInstrumentation().targetContext
  private val dir = File(context.noBackupFilesDir, "mls-test-${UUID.randomUUID()}")
  private val lockScreen = context.getSystemService(KeyguardManager::class.java).isDeviceSecure
  private val vaults = mutableListOf<MlsVault>()

  @After
  fun tearDown() {
    vaults.forEach { it.erase() }
    dir.deleteRecursively()
  }

  private fun vault(name: String) = MlsVault("$name-${UUID.randomUUID()}", dir, lockScreen).also { vaults += it }

  /** A phone's device made and registered with the stub, its key packages uploaded, as the app does. */
  private fun phone(name: String, lens: DeliveryStub, vault: MlsVault): Pair<MlsCore, String> {
    val core = MlsCore(vault)
    assertNull(core.open())
    val who = core.create(utf8("$name-phone"))
    val id = lens.register(who[2], who[1])
    lens.upload(id, core.call(MlsOp.KEY_PACKAGES, listOf(byteArrayOf(0, 0, 0, 5))))
    return core to id
  }

  @Test
  fun twoPhonesRegisterSendAndReceiveThroughTheDeliveryService() {
    val lens = DeliveryStub()
    val bobVault = vault("bob")
    val (alice, _) = phone("alice", lens, vault("alice"))
    val (bob, bobID) = phone("bob", lens, bobVault)
    assertEquals(5, lens.devices.getValue(bobID).keyPackages.size)

    // Alice claims one of Bob's key packages, trusts the device Lens vouches for, and makes their chat.
    val (credential, signatureKey, keyPackage) = lens.claim(bobID)
    assertArrayEquals(utf8("bob-phone"), alice.call(MlsOp.TRUST, listOf(credential, signatureKey))[0])
    val aliceWho = alice.open()!!
    bob.call(MlsOp.TRUST, listOf(aliceWho[2], aliceWho[1]))
    val group = alice.call(MlsOp.CREATE_GROUP, emptyList())[0]
    val added = alice.call(MlsOp.ADD_MEMBERS, listOf(group, keyPackage))
    lens.post(group, added[0], welcome = added[1], to = listOf(bobID))
    alice.call(MlsOp.MERGE_PENDING_COMMIT, listOf(group))
    assertArrayEquals(group, bob.call(MlsOp.JOIN, listOf(lens.welcomes(bobID)[0]))[0])

    // A message each way; Lens holds only ciphertext.
    lens.post(group, alice.call(MlsOp.ENCRYPT, listOf(group, utf8("Lunch at one?")))[0])
    val toBob = lens.fetch(group, after = 1)
    assertEquals(1, toBob.size)
    assertFalse(utf8("Lunch") in toBob[0])
    val got = bob.call(MlsOp.RECEIVE, listOf(toBob[0]))
    assertEquals(listOf("application", "alice-phone", "Lunch at one?"), got.map { String(it) })

    // Bob's phone starts again: its device comes back from the key store and answers.
    val bobAgain = MlsCore(bobVault)
    assertArrayEquals(utf8("bob-phone"), bobAgain.open()!![0])
    lens.post(group, bobAgain.call(MlsOp.ENCRYPT, listOf(group, utf8("Yes")))[0])
    assertEquals("Yes", String(alice.call(MlsOp.RECEIVE, listOf(lens.fetch(group, after = 2)[0]))[2]))
    // The same message again is refused.
    assertThrows(MlsVaultException::class.java) { alice.call(MlsOp.RECEIVE, listOf(lens.fetch(group, after = 2)[0])) }
    listOf(alice, bob, bobAgain).forEach { it.close() }
  }

  /** B68.86 — Carol leaves: her phone posts its own Remove and forgets the group. Alice and Bob both commit it; Lens
   * keeps Bob's and answers Alice's 409, so it is committed once, and Carol's phone reads nothing after. */
  @Test
  fun aLeaveIsCommittedOnceByWhoeverReadsItFirstAndTheLeaverReadsNothingAfter() {
    val lens = DeliveryStub()
    val bobVault = vault("bob")
    val (alice, _) = phone("alice", lens, vault("alice"))
    val (bob, bobID) = phone("bob", lens, bobVault)
    val (carol, carolID) = phone("carol", lens, vault("carol"))
    val whos = listOf(alice, bob, carol).map { it.open()!! }
    for (core in listOf(alice, bob, carol)) for (who in whos) core.call(MlsOp.TRUST, listOf(who[2], who[1]))
    val group = alice.call(MlsOp.CREATE_GROUP, emptyList())[0]
    val added = alice.call(MlsOp.ADD_MEMBERS, listOf(group, lens.claim(bobID).third, lens.claim(carolID).third))
    lens.post(group, added[0], welcome = added[1], to = listOf(bobID, carolID))
    alice.call(MlsOp.MERGE_PENDING_COMMIT, listOf(group))
    assertArrayEquals(group, bob.call(MlsOp.JOIN, listOf(lens.welcomes(bobID)[0]))[0])
    assertArrayEquals(group, carol.call(MlsOp.JOIN, listOf(lens.welcomes(carolID)[0]))[0])

    lens.post(group, carol.call(MlsOp.LEAVE, listOf(group))[0])
    carol.call(MlsOp.FORGET_GROUP, listOf(group))
    val asked = lens.fetch(group, after = 1)[0]
    assertEquals(listOf("leaving", "carol-phone"), alice.call(MlsOp.RECEIVE, listOf(asked)).map { String(it) })
    assertEquals(listOf("leaving", "carol-phone"), bob.call(MlsOp.RECEIVE, listOf(asked)).map { String(it) })

    // Bob's phone starts again before it commits: the ask was kept in the vault with the group.
    val bobAgain = MlsCore(bobVault)
    val bobs = bobAgain.call(MlsOp.COMMIT_LEAVES, listOf(group))
    val alices = alice.call(MlsOp.COMMIT_LEAVES, listOf(group))
    lens.post(group, bobs[0])
    bobAgain.call(MlsOp.MERGE_PENDING_COMMIT, listOf(group))
    alice.call(MlsOp.DISCARD_PENDING_COMMIT, listOf(group))
    val commit = alice.call(MlsOp.RECEIVE, listOf(bobs[0]))
    assertEquals("commit", String(commit[0]))
    assertEquals(listOf("carol-phone"), MlsCore.decode(commit[5]).map { String(it) })
    assertThrows(MlsVaultException::class.java) { alice.call(MlsOp.COMMIT_LEAVES, listOf(group)) }
    assertThrows(MlsVaultException::class.java) { bobAgain.call(MlsOp.RECEIVE, listOf(alices[0])) }
    assertEquals(listOf("alice-phone", "bob-phone"), alice.call(MlsOp.MEMBERS, listOf(group)).map { String(it) })

    lens.post(group, alice.call(MlsOp.ENCRYPT, listOf(group, utf8("Carol has gone")))[0])
    val after = lens.fetch(group, after = 3)[0]
    assertEquals("Carol has gone", String(bobAgain.call(MlsOp.RECEIVE, listOf(after))[2]))
    assertThrows(MlsVaultException::class.java) { carol.call(MlsOp.RECEIVE, listOf(bobs[0])) }
    assertThrows(MlsVaultException::class.java) { carol.call(MlsOp.RECEIVE, listOf(after)) }
    listOf(alice, bob, carol, bobAgain).forEach { it.close() }
  }

  @Test
  fun theKeysAreSealedByTheKeyStoreAndNeverHandedToTheApp() {
    val v = vault("sealed")
    val core = MlsCore(v)
    val who = core.create(utf8("sealed-phone"))
    core.call(MlsOp.KEY_PACKAGES, listOf(byteArrayOf(0, 0, 0, 3)))

    // On disk: only the sealed file, holding neither the state's marker nor any of its readable parts.
    val sealed = v.file.readBytes()
    assertTrue(sealed.copyOfRange(0, 8).contentEquals(utf8("TLVSEAL1")))
    for (plain in listOf(utf8("TLVMLS"), utf8("sealed-phone"), who[1])) assertFalse(plain in sealed)
    val state = v.read()!!
    assertTrue(state.copyOfRange(0, 6).contentEquals(utf8("TLVMLS")))
    assertTrue(v.file.path.startsWith(context.noBackupFilesDir.path))

    // The sealing key is the Keystore's: it never leaves it.
    val key = v.key()
    assertNotNull(key)
    assertNull(key!!.encoded)

    // The app can't ask for the state, nor slip one in.
    assertThrows(MlsVaultException::class.java) { core.call(MlsOp.SAVE, emptyList()) }
    assertThrows(MlsVaultException::class.java) { core.call(MlsOp.LOAD, listOf(state)) }
    core.close()
  }

  @Test
  fun aStateSealedBeforeThePhoneHadALockScreenMovesToTheUnlockedOnlyKey() {
    assertTrue("the emulator needs a PIN: ci.yml sets one with adb shell locksettings set-pin", lockScreen)
    val name = "moved-${UUID.randomUUID()}"
    val before = MlsVault(name, dir, lockScreen = false).also { vaults += it }
    val who = MlsCore(before).create(utf8("moved-phone"))
    assertNotNull(before.openKey())

    val after = MlsVault(name, dir, lockScreen = true).also { vaults += it }
    assertTrue(after.stale())
    assertArrayEquals(who[0], MlsCore(after).open()!![0])
    assertFalse(after.stale())
    assertNull(after.openKey())
    assertNotNull(after.key())
  }

  @Test
  fun erasedOrTamperedKeysCannotBeOpened() {
    val v = vault("erased")
    MlsCore(v).create(utf8("erased-phone"))
    val sealed = v.file.readBytes()
    sealed[sealed.size - 1] = (sealed[sealed.size - 1].toInt() xor 1).toByte()
    v.file.writeBytes(sealed)
    assertThrows(MlsVaultException::class.java) { MlsCore(v).open() }

    v.erase()
    assertNull(v.key())
    assertNull(MlsCore(v).open())
  }
}

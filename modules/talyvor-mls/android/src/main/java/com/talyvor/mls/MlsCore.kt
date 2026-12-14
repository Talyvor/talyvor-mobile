package com.talyvor.mls

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer

// B68.28 — one chat device: native/mls through JNI, saved to its vault after every change. The saved state holds the
// private keys, so it goes only between Rust and the vault: the app's JavaScript can't ask for it.

/** native/mls/src/ffi.rs's operations. */
enum class MlsOp(val code: Int) {
  CREATE(1), LOAD(2), SAVE(3), WHO(4), KEY_PACKAGES(5), LAST_RESORT_KEY_PACKAGE(6), TRUST(7), FORGET(8), CREATE_GROUP(9),
  ADD_MEMBERS(10), REMOVE_MEMBERS(11), MERGE_PENDING_COMMIT(12), DISCARD_PENDING_COMMIT(13), JOIN(14), ENCRYPT(15),
  RECEIVE(16), EXPORT_SECRET(17), MEMBERS(18), EPOCH(19), APPROVE_DEVICE(20), SET_BACKUP_SECRET(21), SEAL_BACKUP(22),
  OPEN_BACKUP(23), SIGN_CODE(24), VERIFY_CODE(25), SIGN_SESSION(26), LEAVE(27), FORGET_GROUP(28),
  COMMIT_LEAVES(29), LINK_WEB(30), SIGN_IN(31);

  /** Only the core loads and saves. */
  val fromApp get() = this != LOAD && this != SAVE

  /** Changes the device's keys or groups, so the vault is written after it. */
  val changes get() = this !in setOf(SAVE, LOAD, WHO, EXPORT_SECRET, MEMBERS, EPOCH, APPROVE_DEVICE, SEAL_BACKUP, SIGN_CODE, VERIFY_CODE, SIGN_SESSION, LINK_WEB, SIGN_IN)

  companion object {
    fun of(code: Int) = entries.firstOrNull { it.code == code }
  }
}

class MlsCore(private val vault: MlsVault) {
  private val session = MlsNative.open()
  private var opened = false

  /** This phone's chat device from its vault, or null when it has none yet: its identity, signature key and credential. */
  @Synchronized
  fun open(): List<ByteArray>? {
    if (!opened) vault.read()?.let { run(MlsOp.LOAD, listOf(it)); opened = true }
    // Sealed before the phone had a lock screen: sealed again under the key that needs it unlocked.
    if (opened && vault.stale()) seal()
    return if (opened) run(MlsOp.WHO, emptyList()) else null
  }

  /** A new device named identity, replacing any this phone had, sealed before it answers. */
  @Synchronized
  fun create(identity: ByteArray): List<ByteArray> {
    run(MlsOp.CREATE, listOf(identity))
    seal()
    opened = true
    return run(MlsOp.WHO, emptyList())
  }

  /** One operation the app may ask for. One that changes the device is sealed before it answers, so nothing it
   * answers (a message to send, say) is ever ahead of what the phone kept. */
  @Synchronized
  fun call(op: MlsOp, args: List<ByteArray>): List<ByteArray> {
    if (!op.fromApp) throw MlsVaultException("the app can't ask for that")
    if (!opened) {
      run(MlsOp.LOAD, listOf(vault.read() ?: throw MlsVaultException("this phone has no chat device yet")))
      opened = true
    }
    val out = run(op, args)
    if (op.changes) seal()
    return out
  }

  /** Forgets the device: the vault's file and key go. */
  @Synchronized
  fun erase() {
    vault.erase()
    opened = false
  }

  /** Frees the native session; the core is not used after. */
  @Synchronized
  fun close() = MlsNative.close(session)

  private fun seal() {
    val state = run(MlsOp.SAVE, emptyList())[0]
    try {
      vault.write(state)
    } finally {
      state.fill(0)
    }
  }

  private fun run(op: MlsOp, args: List<ByteArray>): List<ByteArray> {
    val input = encode(args)
    try {
      return decode(
        try {
          MlsNative.call(session, op.code, input)
        } catch (e: IllegalStateException) {
          throw MlsVaultException(e.message ?: "MLS refused")
        },
      )
    } finally {
      input.fill(0)
    }
  }

  companion object {
    fun encode(items: List<ByteArray>): ByteArray {
      val out = ByteArrayOutputStream()
      for (item in items) {
        out.write(ByteBuffer.allocate(4).putInt(item.size).array())
        out.write(item)
      }
      return out.toByteArray()
    }

    fun decode(bytes: ByteArray): List<ByteArray> {
      val items = mutableListOf<ByteArray>()
      val buf = ByteBuffer.wrap(bytes)
      while (buf.hasRemaining()) {
        if (buf.remaining() < 4) throw MlsVaultException("MLS answered in a shape it never does")
        val len = buf.int
        if (len < 0 || buf.remaining() < len) throw MlsVaultException("MLS answered in a shape it never does")
        items += ByteArray(len).also { buf.get(it) }
      }
      return items
    }
  }
}

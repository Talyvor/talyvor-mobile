package com.talyvor.mls

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// B68.28 — where the chat device's saved state lives: a file sealed with AES-256-GCM under a key the Android Keystore
// holds (in StrongBox where the phone has one), which never leaves it and, from Android 9 on a phone with a secure lock
// screen, opens only while the phone is unlocked. Without a lock screen a phone is never locked, and Android 12 to 14
// can't make such a key at all ("User ECDH key missing"), so there the key is made without it. The file is in the app's
// no-backup folder. Nothing here logs.

class MlsVaultException(message: String) : Exception(message)

/** `lockScreen` is KeyguardManager.isDeviceSecure: the phone has a PIN, pattern or password. The file names which key
 * sealed it; a state sealed before the phone had a lock screen moves to the unlocked-only key at the next write. */
class MlsVault(name: String, dir: File, private val lockScreen: Boolean) {
  val file = File(File(dir, "talyvor-mls"), "$name.sealed")
  private val base = "com.talyvor.mls.$name"

  private fun alias(unlocked: Boolean) = if (unlocked) "$base.unlocked" else base

  /** The state written last, or null when none was. */
  fun read(): ByteArray? {
    if (!file.exists()) return null
    val sealed = AtomicFile(file).readFully()
    val head = MAGIC.size + 1
    val key = if (sealed.size < head + IV || !sealed.copyOfRange(0, MAGIC.size).contentEquals(MAGIC)) null else key(alias(sealed[MAGIC.size] == UNLOCKED))
    if (key == null) throw MlsVaultException("the chat keys on this phone can't be opened")
    return try {
      Cipher.getInstance(CIPHER).run {
        init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, sealed, head, IV))
        doFinal(sealed, head + IV, sealed.size - head - IV)
      }
    } catch (e: android.security.keystore.UserNotAuthenticatedException) {
      throw MlsVaultException("unlock this phone to open your chats")
    } catch (e: java.security.GeneralSecurityException) {
      throw MlsVaultException("the chat keys on this phone can't be opened")
    }
  }

  /** Whether the file was sealed under another key than this phone's lock screen calls for. */
  fun stale() = file.exists() && AtomicFile(file).readFully().getOrNull(MAGIC.size) != (if (lockScreen) UNLOCKED else OPEN)

  /** Seals state under the key this phone's lock screen calls for and replaces the file with it, at once; the key
   * that sealed it before, if another, goes. */
  fun write(state: ByteArray) {
    val alias = alias(lockScreen)
    val cipher = Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, key(alias) ?: makeKey(alias)) }
    val sealed = MAGIC + byteArrayOf(if (lockScreen) UNLOCKED else OPEN) + cipher.iv + cipher.doFinal(state)
    file.parentFile?.mkdirs()
    val atomic = AtomicFile(file)
    val out = atomic.startWrite()
    try {
      out.write(sealed)
      atomic.finishWrite(out)
    } catch (e: Exception) {
      atomic.failWrite(out)
      throw e
    }
    keyStore().deleteEntry(alias(!lockScreen))
  }

  /** Deletes the file and the keys: what was sealed can't be opened again. */
  fun erase() {
    AtomicFile(file).delete()
    keyStore().run {
      deleteEntry(alias(true))
      deleteEntry(alias(false))
    }
  }

  /** The key this phone's lock screen calls for, or null when there is none. */
  fun key(): SecretKey? = key(alias(lockScreen))

  /** The key made before the phone had a lock screen, or null when there is none. */
  fun openKey(): SecretKey? = key(alias(false))

  private fun key(alias: String) = (keyStore().getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.secretKey

  private fun makeKey(alias: String): SecretKey {
    fun spec(strongBox: Boolean) = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .apply {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
          setUnlockedDeviceRequired(lockScreen)
          setIsStrongBoxBacked(strongBox)
        }
      }
      .build()
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    return try {
      generator.init(spec(strongBox = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P))
      generator.generateKey()
    } catch (e: StrongBoxUnavailableException) {
      generator.init(spec(strongBox = false))
      generator.generateKey()
    }
  }

  private companion object {
    const val CIPHER = "AES/GCM/NoPadding"
    const val IV = 12
    val MAGIC = "TLVSEAL1".toByteArray()
    const val OPEN: Byte = 0
    const val UNLOCKED: Byte = 1

    fun keyStore() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
  }
}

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

/** `lockScreen` is KeyguardManager.isDeviceSecure: the phone has a PIN, pattern or password. */
class MlsVault(name: String, dir: File, private val lockScreen: Boolean) {
  val file = File(File(dir, "talyvor-mls"), "$name.sealed")
  val alias = "com.talyvor.mls.$name"

  /** The state written last, or null when none was. */
  fun read(): ByteArray? {
    if (!file.exists()) return null
    val sealed = AtomicFile(file).readFully()
    val key = key()
    if (key == null || sealed.size < MAGIC.size + IV || !sealed.copyOfRange(0, MAGIC.size).contentEquals(MAGIC)) {
      throw MlsVaultException("the chat keys on this phone can't be opened")
    }
    return try {
      Cipher.getInstance(CIPHER).run {
        init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, sealed, MAGIC.size, IV))
        doFinal(sealed, MAGIC.size + IV, sealed.size - MAGIC.size - IV)
      }
    } catch (e: android.security.keystore.UserNotAuthenticatedException) {
      throw MlsVaultException("unlock this phone to open your chats")
    } catch (e: java.security.GeneralSecurityException) {
      throw MlsVaultException("the chat keys on this phone can't be opened")
    }
  }

  /** Seals state and replaces the file with it, at once. */
  fun write(state: ByteArray) {
    val cipher = Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, key() ?: makeKey()) }
    val sealed = MAGIC + cipher.iv + cipher.doFinal(state)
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
  }

  /** Deletes the file and the key: what was sealed can't be opened again. */
  fun erase() {
    AtomicFile(file).delete()
    keyStore().deleteEntry(alias)
  }

  /** The sealing key, or null when there is none. */
  fun key(): SecretKey? = (keyStore().getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.secretKey

  private fun makeKey(): SecretKey {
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

    fun keyStore() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
  }
}

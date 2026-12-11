package com.talyvor.mls

import android.app.KeyguardManager
import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// B68.28 — Talyvor Chat's encryption for the app (modules/talyvor-mls/index.ts): this phone's one chat device, its keys
// sealed by MlsVault. Every byte string is base64url. The saved state never crosses to JavaScript.

class MlsException(message: String) : CodedException("ERR_TALYVOR_MLS", message, null)

private fun base64url(b: ByteArray) = Base64.encodeToString(b, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)

private fun fromBase64url(s: String): ByteArray = try {
  Base64.decode(s, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
} catch (e: IllegalArgumentException) {
  throw MlsException("an argument is not base64url")
}

private fun who(out: List<ByteArray>) = mapOf("identity" to base64url(out[0]), "signatureKey" to base64url(out[1]), "credential" to base64url(out[2]))

private fun <T> guarded(body: () -> T): T = try {
  body()
} catch (e: MlsVaultException) {
  throw MlsException(e.message ?: "MLS refused")
}

class TalyvorMlsModule : Module() {
  private val context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val core by lazy {
    MlsCore(MlsVault("device", context.noBackupFilesDir, context.getSystemService(KeyguardManager::class.java).isDeviceSecure))
  }

  override fun definition() = ModuleDefinition {
    Name("TalyvorMls")

    // This phone's chat device, or null when it has none yet.
    AsyncFunction("open") { guarded { core.open()?.let(::who) } }

    // A new chat device named identity, replacing any this phone had.
    AsyncFunction("create") { identity: String -> guarded { who(core.create(fromBase64url(identity))) } }

    // One of native/mls/src/ffi.rs's operations, by number; loading and saving the state are refused.
    AsyncFunction("call") { op: Int, args: List<String> ->
      val mlsOp = MlsOp.of(op) ?: throw MlsException("no such operation")
      val bytes = args.map(::fromBase64url)
      guarded { core.call(mlsOp, bytes).map(::base64url) }
    }

    // Forgets this phone's chat device and its keys.
    AsyncFunction("erase") { guarded { core.erase() } }
  }
}

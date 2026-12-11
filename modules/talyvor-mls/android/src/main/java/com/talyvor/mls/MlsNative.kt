package com.talyvor.mls

// B68.28 — native/mls/src/ffi.rs's JNI functions. A refused call throws IllegalStateException with its words.
internal object MlsNative {
  init {
    System.loadLibrary("talyvor_mls")
  }

  @JvmStatic external fun open(): Long

  @JvmStatic external fun close(session: Long)

  @JvmStatic external fun call(session: Long, op: Int, input: ByteArray): ByteArray
}

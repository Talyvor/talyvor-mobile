package com.talyvor.calls

import android.app.Activity
import android.content.Intent
import android.os.Bundle

// B68.51 — Answer on the incoming call: the call is answered and the app opens, where the call is (B68.52). It draws
// nothing.
class CallAnswerActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    intent.getStringExtra(CallRinger.EXTRA_CALL)?.let { CallRinger.answer(this, it) }
    packageManager.getLaunchIntentForPackage(packageName)?.let {
      startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
    }
    finish()
  }
}

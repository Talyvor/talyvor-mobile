package com.talyvor.calls

import android.content.Intent
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

// B68.51 — runs the app's code with no screen while a call rings (index.ts registers TalyvorCallRing): it names the
// call from the phone's chats, and ends it at Lens when declined or rung out. As long as Lens's join window at most.
class CallRingTaskService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?) = HeadlessJsTaskConfig("TalyvorCallRing", Arguments.createMap(), 60_000L, true)
}

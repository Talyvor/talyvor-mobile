package com.talyvor.calls

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.telecom.DisconnectCause
import android.telecom.PhoneAccount
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import com.facebook.react.HeadlessJsTaskService

// B68.51 — incoming calls on Android's own calling service. Lens rings a call with a high-priority data message holding
// "call" and the call's id and nothing else (Lens B68.49). The call goes to the system's calling service as a
// self-managed call (Telecom, CallConnectionService), which shows it as a full-screen incoming call: the system's call
// notification with Answer and Decline, over the lock screen. It rings as "Talyvor"; the app names it from the phone's
// own chats (nameCall) and never from the push. Calls show in the phone's recent calls as Talyvor (Android 11 and on).
// Everything here runs on the main thread.

object CallRinger {
  const val EXTRA_CALL = "com.talyvor.calls.CALL"
  private const val TALYVOR = "Talyvor"
  /** Lens's join window: after it the call can't be answered, so it ends here even if the app never ran. */
  private const val RING_OUT_MS = 60_000L
  private const val CHANNEL = "talyvor_calls"
  private const val TAG = "talyvor_call"
  private val ID = Regex("^[A-Za-z0-9_-]{1,128}$")

  private class Ring(val call: String) {
    var name = TALYVOR
    var connection: CallConnection? = null
    var answered = false
    var shown = false
  }

  private val main = Handler(Looper.getMainLooper())
  private val calls = mutableMapOf<String, Ring>()
  private val events = mutableListOf<Map<String, String>>()
  private var ringtone: Ringtone? = null

  /** Told when there are events to take; set while the app listens. */
  var onEvent: (() -> Unit)? = null

  /** Every event since the last take, oldest first. */
  fun takeEvents(): List<Map<String, String>> = events.toList().also { events.clear() }

  /** A call's push: {"type": "call", "call_id"}. Rung once per call. */
  fun ring(context: Context, data: Map<String, String>) {
    val app = context.applicationContext
    main.post {
      val call = data["call_id"]?.takeIf { data["type"] == "call" && ID.matches(it) } ?: return@post
      if (calls.containsKey(call)) return@post
      val ring = Ring(call)
      calls[call] = ring
      if (!(Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && addToTelecom(app, call))) show(app, ring)
      emit(mapOf("type" to "ring", "call" to call))
      wakeApp(app)
      main.postDelayed({
        val r = calls[call]
        if (r != null && !r.answered) {
          end(app, call, "missed")
          emit(mapOf("type" to "end", "call" to call, "reason" to "missed"))
        }
      }, RING_OUT_MS)
    }
  }

  /** The system's calling service made the call's connection. */
  fun connected(call: String, connection: CallConnection): Boolean {
    val ring = calls[call] ?: return false
    ring.connection = connection
    connection.setCallerDisplayName(ring.name, TelecomManager.PRESENTATION_ALLOWED)
    return true
  }

  /** The system's calling service couldn't take the call (one is already in progress): it doesn't ring here. */
  fun failed(context: Context, call: String) {
    if (calls[call] == null) return
    end(context, call, "failed")
    emit(mapOf("type" to "end", "call" to call, "reason" to "failed"))
  }

  /** The system asks for the incoming call to be shown. */
  fun showIncoming(context: Context, call: String) {
    calls[call]?.let { show(context.applicationContext, it) }
  }

  fun name(context: Context, call: String, name: String) {
    val ring = calls[call] ?: return
    ring.name = name
    ring.connection?.setCallerDisplayName(name, TelecomManager.PRESENTATION_ALLOWED)
    if (ring.shown && !ring.answered) notify(context.applicationContext, ring)
  }

  fun answer(context: Context, call: String) {
    val ring = calls[call] ?: return
    if (ring.answered) return
    ring.answered = true
    quiet(context, call)
    ring.connection?.setActive()
    emit(mapOf("type" to "answer", "call" to call))
  }

  /** Declined, or hung up once answered, on the phone. */
  fun hangUp(context: Context, call: String) {
    val ring = calls[call] ?: return
    val reason = if (ring.answered) "ended" else "declined"
    end(context, call, reason)
    emit(mapOf("type" to "end", "call" to call, "reason" to reason))
  }

  /** Ends the call on the phone: rung out unanswered ("missed"), declined, could not ring, or ended elsewhere. */
  fun end(context: Context, call: String, reason: String) {
    val ring = calls.remove(call) ?: return
    quiet(context, call)
    ring.connection?.run {
      setDisconnected(
        DisconnectCause(
          when (reason) {
            "missed" -> DisconnectCause.MISSED
            "declined" -> DisconnectCause.REJECTED
            "failed" -> DisconnectCause.BUSY
            "ended" -> if (ring.answered) DisconnectCause.LOCAL else DisconnectCause.REMOTE
            else -> DisconnectCause.REMOTE
          },
        ),
      )
      destroy()
    }
  }

  private fun emit(event: Map<String, String>) {
    events.add(event)
    onEvent?.invoke()
  }

  private fun account(context: Context) = PhoneAccountHandle(ComponentName(context, CallConnectionService::class.java), "talyvor")

  /** Hands the call to the system's calling service, which then makes its connection (CallConnectionService). */
  private fun addToTelecom(context: Context, call: String): Boolean = try {
    val telecom = context.getSystemService(TelecomManager::class.java)
    val extras = Bundle().apply { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) putBoolean(PhoneAccount.EXTRA_LOG_SELF_MANAGED_CALLS, true) }
    telecom.registerPhoneAccount(
      PhoneAccount.builder(account(context), TALYVOR)
        .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED or PhoneAccount.CAPABILITY_SUPPORTS_VIDEO_CALLING or PhoneAccount.CAPABILITY_VIDEO_CALLING)
        .setExtras(extras)
        .build(),
    )
    telecom.addNewIncomingCall(account(context), Bundle().apply { putBundle(TelecomManager.EXTRA_INCOMING_CALL_EXTRAS, Bundle().apply { putString(EXTRA_CALL, call) }) })
    true
  } catch (e: SecurityException) {
    false
  } catch (e: IllegalArgumentException) {
    false
  }

  /** The full-screen incoming call: the system's call notification, its ring and vibration. */
  private fun show(context: Context, ring: Ring) {
    ring.shown = true
    notify(context, ring)
    if (ringtone == null) {
      ringtone = RingtoneManager.getRingtone(context, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))?.apply {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) isLooping = true
        play()
      }
    }
  }

  private fun notify(context: Context, ring: Ring) {
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled()) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(CHANNEL, "Calls", NotificationManager.IMPORTANCE_HIGH).apply {
        setSound(null, null)
        enableVibration(true)
      }
      context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }
    val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    val code = ring.call.hashCode()
    val answer = PendingIntent.getActivity(
      context, code, Intent(context, CallAnswerActivity::class.java).putExtra(EXTRA_CALL, ring.call).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), flags,
    )
    val decline = PendingIntent.getBroadcast(context, code, Intent(context, CallDeclineReceiver::class.java).putExtra(EXTRA_CALL, ring.call), flags)
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName)?.let { PendingIntent.getActivity(context, code, it, flags) }
    val caller = Person.Builder().setName(ring.name).setImportant(true).build()
    val notification = NotificationCompat.Builder(context, CHANNEL)
      .setSmallIcon(context.applicationInfo.icon)
      .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, decline, answer))
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setTimeoutAfter(RING_OUT_MS)
      .setFullScreenIntent(open ?: answer, true)
      .build()
    try {
      manager.notify(TAG, code, notification)
    } catch (e: SecurityException) {
      // Notifications were turned off for Talyvor: the system's calling service still has the call.
    }
  }

  /** Stops the ring and takes the incoming call's notification away. */
  private fun quiet(context: Context, call: String) {
    NotificationManagerCompat.from(context).cancel(TAG, call.hashCode())
    if (calls.values.none { it.shown && !it.answered }) {
      ringtone?.stop()
      ringtone = null
    }
  }

  /** Starts the app's code with no screen (CallRingTaskService) so it names the call and ends it in time. */
  private fun wakeApp(context: Context) {
    try {
      context.startService(Intent(context, CallRingTaskService::class.java))
      HeadlessJsTaskService.acquireWakeLockNow(context)
    } catch (e: IllegalStateException) {
      // Not allowed to start now: the call still rings, and ends when Lens's join window closes.
    }
  }
}

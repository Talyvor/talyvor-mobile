package com.talyvor.calls

import android.content.Context
import android.net.Uri
import android.os.Build
import android.telecom.Connection
import android.telecom.ConnectionRequest
import android.telecom.ConnectionService
import android.telecom.DisconnectCause
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import androidx.annotation.RequiresApi

// B68.51 — the system's calling service asks here for each incoming call CallRinger handed it: a self-managed
// connection that rings until it is answered, declined or ends.

@RequiresApi(Build.VERSION_CODES.O)
class CallConnectionService : ConnectionService() {
  override fun onCreateIncomingConnection(account: PhoneAccountHandle?, request: ConnectionRequest?): Connection {
    val call = request?.extras?.getString(CallRinger.EXTRA_CALL)
    val connection = CallConnection(applicationContext, call ?: "")
    connection.connectionProperties = Connection.PROPERTY_SELF_MANAGED
    connection.audioModeIsVoip = true
    connection.setAddress(Uri.fromParts("talyvor", "Talyvor", null), TelecomManager.PRESENTATION_ALLOWED)
    if (call == null || !CallRinger.connected(call, connection)) {
      connection.setDisconnected(DisconnectCause(DisconnectCause.CANCELED))
      connection.destroy()
      return connection
    }
    connection.setRinging()
    return connection
  }

  override fun onCreateIncomingConnectionFailed(account: PhoneAccountHandle?, request: ConnectionRequest?) {
    request?.extras?.getString(CallRinger.EXTRA_CALL)?.let { CallRinger.failed(applicationContext, it) }
  }
}

@RequiresApi(Build.VERSION_CODES.O)
class CallConnection(private val context: Context, private val call: String) : Connection() {
  override fun onShowIncomingCallUi() = CallRinger.showIncoming(context, call)

  override fun onAnswer() = CallRinger.answer(context, call)

  override fun onAnswer(videoState: Int) = CallRinger.answer(context, call)

  override fun onReject() = CallRinger.hangUp(context, call)

  override fun onDisconnect() = CallRinger.hangUp(context, call)

  override fun onAbort() = CallRinger.hangUp(context, call)
}

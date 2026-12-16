package com.squadcore.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.TextView
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject

/**
 * 📞 Llamadas en segundo plano (Android), expuesto a la web como `window.SCCall`:
 *  - start(título, texto): servicio en primer plano con notificación fija "Llamada en curso"
 *    (Silenciar / Colgar). Mantiene vivo el micrófono con la pantalla bloqueada o la app minimizada.
 *  - incoming(de, video): notificación de llamada entrante a pantalla completa (se ve con el
 *    teléfono bloqueado), con Contestar / Rechazar.
 *  - bubble(true|false): burbuja flotante sobre otras apps mientras la app está en segundo plano
 *    (requiere el permiso "Mostrar sobre otras apps"; overlayAllowed / openOverlaySettings).
 * Los botones vuelven a la web como `window.dispatchEvent(new CustomEvent("sc-call", {detail}))`.
 */
class ScCall(private val act: Activity, private val web: WebView) {
  companion object {
    const val CH_ONGOING = "sc_call_ongoing"
    const val CH_RING = "sc_call_ring"
    const val ID_ONGOING = 7101
    const val ID_RING = 7102
    const val ACTION = "com.squadcore.app.CALL_ACTION"
    @Volatile var title = "SquadCore"
    @Volatile var text = "Llamada en curso"
    @Volatile var muted = false
  }

  private var bubbleView: TextView? = null
  private var bubbleWanted = false

  private val receiver = object : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
      val a = i.getStringExtra("a") ?: return
      if (a == "answer" || a == "open") bringToFront()
      if (a == "decline" || a == "answer") NotificationManagerCompat.from(act).cancel(ID_RING)
      emit(a)
    }
  }

  init {
    channels(act)
    val f = IntentFilter(ACTION)
    ContextCompat.registerReceiver(act, receiver, f, ContextCompat.RECEIVER_NOT_EXPORTED)
  }

  private fun emit(type: String) {
    val o = JSONObject().put("type", type)
    web.post { web.evaluateJavascript("window.dispatchEvent(new CustomEvent('sc-call',{detail:$o}))", null) }
  }

  private fun bringToFront() {
    val i = act.packageManager.getLaunchIntentForPackage(act.packageName)?.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_NEW_TASK)
    if (i != null) act.startActivity(i)
  }

  @JavascriptInterface fun start(t: String, x: String) {
    title = t
    text = x
    val i = Intent(act, CallService::class.java)
    try {
      ContextCompat.startForegroundService(act, i)
    } catch (_: Exception) {}
  }

  @SuppressLint("MissingPermission")
  @JavascriptInterface fun update(t: String, x: String, isMuted: Boolean) {
    title = t
    text = x
    muted = isMuted
    if (CallService.running && (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(act, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)) {
      try {
        NotificationManagerCompat.from(act).notify(ID_ONGOING, CallService.build(act))
      } catch (_: Exception) {}
    }
    act.runOnUiThread { bubbleView?.text = if (isMuted) "🔇" else "📞" }
  }

  @JavascriptInterface fun stop() {
    act.stopService(Intent(act, CallService::class.java))
    bubble(false)
  }

  @SuppressLint("MissingPermission")
  @JavascriptInterface fun incoming(from: String, video: Boolean) {
    val open = act.packageManager.getLaunchIntentForPackage(act.packageName)!!.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
    val full = PendingIntent.getActivity(act, 11, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val n = NotificationCompat.Builder(act, CH_RING)
      .setSmallIcon(android.R.drawable.sym_call_incoming)
      .setContentTitle(if (video) "📹 Videollamada de $from" else "📞 Llamada de $from")
      .setContentText("SquadCore")
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setOngoing(true)
      .setAutoCancel(true)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setFullScreenIntent(full, true)
      .setContentIntent(full)
      .addAction(0, "Rechazar", action("decline", 12))
      .addAction(0, "Contestar", action("answer", 13))
      .setTimeoutAfter(45_000)
      .build()
    try {
      NotificationManagerCompat.from(act).notify(ID_RING, n)
    } catch (_: Exception) {}
  }

  @JavascriptInterface fun cancelIncoming() {
    NotificationManagerCompat.from(act).cancel(ID_RING)
  }

  private fun action(a: String, code: Int): PendingIntent =
    PendingIntent.getBroadcast(act, code, Intent(ACTION).setPackage(act.packageName).putExtra("a", a), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

  // ---------------- burbuja flotante ----------------
  @JavascriptInterface fun overlayAllowed(): Boolean = Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(act)

  @JavascriptInterface fun openOverlaySettings() {
    act.runOnUiThread {
      try {
        act.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${act.packageName}")))
      } catch (_: Exception) {}
    }
  }

  /** La web la pide al pasar a segundo plano durante una llamada (y la quita al volver). */
  @JavascriptInterface fun bubble(show: Boolean) {
    bubbleWanted = show
    act.runOnUiThread {
      val wm = act.getSystemService(Context.WINDOW_SERVICE) as WindowManager
      if (!show) {
        bubbleView?.let { try { wm.removeView(it) } catch (_: Exception) {} }
        bubbleView = null
        return@runOnUiThread
      }
      if (bubbleView != null || !overlayAllowed()) return@runOnUiThread
      val size = (64 * act.resources.displayMetrics.density).toInt()
      val v = TextView(act).apply {
        text = if (muted) "🔇" else "📞"
        textSize = 26f
        gravity = Gravity.CENTER
        background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(Color.parseColor("#00A884"))
          setStroke((3 * act.resources.displayMetrics.density).toInt(), Color.WHITE)
        }
        elevation = 12f
      }
      @Suppress("DEPRECATION")
      val type = if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY else WindowManager.LayoutParams.TYPE_PHONE
      val lp = WindowManager.LayoutParams(size, size, type, WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT).apply {
        gravity = Gravity.TOP or Gravity.START
        x = 24
        y = 300
      }
      // arrastrar para mover; tocar para volver a la llamada
      var sx = 0; var sy = 0; var tx = 0f; var ty = 0f; var moved = false
      v.setOnTouchListener { _, e ->
        when (e.action) {
          MotionEvent.ACTION_DOWN -> { sx = lp.x; sy = lp.y; tx = e.rawX; ty = e.rawY; moved = false; true }
          MotionEvent.ACTION_MOVE -> {
            val dx = (e.rawX - tx).toInt(); val dy = (e.rawY - ty).toInt()
            if (kotlin.math.abs(dx) + kotlin.math.abs(dy) > 12) moved = true
            lp.x = sx + dx; lp.y = sy + dy
            try { wm.updateViewLayout(v, lp) } catch (_: Exception) {}
            true
          }
          MotionEvent.ACTION_UP -> { if (!moved) { bringToFront(); emit("open") }; true }
          else -> false
        }
      }
      try {
        wm.addView(v, lp)
        bubbleView = v
      } catch (_: Exception) {}
    }
  }

  private fun channels(c: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val nm = c.getSystemService(NotificationManager::class.java)
    nm.createNotificationChannel(NotificationChannel(CH_ONGOING, "Llamada en curso", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
    nm.createNotificationChannel(NotificationChannel(CH_RING, "Llamadas entrantes", NotificationManager.IMPORTANCE_HIGH).apply {
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      enableVibration(true)
      vibrationPattern = longArrayOf(0, 600, 400, 600, 400, 600)
    })
  }
}

/** Servicio en primer plano: la llamada sigue con la pantalla apagada o la app en segundo plano. */
class CallService : Service() {
  companion object {
    @Volatile var running = false
    fun build(c: Context): Notification {
      val open = c.packageManager.getLaunchIntentForPackage(c.packageName)!!.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
      val pi = PendingIntent.getActivity(c, 21, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      fun act(a: String, code: Int) = PendingIntent.getBroadcast(c, code, Intent(ScCall.ACTION).setPackage(c.packageName).putExtra("a", a), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      return NotificationCompat.Builder(c, ScCall.CH_ONGOING)
        .setSmallIcon(android.R.drawable.sym_action_call)
        .setContentTitle(ScCall.title)
        .setContentText(ScCall.text)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setCategory(NotificationCompat.CATEGORY_CALL)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setContentIntent(pi)
        .addAction(0, if (ScCall.muted) "Activar micro" else "Silenciar", act("mute", 22))
        .addAction(0, "Colgar", act("hangup", 23))
        .build()
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    running = true
    val n = build(this)
    try {
      if (Build.VERSION.SDK_INT >= 30) startForeground(ScCall.ID_ONGOING, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
      else startForeground(ScCall.ID_ONGOING, n)
    } catch (_: Exception) {
      stopSelf()
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    running = false
    super.onDestroy()
  }
}

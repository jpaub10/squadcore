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
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.TextView
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import android.content.pm.ActivityInfo
import org.json.JSONObject

/**
 * 📞 Llamadas en Android, expuesto a la web como `window.SCCall`:
 *  - start/update/stop: servicio en primer plano con notificación fija "Llamada en curso"
 *    (Silenciar / Colgar): la llamada sigue con la pantalla bloqueada o la app minimizada.
 *  - listen/unlisten: servicio ScListen que recibe llamadas y mensajes con la app CERRADA.
 *  - status/askNotif/openFsiSettings/askBattery/openAppSettings: permisos que algunos teléfonos
 *    (p. ej. Samsung) bloquean y sin los que no aparece la llamada entrante.
 *  - bubble: burbuja flotante sobre otras apps durante una llamada.
 * Los botones de las notificaciones vuelven a la web como el evento `sc-call`.
 */
class ScCall(private val act: Activity, private val web: WebView) {
  companion object {
    @Volatile var title = "SquadCore"
    @Volatile var text = "Llamada en curso"
    @Volatile var muted = false
    @Volatile var visible = false
    @Volatile var activityAlive = false
    @Volatile var instance: ScCall? = null
    /** contestar/abrir pendiente (de una notificación) para cuando cargue la web */
    @Volatile var pending: JSONObject? = null

    fun takeIntent(c: Context, i: Intent?) {
      if (i == null) return
      val room = i.getStringExtra("sc_room") ?: return
      val o = JSONObject()
      o.put("room", room)
      o.put("action", i.getStringExtra("sc_action") ?: "open")
      o.put("video", i.getBooleanExtra("sc_video", false))
      // ↩ Responder desde la notificación (app cerrada): el texto lo cifra y envía la web al cargar
      val reply = try { RemoteInput.getResultsFromIntent(i)?.getCharSequence(ScNotif.KEY_REPLY)?.toString() } catch (_: Exception) { null }
      if (!reply.isNullOrBlank()) {
        o.put("action", "reply")
        o.put("text", reply)
        ScNotif.clearMessages(c, room)
      }
      i.removeExtra("sc_room")
      ScNotif.cancelIncoming(c, room)
      pending = o
      instance?.emit(JSONObject().put("type", "pending"))
    }

    /** Botones de notificación (Silenciar / Colgar / Rechazar) → la web. */
    fun fromNotification(a: String) {
      instance?.emit(JSONObject().put("type", a))
    }
  }

  private var bubbleView: TextView? = null

  init {
    instance = this
    ScNotif.channels(act)
  }

  fun emit(o: JSONObject) {
    web.post { web.evaluateJavascript("window.dispatchEvent(new CustomEvent('sc-call',{detail:$o}))", null) }
  }

  private fun bringToFront() {
    val i = act.packageManager.getLaunchIntentForPackage(act.packageName)
    if (i != null) {
      i.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_NEW_TASK)
      act.startActivity(i)
    }
  }

  // ---------------- llamada en curso ----------------
  @JavascriptInterface fun start(t: String, x: String) {
    title = t
    text = x
    try {
      ContextCompat.startForegroundService(act, Intent(act, CallService::class.java))
    } catch (_: Exception) {}
  }

  @SuppressLint("MissingPermission")
  @JavascriptInterface fun update(t: String, x: String, isMuted: Boolean) {
    title = t
    text = x
    muted = isMuted
    if (CallService.running && ScNotif.notifAllowed(act)) {
      try {
        NotificationManagerCompat.from(act).notify(ScNotif.ID_ONGOING, CallService.build(act))
      } catch (_: Exception) {}
    }
    act.runOnUiThread { bubbleView?.text = if (isMuted) "🔇" else "📞" }
  }

  @JavascriptInterface fun stop() {
    act.stopService(Intent(act, CallService::class.java))
    bubble(false)
  }

  // ---------------- llamada entrante (app abierta pero en segundo plano) ----------------
  @JavascriptInterface fun incoming(from: String, video: Boolean) {
    // si el servicio nativo está escuchando, él ya la muestra (evita duplicados)
    if (ScListen.running) return
    ScNotif.showIncoming(act, "", from, video)
  }

  @JavascriptInterface fun cancelIncoming() {
    ScNotif.cancelAllIncoming(act)
  }

  @JavascriptInterface fun pending(): String {
    val p = pending ?: return ""
    pending = null
    return p.toString()
  }

  // ---------------- recibir con la app cerrada ----------------
  @JavascriptInterface fun listen(base: String, token: String) {
    ScListen.save(act, base, token)
    ScListen.start(act)
  }

  @JavascriptInterface fun unlisten() {
    ScListen.save(act, "", "")
    act.stopService(Intent(act, ScListen::class.java))
  }

  @JavascriptInterface fun listening(): Boolean = ScListen.running

  @JavascriptInterface fun status(): String {
    val pm = act.getSystemService(Context.POWER_SERVICE) as PowerManager
    val nm = act.getSystemService(NotificationManager::class.java)
    val fsi = if (Build.VERSION.SDK_INT >= 34) nm.canUseFullScreenIntent() else true
    val o = JSONObject()
    o.put("notif", ScNotif.notifAllowed(act))
    o.put("fsi", fsi)
    o.put("battery", pm.isIgnoringBatteryOptimizations(act.packageName))
    o.put("overlay", overlayAllowed())
    o.put("listening", ScListen.running)
    o.put("maker", Build.MANUFACTURER ?: "")
    o.put("model", Build.MODEL ?: "")
    o.put("sdk", Build.VERSION.SDK_INT)
    return o.toString()
  }

  @JavascriptInterface fun askNotif() {
    act.runOnUiThread {
      if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(act, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
        ActivityCompat.requestPermissions(act, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 7301)
      } else {
        notifSettings()
      }
    }
  }

  @JavascriptInterface fun openAppNotifSettings() {
    act.runOnUiThread { notifSettings() }
  }

  private fun notifSettings() {
    try {
      val i = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
      i.putExtra(Settings.EXTRA_APP_PACKAGE, act.packageName)
      act.startActivity(i)
    } catch (_: Exception) {
      appSettings()
    }
  }

  private fun appSettings() {
    try {
      act.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${act.packageName}")))
    } catch (_: Exception) {}
  }

  @JavascriptInterface fun openFsiSettings() {
    act.runOnUiThread {
      try {
        if (Build.VERSION.SDK_INT >= 34) act.startActivity(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${act.packageName}")))
        else notifSettings()
      } catch (_: Exception) {
        notifSettings()
      }
    }
  }

  @SuppressLint("BatteryLife")
  @JavascriptInterface fun askBattery() {
    act.runOnUiThread {
      try {
        act.startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:${act.packageName}")))
      } catch (_: Exception) {
        appSettings()
      }
    }
  }

  @JavascriptInterface fun openAppSettings() {
    act.runOnUiThread { appSettings() }
  }

  // ---------------- 15. PermissionsManager: permisos en tiempo de ejecución ----------------
  private fun permName(k: String): List<String> = when (k) {
    "notif" -> if (Build.VERSION.SDK_INT >= 33) listOf(Manifest.permission.POST_NOTIFICATIONS) else emptyList()
    "mic" -> listOf(Manifest.permission.RECORD_AUDIO)
    "camera" -> listOf(Manifest.permission.CAMERA)
    "media" -> if (Build.VERSION.SDK_INT >= 33) listOf("android.permission.READ_MEDIA_IMAGES", "android.permission.READ_MEDIA_VIDEO") else listOf(Manifest.permission.READ_EXTERNAL_STORAGE)
    else -> emptyList()
  }
  private fun granted(p: String) = ContextCompat.checkSelfPermission(act, p) == PackageManager.PERMISSION_GRANTED

  /** Estado de cada permiso: {"notif":true,"mic":false,...} */
  @JavascriptInterface fun permStatus(): String {
    val o = JSONObject()
    for (k in listOf("notif", "mic", "camera", "media")) {
      o.put(k, if (k == "notif") ScNotif.notifAllowed(act) else permName(k).all { granted(it) })
    }
    return o.toString()
  }

  /** Pide de una vez los que falten (Android los muestra uno tras otro). keys: "notif,mic,camera,media" */
  @JavascriptInterface fun askPerms(keys: String) {
    val need = keys.split(",").map { it.trim() }.flatMap { permName(it) }.filter { !granted(it) }.distinct()
    if (need.isEmpty()) return
    act.runOnUiThread {
      try {
        ActivityCompat.requestPermissions(act, need.toTypedArray(), 7302)
      } catch (_: Exception) {}
    }
  }

  // ---------------- visor a pantalla completa (pantalla compartida) ----------------
  /** Oculta barras del sistema y (opcional) gira a horizontal. mode: 0 libre, 1 horizontal, 2 vertical */
  @JavascriptInterface fun immersive(on: Boolean, mode: Int) {
    act.runOnUiThread {
      val ctl = WindowCompat.getInsetsController(act.window, act.window.decorView)
      if (on) {
        ctl.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        ctl.hide(WindowInsetsCompat.Type.systemBars())
      } else {
        ctl.show(WindowInsetsCompat.Type.systemBars())
      }
      act.requestedOrientation = when {
        !on -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        mode == 1 -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        mode == 2 -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
        else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
      }
    }
  }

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
    act.runOnUiThread { setBubble(show) }
  }

  private fun setBubble(show: Boolean) {
    val wm = act.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    if (!show) {
      val old = bubbleView
      if (old != null) {
        try { wm.removeView(old) } catch (_: Exception) {}
      }
      bubbleView = null
      return
    }
    if (bubbleView != null || !overlayAllowed()) return
    val dens = act.resources.displayMetrics.density
    val size = (64 * dens).toInt()
    val v = TextView(act)
    v.text = if (muted) "🔇" else "📞"
    v.textSize = 26f
    v.gravity = Gravity.CENTER
    val bg = GradientDrawable()
    bg.shape = GradientDrawable.OVAL
    bg.setColor(Color.parseColor("#00A884"))
    bg.setStroke((3 * dens).toInt(), Color.WHITE)
    v.background = bg
    v.elevation = 12f
    @Suppress("DEPRECATION")
    val type = if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY else WindowManager.LayoutParams.TYPE_PHONE
    val lp = WindowManager.LayoutParams(size, size, type, WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT)
    lp.gravity = Gravity.TOP or Gravity.START
    lp.x = 24
    lp.y = 300
    var sx = 0
    var sy = 0
    var tx = 0f
    var ty = 0f
    var moved = false
    v.setOnTouchListener { _, e ->
      when (e.action) {
        MotionEvent.ACTION_DOWN -> {
          sx = lp.x
          sy = lp.y
          tx = e.rawX
          ty = e.rawY
          moved = false
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = (e.rawX - tx).toInt()
          val dy = (e.rawY - ty).toInt()
          if (kotlin.math.abs(dx) + kotlin.math.abs(dy) > 12) moved = true
          lp.x = sx + dx
          lp.y = sy + dy
          try { wm.updateViewLayout(v, lp) } catch (_: Exception) {}
        }
        MotionEvent.ACTION_UP -> {
          if (!moved) {
            bringToFront()
            emit(JSONObject().put("type", "open"))
          }
        }
      }
      true
    }
    try {
      wm.addView(v, lp)
      bubbleView = v
    } catch (_: Exception) {}
  }
}

/** Notificaciones de llamadas y mensajes (las usan ScCall y ScListen). */
object ScNotif {
  const val CH_ONGOING = "sc_call_ongoing"
  const val CH_RING = "sc_call_ring2"
  const val CH_MSG = "sc_msgs"
  /**
   * Canal del aviso del servicio que escucha llamadas con la app cerrada.
   * Android 9+: canal OCULTO (IMPORTANCE_NONE) → el servicio sigue vivo y las llamadas llegan, pero el aviso
   * «Lista para recibir llamadas» no aparece en la barra ni en la cortina. Android 8 muestra en su lugar un
   * aviso del sistema «se está ejecutando», así que ahí se queda el canal mínimo y silencioso.
   * (El ajuste de un canal ya creado NO se puede cambiar: por eso cada cambio usa un id nuevo.)
   */
  val CH_LISTEN: String get() = if (Build.VERSION.SDK_INT >= 28) "sc_listen_hidden" else "sc_listen_quiet"
  private val CH_LISTEN_OLD = listOf("sc_listen", "sc_listen_quiet")
  const val ID_ONGOING = 7101
  const val ID_LISTEN = 7103
  const val KEY_REPLY = "sc_reply"
  const val GROUP_MSG = "sc_msgs_group"
  const val ID_MSG_SUMMARY = 7199
  /** últimas líneas por chat mientras sigan sin leer (13. agrupado estilo WhatsApp) */
  private val stacks = java.util.concurrent.ConcurrentHashMap<String, MutableList<String>>()
  private val counts = java.util.concurrent.ConcurrentHashMap<String, Int>()
  private val titles = java.util.concurrent.ConcurrentHashMap<String, String>()

  fun notifAllowed(c: Context): Boolean {
    if (!NotificationManagerCompat.from(c).areNotificationsEnabled()) return false
    if (Build.VERSION.SDK_INT < 33) return true
    return ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
  }

  fun channels(c: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val nm = c.getSystemService(NotificationManager::class.java)
    try { nm.deleteNotificationChannel("sc_call_ring") } catch (_: Exception) {} // canal viejo (sin tono de llamada)
    val ongoing = NotificationChannel(CH_ONGOING, "Llamada en curso", NotificationManager.IMPORTANCE_LOW)
    ongoing.setShowBadge(false)
    nm.createNotificationChannel(ongoing)
    val ring = NotificationChannel(CH_RING, "Llamadas entrantes", NotificationManager.IMPORTANCE_HIGH)
    ring.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    ring.enableVibration(true)
    ring.vibrationPattern = longArrayOf(0, 800, 500, 800, 500, 800)
    val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
    ring.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), attrs)
    nm.createNotificationChannel(ring)
    val msg = NotificationChannel(CH_MSG, "Mensajes (app cerrada)", NotificationManager.IMPORTANCE_HIGH)
    msg.lockscreenVisibility = Notification.VISIBILITY_PRIVATE
    nm.createNotificationChannel(msg)
    // migración: borrar los canales viejos del aviso (el actual se conserva tal cual lo dejó la persona)
    for (id in CH_LISTEN_OLD) {
      if (id == CH_LISTEN) continue
      try { if (nm.getNotificationChannel(id) != null) nm.deleteNotificationChannel(id) } catch (_: Exception) {}
    }
    val hidden = Build.VERSION.SDK_INT >= 28
    val listen = NotificationChannel(CH_LISTEN, "Conexión en segundo plano", if (hidden) NotificationManager.IMPORTANCE_NONE else NotificationManager.IMPORTANCE_MIN)
    listen.setShowBadge(false)
    listen.setSound(null, null)
    listen.enableVibration(false)
    listen.enableLights(false)
    listen.lockscreenVisibility = Notification.VISIBILITY_SECRET
    listen.description = if (hidden) "Oculto: SquadCore escucha llamadas con la app cerrada sin mostrar ningún aviso. Actívalo solo si quieres verlo." else "Aviso fijo necesario para recibir llamadas con la app cerrada. Puedes ocultarlo."
    nm.createNotificationChannel(listen)
  }

  private fun idFor(room: String): Int = 7200 + (room.hashCode() and 0x7ff)

  fun openIntent(c: Context, room: String, action: String, video: Boolean, code: Int): PendingIntent {
    val i = c.packageManager.getLaunchIntentForPackage(c.packageName) ?: Intent()
    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
    i.putExtra("sc_room", room)
    i.putExtra("sc_action", action)
    i.putExtra("sc_video", video)
    return PendingIntent.getActivity(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  fun broadcast(c: Context, a: String, room: String, code: Int): PendingIntent {
    val i = Intent(c, ScCallReceiver::class.java)
    i.putExtra("a", a)
    i.putExtra("room", room)
    return PendingIntent.getBroadcast(c, code, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  @SuppressLint("MissingPermission")
  fun showIncoming(c: Context, room: String, from: String, video: Boolean) {
    channels(c)
    val id = idFor(room)
    val title = if (video) "📹 Videollamada de $from" else "📞 Llamada de $from"
    val n = NotificationCompat.Builder(c, CH_RING)
      .setSmallIcon(android.R.drawable.sym_call_incoming)
      .setContentTitle(title)
      .setContentText("SquadCore · toca para contestar")
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(true)
      .setFullScreenIntent(openIntent(c, room, "open", video, id), true)
      .setContentIntent(openIntent(c, room, "open", video, id + 1))
      .addAction(0, "Rechazar", broadcast(c, "decline", room, id + 2))
      .addAction(0, "Contestar", openIntent(c, room, "answer", video, id + 3))
      .setTimeoutAfter(50_000)
      .build()
    n.flags = n.flags or Notification.FLAG_INSISTENT // el tono suena hasta contestar o rechazar
    try {
      NotificationManagerCompat.from(c).notify("ring", id, n)
    } catch (_: Exception) {}
  }

  fun cancelIncoming(c: Context, room: String) {
    NotificationManagerCompat.from(c).cancel("ring", idFor(room))
  }

  fun cancelAllIncoming(c: Context) {
    try {
      val nm = c.getSystemService(NotificationManager::class.java)
      for (s in nm.activeNotifications) {
        if (s.tag == "ring") nm.cancel(s.tag, s.id)
      }
    } catch (_: Exception) {}
  }

  @SuppressLint("MissingPermission")
  fun showMessage(c: Context, room: String, title: String, body: String) {
    channels(c)
    val id = idFor(room)
    val lines = stacks.getOrPut(room) { mutableListOf() }
    synchronized(lines) {
      lines.add(body)
      while (lines.size > 6) lines.removeAt(0)
    }
    val count = (counts[room] ?: 0) + 1
    counts[room] = count
    titles[room] = title
    val style = NotificationCompat.InboxStyle()
    synchronized(lines) { lines.forEach { style.addLine(it) } }
    if (count > lines.size) style.setSummaryText("$count mensajes")
    // Responder: abre la app con el texto (el cifrado E2EE solo se puede hacer allí)
    val replyIntent = (c.packageManager.getLaunchIntentForPackage(c.packageName) ?: Intent()).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
      putExtra("sc_room", room)
      putExtra("sc_action", "open")
    }
    val mutable = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
    val replyPi = PendingIntent.getActivity(c, id + 5, replyIntent, PendingIntent.FLAG_UPDATE_CURRENT or mutable)
    val input = RemoteInput.Builder(KEY_REPLY).setLabel("Escribe una respuesta…").build()
    val replyAction = NotificationCompat.Action.Builder(0, "Responder", replyPi)
      .addRemoteInput(input)
      .setAllowGeneratedReplies(true)
      .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY)
      .build()
    val readAction = NotificationCompat.Action.Builder(0, "Marcar como leído", broadcast(c, "msg_read", room, id + 6))
      .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_MARK_AS_READ)
      .setShowsUserInterface(false)
      .build()
    val n = NotificationCompat.Builder(c, CH_MSG)
      .setSmallIcon(android.R.drawable.sym_action_chat)
      .setContentTitle(if (count > 1) "$title ($count mensajes)" else title)
      .setContentText(body)
      .setStyle(style)
      .setNumber(count)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setGroup(GROUP_MSG)
      .setOnlyAlertOnce(false)
      .setAutoCancel(true)
      .setDeleteIntent(broadcast(c, "msg_dismiss", room, id + 7))
      .setContentIntent(openIntent(c, room, "open", false, id + 4))
      .addAction(replyAction)
      .addAction(readAction)
      .build()
    try {
      NotificationManagerCompat.from(c).notify("msg", id, n)
      showSummary(c)
    } catch (_: Exception) {}
  }

  /** Resumen global del paquete (Android agrupa todos los chats bajo él). */
  @SuppressLint("MissingPermission")
  private fun showSummary(c: Context) {
    val rooms = counts.keys.toList()
    if (rooms.size < 2) return
    val total = rooms.sumOf { counts[it] ?: 0 }
    val style = NotificationCompat.InboxStyle().setSummaryText("$total mensajes de ${rooms.size} chats")
    rooms.take(6).forEach { r -> style.addLine("${titles[r] ?: "Chat"}: ${stacks[r]?.lastOrNull() ?: ""}") }
    val open = c.packageManager.getLaunchIntentForPackage(c.packageName) ?: Intent()
    val pi = PendingIntent.getActivity(c, 33, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val s = NotificationCompat.Builder(c, CH_MSG)
      .setSmallIcon(android.R.drawable.sym_action_chat)
      .setContentTitle("SquadCore")
      .setContentText("$total mensajes de ${rooms.size} chats")
      .setStyle(style)
      .setGroup(GROUP_MSG)
      .setGroupSummary(true)
      .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
      .setAutoCancel(true)
      .setContentIntent(pi)
      .build()
    try {
      NotificationManagerCompat.from(c).notify("msg", ID_MSG_SUMMARY, s)
    } catch (_: Exception) {}
  }

  /** Olvida y quita la notificación de un chat (leído, respondido o descartado). */
  fun clearMessages(c: Context, room: String, cancel: Boolean = true) {
    stacks.remove(room)
    counts.remove(room)
    titles.remove(room)
    try {
      val nm = NotificationManagerCompat.from(c)
      if (cancel) nm.cancel("msg", idFor(room))
      if (counts.isEmpty()) nm.cancel("msg", ID_MSG_SUMMARY) else showSummary(c)
    } catch (_: Exception) {}
  }
}

/** Botones de las notificaciones que no abren la app (Rechazar, Silenciar, Colgar). */
class ScCallReceiver : BroadcastReceiver() {
  override fun onReceive(c: Context, i: Intent) {
    val a = i.getStringExtra("a") ?: return
    val room = i.getStringExtra("room") ?: ""
    // 13. ✓ Marcar como leído sin abrir la app
    if (a == "msg_read" || a == "msg_dismiss") {
      ScNotif.clearMessages(c, room, a == "msg_read")
      if (a == "msg_read" && room.isNotEmpty()) {
        val pr = goAsync()
        Thread {
          try {
            ScListen.post(c, "/api/rooms/$room/read")
          } catch (_: Exception) {}
          pr.finish()
        }.start()
      }
      return
    }
    if (a == "decline") {
      if (room.isEmpty()) ScNotif.cancelAllIncoming(c) else ScNotif.cancelIncoming(c, room)
      if (room.isNotEmpty()) {
        val pr = goAsync()
        Thread {
          try {
            ScListen.post(c, "/api/voice/$room/decline")
          } catch (_: Exception) {}
          pr.finish()
        }.start()
      }
    }
    ScCall.fromNotification(a)
  }
}

/** Servicio en primer plano: la llamada sigue con la pantalla apagada o la app en segundo plano. */
class CallService : Service() {
  companion object {
    @Volatile var running = false

    fun build(c: Context): Notification {
      val open = c.packageManager.getLaunchIntentForPackage(c.packageName) ?: Intent()
      open.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
      val pi = PendingIntent.getActivity(c, 21, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      return NotificationCompat.Builder(c, ScNotif.CH_ONGOING)
        .setSmallIcon(android.R.drawable.sym_action_call)
        .setContentTitle(ScCall.title)
        .setContentText(ScCall.text)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setCategory(NotificationCompat.CATEGORY_CALL)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setContentIntent(pi)
        .addAction(0, if (ScCall.muted) "Activar micro" else "Silenciar", ScNotif.broadcast(c, "mute", "", 22))
        .addAction(0, "Colgar", ScNotif.broadcast(c, "hangup", "", 23))
        .build()
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    running = true
    ScNotif.channels(this)
    val n = build(this)
    try {
      if (Build.VERSION.SDK_INT >= 30) startForeground(ScNotif.ID_ONGOING, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
      else startForeground(ScNotif.ID_ONGOING, n)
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

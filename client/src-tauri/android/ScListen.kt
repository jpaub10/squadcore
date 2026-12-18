package com.squadcore.app

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * 📱 Recibir llamadas (y avisos de mensajes) con la app CERRADA, sin Firebase.
 *
 * Servicio en primer plano liviano que mantiene una petición "long polling" al servidor
 * (GET /api/native/wait): el servidor la responde en cuanto alguien te llama o te escribe.
 * Muestra la llamada entrante a pantalla completa (con tono) aunque el teléfono esté bloqueado
 * o Samsung haya congelado la app. Arranca solo al encender el teléfono.
 */
class ScListen : Service() {
  companion object {
    @Volatile var running = false
    private const val PREFS = "sc_native"

    fun save(c: Context, base: String, token: String) {
      c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("base", base).putString("token", token).apply()
    }

    private fun base(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("base", "") ?: ""
    private fun token(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("token", "") ?: ""

    fun start(c: Context) {
      if (token(c).isEmpty() || base(c).isEmpty()) return
      // 14. ya escuchando: no reiniciar el servicio (cada reinicio volvía a publicar «Lista para recibir llamadas»)
      if (running) return
      try {
        ContextCompat.startForegroundService(c, Intent(c, ScListen::class.java))
      } catch (_: Exception) {}
    }

    /** POST autenticado y sin cuerpo (p. ej. rechazar una llamada desde la notificación). */
    fun post(c: Context, path: String) {
      val con = URL(base(c) + path).openConnection() as HttpURLConnection
      con.requestMethod = "POST"
      con.connectTimeout = 10_000
      con.readTimeout = 10_000
      con.setRequestProperty("Authorization", "Bearer " + token(c))
      con.setRequestProperty("Content-Type", "application/json")
      con.doOutput = true
      con.outputStream.use { it.write("{}".toByteArray()) }
      con.responseCode
      con.disconnect()
    }
  }

  @Volatile private var stop = false
  private var worker: Thread? = null

  override fun onBind(intent: Intent?): IBinder? = null

  private fun note(): Notification {
    val open = packageManager.getLaunchIntentForPackage(packageName) ?: Intent()
    val pi = PendingIntent.getActivity(this, 31, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    return NotificationCompat.Builder(this, ScNotif.CH_LISTEN)
      .setSmallIcon(android.R.drawable.stat_notify_chat)
      .setContentTitle("SquadCore")
      .setContentText("Lista para recibir llamadas")
      .setPriority(NotificationCompat.PRIORITY_MIN)
      .setOngoing(true)
      .setShowWhen(false)
      // 14. silenciosa y una sola vez: sin sonido, sin vibración, sin volver a alertar
      .setSilent(true)
      .setOnlyAlertOnce(true)
      .setLocalOnly(true)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setVisibility(NotificationCompat.VISIBILITY_SECRET)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_DEFERRED)
      .setContentIntent(pi)
      .build()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    ScNotif.channels(this)
    if (running && worker?.isAlive == true) {
      // ya en primer plano: Android exige startForeground otra vez, pero con la MISMA notificación silenciosa
      try {
        if (Build.VERSION.SDK_INT >= 34) startForeground(ScNotif.ID_LISTEN, note(), ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
        else startForeground(ScNotif.ID_LISTEN, note())
      } catch (_: Exception) {}
      return START_STICKY
    }
    try {
      if (Build.VERSION.SDK_INT >= 34) startForeground(ScNotif.ID_LISTEN, note(), ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
      else startForeground(ScNotif.ID_LISTEN, note())
    } catch (_: Exception) {
      stopSelf()
      return START_NOT_STICKY
    }
    running = true
    if (worker?.isAlive != true) {
      stop = false
      val t = Thread { loop() }
      t.isDaemon = true
      worker = t
      t.start()
    }
    return START_STICKY
  }

  override fun onDestroy() {
    stop = true
    running = false
    worker?.interrupt()
    super.onDestroy()
  }

  private fun loop() {
    var after = 0L
    var backoff = 3_000L
    while (!stop) {
      val b = base(this)
      val t = token(this)
      if (b.isEmpty() || t.isEmpty()) {
        stopSelf()
        return
      }
      try {
        val con = URL("$b/api/native/wait?after=$after").openConnection() as HttpURLConnection
        con.connectTimeout = 15_000
        con.readTimeout = 45_000
        con.setRequestProperty("Authorization", "Bearer $t")
        con.setRequestProperty("Accept", "application/json")
        val code = con.responseCode
        if (code == 401) {
          // sesión cerrada o caducada: dejar de escuchar hasta volver a entrar
          save(this, "", "")
          con.disconnect()
          stopSelf()
          return
        }
        if (code != 200) throw Exception("HTTP $code")
        val body = con.inputStream.bufferedReader().use { it.readText() }
        con.disconnect()
        val o = JSONObject(body)
        val evs = o.optJSONArray("events")
        if (evs != null) {
          for (i in 0 until evs.length()) {
            val e = evs.getJSONObject(i)
            handle(e.optJSONObject("p") ?: continue, e.optLong("ts"))
          }
        }
        after = o.optLong("next", after)
        backoff = 3_000L
      } catch (_: InterruptedException) {
        return
      } catch (_: Exception) {
        try {
          Thread.sleep(backoff)
        } catch (_: InterruptedException) {
          return
        }
        backoff = (backoff * 2).coerceAtMost(60_000L)
      }
    }
  }

  private fun handle(p: JSONObject, ts: Long) {
    val room = p.optString("room", "")
    val kind = p.optString("kind", "")
    when {
      kind == "call_end" -> ScNotif.cancelIncoming(this, room)
      p.optBoolean("call", false) -> {
        // una llamada de hace más de 45 s ya no está sonando
        if (System.currentTimeMillis() - ts > 45_000) return
        if (ScCall.visible) return // la app a la vista muestra su propia pantalla de llamada
        val from = p.optString("from_name", "").ifEmpty { p.optString("title", "Alguien") }
        ScNotif.showIncoming(this, room, from, p.optBoolean("video", false))
      }
      else -> {
        // mensajes: si la app sigue viva en segundo plano, ella avisa con el texto descifrado
        if (ScCall.activityAlive || ScCall.visible) return
        ScNotif.showMessage(this, room, p.optString("title", "SquadCore"), p.optString("body", "Nuevo mensaje"))
      }
    }
  }
}

/** Al encender el teléfono (o actualizar la app) vuelve a escuchar. */
class ScBootReceiver : BroadcastReceiver() {
  override fun onReceive(c: Context, i: Intent) {
    ScListen.start(c)
  }
}

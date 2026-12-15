package com.squadcore.app

import android.Manifest
import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.pm.PackageInfoCompat
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * Auto-actualización del APK sin pasar por el navegador.
 *
 * - El usuario activa UNA vez "Permitir de esta fuente" (REQUEST_INSTALL_PACKAGES) para SquadCore.
 * - La app descarga el APK del Release oficial de GitHub, comprueba que es SquadCore y no es más
 *   antiguo, y lo instala con PackageInstaller. En Android 12+ (UPDATE_PACKAGES_WITHOUT_USER_ACTION
 *   + "la app se actualiza a sí misma") no hace falta confirmar; en versiones anteriores Android
 *   muestra su diálogo (o una notificación para tocar, si la app está en segundo plano).
 * - Android además exige que el APK esté firmado con la MISMA llave que la app instalada.
 *
 * Expuesto a la web de la app como `window.SCAndroid`; los eventos vuelven como
 * `window.dispatchEvent(new CustomEvent("sc-android", { detail }))`.
 */
class ScUpdater(private val act: Activity, private val web: WebView) {
  companion object {
    /** Solo se descarga del Release oficial (nunca de una URL arbitraria). */
    const val ALLOWED = "https://github.com/jpaub10/squadcore/releases/download/"
    @Volatile private var busy = false
    fun apk(ctx: Context) = File(ctx.cacheDir, "sc-update.apk")
  }

  private fun emit(type: String, extra: Map<String, Any?> = emptyMap()) {
    val o = JSONObject()
    o.put("type", type)
    for ((k, v) in extra) o.put(k, v)
    web.post {
      web.evaluateJavascript("window.dispatchEvent(new CustomEvent('sc-android',{detail:$o}))", null)
    }
  }

  @JavascriptInterface fun sdk(): Int = Build.VERSION.SDK_INT

  /** ¿Puede actualizarse sin pasos extra? (Android 12+ = sin confirmar) */
  @JavascriptInterface fun silent(): Boolean = Build.VERSION.SDK_INT >= 31

  @JavascriptInterface fun canInstall(): Boolean =
    if (Build.VERSION.SDK_INT >= 26) act.packageManager.canRequestPackageInstalls() else true

  /** Abre directamente la pantalla con la casilla "Permitir de esta fuente" de SquadCore. */
  @JavascriptInterface fun openInstallSettings() {
    act.runOnUiThread {
      try {
        val i = if (Build.VERSION.SDK_INT >= 26) Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${act.packageName}"))
        else Intent(Settings.ACTION_SECURITY_SETTINGS)
        act.startActivity(i)
      } catch (_: Exception) {
        act.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${act.packageName}")))
      }
    }
  }

  /** Versión ya descargada y lista para instalar ("" si no hay). */
  @JavascriptInterface fun ready(): String {
    val f = apk(act)
    if (!f.exists()) return ""
    val info = act.packageManager.getPackageArchiveInfo(f.path, 0) ?: return ""
    val cur = act.packageManager.getPackageInfo(act.packageName, 0)
    if (info.packageName != act.packageName || PackageInfoCompat.getLongVersionCode(info) <= PackageInfoCompat.getLongVersionCode(cur)) {
      f.delete()
      return ""
    }
    return info.versionName ?: ""
  }

  /** Descarga en segundo plano. Eventos: progress {pct}, ready {version}, error {message}. */
  @JavascriptInterface fun download(url: String): Boolean {
    if (!url.startsWith(ALLOWED) || !url.endsWith(".apk")) return false
    if (busy) return true
    busy = true
    thread(name = "sc-update-dl") {
      val tmp = File(act.cacheDir, "sc-update.part")
      try {
        var u = URL(url)
        var conn: HttpURLConnection
        var hops = 0
        while (true) {
          conn = u.openConnection() as HttpURLConnection
          conn.instanceFollowRedirects = false
          conn.connectTimeout = 15_000
          conn.readTimeout = 30_000
          val code = conn.responseCode
          if (code in 300..399) {
            val loc = conn.getHeaderField("Location") ?: throw IOException("redirección sin destino")
            conn.disconnect()
            u = URL(u, loc)
            if (u.protocol != "https" || ++hops > 5) throw IOException("redirección no permitida")
            continue
          }
          if (code != 200) throw IOException("HTTP $code")
          break
        }
        val total = conn.contentLengthLong
        if (total > 200L * 1024 * 1024) throw IOException("APK demasiado grande")
        var got = 0L
        var lastPct = -1
        conn.inputStream.use { inp ->
          tmp.outputStream().use { out ->
            val buf = ByteArray(64 * 1024)
            while (true) {
              val n = inp.read(buf)
              if (n < 0) break
              out.write(buf, 0, n)
              got += n
              if (total > 0) {
                val pct = (got * 100 / total).toInt()
                if (pct >= lastPct + 5) {
                  lastPct = pct
                  emit("progress", mapOf("pct" to pct))
                }
              }
            }
          }
        }
        if (total > 0 && got != total) throw IOException("descarga incompleta")
        // ¿es SquadCore y es más nuevo? (la firma la comprueba Android al instalar)
        val info = act.packageManager.getPackageArchiveInfo(tmp.path, 0) ?: throw IOException("APK inválido")
        if (info.packageName != act.packageName) throw IOException("el APK no es SquadCore")
        val cur = act.packageManager.getPackageInfo(act.packageName, 0)
        if (PackageInfoCompat.getLongVersionCode(info) <= PackageInfoCompat.getLongVersionCode(cur)) throw IOException("no es una versión más nueva")
        val dst = apk(act)
        dst.delete()
        if (!tmp.renameTo(dst)) throw IOException("no se pudo guardar")
        emit("ready", mapOf("version" to info.versionName))
      } catch (e: Exception) {
        tmp.delete()
        emit("error", mapOf("message" to (e.message ?: e.javaClass.simpleName)))
      } finally {
        busy = false
      }
    }
    return true
  }

  /** Instala la versión descargada. En Android 12+ sin confirmación; la app se cierra al terminar. */
  @JavascriptInterface fun install(): Boolean {
    val f = apk(act)
    if (!f.exists() || !canInstall()) return false
    thread(name = "sc-update-install") {
      try {
        val installer = act.packageManager.packageInstaller
        val p = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        p.setAppPackageName(act.packageName)
        p.setSize(f.length())
        if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        val id = installer.createSession(p)
        installer.openSession(id).use { s ->
          s.openWrite("base.apk", 0, f.length()).use { out ->
            f.inputStream().use { it.copyTo(out, 64 * 1024) }
            s.fsync(out)
          }
          val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
          val cb = PendingIntent.getBroadcast(act, id, Intent(act, ScInstallReceiver::class.java).setPackage(act.packageName), flags)
          emit("installing")
          s.commit(cb.intentSender)
        }
      } catch (e: Exception) {
        emit("error", mapOf("message" to (e.message ?: e.javaClass.simpleName)))
      }
    }
    return true
  }
}

/** Notificaciones del actualizador (canal propio, respeta el permiso de notificaciones). */
object ScNotify {
  private const val CHANNEL = "sc-updates"
  const val ID = 4242

  fun show(ctx: Context, title: String, text: String, tap: PendingIntent?) {
    if (Build.VERSION.SDK_INT >= 33 &&
      ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
    if (Build.VERSION.SDK_INT >= 26) {
      val nm = ctx.getSystemService(NotificationManager::class.java)
      if (nm.getNotificationChannel(CHANNEL) == null)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "Actualizaciones de SquadCore", NotificationManager.IMPORTANCE_DEFAULT))
    }
    val n = NotificationCompat.Builder(ctx, CHANNEL)
      .setSmallIcon(android.R.drawable.stat_sys_download_done)
      .setContentTitle(title)
      .setContentText(text)
      .setAutoCancel(true)
      .apply { if (tap != null) setContentIntent(tap) }
      .build()
    try {
      NotificationManagerCompat.from(ctx).notify(ID, n)
    } catch (_: SecurityException) {
    }
  }

  fun openApp(ctx: Context): PendingIntent? {
    val i = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: return null
    return PendingIntent.getActivity(ctx, 0, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
  }
}

/** Resultado de la instalación. Si Android pide confirmación, se abre su diálogo (o se notifica). */
class ScInstallReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) {
    when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -999)) {
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        val confirm: Intent = (if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
        else @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_INTENT)) ?: return
        confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        // por si Android no deja abrir el diálogo desde segundo plano: notificación para tocar
        ScNotify.show(ctx, "Actualización de SquadCore lista", "Toca para instalarla",
          PendingIntent.getActivity(ctx, 1, confirm, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
        try {
          ctx.startActivity(confirm)
        } catch (_: Exception) {
        }
      }
      PackageInstaller.STATUS_SUCCESS -> Unit // la app se reinicia; ScUpdatedReceiver avisa
      else -> {
        val msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "error desconocido"
        ScNotify.show(ctx, "No se pudo actualizar SquadCore", msg, ScNotify.openApp(ctx))
      }
    }
  }
}

/** Tras actualizarse: borra el APK descargado y avisa con una notificación que abre la app. */
class ScUpdatedReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    ScUpdater.apk(ctx).delete()
    val v = try {
      ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName
    } catch (_: Exception) {
      null
    }
    ScNotify.show(ctx, "SquadCore se actualizó${if (v != null) " a v$v" else ""}", "Toca para abrir y ver las novedades", ScNotify.openApp(ctx))
  }
}

package com.squadcore.app

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

/**
 * 📤 "Compartir con SquadCore" desde Instagram, la galería, el navegador… (ACTION_SEND / SEND_MULTIPLE).
 * MainActivity llama a [ScShare.takeIntent] con cada Intent; lo compartido queda pendiente aquí y la
 * web lo recoge con `window.SCShare.take()` (JSON: text, subject, files[{name,type,b64}], skipped).
 * Si la app ya estaba abierta se avisa con el evento JS "sc-share".
 * El intent-filter se añade al AndroidManifest en CI (release-multiplatform.yml).
 */
class ScShare(private val act: Activity, private val web: WebView) {
  companion object {
    private const val MAX_FILE = 15L * 1024 * 1024 // por archivo
    private const val MAX_TOTAL = 30L * 1024 * 1024 // el puente JS solo pasa texto (base64)
    private const val MAX_FILES = 10

    @Volatile var pending: String? = null
    @Volatile var instance: ScShare? = null

    fun takeIntent(act: Activity, intent: Intent?) {
      if (intent == null) return
      val action = intent.action
      if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return
      // leer el contenido fuera del hilo principal (imágenes grandes)
      Thread {
        try {
          pending = build(act, intent).toString()
          instance?.notifyWeb()
        } catch (_: Throwable) {
        }
      }.start()
    }

    @Suppress("DEPRECATION")
    private fun uris(intent: Intent): List<Uri> {
      val out = ArrayList<Uri>()
      if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
        val l: ArrayList<Uri>? = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java) else intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
        if (l != null) out.addAll(l)
      } else {
        val u: Uri? = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else intent.getParcelableExtra(Intent.EXTRA_STREAM)
        if (u != null) out.add(u)
      }
      if (out.isEmpty()) intent.clipData?.let { c -> for (i in 0 until c.itemCount) c.getItemAt(i).uri?.let { out.add(it) } }
      return out
    }

    private fun nameOf(act: Activity, u: Uri, i: Int): String {
      try {
        act.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
          if (c.moveToFirst()) c.getString(0)?.let { if (it.isNotBlank()) return it.take(120) }
        }
      } catch (_: Throwable) {
      }
      return "compartido-$i"
    }

    private fun build(act: Activity, intent: Intent): JSONObject {
      val o = JSONObject()
      o.put("text", intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.take(4000) ?: "")
      o.put("subject", intent.getStringExtra(Intent.EXTRA_SUBJECT)?.take(300) ?: "")
      val files = JSONArray()
      var total = 0L
      var skipped = 0
      for ((i, u) in uris(intent).withIndex()) {
        if (files.length() >= MAX_FILES) { skipped++; continue }
        try {
          val type = act.contentResolver.getType(u) ?: intent.type ?: "application/octet-stream"
          val buf = ByteArrayOutputStream()
          var tooBig = false
          act.contentResolver.openInputStream(u)?.use { inp ->
            val chunk = ByteArray(64 * 1024)
            while (true) {
              val n = inp.read(chunk)
              if (n < 0) break
              buf.write(chunk, 0, n)
              if (buf.size() > MAX_FILE || total + buf.size() > MAX_TOTAL) { tooBig = true; break }
            }
          }
          if (tooBig || buf.size() == 0) { skipped++; continue }
          total += buf.size()
          files.put(JSONObject().put("name", nameOf(act, u, i)).put("type", type).put("b64", Base64.encodeToString(buf.toByteArray(), Base64.NO_WRAP)))
        } catch (_: Throwable) {
          skipped++
        }
      }
      o.put("files", files)
      o.put("skipped", skipped)
      return o
    }
  }

  init {
    instance = this
  }

  fun notifyWeb() {
    web.post { web.evaluateJavascript("window.dispatchEvent(new Event('sc-share'))", null) }
  }

  /** Devuelve lo compartido pendiente (JSON) y lo borra; "" si no hay nada. */
  @JavascriptInterface fun take(): String {
    val p = pending ?: return ""
    pending = null
    return p
  }
}

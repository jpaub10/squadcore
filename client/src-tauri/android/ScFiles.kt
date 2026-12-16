package com.squadcore.app

import android.app.Activity
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStream

/**
 * 💾 Guardar grabaciones de llamadas en el teléfono: Descargas/SquadCore/<archivo>.
 * La web lo envía por trozos en base64 (el puente JS solo pasa texto):
 *   saveBegin(nombre, mime) → id ; saveChunk(id, b64) ; saveEnd(id) → ruta visible
 * Android 10+: MediaStore (sin permisos). Android 9-: carpeta pública de Descargas.
 * Expuesto como `window.SCFiles`.
 */
class ScFiles(private val act: Activity) {
  private class Job(val out: OutputStream, val uri: Uri?, val label: String)
  private val jobs = HashMap<String, Job>()
  private var next = 0

  private fun clean(name: String): String {
    val s = name.map { if (it.isLetterOrDigit() || " -_.()".contains(it)) it else '_' }.joinToString("").trimStart('.')
    return if (s.isEmpty()) "grabacion.webm" else s.take(120)
  }

  @JavascriptInterface fun saveBegin(name: String, mime: String): String {
    val file = clean(name)
    return try {
      val id = "j${next++}"
      if (Build.VERSION.SDK_INT >= 29) {
        val v = ContentValues().apply {
          put(MediaStore.MediaColumns.DISPLAY_NAME, file)
          put(MediaStore.MediaColumns.MIME_TYPE, mime.ifEmpty { "application/octet-stream" })
          put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/SquadCore")
          put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = act.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: return ""
        val out = act.contentResolver.openOutputStream(uri) ?: return ""
        jobs[id] = Job(out, uri, "Descargas/SquadCore/$file")
      } else {
        @Suppress("DEPRECATION")
        val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "SquadCore")
        dir.mkdirs()
        val f = File(dir, file)
        jobs[id] = Job(FileOutputStream(f), null, "Descargas/SquadCore/$file")
      }
      id
    } catch (_: Exception) {
      ""
    }
  }

  @JavascriptInterface fun saveChunk(id: String, b64: String): Boolean {
    val j = jobs[id] ?: return false
    return try {
      j.out.write(Base64.decode(b64, Base64.DEFAULT))
      true
    } catch (_: Exception) {
      false
    }
  }

  @JavascriptInterface fun saveEnd(id: String): String {
    val j = jobs.remove(id) ?: return ""
    return try {
      j.out.close()
      if (j.uri != null && Build.VERSION.SDK_INT >= 29) {
        val v = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
        act.contentResolver.update(j.uri, v, null, null)
      }
      j.label
    } catch (_: Exception) {
      ""
    }
  }

  /** Abre la app de Archivos en Descargas. */
  @JavascriptInterface fun openDownloads() {
    act.runOnUiThread {
      try {
        act.startActivity(Intent(android.app.DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (_: Exception) {}
    }
  }
}

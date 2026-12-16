package com.squadcore.app

import android.app.Activity
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.io.ByteArrayOutputStream

/**
 * 🖥️ Compartir la pantalla del TELÉFONO en una llamada (el WebView de Android no trae
 * getDisplayMedia). Se usa MediaProjection (el aviso del sistema "Iniciar grabación o
 * transmisión"), se toman cuadros, se reducen y se pasan a la web como JPEG; la web los
 * dibuja en un canvas y su captureStream() es la pista de video que va a la llamada (P2P).
 * Expuesto como `window.SCScreen`: start(maxLado, fps), stop(), active().
 * Eventos a la web: window.__scScreenFrame(b64) por cuadro y `sc-screen` {type:"ended"|"denied"}.
 */
class ScScreen(private val act: Activity, private val web: WebView) {
  companion object {
    const val REQ = 7401
    @Volatile var instance: ScScreen? = null
    @Volatile var maxSide = 1280
    @Volatile var fps = 12

    /** Lo llama MainActivity.onActivityResult. */
    fun onResult(c: Context, code: Int, data: Intent?) {
      if (code != Activity.RESULT_OK || data == null) {
        instance?.event("denied")
        return
      }
      val i = Intent(c, ScScreenService::class.java)
      i.putExtra("code", code)
      i.putExtra("data", data)
      try {
        ContextCompat.startForegroundService(c, i)
      } catch (_: Exception) {
        instance?.event("denied")
      }
    }

    fun frame(b64: String) {
      val w = instance?.web ?: return
      w.post { w.evaluateJavascript("window.__scScreenFrame&&window.__scScreenFrame('$b64')", null) }
    }

    fun ended() {
      instance?.event("ended")
    }
  }

  init {
    instance = this
  }

  fun event(t: String) {
    web.post { web.evaluateJavascript("window.dispatchEvent(new CustomEvent('sc-screen',{detail:{type:'$t'}}))", null) }
  }

  @JavascriptInterface fun start(side: Int, f: Int) {
    maxSide = side.coerceIn(480, 1920)
    fps = f.coerceIn(2, 30)
    act.runOnUiThread {
      val mpm = act.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      try {
        @Suppress("DEPRECATION")
        act.startActivityForResult(mpm.createScreenCaptureIntent(), REQ)
      } catch (_: Exception) {
        event("denied")
      }
    }
  }

  @JavascriptInterface fun stop() {
    act.stopService(Intent(act, ScScreenService::class.java))
  }

  @JavascriptInterface fun active(): Boolean = ScScreenService.running
}

/** Servicio en primer plano obligatorio para capturar la pantalla (Android 10+). */
class ScScreenService : Service() {
  companion object {
    @Volatile var running = false
  }

  private var projection: MediaProjection? = null
  private var display: VirtualDisplay? = null
  private var reader: ImageReader? = null
  private var thread: HandlerThread? = null
  private var lastAt = 0L

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    ScNotif.channels(this)
    val open = packageManager.getLaunchIntentForPackage(packageName) ?: Intent()
    val pi = PendingIntent.getActivity(this, 41, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    val n = NotificationCompat.Builder(this, ScNotif.CH_ONGOING)
      .setSmallIcon(android.R.drawable.ic_menu_share)
      .setContentTitle("Compartiendo tu pantalla")
      .setContentText("SquadCore · toca para volver a la llamada")
      .setOngoing(true)
      .setContentIntent(pi)
      .build()
    try {
      if (Build.VERSION.SDK_INT >= 29) startForeground(7104, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
      else startForeground(7104, n)
    } catch (_: Exception) {
      ScScreen.ended()
      stopSelf()
      return START_NOT_STICKY
    }
    if (projection != null) return START_NOT_STICKY
    val code = intent?.getIntExtra("code", 0) ?: 0
    @Suppress("DEPRECATION")
    val data: Intent? = intent?.getParcelableExtra("data")
    val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
    val p = if (data != null) mpm.getMediaProjection(code, data) else null
    if (p == null) {
      ScScreen.ended()
      stopSelf()
      return START_NOT_STICKY
    }
    projection = p
    running = true
    val ht = HandlerThread("sc-screen")
    ht.start()
    thread = ht
    val h = Handler(ht.looper)
    p.registerCallback(object : MediaProjection.Callback() {
      override fun onStop() {
        stopSelf()
      }
    }, h)
    // tamaño: la pantalla real reducida a maxSide (los lados pares para los códecs)
    val dm = resources.displayMetrics
    val scale = minOf(1.0, ScScreen.maxSide.toDouble() / maxOf(dm.widthPixels, dm.heightPixels))
    val w = ((dm.widthPixels * scale).toInt() / 2) * 2
    val hgt = ((dm.heightPixels * scale).toInt() / 2) * 2
    val r = ImageReader.newInstance(w, hgt, PixelFormat.RGBA_8888, 2)
    reader = r
    val gap = 1000L / ScScreen.fps
    r.setOnImageAvailableListener({ rd ->
      val img = try { rd.acquireLatestImage() } catch (_: Exception) { null } ?: return@setOnImageAvailableListener
      try {
        val now = System.currentTimeMillis()
        if (now - lastAt < gap) return@setOnImageAvailableListener
        lastAt = now
        val plane = img.planes[0]
        val rowPad = plane.rowStride - plane.pixelStride * img.width
        val bmp = Bitmap.createBitmap(img.width + rowPad / plane.pixelStride, img.height, Bitmap.Config.ARGB_8888)
        bmp.copyPixelsFromBuffer(plane.buffer)
        val crop = if (rowPad > 0) Bitmap.createBitmap(bmp, 0, 0, img.width, img.height) else bmp
        val out = ByteArrayOutputStream()
        crop.compress(Bitmap.CompressFormat.JPEG, 62, out)
        if (crop !== bmp) crop.recycle()
        bmp.recycle()
        ScScreen.frame(Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP))
      } catch (_: Exception) {
      } finally {
        img.close()
      }
    }, h)
    display = p.createVirtualDisplay("sc-screen", w, hgt, dm.densityDpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, r.surface, null, h)
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    running = false
    try { display?.release() } catch (_: Exception) {}
    try { reader?.close() } catch (_: Exception) {}
    try { projection?.stop() } catch (_: Exception) {}
    thread?.quitSafely()
    display = null
    reader = null
    projection = null
    ScScreen.ended()
    super.onDestroy()
  }
}

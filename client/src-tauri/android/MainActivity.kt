package com.squadcore.app

import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/**
 * Android 15+ obliga a dibujar "edge-to-edge" (bajo la barra de estado y la de navegación).
 * Aquí se aplican los insets como padding del contenido: el WebView queda entre las barras
 * del sistema y se encoge cuando aparece el teclado, así el cuadro de texto nunca queda tapado.
 * (Copiado sobre el MainActivity que genera `tauri android init` en CI.)
 */
class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    // color detrás de las barras del sistema (igual al fondo de la app) + iconos claros
    window.decorView.setBackgroundColor(Color.parseColor("#0B141A"))
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = false
      isAppearanceLightNavigationBars = false
    }
    val root = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(root)
  }

  /** Auto-actualización del APK (ver ScUpdater.kt): expuesta a la web como `window.SCAndroid`. */
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webView.addJavascriptInterface(ScUpdater(this, webView), "SCAndroid")
    webView.addJavascriptInterface(ScFiles(this), "SCFiles")
    webView.addJavascriptInterface(ScCall(this, webView), "SCCall")
  }
}

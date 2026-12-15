#!/usr/bin/env bash
# Prueba del APK en emulador: instala, abre, captura, comprueba que siga vivo y abre el teclado.
set -u
mkdir -p shots
adb install -r SquadCore-Android.apk
adb logcat -c
adb shell am start -W -n com.squadcore.app/.MainActivity
sleep 35
adb exec-out screencap -p > shots/1-inicio.png
if adb shell pidof com.squadcore.app >/dev/null; then
  echo "APP VIVA"
else
  echo "::error::La app se cerró al iniciar"
  adb logcat -d -b crash > shots/crash.txt
  exit 1
fi
adb shell dumpsys window | grep -iE "mCurrentFocus|InsetsSource.*(statusBars|navigationBars)" | head -20 > shots/insets.txt || true
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml shots/ui.xml >/dev/null 2>&1 || true
B=$(grep -o 'class="android.widget.EditText"[^>]*bounds="\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]"' shots/ui.xml 2>/dev/null | head -1 | grep -o '\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]' | sed 's/\]\[/ /; s/[][]//g' | tr ',' ' ')
if [ -n "$B" ]; then
  set -- $B
  adb shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 ))
  sleep 5
  adb exec-out screencap -p > shots/2-teclado.png
else
  echo "::warning::No se encontró un campo de texto en la UI (¿WebView sin accesibilidad?)"
fi
adb logcat -d | grep -iE "chromium|squadcore|AndroidRuntime|Tauri" | tail -300 > shots/logcat.txt || true
pidof_ok=$(adb shell pidof com.squadcore.app || true)
[ -n "$pidof_ok" ] || { echo "::error::La app se cerró tras abrir el teclado"; exit 1; }
echo "OK"

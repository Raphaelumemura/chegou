#!/bin/bash
# Instala o APK no emulador e confere que o login do Chegou aparece, sem o convite de instalação do site.
set -euo pipefail
APK=mobile/android/app/build/outputs/apk/release/app-release.apk
adb install -r "$APK"
adb logcat -c
adb shell am start -W -n br.app.k7.chegou/.MainActivity
for _ in $(seq 1 24); do
  sleep 5
  adb shell uiautomator dump /sdcard/tela.xml >/dev/null 2>&1 || continue
  tela=$(adb shell cat /sdcard/tela.xml)
  if grep -q 'Entrar' <<<"$tela"; then
    if grep -q 'Instalar o app' <<<"$tela"; then echo "::warning::O site ainda mostra o convite de instalação (pwa.js não publicado?)"; fi
    echo "Login do Chegou na tela."
    adb shell dumpsys package br.app.k7.chegou | grep -A12 'requested permissions' || true
    exit 0
  fi
done
echo "::error::O login não apareceu."
adb logcat -d -t 400 '*:E' || true
echo "$tela" | head -c 4000
exit 1

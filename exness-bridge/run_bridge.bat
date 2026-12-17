@echo off
chcp 65001 >nul
title Exness Gold Bridge
cd /d "%~dp0"
echo ============================================
echo   جسر Exness - بيانات الذهب للموقع
echo ============================================
echo.
echo [1/2] تثبيت حزمة MetaTrader5 (لو مش مثبتة)...
python -m pip install --quiet --disable-pip-version-check MetaTrader5
if errorlevel 1 (
  echo.
  echo فشل تثبيت الحزمة. تأكد إن Python مثبت ومضاف لـ PATH.
  pause
  exit /b 1
)
echo [2/2] تشغيل الجسر... سيب الشاشة دي مفتوحة.
echo.
python bridge.py
echo.
echo توقف الجسر.
pause

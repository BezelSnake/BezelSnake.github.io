@echo off
setlocal
cd /d "%~dp0" || exit /b 1
powershell.exe -NoLogo -NoProfile -Command "$ErrorActionPreference='Stop'; $url='http://127.0.0.1:8784/'; function Test-Garage { try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -Uri ($url+'health')).Content -eq 'kart-garage/v1' } catch { $false } }; if (!(Test-Garage)) { $node=(Get-Command node.exe).Source; Start-Process -FilePath $node -ArgumentList 'server.cjs' -WorkingDirectory (Get-Location).Path -WindowStyle Hidden; for ($i=0; $i -lt 30; $i++) { Start-Sleep -Milliseconds 150; if (Test-Garage) { break } } }; if (!(Test-Garage)) { throw 'Could not start Kart Garage on port 8784.' }; Start-Process $url"
if errorlevel 1 pause

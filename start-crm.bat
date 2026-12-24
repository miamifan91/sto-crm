@echo off
cd /d "%~dp0"
if exist "python\pythonw.exe" (
  start "" "python\pythonw.exe" crm.pyw
  exit /b
)
where pythonw >nul 2>nul
if not errorlevel 1 (
  start "" pythonw crm.pyw
  exit /b
)
python run.py
if errorlevel 1 pause

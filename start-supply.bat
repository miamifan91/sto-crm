@echo off
cd /d "%~dp0"
if exist "python\pythonw.exe" (
  start "" "python\pythonw.exe" crm.pyw --supply
  exit /b
)
where pythonw >nul 2>nul
if not errorlevel 1 (
  start "" pythonw crm.pyw --supply
  exit /b
)
python crm.pyw --supply
if errorlevel 1 pause

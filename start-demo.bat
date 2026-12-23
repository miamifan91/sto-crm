@echo off
cd /d "%~dp0"
set PY=python
if exist "python\python.exe" set PY="python\python.exe"
%PY% run.py --demo
if errorlevel 1 pause

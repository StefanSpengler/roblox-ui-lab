@echo off
rem Opens the editor in your browser. The first time, it also installs what it needs into this folder.
cd /d "%~dp0"
if exist ".venv\ready" goto open
where py >nul 2>nul && (set "PY=py -3") || (set "PY=python")
echo Setting up, this takes about a minute...
%PY% -m venv .venv || goto nopython
".venv\Scripts\python.exe" -m pip install -q -r requirements.txt || goto failed
echo ok> ".venv\ready"
:open
".venv\Scripts\python.exe" ui.py edit %*
if errorlevel 1 pause
exit /b
:nopython
echo.
echo Python is missing. Install it from python.org, tick "Add python.exe to PATH", then open this file again.
pause
exit /b 1
:failed
echo.
echo The install didn't finish. Check your internet connection, then open this file again.
pause
exit /b 1

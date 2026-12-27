@echo off
rem ui shot Example, ui check Example, and so on. Open start.bat once first.
if not exist "%~dp0.venv\ready" (echo Open start.bat once first. & exit /b 1)
"%~dp0.venv\Scripts\python.exe" "%~dp0ui.py" %*

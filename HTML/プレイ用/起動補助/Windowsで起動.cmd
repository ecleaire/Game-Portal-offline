@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "needed=GAME-PORTAL-PLAY.html"
if not exist "%~dp0..\%needed%" goto missing
set "needed=GAME-PORTAL-WINDOWS.exe"
if not exist "%~dp0_runtime\%needed%" goto missing
start "" "%~dp0_runtime\GAME-PORTAL-WINDOWS.exe" --html "%~dp0..\GAME-PORTAL-PLAY.html"
if not errorlevel 1 exit /b 0
:missing
echo Cannot open %needed%.
echo Extract the entire ZIP and keep all files in their original folders.
pause
exit /b 1

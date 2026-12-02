@echo off
setlocal

REM AutoReach - launches Chrome with remote debugging on a DEDICATED profile.
REM
REM Chrome 136+ silently ignores --remote-debugging-port when it points at the
REM default profile directory, so this must use its own --user-data-dir. That is
REM why you log into LinkedIn separately in this window the first time.

set "PORT=9222"
set "PROFILE=%~dp0..\chrome-profile"

set "CHROME="
for %%P in (
  "%ProgramFiles%\Google\Chrome\Application\chrome.exe"
  "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
  "%LocalAppData%\Google\Chrome\Application\chrome.exe"
) do if not defined CHROME if exist %%P set "CHROME=%%~P"

if not defined CHROME (
  echo [ERROR] Could not find chrome.exe in the usual locations.
  echo         Edit scripts\start-chrome.bat and set CHROME manually.
  exit /b 1
)

if not exist "%PROFILE%" mkdir "%PROFILE%"

echo Chrome   : %CHROME%
echo Profile  : %PROFILE%
echo Debug port: %PORT%
echo.
echo Launching. On first run, log into LinkedIn in this window - the session
echo persists in the profile folder above, so you only do it once.
echo.

start "" "%CHROME%" --remote-debugging-port=%PORT% --user-data-dir="%PROFILE%" --no-first-run --no-default-browser-check https://www.linkedin.com/mynetwork/invite-connect/connections/

endlocal

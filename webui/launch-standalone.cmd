@echo off
setlocal

set "WEB_ROOT=%~dp0"
set "APP_URL=http://localhost:3000/"
set "STATE_ROOT=%LOCALAPPDATA%\MyDadsBack"
set "LAUNCHER_LOG=%STATE_ROOT%\launcher.log"
set "SERVER_OUTPUT=%STATE_ROOT%\server-output.log"
set "SERVER_ERROR=%STATE_ROOT%\server-error.log"

if not exist "%STATE_ROOT%" mkdir "%STATE_ROOT%"
echo %date% %time% Launcher started.>>"%LAUNCHER_LOG%"
cd /d "%WEB_ROOT%"

curl.exe --silent --fail --max-time 2 "%APP_URL%" >nul 2>&1
if not errorlevel 1 goto open_browser

set "NPM_EXE="
if exist "%ProgramFiles%\nodejs\npm.cmd" set "NPM_EXE=%ProgramFiles%\nodejs\npm.cmd"
if not defined NPM_EXE if exist "%ProgramFiles(x86)%\nodejs\npm.cmd" set "NPM_EXE=%ProgramFiles(x86)%\nodejs\npm.cmd"
if not defined NPM_EXE for /f "delims=" %%I in ('where npm.cmd 2^>nul') do if not defined NPM_EXE set "NPM_EXE=%%I"
if not defined NPM_EXE (
  echo %date% %time% ERROR: npm.cmd was not found.>>"%LAUNCHER_LOG%"
  exit /b 2
)

if not exist "node_modules\" (
  echo %date% %time% Installing npm packages.>>"%LAUNCHER_LOG%"
  call "%NPM_EXE%" install 1>>"%SERVER_OUTPUT%" 2>>"%SERVER_ERROR%"
  if errorlevel 1 (
    echo %date% %time% ERROR: npm install failed.>>"%LAUNCHER_LOG%"
    exit /b 3
  )
)

echo %date% %time% Starting the local server.>>"%LAUNCHER_LOG%"
start "My Dads Back Server" /min cmd.exe /d /c ""%NPM_EXE%" run dev 1>>"%SERVER_OUTPUT%" 2>>"%SERVER_ERROR%""

set /a WAIT_COUNT=0
:wait_for_server
curl.exe --silent --fail --max-time 2 "%APP_URL%" >nul 2>&1
if not errorlevel 1 goto server_ready
set /a WAIT_COUNT+=1
if %WAIT_COUNT% geq 60 (
  echo %date% %time% ERROR: The server did not respond within 60 seconds.>>"%LAUNCHER_LOG%"
  exit /b 4
)
ping.exe 127.0.0.1 -n 2 >nul
goto wait_for_server

:server_ready
echo %date% %time% The local server is ready.>>"%LAUNCHER_LOG%"

:open_browser
set "BROWSER_EXE="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "BROWSER_EXE=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER_EXE if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "BROWSER_EXE=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER_EXE if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "BROWSER_EXE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not defined BROWSER_EXE if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "BROWSER_EXE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not defined BROWSER_EXE (
  echo %date% %time% ERROR: Chrome or Edge was not found.>>"%LAUNCHER_LOG%"
  exit /b 5
)

start "" "%BROWSER_EXE%" "--app=%APP_URL%" --start-maximized
echo %date% %time% Standalone browser launched.>>"%LAUNCHER_LOG%"
exit /b 0

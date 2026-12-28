@echo off
cd /d "%~dp0"
if exist gigachat-ca.pem set "NODE_EXTRA_CA_CERTS=%CD%\gigachat-ca.pem"
node --use-system-ca --env-file-if-exists=.env bot.mjs %*
pause

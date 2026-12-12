# Instala el plugin TTS en la configuración local de OpenCode (copia, sin symlink).
param(
  [string]$Target = (Join-Path $env:USERPROFILE ".config\opencode\plugins\tts")
)

$ErrorActionPreference = "Stop"
$RepoDir = Split-Path -Parent $PSScriptRoot

New-Item -ItemType Directory -Path $Target -Force | Out-Null

Get-ChildItem (Join-Path $RepoDir "src\*.ts") -File | ForEach-Object {
  Copy-Item $_.FullName -Destination $Target -Force
}

Write-Host "Instalado en $Target"
Write-Host "OpenCode recarga la configuración automáticamente; si no, ejecutá: opencode service restart"

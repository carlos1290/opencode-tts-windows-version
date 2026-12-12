# Descarga Piper para Windows y la voz es-ES (opcional, para mejor calidad).
param(
  [string]$Dest = (Join-Path $env:LOCALAPPDATA "piper"),
  [switch]$Force
)

$ErrorActionPreference = "Stop"

function Download($Url, $OutFile) {
  Write-Host "Descargando $Url"
  Invoke-WebRequest -Uri $Url -OutFile $OutFile -UseBasicParsing
}

if ((Test-Path (Join-Path $Dest "piper.exe")) -and -not $Force) {
  Write-Host "Piper ya existe en $Dest (usá -Force para reinstalar)."
  exit 0
}

New-Item -ItemType Directory -Path $Dest -Force | Out-Null
$voices = Join-Path $Dest "voices"
New-Item -ItemType Directory -Path $voices -Force | Out-Null

$release = Invoke-RestMethod -Uri "https://api.github.com/repos/rhasspy/piper/releases/latest" -Headers @{ "User-Agent" = "opencode-tts-windows-version" }
$asset = $release.assets | Where-Object { $_.name -eq "piper_windows_amd64.zip" } | Select-Object -First 1
if (-not $asset) { throw "No se encontró piper_windows_amd64.zip en el último release de Piper." }

$zip = Join-Path $env:TEMP "piper_windows_amd64.zip"
Download $asset.browser_download_url $zip
$extract = Join-Path $env:TEMP ("piper-extract-" + [Guid]::NewGuid().ToString("N"))
Expand-Archive -Path $zip -DestinationPath $extract -Force

# El zip trae una carpeta "piper"; copiamos su contenido a $Dest.
$inner = Join-Path $extract "piper"
$source = if (Test-Path $inner) { $inner } else { $extract }
Copy-Item (Join-Path $source "*") -Destination $Dest -Recurse -Force

$voiceBase = "https://huggingface.co/rhasspy/piper-voices/resolve/main/es/es_ES/sharvard/medium"
Download "$voiceBase/es_ES-sharvard-medium.onnx" (Join-Path $voices "es_ES-sharvard-medium.onnx")
Download "$voiceBase/es_ES-sharvard-medium.onnx.json" (Join-Path $voices "es_ES-sharvard-medium.onnx.json")

Write-Host "Piper instalado en $Dest"
Write-Host "Voz instalada en $voices"
Write-Host "Reiniciá OpenCode o ejecutá /tts-on para probar."

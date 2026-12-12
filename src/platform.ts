import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

export const isWindows = process.platform === "win32"

// --- Piper: rutas por plataforma -------------------------------------------

export function piperBinCandidates(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string[] {
  if (!isWindows) return [`${home}/.local/share/piper/piper/piper`]
  const local = env.LOCALAPPDATA || join(home, "AppData", "Local")
  return [
    join(local, "piper", "piper.exe"),
    join(home, ".local", "share", "piper", "piper", "piper.exe"),
    join(home, "piper", "piper.exe"),
  ]
}

export function piperVoiceCandidates(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string[] {
  const voice = "es_ES-sharvard-medium.onnx"
  if (!isWindows) return [`${home}/.local/share/piper/voices/${voice}`]
  const local = env.LOCALAPPDATA || join(home, "AppData", "Local")
  return [
    join(local, "piper", "voices", voice),
    join(home, ".local", "share", "piper", "voices", voice),
    join(home, "piper", "voices", voice),
  ]
}

// Usa la ruta explícita, o la primera que exista, o la primera candidata.
export function firstExisting(paths: string[]): string | undefined {
  return paths.find((path) => existsSync(path))
}

export function choosePiper(
  explicitBin?: string,
  explicitVoice?: string,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): { bin: string; voice: string } {
  const bins = piperBinCandidates(env, home)
  const voices = piperVoiceCandidates(env, home)
  return {
    bin: explicitBin || firstExisting(bins) || bins[0],
    voice: explicitVoice || firstExisting(voices) || voices[0],
  }
}

// --- Reproducción / SAPI en Windows ----------------------------------------

const POWERSHELL_FLAGS = [
  "-NoProfile",
  "-NonInteractive",
  "-WindowStyle",
  "Hidden",
  "-ExecutionPolicy",
  "Bypass",
  "-File",
]

export const WINDOWS_PLAY_SCRIPT = `param(
  [Parameter(Mandatory = $true)][string]$Path
)
$ErrorActionPreference = "Stop"
$player = New-Object System.Media.SoundPlayer $Path
$player.PlaySync()
`

export const WINDOWS_SAY_SCRIPT = `param(
  [Parameter(Mandatory = $true)][string]$TextPath,
  [string]$Voice = "",
  [int]$Rate = 0
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
$text = [System.IO.File]::ReadAllText($TextPath, [System.Text.Encoding]::UTF8)
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
if ($Voice) {
  try { $synth.SelectVoice($Voice) } catch { $Voice = "" }
}
if (-not $Voice) {
  $spanish = $synth.GetInstalledVoices() |
    Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like "es*" } |
    Select-Object -First 1
  if ($spanish) { $synth.SelectVoice($spanish.VoiceInfo.Name) }
}
$synth.Rate = [Math]::Max(-10, [Math]::Min(10, $Rate))
$synth.Speak($text)
$synth.Dispose()
`

export function windowsHelperPaths(workDir: string): { play: string; say: string } {
  return {
    play: join(workDir, "tts-play.ps1"),
    say: join(workDir, "tts-say.ps1"),
  }
}

function writeIfChanged(path: string, content: string): void {
  try {
    if (existsSync(path) && readFileSync(path, "utf8") === content) return
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content, "utf8")
  } catch {
    // sin permiso de escritura: el spawn fallará y se usará el respaldo
  }
}

// Escribe los helpers de PowerShell una sola vez (idempotente).
export function ensureWindowsHelpers(workDir: string): { play: string; say: string } {
  const paths = windowsHelperPaths(workDir)
  writeIfChanged(paths.play, WINDOWS_PLAY_SCRIPT)
  writeIfChanged(paths.say, WINDOWS_SAY_SCRIPT)
  return paths
}

export function windowsPlayArgs(script: string, wav: string): string[] {
  return [...POWERSHELL_FLAGS, script, wav]
}

export function windowsSayArgs(
  script: string,
  textFile: string,
  voice?: string,
  rate: number = 0,
): string[] {
  return [...POWERSHELL_FLAGS, script, textFile, voice ?? "", String(Math.trunc(rate))]
}

export const POWERSHELL_BIN = "powershell.exe"

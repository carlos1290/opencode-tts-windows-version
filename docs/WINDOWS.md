# Notas técnicas: versión Windows

Esta versión parte de `carlos1290/opencode-tts` v1.1.0 y mantiene el comportamiento del original, reemplazando las dependencias de Linux por equivalentes de Windows.

## Mapa de cambios

| Linux (original) | Windows (esta versión) |
|---|---|
| `paplay archivo.wav` | PowerShell + `System.Media.SoundPlayer.PlaySync()` |
| `spd-say -w -o espeak-ng -l es -y Alicia texto` | PowerShell + `System.Speech.Synthesis.SpeechSynthesizer` |
| `~/.local/share/piper/piper/piper` | `%LOCALAPPDATA%\piper\piper.exe` (o rutas alternativas) |
| `~/.local/share/piper/voices/*.onnx` | `%LOCALAPPDATA%\piper\voices\*.onnx` |
| `~/.local/state/opencode-tts` | `%LOCALAPPDATA%\opencode-tts` |
| `/proc/<pid>/cmdline` | `Get-CimInstance Win32_Process` (CommandLine) |
| `process.kill(pid, SIGTERM)` | `process.kill(pid)` (TerminateProcess) |
| `spd-say -C` para cancelar | Matar el proceso de PowerShell registrado |

## Reproducción WAV

`src/playback-windows.ts` no existe como módulo separado; la lógica vive en `src/index.ts` (`playWindows`) y los scripts en `src/platform.ts`.

Se genera una vez por directorio de estado:

- `tts-play.ps1`: `New-Object System.Media.SoundPlayer $Path; $player.PlaySync()`
- `tts-say.ps1`: lee el texto UTF-8 desde un archivo, selecciona voz y habla con SAPI.

Los argumentos se pasan con `-File script.ps1 <ruta>` (no `-Command`) para que la ruta del WAV/TXT aparezca en la línea de comandos del proceso. Eso permite validar el PID registrado antes de matarlo (`processMatches`), evitando matar un PID reciclado.

## Voz SAPI

- Si la opción `voice` está definida, se intenta `SelectVoice(voice)`; si falla, se cae a la autoselección.
- Sin `voice`, se elige la primera voz habilitada cuya cultura empiece con `es`.
- `rate` se limita a `-10..10`.
- Un chunk de texto ≈ 300 caracteres se sintetiza directamente; no se genera WAV intermedio para SAPI.

## Piper en Windows

- `piper.exe` acepta los mismos argumentos usados por el plugin: `-m modelo --length_scale X --sentence_silence 0.15 -f salida.wav -q`.
- El binario y sus DLL/espeak-ng-data deben quedar juntos; `install-piper.ps1` copia el contenido del zip a `%LOCALAPPDATA%\piper`.
- La voz se descarga desde `rhasspy/piper-voices` (HuggingFace).

## Diferencias de comportamiento

- **Latencia**: iniciar PowerShell cuesta ~200–600 ms por fragmento; SAPI puede tardar algo más en cargar. El prefetch de Piper reduce el silencio inicial cuando Piper está disponible.
- **Formato**: `SoundPlayer` reproduce WAV PCM. Piper genera ese formato.
- **Cancelación**: puede tardar lo que tarde Windows en terminar el proceso de PowerShell.
- **Estado compartido**: el lock de audio usa hard links de NTFS; si el sistema de archivos no los soporta, hay fallback con `open(..., "wx")`.
- **Linux**: el código y los scripts originales se conservan; `platform.ts` decide en tiempo de ejecución.

## Archivos nuevos/modificados

- `src/platform.ts` (nuevo): rutas Piper, helpers PowerShell, argumentos, `isWindows`.
- `src/state-dir.ts`: `%LOCALAPPDATA%\opencode-tts` en Windows.
- `src/process-registry.ts`: lectura de línea de comandos vía CIM en Windows.
- `src/cleanup.ts`: limpia también `.txt` temporales de SAPI.
- `src/index.ts`: motores `piper`/`sapi`/`espeak`, reproducción y fallback por plataforma.
- `scripts/install.ps1` (nuevo), `scripts/install-piper.ps1` (nuevo).
- `tests/windows.test.ts` (nuevo), `tests/state-dir.test.ts` actualizado.

# opencode-tts-windows-version

Plugin de OpenCode que lee en voz alta la respuesta final del asistente, con **soporte nativo para Windows**.

Este repositorio es una versión del plugin original [carlos1290/opencode-tts](https://github.com/carlos1290/opencode-tts) adaptada para funcionar en Windows sin depender de PulseAudio ni speech-dispatcher.

## Motores

| Plataforma | Motor principal | Respaldo automático |
|---|---|---|
| Windows | Piper local (`piper.exe`) si está instalado | **SAPI** (`System.Speech`), incluido en Windows |
| Linux | Piper local | espeak-ng vía `spd-say` |

En Windows, si Piper no está instalado, el plugin usa la voz de Windows sin configuración adicional.

- Lee solo la **respuesta final** de la sesión activada con `/tts-on`; no narra pasos intermedios ni otras sesiones.
- Un solo audio a la vez entre todas las instancias del plugin (lock compartido).
- Filtro de idioma: por defecto **no lee respuestas en inglés**; es configurable.
- Lectura por fragmentos en streaming, no espera a sintetizar toda la respuesta.
- Soporta respuestas largas: `maxMinutes` (mínimo 25, default 30) protege contra excesos.
- Cancelación global o por sesión, mute persistente y estado con `/tts-status`.
- Limpieza de código, URLs, imágenes, markdown, tablas, listas, precios, símbolos y rutas.
- Estado en `%LOCALAPPDATA%\opencode-tts` en Windows; `$XDG_STATE_HOME/opencode-tts` o `~/.local/state/opencode-tts` en Linux. Overrides: `TTS_STATE_DIR`, `TTS_WORK_DIR`.

## Requisitos

### Windows

- Windows 10 u 11.
- OpenCode 2.x con soporte de plugins locales.
- **Nada más para el modo básico**: SAPI viene con Windows.
- Opcional: Piper + voz es-ES para calidad neuronal.

Voces SAPI en español: si Windows no tiene ninguna voz `es-*`, se usa la voz predeterminada del sistema. Podés instalar una desde **Configuración → Hora e idioma → Voz** (agregar idioma español con voz).

### Linux

- `paplay` (PulseAudio) y, para el respaldo, `spd-say`/`espeak-ng`.
- Opcional: Piper + voz en `~/.local/share/piper/`.

## Instalación

### Windows (PowerShell)

```powershell
./scripts/install.ps1
```

Copia `src/*.ts` a `%USERPROFILE%\.config\opencode\plugins\tts\` (sin symlink).

Destino alternativo:

```powershell
./scripts/install.ps1 -Target "C:\ruta\a\plugins\tts"
```

OpenCode recarga la configuración automáticamente. Si los comandos no aparecen:

```powershell
opencode service restart
```

### Piper opcional (mejor calidad de voz)

```powershell
./scripts/install-piper.ps1
```

Descarga `piper.exe` para Windows y la voz `es_ES-sharvard-medium` en `%LOCALAPPDATA%\piper`. El plugin la detecta automáticamente.

### Linux

```bash
./scripts/install.sh
```

### Instalación como paquete (opcional)

El repo incluye `exports` en `package.json`, así que también se puede agregar a la configuración global:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "git+ssh://git@github.com/carlos1290/opencode-tts-windows-version.git",
      "options": { "engine": "piper", "speed": 1.25 }
    }
  ]
}
```

## Comandos

- `/tts-on` — encender la voz, fijar **esta sesión** como activa y repetir la última respuesta final.
- `/tts-off` — apagar voz, cancelar lo que suena y limpiar la sesión activa; persistente hasta `/tts-on`.
- `/tts-stop` — cortar lo que suena sin apagar la voz; con `sessionID` cancela esa sesión, si no cancela todo.
- `/tts-status` — motor, velocidad, mute, sesión activa, lock de audio, cola, fragmento actual, audio acumulado, tiempo de primer sonido, última lectura y `maxMinutes`.

La lectura automática queda limitada a la sesión donde corriste `/tts-on`. Para leer todas las sesiones, configurá `sessionFilter: "*"` (el lock global sigue impidiendo voces simultáneas).

## Opciones

Se pasan como `options` del plugin:

```ts
{
  engine: "piper" | "sapi" | "espeak", // "sapi" y "espeak" son el respaldo según la plataforma
  speed: 1.25,            // 0.5..3 (velocidad de Piper)
  maxMinutes: 30,         // mínimo efectivo 25
  announceCode: true,     // “Bloque de código omitido.”
  limit: 0,               // 0 = sin recorte de caracteres; si >0 recorta
  autoRead: true,         // si false, solo lee con /tts-on
  finalOnly: true,        // ignora narración intermedia y mensajes con tool-calls
  languageFilter: "es",   // "es" descarta inglés; "any" lee cualquier idioma
  // sessionFilter: "*",  // opcional: "*" = todas; sin esto = sesión de /tts-on
  piperBin: "C:\\Users\\carlos\\AppData\\Local\\piper\\piper.exe",
  piperVoice: "C:\\Users\\carlos\\AppData\\Local\\piper\\voices\\es_ES-sharvard-medium.onnx",
  voice: "Microsoft Sabina Desktop", // Windows: nombre de voz SAPI; Linux: voz de espeak
  rate: 0,                // Windows/SAPI: -10..10; Linux/espeak: se pasa a spd-say
  lang: "es",
  module: "espeak-ng",
}
```

Variables de entorno:

```powershell
$env:TTS_STATE_DIR = "D:\tts-estado"
$env:TTS_WORK_DIR = "D:\tts-estado"
$env:XDG_STATE_HOME = "D:\xdg"
```

## Cómo funciona en Windows

1. `session.execution.succeeded` / `session.idle` piden contexto solo si la sesión está activa y la voz no está apagada.
2. Se elige la última respuesta del asistente, se filtra por idioma y se limpia el texto.
3. Se intenta Piper (`piper.exe`) si está disponible; si no, se usa SAPI.
4. La reproducción de WAV usa `System.Media.SoundPlayer` vía PowerShell.
5. La voz SAPI usa `System.Speech.Synthesis.SpeechSynthesizer`; se autoselecciona la primera voz `es-*` instalada.
6. Los textos y WAV temporales viven en `%LOCALAPPDATA%\opencode-tts` y se limpian después de cada fragmento.
7. La cancelación mata el proceso de PowerShell registrado, igual que `paplay`/`spd-say` en Linux.

Ver [docs/WINDOWS.md](docs/WINDOWS.md) para detalles técnicos.

## Troubleshooting

### No se escucha nada (Windows)

- ¿Corriste `/tts-on` en la sesión? Sin sesión activa no hay lectura automática.
- ¿La respuesta es en inglés y `languageFilter` es `"es"`? Se omite a propósito.
- ¿Quedó `/tts-off`? El flag de mute sobrevive reinicios.
- Revisá el log: `%LOCALAPPDATA%\opencode-tts\tts-debug.log`.
- Verificá que Windows tenga voces instaladas:

```powershell
Add-Type -AssemblyName System.Speech
(New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() |
  ForEach-Object { $_.VoiceInfo.Name + " | " + $_.VoiceInfo.Culture.Name }
```

### Piper no se usa

- Confirmá que existan `piper.exe` y la voz `.onnx`; `/tts-status` muestra el motor activo.
- Si instalaste con `install-piper.ps1`, deberían estar en `%LOCALAPPDATA%\piper`.
- SmartScreen puede bloquear `piper.exe` la primera vez; aceptá la ejecución.

### Se lee poco o queda cortado

- Revisá `limit=0` y `maxMinutes` (mínimo efectivo 25).
- Si la respuesta es solo código/links, puede no haber nada legible; `announceCode` ayuda.

### Varias voces a la vez

- Debe haber una sola instancia del plugin cargada. Reiniciá OpenCode y verificá que solo exista `%USERPROFILE%\.config\opencode\plugins\tts`.

## Desarrollo

```bash
npm test
npm run typecheck
```

Los tests no requieren Piper ni dispositivo de audio.

## Desinstalar

Eliminá `%USERPROFILE%\.config\opencode\plugins\tts` y reiniciá OpenCode. El estado en `%LOCALAPPDATA%\opencode-tts` se puede borrar aparte.

## Créditos

Basado en [carlos1290/opencode-tts](https://github.com/carlos1290/opencode-tts) v1.1.0. Los cambios de esta versión están documentados en [docs/CHANGELOG.md](docs/CHANGELOG.md).

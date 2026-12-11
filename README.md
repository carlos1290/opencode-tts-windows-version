# opencode-tts

Plugin de OpenCode que lee en voz alta la respuesta final del asistente.

- Motor principal: **Piper** local (neuronal), con respaldo **espeak-ng** vía `spd-say`.
- Lee solo la **respuesta final** de la sesión activada con `/tts-on`; no narra pasos intermedios ni otras sesiones.
- Un solo audio a la vez entre todas las instancias del plugin (lock compartido).
- Filtro de idioma: por defecto **no lee respuestas en inglés**; es configurable.
- Lectura por fragmentos en streaming, no espera a sintetizar toda la respuesta.
- Soporta respuestas largas: hasta 25 minutos de audio como capacidad mínima; `maxMinutes` (mínimo 25, default 30) protege contra excesos.
- Cancelación global o por sesión, mute persistente y estado con `/tts-status`.
- Limpieza sencilla: código, URLs, imágenes, markdown, tablas, listas, precios, símbolos y rutas.
- Estado en `$XDG_STATE_HOME/opencode-tts` o `~/.local/state/opencode-tts`; overrides `TTS_STATE_DIR`, `TTS_WORK_DIR`.
- Historial de cambios en `docs/CHANGELOG.md`. Plan completo en `docs/PLAN.md`. Reparación de v1.1.0 en `docs/REPARACION-v1.1.0.md`.

## Requisitos

- OpenCode con plugins locales.
- `paplay`.
- Piper + voz; defaults:
  - `~/.local/share/piper/piper/piper`
  - `~/.local/share/piper/voices/es_ES-sharvard-medium.onnx`
- Opcional respaldo: `spd-say`, `espeak-ng`, variante `Alicia`.
- Node/Bun los provee OpenCode; los tests de este repo usan Node 22.

## Instalación

```bash
./scripts/install.sh
```

Copia `src/*.ts` a `~/.config/opencode/plugins/tts/`. No usa symlink.

Destino alternativo:

```bash
TTS_PLUGIN_TARGET=/otra/carpeta ./scripts/install.sh
```

Reiniciá OpenCode para recargar el plugin.

Desinstalar: quitar los `.ts` de `~/.config/opencode/plugins/tts/` y reiniciar. Estado en XDG no es necesario borrar.

## Comandos

- `/tts-on` — encender la voz, fijar **esta sesión** como activa y repetir la última respuesta final. Si la última respuesta es en inglés o no tiene texto legible, igual confirma “Voz activada.”.
- `/tts-off` — apagar voz, cancelar lo que suena y limpiar la sesión activa; persistente hasta `/tts-on`.
- `/tts-stop` — cortar lo que suena sin apagar la voz; con `sessionID` cancela esa sesión, si no cancela todo.
- `/tts-status` — motor, velocidad, mute, sesión activa, lock de audio, cola, fragmento actual, audio acumulado, tiempo de primer sonido, última lectura, `maxMinutes`.

La lectura automática queda limitada a la sesión donde corriste `/tts-on`. Para leer todas las sesiones, configurá `sessionFilter: "*"` (el lock global sigue impidiendo voces simultáneas). Si la voz está apagada, no se acumulan mensajes.

## Opciones soportadas

Se pasan como `options` del plugin:

```ts
{
  engine: "piper" | "espeak",
  speed: 1.25,            // 0.5..3
  maxMinutes: 30,         // mínimo efectivo 25
  announceCode: true,     // “Bloque de código omitido.”
  limit: 0,               // 0 = sin recorte de caracteres; si >0 recorta
  autoRead: true,         // si false, solo lee con /tts-on
  finalOnly: true,        // ignora narración intermedia y mensajes con tool-calls
  languageFilter: "es",   // "es" descarta inglés; "any" lee cualquier idioma
  // sessionFilter: "*",  // opcional: "*" = todas; sin esto = sesión de /tts-on
  piperBin: "...",
  piperVoice: "...onnx",
  lang: "es",
  voice: "Alicia",
  module: "espeak-ng",
  rate: 0,
}
```

Variables:

```bash
TTS_STATE_DIR=/ruta/estado
TTS_WORK_DIR=/ruta/estado      # alias de prueba; TTS_STATE_DIR tiene prioridad
XDG_STATE_HOME=/ruta/xdg
```

## Funcionamiento

1. `session.execution.succeeded` / `session.idle` piden contexto solo si la sesión está activa (la de `/tts-on`) y la voz no está apagada.
2. Se elige **la última respuesta del asistente**. Si es intermedia (`finish: tool-calls`), está en streaming o no tiene partes `text`, no se lee y no se retrocede a una respuesta vieja.
3. Se descarta si el texto parece inglés y `languageFilter` es `"es"`. No hay traducción automática: inglés se omite; para leerlo, `languageFilter: "any"` o una voz Piper en inglés.
4. Se reclama atómicamente por `session + message.id`, o por sesión + tiempo + hash si no hay `id`. Varias instancias no pueden leer el mismo mensaje.
5. Se espera el **lock global de audio**; aunque haya varias instancias cargadas, solo una reproduce a la vez. La publicación es atómica; la recuperación de un lock vencido se serializa con un guardián. Si el dueño muere, el lock se recupera; si una instancia lo pierde, corta su audio local.
6. `clean()` prepara texto; `truncate()` solo recorta si `limit > 0`.
7. `chunk()` trocea por oraciones (~300 caracteres); el primer fragmento se acorta para reducir silencio inicial.
8. Piper sintetiza un WAV por fragmento; `paplay` lo reproduce; se borra el fragmento. Se pre-sintetiza N+1 mientras suena N.
9. Si Piper falla en un fragmento, el resto de esa respuesta usa espeak-ng. Si Paplay falla, se reintenta ese fragmento con espeak-ng.
10. `maxMinutes` se evalúa con la duración real del WAV. `limit` puede recortar antes si está activo.
11. `/tts-stop` y `/tts-off` escriben un marcador de cancelación compartido. Cada fragmento revisa mute/cancelación antes de sintetizar y antes de reproducir. Además se registran los PID de Piper/Paplay/spd-say y se matan solo si el comando sigue coincidiendo (evita matar un PID reciclado).
12. Respuestas sin nada legible no crean claims permanentes; respuestas de solo código dicen “Bloque de código omitido.” si `announceCode` está activo.
13. Si no hay audio disponible por culpa del sistema, revisá `spd-say`, `paplay`, `pactl` y el log.

## Archivos

```
src/index.ts       eventos, comandos, cola, motor, claims
src/text.ts        clean, truncate, extract, extractLastAssistant
src/chunk.ts       troceo por oraciones
src/state.ts       claims atómicos, poda, edad
src/control.ts     mute, sesión activa, marcador de cancelación
src/audio-lock.ts  lock global de audio atómico con heartbeat y recuperación
src/process-registry.ts  PID de Piper/Paplay/spd-say y limpieza segura
src/language.ts    heurística de idioma (descarte de inglés)
src/cleanup.ts     limpieza de WAV viejos
motor Piper/Paplay/Espeak vive en src/index.ts; no hay src/engines.ts
src/state-dir.ts   XDG + overrides
src/wav.ts         duración WAV
src/log-rotate.ts  rotación 1 MB + .1
src/espeak-voice.ts validación de voz
```

Estado:

```
$XDG_STATE_HOME/opencode-tts/
  tts-debug.log[.1]
  tts-muted
  tts-active-session
  tts-cancel.json
  tts-audio.lock
  tts-audio.lock.recover/         # transitorio durante recuperación
  tts-audio.lock.*.tmp            # transitorio de escritura atómica
  tts-pids/<pid>-<uuid>.json
  tts-spoken/<sha256>
  tts-<pid>-<timestamp>-<n>.wav   # transitorio por fragmento
```

## Troubleshooting

### No se escucha nada

- ¿Corriste `/tts-on` en la sesión? Sin sesión activa no hay lectura automática.
- ¿La respuesta es en inglés y `languageFilter` es `"es"`? Se omite a propósito.
- ¿Quedó `/tts-off`? El flag `tts-muted` sobrevive reinicios.
- Reiniciá OpenCode después de instalar para descargar instancias viejas del plugin.

```bash
opencode plugin list
command -v paplay spd-say
pactl info
pactl list short sinks
tail -n 100 ~/.local/state/opencode-tts/tts-debug.log
```

Piper:

```bash
ls -l ~/.local/share/piper/piper/piper
ls -l ~/.local/share/piper/voices/es_ES-sharvard-medium.onnx
ls -l ~/.local/share/piper/voices/es_ES-sharvard-medium.onnx.json
```

Voz:

```bash
spd-say -L | grep -i Alicia
spd-say -o espeak-ng -l es -y Alicia "prueba"
```

Prueba WAV:

```bash
paplay ~/ruta/prueba.wav
```

### Se lee poco o queda cortado

- Revisá errores `piper`, `paplay`, `spd-say`, `paplay falló`, `techo maxMinutes`.
- Confirmá `limit=0`.
- Confirmá `maxMinutes` no esté por debajo de la duración; mínimo efectivo 25.
- Si la respuesta es puro código/links, puede no haber nada legible; `announceCode` ayuda con código en bloque.

### Queda “quemada” una respuesta

- `/tts-on` fuerza repetir la última.
- Si quedó un claim sin audio por una versión vieja, borrá `tts-spoken` o esperá la poda de 7 días.

### Mute

- `/tts-off`; `/tts-on`. El flag es `tts-muted` estable. Reiniciar no vuelve a activar la voz si sigue `/tts-off`.
- `/tts-off` también borra `tts-active-session`; después hay que volver a correr `/tts-on` en la sesión que quieras escuchar.

### Inglés o idioma

- Por defecto `languageFilter: "es"` omite respuestas que parecen inglés. No traduce.
- Para leer inglés con la voz española: `languageFilter: "any"` (la pronunciación va a ser aproximada).
- Para leer inglés bien: instalá una voz Piper en inglés y configurá `piperVoice`; combiná con `languageFilter: "any"` o agregá una política por idioma en una versión futura.

### Varias voces a la vez

- v1.1.0 usa un lock global de audio. Si todavía escuchás varias, hay una instancia vieja del plugin cargada: reiniciá OpenCode y verificá que solo esté `~/.config/opencode/plugins/tts`.

## Desarrollo

```bash
npm test
npm run typecheck
```

CI ejecuta tests + typecheck. Los tests no requieren Piper ni dispositivo de audio.

Rollback:

```bash
git checkout v0.1.0-baseline
./scripts/install.sh
```

Backup inicial en `~/backups/opencode-tts-2026-12-09/index.ts`.

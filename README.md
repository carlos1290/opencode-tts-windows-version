# opencode-tts

Plugin de OpenCode que lee en voz alta cada respuesta del asistente.

- Motor principal: **Piper** local (neuronal), con respaldo **espeak-ng** vía `spd-say`.
- Lectura por fragmentos en streaming, no espera a sintetizar toda la respuesta.
- Soporta respuestas largas: hasta 25 minutos de audio como capacidad mínima; `maxMinutes` (mínimo 25, default 30) protege contra excesos.
- Cancelación global o por sesión, mute persistente y estado con `/tts-status`.
- Limpieza sencilla: código, URLs, imágenes, markdown, tablas, listas, precios, símbolos y rutas.
- Estado en `$XDG_STATE_HOME/opencode-tts` o `~/.local/state/opencode-tts`; overrides `TTS_STATE_DIR`, `TTS_WORK_DIR`.
- Historial de cambios en `docs/CHANGELOG.md`. Plan completo en `docs/PLAN.md`.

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

- `/tts-on` — encender y repetir la última respuesta. Si hay `sessionID`, incluye “Voz activada.”.
- `/tts-off` — apagar voz y cancelar; persistente hasta `/tts-on`.
- `/tts-stop` — cortar lo que suena; con `sessionID` cancela esa sesión, si no cancela todo.
- `/tts-status` — motor, velocidad, mute, cola, fragmento actual, audio acumulado, tiempo de primer sonido, última lectura, `maxMinutes`.

Si la voz está apagada, no se acumulan mensajes.

## Opciones soportadas

Se pasan como `options` del plugin:

```ts
{
  engine: "piper" | "espeak",
  speed: 1.25,            // 0.5..3
  maxMinutes: 30,         // mínimo efectivo 25
  announceCode: true,     // “Bloque de código omitido.”
  limit: 0,               // 0 = sin recorte de caracteres; si >0 recorta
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

1. `session.execution.succeeded` / `session.idle` piden contexto.
2. Se elige el último mensaje `assistant` con partes `text`.
3. Se reclama atómicamente por `session + message.id`, o por sesión + tiempo + hash si no hay `id`.
4. `clean()` prepara texto; `truncate()` solo recorta si `limit > 0`.
5. `chunk()` trocea por oraciones (~300 caracteres); el primer fragmento se acorta para reducir silencio inicial.
6. Piper sintetiza un WAV por fragmento; `paplay` lo reproduce; se borra el fragmento. Se pre-sintetiza N+1 mientras suena N.
7. Si Piper/Paplay falla, se intenta espeak-ng por fragmento. Si nada pudo reproducirse, se libera el claim.
8. `maxMinutes` se evalúa con la duración real del WAV. `limit` puede recortar antes si está activo.
9. Respuestas sin nada legible no crean claims permanentes; respuestas de solo código dicen “Bloque de código omitido.” si `announceCode` está activo.
10. Si no hay audio disponible por culpa del sistema, revisá `spd-say`, `paplay`, `pactl` y el log.

## Archivos

```
src/index.ts       eventos, comandos, cola, motor, claims
src/text.ts        clean, truncate, extract
src/chunk.ts       troceo por oraciones
src/state.ts       claims atómicos, poda, edad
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
  tts-spoken/<sha256>
  tts-<pid>-<timestamp>-<n>.wav   # transitorio por fragmento
```

## Troubleshooting

### No se escucha nada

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

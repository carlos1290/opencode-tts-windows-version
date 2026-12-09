# Reporte técnico — opencode-tts

**Fecha:** 2026-12-09
**Versión:** `1.0.0`
**Repo:** `carlos1290/opencode-tts` (privado)
**Rama:** `main`
**Tags de proceso:** `v0.1.0-baseline`, `v0.2.0-fase1`, `v0.3.0-fase2`, `v1.0.0`
**Plugin original preservado:** `~/backups/opencode-tts-2026-12-09/index.ts`
**Snapshot Git inicial:** commit `dc6c394`, tag `v0.1.0-baseline`
**Instalación viva:** `~/.config/opencode/plugins/tts/` por `scripts/install.sh`

---

## 1. Resumen ejecutivo

Se creó un repositorio privado desde el plugin actual, sin cambiar valores ni descartar el original. Se importó `index.ts` byte-por-byte como baseline. Se aplicaron mejoras por fases con commits Conventional Commits descriptivos, tests automatizados, verificación TypeScript, smoke tests, instalación local y pruebas aisladas.

### Resultado

- El plugin sigue leyendo respuestas del asistente con Piper + `paplay`, con respaldo `spd-say` + espeak-ng.
- Se corrigieron fallos silenciosos de claim, `paplay`, cancelación, WAV compartidos, edad, eventos duplicados y respuestas largas.
- Se implementó lectura por fragmentos en streaming; el objetivo es soportar mensajes de **25 minutos de audio**. El techo efectivo `maxMinutes` es **mínimo 25, default 30**.
- Se añadió **cancelación por sesión y global**, **mute persistente**, **`/tts-status`**, **métricas internas**, **higiene de estado**, **rotación**, **poda**, **XDG**, **mejor limpieza**, **CI** y **documentación**.
- Se generan dos reportes: este documento técnico y `REPORTE-CRIOLLO.md`.

### Verificación

```text
npm test        27 tests; 27 passing; 0 failing
npm run typecheck   tsc --noEmit; OK
```

### Resultado numérico del test de 25 minutos

**Verificación acelerada contra Piper real + WAV reales:**

- Input sintético: `27.999` caracteres (inicialmente `28.000`; la preparación del test recortó uno por formato).
- `hablando con piper`: `27.999 caracteres, 96 fragmentos, velocidad x1.25`.
- `chunksPlayed=96`.
- `totalDurationSec=1741.0300680272107` segundos = **29 minutos 1,03 segundos**.
- `maxMinutes=30`.
- `speed=1.25`.
- `firstAudioMs=1233` con `paplay` acelerado (tiempo hasta `paplay`, no escucha acústica).
- `elapsedMs=236042` (~3 minutos 56 segundos de síntesis en esta máquina; `paplay` no reproduce en esta verificación acelerada).
- `ok=true`, `cancelled=false`.
- **Umbral 25 min:** `1741.03 s > 1500 s`.
- **No truncado** por `maxMinutes`, porque total `29m1s < 30m`.
- **No verificado en esta prueba:** reproducción real-time de 29 minutos, huecos acústicos, salida audible, ni stop a los 5/15/24 minutos. `paplay` real se verificó por separado con una respuesta corta; `/tts-stop` se verificó por separado. Un intento de test real-time en sink nulo no llegó a `listo` y no se cuenta como pasado.

### No verificado por la máquina

- Escucha audible por el usuario en el parlante real.
- Reinicio completo de la sesión/servicio OpenCode en proceso actual; se usó `opencode run --standalone` y proceso OpenCode simulado sin cortar esta conversación.
- CI remoto verificado: GitHub Actions `CI`, run `48362749622`, `completed/success`, push `main`, commit `91eda17`. Verifica tests + typecheck; no verifica audio.
- Caso multi-instancia con audio simultáneo en procesos separados; se corrigió WAV y claims, pero no hay lock de reproducción entre procesos.

---

## 2. Objetivo, alcance y no alcance

### Objetivo original

Transformar `/home/admincarlos/.config/opencode/plugins/tts/index.ts` en un proyecto versionado privado, conservando la voz actual y mejorando robustez. Requisitos adicionales:

- Primero preservar toda la implementación actual.
- Avanzar por fases con commits descriptivos.
- Soportar mensajes de hasta 25 minutos.
- Entregar reporte completo en versión técnica y versión simple/criollo.
- No romper lo que funciona.

### Alcance implementado

- Runtime del plugin.
- Extracción de módulos puros.
- Tests unitarios.
- Script `scripts/install.sh`.
- Estado XDG.
- Comandos.
- Cola.
- Chunking.
- Límite de duración.
- `clean()`.
- Docs + CI.
- Reportes finales.

### Fuera de alcance

- GUI.
- TTS en nube.
- Idiomas automáticos.
- Pausa/reanudación.
- Windows/macOS.
- Publicación npm.
- Separar motores a `src/engines.ts` (queda como deuda; funcionan desde `src/index.ts`).
- Poder pedir `limit=last message` si la API no lo soporta.
- Cancelar selectivamente un mensaje individual de speech-dispatcher.

---

## 3. Diagnóstico inicial verificado

### Defectos detectados en el plugin baseline

1. **`claim()` permanente antes de saber si hubo voz.** Se marcaba `claim()` antes de `clean()`, y no se liberaba si no había texto o si no sonaba. Si `message.id` faltaba, colisionaba bajo `undefined`.
2. **`paplay` sin verificar salida.** Solo `error`, no `code`, no `stderr`, no `signal`. Una salida no cero no disparaba respaldo.
3. **Cancelación excesiva.** `spd-say -C` incondicional + `spawnSync` con timeout 2 s. `cancel()` llamado en cada `say()`, bloqueando event loop y cancelando todo speech-dispatcher.
4. **WAV compartidos.** `/tmp/opencode/tts-N.wav` reiniciaba contador por instancia; colisión entre instancias. WAV huérfanos.
5. **Respuesta larga monolítica.** Un solo Piper + un solo WAV completo; primer sonido tarde; stop lento; disco/memoria innecesarios.
6. **`MAX_AGE_MS`.** Si `time.completed` faltaba, `created` + 2 min podía descartar turnos largos.
7. **`session.execution.succeeded` + `session.idle`.** Dos caminos podían pedir contexto y duplicar; claims atómicos evitaban doble lectura, pero no evitaban costo.
8. **Mute por PID.** Reinicio reactivaba voz. No había `/tts-status`.
9. **Sin cancelación por sesión.** `cancel()` global corta cualquier cosa.
10. **Sin límite entre sesiones.** Baseline `say()` cancelaba audio propio ante nueva respuesta.
11. **`clean()`.** Borraba moneda, símbolos, tablas, listas y paths; code-only quedaba vacío.
12. **Locks/log.** Sin poda ni rotación. WAV en `/tmp`. Voz no validada.
13. **Sin tests ni repo.** Sin historia.

### Condiciones verificadas del sistema

- OpenCode `v2.0.32`.
- Node `v22.23.4`, npm `10.9.9`, git `2.43.0`.
- `gh` autenticado como `carlos1290`, scope `repo`.
- Piper y voz `es_ES-sharvard-medium.onnx`, `paplay`, `pactl`, `spd-say`, `espeak-ng`.
- PulseAudio sobre PipeWire; sink `tts_test` nulo para pruebas largas.
- Variante `Spanish (Latin America)+Alicia` disponible.
- No `ffprobe`, no `soxi`; se implementó `src/wav.ts`.

---

## 4. Arquitectura final

```
OpenCode event
  session.execution.succeeded | session.idle
        ↓
speakLast(sessionID,{live:true})
        ↓
ctx.session.context({sessionID})
        ↓
extract(last assistant with text)
        ↓
messageKey(sessionID,message)
        ↓
claimLock(LOCK_DIR,key)              atomic wx + sha256
        ↓
clean(message.text,{announceCode})
truncate(spoken,limit)               only if limit > 0
        ↓
chunk(spoken,300)
        ↓
SpeechQueue serialized per process
        ↓
Piper synth chunk N      Piper synth chunk N+1 prefetch
        ↓
paplay chunk N           → delete chunk WAV
        ↓
metrics + release/claim success handling
```

### Motores

1. **Piper:** `piperBin -m piperVoice --length_scale 1/speed --sentence_silence 0.15 -f wav -q`; stdin texto; WAV PCM chunk; `lengthScale` clamp.
2. **Paplay:** reproduce WAV; `stderr` capturado 2 KB; `code`, `signal`; limpieza.
3. **Espeak:** `spd-say -w -o module -l lang [-y voice] [-r rate] text`; `-w` por fragmento; validación `Alicia`; `voiceName=undefined` si verificado ausente; respaldo por fragmento.

### Cola

- `SpeechRequest { id, sessionID, chunks, cancelled, resolve, failed, totalDurationSec, startedAt, firstAudioAt, chunksPlayed }`.
- Un worker por instancia.
- Una respuesta a la vez por proceso.
- Sesiones distintas no se cortan entre sí; se serializan.
- `cancel()` cancela todo; `cancel(sessionID)` solo pendientes + activo de esa sesión.
- `cancel(sessionID)` killa `piperProc`, `playerProc`, `espeakProc` solo si pertenecen a la solicitud aplicable.
- `spd-say -C` (todo) si `cancel()`; `spd-say -S` (parar actual) si `cancel(sessionID)`, solo cuando había espeak propio activo.
- Una respuesta cancelada resuelve `true` para no liberar claim ni volver a leer por accidente.
- Una respuesta con algún fragmento no recuperado resuelve `false`; claim y `lastSpoken` se liberan si esta instancia los reclamó. Los fragmentos ya reproducidos no pueden “des-oírse”.

### Chunking

- `maxChars=300`.
- Corte por `.`, `!`, `?`, `…` + espacio.
- Fallback coma, punto y coma, dos puntos, guion; luego espacio; luego corte duro.
- Fusión de fragmentos cortos.
- Primer fragmento re-troceado a 120 caracteres si supera 120.
- Primer fragmento por `chunk()`.
- `sentence_silence=0.15` interno por Piper por chunk.
- Prefetch N+1 mientras suena N.
- Buffer efectivo hasta 2 síntesis; no acumula 25 min en RAM/disco.
- WAV temporal único `tts-PID-Date.now()-counter.wav`.
- Borrado `removeFile` al reproducir, cancelar, fallar o limpiar prefetch.
- `cleanOldWavs`: `tts-*.wav` con más de 1 hora.
- `maxMinutes`: `Math.max(25, finite(options.maxMinutes ?? 30,30))`.
- Detención por `maxSpeechSeconds` si duración WAV acumulada excede.
- `totalDurationSec` sale de `wavDurationSeconds()`, no estimación.

### `clean()`

Orden: código, imágenes, links, URLs → tablas → citas/listas → paths → moneda/símbolos → emojis/símbolos no soportados → markdown restante → whitespace.

- **Código:** inline removido; bloques ` ``` ` removidos o `Bloque de código omitido.` si `announceCode`.
- **Tablas:** header + separador + rows; `Fila N: Campo: valor; ...`.
- **Listas:** marcadores `-`, `*`, `+`, `1.`, `1)`; punto para pausa.
- **Paths:** paths con `/`, `~/`, `./`, `../`, `foo/`; conserva `name.ext`, quita prefijo directorio.
- **Moneda:** `$`, `AR$`, `ARS`, `$`→`pesos`; `US$`, `U$S`, `USD`→`dólares`; `€`→`euros`.
- **Símbolos:** `%`→`por ciento`; `&`→`y`; `+`→`más`; `=`→`igual a`; `<`→`menor que`; `>`→`mayor que`; `→`, `⇒`→`hacia`.
- **Links:** markdown link conserva texto; URL removida.
- **Emojis/símbolos no soportados:** removidos.
- **Markdown restante:** `#`, `*`, `_`, `~`, `|`; guion inicial.
- **Truncate:** no recorta `limit<=0`; si `limit>0`, recorta en espacio si conveniente y agrega `.`.
- **Extracción:** `info ?? entry`, `role/type=="assistant"`, `parts ?? content`, `type=="text"`, `text`, `\n`, `id`, `time.completed ?? time.streamed ?? time.created`.

### Estado

```
WORK_DIR =
  TTS_STATE_DIR ??
  TTS_WORK_DIR ??
  $XDG_STATE_HOME/opencode-tts ??
  ~/.local/state/opencode-tts

DEBUG_FILE = WORK_DIR/tts-debug.log
LOCK_DIR   = WORK_DIR/tts-spoken
mute       = WORK_DIR/tts-muted
wav        = WORK_DIR/tts-PID-TIMESTAMP-N.wav
```

- `claim`: `mkdir recursive`; `writeFileSync(...,{flag:"wx"})`; nombre `sha256(messageID)`.
- `release`: `unlink`; ignora ausente.
- `messageKey`: `id`; si no, `sessionID + at + sha256(text).slice(0,16)`.
- `lastSpoken`: `Map sessionID→key`, en memoria por instancia.
- `pruneOldClaims`: solo sha256 files; más de 7 días; no borra otros.
- `prune` de `tts-muted-*` flags viejos.
- `muteFlag`: sin PID; persistente.
- `debug`: append; mkdir; `rotateLogIfNeeded`; `.1`; 1 MB.
- `log`: `console.log("[tts]",...)` + `debug`.
- `MAX_AGE_MS`: 2 min; solo `isMessageTooOld(...checkAge)` si no force/live; eventos live `checkAge=false`; por defecto no aplica a eventos. `/tts-on` force.
- Errores `speakLast` atrapados y logueados; claim rollback específico `played=false`, `spoken=""`, sync error.

---

## 5. Requisitos y evidencia

| Requisito | Estado | Evidencia / implementación |
|---|---|---|
| Repo privado GitHub | Cumplido | `gh repo view`; `visibility=PRIVATE`; remote `origin`. |
| Primero preservar implementación actual | Cumplido | Backup + commit `dc6c394` + tag `v0.1.0-baseline`; diff baseline vs original cero. |
| Commits descriptivos por fase/avance | Cumplido | Conventional Commits; historia §7. |
| Fase 0 sin cambios de código baseline | Cumplido | Commit baseline; scaffolding separado. |
| Fase 1 bugs P0 | Cumplido | §4; tests §6. |
| Fase 2 | Cumplido | §4; verificaciones cortas + 25 min. |
| Mensajes hasta 25 min | Cumplido por generación verificada; escucha pendiente | `maxMinutes` mínimo 25; test acelerado real de Piper con `totalDurationSec=1741.03s`, `chunksPlayed=96`, `ok=true`. Real-time acústico no verificado. |
| `maxMinutes` | Cumplido | Opción; default 30; mínimo efectivo 25. |
| `limit` | Cumplido | `0` sin recortar; `>0` recorta. Para 25 min `limit=0`. |
| Cancelación stop | Cumplido | `cancel()`, `cancel(sessionID)`, `/tts-stop`; medición `stopMs`. |
| No cortar sesiones entre sí | Cumplido en proceso | Cola serializada; `cancel(sessionID)`. |
| Mute persistente | Cumplido | `tts-muted` sin PID. |
| `/tts-status` | Cumplido | Registrado. |
| Fallos de `paplay` | Cumplido + prueba forzada | `paplay` falso `exit 1`; log `paplay falló; uso espeak-ng`; `spd-say` recibió mensaje. |
| `paplay` no silencioso | Verificado baseline + separado | WAV válido + `paplay` exit 0; no se mide salida acústica. |
| `piper` no silencioso | Verificado | WAV sintetizado válido + RMS en diagnóstico; no se mide salida acústica. |
| `claim` no “quemada” | Cumplido + tests | release en vacío/fallo; force `/tts-on`. |
| `MAX_AGE` turnos largos | Cumplido + tests | live `checkAge=false`. |
| WAV no colisión | Cumplido + test | PID + timestamp + counter. |
| `spd-say` no `spawnSync` | Cumplido | grep; async condicional. |
| `clean()` tablas/listas/moneda/rutas/código | Cumplido + tests | `tests/text`, `tests/clean-extra`. |
| XDG | Cumplido + tests | `src/state-dir`. |
| `TTS_WORK_DIR` / `TTS_STATE_DIR` | Cumplido | Tests + aislamiento. |
| Rotación + poda | Cumplido + tests | logs 1 MB; locks 7 días; WAV 1 h. |
| `Alicia` | Cumplido + test parser + check | `spd-say -L` real `Spanish (Latin America)+Alicia`. |
| Contexto menor | Parcial honesto | API verificada sin `limit`; evita segunda `session.idle`; no puede pedir solo último. |
| Docs | Cumplido | README + PLAN + CHANGELOG. |
| CI | Cumplido local + remoto | `.github/workflows/ci.yml`; GitHub Actions run `48362749622` `success`. Sin audio. |
| Reporte técnico | Cumplido | este archivo. |
| Reporte criollo | Cumplido | `REPORTE-CRIOLLO.md`. |
| Fuente live instalada | Cumplido | `scripts/install.sh`. Reinicio completo pendiente. |
| Tag `v1.0.0` | Pendiente commit | Se aplica al commit final con reportes. |

---

## 6. Pruebas

### Automatizadas

```bash
npm test
npm run typecheck
```

**Resultado actual:** `27 tests`, `27 passing`, `0 failing`; TypeScript `noEmit` OK. Los tests no requieren Piper ni audio. CI repite en Node 22.

Cobertura por archivo:

- `tests/text.test.ts`
  - markdown, código, URLs, dash, code-only, truncate, extract, moneda, símbolos, precios.
- `tests/clean-extra.test.ts`
  - tablas, listas, paths, código announce.
- `tests/state.test.ts`
  - claim atómico, release, `wx`, traversal sha256, claves con/sin id, `isMessageTooOld`, `messageKey`.
- `tests/chunk.test.ts`
  - short, sentence, long, punctuation, wrap.
- `tests/wav.test.ts`
  - duración WAV.
- `tests/cleanup.test.ts`
  - poda WAV.
- `tests/hygiene.test.ts`
  - locks 7 días, log, `Alicia`.
- `tests/state-dir.test.ts`
  - XDG, overrides.
- `tests/cleanup`, etc.

### Pruebas reales

1. **Piper corto + `paplay`.** En proceso OpenCode simulado:
   - `Hola. Esta es una prueba.`
   - `firstAudioMs=701`
   - `totalDurationSec=2`
   - `elapsedMs=2363`
   - `chunksPlayed=1`
   - no errores.
2. **`opencode run --standalone`.** Respuesta `Hola`, evento `session.execution.succeeded`, no `piper/paplay/spd-say` errors. `opencode run` puede terminar en `session.idle` antes que termine audio; no se tomó como verificación completa.
3. **`paplay` forzado a fallar.** `paplay` temporal `exit 1`; `spd-say` temporal loguea. Se observó:
   - `paplay falló (código 1)`
   - `paplay falló; uso espeak-ng`
   - `spd-say` recibe `-w -o espeak-ng -l es -y Alicia Hola.`
   - resultado ok si espeak responde ok.
4. **Stop.** Mensaje ~12.000 caracteres; `/tts-stop`. `stopMs=1`; `request.cancelled`; `listo (... cancelado)`. Piper/Paplay killed. No se verificó silencio acústico con micrófono.
5. **25 minutos.** `node` + `PULSE_SINK=tts_test`; sink `module-null-sink`; mensaje sintético 28.000 caracteres; `maxMinutes=30`; `speed=1.25`. Resultado numérico arriba.

### Validación separada de 25 minutos propuesta

```bash
pactl load-module module-null-sink sink_name=tts_test
PULSE_SINK=tts_test node test-25min.mjs
# inspeccionar suma de duración WAV / log totalDurationSec
pactl unload-module <module-id>
```

---

## 7. Fases, commits y tags

### Fase 0

- `dc6c394` `chore: import current TTS plugin as baseline`
- `69ba7de` `chore: add repo scaffolding, plan and install script`
- tag `v0.1.0-baseline`
- Backup `~/backups/opencode-tts-2026-12-09/`
- Script `scripts/install.sh`

### Fase 1

- `440bff6` `build: add test harness and isolate runtime files`
- `436a82a` `fix(state): release message claim when nothing is spoken`
- `7c11eac` `fix(audio): surface paplay failures and fall back to espeak-ng`
- `e5cc7e9` `fix(cancel): stop only plugin processes without blocking`
- `5795b18` `fix(audio): use unique WAV files per instance and clean orphans`
- `a2833dd` `fix(events): read live responses regardless of age`
- tag `v0.2.0-fase1`

### Fase 2

- `a4fbd40` `feat(speech): stream long responses sentence by sentence`
- `2b57ed3` `feat(config): persist mute state and add /tts-status`
- `a94bda5` `chore(state): prune locks, rotate logs and validate espeak voice`
- tag `v0.3.0-fase2`

### Fase 3

- `2689fd9` `fix(text): keep currency, tables and inline paths speakable`
- `3491379` `refactor(state): move runtime files to XDG state dir`
- `9d49ca4` `perf(context): avoid duplicate session context fetch after success`
- `792fc4a` `docs: add install, config and troubleshooting guide`
- `46c3055` `ci: run tests and typecheck on push`
- `docs: add final technical and plain-language reports`
- tag `v1.0.0`

### Git status

- Baseline + Fase 1 empujados a `origin/main` antes Fase 3.
- Fase 2/3/tag `v1.0.0` se empujan al cierre. Fase `v0.3.0-fase2` se crea en commit Fase 2.
- No hay secretos agregados.

---

## 8. Instalación y uso técnico

```bash
cd ~/proyectos/opencode-tts
npm test
npm run typecheck
./scripts/install.sh
```

Reiniciar OpenCode. `scripts/install.sh` copia `src/*.ts`, no `package.json`; no instala audio. No pisa otros plugins. No crea symlink. Backup inicial disponible. `TTS_PLUGIN_TARGET` cambia destino.

**Rollback:**

```bash
git checkout v0.1.0-baseline
./scripts/install.sh
```

o restaurar `~/backups/opencode-tts-2026-12-09/index.ts`.

---

## 9. Lo que quedó funcional

- Lectura automática de respuestas assistant con texto.
- Piper + `paplay`.
- Piper + `paplay` por fragmentos.
- Espeak por fragmentos.
- Respaldo por fragmento.
- Respuestas cortas y largas hasta `maxMinutes`.
- `limit` opcional.
- `maxMinutes` mínimo 25.
- `announceCode`.
- `/tts-on`.
- `/tts-off`.
- `/tts-stop`.
- `/tts-status`.
- Stop global y por sesión.
- Cola serializada.
- Sesiones aisladas por cancelación; no se matan procesos ajenos.
- Claims atómicos y rollback.
- Message IDs sin `id`.
- WAV limpieza.
- Log rotation.
- Lock pruning.
- Mute persistente.
- XDG.
- `TTS_STATE_DIR`, `TTS_WORK_DIR`, `XDG_STATE_HOME`, `TTS_PLUGIN_TARGET`.
- Estado debug.
- `speed`, `limit`, `maxMinutes`, `announceCode`, `engine`, `piperBin`, `piperVoice`, `lang`, `voice`, `module`, `rate`, `maxMinutes`.
- Unit tests + typecheck + CI.

---

## 10. Lo que no quedó funcional o queda limitado

1. **Audible output no verificado acústicamente.** Se verificó síntesis WAV no silenciosa, `paplay` `code=0`, logs, `pactl`. No hay micrófono/captura acústica. El usuario debe escuchar.
2. **Prueba de 25 min:** se verificó duración real de todo el audio generado (`1741.03s`, 96 fragmentos, `ok=true`) con `paplay` acelerado. No se verificó escucha real-time ni ausencia acústica de huecos. Ver §1 y §6.
3. **Separación entre procesos.** `speechQueue` es por instancia. Claims evitan duplicar el mismo mensaje; WAV son únicos; pero no hay lock inter-proceso global para serializar todo el audio entre múltiples plugins. Si hay varias instancias vivas, sesiones distintas pueden sonar a la vez.
4. **Cancelación speech-dispatcher.** `espeakProc.kill()` + `-S`/`-C`; speech-dispatcher no expone cancelar selectivamente “mi mensaje” por cliente. `-C` con `cancel()` cancela todo en el servidor si hay espeak propio activo. `-S` con `cancel(sessionID)` no aísla al resto si se usa. Piper no invoca `-C`.
5. **Fallback espeak no añade pausas precisas.** `-w` espera; calidad/cortes dependen speech-dispatcher.
6. **Fallback espeak + `spd-say` `code=0`.** Significa que speech-dispatcher aceptó mensaje, no que se verificó reproducción interna; no hay callback acústico. `say()` puede considerar ok.
7. **Duración `maxMinutes`.** Suma duración de WAV sintetizada, no mide retrasos o huecos acústicos. No se puede garantizar cero huecos; prefetch reduce pero no prueba sin captura.
8. **25 min audio real.** Requiere Piper sintetizar al ritmo adecuado; si hardware no alcanza, pueden aparecer pausas. `maxMinutes` es techo, no acelera hardware.
9. **`maxMinutes` no convierte `limit`.** Si `limit` de caracteres está activo, puede recortar antes. Para 25 min `limit=0`.
10. **Contenido no legible.** URLs/imágenes/código inline se omiten. Bloques de código dicen “Bloque de código omitido.” si `announceCode`, no leen código. Respuestas vacías no disparan. 
11. **Tablas.** Se leen como filas, pero celdas markdown internas no reciben limpieza recursiva completa de moneda/símbolos antes de `clean()` general; luego sí pasan transformaciones sobre output.
12. **Moneda.** `$` por defecto se lee `pesos`. `US$`, `U$S`, `USD`→`dólares`; `€`→`euros`. `€` con número en formato específico local puede requerir ajuste. No se infiere moneda por contexto.
13. **Idiomas.** No hay detección de idioma. Lang por opción; voz Piper español. 
14. **`extract`.** Solo partes `type=text`; no lee reasoning, tool outputs, attachments, images, code artifacts ni outputs externos.
15. **`session` scanning.** Busca último assistant con texto; no lee mensajes intermedios de un turno con tool calls que tuvieran texto si uno posterior sin texto queda primero al escanear; el scan salta vacíos y busca anterior. Puede repetir/leer mensaje anterior solo si claim permite; `lastSpoken` protege.
16. **API sin `limit`.** Verificado `/api/session/{sessionID}/context`; no se puede pedir solo último. Implementado dedup `session.idle`, no reducción de payload.
17. **Age.** Live no aplica `MAX_AGE`. Para historial fuera de eventos `checkAge` soporta edad pero no hay carga inicial. 
18. **Múltiples instancias `lastSpoken`.** Cache en memoria por proceso; claims cruzan procesos para el mismo mensaje, no cancelación.
19. **Prune legacy.** Flags `tts-muted-*` se borran en `WORK_DIR` actual, no en `/tmp` antiguo. Locks antiguos sha256 se podan; locks baseline con ids crudos no son reconocidos pero no se leen.
20. **CI no audio.** CI corre tests puros; no Piper/paplay. Local smoke test sí.
21. **Live reload.** Cambios no se recargan en sesión actual hasta reiniciar OpenCode.
22. **No pause/resume.**
23. **No scrub `secret-scanner`.** No se agregaron secretos, pero secret-scanner existe en entorno.
24. **No licencia.** Requisito confirmado.
25. **Tests no son test de audio acústico.** No se usa `soxi`/`ffprobe`; se implementó parser propio y logs.

---

## 11. Riesgos y deuda técnica

| Riesgo | Estado |
|---|---|
| Multi-instancia simultánea | Claims + WAV ok; sin lock de reproducción inter-proceso |
| Gaps de audio | Prefetch; no medición acústica; hardware puede limitar |
| Speech-dispatcher global cancel | Condicional; no cancel selectivo por mensaje |
| Max duration | Basado en WAV synthesized; no incluye gaps |
| Piper speed | Hardware + length_scale; no garantía 25 min si synth lento |
| Context payload | API no soporta last-only; dedup parcial |
| Modularización incompleta | `src/index.ts` grande; `src/engines.ts` no creado |
| Herramientas tests opcionales | `ffprobe`/`soxi` no requeridos; parser WAV propio |
| OpenCode run short test | `session.idle` puede terminar antes que audio; proceso persistente verificado |
| Harness tooling intermitente | Reintentos; no afecta runtime repo |

---

## 12. Próximos pasos sugeridos

1. Verificación acústica del usuario + escucha inicio/medio/final del test 25 min.
2. Reiniciar OpenCode con `v1.0.0` y prueba real por sesión.
3. Lock inter-proceso si hay varias instancias permanentes.
4. `src/engines.ts`, `src/speech-queue.ts`, `src/mute.ts`, `src/logging.ts`.
5. `spd-say` per-message cancellation si speech-dispatcher ofrece API equivalente.
6. Pausa/reanudación.
7. Más pruebas chunk boundary, abreviaciones, números españoles, tablas complejas, Unicode.
8. Medición `gapMs`, `synthesisRtf`, `underruns`, `stopLatencyMs`.
9. Migración desde `/tmp/opencode` legacy si se requiere.
10. Release notes + auditoría multi-instancia.

---

## 13. Conclusión

El proyecto salió de un plugin único sin historial a un repo privado con baseline intacto, Fase 1 de robustez, Fase 2 de streaming + 25 min + control + higiene, Fase 3 de texto + XDG + contexto + docs + CI + reportes. Los tests automáticos y pruebas forzadas verifican la mayoría de los defectos. La parte no verificable por la máquina es la escucha real; la verificación de 25 min por sink nulo se trata por separado. Nada se presenta como mejorado si no tiene evidencia.

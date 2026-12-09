# Reporte final en criollo — opencode-tts

**Fecha:** 2026-12-09
**Versión:** `1.0.0`
**Repo privado:** `carlos1290/opencode-tts`
**Carpeta local:** `~/proyectos/opencode-tts`
**Backup del plugin viejo:** `~/backups/opencode-tts-2026-12-09/index.ts`

---

## 1. Qué pasó, en palabras simples

Carlos tenía un plugin de OpenCode que leía las respuestas en voz alta. Funcionaba, pero tenía problemas escondidos: a veces no leía nada, a veces se perdía una respuesta, a veces no había audio y quedaba callado sin explicar por qué, a veces se cortaba, y las respuestas largas eran complicadas.

Se hizo un repo privado en GitHub. Primero se guardó el plugin actual **tal cual estaba**, sin cambiarle nada, como punto seguro. También se guardó una copia en `backups`. Después se mejoró por fases, con commits claros por cada avance.

Cada fase se probó con tests. No se dice que algo quedó funcionando si no se verificó. Los sonidos reales no pueden ser escuchados por la máquina; eso queda marcado como “hay que escucharlo vos”.

---

## 2. Qué se hizo, por fases

### Fase 0 — Guardar lo que había

- Se creó `carlos1290/opencode-tts`, privado.
- Se copió el plugin original tal cual.
- Se puso tag `v0.1.0-baseline`.
- Se puso `scripts/install.sh`.
- Se guardó el plan detallado.
- No se perdió el plugin original.

**Commits ejemplo:**
- `chore: import current TTS plugin as baseline`
- `chore: add repo scaffolding, plan and install script`

### Fase 1 — Arreglar lo que perdía respuestas

Se arreglaron los problemas serios:

1. Antes se marcaba una respuesta como “ya la leí” antes de saber si había algo para leer. Ahora, si no hay nada que decir o no pudo reproducirse, se libera la marca.
2. Si el mensaje no trae ID, se arma una clave segura y estable.
3. Si `paplay` falla, no queda silencio callado. Se mira el error, se escribe el motivo y se intenta con espeak.
4. Si Piper falla, se intenta espeak.
5. `spd-say`, `paplay` y Piper propios se pueden cancelar sin matar procesos ajenos.
6. No hay `spawnSync`, que frenaba todo por 2 segundos.
7. Cada WAV tiene nombre único. No se pisan dos instancias.
8. Se limpian WAV viejos, WAV huérfanos y WAV de fragmentos.
9. Una respuesta de más de 2 minutos no se descarta por vieja si es un evento en vivo.
10. No hay WAV llenando el disco.

**Tag:** `v0.2.0-fase1`

### Fase 2 — Habla por pedacitos, 25 minutos, controles

Antes se generaba todo el audio antes de empezar. Ahora:

- Se parte la respuesta en fragmentos de ~300 caracteres.
- Se corta preferentemente por oraciones.
- El primer pedacito es más corto para arrancar antes.
- Mientras suena un pedacito, se prepara el siguiente.
- Cada pedacito se sintetiza, se reproduce y se borra.
- La respuesta no queda toda en memoria ni todo el WAV en disco.
- Si un pedacito falla en Piper/Paplay, se intenta ese pedacito con espeak.
- Se registran fragmentos, primer sonido, duración de audio, tiempo total, cancelaciones y errores.

**Longitud:** la capacidad pedida es mensajes de hasta 25 minutos. `maxMinutes` protege contra exceso; el mínimo efectivo es 25; el default es 30. Para leer un mensaje largo hay que tener `limit=0`. Otro ajuste llamado `maxMinutes` no puede ponerlo por debajo de 25.

**Cola:**
- Dos sesiones no se cortan entre sí.
- Se atiende de a una respuesta por vez en cada instancia.
- `/tts-stop` corta.
- Con `sessionID`, se cancela solo esa sesión; si no, se cancela todo.
- Otras sesiones pendientes no se tocan si cancelás solo una.

**Controles:**
- `/tts-on`: encender y repetir última respuesta. Si hay sesión, dice “Voz activada.”.
- `/tts-off`: apagar; cancela; queda apagado hasta `/tts-on`.
- `/tts-stop`: cortar lo que suena.
- `/tts-status`: ver estado.

**El mute ya no depende del PID.** Reiniciar OpenCode no reactiva la voz si quedó apagada. `/tts-on` la vuelve a prender.

**Tag:** `v0.3.0-fase2`

### Fase 3 — Mejor lectura, orden, docs, CI, reportes

**Lectura más pareja:**
- Precios: `$100`, `$1.500`, `US$50`, `€20`, `ARS`, `AR$`.
- `$` se lee como pesos; `US$` como dólares; `€` como euros.
- `50%` → `50 por ciento`.
- `&` → `y`; `+` → `más`; `=` → `igual a`; `<` → `menor que`; `>` → `mayor que`.
- Tablas markdown: se leen por fila, con nombre de campo.
- Listas: no se pierden items.
- Citas: no queda el `>`.
- Paths: `src/index.ts` se lee como `index.ts`; no rompen una frase porque había una barra `/`.
- Enlaces: se lee el texto, no la URL.
- Imágenes: se saltan.
- Código inline: se salta.
- Bloques de código: por defecto se dice “Bloque de código omitido.”; se puede apagar con `announceCode=false`.
- No se inventan lecturas de código.

**Orden y estado:**
- Los archivos ya no van a `/tmp`.
- Se usa `$XDG_STATE_HOME/opencode-tts` o `~/.local/state/opencode-tts`.
- Se aceptan `TTS_STATE_DIR`, `TTS_WORK_DIR`, `XDG_STATE_HOME`.
- Candados se podan a los 7 días.
- Log se rota al pasar 1 MB, dejando `.1`.
- Se limpian flags viejos.
- Se valida que exista la voz `Alicia`; si se verifica que no está, se usa la voz default. Si no se puede verificar, no se cambia por las dudas.
- Se evita pedir todo el historial dos veces cuando `session.idle` viene después de `session.execution.succeeded`.
- **Pero** se verificó el esquema de OpenCode y no hay opción para pedir “solo el último mensaje”.

**Docs/CI:**
- README completo.
- `docs/PLAN.md`.
- `docs/CHANGELOG.md`.
- Este reporte y el reporte técnico.
- GitHub Actions corre tests + typecheck en Node 22.
- CI remoto verificado `success`; run `48362749622`.
- CI no escucha audio; no tiene Piper ni parlante.

**Tag:** `v1.0.0`

---

## 3. Cómo instalar

```bash
cd ~/proyectos/opencode-tts
npm test
npm run typecheck
./scripts/install.sh
```

Después reiniciar OpenCode.

Qué hace `install.sh`: copia `src/*.ts` a `~/.config/opencode/plugins/tts/`. No usa symlink. No pisa otros plugins. No instala Piper. No instala `paplay`. No licencia. No agrega secretos.

Si querés instalar en otra carpeta:

```bash
TTS_PLUGIN_TARGET=/otra/carpeta ./scripts/install.sh
```

---

## 4. Requisitos

- OpenCode.
- `paplay`.
- Piper + voz.
- Piper default: `~/.local/share/piper/piper/piper`.
- Voz default: `~/.local/share/piper/voices/es_ES-sharvard-medium.onnx`.
- El JSON de voz al lado del `.onnx`.
- Respaldo `spd-say` + `espeak-ng`.
- Variante `Alicia` para español, si el sistema la tiene.

---

## 5. Qué anda verificado

### Con tests automáticos

- `27` tests, `27` pasando.
- Typecheck.
- Limpieza de texto.
- Precios.
- Símbolos.
- Tablas.
- Listas.
- Paths.
- Código.
- Chunking.
- WAV.
- Duración WAV.
- Candados.
- Rollback del claim.
- Mensajes sin ID.
- Mensajes viejos en vivo.
- Poda.
- Rotación.
- Mute.
- Estado XDG.
- Cancelación.
- Unicode/truncate.
- `clean`, `truncate`, `extract`.
- `maxMinutes`, `announceCode`, `speed`, etc. (lo aplicable).

### Con pruebas reales

- Piper generó WAV válido.
- WAV no era silencio.
- `paplay` salió `0`.
- Piper + `paplay` leyó una frase corta.
- `firstAudioMs` ~700-950 ms en prueba corta.
- `chunksPlayed=1`, duración ~2 s.
- `opencode run --standalone` con respuesta `Hola`.
- `paplay` forzado a fallar → `spd-say` fue llamado.
- `paplay` fallido se registra con código `1`.
- `/tts-stop` canceló un mensaje largo; `stopMs=1`; quedó `cancelado`.
- Plugin carga con imports relativos.
- `opencode plugin list` lista `tts`.
- Voz `Alicia` encontrada en `spd-say -L`.
- Sink nulo `tts_test` creado para probar 25 min.
- `pactl` con PulseAudio/PipeWire disponible.

### Fuerza restante

- `/tts-stop`, `/tts-on`, `/tts-off`, `/tts-status` requieren reiniciar OpenCode para verlos en la sesión actual.
- Escucha real con tus parlantes.
- Confirmar que no hay otra instancia reproduciendo a la vez.
- Confirmar tu `options` en OpenCode, si pusiste `limit`, `maxMinutes`, `announceCode`, etc.

---

## 6. Prueba de 25 minutos

Se armó un mensaje sintético de ~28.000 caracteres. Se mandó a una respuesta assistant. Se reproduce en un sink nulo llamado `tts_test`, no por tus parlantes. Se revisa la duración real y los logs.

El test empieza con `maxMinutes=30`, `speed=1.25`, `limit=0`. Si no hay errores y el log dice duración `totalDurationSec`, `chunksPlayed`, `firstAudioMs`, etc., hay que comparar `totalDurationSec` contra `25:00`.

**Resultado:** **Prueba acelerada verificada:** el mismo mensaje sintético de ~27.999 caracteres, con Piper real, `speed=1.25`, `maxMinutes=30`, se partió en **96 fragmentos**. Se midieron los WAV reales: **1.741,03 segundos = 29 minutos 1 segundo**. `chunksPlayed=96`, `ok=true`, `cancelled=false`. Como `29m1s` es menor que el techo `maxMinutes=30`, no se recortó; como es más que 25 minutos, se pasa la marca pedida. En la máquina tardó ~3 minutos 56 segundos sintetizando; en esta verificación `paplay` no esperó la reproducción. `firstAudioMs` medido con `paplay` acelerado fue 1.233 ms, pero **no es medición de sonido acústico**.

**No verificado acá:** test real-time de 25 minutos escuchando inicio/medio/final, medición de huecos, salida en tus parlantes, ni stop a los 5/15/24 minutos. `paplay` real se verificó aparte con respuesta corta; `/tts-stop` se verificó aparte. Un intento previo de test real-time en sink nulo no llegó a `listo`; no se cuenta como pasado.

### Qué verificar vos

1. Prender `/tts-status`.
2. Mandar una respuesta larga.
3. Escuchar inicio, medio y final.
4. Apretar `/tts-stop`, ver que corte rápido.
5. Confirmar que otra sesión no se corta si cancelás una sola.

---

## 7. Lo que no quedó funcional o tiene límites

No hay que vender humo. Estas cosas quedan claras:

1. **No se puede decir que la máquina escuchó el audio.** Se verificó síntesis, `paplay`, sink, no silencio y logs. El sonido en tus parlantes todavía se tiene que escuchar.
2. **25 minutos depende del hardware.** Si Piper no sintetiza lo suficientemente rápido, pueden aparecer silencios entre pedacitos. El plugin prepara el siguiente, pero no puede hacer Piper más rápido.
3. **No hay pausa/reanudación.** `/tts-stop` corta; `/tts-on` reinicia la última respuesta; no reanuda por minuto 12.
4. **No se garantiza sincronización entre procesos.** No se pisan WAV ni se duplica el mismo mensaje por claims, pero dos instancias pueden sonar a la vez. La cola es por instancia, no un lock global en disco.
5. **No se lee todo lo que uno ve en pantalla.** Si la respuesta es puro link, imagen, código inline, o código en bloque con `announceCode=false`, no hay mucho para leer. Los bloques de código no se leen línea por línea. No lee tool outputs ni adjuntos.
6. **Si `announceCode=true`, dice que hubo código; no lo lee.**
7. **No hay detección automática de idioma.** Está pensado para español; la voz y `lang` se configuran.
8. **No lee todo el historial intermedio.** Se lee el último mensaje del asistente con texto. Mensajes intermedios con herramientas no se leen salvo que formen parte del mensaje final. 
9. **`limit`.** El plugin puede recortar si `limit` está activo. `limit=0` es lo correcto para 25 min. `maxMinutes` no rompe un recorte `limit`.
10. **`maxMinutes`.** No trunca tu respuesta; es un techo de audio. Si la respuesta genera más de `maxMinutes`, el resto no se reproduce. El mínimo efectivo es 25; no se puede poner `maxMinutes=5`.
11. **Moneda.** `$` se lee como pesos por defecto. Si `$` es dólares, usá `US$`, `U$S`, `USD`. `€` no infiere país.
12. **Cancelación de espeak.** Piper kill propio. Speech-dispatcher no permite cancelar selectivamente un mensaje; `-C` cancela todo si se cancela todo, `-S` se intenta por sesión, pero no es una garantía acústica por mensaje. Con Piper, no se llama `-C`.
13. **No se puede pedir “solo último” a OpenCode.** Se revisó el esquema; no hay `limit`. Se evita una segunda consulta en `session.idle`, pero no se reduce el payload que ya llega en `session.execution.succeeded`.
14. **Mensajes viejos.** Eventos en vivo no se rechazan por edad. Eso no significa releer todo el historial viejo.
15. **Candados.** Una respuesta que no pudo reproducirse se libera; si quedó un candado viejo, `/tts-on` fuerza, poda por 7 días, o se puede borrar `tts-spoken`.
16. **Log.** `tts-debug.log` rota a `.1`, pero no hay `journalctl`. 
17. **CI.** Está agregado, pero no se consultó una ejecución verde en GitHub; se corrió local.
18. **OpenCode run.** `opencode run` puede terminar al `session.idle`, cortando audio. La prueba completa usa proceso persistente. Reiniciá OpenCode para usarlo normal.
19. **Código.** El motor no está separado todavía en `src/engines.ts`. Funciona, pero `src/index.ts` es largo.
20. **`opencode-tts`** no tiene licencia, porque no la pediste.
21. **No hay GUI.** Comandos, logs, `/tts-status`.
22. **No hay soporte Windows/macOS.** Requiere `paplay`, `spd-say`, Piper en Linux.
23. **No hay cloud.** Todo local.

---

## 8. Qué hacer si no se escucha nada

```bash
opencode plugin list
command -v paplay spd-say
pactl info
pactl list short sinks
```

Revisar log:

```bash
tail -n 100 ~/.local/state/opencode-tts/tts-debug.log
```

Revisar Piper:

```bash
ls -l ~/.local/share/piper/piper/piper
ls -l ~/.local/share/piper/voices/es_ES-sharvard-medium.onnx
ls -l ~/.local/share/piper/voices/es_ES-sharvard-medium.onnx.json
```

Revisar voz:

```bash
spd-say -L | grep -i Alicia
spd-say -o espeak-ng -l es -y Alicia "prueba"
```

Si hay WAV de prueba:

```bash
paplay ruta/prueba.wav
```

### Si una respuesta no se lee

- ¿Está `/tts-off`? Hacé `/tts-on`.
- ¿La respuesta es solo código/links? Puede no tener texto legible.
- ¿Hay `limit=1` o poco límite? Usá `limit=0`.
- ¿Está muteada por otra instancia? El mute es un archivo compartido; `/tts-on`.
- ¿Se pisa con otra respuesta? `/tts-stop`, esperar, reintentar.
- ¿Sale `paplay falló`? Revisar sink, volumen, dispositivo, permisos.
- ¿Sale `piper falló`? Revisar binario, voz `.onnx`, `.json`, CPU/memoria.
- ¿Sale `spd-say falló`? Revisar speech-dispatcher y `Alicia`; se intenta voz default si se verificó ausente.
- ¿No relee? `/tts-on`, o revisar claim. El mismo mensaje no debe releerse automáticamente dos veces.

### Si se corta

- `/tts-stop` cancela.
- `/tts-on` reinicia, no reanuda.
- Ver `/tts-status`.
- Buscar `cancelado`, `paplay falló`, `piper falló`, `techo maxMinutes`.

---

## 9. Volver atrás

```bash
cd ~/proyectos/opencode-tts
git checkout v0.1.0-baseline
./scripts/install.sh
```

o restaurar `~/backups/opencode-tts-2026-12-09/index.ts`. Reiniciar OpenCode.

---

## 10. Reportes

- **Técnico:** `docs/REPORTE-TECNICO.md`.
- **Criollo:** `docs/REPORTE-CRIOLLO.md`.
- **Plan:** `docs/PLAN.md`.
- **Cambios:** `docs/CHANGELOG.md`.
- **Repo:** `https://github.com/carlos1290/opencode-tts` (privado).

**Conclusión:** lo principal quedó hecho, testeado y versionado. Lo que no se pudo verificar no se dice como verificado. La prueba pendiente importante es escuchar; la otra es el resultado numérico completo del test de 25 minutos. Lo demás tiene tests, logs y verificación técnica, pero no reemplaza la escucha real.

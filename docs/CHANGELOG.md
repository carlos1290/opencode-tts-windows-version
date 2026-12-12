# Changelog

## v1.2.0 — versión Windows

- **Soporte nativo de Windows**: respaldo con SAPI (`System.Speech`) sin instalar dependencias.
- **Piper para Windows**: `piper.exe` en `%LOCALAPPDATA%\piper`, con `scripts/install-piper.ps1` para descargar binario y voz es-ES.
- **Reproducción WAV**: PowerShell + `System.Media.SoundPlayer` reemplaza a `paplay`.
- **Estado**: `%LOCALAPPDATA%\opencode-tts` en Windows; se mantienen `TTS_STATE_DIR`, `TTS_WORK_DIR` y XDG.
- **Procesos**: validación de PID vía `Get-CimInstance Win32_Process` en Windows (equivalente a `/proc`).
- **Cancelación**: mata el PowerShell registrado; `/tts-stop` y `/tts-off` siguen funcionando entre instancias.
- **Compatibilidad**: el modo Linux (Piper + `spd-say`) se conserva.
- **Instalación**: `scripts/install.ps1` para Windows.
- **Tests**: cobertura de helpers PowerShell, rutas Piper y `stateDir` en Windows.
- Versión `1.2.0`.

## v1.1.0 — reparación de voces simultáneas, inglés e intermedios

- **Una sola voz**: lock global `tts-audio.lock` con heartbeat, publicación atómica por hard link y guardián de recuperación. Serializa todas las instancias; si una pierde el lock, corta su lectura local.
- **Solo respuesta final**: `finalOnly` default true; descarta `finish: tool-calls`, mensajes con tools sin finish y mensajes todavía en streaming. No retrocede a una respuesta final vieja.
- **Sesión activa**: `/tts-on` fija la sesión; la lectura automática solo atiende esa sesión. `sessionFilter: "*"` permite todas; `sessionFilter: "<id>"` fija una.
- **Idioma**: `languageFilter: "es"` default; heurística conservadora descarta inglés claro. No traduce. `"any"` permite todo.
- **Stop real**: marcador de cancelación compartido + chequeo por fragmento antes de sintetizar y antes de reproducir; `/tts-stop` y `/tts-off` cortan otras instancias. Un mensaje terminado antes del stop no se lee después; `/tts-on` fuerza.
- **PID seguros**: registro de procesos Piper/Paplay/spd-say con validación por `/proc/<pid>/cmdline`; no mata PIDs reciclados ni procesos ajenos.
- **Mute**: `/tts-off` persiste; `/tts-on` limpia mute y sesión. Al descargar el plugin no se escribe cancelación compartida.
- **Logs**: instancia/PID/sesión en cada lectura; estado con `audioLease`, `sessionFilter`, `cancel` y `languageFilter`.
- **Techo de 25 minutos**: se corrigió el caso en que el último fragmento llegaba justo al techo y el siguiente `await` quedaba indefinido.
- **Tests**: 52 tests (nuevos: control, audio-lock, process-registry, language, finalOnly/extractLastAssistant). Regresión simulada de 25 min: 302 fragmentos, corta en 1500 s.
- **Limpieza**: se eliminó el fallback roto cuando Piper fallaba en el primer fragmento (ahora usa espeak-ng para el resto).
- Versión `1.1.0`.

## v1.0.0 (cerrado)

### Fase 0
- Import baseline del plugin actual.
- Repo privado `carlos1290/opencode-tts`.
- `scripts/install.sh`, `docs/PLAN.md`.
- Tag `v0.1.0-baseline`.

### Fase 1 — Robustez
- Layout modular inicial + `node --test` + typecheck.
- Candado por mensaje atómico sha256; fallback key sin `id`; rollback si no hay contenido o no reproduce.
- `say()` devuelve resultado; `claim` y `lastSpoken` se liberan si falla.
- `paplay`: salida `stderr`, código, error, cancelación por señal, fallback espeak.
- Piper: `stdin` protegido, errores, respaldo.
- Cancelación solo procesos propios; `spd-say -C/-S` condicional y async; no `spawnSync`.
- WAV único PID + timestamp + counter; cleanup; poda WAV >1h.
- Eventos en vivo no se descartan por `MAX_AGE_MS`.
- Tags `v0.2.0-fase1`.

### Fase 2 — 25 minutos y experiencia
- `chunk()` por oraciones, ~300 caracteres, primer fragmento más corto.
- Cola serializada; sesiones no se cortan entre sí; cancelación global o por sesión.
- Streaming Piper por fragmento; prefetch N+1; WAV por fragmento; stop.
- `maxMinutes`, mínimo efectivo 25, default 30.
- Duración WAV real; métricas `firstAudioMs`, `chunksPlayed`, `totalDurationSec`, `elapsedMs`.
- Fallback espeak por fragmento con `spd-say -w`.
- Mute persistente sin PID; `/tts-status`; limpieza flags viejos.
- Poda locks >7d; rotación log 1 MB; validación voz `Alicia`.
- Tags `v0.3.0-fase2`.

### Fase 3 — Calidad, ingeniería, reportes
- `clean()`: moneda, símbolos, tablas, listas, citas, paths, código `announceCode`.
- Estado XDG; `TTS_STATE_DIR`, `TTS_WORK_DIR`, `XDG_STATE_HOME`.
- Evitar doble `session.context` en `session.idle` tras `session.execution.succeeded`; verificado schema sin `limit`.
- README completo; docs; CI; reporte técnico; reporte criollo.
- Tag `v1.0.0`.

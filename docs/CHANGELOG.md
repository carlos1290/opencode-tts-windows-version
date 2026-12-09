# Changelog

## v1.0.0 (pendiente cierre)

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

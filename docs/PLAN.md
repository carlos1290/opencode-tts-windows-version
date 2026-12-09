# Plan detallado — Plugin TTS de OpenCode

## Objetivo

Pasar el plugin actual (`~/.config/opencode/plugins/tts/index.ts`, 294 líneas, un solo archivo, sin tests ni historial) a un repositorio privado de GitHub con historia descriptiva, aplicar las mejoras en fases verificables y cerrar con un reporte final en dos versiones (técnica y en criollo). La voz que usa el usuario a diario no debe romperse en ningún momento.

## Requisitos confirmados

- Repo privado `carlos1290/opencode-tts`, local en `~/proyectos/opencode-tts/`.
- Instalación por `scripts/install.sh` (copia, sin symlink).
- Sin licencia por ahora.
- Commits descriptivos por fase y por avance.
- **Leer respuestas de hasta 25 minutos de audio** (~25.000–30.000 caracteres a x1.25, a validar midiendo el WAV real).
- **Reporte final completo en dos versiones:** técnica/específica y simple/en criollo, incluyendo lo que quedó funcional y lo que no.

## Estado de partida (verificado)

- Plugin único: `/home/admincarlos/.config/opencode/plugins/tts/index.ts`
- Motor: Piper (`~/.local/share/piper/...`) con respaldo `spd-say` (espeak-ng).
- Config actual: velocidad x1.25, lectura completa, sin mute activo.
- OpenCode v2.0.32; Node v22.23.4; npm 10.9.9. No hay Bun ni TypeScript instalados globalmente.
- `gh` autenticado como `carlos1290` con scope `repo` → puede crear repos privados.
- El plugin no es un repo git. No hay package.json ni tests.

## Arquitectura propuesta del repo

```
~/proyectos/opencode-tts/
├── src/
│   ├── index.ts          # entrada del plugin (lo que carga OpenCode)
│   ├── text.ts           # clean(), truncate(), extract(), chunk()
│   ├── state.ts          # claim(), mute, poda de candados, métricas
│   └── engines.ts        # piper, paplay, espeak, cancel, cola de reproducción
├── tests/
│   ├── text.test.ts
│   ├── state.test.ts
│   └── engines.test.ts
├── scripts/
│   ├── install.sh        # copia el plugin a la config de OpenCode
│   └── smoke.sh          # prueba de humo con opencode run
├── docs/
│   ├── PLAN.md           # este documento
│   ├── REPORTE-TECNICO.md
│   └── REPORTE-CRIOLLO.md
├── README.md
├── package.json
├── tsconfig.json
├── .gitignore
└── .github/workflows/ci.yml
```

**Riesgo a validar primero:** si el loader de OpenCode v2 soporta imports relativos entre archivos del plugin. Si no, se agrega un paso de bundle (esbuild) que genere un `index.js` único para instalar. Esta validación es el primer paso de la Fase 1 y puede cambiar el layout.

## Convenciones de trabajo

- **Commits:** Conventional Commits (`fix(tts):`, `feat(tts):`, `refactor:`, `test:`, `docs:`, `chore:`), en imperativo, con cuerpo que explique el porqué cuando haga falta.
- **Un commit = un cambio lógico**, que compila y pasa tests.
- **Tags por fase:** `v0.1.0-baseline`, `v0.2.0-fase1`, `v0.3.0-fase2`, `v1.0.0`.
- **Rama:** commits directos a `main` (repo personal, sin PRs); si una fase se complica, rama `fase-N` y merge `--no-ff`.
- **Nada de secretos** en el repo (el plugin no los tiene; `.gitignore` cubre logs, WAV y `node_modules`).

## Fase 0 — Repositorio y línea base

**Sin cambios de código.** Solo preservar lo que hoy funciona.

1. Backup del plugin vivo en `~/backups/opencode-tts-2026-12-09/`.
2. Crear `~/proyectos/opencode-tts/` con README, `.gitignore`, `docs/PLAN.md`.
3. Copiar `index.ts` **tal cual** a `src/index.ts` (sin reformatear, para que el primer diff sea cero).
4. `git init`, commit inicial:
   `chore: import current TTS plugin as baseline`
5. Crear repo privado y pushear:
   `gh repo create carlos1290/opencode-tts --private --source . --remote origin --push`
6. Tag `v0.1.0-baseline`.
7. Crear `scripts/install.sh` y documentarlo en el README.

**Verificación:** `gh repo view` muestra el repo privado; `opencode plugin list` sigue listando `tts`; la voz funciona igual que antes.

## Fase 1 — Robustez (bugs P0)

Objetivo: que nunca se pierda una respuesta por un fallo silencioso.

1. **Harness de tests + layout modular.**
   `package.json` con `node --test` (Node 22 ejecuta `.ts` nativo), `tsconfig.json`, extracción de `text.ts` y `state.ts`. Variable `TTS_WORK_DIR` para aislar pruebas y permitir varias instancias.
   Commit: `build: add test harness and isolate runtime files`
2. **Candado con rollback.**
   Reclamar recién cuando hay texto para hablar; liberar si `clean()` da vacío o si falla la reproducción; manejar `message.id` ausente.
   Commit: `fix(state): release message claim when nothing is spoken`
3. **Fallos de `paplay` visibles.**
   Capturar `stderr` y código de salida; fallback a espeak; no borrar el WAV antes de tiempo.
   Commit: `fix(audio): surface paplay failures and fall back to espeak-ng`
4. **Cancelación quirúrgica.**
   Matar solo procesos propios; `spd-say -C` únicamente si hay espeak activo y de forma asíncrona (hoy bloquea hasta 2 s en cada respuesta).
   Commit: `fix(cancel): stop only plugin processes without blocking`
5. **WAV únicos y limpieza.**
   Nombre con PID + timestamp + random; borrar WAV huérfanos al arrancar.
   Commit: `fix(audio): use unique WAV files per instance and clean orphans`
6. **Edad solo para historial.**
   Los eventos en vivo no deben descartarse por `MAX_AGE_MS`; aplicar el filtro solo al sincronizar historial viejo.
   Commit: `fix(events): read live responses regardless of age`

**Verificación:** `node --test` verde; prueba con `paplay` falso que falla → se oye espeak; dos instancias simultáneas → WAV distintos; respuesta de solo código → no queda “quemada”; tag `v0.2.0-fase1`.

## Fase 2 — Experiencia de uso y mensajes de hasta 25 minutos

1. **Lectura por oraciones en streaming + cola acotada.**
   Trocear en fragmentos de ~300 caracteres respetando oraciones. Un worker sintetiza el fragmento siguiente mientras suena el actual (buffer de 1–2), así no hay silencios entre fragmentos. Cada WAV se borra apenas termina de sonar. Stop inmediato y cancelación por sesión para que dos sesiones no se corten.
   - **Meta de capacidad:** una respuesta que genere **25 minutos de audio** debe leerse completa, sin truncar y sin acumular todos los WAV en disco.
   - **Cálculo de referencia:** a x1.25, 25 minutos ≈ 4.700–5.200 palabras ≈ 26.000–29.000 caracteres. La cifra final se valida midiendo la duración real de los WAV generados, no estimando.
   - **Config:** `maxMinutes` (default 30) como techo de seguridad; nunca por debajo de 25. El viejo `limit` de caracteres queda en 0 (sin límite) para este caso.
   Commit: `feat(speech): stream long responses sentence by sentence`
2. **Mute persistente + `/tts-status`.**
   Flag estable (sin PID) que sobreviva reinicios; `/tts-on` lo borra; `/tts-status` informa motor, velocidad, estado y si hay audio en curso.
   Commit: `feat(config): persist mute state and add /tts-status`
3. **Higiene de estado.**
   Poda de candados > 7 días, rotación del log, validación de la voz `Alicia` con degradación a la default.
   Commit: `chore(state): prune locks, rotate logs and validate espeak voice`

**Verificación:**
- Respuesta de 5.000 caracteres: primer audio en < 2 s.
- Respuesta sintética de ~25 minutos: se genera y reproduce completa; suma de duración de fragmentos ≥ 25:00; stop responde en < 500 ms.
- Sin huecos audibles entre fragmentos (medir separación entre WAV).
- `/tts-off` + reinicio sigue en silencio; dos sesiones simultáneas no se interrumpen; tag `v0.3.0-fase2`.

**Nota sobre la prueba de 25 minutos:** la reproducción real dura 25 minutos. Se hace en un sink nulo de PulseAudio/PipeWire en segundo plano mientras se trabaja en lo demás, y se valida la duración con `ffprobe`/`soxi`. Además se hace una escucha manual de varios tramos (inicio, medio y final) en el sink real.

## Fase 3 — Calidad, ingeniería y reporte final

1. **`clean()` menos destructivo.** Moneda y símbolos (`$ % € & + =`), tablas y listas legibles, rutas inline sin romper la frase.
   Commit: `fix(text): keep currency, tables and inline paths speakable`
2. **Estado en XDG.** Mover locks/mute/log de `/tmp` a `$XDG_STATE_HOME/opencode-tts` (fallback `~/.local/state`).
   Commit: `refactor(state): move runtime files to XDG state dir`
3. **Menos carga por turno.** Traer solo el último mensaje del asistente en vez del historial completo.
   Commit: `perf(context): fetch only the latest assistant message`
4. **Documentación y CI.** README con instalación, configuración, troubleshooting y changelog; GitHub Actions con tests + typecheck.
   Commits: `docs: add install, config and troubleshooting guide` + `ci: run tests and typecheck on push`
5. **Reporte final en dos versiones.** Se escribe al terminar todo, contrastado contra tests, logs y métricas reales:
   - `docs/REPORTE-TECNICO.md`: objetivo, arquitectura final, archivo por archivo, tabla de fases/commits/tags, decisiones y por qué, tests ejecutados con resultados y métricas (latencia del primer audio, duración del audio de 25 min, huecos entre fragmentos, tiempo de stop), requisitos cubiertos, **lo que quedó funcional**, **lo que no quedó funcional o quedó limitado**, riesgos, deuda técnica y próximos pasos.
   - `docs/REPORTE-CRIOLLO.md`: misma información pero sin jerga, en criollo y completa: qué se hizo, cómo se instala y usa, qué anda, qué no anda, qué hacer si falla y qué se puede mejorar más adelante.
   - Ambos enlazados desde el README, con fecha, versión y tags.
   Commit: `docs: add final technical and plain-language reports`
6. Tag `v1.0.0`.

## Verificación transversal

- `node --test` y `npx tsc --noEmit` en cada fase.
- Prueba de humo con `TTS_WORK_DIR` aislado y `opencode run "decí una frase de prueba"`: revisar log, WAV generado y que `paplay` salga 0.
- Prueba de respuesta larga (25 min) según lo descrito en Fase 2.
- Escucha manual del usuario al final de cada fase (el audio real no se puede automatizar).
- Confirmar que el plugin vivo carga: `opencode plugin list` y log `[tts] activo`.
- Tras instalar una fase, reiniciar OpenCode para recargar el plugin (no se puede reiniciar la sesión actual desde adentro).

## Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| El loader no soporta imports relativos | Validar en 1.1; si falla, bundle con esbuild a un solo archivo |
| Reiniciar OpenCode corta la sesión de trabajo | Probar con `opencode run` en proceso aparte y `TTS_WORK_DIR` aislado |
| No se puede verificar el audio automáticamente | Chequear exit code + RMS del WAV; escucha manual del usuario |
| `node --test` con `.ts` falle en Node 22.23 | Fallback: `tsx` o compilar con `tsc` antes de testear |
| Huecos entre fragmentos en respuestas largas | Pipeline con buffer de 1–2 y medición de separación; ajustar tamaño de fragmento |
| La prueba de 25 min demora mucho | Sink nulo en segundo plano + validación de duración con `ffprobe`/`soxi` |
| Disco lleno por WAV de respuestas largas | Borrado por fragmento + techo `maxMinutes` + limpieza al arrancar |
| Pérdida del plugin actual | Backup en Fase 0 + tag `v0.1.0-baseline` |

## Decisiones confirmadas (2026-12-09)

- **Repo:** `carlos1290/opencode-tts`, privado.
- **Instalación:** `scripts/install.sh` que copia los archivos a `~/.config/opencode/plugins/tts/`. Sin symlink.
- **Licencia:** sin licencia por ahora.
- **Ubicación local:** `~/proyectos/opencode-tts/`.
- **Capacidad:** leer respuestas de hasta 25 minutos de audio.
- **Cierre:** reporte final técnico + reporte en criollo, ambos completos.

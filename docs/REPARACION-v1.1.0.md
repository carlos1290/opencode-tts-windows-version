# Reparación v1.1.0 — voces simultáneas, inglés e intermedios

## Resumen técnico

La v1.0.0 tenía cuatro fallas que se combinaban:

1. Cada instancia cargada del plugin tenía su propia cola y su propio suscriptor de eventos. Si OpenCode cargaba el plugin varias veces, varias instancias podían hablar a la vez.
2. Los eventos de todas las sesiones se atendían sin filtro. Una sesión en segundo plano podía disparar lectura.
3. `extract()` aceptaba cualquier parte `text` del asistente, incluida narración intermedia antes de una tool. No existía `finalOnly`.
4. `muted` se revisaba al inicio de `speakLast`, pero no por fragmento. `/tts-stop` y `/tts-off` cancelaban solo la instancia que ejecutaba el comando. Otra instancia podía seguir sintetizando o reproduciendo.

El inglés no se traducía: Piper usaba la voz española para leer texto inglés. `lang: "es"` solo afecta al respaldo espeak, no a Piper.

## Cambios

- **Lock global de audio** (`src/audio-lock.ts`): archivo `tts-audio.lock` con dueño, PID y heartbeat. La publicación usa hard link atómico; la recuperación de un lock vencido se serializa con un directorio guardián para que dos instancias no se pisen. Solo una instancia reproduce. Si el dueño muere, el lock se recupera; si una instancia lo pierde, corta su audio local.
- **Sesión activa** (`src/control.ts`): `/tts-on` guarda `tts-active-session`. Los eventos de otras sesiones se ignoran. `sessionFilter: "*"` permite todas; un `sessionID` fija una.
- **Solo final** (`src/text.ts`): `finalOnly` default true. Se descartan mensajes con `finish: "tool-calls"`, mensajes sin finish con tools y mensajes en streaming. `extractLastAssistant()` no retrocede a una respuesta vieja si la última es intermedia o vacía.
- **Idioma** (`src/language.ts`): `languageFilter: "es"` default. Heurística conservadora de palabras y acentos; descarta inglés claro. No traduce.
- **Cancelación compartida** (`src/control.ts`): `/tts-stop` y `/tts-off` escriben `tts-cancel.json`. Cada fragmento revisa mute y cancelación antes de sintetizar y antes de reproducir. Si había un mensaje terminado esperando turno, no se lee después del stop; `/tts-on` lo fuerza.
- **Registro de procesos** (`src/process-registry.ts`): se registran PIDs de Piper, Paplay y spd-say con un needle. Para matar, se valida `/proc/<pid>/cmdline`; un PID reciclado no se toca.
- **Mute y `/tts-off`**: `/tts-off` apaga, cancela y borra la sesión activa. `/tts-on` limpia mute, fija la sesión y repite la última respuesta final.
- **Fallback Piper**: si Piper falla en un fragmento, el resto de esa respuesta usa espeak-ng. Se corrigió el caso en que el prefetch quedaba indefinido.
- **Logs**: instancia, PID y sesión en cada lectura; `/tts-status` muestra lock, cancelación, filtro y sesión.

## Pruebas

- `npm test`: 52 tests, 0 fallas.
- `npm run typecheck`: OK.
- Tests nuevos para lock de audio (incluye guardián de recuperación), cancelación compartida, sesión activa, filtro de idioma, `finalOnly`, `extractLastAssistant` y registro de procesos.
- **Prueba de concurrencia real**: 8 procesos compitiendo por el lock durante 2,5 s, con un lock vencido inicial. Entre 56 y 96 lecturas según la ronda, máximo 1 dueño a la vez, 0 superposiciones.
- **Prueba de stop entre instancias**: una instancia hablando con `spd-say` simulado; otra ejecuta `/tts-off`; el audio se cortó en ~358 ms.
- **Regresión de 25 minutos simulada**: 68.905 caracteres, 302 fragmentos; con WAV de 10 s por fragmento se reprodujeron 150 fragmentos y se cortó exactamente en 1500 s. No es una escucha real de 25 minutos, pero valida el recorrido completo, el techo y el caso de borde del último fragmento.
- **No se ejecutó una escucha real de 25 minutos** en esta reparación. La prueba de v1.0.0 sigue siendo la referencia de audio real; el cambio de esta versión no altera `chunk()`, `maxMinutes` ni la duración real de los WAV.

## Qué funciona

- Varias instancias cargadas ya no hablan a la vez.
- La lectura automática queda limitada a la sesión de `/tts-on`.
- No se lee narración intermedia con tools.
- Inglés claro se omite por defecto.
- `/tts-stop` y `/tts-off` cortan otras instancias y matan solo procesos propios.
- Mute y sesión activa sobreviven reinicios.
- El recorrido de 25 minutos queda validado con 150 fragmentos de 10 s simulados; el techo corta sin quedar colgado.

## Qué no funciona / límites

- **No hay traducción inglés → español.** El inglés se omite o se lee con voz española si `languageFilter: "any"`.
- La detección de idioma es una heurística. Texto muy corto, mixto o técnico puede quedar mal clasificado.
- Una sesión activa global: si usás varias ventanas, la última `/tts-on` gana.
- Si una instancia vieja del plugin sigue cargada, hay que reiniciar OpenCode para descargarla.
- El lock global serializa; una respuesta larga hace esperar a la siguiente. Es intencional para evitar superposición.
- En sistemas sin `/proc` no se valida el PID; Linux es el objetivo.

## Uso

```bash
cd ~/proyectos/opencode-tts
./scripts/install.sh
```

Reiniciar OpenCode. La voz sigue apagada si existe `tts-muted`. En la sesión que quieras escuchar:

```text
/tts-on
```

Para volver a apagar:

```text
/tts-off
```

## Rollback

```bash
cd ~/proyectos/opencode-tts
git checkout v1.0.0
./scripts/install.sh
```

Reiniciar OpenCode.

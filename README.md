# opencode-tts

Plugin de OpenCode que lee en voz alta cada respuesta del asistente.

Motor principal: Piper (neuronal, local), con respaldo espeak-ng vía `spd-say`.
Detalles del plan y las fases en `docs/PLAN.md`.

## Instalación

```bash
./scripts/install.sh
```

Copia `src/*.ts` a `~/.config/opencode/plugins/tts/`. Reiniciá OpenCode después.

Destino alternativo:

```bash
TTS_PLUGIN_TARGET=/otra/carpeta ./scripts/install.sh
```

## Comandos

- `/tts-on` — encender y repetir la última respuesta
- `/tts-off` — apagar la voz (persistente hasta `/tts-on`)
- `/tts-stop` — cortar la lectura actual
- `/tts-status` — estado, cola y última lectura

// Plugin de OpenCode: lee en voz alta cada respuesta del asistente.
// Motor principal: Piper TTS (neuronal local) con respaldo espeak-ng vía spd-say.
import { Plugin } from "@opencode/plugin"
import { spawn, spawnSync, type ChildProcess } from "node:child_process"
import { appendFileSync, existsSync, writeFileSync, mkdirSync, unlinkSync } from "node:fs"
import { homedir } from "node:os"

// No leer mensajes viejos (p. ej. historial sincronizado al abrir una sesión antigua)
const MAX_AGE_MS = 2 * 60_000

// Depuración y archivos de trabajo
const WORK_DIR = "/tmp/opencode"
const DEBUG_FILE = `${WORK_DIR}/tts-debug.log`
const LOCK_DIR = `${WORK_DIR}/tts-spoken`
const debug = (message: string) => {
  try {
    appendFileSync(DEBUG_FILE, `${new Date().toISOString()} ${message}\n`)
  } catch {
    // sin permiso de escritura; seguir sin depuración
  }
}

export default Plugin.define({
  id: "tts",
  async setup(ctx) {
    const options = (ctx.options ?? {}) as {
      engine?: string
      speed?: number
      piperBin?: string
      piperVoice?: string
      lang?: string
      voice?: string
      module?: string
      rate?: number
      limit?: number
    }
    const limit = options.limit ?? 0 // 0 = sin límite: leer la respuesta completa

    // --- Motor Piper (neuronal local) ---------------------------------------
    const piperBin = options.piperBin ?? `${homedir()}/.local/share/piper/piper/piper`
    const piperVoice =
      options.piperVoice ?? `${homedir()}/.local/share/piper/voices/es_ES-sharvard-medium.onnx`
    const speed = Math.min(Math.max(options.speed ?? 1.25, 0.5), 3)
    const lengthScale = Math.min(Math.max(1 / speed, 0.33), 2)

    // --- Motor de respaldo: espeak-ng vía spd-say ---------------------------
    const lang = options.lang ?? "es"
    const voice = options.voice ?? "Alicia"
    const module = options.module ?? "espeak-ng"
    const rate = options.rate ?? 0

    // ¿Hay Piper disponible? Si falta algo, respaldo automático para toda la sesión.
    let engine = options.engine ?? "piper"
    if (engine === "piper" && !(existsSync(piperBin) && existsSync(piperVoice))) {
      debug(`piper o la voz no están en ${piperBin} / ${piperVoice}; uso espeak-ng`)
      engine = "espeak"
    }

    const log = (...args: unknown[]) => {
      console.log("[tts]", ...args)
      debug(typeof args[0] === "string" ? args.join(" ") : JSON.stringify(args))
    }

    // --- Control del habla ----------------------------------------------------
    let espeakProc: ChildProcess | undefined
    let piperProc: ChildProcess | undefined
    let playerProc: ChildProcess | undefined
    let utterance = 0

    // Cancela cualquier lectura en curso o en cola (cualquier motor).
    function cancel() {
      piperProc?.kill()
      playerProc?.kill()
      espeakProc?.kill()
      piperProc = undefined
      playerProc = undefined
      espeakProc = undefined
      try {
        spawnSync("spd-say", ["-C"], { stdio: "ignore", timeout: 2000 })
      } catch {
        // speech-dispatcher quizá no esté corriendo; nada que cancelar
      }
    }

    // Respaldo: espeak-ng con spd-say.
    function speakEspeak(text: string) {
      const args = ["-o", module, "-l", lang, "-y", voice]
      if (rate !== 0) args.push("-r", String(rate))
      args.push(text)
      espeakProc = spawn("spd-say", args, { stdio: "ignore" })
      espeakProc.on("error", (error) => debug(`spd-say: ${error.message}`))
      log(`hablando con espeak-ng (${text.length} caracteres)`)
    }

    // Motor principal: Piper sintetiza a WAV y paplay reproduce.
    function say(text: string) {
      cancel()
      if (engine !== "piper") {
        speakEspeak(text)
        return
      }
      const wav = `${WORK_DIR}/tts-${++utterance}.wav`
      const child = spawn(
        piperBin,
        ["-m", piperVoice, "--length_scale", String(lengthScale), "--sentence_silence", "0.15", "-f", wav, "-q"],
        { stdio: ["pipe", "ignore", "ignore"] },
      )
      piperProc = child
      child.stdin.write(text)
      child.stdin.end()
      child.on("error", (error) => {
        debug(`piper no disponible (${error.message}); uso espeak-ng`)
        speakEspeak(text)
      })
      child.on("exit", (code, signal) => {
        if (signal) return // cancelado a propósito; no hablar
        if (code !== 0) {
          debug(`piper falló (código ${code}); uso espeak-ng`)
          speakEspeak(text)
          return
        }
        const player = spawn("paplay", [wav], { stdio: "ignore" })
        playerProc = player
        player.on("error", (error) => {
          debug(`paplay no disponible (${error.message}); uso espeak-ng`)
          speakEspeak(text)
        })
        player.on("exit", () => {
          try {
            unlinkSync(wav)
          } catch {
            // ya no existe
          }
        })
      })
      log(`hablando con piper (${text.length} caracteres, velocidad x${speed})`)
    }

    // --- Limpieza del texto para que sea agradable de escuchar ------------
    function clean(raw: string): string {
      return raw
        .replace(/```[\s\S]*?(```|$)/g, " ") // bloques de código
        .replace(/`[^`\n]*`/g, " ") // código en línea
        .replace(/!\[[^\]]*\]\([^)]*\)/g, " ") // imágenes markdown
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // enlaces: dejar solo el texto
        .replace(/https?:\/\/\S+/g, " ") // URLs sueltas
        .replace(/(^|[\s(])((?:\/|~\/|\.{1,2}\/)?[\w.@+-]+(?:\/[\w.@+-]+)+)/g, "$1 ") // rutas de archivo
        .replace(/[→⇒]/g, " hacia ")
        .replace(/[^\p{L}\p{N}\p{P}\p{Zs}]/gu, " ") // emojis, símbolos, arrows
        .replace(/[#>*_~|]+/g, " ") // markdown restante
        .replace(/\s+/g, " ")
        .trim()
        .replace(/^[-–—]+/, "") // que no empiece con un guion
    }

    // Recorta al límite configurado (0 = sin límite), cortando en un espacio si es posible.
    function truncate(text: string): string {
      if (limit <= 0 || text.length <= limit) return text
      const cut = text.slice(0, limit)
      const space = cut.lastIndexOf(" ")
      const part = space > limit * 0.6 ? cut.slice(0, space) : cut
      return part.replace(/[,;:.]+$/, "") + "."
    }

    // --- Detección de la última respuesta del asistente -------------------
    function extract(entry: any): { id?: string; text: string; at: number } | undefined {
      const info = entry?.info ?? entry
      const kind = info?.role ?? info?.type ?? entry?.role ?? entry?.type
      if (kind !== "assistant") return undefined
      const parts = info?.parts ?? info?.content ?? []
      const text = (Array.isArray(parts) ? parts : [])
        .filter((part: any) => part?.type === "text")
        .map((part: any) => part?.text ?? "")
        .join("\n")
        .trim()
      const time = info?.time ?? entry?.time ?? {}
      const at = Number(time.completed ?? time.streamed ?? time.created ?? 0)
      return { id: info?.id ?? entry?.id, text, at }
    }

    const lastSpoken = new Map<string, string>()

    // Deduplicación entre las varias instancias del plugin (una por ubicación):
    // la primera que crea el candado por mensaje gana y solo ella habla.
    function claim(messageID: string): boolean {
      try {
        mkdirSync(LOCK_DIR, { recursive: true })
        writeFileSync(`${LOCK_DIR}/${messageID}`, "", { flag: "wx" })
        return true
      } catch {
        return false // ya existe: otra instancia (o un evento repetido) lo habló
      }
    }

    // Silencio con memoria: mientras exista el archivo, no se lee. El nombre
    // incluye el PID del servicio, así que reiniciar opencode devuelve la voz.
    const muteFlag = () => `${WORK_DIR}/tts-muted-${process.pid}`
    const isMuted = () => existsSync(muteFlag())

    async function speakLast(
      sessionID: string,
      opts?: { force?: boolean; prefix?: string },
    ) {
      const force = opts?.force === true
      if (!force && isMuted()) return // voz apagada: no leer (ni acumular)
      try {
        const response: any = await ctx.session.context({ sessionID })
        const list: any[] = Array.isArray(response) ? response : response?.data ?? []
        for (let i = list.length - 1; i >= 0; i--) {
          const message = extract(list[i])
          if (!message?.text) continue
          if (!force && lastSpoken.get(sessionID) === message.id) return // ya leída aquí
          if (!force && message.at && Date.now() - message.at > MAX_AGE_MS) return // muy vieja
          if (!force && !claim(message.id!)) return // otra instancia la habló
          lastSpoken.set(sessionID, message.id!)
          const spoken = truncate(clean(`${opts?.prefix ? opts.prefix + " " : ""}${message.text}`))
          if (spoken) say(spoken)
          return
        }
        // Sin respuesta que repetir (sesión vacía): al menos confirma el encendido.
        if (force && opts?.prefix) say(opts.prefix)
      } catch (error: any) {
        log("error:", error?.message ?? error)
      }
    }

    // --- Eventos -----------------------------------------------------------
    const controller = new AbortController()
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
          const type = (event as any)?.type
          // Solo los eventos que marcan fin de turno; ignora el resto del ruido.
          if (type !== "session.execution.succeeded" && type !== "session.idle") continue
          const properties = (event as any)?.properties ?? {}
          const data = (event as any)?.data ?? {}
          const sessionID = data?.sessionID ?? properties?.sessionID
          if (typeof sessionID === "string" && sessionID) {
            await speakLast(sessionID)
          }
        }
      } catch (error: any) {
        log("flujo de eventos terminado:", error?.message ?? error)
      }
    })()

    // --- Comandos ----------------------------------------------------------
    await ctx.command.transform((editor) => {
      editor.add({
        name: "tts-stop",
        description: "Silenciar la lectura en voz alta",
        execute: async () => cancel(),
      })
      editor.add({
        name: "tts-off",
        description: "Apagar la voz hasta que la prendas o reinicies opencode",
        execute: async () => {
          cancel()
          try {
            mkdirSync(WORK_DIR, { recursive: true })
            writeFileSync(muteFlag(), "")
          } catch {
            // sin permiso de escritura; el silencio valdrá solo esta vez
          }
          log("voz apagada (/tts-on para encender)")
        },
      })
      editor.add({
        name: "tts-on",
        description: "Encender la voz y repetir la última respuesta",
        execute: async (input: any) => {
          try {
            unlinkSync(muteFlag())
          } catch {
            // no estaba apagada
          }
          const sessionID = input?.sessionID
          if (typeof sessionID === "string" && sessionID) {
            await speakLast(sessionID, { force: true, prefix: "Voz activada." })
          } else {
            say("Voz activada.")
          }
        },
      })
    })

    log(`activo (motor ${engine}, velocidad x${speed}, ${limit > 0 ? `límite ${limit} caracteres` : "lectura completa"})`)

    return () => {
      controller.abort()
      cancel()
    }
  },
})

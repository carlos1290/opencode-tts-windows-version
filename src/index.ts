// Plugin de OpenCode: lee en voz alta cada respuesta del asistente.
// Motor principal: Piper TTS (neuronal local) con respaldo espeak-ng vía spd-say.
import { Plugin } from "@opencode/plugin"
import { clean, truncate, extract } from "./text.ts"
import { claim as claimLock, release as releaseLock, messageKey, isMessageTooOld } from "./state.ts"
import { cleanOldWavs } from "./cleanup.ts"
import { spawn, type ChildProcess } from "node:child_process"
import { appendFileSync, existsSync, writeFileSync, mkdirSync, unlinkSync } from "node:fs"
import { homedir } from "node:os"

// No leer mensajes viejos (p. ej. historial sincronizado al abrir una sesión antigua)
const MAX_AGE_MS = 2 * 60_000

// Depuración y archivos de trabajo
const WORK_DIR = process.env.TTS_WORK_DIR ?? "/tmp/opencode"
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
  async setup(ctx: any) {
    cleanOldWavs(WORK_DIR)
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

    // Cancela cualquier lectura en curso iniciada por ESTE plugin.
    // Nunca mata procesos ajenos; el cancel global de speech-dispatcher se usa
    // únicamente cuando hay un spd-say propio activo y sin bloquear el event loop.
    function cancel() {
      const hadEspeak = Boolean(espeakProc)
      piperProc?.kill()
      playerProc?.kill()
      espeakProc?.kill()
      piperProc = undefined
      playerProc = undefined
      espeakProc = undefined
      if (hadEspeak) {
        try {
          const cancelDispatcher = spawn("spd-say", ["-C"], { stdio: "ignore" })
          cancelDispatcher.on("error", () => {
            // speech-dispatcher quizá no esté corriendo; nada que cancelar
          })
        } catch {
          // speech-dispatcher quizá no esté corriendo; nada que cancelar
        }
      }
    }

    function removeFile(path: string): void {
      try {
        unlinkSync(path)
      } catch {
        // ya no existe
      }
    }

    // Respaldo: espeak-ng con spd-say. Devuelve si el proceso se inició/completó sin error.
    function speakEspeak(text: string): Promise<boolean> {
      const args = ["-o", module, "-l", lang, "-y", voice]
      if (rate !== 0) args.push("-r", String(rate))
      args.push(text)
      log(`hablando con espeak-ng (${text.length} caracteres)`)
      return new Promise((resolve) => {
        let settled = false
        const finish = (ok: boolean) => {
          if (settled) return
          settled = true
          if (espeakProc === proc) espeakProc = undefined
          resolve(ok)
        }
        let proc: ChildProcess
        try {
          proc = spawn("spd-say", args, { stdio: "ignore" })
        } catch (error: any) {
          debug(`spd-say no disponible (${error?.message ?? error})`)
          resolve(false)
          return
        }
        espeakProc = proc
        proc.on("error", (error) => {
          debug(`spd-say: ${error.message}`)
          finish(false)
        })
        proc.on("close", (code, signal) => {
          if (signal) return finish(true) // cancelado a propósito; no es fallo del mensaje
          if (code !== 0) debug(`spd-say falló (código ${code})`)
          finish(code === 0)
        })
      })
    }

    // Motor principal: Piper sintetiza a WAV y paplay reproduce.
    // Devuelve true si se reprodujo (o reprodujo el respaldo), false si falló todo,
    // y true si fue cancelado explícitamente para no volver a leer por error.
    function say(text: string): Promise<boolean> {
      cancel()
      if (engine !== "piper") return speakEspeak(text)

      try {
        mkdirSync(WORK_DIR, { recursive: true })
      } catch {
        // Piper igual probará; si no puede escribir, caerá al respaldo
      }

      const wav = `${WORK_DIR}/tts-${process.pid}-${Date.now()}-${++utterance}.wav`
      return new Promise((resolve) => {
        let piperFinished = false
        let finished = false
        const finish = (ok: boolean) => {
          if (finished) return
          finished = true
          resolve(ok)
        }
        const speakFallback = async (reason: string) => {
          debug(`${reason}; uso espeak-ng`)
          finish(await speakEspeak(text))
        }

        let child: ChildProcess
        try {
          child = spawn(
            piperBin,
            ["-m", piperVoice, "--length_scale", String(lengthScale), "--sentence_silence", "0.15", "-f", wav, "-q"],
            { stdio: ["pipe", "ignore", "ignore"] },
          )
        } catch (error: any) {
          debug(`piper no disponible (${error?.message ?? error}); uso espeak-ng`)
          void speakFallback("piper no disponible").catch(() => finish(false))
          return
        }
        piperProc = child
        child.stdin?.on("error", (error) => debug(`stdin de piper: ${error.message}`))
        try {
          child.stdin?.write(text)
          child.stdin?.end()
        } catch (error: any) {
          debug(`no se pudo enviar texto a piper: ${error?.message ?? error}`)
          // el cierre/error del proceso disparará el respaldo si corresponde
        }
        child.on("error", (error) => {
          if (piperFinished) return
          piperFinished = true
          if (piperProc === child) piperProc = undefined
          removeFile(wav)
          if (finished) return
          debug(`piper no disponible (${error.message}); uso espeak-ng`)
          void speakFallback("piper no disponible").catch(() => finish(false))
        })
        child.on("close", (code, signal) => {
          if (piperFinished) return
          piperFinished = true
          if (piperProc === child) piperProc = undefined
          if (signal) { // cancelado a propósito; no hablar
            removeFile(wav)
            return finish(true)
          }
          if (code !== 0) {
            removeFile(wav)
            void speakFallback(`piper falló (código ${code})`).catch(() => finish(false))
            return
          }

          let player: ChildProcess
          try {
            player = spawn("paplay", [wav], { stdio: ["ignore", "ignore", "pipe"] })
          } catch (error: any) {
            removeFile(wav)
            debug(`paplay no disponible (${error?.message ?? error}); uso espeak-ng`)
            void speakFallback("paplay no disponible").catch(() => finish(false))
            return
          }
          playerProc = player
          let stderr = ""
          player.stderr?.on("data", (chunk) => {
            if (stderr.length < 2000) stderr += String(chunk).slice(0, 2000 - stderr.length)
          })
          let playerFinished = false
          player.on("error", (error) => {
            if (playerFinished) return
            playerFinished = true
            if (playerProc === player) playerProc = undefined
            removeFile(wav)
            if (finished) return
            debug(`paplay no disponible (${error.message}); uso espeak-ng`)
            void speakFallback("paplay no disponible").catch(() => finish(false))
          })
          player.on("close", (pCode, pSignal) => {
            if (playerFinished) return
            playerFinished = true
            if (playerProc === player) playerProc = undefined
            removeFile(wav)
            if (pSignal) return finish(true) // cancelado a propósito
            if (pCode === 0) return finish(true)
            const detail = stderr.trim() || `código ${pCode}`
            debug(`paplay falló (${detail}); uso espeak-ng`)
            void speakFallback("paplay falló").catch(() => finish(false))
          })
        })
        log(`hablando con piper (${text.length} caracteres, velocidad x${speed})`)
      })
    }

    const lastSpoken = new Map<string, string>()

    // Silencio con memoria: mientras exista el archivo, no se lee. El nombre
    // incluye el PID del servicio, así que reiniciar opencode devuelve la voz.
    const muteFlag = () => `${WORK_DIR}/tts-muted-${process.pid}`
    const isMuted = () => existsSync(muteFlag())

    async function speakLast(
      sessionID: string,
      opts?: { force?: boolean; prefix?: string; live?: boolean },
    ) {
      const force = opts?.force === true
      if (!force && isMuted()) return // voz apagada: no leer (ni acumular)
      try {
        const response: any = await ctx.session.context({ sessionID })
        const list: any[] = Array.isArray(response) ? response : response?.data ?? []
        for (let i = list.length - 1; i >= 0; i--) {
          const message = extract(list[i])
          if (!message?.text) continue
          const key = messageKey(sessionID, message)
          if (!force && lastSpoken.get(sessionID) === key) return // ya leída aquí
          if (isMessageTooOld(message.at, MAX_AGE_MS, Date.now(), !force && !opts?.live)) return // muy vieja
          let acquired = false
          if (!force) {
            acquired = claimLock(LOCK_DIR, key) // otra instancia la habló
            if (!acquired) return
          }
          const spoken = truncate(clean(`${opts?.prefix ? opts.prefix + " " : ""}${message.text}`), limit)
          if (!spoken) {
            if (acquired) releaseLock(LOCK_DIR, key) // no quedó nada para hablar
            return
          }
          lastSpoken.set(sessionID, key)
          let played = false
          try {
            played = await say(spoken)
          } catch (error) {
            if (lastSpoken.get(sessionID) === key) lastSpoken.delete(sessionID)
            if (acquired) releaseLock(LOCK_DIR, key)
            throw error
          }
          if (!played) {
            if (lastSpoken.get(sessionID) === key) lastSpoken.delete(sessionID)
            if (acquired) releaseLock(LOCK_DIR, key) // no pudo reproducirse: no queda “quemada”
          }
          return
        }
        // Sin respuesta que repetir (sesión vacía): al menos confirma el encendido.
        if (force && opts?.prefix) await say(opts.prefix)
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
            await speakLast(sessionID, { live: true })
          }
        }
      } catch (error: any) {
        log("flujo de eventos terminado:", error?.message ?? error)
      }
    })()

    // --- Comandos ----------------------------------------------------------
    await ctx.command.transform((editor: any) => {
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

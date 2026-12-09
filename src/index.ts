// Plugin de OpenCode: lee en voz alta cada respuesta del asistente.
// Motor principal: Piper TTS (neuronal local) con respaldo espeak-ng vía spd-say.
import { Plugin } from "@opencode/plugin"
import { clean, truncate, extract } from "./text.ts"
import { claim as claimLock, release as releaseLock, messageKey, isMessageTooOld, pruneOldClaims } from "./state.ts"
import { cleanOldWavs } from "./cleanup.ts"
import { chunk } from "./chunk.ts"
import { wavDurationSeconds } from "./wav.ts"
import { rotateLogIfNeeded } from "./log-rotate.ts"
import { espeakVoiceExists } from "./espeak-voice.ts"
import { spawn, type ChildProcess } from "node:child_process"
import { appendFileSync, existsSync, writeFileSync, mkdirSync, unlinkSync, readdirSync } from "node:fs"
import { homedir } from "node:os"
import { stateDir } from "./state-dir.ts"

// No leer mensajes viejos (p. ej. historial sincronizado al abrir una sesión antigua)
const MAX_AGE_MS = 2 * 60_000

// Depuración y archivos de trabajo
const WORK_DIR = stateDir()
const DEBUG_FILE = `${WORK_DIR}/tts-debug.log`
const LOCK_DIR = `${WORK_DIR}/tts-spoken`
const debug = (message: string) => {
  try {
    mkdirSync(WORK_DIR, { recursive: true })
    rotateLogIfNeeded(DEBUG_FILE)
    appendFileSync(DEBUG_FILE, `${new Date().toISOString()} ${message}\n`)
  } catch {
    // sin permiso de escritura; seguir sin depuración
  }
}


export default Plugin.define({
  id: "tts",
  async setup(ctx: any) {
    cleanOldWavs(WORK_DIR)
    try {
      for (const name of readdirSync(WORK_DIR)) {
        if (name.startsWith("tts-muted-")) unlinkSync(`${WORK_DIR}/${name}`)
      }
    } catch { /* no hay directorio o no hay flags viejos */ }
    pruneOldClaims(LOCK_DIR)
    const options = (ctx.options ?? {}) as {
      engine?: string
      speed?: number
      piperBin?: string
      piperVoice?: string
      lang?: string
      voice?: string
      module?: string
      rate?: number
      maxMinutes?: number
      announceCode?: boolean
      limit?: number
    }
    const limit = options.limit ?? 0 // 0 = sin límite: leer la respuesta completa

    // --- Motor Piper (neuronal local) ---------------------------------------
    const piperBin = options.piperBin ?? `${homedir()}/.local/share/piper/piper/piper`
    const piperVoice =
      options.piperVoice ?? `${homedir()}/.local/share/piper/voices/es_ES-sharvard-medium.onnx`
    const speed = Math.min(Math.max(options.speed ?? 1.25, 0.5), 3)
    const lengthScale = Math.min(Math.max(1 / speed, 0.33), 2)
    const requestedMaxMinutes = Number(options.maxMinutes ?? 30)
    const maxMinutes = Math.max(25, Number.isFinite(requestedMaxMinutes) ? requestedMaxMinutes : 30)
    const maxSpeechSeconds = maxMinutes * 60
    const announceCode = options.announceCode ?? true

    // --- Motor de respaldo: espeak-ng vía spd-say ---------------------------
    const lang = options.lang ?? "es"
    let voiceName: string | undefined = options.voice ?? "Alicia"
    const module = options.module ?? "espeak-ng"
    const rate = options.rate ?? 0

    // ¿Hay Piper disponible? Si falta algo, respaldo automático para toda la sesión.
    let engine = options.engine ?? "piper"
    if (engine === "piper" && !(existsSync(piperBin) && existsSync(piperVoice))) {
      debug(`piper o la voz no están en ${piperBin} / ${piperVoice}; uso espeak-ng`)
      engine = "espeak"
    }

    if (voiceName) {
      const voiceOK = await espeakVoiceExists(voiceName, lang)
      if (!voiceOK) {
        debug(`voz espeak '${voiceName}' no encontrada; uso voz default`)
        voiceName = undefined
      }
    }

    const log = (...args: unknown[]) => {
      console.log("[tts]", ...args)
      debug(typeof args[0] === "string" ? args.join(" ") : JSON.stringify(args))
    }

    // --- Control del habla ----------------------------------------------------
    let espeakProc: ChildProcess | undefined
    let piperProc: ChildProcess | undefined
    let playerProc: ChildProcess | undefined

    function killOwnProcesses(sessionID?: string): boolean {
      const hadEspeak = Boolean(espeakProc)
      piperProc?.kill()
      playerProc?.kill()
      espeakProc?.kill()
      piperProc = undefined
      playerProc = undefined
      espeakProc = undefined
      if (hadEspeak) {
        try {
          const cancelDispatcher = spawn("spd-say", [sessionID ? "-S" : "-C"], { stdio: "ignore" })
          cancelDispatcher.on("error", () => {})
        } catch {
          // speech-dispatcher quizá no esté corriendo; nada que cancelar
        }
      }
      return hadEspeak
    }

    // Cancela lo pendiente y lo que suena. Sin sessionID cancela todo;
    // con sessionID cancela solo lo de esa sesión y no toca a las demás.
    function cancel(sessionID?: string): void {
      const applies = (request: { sessionID: string }) => !sessionID || request.sessionID === sessionID
      const kept: SpeechRequest[] = []
      for (const request of speechQueue) {
        if (applies(request)) { request.cancelled = true; request.resolve(true) } else kept.push(request)
      }
      speechQueue = kept
      const shouldKillCurrent = currentRequest ? applies(currentRequest) : !sessionID
      if (currentRequest && applies(currentRequest)) currentRequest.cancelled = true
      if (shouldKillCurrent) killOwnProcesses(sessionID)
    }

    function removeFile(path: string): void {
      try {
        unlinkSync(path)
      } catch {
        // ya no existe
      }
    }

    type SpeechResult = "ok" | "failed" | "cancelled"
    interface SynthesisResult { status: SpeechResult; wav?: string; durationSec?: number }
    interface SpeechRequest {
      id: number
      sessionID: string
      chunks: string[]
      cancelled: boolean
      resolve: (ok: boolean) => void
      failed: boolean
      totalDurationSec: number
      startedAt: number
      firstAudioAt?: number
      chunksPlayed: number
    }

    interface SpeechStats {
      sessionID: string
      ok: boolean
      cancelled: boolean
      chunksPlayed: number
      totalDurationSec: number
      firstAudioMs: number
      elapsedMs: number
    }

    let speechQueue: SpeechRequest[] = []
    let currentRequest: SpeechRequest | undefined
    let queueRunning = false
    let lastSpeechStats: SpeechStats | undefined
    let requestID = 0
    let utterance = 0

    function newWav(): string {
      const wav = `${WORK_DIR}/tts-${process.pid}-${Date.now()}-${++utterance}.wav`
      try { mkdirSync(WORK_DIR, { recursive: true }) } catch { /* Piper dirá si no puede escribir */ }
      return wav
    }

    function speakEspeak(text: string, request?: SpeechRequest): Promise<SpeechResult> {
      if (request?.cancelled) return Promise.resolve("cancelled")
      const args = ["-w", "-o", module, "-l", lang]
      if (voiceName) args.push("-y", voiceName)
      if (rate !== 0) args.push("-r", String(rate))
      args.push(text)
      return new Promise((resolve) => {
        let settled = false
        let proc: ChildProcess
        const finish = (result: SpeechResult) => {
          if (settled) return
          settled = true
          if (espeakProc === proc) espeakProc = undefined
          resolve(result)
        }
        try { proc = spawn("spd-say", args, { stdio: "ignore" }) } catch (error: any) {
          debug(`spd-say no disponible (${error?.message ?? error})`)
          resolve(request?.cancelled ? "cancelled" : "failed")
          return
        }
        espeakProc = proc
        if (request && !request.firstAudioAt) request.firstAudioAt = Date.now()
        proc.on("error", (error) => {
          debug(`spd-say: ${error.message}`)
          finish(request?.cancelled ? "cancelled" : "failed")
        })
        proc.on("close", (code, signal) => {
          if (signal || request?.cancelled) return finish("cancelled")
          if (code !== 0) debug(`spd-say falló (código ${code})`)
          finish(code === 0 ? "ok" : "failed")
        })
      })
    }

    function synthesizePiper(text: string, request: SpeechRequest): Promise<SynthesisResult> {
      if (request.cancelled) return Promise.resolve({ status: "cancelled" })
      const wav = newWav()
      return new Promise((resolve) => {
        let settled = false
        let child: ChildProcess
        const finish = (result: SynthesisResult) => {
          if (settled) return
          settled = true
          if (piperProc === child) piperProc = undefined
          resolve(result)
        }
        const fail = (reason: string) => {
          debug(reason)
          removeFile(wav)
          finish({ status: request.cancelled ? "cancelled" : "failed" })
        }
        try {
          child = spawn(piperBin, [
            "-m", piperVoice, "--length_scale", String(lengthScale),
            "--sentence_silence", "0.15", "-f", wav, "-q",
          ], { stdio: ["pipe", "ignore", "ignore"] })
        } catch (error: any) {
          debug(`piper no disponible (${error?.message ?? error})`)
          removeFile(wav)
          resolve({ status: request.cancelled ? "cancelled" : "failed" })
          return
        }
        piperProc = child
        child.stdin?.on("error", (error) => debug(`stdin de piper: ${error.message}`))
        try { child.stdin?.write(text); child.stdin?.end() } catch (error: any) {
          debug(`no se pudo enviar texto a piper: ${error?.message ?? error}`)
        }
        child.on("error", (error) => { if (!settled) fail(`piper no disponible (${error.message})`) })
        child.on("close", (code, signal) => {
          if (settled) return
          if (signal || request.cancelled) { removeFile(wav); return finish({ status: "cancelled" }) }
          if (code !== 0) return fail(`piper falló (código ${code})`)
          finish({ status: "ok", wav, durationSec: wavDurationSeconds(wav) })
        })
      })
    }

    function playPaplay(wav: string, request: SpeechRequest): Promise<SpeechResult> {
      if (request.cancelled) { removeFile(wav); return Promise.resolve("cancelled") }
      return new Promise((resolve) => {
        let settled = false
        let player: ChildProcess
        const finish = (result: SpeechResult) => {
          if (settled) return
          settled = true
          if (playerProc === player) playerProc = undefined
          removeFile(wav)
          resolve(result)
        }
        try { player = spawn("paplay", [wav], { stdio: ["ignore", "ignore", "pipe"] }) } catch (error: any) {
          debug(`paplay no disponible (${error?.message ?? error})`)
          removeFile(wav)
          resolve(request.cancelled ? "cancelled" : "failed")
          return
        }
        playerProc = player
        if (!request.firstAudioAt) request.firstAudioAt = Date.now()
        let stderr = ""
        player.stderr?.on("data", (chunk) => {
          if (stderr.length < 2000) stderr += String(chunk).slice(0, 2000 - stderr.length)
        })
        player.on("error", (error) => {
          debug(`paplay no disponible (${error.message})`)
          finish(request.cancelled ? "cancelled" : "failed")
        })
        player.on("close", (code, signal) => {
          if (signal || request.cancelled) return finish("cancelled")
          if (code === 0) return finish("ok")
          debug(`paplay falló (${stderr.trim() || `código ${code}`})`)
          finish("failed")
        })
      })
    }

    async function processRequest(request: SpeechRequest): Promise<boolean> {
      if (request.cancelled) return true
      const maxSeconds = maxSpeechSeconds
      let prefetch: Promise<SynthesisResult> | undefined
      if (engine === "piper") prefetch = synthesizePiper(request.chunks[0], request)

      for (let i = 0; i < request.chunks.length; i++) {
        const text = request.chunks[i]
        let result: SpeechResult

        if (engine === "piper") {
          const synthesis = await prefetch!
          prefetch = undefined
          if (synthesis.status === "cancelled" || request.cancelled) {
            if (synthesis.wav) removeFile(synthesis.wav)
            return true
          }

          if (synthesis.status === "ok" && synthesis.wav) {
            const durationSec = synthesis.durationSec ?? 0
            if (maxSeconds > 0 && request.totalDurationSec + durationSec > maxSeconds) {
              debug(`techo maxMinutes=${maxMinutes} alcanzado; no se sintetizan más fragmentos`)
              removeFile(synthesis.wav)
              return !request.failed
            }
            request.totalDurationSec += durationSec

            if (i + 1 < request.chunks.length && (maxSeconds === 0 || request.totalDurationSec < maxSeconds)) {
              prefetch = synthesizePiper(request.chunks[i + 1], request)
            }
            if (request.cancelled) { removeFile(synthesis.wav); return true }

            const played = await playPaplay(synthesis.wav, request)
            if (played === "cancelled" || request.cancelled) return true
            if (played === "ok") {
              result = "ok"
            } else {
              debug("paplay falló; uso espeak-ng")
              result = await speakEspeak(text, request)
            }
          } else {
            debug(`${synthesis.status}; uso espeak-ng`)
            result = await speakEspeak(text, request)
          }
        } else {
          result = await speakEspeak(text, request)
        }

        if (result === "ok") request.chunksPlayed++
        if (result === "cancelled" || request.cancelled) return true
        if (result === "failed") {
          request.failed = true
          if (prefetch) {
            const pending = await prefetch
            prefetch = undefined
            if (pending.wav) removeFile(pending.wav)
            // Si hay síntesis viva, matarla no afecta a otras sesiones.
            piperProc?.kill()
            piperProc = undefined
          }
          return false
        }
      }
      return !request.failed
    }

    async function runQueue(): Promise<void> {
      if (queueRunning) return
      queueRunning = true
      while (speechQueue.length > 0) {
        const request = speechQueue.shift()!
        currentRequest = request
        let ok = true
        if (!request.cancelled) ok = await processRequest(request)
        const elapsedMs = Date.now() - request.startedAt
        const firstAudioMs = request.firstAudioAt ? request.firstAudioAt - request.startedAt : -1
        lastSpeechStats = {
          sessionID: request.sessionID,
          ok,
          cancelled: request.cancelled,
          chunksPlayed: request.chunksPlayed,
          totalDurationSec: request.totalDurationSec,
          firstAudioMs,
          elapsedMs,
        }
        log(`listo (${request.chunksPlayed} fragmentos, ${Math.round(request.totalDurationSec)}s de audio, primer sonido ${firstAudioMs < 0 ? "n/a" : `${firstAudioMs}ms`}, total ${elapsedMs}ms${request.cancelled ? ", cancelado" : ""})`)
        request.resolve(request.cancelled || ok)
        currentRequest = undefined
      }
      queueRunning = false
    }

    function say(text: string, sessionID: string = "default"): Promise<boolean> {
      const chunks = chunk(text.trim(), 300)
      if (chunks.length === 0) return Promise.resolve(false)
      if (chunks[0].length > 120) {
        const firstPieces = chunk(chunks[0], 120)
        if (firstPieces.length > 1) chunks.splice(0, 1, ...firstPieces)
      }
      log(`hablando con ${engine === "piper" ? "piper" : "espeak-ng"} (${text.length} caracteres, ${chunks.length} fragmentos, velocidad x${speed})`)
      return new Promise((resolve) => {
        speechQueue.push({
          id: ++requestID,
          sessionID,
          chunks,
          cancelled: false,
          resolve,
          failed: false,
          totalDurationSec: 0,
          startedAt: Date.now(),
          chunksPlayed: 0,
        })
        void runQueue()
      })
    }

    const lastSpoken = new Map<string, string>()
    // session.idle suele seguir a session.execution.succeeded. Si el primero ya
    // revisó la sesión, evita bajar todo el historial otra vez. No hay límite
    // "último mensaje" expuesto por la API session.context verificada.
    const successfulSessions = new Set<string>()

    // Silencio persistente: mientras exista el archivo, no se lee.
    // Sobrevive reinicios; /tts-on lo borra. No lleva PID.
    const muteFlag = () => `${WORK_DIR}/tts-muted`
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
          const spoken = truncate(clean(`${opts?.prefix ? opts.prefix + " " : ""}${message.text}`, { announceCode }), limit)
          if (!spoken) {
            if (acquired) releaseLock(LOCK_DIR, key) // no quedó nada para hablar
            return
          }
          lastSpoken.set(sessionID, key)
          let played = false
          try {
            played = await say(spoken, sessionID)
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
        if (force && opts?.prefix) await say(opts.prefix, sessionID)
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
            if (type === "session.idle" && successfulSessions.delete(sessionID)) continue
            await speakLast(sessionID, { live: true })
            if (type === "session.execution.succeeded") successfulSessions.add(sessionID)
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
        execute: async (input: any) => cancel(typeof input?.sessionID === "string" ? input.sessionID : undefined),
      })
      editor.add({
        name: "tts-off",
        description: "Apagar la voz hasta que la prendas",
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
        name: "tts-status",
        description: "Ver estado de la voz, cola y última lectura",
        execute: async () => {
          const current = currentRequest
            ? {
                sessionID: currentRequest.sessionID,
                chunksPlayed: currentRequest.chunksPlayed,
                chunksTotal: currentRequest.chunks.length,
                totalDurationSec: Math.round(currentRequest.totalDurationSec),
                elapsedMs: Date.now() - currentRequest.startedAt,
                firstAudioMs: currentRequest.firstAudioAt ? currentRequest.firstAudioAt - currentRequest.startedAt : -1,
              }
            : null
          const status = {
            muted: isMuted(),
            engine,
            speed,
            maxMinutes,
            current,
            queued: speechQueue.length,
            lastSpeechStats,
          }
          log(`estado ${JSON.stringify(status)}`)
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
            await say("Voz activada.", typeof input?.sessionID === "string" ? input.sessionID : "tts-on")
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

// Plugin de OpenCode: lee en voz alta cada respuesta del asistente.
// Motor principal: Piper TTS local. Respaldo: SAPI en Windows, espeak-ng vía spd-say en Linux.
import { Plugin } from "@opencode/plugin"
import { clean, truncate, extractLastAssistant } from "./text.ts"
import { claim as claimLock, release as releaseLock, messageKey, isMessageTooOld, pruneOldClaims } from "./state.ts"
import { cleanOldWavs } from "./cleanup.ts"
import { chunk } from "./chunk.ts"
import { wavDurationSeconds } from "./wav.ts"
import { rotateLogIfNeeded } from "./log-rotate.ts"
import { espeakVoiceExists } from "./espeak-voice.ts"
import { spawn, type ChildProcess } from "node:child_process"
import { appendFileSync, existsSync, mkdirSync, unlinkSync, readdirSync, writeFileSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { stateDir } from "./state-dir.ts"
import {
  choosePiper,
  ensureWindowsHelpers,
  isWindows,
  POWERSHELL_BIN,
  windowsPlayArgs,
  windowsSayArgs,
} from "./platform.ts"
import {
  clearActiveSession,
  clearMutedFile,
  isCancelledSince,
  isMutedFile,
  readActiveSession,
  readCancel,
  setMutedFile,
  wasStoppedBefore,
  writeActiveSession,
  writeCancel,
} from "./control.ts"
import {
  readAudioLease,
  releaseAudioLease,
  startAudioLeaseHeartbeat,
  waitForAudioLease,
} from "./audio-lock.ts"
import { killRegistered, registerProcess, type ProcessRegistration } from "./process-registry.ts"
import { shouldSpeakLanguage, type LanguageFilter } from "./language.ts"

// No leer mensajes viejos (p. ej. historial sincronizado al abrir una sesión antigua)
const MAX_AGE_MS = 2 * 60_000

// Depuración y archivos de trabajo
const WORK_DIR = stateDir()
const DEBUG_FILE = `${WORK_DIR}/tts-debug.log`
const LOCK_DIR = `${WORK_DIR}/tts-spoken`
const INSTANCE_ID = randomUUID()
const INSTANCE_SHORT = INSTANCE_ID.slice(0, 8)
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
    if (isWindows) ensureWindowsHelpers(WORK_DIR)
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
      autoRead?: boolean
      finalOnly?: boolean
      languageFilter?: LanguageFilter
      sessionFilter?: string
    }
    const limit = options.limit ?? 0 // 0 = sin límite: leer la respuesta completa
    // Lectura automática solo para la sesión activada con /tts-on, salvo que
    // sessionFilter sea "*" (todas) o un sessionID explícito.
    const autoRead = options.autoRead !== false
    const finalOnly = options.finalOnly !== false
    const languageFilter: LanguageFilter = options.languageFilter === "any" ? "any" : "es"
    const configuredSessionFilter =
      typeof options.sessionFilter === "string" && options.sessionFilter.trim()
        ? options.sessionFilter.trim()
        : undefined

    // --- Motor Piper (neuronal local) ---------------------------------------
    const piper = choosePiper(options.piperBin, options.piperVoice)
    const piperBin = piper.bin
    const piperVoice = piper.voice
    const speed = Math.min(Math.max(options.speed ?? 1.25, 0.5), 3)
    const lengthScale = Math.min(Math.max(1 / speed, 0.33), 2)
    const requestedMaxMinutes = Number(options.maxMinutes ?? 30)
    const maxMinutes = Math.max(25, Number.isFinite(requestedMaxMinutes) ? requestedMaxMinutes : 30)
    const maxSpeechSeconds = maxMinutes * 60
    const announceCode = options.announceCode ?? true

    // --- Motor de respaldo: SAPI (Windows) / espeak-ng vía spd-say (Linux) ---
    const lang = options.lang ?? "es"
    // En Windows `voice` es un nombre de voz SAPI; en Linux, la voz de espeak.
    let voiceName: string | undefined = options.voice ?? (isWindows ? undefined : "Alicia")
    const module = options.module ?? "espeak-ng"
    const rate = options.rate ?? 0
    const sapiRate = Math.max(-10, Math.min(10, Math.trunc(rate)))

    // ¿Hay Piper disponible? Si falta algo, respaldo automático para toda la sesión.
    let engine = options.engine ?? "piper"
    const piperAvailable = existsSync(piperBin) && existsSync(piperVoice)
    if (engine === "piper" && !piperAvailable) {
      const fallback = isWindows ? "sapi" : "espeak"
      debug(`piper o la voz no están en ${piperBin} / ${piperVoice}; uso ${fallback}`)
      engine = fallback
    }
    if (isWindows && engine === "espeak") engine = "sapi"

    if (!isWindows && voiceName) {
      const voiceOK = await espeakVoiceExists(voiceName, lang)
      if (!voiceOK) {
        debug(`voz espeak '${voiceName}' no encontrada; uso voz default`)
        voiceName = undefined
      }
    }

    const log = (...args: unknown[]) => {
      console.log("[tts]", `[${INSTANCE_SHORT}/${process.pid}]`, ...args)
      debug(`[${INSTANCE_SHORT}/${process.pid}] ${typeof args[0] === "string" ? args.join(" ") : JSON.stringify(args)}`)
    }

    const muted = () => isMutedFile(WORK_DIR)

    function isSessionAllowed(sessionID: string): boolean {
      const filter = configuredSessionFilter ?? readActiveSession(WORK_DIR)
      if (!filter) return false
      return filter === "*" || filter === sessionID
    }

    // --- Control del habla ----------------------------------------------------
    let espeakProc: ChildProcess | undefined
    let sapiProc: ChildProcess | undefined
    let piperProc: ChildProcess | undefined
    let playerProc: ChildProcess | undefined

    function cancelDispatcher(sessionID?: string): void {
      if (isWindows) return // SAPI se cancela matando su proceso
      try {
        const proc = spawn("spd-say", [sessionID ? "-S" : "-C"], { stdio: "ignore" })
        proc.on("error", () => {})
      } catch {
        // speech-dispatcher quizá no esté corriendo; nada que cancelar
      }
    }

    function killOwnProcesses(sessionID?: string, cancelSpeechDispatcher: boolean = true): boolean {
      const hadEspeak = Boolean(espeakProc)
      piperProc?.kill()
      playerProc?.kill()
      espeakProc?.kill()
      sapiProc?.kill()
      piperProc = undefined
      playerProc = undefined
      espeakProc = undefined
      sapiProc = undefined
      if (hadEspeak && cancelSpeechDispatcher) cancelDispatcher(sessionID)
      return hadEspeak
    }

    function killProcessesEverywhere(sessionID?: string): void {
      const result = killRegistered(WORK_DIR, { sessionID })
      if (result.sawEspeak) cancelDispatcher(sessionID)
    }

    // Cancela lo pendiente y lo que suena. Sin sessionID cancela todo;
    // con sessionID cancela solo lo de esa sesión y no toca a las demás.
    // shared=false se usa al descargar el plugin: no debe cortar a otras instancias.
    function cancel(sessionID?: string, shared: boolean = true): void {
      if (shared) {
        writeCancel(WORK_DIR, { scope: sessionID ? "session" : "all", sessionID, by: INSTANCE_ID })
      }
      const applies = (request: { sessionID: string }) => !sessionID || request.sessionID === sessionID
      const kept: SpeechRequest[] = []
      for (const request of speechQueue) {
        if (applies(request)) { request.cancelled = true; request.resolve(true) } else kept.push(request)
      }
      speechQueue = kept
      const shouldKillCurrent = currentRequest ? applies(currentRequest) : !sessionID
      if (currentRequest && applies(currentRequest)) currentRequest.cancelled = true
      if (shouldKillCurrent) killOwnProcesses(sessionID)
      if (shared) killProcessesEverywhere(sessionID)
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

    function isRequestCancelled(request: SpeechRequest): boolean {
      if (request.cancelled) return true
      if (muted()) return true
      return isCancelledSince(WORK_DIR, request.startedAt, request.sessionID)
    }

    function markRequestCancelled(request: SpeechRequest): boolean {
      if (!isRequestCancelled(request)) return false
      request.cancelled = true
      return true
    }

    function newWav(): string {
      const wav = `${WORK_DIR}/tts-${process.pid}-${Date.now()}-${++utterance}.wav`
      try { mkdirSync(WORK_DIR, { recursive: true }) } catch { /* Piper dirá si no puede escribir */ }
      return wav
    }

    function newText(): string {
      return `${WORK_DIR}/tts-${process.pid}-${Date.now()}-${++utterance}.txt`
    }

    function speakEspeak(text: string, request?: SpeechRequest): Promise<SpeechResult> {
      if (request && markRequestCancelled(request)) return Promise.resolve("cancelled")
      const args = ["-w", "-o", module, "-l", lang]
      if (voiceName) args.push("-y", voiceName)
      if (rate !== 0) args.push("-r", String(rate))
      args.push(text)
      return new Promise((resolve) => {
        let settled = false
        let proc: ChildProcess
        let registration: ProcessRegistration | undefined
        const finish = (result: SpeechResult) => {
          if (settled) return
          settled = true
          registration?.unregister()
          if (espeakProc === proc) espeakProc = undefined
          resolve(result)
        }
        try { proc = spawn("spd-say", args, { stdio: "ignore" }) } catch (error: any) {
          debug(`spd-say no disponible (${error?.message ?? error})`)
          resolve(request && markRequestCancelled(request) ? "cancelled" : "failed")
          return
        }
        espeakProc = proc
        if (proc.pid) {
          registration = registerProcess(WORK_DIR, {
            pid: proc.pid,
            kind: "espeak",
            command: "spd-say",
            needle: text.slice(0, 120),
            sessionID: request?.sessionID,
            instanceID: INSTANCE_ID,
            requestID: request?.id,
            createdAt: Date.now(),
          })
        }
        if (request && !request.firstAudioAt) request.firstAudioAt = Date.now()
        proc.on("error", (error) => {
          debug(`spd-say: ${error.message}`)
          finish(request && markRequestCancelled(request) ? "cancelled" : "failed")
        })
        proc.on("close", (code, signal) => {
          if (signal || (request && markRequestCancelled(request))) return finish("cancelled")
          if (code !== 0) debug(`spd-say falló (código ${code})`)
          finish(code === 0 ? "ok" : "failed")
        })
      })
    }

    function synthesizePiper(text: string, request: SpeechRequest): Promise<SynthesisResult> {
      if (markRequestCancelled(request)) return Promise.resolve({ status: "cancelled" })
      const wav = newWav()
      return new Promise((resolve) => {
        let settled = false
        let child: ChildProcess
        let registration: ProcessRegistration | undefined
        const finish = (result: SynthesisResult) => {
          if (settled) return
          settled = true
          registration?.unregister()
          if (piperProc === child) piperProc = undefined
          resolve(result)
        }
        const fail = (reason: string) => {
          debug(reason)
          removeFile(wav)
          finish({ status: markRequestCancelled(request) ? "cancelled" : "failed" })
        }
        try {
          child = spawn(piperBin, [
            "-m", piperVoice, "--length_scale", String(lengthScale),
            "--sentence_silence", "0.15", "-f", wav, "-q",
          ], { stdio: ["pipe", "ignore", "ignore"] })
        } catch (error: any) {
          debug(`piper no disponible (${error?.message ?? error})`)
          removeFile(wav)
          resolve({ status: markRequestCancelled(request) ? "cancelled" : "failed" })
          return
        }
        piperProc = child
        if (child.pid) {
          registration = registerProcess(WORK_DIR, {
            pid: child.pid,
            kind: "piper",
            command: piperBin,
            needle: wav,
            sessionID: request.sessionID,
            instanceID: INSTANCE_ID,
            requestID: request.id,
            createdAt: Date.now(),
          })
        }
        child.stdin?.on("error", (error) => debug(`stdin de piper: ${error.message}`))
        try { child.stdin?.write(text); child.stdin?.end() } catch (error: any) {
          debug(`no se pudo enviar texto a piper: ${error?.message ?? error}`)
        }
        child.on("error", (error) => { if (!settled) fail(`piper no disponible (${error.message})`) })
        child.on("close", (code, signal) => {
          if (settled) return
          if (signal || markRequestCancelled(request)) { removeFile(wav); return finish({ status: "cancelled" }) }
          if (code !== 0) return fail(`piper falló (código ${code})`)
          finish({ status: "ok", wav, durationSec: wavDurationSeconds(wav) })
        })
      })
    }

    function playPaplay(wav: string, request: SpeechRequest): Promise<SpeechResult> {
      if (markRequestCancelled(request)) { removeFile(wav); return Promise.resolve("cancelled") }
      return new Promise((resolve) => {
        let settled = false
        let player: ChildProcess
        let registration: ProcessRegistration | undefined
        const finish = (result: SpeechResult) => {
          if (settled) return
          settled = true
          registration?.unregister()
          if (playerProc === player) playerProc = undefined
          removeFile(wav)
          resolve(result)
        }
        try { player = spawn("paplay", [wav], { stdio: ["ignore", "ignore", "pipe"] }) } catch (error: any) {
          debug(`paplay no disponible (${error?.message ?? error})`)
          removeFile(wav)
          resolve(markRequestCancelled(request) ? "cancelled" : "failed")
          return
        }
        playerProc = player
        if (player.pid) {
          registration = registerProcess(WORK_DIR, {
            pid: player.pid,
            kind: "paplay",
            command: "paplay",
            needle: wav,
            sessionID: request.sessionID,
            instanceID: INSTANCE_ID,
            requestID: request.id,
            createdAt: Date.now(),
          })
        }
        if (!request.firstAudioAt) request.firstAudioAt = Date.now()
        let stderr = ""
        player.stderr?.on("data", (chunk) => {
          if (stderr.length < 2000) stderr += String(chunk).slice(0, 2000 - stderr.length)
        })
        player.on("error", (error) => {
          debug(`paplay no disponible (${error.message})`)
          finish(markRequestCancelled(request) ? "cancelled" : "failed")
        })
        player.on("close", (code, signal) => {
          if (signal || markRequestCancelled(request)) return finish("cancelled")
          if (code === 0) return finish("ok")
          debug(`paplay falló (${stderr.trim() || `código ${code}`})`)
          finish("failed")
        })
      })
    }

    // --- Reproducción y voz en Windows ---------------------------------------
    function playWindows(wav: string, request: SpeechRequest): Promise<SpeechResult> {
      if (markRequestCancelled(request)) { removeFile(wav); return Promise.resolve("cancelled") }
      return new Promise((resolve) => {
        let settled = false
        let player: ChildProcess
        let registration: ProcessRegistration | undefined
        const finish = (result: SpeechResult) => {
          if (settled) return
          settled = true
          registration?.unregister()
          if (playerProc === player) playerProc = undefined
          removeFile(wav)
          resolve(result)
        }
        const helpers = ensureWindowsHelpers(WORK_DIR)
        try {
          player = spawn(POWERSHELL_BIN, windowsPlayArgs(helpers.play, wav), {
            stdio: ["ignore", "ignore", "pipe"],
            windowsHide: true,
          })
        } catch (error: any) {
          debug(`powershell no disponible (${error?.message ?? error})`)
          removeFile(wav)
          resolve(markRequestCancelled(request) ? "cancelled" : "failed")
          return
        }
        playerProc = player
        if (player.pid) {
          registration = registerProcess(WORK_DIR, {
            pid: player.pid,
            kind: "player",
            command: POWERSHELL_BIN,
            needle: wav,
            sessionID: request.sessionID,
            instanceID: INSTANCE_ID,
            requestID: request.id,
            createdAt: Date.now(),
          })
        }
        if (!request.firstAudioAt) request.firstAudioAt = Date.now()
        let stderr = ""
        player.stderr?.on("data", (chunk) => {
          if (stderr.length < 2000) stderr += String(chunk).slice(0, 2000 - stderr.length)
        })
        player.on("error", (error) => {
          debug(`powershell no disponible (${error.message})`)
          finish(markRequestCancelled(request) ? "cancelled" : "failed")
        })
        player.on("close", (code, signal) => {
          if (signal || markRequestCancelled(request)) return finish("cancelled")
          if (code === 0) return finish("ok")
          debug(`SoundPlayer falló (${stderr.trim() || `código ${code}`})`)
          finish("failed")
        })
      })
    }

    function speakSapi(text: string, request?: SpeechRequest): Promise<SpeechResult> {
      if (request && markRequestCancelled(request)) return Promise.resolve("cancelled")
      const textFile = newText()
      try {
        mkdirSync(WORK_DIR, { recursive: true })
        writeFileSync(textFile, text, "utf8")
      } catch (error: any) {
        debug(`no se pudo escribir texto para SAPI: ${error?.message ?? error}`)
        return Promise.resolve(request && markRequestCancelled(request) ? "cancelled" : "failed")
      }
      return new Promise((resolve) => {
        let settled = false
        let proc: ChildProcess
        let registration: ProcessRegistration | undefined
        const finish = (result: SpeechResult) => {
          if (settled) return
          settled = true
          registration?.unregister()
          if (sapiProc === proc) sapiProc = undefined
          removeFile(textFile)
          resolve(result)
        }
        const helpers = ensureWindowsHelpers(WORK_DIR)
        try {
          proc = spawn(POWERSHELL_BIN, windowsSayArgs(helpers.say, textFile, voiceName, sapiRate), {
            stdio: ["ignore", "ignore", "pipe"],
            windowsHide: true,
          })
        } catch (error: any) {
          debug(`powershell no disponible (${error?.message ?? error})`)
          removeFile(textFile)
          resolve(request && markRequestCancelled(request) ? "cancelled" : "failed")
          return
        }
        sapiProc = proc
        if (proc.pid) {
          registration = registerProcess(WORK_DIR, {
            pid: proc.pid,
            kind: "sapi",
            command: POWERSHELL_BIN,
            needle: textFile,
            sessionID: request?.sessionID,
            instanceID: INSTANCE_ID,
            requestID: request?.id,
            createdAt: Date.now(),
          })
        }
        if (request && !request.firstAudioAt) request.firstAudioAt = Date.now()
        let stderr = ""
        proc.stderr?.on("data", (chunk) => {
          if (stderr.length < 2000) stderr += String(chunk).slice(0, 2000 - stderr.length)
        })
        proc.on("error", (error) => {
          debug(`SAPI: ${error.message}`)
          finish(request && markRequestCancelled(request) ? "cancelled" : "failed")
        })
        proc.on("close", (code, signal) => {
          if (signal || (request && markRequestCancelled(request))) return finish("cancelled")
          if (code !== 0) debug(`SAPI falló (${stderr.trim() || `código ${code}`})`)
          finish(code === 0 ? "ok" : "failed")
        })
      })
    }

    function speakFallback(text: string, request?: SpeechRequest): Promise<SpeechResult> {
      return isWindows ? speakSapi(text, request) : speakEspeak(text, request)
    }

    function playAudio(wav: string, request: SpeechRequest): Promise<SpeechResult> {
      return isWindows ? playWindows(wav, request) : playPaplay(wav, request)
    }

    async function processRequest(request: SpeechRequest): Promise<boolean> {
      if (markRequestCancelled(request)) return true
      const maxSeconds = maxSpeechSeconds
      let piperActive = engine === "piper"
      let prefetch: Promise<SynthesisResult> | undefined
      const discardPrefetch = async () => {
        if (!prefetch) return
        const pending = await prefetch
        prefetch = undefined
        if (pending.wav) removeFile(pending.wav)
      }
      if (piperActive) {
        if (markRequestCancelled(request)) return true
        prefetch = synthesizePiper(request.chunks[0], request)
      }

      for (let i = 0; i < request.chunks.length; i++) {
        const text = request.chunks[i]
        let result: SpeechResult

        if (markRequestCancelled(request)) {
          await discardPrefetch()
          return true
        }

        if (piperActive) {
          const synthesis = await prefetch!
          prefetch = undefined
          if (synthesis.status === "cancelled" || markRequestCancelled(request)) {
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
              if (!markRequestCancelled(request)) prefetch = synthesizePiper(request.chunks[i + 1], request)
            }
            if (markRequestCancelled(request)) { removeFile(synthesis.wav); await discardPrefetch(); return true }

            const played = await playAudio(synthesis.wav, request)
            if (played === "cancelled" || markRequestCancelled(request)) { await discardPrefetch(); return true }
            if (played === "ok") {
              result = "ok"
            } else {
              debug(`${isWindows ? "SoundPlayer" : "paplay"} falló; uso ${isWindows ? "SAPI" : "espeak-ng"}`)
              result = await speakFallback(text, request)
            }
          } else {
            debug(`${synthesis.status}; uso ${isWindows ? "SAPI" : "espeak-ng"} para el resto`)
            piperActive = false
            result = await speakFallback(text, request)
          }
        } else {
          result = await speakFallback(text, request)
        }

        if (result === "ok") request.chunksPlayed++
        if (result === "cancelled" || markRequestCancelled(request)) { await discardPrefetch(); return true }
        if (result === "failed") {
          request.failed = true
          await discardPrefetch()
          // Si hay síntesis viva, matarla no afecta a otras sesiones.
          piperProc?.kill()
          piperProc = undefined
          return false
        }
        // Si llegamos justo al techo, no hay prefetch del siguiente fragmento.
        // Hay que salir acá; si no, el próximo ciclo intentaría await undefined.
        if (maxSeconds > 0 && request.totalDurationSec >= maxSeconds) return true
      }
      return !request.failed
    }

    async function runQueue(): Promise<void> {
      if (queueRunning) return
      queueRunning = true
      try {
        while (speechQueue.length > 0) {
          const request = speechQueue.shift()!
          currentRequest = request
          let ok = false
          if (!markRequestCancelled(request)) {
            const owner = `${INSTANCE_ID}:${request.id}`
            try {
              const lease = await waitForAudioLease(
                WORK_DIR,
                owner,
                request.id,
                () => markRequestCancelled(request),
              )
              if (lease) {
                const stopHeartbeat = startAudioLeaseHeartbeat(WORK_DIR, lease, 3_000, () => {
                  request.cancelled = true
                  log("lock de audio perdido; corto la lectura local")
                  // No tocar speech-dispatcher: el lock perdido implica que otra
                  // instancia está hablando; solo matamos procesos propios.
                  killOwnProcesses(undefined, false)
                })
                try {
                  ok = await processRequest(request)
                } finally {
                  stopHeartbeat()
                  releaseAudioLease(WORK_DIR, lease)
                }
              }
            } catch (error: any) {
              request.failed = true
              log("error en cola:", error?.message ?? error)
            }
          }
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
      } finally {
        currentRequest = undefined
        queueRunning = false
      }
    }

    function say(text: string, sessionID: string = "default"): Promise<boolean> {
      if (muted()) return Promise.resolve(false)
      const chunks = chunk(text.trim(), 300)
      if (chunks.length === 0) return Promise.resolve(false)
      if (chunks[0].length > 120) {
        const firstPieces = chunk(chunks[0], 120)
        if (firstPieces.length > 1) chunks.splice(0, 1, ...firstPieces)
      }
      const engineLabel = engine === "piper" ? "piper" : isWindows ? "sapi" : "espeak-ng"
      log(`hablando con ${engineLabel} (${text.length} caracteres, ${chunks.length} fragmentos, velocidad x${speed}, sesión ${sessionID})`)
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
    const sessionSpeechChain = new Map<string, Promise<boolean>>()

    function scheduleSpeakLast(sessionID: string): void {
      const previous = sessionSpeechChain.get(sessionID) ?? Promise.resolve(false)
      const next = previous
        .catch(() => false)
        .then(() => speakLast(sessionID, { live: true }))
        .catch((error: any) => {
          log("error en lectura:", error?.message ?? error)
          return false
        })
      sessionSpeechChain.set(sessionID, next)
      void next.finally(() => {
        if (sessionSpeechChain.get(sessionID) === next) sessionSpeechChain.delete(sessionID)
      })
    }

    async function speakLast(
      sessionID: string,
      opts?: { force?: boolean; prefix?: string; live?: boolean },
    ): Promise<boolean> {
      const force = opts?.force === true
      if (!force && !autoRead) return false
      if (!isSessionAllowed(sessionID)) return false
      if (muted()) return false // voz apagada: no leer (ni acumular)
      try {
        const response: any = await ctx.session.context({ sessionID })
        const list: any[] = Array.isArray(response) ? response : response?.data ?? []
        const message = extractLastAssistant(list, { finalOnly })
        if (!message || !message.text) {
          if (opts?.live) debug(`sin texto final para ${sessionID}`)
          return false
        }
        if (!shouldSpeakLanguage(message.text, languageFilter)) {
          log(`omitido por idioma (${sessionID}, ${message.text.length} caracteres; languageFilter=${languageFilter})`)
          return false
        }
        const key = messageKey(sessionID, message)
        if (!force && lastSpoken.get(sessionID) === key) return false // ya leída aquí
        if (isMessageTooOld(message.at, MAX_AGE_MS, Date.now(), !force && !opts?.live)) return false // muy vieja
        if (!force && wasStoppedBefore(WORK_DIR, message.at, sessionID)) return false // ya la habías cortado
        let acquired = false
        if (!force) {
          acquired = claimLock(LOCK_DIR, key) // otra instancia la habló
          if (!acquired) return false
        }
        const spoken = truncate(clean(`${opts?.prefix ? opts.prefix + " " : ""}${message.text}`, { announceCode }), limit)
        if (!spoken) {
          if (acquired) releaseLock(LOCK_DIR, key) // no quedó nada para hablar
          return false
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
        return played
      } catch (error: any) {
        log("error:", error?.message ?? error)
        return false
      }
    }

    // --- Eventos -----------------------------------------------------------
    const controller = new AbortController()
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          signal: controller.signal,
          types: ["session.execution.succeeded", "session.idle"],
        })) {
          const type = (event as any)?.type
          // Solo los eventos que marcan fin de turno; ignora el resto del ruido.
          if (type !== "session.execution.succeeded" && type !== "session.idle") continue
          const properties = (event as any)?.properties ?? {}
          const data = (event as any)?.data ?? {}
          const sessionID = data?.sessionID ?? properties?.sessionID
          if (typeof sessionID !== "string" || !sessionID) continue
          if (!autoRead || muted() || !isSessionAllowed(sessionID)) continue
          // No bloquear el flujo de eventos mientras dura una respuesta larga.
          // La cadena por sesión reintenta el final si el primer evento llegó
          // antes de que el mensaje estuviera completo; claims y lock de audio
          // resuelven duplicados.
          scheduleSpeakLast(sessionID)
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
          setMutedFile(WORK_DIR)
          clearActiveSession(WORK_DIR)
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
            instance: INSTANCE_SHORT,
            pid: process.pid,
            muted: muted(),
            engine,
            speed,
            maxMinutes,
            autoRead,
            finalOnly,
            languageFilter,
            sessionFilter: configuredSessionFilter ?? readActiveSession(WORK_DIR) ?? null,
            cancel: readCancel(WORK_DIR) ?? null,
            audioLease: readAudioLease(WORK_DIR) ?? null,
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
          clearMutedFile(WORK_DIR)
          const sessionID = input?.sessionID
          if (typeof sessionID === "string" && sessionID) {
            writeActiveSession(WORK_DIR, sessionID)
            const played = await speakLast(sessionID, { force: true, prefix: "Voz activada." })
            if (!played) await say("Voz activada.", sessionID)
          } else {
            await say("Voz activada.", "tts-on")
          }
        },
      })
    })

    const initialFilter = configuredSessionFilter ?? readActiveSession(WORK_DIR) ?? "ninguna"
    log(`activo (motor ${engine}, velocidad x${speed}, ${limit > 0 ? `límite ${limit} caracteres` : "lectura completa"}, autoRead=${autoRead}, finalOnly=${finalOnly}, idioma=${languageFilter}, sesión=${initialFilter})`)

    return () => {
      controller.abort()
      cancel(undefined, false)
    }
  },
})

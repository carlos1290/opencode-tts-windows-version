import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs"

const LOCK_FILE = "tts-audio.lock"
const STALE_MS = 30_000

export interface AudioLease {
  owner: string
  requestID: number
  pid: number
  startedAt: number
  heartbeat: number
}

export function audioLockPath(workDir: string): string {
  return `${workDir}/${LOCK_FILE}`
}

function temporaryPath(path: string): string {
  return `${path}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
}

function removeFile(path: string): void {
  try {
    unlinkSync(path)
  } catch {
    // ya no existe
  }
}

// Publica el contenido de forma atómica y exclusiva. El hard link falla con
// EEXIST si el lock ya existe, sin dejar una ventana de archivo a medio escribir.
function publishExclusive(path: string, content: string): "ok" | "exists" | "error" {
  const temp = temporaryPath(path)
  try {
    writeFileSync(temp, content)
  } catch {
    return "error"
  }
  try {
    linkSync(temp, path)
    return "ok"
  } catch (error: any) {
    if (error?.code === "EEXIST") return "exists"
    // Fallback para sistemas de archivos sin hard links.
    try {
      writeFileSync(path, content, { flag: "wx" })
      return "ok"
    } catch (fallbackError: any) {
      return fallbackError?.code === "EEXIST" ? "exists" : "error"
    }
  } finally {
    removeFile(temp)
  }
}

function replaceAtomic(path: string, content: string): boolean {
  const temp = temporaryPath(path)
  try {
    writeFileSync(temp, content)
    renameSync(temp, path)
    return true
  } catch {
    removeFile(temp)
    return false
  }
}

function recoveryPath(path: string): string {
  return `${path}.recover`
}

function clearStaleRecovery(path: string, now: number = Date.now()): void {
  try {
    if (now - statSync(path).mtimeMs > 5_000) rmdirSync(path)
  } catch {
    // no existe o no se pudo limpiar
  }
}

// Mutex corto para serializar todas las mutaciones del lock (tomar, renovar,
// liberar, recuperar). Si otra instancia lo tiene, reintentamos unos ms.
function acquireGuard(path: string, now: number = Date.now(), timeoutMs: number = 20): boolean {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      mkdirSync(path)
      return true
    } catch (error: any) {
      if (error?.code !== "EEXIST") return false
      clearStaleRecovery(path, now)
      if (!existsSync(path)) continue
      if (Date.now() >= deadline) return false
      const spinUntil = Date.now() + 1
      while (Date.now() < spinUntil) {
        // espera corta sin ceder el event loop
      }
    }
  }
}

function releaseGuard(path: string): void {
  try {
    rmdirSync(path)
  } catch {
    // ya se limpió
  }
}

// Se llama con el guardián tomado. Relee el lock y solo borra si sigue siendo
// exactamente el lock vencido que vimos, no uno nuevo de otra instancia.
function recoverStaleLock(workDir: string, path: string, expected: AudioLease, now: number): boolean {
  const current = readAudioLease(workDir)
  if (!current || !leaseIsStale(current, now)) return false
  if (current.owner !== expected.owner || current.requestID !== expected.requestID) return false
  try {
    unlinkSync(path)
  } catch {
    // otra instancia lo liberó primero
  }
  return true
}

export function readAudioLease(workDir: string): AudioLease | undefined {
  try {
    const value = JSON.parse(readFileSync(audioLockPath(workDir), "utf8"))
    if (!value || typeof value !== "object") return undefined
    if (typeof value.owner !== "string" || !value.owner) return undefined
    if (typeof value.requestID !== "number" || !Number.isFinite(value.requestID)) return undefined
    if (typeof value.pid !== "number" || !Number.isInteger(value.pid) || value.pid <= 0) return undefined
    if (typeof value.startedAt !== "number" || typeof value.heartbeat !== "number") return undefined
    return {
      owner: value.owner,
      requestID: value.requestID,
      pid: value.pid,
      startedAt: value.startedAt,
      heartbeat: value.heartbeat,
    }
  } catch {
    return undefined
  }
}

export function leaseIsStale(lease: AudioLease | undefined, now: number = Date.now(), staleMs: number = STALE_MS): boolean {
  if (!lease) return true
  if (lease.pid !== process.pid) {
    try {
      process.kill(lease.pid, 0)
    } catch (error: any) {
      // ESRCH: el proceso murió; se puede recuperar ya.
      if (error?.code === "ESRCH") return true
      // EPERM u otro error: asumimos que sigue vivo y esperamos heartbeat.
    }
  }
  return now - lease.heartbeat > staleMs
}

// Intenta tomar el lock compartido entre todas las instancias del plugin.
// Devuelve undefined si otra instancia viva lo tiene.
export function tryAcquireAudioLease(
  workDir: string,
  owner: string,
  requestID: number,
  now: number = Date.now(),
): AudioLease | undefined {
  try {
    mkdirSync(workDir, { recursive: true })
  } catch {
    return undefined
  }
  const lease: AudioLease = {
    owner,
    requestID,
    pid: process.pid,
    startedAt: now,
    heartbeat: now,
  }
  const path = audioLockPath(workDir)
  const guard = recoveryPath(path)
  if (!acquireGuard(guard, now, 50)) return undefined
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const published = publishExclusive(path, JSON.stringify(lease))
      if (published === "ok") return lease
      if (published === "error") return undefined
      const current = readAudioLease(workDir)
      // Si el lock desapareció entre el link y la lectura, NO hay que borrar
      // nada: otra instancia pudo haber tomado el lock en ese instante.
      if (!current) continue
      if (!leaseIsStale(current, now)) return undefined
      if (!recoverStaleLock(workDir, path, current, now)) return undefined
    }
    return undefined
  } finally {
    releaseGuard(guard)
  }
}

export function renewAudioLease(workDir: string, lease: AudioLease, now: number = Date.now()): boolean {
  const path = audioLockPath(workDir)
  const guard = recoveryPath(path)
  if (!acquireGuard(guard, now, 50)) return false
  try {
    const current = readAudioLease(workDir)
    if (!current || current.owner !== lease.owner || current.requestID !== lease.requestID) return false
    const next = { ...current, heartbeat: now }
    if (!replaceAtomic(path, JSON.stringify(next))) return false
    lease.heartbeat = now
    return true
  } finally {
    releaseGuard(guard)
  }
}

export function releaseAudioLease(workDir: string, lease: AudioLease): boolean {
  const path = audioLockPath(workDir)
  const guard = recoveryPath(path)
  if (!acquireGuard(guard, Date.now(), 100)) return false
  try {
    const current = readAudioLease(workDir)
    if (!current || current.owner !== lease.owner || current.requestID !== lease.requestID) return false
    try {
      unlinkSync(path)
      return true
    } catch {
      return false
    }
  } finally {
    releaseGuard(guard)
  }
}

export function startAudioLeaseHeartbeat(
  workDir: string,
  lease: AudioLease,
  intervalMs: number = 3_000,
  onLost?: () => void,
): () => void {
  let lost = false
  const timer = setInterval(() => {
    if (lost) return
    if (!renewAudioLease(workDir, lease)) {
      lost = true
      onLost?.()
    }
  }, Math.max(100, intervalMs))
  timer.unref?.()
  return () => clearInterval(timer)
}

export async function waitForAudioLease(
  workDir: string,
  owner: string,
  requestID: number,
  shouldAbort: () => boolean = () => false,
  pollMs: number = 250,
): Promise<AudioLease | undefined> {
  for (;;) {
    if (shouldAbort()) return undefined
    const lease = tryAcquireAudioLease(workDir, owner, requestID)
    if (lease) {
      if (shouldAbort()) {
        releaseAudioLease(workDir, lease)
        return undefined
      }
      return lease
    }
    if (shouldAbort()) return undefined
    await new Promise((resolve) => setTimeout(resolve, Math.max(20, pollMs)))
  }
}

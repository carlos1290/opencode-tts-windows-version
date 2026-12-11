import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs"

const LOCK_FILE = "tts-audio.lock"
const STALE_MS = 15_000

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
  if (now - lease.heartbeat > staleMs) return true
  if (lease.pid === process.pid) return false
  try {
    process.kill(lease.pid, 0)
    return false
  } catch (error: any) {
    return error?.code !== "EPERM"
  }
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
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      writeFileSync(path, JSON.stringify(lease), { flag: "wx" })
      return lease
    } catch (error: any) {
      if (error?.code !== "EEXIST") return undefined
      const current = readAudioLease(workDir)
      if (!current || leaseIsStale(current, now)) {
        try {
          unlinkSync(path)
        } catch {
          // otra instancia lo liberó primero
        }
        continue
      }
      return undefined
    }
  }
  return undefined
}

export function renewAudioLease(workDir: string, lease: AudioLease, now: number = Date.now()): boolean {
  const current = readAudioLease(workDir)
  if (!current || current.owner !== lease.owner || current.requestID !== lease.requestID) return false
  const next = { ...current, heartbeat: now }
  try {
    writeFileSync(audioLockPath(workDir), JSON.stringify(next))
    lease.heartbeat = now
    return true
  } catch {
    return false
  }
}

export function releaseAudioLease(workDir: string, lease: AudioLease): boolean {
  const current = readAudioLease(workDir)
  if (!current || current.owner !== lease.owner || current.requestID !== lease.requestID) return false
  try {
    unlinkSync(audioLockPath(workDir))
    return true
  } catch {
    return false
  }
}

export function startAudioLeaseHeartbeat(
  workDir: string,
  lease: AudioLease,
  intervalMs: number = 3_000,
): () => void {
  const timer = setInterval(() => {
    renewAudioLease(workDir, lease)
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

import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs"

const MUTE_FILE = "tts-muted"
const ACTIVE_SESSION_FILE = "tts-active-session"
const CANCEL_FILE = "tts-cancel.json"

export type CancelScope = "all" | "session"

export interface CancelMarker {
  at: number
  scope: CancelScope
  sessionID?: string
  by?: string
}

function ensureDir(workDir: string): void {
  try {
    mkdirSync(workDir, { recursive: true })
  } catch {
    // sin permiso: las escrituras posteriores fallarán y se ignoran
  }
}

export function muteFlag(workDir: string): string {
  return `${workDir}/${MUTE_FILE}`
}

export function isMutedFile(workDir: string): boolean {
  return existsSync(muteFlag(workDir))
}

export function setMutedFile(workDir: string): void {
  ensureDir(workDir)
  try {
    writeFileSync(muteFlag(workDir), "")
  } catch {
    // el silencio valdrá solo para esta instancia
  }
}

export function clearMutedFile(workDir: string): void {
  try {
    unlinkSync(muteFlag(workDir))
  } catch {
    // no estaba apagada
  }
}

export function activeSessionPath(workDir: string): string {
  return `${workDir}/${ACTIVE_SESSION_FILE}`
}

export function readActiveSession(workDir: string): string | undefined {
  try {
    const value = readFileSync(activeSessionPath(workDir), "utf8").trim()
    return value || undefined
  } catch {
    return undefined
  }
}

export function writeActiveSession(workDir: string, sessionID: string): void {
  ensureDir(workDir)
  try {
    writeFileSync(activeSessionPath(workDir), `${sessionID}\n`)
  } catch {
    // sin permiso: la lectura automática seguirá sin sesión activa
  }
}

export function clearActiveSession(workDir: string): void {
  try {
    unlinkSync(activeSessionPath(workDir))
  } catch {
    // no había sesión activa
  }
}

export function cancelPath(workDir: string): string {
  return `${workDir}/${CANCEL_FILE}`
}

export function writeCancel(
  workDir: string,
  opts: { scope: CancelScope; sessionID?: string; by?: string },
  now: number = Date.now(),
): CancelMarker {
  ensureDir(workDir)
  const marker: CancelMarker = {
    at: now,
    scope: opts.scope,
    ...(opts.sessionID ? { sessionID: opts.sessionID } : {}),
    ...(opts.by ? { by: opts.by } : {}),
  }
  try {
    writeFileSync(cancelPath(workDir), JSON.stringify(marker))
  } catch {
    // la cancelación local sigue funcionando aunque no se pueda compartir
  }
  return marker
}

export function readCancel(workDir: string): CancelMarker | undefined {
  try {
    const value = JSON.parse(readFileSync(cancelPath(workDir), "utf8"))
    if (!value || typeof value !== "object") return undefined
    if (typeof value.at !== "number" || !Number.isFinite(value.at)) return undefined
    if (value.scope !== "all" && value.scope !== "session") return undefined
    if (value.scope === "session" && typeof value.sessionID !== "string") return undefined
    return {
      at: value.at,
      scope: value.scope,
      ...(typeof value.sessionID === "string" ? { sessionID: value.sessionID } : {}),
      ...(typeof value.by === "string" ? { by: value.by } : {}),
    }
  } catch {
    return undefined
  }
}

export function isCancelledSince(workDir: string, startedAt: number, sessionID?: string): boolean {
  const marker = readCancel(workDir)
  if (!marker || marker.at <= startedAt) return false
  if (marker.scope === "all") return true
  return Boolean(sessionID && marker.sessionID === sessionID)
}

// Para lecturas que todavía no empezaron: si el mensaje ya estaba terminado
// cuando el usuario pidió stop, no se lee después. Un mensaje nuevo (completed
// después del stop) sí se lee. /tts-on fuerza y saltea este filtro.
export function wasStoppedBefore(workDir: string, completedAt: number, sessionID?: string): boolean {
  if (!completedAt) return false
  const marker = readCancel(workDir)
  if (!marker || marker.at < completedAt) return false
  if (marker.scope === "all") return true
  return Boolean(sessionID && marker.sessionID === sessionID)
}

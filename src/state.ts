import { createHash } from "node:crypto"
import { mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "node:fs"

// Nombre de archivo seguro y estable para un ID de mensaje.
export function lockName(messageID: string): string {
  return createHash("sha256").update(messageID).digest("hex")
}

export function lockPath(lockDir: string, messageID: string): string {
  return `${lockDir}/${lockName(messageID)}`
}

// Crea un candado atómico por mensaje. Si ya existe, no reclama.
export function claim(lockDir: string, messageID: string): boolean {
  try {
    mkdirSync(lockDir, { recursive: true })
    writeFileSync(lockPath(lockDir, messageID), "", { flag: "wx" })
    return true
  } catch {
    return false
  }
}

// Libera un candado previamente reclamado. No falla si ya no existe.
export function release(lockDir: string, messageID: string): void {
  try {
    unlinkSync(lockPath(lockDir, messageID))
  } catch {
    // ya no existe
  }
}

export interface ClaimableMessage { id?: string; text: string; at: number }

// Clave estable para mensajes que no traen id: sesión + marca de tiempo + hash del texto.
export function messageKey(sessionID: string, message: ClaimableMessage): string {
  if (message.id) return String(message.id)
  const at = Number.isFinite(message.at) ? message.at : 0
  const hash = createHash("sha256").update(message.text).digest("hex").slice(0, 16)
  return `${sessionID}-${at}-${hash}`
}


// Filtro de edad opcional: no aplica a eventos en vivo ni a forzar lectura.
export function isMessageTooOld(messageAt: number, maxAgeMs: number, now: number = Date.now(), checkAge: boolean = true): boolean {
  if (!checkAge) return false
  return Boolean(messageAt && now - messageAt > maxAgeMs)
}

// Poda candados por mensaje viejos. No borra otros archivos del directorio.
export function pruneOldClaims(lockDir: string, maxAgeMs: number = 7 * 24 * 60 * 60_000, now: number = Date.now()): number {
  let removed = 0
  let entries
  try { entries = readdirSync(lockDir, { withFileTypes: true }) } catch { return 0 }
  for (const entry of entries) {
    if (!entry.isFile() || !/^[a-f0-9]{64}$/.test(entry.name)) continue
    const path = `${lockDir}/${entry.name}`
    try {
      if (now - statSync(path).mtimeMs <= maxAgeMs) continue
      unlinkSync(path)
      removed++
    } catch { /* otra instancia lo borró o no tenemos permiso */ }
  }
  return removed
}

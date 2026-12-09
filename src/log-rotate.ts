import { existsSync, renameSync, statSync, unlinkSync } from "node:fs"

export function rotateLogIfNeeded(logFile: string, maxBytes: number = 1_000_000): void {
  try {
    if (!existsSync(logFile)) return
    if (statSync(logFile).size <= maxBytes) return
    const backup = `${logFile}.1`
    try { unlinkSync(backup) } catch { /* no hay backup anterior */ }
    renameSync(logFile, backup)
  } catch {
    // no se puede rotar; seguir sin romper la voz
  }
}

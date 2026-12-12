import { mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs"

// Borra WAV/TXT viejos de ejecuciones canceladas; no toca archivos recientes de otras instancias.
export function cleanOldWavs(workDir: string): void {
  const maxAgeMs = 60 * 60_000
  try {
    mkdirSync(workDir, { recursive: true })
    for (const name of readdirSync(workDir)) {
      if (!name.startsWith("tts-")) continue
      if (!name.endsWith(".wav") && !name.endsWith(".txt")) continue
      const path = `${workDir}/${name}`
      try {
        if (Date.now() - statSync(path).mtimeMs > maxAgeMs) unlinkSync(path)
      } catch {
        // otra instancia lo borró o no tenemos permiso; seguir
      }
    }
  } catch {
    // sin acceso al directorio; no impedir que la voz intente funcionar
  }
}

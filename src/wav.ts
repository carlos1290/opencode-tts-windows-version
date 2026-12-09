import { readFileSync } from "node:fs"

// Duración en segundos de un WAV PCM; 0 si no se puede leer.
export function wavDurationSeconds(path: string): number {
  try {
    const buf = readFileSync(path)
    if (buf.length < 12 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") return 0
    let byteRate = 0
    let dataSize = 0
    let offset = 12
    while (offset + 8 <= buf.length) {
      const id = buf.toString("ascii", offset, offset + 4)
      const size = buf.readUInt32LE(offset + 4)
      const content = offset + 8
      if (id === "fmt " && content + 16 <= buf.length) byteRate = buf.readUInt32LE(content + 8)
      if (id === "data") { dataSize = size; break }
      offset = content + size + (size % 2)
    }
    if (!byteRate || !dataSize) return 0
    return dataSize / byteRate
  } catch {
    return 0
  }
}

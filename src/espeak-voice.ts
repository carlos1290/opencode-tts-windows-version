import { spawn } from "node:child_process"

export function voiceListContains(output: string, name: string, langPrefix: string = "es"): boolean {
  return output.split(/\r?\n/).some((line) => {
    const parts = line.trim().split(/\s{2,}/)
    if (parts.length < 2) return line.includes(`+${name}`)
    const voiceName = parts[0] ?? ""
    const language = parts[1] ?? ""
    const variant = parts[2] ?? ""
    const nameMatch = voiceName.endsWith(`+${name}`) || variant === name
    const langMatch = !language || language.startsWith(langPrefix)
    return nameMatch && langMatch
  })
}

// Devuelve false solo si pudimos listar voces y la pedida no aparece.
// Si no se puede verificar, no degrada por una duda técnica.
export async function espeakVoiceExists(name: string, lang: string = "es", timeoutMs: number = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    let output = ""
    let settled = false
    let proc: ReturnType<typeof spawn>
    let timer: NodeJS.Timeout | undefined
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      resolve(ok)
    }
    try {
      proc = spawn("spd-say", ["-L"], { stdio: ["ignore", "pipe", "ignore"] })
    } catch {
      return finish(true)
    }
    proc.stdout?.on("data", (chunk) => {
      if (output.length < 1_000_000) output += String(chunk).slice(0, 1_000_000 - output.length)
    })
    proc.on("error", () => finish(true))
    proc.on("close", (code) => {
      if (code !== 0 || !output) return finish(true)
      finish(voiceListContains(output, name, lang.startsWith("es") ? "es" : lang))
    })
    timer = setTimeout(() => { try { proc.kill() } catch { /* noop */ }; finish(true) }, timeoutMs)
  })
}

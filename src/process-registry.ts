import { randomUUID } from "node:crypto"
import { mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs"

export interface ProcessEntry {
  pid: number
  kind: string
  command?: string
  needle: string
  sessionID?: string
  instanceID?: string
  requestID?: number
  createdAt: number
}

export interface ProcessRegistration {
  file: string
  unregister: () => void
}

export interface KillOptions {
  sessionID?: string
  signal?: NodeJS.Signals
}

export interface KillResult {
  killed: number
  cleaned: number
  sawEspeak: boolean
}

export function processRegistryDir(workDir: string): string {
  return `${workDir}/tts-pids`
}

export function readProcCmdline(pid: number): string | undefined {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").join(" ").trim()
  } catch {
    return undefined
  }
}

export function processMatches(pid: number, needle: string, command?: string): boolean {
  if (!needle) return false
  const cmdline = readProcCmdline(pid)
  if (!cmdline) return false
  if (command && !cmdline.includes(command)) return false
  return cmdline.includes(needle)
}

export function registerProcess(workDir: string, entry: ProcessEntry): ProcessRegistration | undefined {
  if (!Number.isInteger(entry.pid) || entry.pid <= 0 || !entry.needle) return undefined
  const dir = processRegistryDir(workDir)
  try {
    mkdirSync(dir, { recursive: true })
  } catch {
    return undefined
  }
  const file = `${dir}/${process.pid}-${randomUUID()}.json`
  try {
    writeFileSync(file, JSON.stringify(entry))
  } catch {
    return undefined
  }
  return {
    file,
    unregister: () => {
      try {
        unlinkSync(file)
      } catch {
        // ya se limpió desde otra instancia
      }
    },
  }
}

function removeFile(path: string): void {
  try {
    unlinkSync(path)
  } catch {
    // ya no existe
  }
}

// Mata solo procesos que siguen coincidiendo con el needle registrado.
// Nunca toca el proceso actual ni un PID reciclado por otra aplicación.
export function killRegistered(workDir: string, opts: KillOptions = {}): KillResult {
  const result: KillResult = { killed: 0, cleaned: 0, sawEspeak: false }
  let names: string[]
  try {
    names = readdirSync(processRegistryDir(workDir))
  } catch {
    return result
  }
  for (const name of names) {
    if (!name.endsWith(".json")) continue
    const path = `${processRegistryDir(workDir)}/${name}`
    let entry: ProcessEntry
    try {
      entry = JSON.parse(readFileSync(path, "utf8"))
    } catch {
      removeFile(path)
      result.cleaned++
      continue
    }
    if (!entry || typeof entry !== "object") {
      removeFile(path)
      result.cleaned++
      continue
    }
    if (opts.sessionID !== undefined && entry.sessionID !== opts.sessionID) continue
    if (!Number.isInteger(entry.pid) || entry.pid <= 0 || entry.pid === process.pid || !entry.needle) {
      removeFile(path)
      result.cleaned++
      continue
    }
    if (!processMatches(entry.pid, entry.needle, typeof entry.command === "string" ? entry.command : undefined)) {
      removeFile(path)
      result.cleaned++
      continue
    }
    if (entry.kind === "espeak") result.sawEspeak = true
    try {
      process.kill(entry.pid, opts.signal ?? "SIGTERM")
      result.killed++
    } catch {
      // ya terminó o no tenemos permiso
    }
    removeFile(path)
    result.cleaned++
  }
  return result
}

// --- Limpieza del texto para que sea agradable de escuchar ---------------

export function clean(raw: string, opts: { announceCode?: boolean } = {}): string {
  const codePlaceholder = opts.announceCode ? " Bloque de código omitido. " : " "
  let text = raw
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, " ")
    .replace(/<reasoning\b[^>]*>[\s\S]*?<\/reasoning>/gi, " ")
    .replace(/<analysis\b[^>]*>[\s\S]*?<\/analysis>/gi, " ")
    .replace(/<tool_call\b[^>]*>[\s\S]*?<\/tool_call>/gi, " ")
    .replace(/<tool_result\b[^>]*>[\s\S]*?<\/tool_result>/gi, " ")
    .replace(/```[\s\S]*?(```|$)/g, codePlaceholder) // bloques de código
    .replace(/`[^`\n]*`/g, " ") // código en línea
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ") // imágenes markdown
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // enlaces: dejar solo el texto
    .replace(/https?:\/\/\S+/g, " ") // URLs sueltas

  text = markdownTablesToSpeech(text)

  return text
    .replace(/^\s*>\s?/gm, "") // citas
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(.+)$/gm, (_match, content: string) => {
      return `${content}${/[.!?…:;]$/.test(content.trim()) ? "" : "."}`
    })
    .replace(/(^|[\s(])((?:\/|~\/|\.{1,2}\/|[\w.@+-]+\/)?[\w.@+-]+(?:\/[\w.@+-]+)+)/g, replacePathWithName)
    // Moneda antes de símbolos genéricos.
    .replace(/\b(?:US\$|U\$S|USD)\s*(\d(?:[\d.]*\d)?(?:,\d+)?)/gi, "$1 dólares")
    .replace(/\b(?:AR\$|ARS)\s*(\d(?:[\d.]*\d)?(?:,\d+)?)/gi, "$1 pesos")
    .replace(/\$\s*(\d(?:[\d.]*\d)?(?:,\d+)?)/g, "$1 pesos")
    .replace(/(\d(?:[\d.]*\d)?(?:,\d+)?)\s*\$/g, "$1 pesos")
    .replace(/€\s*(\d(?:[\d.]*\d)?(?:,\d+)?)/g, "$1 euros")
    .replace(/(\d(?:[\d.]*\d)?(?:,\d+)?)\s*€/g, "$1 euros")
    .replace(/(\d[\d.,]*)\s*%/g, "$1 por ciento")
    .replace(/%/g, " por ciento")
    .replace(/\s*&\s*/g, " y ")
    .replace(/\s*\+\s*/g, " más ")
    .replace(/\s*=\s*/g, " igual a ")
    .replace(/\s*<\s*/g, " menor que ")
    .replace(/\s*>\s*/g, " mayor que ")
    .replace(/[→⇒]/g, " hacia ")
    .replace(/[^\p{L}\p{N}\p{P}\p{Zs}]/gu, " ") // emojis, símbolos, arrows
    .replace(/[#*_~|]+/g, " ") // markdown restante
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-–—]+\s*/, "") // que no empiece con un guion
}

function replacePathWithName(match: string, prefix: string, path: string): string {
  const parts = String(path).split("/").filter(Boolean)
  const name = parts.pop() ?? String(path)
  return `${prefix}${name}`
}

function cells(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim())
}

function isSeparator(line: string): boolean {
  const parts = cells(line)
  return parts.length > 0 && parts.every((cell) => cell === "" || /^:?-{3,}:?$/.test(cell))
}

function markdownTablesToSpeech(raw: string): string {
  const lines = raw.split(/\n/)
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.includes("|")) { out.push(line); i++; continue }
    let j = i
    const group: string[] = []
    while (j < lines.length && lines[j].includes("|")) { group.push(lines[j]); j++ }
    if (group.length >= 2 && isSeparator(group[1])) {
      const headers = cells(group[0])
      const body = group.slice(2).filter((row) => !isSeparator(row))
      const rows = body.map((row, index) => {
        const values = cells(row)
        const labeled = values.map((value, column) => headers[column] ? `${headers[column]}: ${value}` : value).filter(Boolean)
        return `Fila ${index + 1}: ${labeled.join("; ")}.`
      })
      out.push(...(rows.length ? rows : [cells(group[0]).filter(Boolean).join(", ")]))
    } else if (group.length >= 1 && group.some(isSeparator)) {
      out.push(...group.filter((row) => !isSeparator(row)).map((row) => cells(row).filter(Boolean).join(", ")))
    } else {
      out.push(...group.map((row) => cells(row).filter(Boolean).join(", ")))
    }
    i = j
  }
  return out.join("\n")
}

// Recorta al límite configurado (0 = sin límite), cortando en un espacio si es posible.
export function truncate(text: string, limit: number = 0): string {
  if (limit <= 0 || text.length <= limit) return text
  const cut = text.slice(0, limit)
  const space = cut.lastIndexOf(" ")
  const part = space > limit * 0.6 ? cut.slice(0, space) : cut
  return part.replace(/[,;:.]+$/, "") + "."
}

// --- Detección de la última respuesta del asistente -------------------
export interface ExtractedMessage { id?: string; text: string; at: number }
export interface ExtractOptions { finalOnly?: boolean }

function messageKind(entry: any): string | undefined {
  const info = entry?.info ?? entry
  return info?.role ?? info?.type ?? entry?.role ?? entry?.type
}

export function extract(entry: any, opts: ExtractOptions = {}): ExtractedMessage | undefined {
  const info = entry?.info ?? entry
  if (messageKind(entry) !== "assistant") return undefined
  const parts = info?.parts ?? info?.content ?? []
  const list = Array.isArray(parts) ? parts : []
  const time = info?.time ?? entry?.time ?? {}
  const at = Number(time.completed ?? time.streamed ?? time.created ?? 0)
  if (opts.finalOnly) {
    const finish = String(info?.finish ?? entry?.finish ?? "").toLowerCase()
    const hasTool = list.some((part: any) => {
      const type = String(part?.type ?? "").toLowerCase()
      return type === "tool" || type === "tool-call" || type === "tool_call" || type === "tool-result" || type === "tool_result"
    })
    if (finish === "tool-calls" || finish === "tool_calls") return undefined
    if (!finish && hasTool) return undefined
    if (!finish && !Number(time.completed ?? 0)) return undefined // todavía en streaming
  }
  const text = list
    .filter((part: any) => part?.type === "text")
    .map((part: any) => part?.text ?? "")
    .join("\n")
    .trim()
  return { id: info?.id ?? entry?.id, text, at }
}

// La respuesta más nueva del asistente manda. Si es intermedia, vacía o no
// tiene texto, no se retrocede a una respuesta final vieja por accidente.
export function extractLastAssistant(list: any[], opts: ExtractOptions = {}): ExtractedMessage | undefined {
  for (let i = list.length - 1; i >= 0; i--) {
    if (messageKind(list[i]) !== "assistant") continue
    const message = extract(list[i], opts)
    if (!message || !message.text) return undefined
    return message
  }
  return undefined
}

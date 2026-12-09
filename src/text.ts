// --- Limpieza del texto para que sea agradable de escuchar ---------------

export function clean(raw: string): string {
  return raw
    .replace(/```[\s\S]*?(```|$)/g, " ") // bloques de código
    .replace(/`[^`\n]*`/g, " ") // código en línea
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ") // imágenes markdown
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // enlaces: dejar solo el texto
    .replace(/https?:\/\/\S+/g, " ") // URLs sueltas
    .replace(/(^|[\s(])((?:\/|~\/|\.{1,2}\/)?[\w.@+-]+(?:\/[\w.@+-]+)+)/g, "$1 ") // rutas de archivo
    .replace(/[→⇒]/g, " hacia ")
    .replace(/[^\p{L}\p{N}\p{P}\p{Zs}]/gu, " ") // emojis, símbolos, arrows
    .replace(/[#>*_~|]+/g, " ") // markdown restante
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-–—]+/, "") // que no empiece con un guion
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

export function extract(entry: any): ExtractedMessage | undefined {
  const info = entry?.info ?? entry
  const kind = info?.role ?? info?.type ?? entry?.role ?? entry?.type
  if (kind !== "assistant") return undefined
  const parts = info?.parts ?? info?.content ?? []
  const text = (Array.isArray(parts) ? parts : [])
    .filter((part: any) => part?.type === "text")
    .map((part: any) => part?.text ?? "")
    .join("\n")
    .trim()
  const time = info?.time ?? entry?.time ?? {}
  const at = Number(time.completed ?? time.streamed ?? time.created ?? 0)
  return { id: info?.id ?? entry?.id, text, at }
}

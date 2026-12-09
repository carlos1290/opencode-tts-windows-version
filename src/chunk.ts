// Divide texto en fragmentos cortos, cortando por oraciones cuando se puede.
export function chunk(text: string, maxChars: number = 300): string[] {
  const input = text.replace(/\s+/g, " ").trim()
  if (!input) return []
  const max = Math.max(50, maxChars)
  const sentences = input.split(/(?<=[.!?…])\s+|\n+/u).filter(Boolean)
  const pieces: string[] = []

  for (const sentence of sentences) {
    if (sentence.length <= max) pieces.push(sentence)
    else pieces.push(...splitLong(sentence, max))
  }

  const chunks: string[] = []
  let current = ""
  for (const piece of pieces) {
    const candidate = current ? `${current} ${piece}` : piece
    if (candidate.length <= max) {
      current = candidate
    } else {
      if (current) chunks.push(current)
      current = piece
    }
  }
  if (current) chunks.push(current)
  return chunks
}

function splitLong(sentence: string, max: number): string[] {
  const out: string[] = []
  let rest = sentence.trim()
  while (rest.length > max) {
    let cut = -1
    for (const separator of [", ", "; ", ": ", " - "]) {
      const index = rest.lastIndexOf(separator, max - 1)
      if (index > cut) cut = index + separator.length - 1
    }
    if (cut < max * 0.4) cut = rest.lastIndexOf(" ", max - 1)
    if (cut < max * 0.4) cut = max
    out.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) out.push(rest)
  return out
}

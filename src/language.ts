export type LanguageFilter = "any" | "es"

const SPANISH_WORDS = new Set(
  `el la los las un una unos unas de del al que y o en es son era fue ser estar para por con sin no se su sus lo le les me te nos os mi mis tu tus este esta estos estas eso esa esos esas como mas pero muy tambien hay donde cuando quien porque sobre entre hasta desde todo todos toda todas otro otra otros otras hacer tiene tienen puede pueden debe deben esto esos esas cual cuales quien quienes mientras aunque ademas solo tambien ahora aqui alli asi cada cualquier mismo misma mucha mucho muchos muchas poco pocos poca pocas antes despues durante contra hacia segun sin sobre tras vosotros nosotros ellas ellos ella el usted ustedes`
    .trim()
    .split(/\s+/),
)

const ENGLISH_WORDS = new Set(
  `the and is are was were be been being have has had do does did will would can could should may might must shall of to in for on at by with from as it its this that these those there their they you your we our he she his her him i not if then than so what which who when where how all any each more most other some such only own same very just about into over after before because through between under again also here why now new one two first last next make made get got see look find found check test tests result results value values data need needs want wants work works working use used using run runs running file files code output command error errors failed missing module install yes ok hello thanks please understand problem problems`
    .trim()
    .split(/\s+/),
)

function normalizeForWords(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
}

// Heurística conservadora: solo descarta cuando hay evidencia clara de inglés.
// El texto ambiguo o técnico corto se deja pasar.
export function isLikelyEnglish(text: string): boolean {
  const words = normalizeForWords(text).match(/[a-z]+/g) ?? []
  if (words.length < 2) return false
  let spanish = 0
  let english = 0
  for (const word of words) {
    if (SPANISH_WORDS.has(word)) spanish++
    if (ENGLISH_WORDS.has(word)) english++
  }
  if (/[¿¡ñáéíóúü]/i.test(text)) spanish += 3
  if (english < 2) return false
  return english > spanish * 1.35
}

export function shouldSpeakLanguage(text: string, filter: LanguageFilter): boolean {
  if (filter === "any") return true
  return !isLikelyEnglish(text)
}

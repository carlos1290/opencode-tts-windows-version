import test from "node:test"
import assert from "node:assert/strict"
import { isLikelyEnglish, shouldSpeakLanguage } from "../src/language.ts"

test("detecta inglés claro y no descarta español", () => {
  assert.equal(isLikelyEnglish("The assistant will run the command and install the module."), true)
  assert.equal(isLikelyEnglish("El asistente va a ejecutar el comando y mostrar el resultado."), false)
  assert.equal(isLikelyEnglish("El plugin usa Prisma y ejecuta el comando en el proyecto."), false)
})

test("el texto ambiguo o técnico corto no se descarta", () => {
  assert.equal(isLikelyEnglish("Prisma Client"), false)
  assert.equal(isLikelyEnglish("Listo."), false)
  assert.equal(isLikelyEnglish("No errors found."), true)
})

test("languageFilter es descarta inglés y any lo permite", () => {
  const english = "Run the tests and check the output."
  assert.equal(shouldSpeakLanguage(english, "es"), false)
  assert.equal(shouldSpeakLanguage(english, "any"), true)
  assert.equal(shouldSpeakLanguage("El test pasó correctamente.", "es"), true)
})

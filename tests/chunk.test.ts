import test from "node:test"
import assert from "node:assert/strict"
import { chunk } from "../src/chunk.ts"

test("chunk keeps short text intact", () => {
  assert.deepEqual(chunk("Hola. ¿Cómo estás? Bien.", 300), ["Hola. ¿Cómo estás? Bien."])
})

test("chunk splits by sentences and max length", () => {
  const sentence = "Esta es una oración bastante larga. "
  const text = sentence.repeat(20).trim()
  const chunks = chunk(text, 120)
  assert.ok(chunks.length > 1)
  assert.ok(chunks.every((part) => part.length <= 120))
  assert.ok(chunks.join(" ").includes("oración"))
})

test("chunk hard-wraps a long sentence without losing content", () => {
  const text = `palabra ${"x".repeat(500)} final`
  const chunks = chunk(text, 80)
  assert.ok(chunks.length > 1)
  assert.ok(chunks.every((part) => part.length <= 80))
  assert.ok(chunks.join(" ").includes("final"))
})

test("chunk handles punctuation and whitespace", () => {
  const chunks = chunk("Uno.  Dos?   Tres! Cuatro… Cinco.", 300)
  assert.deepEqual(chunks, ["Uno. Dos? Tres! Cuatro… Cinco."])
})

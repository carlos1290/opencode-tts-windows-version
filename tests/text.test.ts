import test from "node:test"
import assert from "node:assert/strict"
import { clean, truncate, extract } from "../src/text.ts"

test("clean removes markdown, code, urls and strips leading dashes", () => {
  assert.equal(clean("**Hola** `x`"), "Hola")
  assert.equal(clean("```\nconst a = 1\n```\nFin"), "Fin")
  assert.equal(clean("[OpenCode](https://opencode.ai)"), "OpenCode")
  assert.equal(clean("mira https://example.com/foo"), "mira")
  assert.equal(clean("-hola"), "hola")
  assert.equal(clean("hola → chau"), "hola hacia chau")
})

test("clean returns empty string for code-only responses", () => {
  assert.equal(clean("```ts\nconst n: number = 1\n```"), "")
})

test("truncate keeps full text when limit is 0", () => {
  const text = "una frase larga ".repeat(100)
  assert.equal(truncate(text, 0), text)
})

test("truncate cuts at a space when possible and appends a period", () => {
  const result = truncate("uno dos tres cuatro cinco seis siete", 20)
  assert.ok(result.length <= 21)
  assert.ok(result.endsWith("."))
  assert.ok(!result.endsWith(".."))
})

test("extract only accepts assistant messages and joins text parts", () => {
  const message = {
    id: "m1",
    type: "assistant",
    time: { created: 100, completed: 200 },
    content: [
      { type: "text", text: "hola" },
      { type: "tool", name: "x" },
      { type: "text", text: "chau" },
    ],
  }
  assert.deepEqual(extract(message), { id: "m1", text: "hola\nchau", at: 200 })
  assert.equal(extract({ type: "user", content: [{ type: "text", text: "x" }] }), undefined)
})


test("clean reads currency and common symbols", () => {
  const spoken = clean("Costo $100, $1.500, US$50, €20. Tengo 50%, a&b, x+1, a=b, a<b, a>b.")
  assert.match(spoken, /100 pesos/)
  assert.match(spoken, /1\.500 pesos/)
  assert.match(spoken, /50 dólares/)
  assert.match(spoken, /20 euros/)
  assert.match(spoken, /50 por ciento/)
  assert.match(spoken, /a y b/)
  assert.match(spoken, /x más 1/)
  assert.match(spoken, /a igual a b/)
  assert.match(spoken, /a menor que b/)
  assert.match(spoken, /a mayor que b/)
})

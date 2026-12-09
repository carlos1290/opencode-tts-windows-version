import test from "node:test"
import assert from "node:assert/strict"
import { clean } from "../src/text.ts"

test("clean reads markdown tables row by row", () => {
  const table = `
| Producto | Precio | Stock |
| --- | ---: | :---: |
| Manzana | $100 | 3 |
| Pera | $120 | 4 |
`
  const spoken = clean(table)
  assert.match(spoken, /Fila 1: Producto: Manzana; Precio: 100 pesos; Stock: 3/)
  assert.match(spoken, /Fila 2: Producto: Pera; Precio: 120 pesos; Stock: 4/)
})

test("clean reads markdown lists without losing content", () => {
  const spoken = clean("- uno\n- dos\n1. tres\n2. cuatro")
  assert.match(spoken, /uno\. dos\. tres\. cuatro\./)
})

test("clean keeps inline paths inside phrases speakable", () => {
  const spoken = clean("Abrí src/index.ts y también ~/proyecto/docs/PLAN.md para verlo.")
  assert.match(spoken, /Abrí index\.ts/)
  assert.match(spoken, /PLAN\.md/)
  assert.doesNotMatch(spoken, /src\/index\.ts/)
})

test("clean can announce omitted code blocks", () => {
  assert.match(clean("```ts\nconst n = 1\n```", { announceCode: true }), /Bloque de código omitido/)
  assert.equal(clean("```ts\nconst n = 1\n```"), "")
})

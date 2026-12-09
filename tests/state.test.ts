import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, existsSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { claim, release, messageKey, lockName } from "../src/state.ts"

function tempLockDir(): string {
  return mkdtempSync(join(tmpdir(), "tts-state-test-"))
}

test("claim is atomic per message and release removes the lock", () => {
  const dir = tempLockDir()
  assert.equal(claim(dir, "msg_1"), true)
  assert.equal(claim(dir, "msg_1"), false)
  assert.equal(readdirSync(dir).length, 1)
  release(dir, "msg_1")
  assert.equal(existsSync(join(dir, lockName("msg_1"))), false)
  assert.equal(claim(dir, "msg_1"), true)
})

test("release never throws when the lock does not exist", () => {
  const dir = tempLockDir()
  assert.doesNotThrow(() => release(dir, "nope"))
})

test("message ids cannot escape the lock directory", () => {
  assert.equal(lockName("../../etc/passwd").includes("/"), false)
})

test("messageKey uses id when present and a stable fallback when not", () => {
  const withId = messageKey("s1", { id: "m1", text: "hola", at: 1 })
  assert.equal(withId, "m1")
  const a = messageKey("s1", { text: "hola", at: 1 })
  const b = messageKey("s1", { text: "hola", at: 1 })
  const c = messageKey("s1", { text: "chau", at: 1 })
  assert.equal(a, b)
  assert.notEqual(a, c)
})

test("isMessageTooOld skips old messages only when age checks are enabled", async () => {
  const { isMessageTooOld } = await import("../src/state.ts")
  const now = 1_000_000
  assert.equal(isMessageTooOld(1, 500, now, true), true)
  assert.equal(isMessageTooOld(1, 500, now, false), false) // eventos en vivo
  assert.equal(isMessageTooOld(1, 500, now, true), true)
  assert.equal(isMessageTooOld(0, 500, now, true), false)
  assert.equal(isMessageTooOld(now - 100, 500, now, true), false)
})

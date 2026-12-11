import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  clearActiveSession,
  clearMutedFile,
  isCancelledSince,
  isMutedFile,
  readActiveSession,
  readCancel,
  setMutedFile,
  wasStoppedBefore,
  writeActiveSession,
  writeCancel,
} from "../src/control.ts"

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "tts-control-test-"))
}

test("mute persistente se prende y se apaga", () => {
  const dir = tempDir()
  assert.equal(isMutedFile(dir), false)
  setMutedFile(dir)
  assert.equal(isMutedFile(dir), true)
  clearMutedFile(dir)
  assert.equal(isMutedFile(dir), false)
  assert.doesNotThrow(() => clearMutedFile(dir))
})

test("sesión activa se guarda, lee y limpia", () => {
  const dir = tempDir()
  assert.equal(readActiveSession(dir), undefined)
  writeActiveSession(dir, "ses_123")
  assert.equal(readActiveSession(dir), "ses_123")
  clearActiveSession(dir)
  assert.equal(readActiveSession(dir), undefined)
  assert.doesNotThrow(() => clearActiveSession(dir))
})

test("cancelación global corta solo pedidos anteriores", () => {
  const dir = tempDir()
  writeCancel(dir, { scope: "all", by: "test" }, 1_000)
  assert.equal(readCancel(dir)?.scope, "all")
  assert.equal(isCancelledSince(dir, 900), true)
  assert.equal(isCancelledSince(dir, 1_000), false)
  assert.equal(isCancelledSince(dir, 1_100), false)
})

test("cancelación por sesión no corta otras sesiones", () => {
  const dir = tempDir()
  writeCancel(dir, { scope: "session", sessionID: "s1" }, 2_000)
  assert.equal(isCancelledSince(dir, 1_000, "s1"), true)
  assert.equal(isCancelledSince(dir, 1_000, "s2"), false)
  assert.equal(isCancelledSince(dir, 2_500, "s1"), false)
  assert.equal(isCancelledSince(dir, 1_000), false)
})

test("un mensaje terminado antes del stop no se lee después", () => {
  const dir = tempDir()
  writeCancel(dir, { scope: "all" }, 2_000)
  assert.equal(wasStoppedBefore(dir, 1_500), true)
  assert.equal(wasStoppedBefore(dir, 2_000), true)
  assert.equal(wasStoppedBefore(dir, 2_500), false)
  assert.equal(wasStoppedBefore(dir, 0), false)
  writeCancel(dir, { scope: "session", sessionID: "s1" }, 3_000)
  assert.equal(wasStoppedBefore(dir, 2_500, "s1"), true)
  assert.equal(wasStoppedBefore(dir, 2_500, "s2"), false)
})

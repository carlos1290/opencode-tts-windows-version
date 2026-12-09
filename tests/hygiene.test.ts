import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, existsSync, utimesSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pruneOldClaims } from "../src/state.ts"
import { rotateLogIfNeeded } from "../src/log-rotate.ts"
import { voiceListContains } from "../src/espeak-voice.ts"

test("pruneOldClaims removes locks older than seven days only", () => {
  const dir = mkdtempSync(join(tmpdir(), "tts-locks-test-"))
  const oldLock = join(dir, "a".repeat(64))
  const newLock = join(dir, "b".repeat(64))
  const other = join(dir, "old.txt")
  for (const file of [oldLock, newLock, other]) writeFileSync(file, "x")
  const old = new Date(Date.now() - 8 * 24 * 60 * 60_000)
  utimesSync(oldLock, old, old)
  utimesSync(other, old, old)
  assert.equal(pruneOldClaims(dir, 7 * 24 * 60 * 60_000, Date.now()), 1)
  assert.equal(existsSync(oldLock), false)
  assert.equal(existsSync(newLock), true)
  assert.equal(existsSync(other), true)
})

test("rotateLogIfNeeded rotates only when the log is too large", () => {
  const dir = mkdtempSync(join(tmpdir(), "tts-log-test-"))
  const log = join(dir, "tts-debug.log")
  writeFileSync(log, "x".repeat(100))
  rotateLogIfNeeded(log, 200)
  assert.equal(existsSync(`${log}.1`), false)
  writeFileSync(log, "x".repeat(300))
  rotateLogIfNeeded(log, 200)
  assert.equal(existsSync(log), false)
  assert.equal(existsSync(`${log}.1`), true)
})

test("voiceListContains finds Spanish +Alicia voice", () => {
  const line = "   Spanish (Latin America)+Alicia                   es-419                   Alicia"
  assert.equal(voiceListContains(line, "Alicia", "es"), true)
  assert.equal(voiceListContains(line, "NotAlicia", "es"), false)
})

import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, existsSync, utimesSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { cleanOldWavs } from "../src/cleanup.ts"

test("cleanOldWavs removes old tts WAV and TXT files only", () => {
  const dir = mkdtempSync(join(tmpdir(), "tts-cleanup-test-"))
  const oldWav = join(dir, "tts-1.wav")
  const newWav = join(dir, "tts-2.wav")
  const other = join(dir, "other.wav")
  const oldTxt = join(dir, "tts-3.txt")
  const newTxt = join(dir, "tts-4.txt")
  for (const file of [oldWav, newWav, other, oldTxt, newTxt]) writeFileSync(file, "x")
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60_000)
  utimesSync(oldWav, twoHoursAgo, twoHoursAgo)
  utimesSync(other, twoHoursAgo, twoHoursAgo)
  utimesSync(oldTxt, twoHoursAgo, twoHoursAgo)
  cleanOldWavs(dir)
  assert.equal(existsSync(oldWav), false)
  assert.equal(existsSync(newWav), true)
  assert.equal(existsSync(other), true)
  assert.equal(existsSync(oldTxt), false)
  assert.equal(existsSync(newTxt), true)
})

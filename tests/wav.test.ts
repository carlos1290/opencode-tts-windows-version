import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { wavDurationSeconds } from "../src/wav.ts"

test("wavDurationSeconds reads PCM WAV duration", () => {
  const dir = mkdtempSync(join(tmpdir(), "tts-wav-test-"))
  const path = join(dir, "a.wav")
  const sampleRate = 1000
  const byteRate = sampleRate * 2
  const dataSize = byteRate // 1 segundo
  const header = Buffer.alloc(44)
  header.write("RIFF", 0)
  header.writeUInt32LE(36 + dataSize, 4)
  header.write("WAVE", 8)
  header.write("fmt ", 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(byteRate, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write("data", 36)
  header.writeUInt32LE(dataSize, 40)
  writeFileSync(path, Buffer.concat([header, Buffer.alloc(dataSize)]))
  assert.ok(Math.abs(wavDurationSeconds(path) - 1) < 0.001)
})

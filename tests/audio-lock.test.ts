import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  audioLockPath,
  leaseIsStale,
  readAudioLease,
  releaseAudioLease,
  renewAudioLease,
  tryAcquireAudioLease,
  waitForAudioLease,
} from "../src/audio-lock.ts"

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "tts-audio-lock-test-"))
}

test("un solo dueño puede tomar el lock de audio", () => {
  const dir = tempDir()
  const first = tryAcquireAudioLease(dir, "instance-a", 1)
  assert.ok(first)
  assert.equal(tryAcquireAudioLease(dir, "instance-b", 2), undefined)
  assert.equal(readAudioLease(dir)?.owner, "instance-a")
})

test("solo el dueño renueva y libera el lock", () => {
  const dir = tempDir()
  const lease = tryAcquireAudioLease(dir, "instance-a", 1)!
  const other = { ...lease, owner: "instance-b" }
  assert.equal(renewAudioLease(dir, other), false)
  assert.equal(releaseAudioLease(dir, other), false)
  assert.equal(renewAudioLease(dir, lease), true)
  assert.equal(releaseAudioLease(dir, lease), true)
  assert.equal(readAudioLease(dir), undefined)
})

test("un lock viejo de un proceso muerto se puede recuperar", () => {
  const dir = tempDir()
  writeFileSync(audioLockPath(dir), JSON.stringify({
    owner: "dead",
    requestID: 1,
    pid: 999_999,
    startedAt: 1,
    heartbeat: Date.now() - 60_000,
  }))
  assert.equal(leaseIsStale(readAudioLease(dir)), true)
  const lease = tryAcquireAudioLease(dir, "instance-b", 2)
  assert.ok(lease)
  assert.equal(readAudioLease(dir)?.owner, "instance-b")
  releaseAudioLease(dir, lease)
})

test("esperar el lock no bloquea si se cancela", async () => {
  const dir = tempDir()
  const held = tryAcquireAudioLease(dir, "instance-a", 1)!
  let abort = false
  const waiting = waitForAudioLease(dir, "instance-b", 2, () => abort, 20)
  setTimeout(() => { abort = true }, 30)
  assert.equal(await waiting, undefined)
  releaseAudioLease(dir, held)
})

test("el lock se libera y el siguiente puede hablar", async () => {
  const dir = tempDir()
  const held = tryAcquireAudioLease(dir, "instance-a", 1)!
  const waiting = waitForAudioLease(dir, "instance-b", 2, () => false, 20)
  setTimeout(() => releaseAudioLease(dir, held), 30)
  const lease = await waiting
  assert.ok(lease)
  assert.equal(lease?.owner, "instance-b")
  releaseAudioLease(dir, lease!)
})

import test from "node:test"
import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { killRegistered, processMatches, processRegistryDir, registerProcess } from "../src/process-registry.ts"

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "tts-process-registry-test-"))
}

test("registrar y desregistrar deja el directorio limpio", () => {
  const dir = tempDir()
  const registration = registerProcess(dir, {
    pid: process.pid,
    kind: "test",
    needle: "no-existe-en-esta-cmdline",
    createdAt: Date.now(),
  })
  assert.ok(registration)
  assert.equal(readdirSync(processRegistryDir(dir)).length, 1)
  registration!.unregister()
  assert.equal(readdirSync(processRegistryDir(dir)).length, 0)
})

test("killRegistered no mata un PID reciclado y limpia el archivo", () => {
  const dir = tempDir()
  registerProcess(dir, {
    pid: process.pid,
    kind: "test",
    needle: "no-existe-en-esta-cmdline",
    createdAt: Date.now(),
  })
  const result = killRegistered(dir)
  assert.equal(result.killed, 0)
  assert.equal(result.cleaned, 1)
  assert.equal(readdirSync(processRegistryDir(dir)).length, 0)
})

test("killRegistered limpia archivos inválidos", () => {
  const dir = tempDir()
  mkdirSync(processRegistryDir(dir), { recursive: true })
  writeFileSync(join(processRegistryDir(dir), "basura.json"), "no es json")
  const result = killRegistered(dir)
  assert.equal(result.cleaned, 1)
})

test("processMatches exige el needle exacto", () => {
  assert.equal(processMatches(process.pid, "no-existe-en-esta-cmdline"), false)
  assert.equal(processMatches(999_999, "cualquiera"), false)
})

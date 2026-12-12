import test from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  WINDOWS_PLAY_SCRIPT,
  WINDOWS_SAY_SCRIPT,
  choosePiper,
  ensureWindowsHelpers,
  isWindows,
  piperBinCandidates,
  piperVoiceCandidates,
  windowsHelperPaths,
  windowsPlayArgs,
  windowsSayArgs,
} from "../src/platform.ts"

test("los helpers usan SoundPlayer y SAPI", () => {
  assert.match(WINDOWS_PLAY_SCRIPT, /System\.Media\.SoundPlayer/)
  assert.match(WINDOWS_PLAY_SCRIPT, /PlaySync/)
  assert.match(WINDOWS_SAY_SCRIPT, /System\.Speech/)
  assert.match(WINDOWS_SAY_SCRIPT, /Culture\.Name -like "es\*"/)
  assert.match(WINDOWS_SAY_SCRIPT, /SelectVoice/)
})

test("ensureWindowsHelpers escribe ambos scripts y es idempotente", () => {
  const dir = mkdtempSync(join(tmpdir(), "tts-windows-helpers-"))
  const paths = ensureWindowsHelpers(dir)
  assert.deepEqual(paths, windowsHelperPaths(dir))
  assert.equal(readFileSync(paths.play, "utf8"), WINDOWS_PLAY_SCRIPT)
  assert.equal(readFileSync(paths.say, "utf8"), WINDOWS_SAY_SCRIPT)
  ensureWindowsHelpers(dir)
  assert.ok(existsSync(paths.play))
  assert.ok(existsSync(paths.say))
})

test("los argumentos de PowerShell usan -File y dejan la ruta en la cmdline", () => {
  const play = windowsPlayArgs("C:\\tmp\\play.ps1", "C:\\tmp\\a.wav")
  assert.deepEqual(play.slice(-2), ["C:\\tmp\\play.ps1", "C:\\tmp\\a.wav"])
  assert.ok(play.includes("-ExecutionPolicy"))
  assert.ok(play.includes("-WindowStyle"))

  const say = windowsSayArgs("C:\\tmp\\say.ps1", "C:\\tmp\\a.txt", "Microsoft Sabina Desktop", 3)
  assert.deepEqual(say.slice(-3), ["C:\\tmp\\a.txt", "Microsoft Sabina Desktop", "3"])
  const auto = windowsSayArgs("s.ps1", "a.txt", undefined, 0)
  assert.deepEqual(auto.slice(-2), ["", "0"])
  const clamped = windowsSayArgs("s.ps1", "a.txt", "", -7.8)
  assert.equal(clamped.at(-1), "-7")
})

test("choosePiper respeta las rutas explícitas", () => {
  const chosen = choosePiper("C:\\piper\\piper.exe", "C:\\voices\\v.onnx", { LOCALAPPDATA: "C:\\Local" }, "C:\\Users\\u")
  assert.equal(chosen.bin, "C:\\piper\\piper.exe")
  assert.equal(chosen.voice, "C:\\voices\\v.onnx")
})

test("las rutas candidatas de Piper son absolutas", { skip: !isWindows }, () => {
  const bins = piperBinCandidates({ LOCALAPPDATA: "C:\\Local" }, "C:\\Users\\u")
  const voices = piperVoiceCandidates({ LOCALAPPDATA: "C:\\Local" }, "C:\\Users\\u")
  assert.ok(bins.every((path) => path.endsWith("piper.exe")))
  assert.ok(bins[0].startsWith("C:\\Local"))
  assert.ok(voices.every((path) => path.endsWith("es_ES-sharvard-medium.onnx")))
  assert.ok(voices[0].startsWith("C:\\Local"))
})

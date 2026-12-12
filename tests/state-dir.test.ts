import test from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { stateDir } from "../src/state-dir.ts"

test("stateDir prefers explicit overrides", () => {
  assert.equal(stateDir({ TTS_STATE_DIR: "/tmp/custom", XDG_STATE_HOME: "/x" }, "/home/u", "linux"), "/tmp/custom")
  assert.equal(stateDir({ TTS_WORK_DIR: "/tmp/work", XDG_STATE_HOME: "/x" }, "/home/u", "linux"), "/tmp/work")
})

test("stateDir uses XDG_STATE_HOME/opencode-tts", () => {
  assert.equal(stateDir({ XDG_STATE_HOME: "/xdg" }, "/home/u", "linux"), "/xdg/opencode-tts")
})

test("stateDir falls back to ~/.local/state/opencode-tts on Linux", () => {
  assert.equal(stateDir({}, "/home/u", "linux"), "/home/u/.local/state/opencode-tts")
})

test("stateDir uses LOCALAPPDATA on Windows", () => {
  const env = { LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" }
  assert.equal(stateDir(env, "C:\\Users\\u", "win32"), join(env.LOCALAPPDATA, "opencode-tts"))
})

test("stateDir falls back to home AppData on Windows", () => {
  assert.equal(
    stateDir({}, "C:\\Users\\u", "win32"),
    join("C:\\Users\\u", "AppData", "Local", "opencode-tts"),
  )
})

test("stateDir keeps overrides on Windows", () => {
  assert.equal(stateDir({ TTS_STATE_DIR: "D:\\tts" }, "C:\\Users\\u", "win32"), "D:\\tts")
  assert.equal(stateDir({ XDG_STATE_HOME: "D:\\xdg" }, "C:\\Users\\u", "win32"), "D:\\xdg/opencode-tts")
})

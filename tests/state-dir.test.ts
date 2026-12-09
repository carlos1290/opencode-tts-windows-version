import test from "node:test"
import assert from "node:assert/strict"
import { stateDir } from "../src/state-dir.ts"

test("stateDir prefers explicit overrides", () => {
  assert.equal(stateDir({ TTS_STATE_DIR: "/tmp/custom", XDG_STATE_HOME: "/x" }, "/home/u"), "/tmp/custom")
  assert.equal(stateDir({ TTS_WORK_DIR: "/tmp/work", XDG_STATE_HOME: "/x" }, "/home/u"), "/tmp/work")
})

test("stateDir uses XDG_STATE_HOME/opencode-tts", () => {
  assert.equal(stateDir({ XDG_STATE_HOME: "/xdg" }, "/home/u"), "/xdg/opencode-tts")
})

test("stateDir falls back to ~/.local/state/opencode-tts", () => {
  assert.equal(stateDir({}, "/home/u"), "/home/u/.local/state/opencode-tts")
})

import { homedir } from "node:os"

export function stateDir(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  if (env.TTS_STATE_DIR) return env.TTS_STATE_DIR
  if (env.TTS_WORK_DIR) return env.TTS_WORK_DIR
  const xdgState = env.XDG_STATE_HOME || `${home}/.local/state`
  return `${xdgState}/opencode-tts`
}

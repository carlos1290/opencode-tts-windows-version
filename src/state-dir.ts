import { homedir } from "node:os"
import { join } from "node:path"

export function stateDir(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
  platform: NodeJS.Platform = process.platform,
): string {
  if (env.TTS_STATE_DIR) return env.TTS_STATE_DIR
  if (env.TTS_WORK_DIR) return env.TTS_WORK_DIR
  if (env.XDG_STATE_HOME) return `${env.XDG_STATE_HOME}/opencode-tts`
  if (platform === "win32") {
    const base = env.LOCALAPPDATA || join(home, "AppData", "Local")
    return join(base, "opencode-tts")
  }
  return `${home}/.local/state/opencode-tts`
}

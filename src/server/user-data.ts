import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'

/** Where Orca keeps its data, as its own CLI looks for it: a folder named `orca`, in lower case. */
export function orcaUserData(
  platform: NodeJS.Platform = process.platform,
  env: Record<string, string | undefined> = process.env,
  home = homedir()
): string {
  const set = env.ORCA_USER_DATA_PATH?.trim()
  if (set) return set
  if (platform === 'darwin') return posix.join(home, 'Library/Application Support/orca')
  if (platform === 'win32') return win32.join(env.APPDATA || win32.join(home, 'AppData/Roaming'), 'orca')
  return posix.join(env.XDG_CONFIG_HOME || posix.join(home, '.config'), 'orca')
}

// Which file is the Orca CLI. A plugin worker does not get the ORCA_CLI_COMMAND Orca gives its
// agents, nor the login shell's PATH, so the CLI is looked for where Orca puts it before the PATH
// the app inherited. On Linux the name `orca` is never looked up: Orca calls its CLI `orca-ide`
// there, because `orca` is GNOME's screen reader (often first on the PATH), and gives its agents a
// plain `orca` only through its own shim, <userData>/linux-orca-cli-shim/orca. That shim comes
// first on Linux: with an AppImage install, `orca-ide` is a link to the AppImage itself, which
// fails as a CLI under the ELECTRON_RUN_AS_NODE=1 every child of the worker inherits.
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export type CliLookup = {
  platform?: NodeJS.Platform
  env?: Record<string, string | undefined>
  home?: string
  exists?: (file: string) => boolean
}

/** Folders Orca installs or links its CLI into, looked at before the inherited PATH. */
function orcaFolders(platform: NodeJS.Platform, home: string): string[] {
  if (platform === 'darwin')
    return [
      '/Applications/Orca.app/Contents/Resources/bin',
      join(home, 'Applications/Orca.app/Contents/Resources/bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      join(home, '.local/bin')
    ]
  if (platform === 'linux') return [join(home, '.local/bin'), '/usr/local/bin', '/opt/Orca']
  return ['/usr/local/bin', join(home, '.local/bin')]
}

/**
 * The Orca CLI as a path: ORCA_CLI_COMMAND when Orca set it and the file exists; on Linux, Orca's
 * shim by its full path; else `orca` (on Linux `orca-ide`) in Orca's folders, then the inherited
 * PATH. Nothing found keeps the bare name, so the error names the usual command.
 */
export function orcaCommand({
  platform = process.platform,
  env = process.env,
  home = homedir(),
  exists = existsSync
}: CliLookup = {}): string {
  const set = env.ORCA_CLI_COMMAND?.trim()
  if (set?.includes('/') && exists(set)) return set
  const name = platform === 'linux' ? 'orca-ide' : 'orca'
  const dirs = [...orcaFolders(platform, home), ...(env.PATH ?? '').split(delimiter)].filter(Boolean)
  const files = dirs.map((dir) => join(dir, name))
  if (platform === 'linux') {
    const userData = env.ORCA_USER_DATA_PATH?.trim() || join(home, '.config/orca')
    files.unshift(join(userData, 'linux-orca-cli-shim/orca'))
  }
  return files.find((file) => exists(file)) ?? name
}

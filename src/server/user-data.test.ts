import { assert, test } from 'orca/testing'
import { orcaUserData } from './user-data'

test("finds Orca's data folder on each platform, or where Orca says it is", () => {
  assert.equal(orcaUserData('darwin', {}, '/Users/me'), '/Users/me/Library/Application Support/orca')
  assert.equal(orcaUserData('linux', {}, '/home/me'), '/home/me/.config/orca')
  assert.equal(orcaUserData('linux', { XDG_CONFIG_HOME: '/home/me/settings' }, '/home/me'), '/home/me/settings/orca')
  assert.equal(orcaUserData('linux', { XDG_CONFIG_HOME: '' }, '/home/me'), '/home/me/.config/orca')
  const roaming = 'C:\\Users\\me\\AppData\\Roaming'
  assert.equal(orcaUserData('win32', { APPDATA: roaming }, 'C:\\Users\\me'), `${roaming}\\orca`)
  assert.equal(orcaUserData('win32', {}, 'C:\\Users\\me'), `${roaming}\\orca`)
  for (const platform of ['darwin', 'linux', 'win32'] as const)
    assert.equal(orcaUserData(platform, { ORCA_USER_DATA_PATH: '/data/orca' }, '/home/me'), '/data/orca')
})

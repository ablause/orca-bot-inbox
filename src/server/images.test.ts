import { execFileSync } from 'node:child_process'
import disk, { mkdir, mkdtemp, open, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { assert, test } from 'orca/testing'
import { crc32, deflateSync } from 'node:zlib'
import { isInside, MAX_IMAGE_BYTES, MAX_SOURCE_BYTES, pictureSize, readPicture } from './images.ts'

/** The start of a PNG, all this plugin reads of one, padded to a size. */
function png(width: number, height: number, bytes = 64): Buffer {
  const data = Buffer.alloc(bytes)
  data.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  data.write('IHDR', 12, 'latin1')
  data.writeUInt32BE(width, 16)
  data.writeUInt32BE(height, 20)
  return data
}

/** A JPEG's headers: an EXIF segment giving the orientation, then the frame, up to the image's data. */
function jpeg(width: number, height: number, orientation: number): Buffer {
  const exif = Buffer.alloc(36)
  exif.set([0xff, 0xe1, 0, 34])
  exif.write('Exif\0\0MM', 4, 'latin1')
  exif.writeUInt16BE(42, 12)
  exif.writeUInt32BE(8, 14)
  exif.writeUInt16BE(1, 18)
  exif.writeUInt16BE(0x0112, 20)
  exif.writeUInt16BE(3, 22)
  exif.writeUInt32BE(1, 24)
  exif.writeUInt16BE(orientation, 28)
  const frame = Buffer.from([0xff, 0xc2, 0, 17, 8, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  frame.writeUInt16BE(height, 5)
  frame.writeUInt16BE(width, 7)
  return Buffer.concat([Buffer.from([0xff, 0xd8]), exif, frame, Buffer.from([0xff, 0xda])])
}

/** Orca's attachments folder and one beside it, in a folder removed after the check. */
async function withFolders(check: (attachments: string, outside: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'bot-inbox-images-'))
  try {
    const attachments = join(root, 'agent-session-attachments')
    const outside = join(root, 'agent-session-attachments-old')
    await mkdir(join(attachments, 'upload'), { recursive: true })
    await mkdir(outside)
    await check(attachments, outside)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('reads a PNG or a JPEG of the attachments folder, with the size a browser draws it at', () =>
  withFolders(async (attachments) => {
    const file = async (name: string, data: Buffer) => {
      await writeFile(join(attachments, 'upload', name), data)
      return readPicture(join(attachments, 'upload', name), attachments)
    }
    const drawn = await file('mockup.png', png(1200, 900))
    assert.deepEqual([drawn?.type, drawn?.width, drawn?.height], ['image/png', 1200, 900])
    assert.ok(drawn?.data.equals(png(1200, 900)))
    const upright = await file('photo.jpg', jpeg(400, 300, 1))
    assert.deepEqual([upright?.type, upright?.width, upright?.height], ['image/jpeg', 400, 300])
    // a phone photo stored on its side
    const turned = await file('turned.jpg', jpeg(400, 300, 6))
    assert.deepEqual([turned?.width, turned?.height], [300, 400])
    // the same photo as cameras write it, with XMP after its EXIF under the same marker
    const exif = jpeg(400, 300, 6)
    const xmp = Buffer.from('\xff\xe1\x00\x0ahttp://a', 'latin1')
    const tagged = await file('tagged.jpg', Buffer.concat([exif.subarray(0, 38), xmp, exif.subarray(38)]))
    assert.deepEqual([tagged?.width, tagged?.height], [300, 400])
    // the first bytes decide, not the name
    assert.equal((await file('really-a-png.jpg', png(10, 10)))?.type, 'image/png')
  }))

test('refuses a path outside the attachments folder, and a link that leads out of it', () =>
  withFolders(async (attachments, outside) => {
    const secret = join(outside, 'secret.png')
    await writeFile(secret, png(10, 10))
    assert.equal(await readPicture(secret, attachments), null)
    assert.equal(await pictureSize(secret, attachments), null)
    assert.equal(await readPicture(`${attachments}/../agent-session-attachments-old/secret.png`, attachments), null)
    assert.equal(await readPicture('upload/secret.png', attachments), null)
    assert.equal(await readPicture('', attachments), null)

    const link = join(attachments, 'upload', 'link.png')
    await symlink(secret, link)
    assert.equal(await readPicture(link, attachments), null)
    assert.equal(await pictureSize(link, attachments), null)
    const folder = join(attachments, 'linked')
    await symlink(outside, folder)
    assert.equal(await readPicture(join(folder, 'secret.png'), attachments), null)

    // a way in from elsewhere: the path as written is refused before it is followed
    await writeFile(join(attachments, 'upload', 'mockup.png'), png(10, 10))
    const wayIn = join(outside, 'way-in.png')
    await symlink(join(attachments, 'upload', 'mockup.png'), wayIn)
    assert.equal(await readPicture(wayIn, attachments), null)

    // a data folder behind a link, whichever way the path is written
    const linked = join(outside, 'data')
    await symlink(attachments, linked)
    for (const from of [linked, await disk.realpath(attachments)])
      assert.ok(await readPicture(join(from, 'upload', 'mockup.png'), linked), from)

    // the same file is read once its own folder is the one allowed: only the place refused it
    assert.ok(await readPicture(secret, outside))
  }))

test('tells a path inside the attachments folder from its text alone, a network path of Windows included', () => {
  const windows = 'C:\\Users\\me\\AppData\\Roaming\\orca\\agent-session-attachments'
  assert.equal(isInside(windows, `${windows}\\upload\\a.png`, win32), true)
  assert.equal(isInside(windows, `${windows.toUpperCase()}/upload/a.png`, win32), true)
  for (const path of [
    '\\\\server\\share\\a.png',
    '//server/share/a.png',
    '\\\\?\\UNC\\server\\share\\a.png',
    'D:\\a.png',
    `${windows}\\..\\a.png`,
    windows
  ])
    assert.equal(isInside(windows, path, win32), false, path)
  assert.equal(isInside('/data/attachments', '/data/attachments/upload/a.png', posix), true)
  assert.equal(isInside('/data/attachments', '/data/attachments/../a.png', posix), false)
  assert.equal(isInside('/data/attachments', '/data/attachments-old/a.png', posix), false)
})

test('refuses what is too large, of another kind, cut short, or gone, before it is read and when it is asked for', () =>
  withFolders(async (attachments) => {
    const refused = async (name: string, data?: Buffer | string) => {
      const path = join(attachments, 'upload', name)
      if (data !== undefined) await writeFile(path, data)
      assert.equal(await readPicture(path, attachments, 'darwin'), null, name)
      assert.equal(await pictureSize(path, attachments, 'darwin'), null, name)
    }
    await refused('too-large.png', png(10, 10, MAX_SOURCE_BYTES + 1))
    await refused('too-many-pixels.png', png(20_000, 20_000))
    await refused('drawing.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')
    await refused('drawing.png', '<svg xmlns="http://www.w3.org/2000/svg"/>')
    await refused('animation.gif', 'GIF89a')
    // another kind of file whose bytes would still give a size
    await refused('other.jpg', Buffer.concat([Buffer.from('GI'), jpeg(10, 10, 1).subarray(2)]))
    await refused('empty.png', '')
    await refused('cut.png', png(10, 10).subarray(0, 12))
    await refused('cut.jpg', jpeg(10, 10, 1).subarray(0, 20))
    await refused('no-size.png', png(0, 10))
    // Apple's own PNG, whose first chunk is not the size
    const apple = png(10, 10)
    apple.write('CgBI', 12, 'latin1')
    await refused('apple.png', apple)
    // markers a decoder skips without a length, which would hide the real frame behind a small one
    const [start, rest] = [jpeg(10, 10, 1).subarray(0, 2), jpeg(10, 10, 1).subarray(2)]
    for (const marker of [0x01, 0xd0, 0xd7, 0xd8, 0xd9, 0xda])
      await refused('hidden.jpg', Buffer.concat([start, Buffer.from([0xff, marker, 0, 2]), rest]))
    // a frame of no length whose size could still be read
    await refused('no-length.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 0, 8, 0, 10, 0, 10, 0xff, 0xda]))
    // a small frame before the real one, which some decoders take instead
    for (const marker of [0xc0, 0xc5])
      await refused('two-frames.jpg', Buffer.concat([start, Buffer.from([0xff, marker, 0, 7, 8, 0, 10, 0, 10]), rest]))
    await refused('no-data.jpg', jpeg(10, 10, 1).subarray(0, -2))
    await refused('gone.png')
    // a folder is no regular file
    await refused('.')
  }))

/** Runs `check` with one call of the disk replaced, for what no file can be made to do on time. */
async function withDisk<K extends 'open' | 'realpath'>(name: K, call: (typeof disk)[K], check: () => Promise<void>) {
  const real = disk[name]
  const set = (value: unknown) => {
    Object.assign(disk, { [name]: value })
    syncBuiltinESMExports()
  }
  set(call)
  try {
    await check()
  } finally {
    set(real)
  }
}

// Windows has no such flag, and makes a link only for an administrator
if (process.platform !== 'win32')
  test('refuses a link put in the place of a file once its path was checked', () =>
    withFolders(async (attachments, outside) => {
      const path = join(await disk.realpath(attachments), 'upload', 'mockup.png')
      const secret = join(outside, 'secret.png')
      await writeFile(path, png(10, 10))
      await writeFile(secret, png(20, 20))
      const { realpath } = disk
      const swap = async (asked: string) => {
        const found = await realpath(asked)
        if (found === path) {
          await rm(path)
          await symlink(secret, path)
        }
        return found
      }
      await withDisk('realpath', swap as typeof realpath, async () =>
        assert.equal(await readPicture(path, await realpath(attachments)), null)
      )
      assert.equal(await realpath(path), await realpath(secret), 'the link was put')
    }))

if (process.platform !== 'win32')
  test('a pipe among the attachments does not hold the read', () =>
    withFolders(async (attachments) => {
      const pipe = join(attachments, 'upload', 'pipe.png')
      execFileSync('mkfifo', [pipe])
      let timer: ReturnType<typeof setTimeout> | undefined
      const held = new Promise((resolve) => (timer = setTimeout(resolve, 2000, 'held')))
      const answer = await Promise.race([readPicture(pipe, attachments), held])
      clearTimeout(timer)
      // a writer lets a read that was held end, so the tests can too
      if (answer === 'held') await (await open(pipe, 'r+')).close()
      assert.equal(answer, null)
    }))

test('refuses what is no regular file, whatever its bytes', () =>
  withFolders(async (attachments) => {
    const path = join(attachments, 'upload', 'device.png')
    await writeFile(path, png(10, 10))
    const { open } = disk
    const device = async (...asked: Parameters<typeof open>) => {
      const file = await open(...asked)
      const found = await file.stat()
      file.stat = (async () => Object.assign(found, { isFile: () => false })) as unknown as typeof file.stat
      return file
    }
    assert.ok(await readPicture(path, attachments))
    await withDisk('open', device, async () => assert.equal(await readPicture(path, attachments), null))
  }))

test('leaves no copy behind when an image cannot be made smaller', () =>
  withFolders(async (attachments, outside) => {
    const path = join(attachments, 'upload', 'heavy.png')
    await writeFile(path, png(10, 10, MAX_IMAGE_BYTES + 1))
    const names = ['TMPDIR', 'TEMP', 'TMP']
    const before = names.map((name) => process.env[name])
    for (const name of names) process.env[name] = outside
    try {
      // the start of a PNG and nothing more: sips fails on it, and so does a computer without sips
      assert.equal(await readPicture(path, attachments, 'darwin'), null)
      assert.deepEqual(await readdir(outside), [])
    } finally {
      names.forEach((name, at) =>
        before[at] === undefined ? delete process.env[name] : (process.env[name] = before[at])
      )
    }
  }))

test('an image over the size of a message is left to the chat where nothing can make it smaller', () =>
  withFolders(async (attachments) => {
    const path = join(attachments, 'upload', 'heavy.png')
    await writeFile(path, png(10, 10, MAX_IMAGE_BYTES))
    assert.deepEqual(await pictureSize(path, attachments, 'linux'), { width: 10, height: 10 })
    assert.equal((await readPicture(path, attachments, 'linux'))?.data.length, MAX_IMAGE_BYTES)
    await writeFile(path, png(10, 10, MAX_IMAGE_BYTES + 1))
    assert.equal(await pictureSize(path, attachments, 'linux'), null)
    assert.equal(await readPicture(path, attachments, 'linux'), null)
    // on a Mac its place is kept, and what sips cannot read ends as an image not shown
    assert.deepEqual(await pictureSize(path, attachments, 'darwin'), { width: 10, height: 10 })
    assert.equal(await readPicture(path, attachments, 'darwin'), null)
  }))

/** A whole PNG of noise, which compresses to about three bytes a pixel. */
function noise(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const framed = Buffer.alloc(body.length + 8)
    framed.writeUInt32BE(data.length)
    body.copy(framed, 4)
    framed.writeUInt32BE(crc32(body), body.length + 4)
    return framed
  }
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0])
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  const rows = Buffer.alloc((width * 3 + 1) * height)
  let seed = 1
  for (let at = 0; at < rows.length; at++) {
    seed = (seed * 48271) % 2147483647
    rows[at] = at % (width * 3 + 1) ? seed & 255 : 0
  }
  const signature = png(1, 1).subarray(0, 8)
  return Buffer.concat([
    signature,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

if (process.platform === 'darwin')
  test('on a Mac, a heavy image is made small enough for one message, and never enlarged', () =>
    withFolders(async (attachments) => {
      const file = async (width: number, height: number) => {
        const path = join(attachments, 'upload', 'heavy.png')
        const data = noise(width, height)
        assert.ok(data.length > MAX_IMAGE_BYTES)
        await writeFile(path, data)
        return readPicture(path, attachments)
      }
      const wide = await file(2000, 1000)
      assert.equal(wide?.type, 'image/jpeg')
      assert.ok(wide!.data.length <= MAX_IMAGE_BYTES)
      assert.ok(wide!.width < 2000)
      assert.ok(Math.abs(wide!.width - wide!.height * 2) <= 2)
      // a page captured whole keeps a width that reads
      const page = await file(400, 4000)
      assert.ok(page!.width >= 200)
      const small = await file(600, 400)
      assert.deepEqual([small?.width, small?.height], [600, 400])
    }))

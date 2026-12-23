import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import { MAX_IMAGE_BYTES, readPicture } from './images.ts'

/** The start of a PNG, all this plugin reads of one, padded to a size. */
function png(width: number, height: number, bytes = 64): Buffer {
  const data = Buffer.alloc(bytes)
  data.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  data.writeUInt32BE(width, 16)
  data.writeUInt32BE(height, 20)
  return data
}

/** A JPEG's headers: an EXIF segment giving the orientation, then the frame. */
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
  return Buffer.concat([Buffer.from([0xff, 0xd8]), exif, frame])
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
    assert.equal(await readPicture(`${attachments}/../agent-session-attachments-old/secret.png`, attachments), null)
    assert.equal(await readPicture('upload/secret.png', attachments), null)
    assert.equal(await readPicture('', attachments), null)

    const link = join(attachments, 'upload', 'link.png')
    await symlink(secret, link)
    assert.equal(await readPicture(link, attachments), null)
    const folder = join(attachments, 'linked')
    await symlink(outside, folder)
    assert.equal(await readPicture(join(folder, 'secret.png'), attachments), null)

    // the same file is read once its own folder is the one allowed: only the place refused it
    assert.ok(await readPicture(secret, outside))
  }))

test('refuses what is too large, of another kind, cut short, or gone', () =>
  withFolders(async (attachments) => {
    const file = async (name: string, data: Buffer | string) => {
      await writeFile(join(attachments, 'upload', name), data)
      return readPicture(join(attachments, 'upload', name), attachments)
    }
    assert.ok(await file('at-the-limit.png', png(10, 10, MAX_IMAGE_BYTES)))
    assert.equal(await file('too-large.png', png(10, 10, MAX_IMAGE_BYTES + 1)), null)
    assert.equal(await file('drawing.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'), null)
    assert.equal(await file('drawing.png', '<svg xmlns="http://www.w3.org/2000/svg"/>'), null)
    assert.equal(await file('animation.gif', 'GIF89a'), null)
    assert.equal(await file('empty.png', ''), null)
    assert.equal(await file('cut.png', png(10, 10).subarray(0, 12)), null)
    assert.equal(await file('cut.jpg', jpeg(10, 10, 1).subarray(0, 20)), null)
    assert.equal(await file('no-size.png', png(0, 10)), null)
    assert.equal(await readPicture(join(attachments, 'upload', 'gone.png'), attachments), null)
    // a folder is no regular file
    assert.equal(await readPicture(join(attachments, 'upload'), attachments), null)
    assert.equal(await readPicture(attachments, attachments), null)
  }))

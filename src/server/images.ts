// The images a bot attached to its question. Their paths come from the CLI, so none is trusted: a
// file is read only when, links resolved, it is a regular file inside Orca's own attachments folder,
// not too large, and starts as a PNG or a JPEG. Anything else reads as null.
import { constants } from 'node:fs'
import { mkdtemp, open, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import nodePath, { isAbsolute, join } from 'node:path'
import type { ImageSize } from '../protocol.ts'
import { run } from './exec.ts'
import { orcaUserData } from './user-data.ts'

/** 768 KiB once in base64, as for a mascot: room is left under Orca's 1 MiB cap on a panel message. */
export const MAX_IMAGE_BYTES = 576 * 1024
/** Past these, an image is left to the chat: decoding it would weigh on the machine. */
export const MAX_SOURCE_BYTES = 25 * 1024 * 1024
const MAX_SOURCE_PIXELS = 100_000_000
/** Enough to hold the size of a JPEG, which stands after its EXIF and colour profile. */
const HEAD_BYTES = 1024 * 1024
/** By area, not by side: a page captured whole would come out too narrow to read. */
const SHRINK_STEPS = [6_000_000, 3_000_000, 1_500_000, 600_000, 250_000]

export type Picture = ImageSize & { type: 'image/png' | 'image/jpeg'; data: Buffer }

/** Where Orca copies every file attached to a chat or an item. */
export const attachmentsFolder = (): string => join(orcaUserData(), 'agent-session-attachments')

function pngSize(data: Buffer): ImageSize {
  // Apple's own PNG puts another chunk first: its bytes would be read as the size, and sips finds the real one
  if (data.toString('latin1', 12, 16) !== 'IHDR') throw new Error('no size at the start of this PNG')
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
}

/** The EXIF orientation of a JPEG's APP1 segment, 1 (upright) when it holds none. */
function orientationOf(segment: Buffer): number {
  if (segment.toString('latin1', 0, 6) !== 'Exif\0\0') return 1
  const tiff = segment.subarray(6)
  const little = tiff.toString('latin1', 0, 2) === 'II'
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at))
  const u32 = (at: number) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at))
  const directory = u32(4)
  for (let entry = 0; entry < u16(directory); entry++) {
    const at = directory + 2 + entry * 12
    if (u16(at) === 0x0112) return u16(at + 8)
  }
  return 1
}

/** The size a browser draws a JPEG at: its frame's, turned when its EXIF says the photo is on its side. */
function jpegSize(data: Buffer): ImageSize {
  let frame: ImageSize | null = null
  let turned = false
  let at = 2
  while (data[at] === 0xff) {
    const marker = data[at + 1]!
    if (marker === 0xff) {
      at += 1
      continue
    }
    // the image's own data: every header before it was read
    if (marker === 0xda && frame) return turned ? { width: frame.height, height: frame.width } : frame
    // a marker with no length has no place in the headers: a decoder would step over it differently and
    // find another size than the one checked here
    if (marker < 0xc0 || (marker >= 0xd0 && marker <= 0xda)) break
    const length = data.readUInt16BE(at + 2)
    if (length < 2) break
    if (marker === 0xe1) {
      try {
        // XMP uses the same marker, and says nothing of it
        turned ||= orientationOf(data.subarray(at + 4, at + 2 + length)) >= 5
      } catch {
        // damaged EXIF: a browser ignores it too
      }
    }
    // every start-of-frame marker, without the three of its range that mean something else
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      // some decoders take the last frame, so a small one could hide the real one
      if (frame) break
      frame = { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) }
    }
    at += 2 + length
  }
  throw new Error('no single frame before the data of this JPEG')
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const JPEG = Buffer.from([0xff, 0xd8, 0xff])
const startsWith = (data: Buffer, signature: Buffer) => data.subarray(0, signature.length).equals(signature)

/** Whether `file` stands in `folder`, as text: the disk is not read. */
export function isInside(folder: string, file: string, { relative, isAbsolute, sep } = nodePath): boolean {
  const inside = relative(folder, file)
  return Boolean(inside) && !isAbsolute(inside) && inside.split(sep)[0] !== '..'
}

type Attachment = ImageSize & { type: Picture['type']; data: Buffer; bytes: number }

/** The checks every file goes through, and its first `limit` bytes; null for one that fails any. */
async function openAttachment(path: string, folder: string, limit: number): Promise<Attachment | null> {
  if (!isAbsolute(path)) return null
  try {
    const root = await realpath(folder)
    // before the file is touched: on Windows, resolving a network path would contact that computer
    if (!isInside(folder, path) && !isInside(root, path)) return null
    const real = await realpath(path)
    if (!isInside(root, real)) return null
    // a link put there since is refused, and a pipe does not hold the read; Windows has neither flag
    const file = await open(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    try {
      const found = await file.stat()
      const bytes = found.size
      if (!found.isFile() || bytes > MAX_SOURCE_BYTES) return null
      const buffer = Buffer.alloc(Math.min(bytes, limit))
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
      const data = buffer.subarray(0, bytesRead)
      const type = startsWith(data, PNG) ? 'image/png' : startsWith(data, JPEG) ? 'image/jpeg' : null
      if (!type) return null
      const { width, height } = type === 'image/png' ? pngSize(data) : jpegSize(data)
      return width && height ? { type, data, width, height, bytes } : null
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}

/** Whether a checked file can reach the panel: as it is, or made smaller where that can be done. */
const canSend = ({ bytes, width, height }: Attachment, platform: NodeJS.Platform) =>
  width * height <= MAX_SOURCE_PIXELS && (bytes <= MAX_IMAGE_BYTES || platform === 'darwin')

/** The size of an image the panel can show, from the start of its file: null for one it cannot. */
export async function pictureSize(
  path: string,
  folder = attachmentsFolder(),
  platform = process.platform
): Promise<ImageSize | null> {
  const found = await openAttachment(path, folder, HEAD_BYTES)
  return found && canSend(found, platform) ? { width: found.width, height: found.height } : null
}

/** An image as it is sent to the panel, made smaller first when it is too large for one message. */
export async function readPicture(
  path: string,
  folder = attachmentsFolder(),
  platform = process.platform
): Promise<Picture | null> {
  const found = await openAttachment(path, folder, MAX_SOURCE_BYTES)
  if (!found || !canSend(found, platform)) return null
  const { bytes, ...picture } = found
  return bytes <= MAX_IMAGE_BYTES ? picture : shrink(picture).catch(() => null)
}

/** macOS ships `sips`. It works on a copy of the bytes already checked, never on the path. */
async function shrink({ data, width, height }: Picture): Promise<Picture | null> {
  const folder = await mkdtemp(join(tmpdir(), 'bot-inbox-image-'))
  try {
    const source = join(folder, 'source')
    await writeFile(source, data)
    const longest = Math.max(width, height)
    // an image within a step only changes format: sips would enlarge it to that size
    const sides = SHRINK_STEPS.map((area) => Math.round(longest * Math.min(1, Math.sqrt(area / (width * height)))))
    for (const side of new Set(sides)) {
      const target = join(folder, `${side}.jpg`)
      const format = ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80']
      await run('/usr/bin/sips', ['-Z', String(side), ...format, source, '--out', target])
      const shrunk = await readFile(target)
      if (shrunk.length <= MAX_IMAGE_BYTES) return { type: 'image/jpeg', data: shrunk, ...jpegSize(shrunk) }
    }
    return null
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

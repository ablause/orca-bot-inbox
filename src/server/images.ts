// The images a bot attached to its question. Their paths come from the CLI, so none is trusted: a
// file is read only when, links resolved, it is a regular file inside Orca's own attachments folder,
// small enough for one panel message, and starts as a PNG or a JPEG. Anything else reads as null.
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import type { ImageSize } from '../protocol.ts'
import { orcaUserData } from './groups.ts'

/** 768 KiB once in base64, as for a mascot: room is left under Orca's 1 MiB cap on a panel message. */
export const MAX_IMAGE_BYTES = 576 * 1024

export type Picture = ImageSize & { type: 'image/png' | 'image/jpeg'; data: Buffer }

/** Where Orca copies every file attached to a chat or an item. */
export const attachmentsFolder = (): string => join(orcaUserData(), 'agent-session-attachments')

function pngSize(data: Buffer): ImageSize {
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
  let turned = false
  let at = 2
  while (data[at] === 0xff) {
    const marker = data[at + 1]!
    if (marker === 0xff) {
      at += 1
      continue
    }
    const length = data.readUInt16BE(at + 2)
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
      const height = data.readUInt16BE(at + 5)
      const width = data.readUInt16BE(at + 7)
      return turned ? { width: height, height: width } : { width, height }
    }
    at += 2 + length
  }
  throw new Error('no frame in this JPEG')
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const JPEG = Buffer.from([0xff, 0xd8, 0xff])
const startsWith = (data: Buffer, signature: Buffer) => data.subarray(0, signature.length).equals(signature)

export async function readPicture(path: string, folder = attachmentsFolder()): Promise<Picture | null> {
  if (!isAbsolute(path)) return null
  try {
    const real = await realpath(path)
    const inside = relative(await realpath(folder), real)
    if (!inside || isAbsolute(inside) || inside.split(sep)[0] === '..') return null
    // a link put there since is refused, and a pipe does not hold the read; Windows has neither flag
    const file = await open(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    try {
      const found = await file.stat()
      if (!found.isFile() || found.size > MAX_IMAGE_BYTES) return null
      const buffer = Buffer.alloc(found.size)
      const { bytesRead } = await file.read(buffer, 0, found.size, 0)
      const data = buffer.subarray(0, bytesRead)
      const type = startsWith(data, PNG) ? 'image/png' : startsWith(data, JPEG) ? 'image/jpeg' : null
      if (!type) return null
      const { width, height } = type === 'image/png' ? pngSize(data) : jpegSize(data)
      return width && height ? { type, data, width, height } : null
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}

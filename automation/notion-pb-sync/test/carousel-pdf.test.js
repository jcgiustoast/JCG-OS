import { describe, it, expect, vi } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import crypto from 'node:crypto'
import { tick } from '../src/tick.js'

// A real 1x1 PNG, so the PDF builder has something valid to embed.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const DATE = '2026-06-01T12:00:00.000Z'

// Same shape as the scheduler's token: a stored token for "the post as it was before the slides".
function computeEditToken(caption, scheduledAt, accountIds, mediaNames = []) {
  const sortedAccounts = [...accountIds].sort((a, b) => a - b).join(',')
  const sortedMedia = [...mediaNames].sort().join(',')
  const input = `${caption}||${scheduledAt ?? ''}||${sortedAccounts}||${sortedMedia}`
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 16)
}
const ACCOUNT_MAP = { LinkedIn: 25903, Twitter: 25899, Instagram: 25898 }

const slide = (n, ext = 'png') => ({ type: 'file', name: `slide-${n}.${ext}`, file: { url: `https://notion.so/slide-${n}.${ext}` } })
const para = (text) => ({ type: 'paragraph', paragraph: { rich_text: [{ plain_text: text }] } })
const CAPTION = [para('The Subscription eCommerce Checklist'), para('7 things to fix before 2027')]

function makeRow({ id = 'page_1', status = 'Ready', platforms = ['LinkedIn'], postBridgeId = '', media = [], type = 'Carousel', title = 'Subscription Checklist carousel (week 1)' } = {}) {
  return {
    id,
    properties: {
      Title: { title: [{ plain_text: title }] },
      Status: { select: { name: status } },
      Platform: { multi_select: platforms.map(name => ({ name })) },
      Date: { date: { start: DATE } },
      'Post Bridge ID': { rich_text: postBridgeId ? [{ plain_text: postBridgeId }] : [] },
      Media: { type: 'files', files: media },
      Notes: { rich_text: [] },
      Type: { select: type ? { name: type } : null }
    }
  }
}

function fakeNotion(rows) {
  return {
    queryByStatus: vi.fn(async () => rows),
    queryRowsWithPostBridgeIdInUserState: vi.fn(async () => []),
    queryUnscheduledSoon: vi.fn(async () => []),
    fetchPageBlocks: vi.fn(async () => CAPTION),
    updateRow: vi.fn(async () => ({}))
  }
}

function fakePb() {
  let n = 0
  const uploads = []
  const pb = {
    createPost: vi.fn(async () => ({ id: 'pb_new' })),
    getPost: vi.fn(async (id) => ({ id, status: 'scheduled' })),
    updatePost: vi.fn(async () => ({})),
    deletePost: vi.fn(async () => ({})),
    getPostResults: vi.fn(),
    listRecentPosts: vi.fn(async () => ({ data: [] })),
    createUploadUrl: vi.fn(async ({ mime_type, name }) => {
      const id = mime_type === 'application/pdf' ? 'pdf1' : `img${++n}`
      return { media_id: id, upload_url: `https://up/${id}` }
    }),
    uploadMedia: vi.fn(async (u) => { uploads.push(u) }),
    uploads
  }
  return pb
}

const fetchFiles = () => vi.fn(async (url) => ({
  ok: true,
  headers: { get: () => (url.endsWith('.pdf') ? 'application/pdf' : 'image/png') },
  arrayBuffer: async () => PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.byteLength)
}))

async function pdfPageCount(pb) {
  const pdfUpload = pb.uploads.find(u => u.mimeType === 'application/pdf')
  const doc = await PDFDocument.load(pdfUpload.buffer)
  return doc.getPageCount()
}

describe('LinkedIn carousels go out as one PDF document, not loose pictures', () => {
  it('turns a LinkedIn carousel\'s slides into one PDF, one page per slide in order, titled from the first caption line', async () => {
    const row = makeRow({ media: [slide(1), slide(2), slide(3)] })
    const notion = fakeNotion([row])
    const pb = fakePb()

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: fetchFiles() })

    expect(pb.createUploadUrl).toHaveBeenCalledTimes(1)
    expect(pb.createUploadUrl).toHaveBeenCalledWith(expect.objectContaining({ mime_type: 'application/pdf' }))
    expect(await pdfPageCount(pb)).toBe(3)
    const payload = pb.createPost.mock.calls[0][0]
    expect(payload.media).toEqual(['pdf1'])
    expect(payload.platform_configurations.linkedin).toEqual({ document_title: 'The Subscription eCommerce Checklist' })
  })

  it('keeps the pictures for the other platforms and gives LinkedIn the PDF when one row goes to both', async () => {
    const row = makeRow({ platforms: ['LinkedIn', 'Instagram'], media: [slide(1), slide(2)] })
    const pb = fakePb()

    await tick({ notion: fakeNotion([row]), pb, accountMap: ACCOUNT_MAP, fetchImpl: fetchFiles() })

    const payload = pb.createPost.mock.calls[0][0]
    expect(payload.media).toEqual(['img1', 'img2'])
    expect(payload.platform_configurations.linkedin).toEqual({
      media: ['pdf1'], document_title: 'The Subscription eCommerce Checklist'
    })
  })

  it('leaves a non-LinkedIn carousel as pictures', async () => {
    const row = makeRow({ platforms: ['Instagram'], media: [slide(1), slide(2)] })
    const pb = fakePb()

    await tick({ notion: fakeNotion([row]), pb, accountMap: ACCOUNT_MAP, fetchImpl: fetchFiles() })

    const payload = pb.createPost.mock.calls[0][0]
    expect(payload.media).toEqual(['img1', 'img2'])
    expect(payload.platform_configurations).toBeUndefined()
  })

  it('leaves a single-picture LinkedIn infographic as a picture', async () => {
    const row = makeRow({ type: 'Infographic', media: [slide(1)] })
    const pb = fakePb()

    await tick({ notion: fakeNotion([row]), pb, accountMap: ACCOUNT_MAP, fetchImpl: fetchFiles() })

    expect(pb.createPost.mock.calls[0][0].media).toEqual(['img1'])
  })

  it('uploads a PDF that is already in Media as it is, without rebuilding it', async () => {
    const row = makeRow({ media: [slide(1, 'pdf')] })
    const pb = fakePb()

    await tick({ notion: fakeNotion([row]), pb, accountMap: ACCOUNT_MAP, fetchImpl: fetchFiles() })

    expect(pb.createUploadUrl).toHaveBeenCalledTimes(1)
    expect(pb.createPost.mock.calls[0][0].media).toEqual(['pdf1'])
  })

  it('sends a PDF when slides are added to a LinkedIn carousel that was already scheduled', async () => {
    const row = makeRow({ status: 'Scheduled', postBridgeId: 'pb_old', media: [slide(1), slide(2)] })
    const caption = 'The Subscription eCommerce Checklist\n\n7 things to fix before 2027'
    row.properties['Synced Edit Token'] = { rich_text: [{ plain_text: computeEditToken(caption, DATE, [25903]) }] }
    const pb = fakePb()

    await tick({ notion: fakeNotion([row]), pb, accountMap: ACCOUNT_MAP, fetchImpl: fetchFiles() })

    expect(pb.updatePost).toHaveBeenCalledWith('pb_old', expect.objectContaining({
      media: ['pdf1'],
      platform_configurations: expect.objectContaining({ linkedin: { document_title: 'The Subscription eCommerce Checklist' } })
    }))
    expect(await pdfPageCount(pb)).toBe(2)
  })
})

import { describe, it, expect, vi } from 'vitest'
import crypto from 'node:crypto'
import { tick } from '../src/tick.js'

function makeRow({ id = 'page_1', status = 'Ready', title = 'A post', platforms = ['LinkedIn'], date = '2026-06-01T12:00:00.000Z', postBridgeId = '', media = [], notes = '', type = null } = {}) {
  return {
    id,
    last_edited_time: '2026-05-26T10:00:00.000Z',
    properties: {
      Title: { title: [{ plain_text: title }] },
      Status: { select: { name: status } },
      Platform: { multi_select: platforms.map(name => ({ name })) },
      Date: { date: { start: date } },
      'Post Bridge ID': { rich_text: postBridgeId ? [{ plain_text: postBridgeId }] : [] },
      Media: { type: 'files', files: media },
      Notes: { rich_text: notes ? [{ plain_text: notes }] : [] },
      Type: { select: type ? { name: type } : null }
    }
  }
}

function fakeNotion({ activeRows = [], blocks = [], lateRows = [] } = {}) {
  return {
    queryByStatus: vi.fn(async () => activeRows),
    queryRowsWithPostBridgeIdInUserState: vi.fn(async () => []),
    queryUnscheduledSoon: vi.fn(async () => lateRows),
    fetchPageBlocks: vi.fn(async () => blocks),
    updateRow: vi.fn(async () => ({}))
  }
}

function fakePb({ createReturn = { id: 'pb_new' } } = {}) {
  return {
    createPost: vi.fn(async () => createReturn),
    getPost: vi.fn(),
    updatePost: vi.fn(),
    deletePost: vi.fn(),
    getPostResults: vi.fn(),
    listRecentPosts: vi.fn(async () => ({ data: [] })),
    createUploadUrl: vi.fn(),
    uploadMedia: vi.fn()
  }
}

const ACCOUNT_MAP = {
  LinkedIn: 25903, Threads: 25902, TikTok: 25901, YouTube: 25900, Twitter: 25899, Instagram: 25898
}

describe('tick — Ready → Scheduled happy path', () => {
  it('flips Ready to Scheduling, creates post-bridge post, writes back ID + Scheduled', async () => {
    const row = makeRow({ id: 'page_1', status: 'Ready', platforms: ['LinkedIn'] })
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Hello world' }] } }]
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb({ createReturn: { id: 'pb_xyz', status: 'scheduled' } })

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(notion.updateRow).toHaveBeenNthCalledWith(1, 'page_1', expect.objectContaining({
      Status: { select: { name: 'Scheduling' } }
    }))
    expect(pb.createPost).toHaveBeenCalledWith(expect.objectContaining({
      caption: 'Hello world',
      social_accounts: [25903],
      scheduled_at: '2026-06-01T12:00:00.000Z'
    }))
    expect(notion.updateRow).toHaveBeenNthCalledWith(2, 'page_1', expect.objectContaining({
      Status: { select: { name: 'Scheduled' } },
      'Post Bridge ID': { rich_text: [{ text: { content: 'pb_xyz' } }] }
    }))
  })

  it('marks row Failed when firewall matches', async () => {
    const row = makeRow({ title: 'Mars Men is great' })
    const notion = fakeNotion({ activeRows: [row], blocks: [] })
    const pb = fakePb()
    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })
    expect(pb.createPost).not.toHaveBeenCalled()
    expect(notion.updateRow).toHaveBeenCalledWith('page_1', expect.objectContaining({
      Status: { select: { name: 'Failed' } }
    }))
  })

  it('marks row Failed when Twitter exceeds 25,000 chars', async () => {
    const long = 'x'.repeat(25001)
    const row = makeRow({ platforms: ['Twitter'] })
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: long }] } }]
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb()
    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })
    expect(pb.createPost).not.toHaveBeenCalled()
    expect(notion.updateRow).toHaveBeenCalledWith('page_1', expect.objectContaining({
      Status: { select: { name: 'Failed' } }
    }))
  })

  it('marks row Failed when Threads exceeds 500 chars', async () => {
    const long = 'x'.repeat(1116)
    const row = makeRow({ platforms: ['Threads'] })
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: long }] } }]
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb()
    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })
    expect(pb.createPost).not.toHaveBeenCalled()
    expect(notion.updateRow).toHaveBeenCalledWith('page_1', expect.objectContaining({
      Status: { select: { name: 'Failed' } }
    }))
    expect(JSON.stringify(notion.updateRow.mock.calls)).toContain('Threads caption is 1116 chars, limit is 500')
  })

  it('skips Blog and Spotify platforms (no account mapping)', async () => {
    const row = makeRow({ platforms: ['Blog', 'LinkedIn', 'Spotify'] })
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Hi' }] } }]
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb({ createReturn: { id: 'pb_z' } })
    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })
    expect(pb.createPost).toHaveBeenCalledWith(expect.objectContaining({
      social_accounts: [25903]
    }))
  })

  it('marks row Failed when no mappable platforms', async () => {
    const row = makeRow({ platforms: ['Blog', 'Spotify'] })
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Hi' }] } }]
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb()
    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })
    expect(pb.createPost).not.toHaveBeenCalled()
    expect(notion.updateRow).toHaveBeenCalledWith('page_1', expect.objectContaining({
      Status: { select: { name: 'Failed' } }
    }))
  })
})

function captionHash(s) {
  return crypto.createHash('sha256').update(s).digest('hex').slice(0, 12)
}

describe('tick — Scheduling recovery', () => {
  it('claims an existing post-bridge post when caption hash + scheduled_at match', async () => {
    const row = makeRow({ id: 'page_2', status: 'Scheduling' })
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Hello world' }] } }]
    const expectedHash = captionHash('Hello world')
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb()
    pb.listRecentPosts = vi.fn(async () => ({
      data: [
        { id: 'pb_claimed', scheduled_at: '2026-06-01T12:00:00.000Z', caption: 'Hello world' },
        { id: 'pb_other', scheduled_at: '2026-06-02T12:00:00.000Z', caption: 'Other post' }
      ]
    }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.createPost).not.toHaveBeenCalled()
    expect(notion.updateRow).toHaveBeenCalledWith('page_2', expect.objectContaining({
      Status: { select: { name: 'Scheduled' } },
      'Post Bridge ID': { rich_text: [{ text: { content: 'pb_claimed' } }] }
    }))
  })

  it('retries the create when no match found', async () => {
    const row = makeRow({ id: 'page_3', status: 'Scheduling' })
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'No match content' }] } }]
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb({ createReturn: { id: 'pb_retry' } })
    pb.listRecentPosts = vi.fn(async () => ({ data: [] }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.createPost).toHaveBeenCalled()
    expect(notion.updateRow).toHaveBeenCalledWith('page_3', expect.objectContaining({
      Status: { select: { name: 'Scheduled' } },
      'Post Bridge ID': { rich_text: [{ text: { content: 'pb_retry' } }] }
    }))
  })

  it('paginates past the first 50 results when match is on a later page', async () => {
    // Simulate >50 scheduled posts — orphan is on page 2
    const row = makeRow({ id: 'page_pagi', status: 'Scheduling' })
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Late page match' }] } }]
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb()
    const fillerPage = Array.from({ length: 50 }, (_, i) => ({
      id: `pb_filler_${i}`,
      scheduled_at: `2026-07-${String(i + 1).padStart(2, '0')}T12:00:00.000Z`,
      caption: `Filler ${i}`
    }))
    pb.listRecentPosts = vi.fn(async ({ offset = 0 } = {}) => {
      if (offset === 0) return { data: fillerPage }
      if (offset === 50) {
        return {
          data: [{ id: 'pb_orphan', scheduled_at: '2026-06-01T12:00:00.000Z', caption: 'Late page match' }]
        }
      }
      return { data: [] }
    })

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.createPost).not.toHaveBeenCalled()
    expect(pb.listRecentPosts).toHaveBeenCalledTimes(2)
    expect(pb.listRecentPosts).toHaveBeenNthCalledWith(2, expect.objectContaining({ offset: 50 }))
    expect(notion.updateRow).toHaveBeenCalledWith('page_pagi', expect.objectContaining({
      'Post Bridge ID': { rich_text: [{ text: { content: 'pb_orphan' } }] }
    }))
  })

  it('stops paginating when a page returns fewer than limit items', async () => {
    const row = makeRow({ id: 'page_short', status: 'Scheduling' })
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Nope' }] } }]
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb({ createReturn: { id: 'pb_new' } })
    pb.listRecentPosts = vi.fn(async () => ({ data: [{ id: 'pb_x', scheduled_at: '2026-07-01T12:00:00.000Z', caption: 'Other' }] }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    // Only one call because first page already returned < limit
    expect(pb.listRecentPosts).toHaveBeenCalledTimes(1)
    expect(pb.createPost).toHaveBeenCalled()
  })

  it('claims existing post when Notion Date is unset and post-bridge scheduled_at is null', async () => {
    // Ready row with no Date crashes after createPost; recovery must match the orphan post
    // (post-bridge returns scheduled_at: null, Notion returns date: null → undefined).
    const row = {
      id: 'page_null_date',
      last_edited_time: '2026-05-26T10:00:00.000Z',
      properties: {
        Title: { title: [{ plain_text: 'Undated post' }] },
        Status: { select: { name: 'Scheduling' } },
        Platform: { multi_select: [{ name: 'LinkedIn' }] },
        Date: { date: null },
        'Post Bridge ID': { rich_text: [] },
        Media: { type: 'files', files: [] }
      }
    }
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Hello world' }] } }]
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb()
    pb.listRecentPosts = vi.fn(async () => ({
      data: [
        { id: 'pb_undated', scheduled_at: null, caption: 'Hello world' }
      ]
    }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.createPost).not.toHaveBeenCalled()
    expect(notion.updateRow).toHaveBeenCalledWith('page_null_date', expect.objectContaining({
      Status: { select: { name: 'Scheduled' } },
      'Post Bridge ID': { rich_text: [{ text: { content: 'pb_undated' } }] }
    }))
  })
})

describe('tick — Scheduled polling', () => {
  it('writes back Published + per-platform URLs when post-bridge reports posted', async () => {
    const row = makeRow({ id: 'page_4', status: 'Scheduled', postBridgeId: 'pb_done' })
    const notion = fakeNotion({ activeRows: [row], blocks: [] })
    const pb = fakePb()
    pb.getPost = vi.fn(async () => ({ id: 'pb_done', status: 'posted' }))
    // Real post-bridge /v1/post-results shape: url lives in platform_data.url,
    // platform identity lives in social_account_id (no top-level share_url/platform).
    pb.getPostResults = vi.fn(async () => ({
      data: [
        {
          id: 'res_1', post_id: 'pb_done', success: true, error: null,
          social_account_id: 25903,
          platform_data: { id: '7777', url: 'https://linkedin.com/posts/x', username: null }
        },
        {
          id: 'res_2', post_id: 'pb_done', success: true, error: null,
          social_account_id: 25899,
          platform_data: { id: '2059525', url: 'https://twitter.com/user/status/2059525', username: null }
        }
      ]
    }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    const publishedCall = notion.updateRow.mock.calls.find(c => c[0] === 'page_4' && c[1].Status?.select?.name === 'Published')
    expect(publishedCall).toBeTruthy()
    const urlText = publishedCall[1]['Published URLs'].rich_text[0].text.content
    expect(urlText).toContain('LinkedIn: https://linkedin.com/posts/x')
    expect(urlText).toContain('Twitter: https://twitter.com/user/status/2059525')
  })

  it('skips post-results rows with no platform_data.url', async () => {
    const row = makeRow({ id: 'page_4b', status: 'Scheduled', postBridgeId: 'pb_partial' })
    const notion = fakeNotion({ activeRows: [row], blocks: [] })
    const pb = fakePb()
    pb.getPost = vi.fn(async () => ({ id: 'pb_partial', status: 'posted' }))
    pb.getPostResults = vi.fn(async () => ({
      data: [
        { id: 'r1', success: true, social_account_id: 25903, platform_data: { url: 'https://linkedin.com/posts/x' } },
        { id: 'r2', success: false, social_account_id: 25899, error: 'rate limited', platform_data: null }
      ]
    }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    const publishedCall = notion.updateRow.mock.calls.find(c => c[0] === 'page_4b' && c[1].Status?.select?.name === 'Published')
    const urlText = publishedCall[1]['Published URLs'].rich_text[0].text.content
    expect(urlText).toBe('LinkedIn: https://linkedin.com/posts/x')
  })

  it('marks Failed when post-bridge reports failed', async () => {
    const row = makeRow({ id: 'page_5', status: 'Scheduled', postBridgeId: 'pb_bad' })
    const notion = fakeNotion({ activeRows: [row], blocks: [] })
    const pb = fakePb()
    pb.getPost = vi.fn(async () => ({ id: 'pb_bad', status: 'failed', error: 'auth expired' }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(notion.updateRow).toHaveBeenCalledWith('page_5', expect.objectContaining({
      Status: { select: { name: 'Failed' } }
    }))
  })

  it('leaves Scheduled row alone when still scheduled', async () => {
    const row = makeRow({ id: 'page_6', status: 'Scheduled', postBridgeId: 'pb_wait' })
    const notion = fakeNotion({ activeRows: [row], blocks: [] })
    const pb = fakePb()
    pb.getPost = vi.fn(async () => ({ id: 'pb_wait', status: 'scheduled' }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    // No Status change call
    const statusUpdates = notion.updateRow.mock.calls.filter(([, props]) => props.Status)
    expect(statusUpdates).toHaveLength(0)
  })
})

// Token shape: sha256(caption || scheduledAt || sortedAccountIds || sortedMediaNames)[:16]
function computeEditToken(caption, scheduledAt, accountIds, mediaNames = []) {
  const sortedAccounts = [...accountIds].sort((a, b) => a - b).join(',')
  const sortedMedia = [...mediaNames].sort().join(',')
  const input = `${caption}||${scheduledAt ?? ''}||${sortedAccounts}||${sortedMedia}`
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 16)
}

describe('tick — edit propagation (Synced Edit Token)', () => {
  it('skips PATCH when stored token matches current caption + scheduled_at + accounts', async () => {
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Stable caption' }] } }]
    const matchingToken = computeEditToken('Stable caption', '2026-06-01T12:00:00.000Z', [25903])
    const row = makeRow({ id: 'page_clean', status: 'Scheduled', postBridgeId: 'pb_clean' })
    row.properties['Synced Edit Token'] = { rich_text: [{ plain_text: matchingToken }] }
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb()
    pb.getPost = vi.fn(async () => ({ id: 'pb_clean', status: 'scheduled' }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.updatePost).not.toHaveBeenCalled()
  })

  it('PATCHes and updates stored token when caption changed', async () => {
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Edited caption' }] } }]
    const staleToken = computeEditToken('Old caption', '2026-06-01T12:00:00.000Z', [25903])
    const row = makeRow({ id: 'page_edit', status: 'Scheduled', postBridgeId: 'pb_edit' })
    row.properties['Synced Edit Token'] = { rich_text: [{ plain_text: staleToken }] }
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb()
    pb.getPost = vi.fn(async () => ({ id: 'pb_edit', status: 'scheduled' }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.updatePost).toHaveBeenCalledWith('pb_edit', expect.objectContaining({
      caption: 'Edited caption'
    }))
    const newToken = computeEditToken('Edited caption', '2026-06-01T12:00:00.000Z', [25903])
    expect(notion.updateRow).toHaveBeenCalledWith('page_edit', expect.objectContaining({
      'Synced Edit Token': { rich_text: [{ text: { content: newToken } }] }
    }))
  })

  it('PATCHes when Notion Media is swapped (token includes media names)', async () => {
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Stable caption' }] } }]
    const oldToken = computeEditToken('Stable caption', '2026-06-01T12:00:00.000Z', [25903], ['old.jpg'])
    const row = makeRow({
      id: 'page_media',
      status: 'Scheduled',
      postBridgeId: 'pb_media',
      media: [{ type: 'file', name: 'new.jpg', file: { url: 'https://notion.so/new.jpg' } }]
    })
    row.properties['Synced Edit Token'] = { rich_text: [{ plain_text: oldToken }] }
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb()
    pb.getPost = vi.fn(async () => ({ id: 'pb_media', status: 'scheduled' }))
    pb.createUploadUrl = vi.fn(async () => ({ media_id: 'm_new', upload_url: 'https://up/1' }))
    pb.uploadMedia = vi.fn(async () => ({}))
    const fetchImpl = vi.fn(async () => ({ ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new ArrayBuffer(4) }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl })

    expect(pb.updatePost).toHaveBeenCalledWith('pb_media', expect.objectContaining({ media: ['m_new'] }))
    const newToken = syncToken('Stable caption', '2026-06-01T12:00:00.000Z', [25903], ['new.jpg'])
    expect(notion.updateRow).toHaveBeenCalledWith('page_media', expect.objectContaining({
      'Synced Edit Token': { rich_text: [{ text: { content: newToken } }] }
    }))
  })

  it('writes token without PATCH when storedToken is null (first tick after schema apply)', async () => {
    // Existing Scheduled rows have no Synced Edit Token yet — backfill silently.
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Legacy row' }] } }]
    const row = makeRow({ id: 'page_legacy', status: 'Scheduled', postBridgeId: 'pb_legacy' })
    // No Synced Edit Token set
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb()
    pb.getPost = vi.fn(async () => ({ id: 'pb_legacy', status: 'scheduled' }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.updatePost).not.toHaveBeenCalled()
    const expectedToken = computeEditToken('Legacy row', '2026-06-01T12:00:00.000Z', [25903], [])
    expect(notion.updateRow).toHaveBeenCalledWith('page_legacy', expect.objectContaining({
      'Synced Edit Token': { rich_text: [{ text: { content: expectedToken } }] }
    }))
  })

  it('does NOT PATCH on every tick after initial scheduling (sync writeback would inflate last_edited_time)', async () => {
    // Initial scheduling stamped Last Sync At slightly before Notion's last_edited_time
    // (Notion stamps server-side AFTER our PATCH). Token approach must not confuse this for an edit.
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Just scheduled' }] } }]
    const token = computeEditToken('Just scheduled', '2026-06-01T12:00:00.000Z', [25903])
    const row = makeRow({ id: 'page_fresh', status: 'Scheduled', postBridgeId: 'pb_fresh' })
    row.last_edited_time = '2026-05-26T10:00:01.000Z'
    row.properties['Last Sync At'] = { date: { start: '2026-05-26T10:00:00.000Z' } }
    row.properties['Synced Edit Token'] = { rich_text: [{ plain_text: token }] }
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb()
    pb.getPost = vi.fn(async () => ({ id: 'pb_fresh', status: 'scheduled' }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.updatePost).not.toHaveBeenCalled()
  })
})

describe('tick — initial scheduling writes Synced Edit Token', () => {
  it('writes token on Ready → Scheduled transition', async () => {
    const row = makeRow({ id: 'page_seed', status: 'Ready', platforms: ['LinkedIn'] })
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Seed caption' }] } }]
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb({ createReturn: { id: 'pb_seed' } })

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    const expectedToken = computeEditToken('Seed caption', '2026-06-01T12:00:00.000Z', [25903])
    expect(notion.updateRow).toHaveBeenNthCalledWith(2, 'page_seed', expect.objectContaining({
      'Synced Edit Token': { rich_text: [{ text: { content: expectedToken } }] }
    }))
  })

  it('writes token on Scheduling recovery claim', async () => {
    const row = makeRow({ id: 'page_claim', status: 'Scheduling' })
    const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Claimed caption' }] } }]
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb()
    pb.listRecentPosts = vi.fn(async () => ({
      data: [{ id: 'pb_existing', scheduled_at: '2026-06-01T12:00:00.000Z', caption: 'Claimed caption' }]
    }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    const expectedToken = computeEditToken('Claimed caption', '2026-06-01T12:00:00.000Z', [25903])
    expect(notion.updateRow).toHaveBeenCalledWith('page_claim', expect.objectContaining({
      'Synced Edit Token': { rich_text: [{ text: { content: expectedToken } }] }
    }))
  })
})

describe('tick — revert / cancel', () => {
  it('deletes post-bridge post when row reverts from Scheduled to Drafting', async () => {
    const revertedRow = makeRow({ id: 'page_9', status: 'Drafting', postBridgeId: 'pb_to_kill' })
    const notion = {
      queryByStatus: vi.fn(async () => []),
      queryRowsWithPostBridgeIdInUserState: vi.fn(async () => [revertedRow]),
      fetchPageBlocks: vi.fn(async () => []),
      updateRow: vi.fn(async () => ({}))
    }
    const pb = fakePb()
    pb.deletePost = vi.fn(async () => ({}))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.deletePost).toHaveBeenCalledWith('pb_to_kill')
    expect(notion.updateRow).toHaveBeenCalledWith('page_9', expect.objectContaining({
      'Post Bridge ID': { rich_text: [] }
    }))
  })

  it('continues if post-bridge delete returns 404 (already gone)', async () => {
    const revertedRow = makeRow({ id: 'page_10', status: 'Idea', postBridgeId: 'pb_gone' })
    const notion = {
      queryByStatus: vi.fn(async () => []),
      queryRowsWithPostBridgeIdInUserState: vi.fn(async () => [revertedRow]),
      fetchPageBlocks: vi.fn(async () => []),
      updateRow: vi.fn(async () => ({}))
    }
    const pb = fakePb()
    const err404 = new Error('post-bridge DELETE -> 404: not found')
    err404.status = 404
    pb.deletePost = vi.fn(async () => { throw err404 })

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    // Should still clear the Notion field
    expect(notion.updateRow).toHaveBeenCalledWith('page_10', expect.objectContaining({
      'Post Bridge ID': { rich_text: [] }
    }))
  })

  it('does NOT clear Post Bridge ID on 500 delete error (next tick retries)', async () => {
    const revertedRow = makeRow({ id: 'page_11', status: 'Drafting', postBridgeId: 'pb_500' })
    const notion = {
      queryByStatus: vi.fn(async () => []),
      queryRowsWithPostBridgeIdInUserState: vi.fn(async () => [revertedRow]),
      fetchPageBlocks: vi.fn(async () => []),
      updateRow: vi.fn(async () => ({}))
    }
    const pb = fakePb()
    const err500 = new Error('post-bridge DELETE -> 500: internal')
    err500.status = 500
    pb.deletePost = vi.fn(async () => { throw err500 })

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.deletePost).toHaveBeenCalledWith('pb_500')
    // Critical: do NOT clear the ID — the row must stay linked so next tick retries
    expect(notion.updateRow).not.toHaveBeenCalled()
  })

  it('clears Post Bridge ID when the old post already failed and cannot be deleted', async () => {
    const revertedRow = makeRow({ id: 'page_12', status: 'Drafting', postBridgeId: 'pb_failed' })
    const notion = {
      queryByStatus: vi.fn(async () => []),
      queryRowsWithPostBridgeIdInUserState: vi.fn(async () => [revertedRow]),
      fetchPageBlocks: vi.fn(async () => []),
      updateRow: vi.fn(async () => ({}))
    }
    const pb = fakePb()
    const err400 = new Error('post-bridge DELETE -> 400: Can only delete scheduled or draft posts')
    err400.status = 400
    pb.deletePost = vi.fn(async () => { throw err400 })
    pb.getPost = vi.fn(async () => ({ id: 'pb_failed', status: 'failed' }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(notion.updateRow).toHaveBeenCalledWith('page_12', { 'Post Bridge ID': { rich_text: [] } })
  })

  it('keeps Post Bridge ID when delete fails and the post is still scheduled', async () => {
    const revertedRow = makeRow({ id: 'page_13', status: 'Drafting', postBridgeId: 'pb_sched' })
    const notion = {
      queryByStatus: vi.fn(async () => []),
      queryRowsWithPostBridgeIdInUserState: vi.fn(async () => [revertedRow]),
      fetchPageBlocks: vi.fn(async () => []),
      updateRow: vi.fn(async () => ({}))
    }
    const pb = fakePb()
    const err400 = new Error('post-bridge DELETE -> 400: something else')
    err400.status = 400
    pb.deletePost = vi.fn(async () => { throw err400 })
    pb.getPost = vi.fn(async () => ({ id: 'pb_sched', status: 'scheduled' }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(notion.updateRow).not.toHaveBeenCalled()
  })
})

const para = text => ({ type: 'paragraph', paragraph: { rich_text: [{ plain_text: text }] } })

describe('tick — X links go to the first comment', () => {
  it('sends X a caption without the link and the link as first comment; other platforms keep it', async () => {
    const row = makeRow({ platforms: ['Twitter', 'LinkedIn'] })
    const notion = fakeNotion({ activeRows: [row], blocks: [para('Free guide: https://jcgiusto.com/guide')] })
    const pb = fakePb()
    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })
    const payload = pb.createPost.mock.calls[0][0]
    expect(payload.caption).toBe('Free guide: https://jcgiusto.com/guide')
    expect(payload.platform_configurations.twitter).toEqual({
      caption: 'Free guide:',
      first_comment: 'https://jcgiusto.com/guide'
    })
  })

  it('adds no X config when the post has no link', async () => {
    const row = makeRow({ platforms: ['Twitter'] })
    const notion = fakeNotion({ activeRows: [row], blocks: [para('No links here')] })
    const pb = fakePb()
    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })
    expect(pb.createPost.mock.calls[0][0].platform_configurations).toBeUndefined()
  })

  it('checks the X limit on the X text after the link is moved out', async () => {
    const text = 'x'.repeat(24990) + ' https://jcgiusto.com/a-long-guide-path'
    const row = makeRow({ platforms: ['Twitter'] })
    const notion = fakeNotion({ activeRows: [row], blocks: [para(text)] })
    const pb = fakePb()
    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })
    expect(pb.createPost).toHaveBeenCalled()
  })

  it('also sends the X config when an edit is pushed to a scheduled post', async () => {
    const row = makeRow({ status: 'Scheduled', platforms: ['Twitter'], postBridgeId: 'pb_1' })
    row.properties['Synced Edit Token'] = { rich_text: [{ plain_text: 'stale' }] }
    const notion = fakeNotion({ activeRows: [row], blocks: [para('New: jcgiusto.com')] })
    const pb = fakePb()
    pb.getPost.mockResolvedValue({ id: 'pb_1', status: 'scheduled' })
    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })
    expect(pb.updatePost).toHaveBeenCalledWith('pb_1', expect.objectContaining({
      platform_configurations: { twitter: { caption: 'New:', first_comment: 'jcgiusto.com' } }
    }))
  })
})

describe('tick — YouTube title', () => {
  it('sends the Notion title as the YouTube title', async () => {
    const row = makeRow({ platforms: ['YouTube'], title: 'Why your PDP loses buyers' })
    const notion = fakeNotion({ activeRows: [row], blocks: [para('Description')] })
    const pb = fakePb()
    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })
    expect(pb.createPost.mock.calls[0][0].platform_configurations.youtube).toEqual({ title: 'Why your PDP loses buyers' })
  })

  it('marks Failed when the title is over the YouTube 100-character limit', async () => {
    const row = makeRow({ platforms: ['YouTube'], title: 'T'.repeat(101) })
    const notion = fakeNotion({ activeRows: [row], blocks: [para('Description')] })
    const pb = fakePb()
    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })
    expect(pb.createPost).not.toHaveBeenCalled()
    expect(notion.updateRow).toHaveBeenCalledWith('page_1', expect.objectContaining({
      Status: { select: { name: 'Failed' } },
      Notes: { rich_text: [{ text: { content: expect.stringMatching(/YouTube title/) } }] }
    }))
  })
})

describe('tick — rows not scheduled 2 hours before their slot', () => {
  const NOW = new Date('2026-11-25T22:00:00.000Z')

  it('looks two hours ahead and adds a warning line under existing notes', async () => {
    const late = makeRow({ id: 'late_1', status: 'Drafting', date: '2026-11-26T00:00:00.000Z', notes: 'my own note' })
    const notion = fakeNotion({ lateRows: [late] })
    await tick({ notion, pb: fakePb(), accountMap: ACCOUNT_MAP, fetchImpl: vi.fn(), now: NOW })
    expect(notion.queryUnscheduledSoon).toHaveBeenCalledWith({
      from: '2026-11-25T22:00:00.000Z', to: '2026-11-26T00:00:00.000Z'
    })
    const [id, props] = notion.updateRow.mock.calls[0]
    expect(id).toBe('late_1')
    expect(Object.keys(props)).toEqual(['Notes'])
    const text = props.Notes.rich_text[0].text.content
    expect(text.startsWith('my own note\n')).toBe(true)
    expect(text).toMatch(/NOT SCHEDULED/)
  })

  it('does not add the warning twice', async () => {
    const late = makeRow({ id: 'late_1', status: 'Drafting', date: '2026-11-26T00:00:00.000Z', notes: 'x\n⚠ NOT SCHEDULED — slot 2026-11-26T00:00:00.000Z' })
    const notion = fakeNotion({ lateRows: [late] })
    await tick({ notion, pb: fakePb(), accountMap: ACCOUNT_MAP, fetchImpl: vi.fn(), now: NOW })
    expect(notion.updateRow).not.toHaveBeenCalled()
  })

  it('skips rows with a date but no time (no real slot)', async () => {
    const late = makeRow({ id: 'late_1', status: 'Idea', date: '2026-11-26' })
    const notion = fakeNotion({ lateRows: [late] })
    await tick({ notion, pb: fakePb(), accountMap: ACCOUNT_MAP, fetchImpl: vi.fn(), now: NOW })
    expect(notion.updateRow).not.toHaveBeenCalled()
  })

  it('skips Ready rows that this same tick just scheduled', async () => {
    const ready = makeRow({ id: 'r1', status: 'Ready', date: '2026-11-25T23:00:00.000Z' })
    const notion = fakeNotion({ activeRows: [ready], blocks: [para('Hi')], lateRows: [ready] })
    await tick({ notion, pb: fakePb(), accountMap: ACCOUNT_MAP, fetchImpl: vi.fn(), now: NOW })
    const noteWrites = notion.updateRow.mock.calls.filter(([, p]) => p.Notes && !p.Status)
    expect(noteWrites).toHaveLength(0)
  })
})

describe('tick — carousels and infographics need their slides', () => {
  const blocks = [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Swipe through' }] } }]
  const slide = (n) => ({ type: 'file', name: `slide-${n}.png`, file: { url: `https://notion.so/slide-${n}.png` } })
  const okFetch = () => vi.fn(async () => ({
    ok: true,
    headers: { get: () => 'image/png' },
    arrayBuffer: async () => new ArrayBuffer(4)
  }))

  for (const type of ['Carousel', 'Infographic']) {
    it(`fails a Ready ${type} with no Media and never posts it as text`, async () => {
      const row = makeRow({ id: 'page_c', type, media: [] })
      const notion = fakeNotion({ activeRows: [row], blocks })
      const pb = fakePb()

      await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

      expect(pb.createPost).not.toHaveBeenCalled()
      expect(notion.updateRow).not.toHaveBeenCalledWith('page_c', expect.objectContaining({
        Status: { select: { name: 'Scheduling' } }
      }))
      expect(notion.updateRow).toHaveBeenCalledWith('page_c', {
        Status: { select: { name: 'Failed' } },
        Notes: { rich_text: [{ text: { content: expect.stringMatching(/no Media.*attach the slides/i) } }] }
      })
    })
  }

  it('schedules a Ready Carousel that has its slides, with every slide in order', async () => {
    const row = makeRow({ id: 'page_c', type: 'Carousel', platforms: ['Instagram'], media: [slide(1), slide(2), slide(3)] })
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb({ createReturn: { id: 'pb_car' } })
    let n = 0
    pb.createUploadUrl = vi.fn(async () => ({ media_id: `m${++n}`, upload_url: `https://up/${n}` }))
    pb.uploadMedia = vi.fn(async () => ({}))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: okFetch() })

    expect(pb.createPost).toHaveBeenCalledWith(expect.objectContaining({ media: ['m1', 'm2', 'm3'] }))
    expect(notion.updateRow).toHaveBeenCalledWith('page_c', expect.objectContaining({
      Status: { select: { name: 'Scheduled' } }
    }))
  })

  it('still posts a text-only row whose Type is not a carousel or infographic', async () => {
    const row = makeRow({ id: 'page_t', type: 'Personal Post', media: [] })
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb({ createReturn: { id: 'pb_txt' } })

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.createPost).toHaveBeenCalled()
  })

  it('still posts a text-only row with no Type set', async () => {
    const row = makeRow({ id: 'page_n', media: [] })
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb({ createReturn: { id: 'pb_none' } })

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.createPost).toHaveBeenCalled()
  })

  it('fails a Carousel stuck in Scheduling with no Media instead of re-creating it as text', async () => {
    const row = makeRow({ id: 'page_s', status: 'Scheduling', type: 'Carousel', media: [] })
    const notion = fakeNotion({ activeRows: [row], blocks })
    const pb = fakePb()
    pb.listRecentPosts = vi.fn(async () => ({ data: [] }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.createPost).not.toHaveBeenCalled()
    expect(notion.updateRow).toHaveBeenCalledWith('page_s', expect.objectContaining({
      Status: { select: { name: 'Failed' } }
    }))
  })
})

// Stored token for a row with pictures: "<edit token> m:<picture names key>".
// Rows without pictures keep the plain edit token, as before.
function mediaKey(names) {
  return crypto.createHash('sha256').update([...names].sort().join('\n')).digest('hex').slice(0, 8)
}
function syncToken(caption, scheduledAt, accountIds, mediaNames = []) {
  const edit = computeEditToken(caption, scheduledAt, accountIds, mediaNames)
  return mediaNames.length ? `${edit} m:${mediaKey(mediaNames)}` : edit
}

describe('tick — pictures added or changed after scheduling reach Post Bridge', () => {
  const DATE = '2026-06-01T12:00:00.000Z'
  const slide = (n) => ({ type: 'file', name: `slide-${n}.png`, file: { url: `https://notion.so/slide-${n}.png` } })
  const okFetch = () => vi.fn(async () => ({
    ok: true,
    headers: { get: () => 'image/png' },
    arrayBuffer: async () => new ArrayBuffer(4)
  }))
  function pbWithUploads(postId) {
    const pb = fakePb()
    pb.getPost = vi.fn(async () => ({ id: postId, status: 'scheduled' }))
    let n = 0
    pb.createUploadUrl = vi.fn(async () => ({ media_id: `m${++n}`, upload_url: `https://up/${n}` }))
    pb.uploadMedia = vi.fn(async () => ({}))
    return pb
  }

  it('uploads slides added to a row that was scheduled as text, and sends them in the update', async () => {
    const row = makeRow({ id: 'page_add', status: 'Scheduled', postBridgeId: 'pb_add', type: 'Carousel', platforms: ['Instagram'], media: [slide(1), slide(2)] })
    row.properties['Synced Edit Token'] = { rich_text: [{ plain_text: computeEditToken('Swipe', DATE, [25898]) }] }
    const notion = fakeNotion({ activeRows: [row], blocks: [para('Swipe')] })
    const pb = pbWithUploads('pb_add')

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: okFetch() })

    expect(pb.createUploadUrl).toHaveBeenCalledTimes(2)
    expect(pb.updatePost).toHaveBeenCalledWith('pb_add', expect.objectContaining({
      caption: 'Swipe', scheduled_at: DATE, media: ['m1', 'm2']
    }))
    expect(pb.createPost).not.toHaveBeenCalled()
    expect(notion.updateRow).toHaveBeenCalledWith('page_add', expect.objectContaining({
      'Synced Edit Token': { rich_text: [{ text: { content: syncToken('Swipe', DATE, [25898], ['slide-1.png', 'slide-2.png']) } }] }
    }))
  })

  it('sends the new pictures when the slides were swapped on a row stored with picture names', async () => {
    const row = makeRow({ id: 'page_swap', status: 'Scheduled', postBridgeId: 'pb_swap', media: [slide(3)] })
    row.properties['Synced Edit Token'] = { rich_text: [{ plain_text: syncToken('Swipe', DATE, [25903], ['slide-1.png']) }] }
    const notion = fakeNotion({ activeRows: [row], blocks: [para('Swipe')] })
    const pb = pbWithUploads('pb_swap')

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: okFetch() })

    expect(pb.updatePost).toHaveBeenCalledWith('pb_swap', expect.objectContaining({ media: ['m1'] }))
  })

  it('does not re-upload pictures when only the caption changed', async () => {
    const row = makeRow({ id: 'page_cap', status: 'Scheduled', postBridgeId: 'pb_cap', media: [slide(1), slide(2)] })
    row.properties['Synced Edit Token'] = { rich_text: [{ plain_text: syncToken('Old words', DATE, [25903], ['slide-1.png', 'slide-2.png']) }] }
    const notion = fakeNotion({ activeRows: [row], blocks: [para('New words')] })
    const pb = pbWithUploads('pb_cap')

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: okFetch() })

    expect(pb.createUploadUrl).not.toHaveBeenCalled()
    expect(pb.updatePost).toHaveBeenCalledWith('pb_cap', expect.objectContaining({ caption: 'New words' }))
    expect(pb.updatePost.mock.calls[0][1]).not.toHaveProperty('media')
  })

  it('leaves a row with pictures alone when nothing changed', async () => {
    const row = makeRow({ id: 'page_same', status: 'Scheduled', postBridgeId: 'pb_same', media: [slide(1)] })
    row.properties['Synced Edit Token'] = { rich_text: [{ plain_text: syncToken('Swipe', DATE, [25903], ['slide-1.png']) }] }
    const notion = fakeNotion({ activeRows: [row], blocks: [para('Swipe')] })
    const pb = pbWithUploads('pb_same')

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: okFetch() })

    expect(pb.updatePost).not.toHaveBeenCalled()
    expect(pb.createUploadUrl).not.toHaveBeenCalled()
  })

  it('stores the picture names on first scheduling, so a later caption edit does not re-upload', async () => {
    const row = makeRow({ id: 'page_first', type: 'Carousel', media: [slide(1)] })
    const notion = fakeNotion({ activeRows: [row], blocks: [para('Swipe')] })
    const pb = pbWithUploads('unused')
    pb.createPost = vi.fn(async () => ({ id: 'pb_first' }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: okFetch() })

    expect(notion.updateRow).toHaveBeenCalledWith('page_first', expect.objectContaining({
      Status: { select: { name: 'Scheduled' } },
      'Synced Edit Token': { rich_text: [{ text: { content: syncToken('Swipe', DATE, [25903], ['slide-1.png']) } }] }
    }))
  })
})

describe('tick — setting a row back to Ready replaces its old post instead of duplicating it', () => {
  const err = (status) => Object.assign(new Error(`post-bridge DELETE -> ${status}`), { status })

  it('deletes the old post before creating the new one, and keeps the new ID', async () => {
    const row = makeRow({ id: 'page_re', status: 'Ready', postBridgeId: 'pb_old' })
    const notion = fakeNotion({ activeRows: [row], blocks: [para('Hello again')] })
    const pb = fakePb({ createReturn: { id: 'pb_new' } })
    pb.deletePost = vi.fn(async () => ({}))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.deletePost).toHaveBeenCalledWith('pb_old')
    expect(pb.createPost).toHaveBeenCalledTimes(1)
    expect(pb.deletePost.mock.invocationCallOrder[0]).toBeLessThan(pb.createPost.mock.invocationCallOrder[0])
    const calls = notion.updateRow.mock.calls.filter(c => c[0] === 'page_re')
    expect(calls.at(-1)[1]).toEqual(expect.objectContaining({
      Status: { select: { name: 'Scheduled' } },
      'Post Bridge ID': { rich_text: [{ text: { content: 'pb_new' } }] }
    }))
  })

  it('treats a 404 on the old post as already gone and carries on', async () => {
    const row = makeRow({ id: 'page_404', status: 'Ready', postBridgeId: 'pb_gone' })
    const notion = fakeNotion({ activeRows: [row], blocks: [para('Hello')] })
    const pb = fakePb({ createReturn: { id: 'pb_new' } })
    pb.deletePost = vi.fn(async () => { throw err(404) })

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.createPost).toHaveBeenCalledTimes(1)
  })

  it('marks the row Failed and creates nothing when the old post cannot be deleted', async () => {
    const row = makeRow({ id: 'page_500', status: 'Ready', postBridgeId: 'pb_stuck' })
    const notion = fakeNotion({ activeRows: [row], blocks: [para('Hello')] })
    const pb = fakePb()
    pb.deletePost = vi.fn(async () => { throw err(500) })
    pb.getPost = vi.fn(async () => ({ id: 'pb_stuck', status: 'scheduled' }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.createPost).not.toHaveBeenCalled()
    expect(notion.updateRow).not.toHaveBeenCalledWith('page_500', expect.objectContaining({
      Status: { select: { name: 'Scheduling' } }
    }))
    expect(notion.updateRow).toHaveBeenCalledWith('page_500', {
      Status: { select: { name: 'Failed' } },
      Notes: { rich_text: [{ text: { content: expect.stringMatching(/old post.*could not be deleted/i) } }] }
    })
  })

  it('goes ahead when the old post cannot be deleted because it already failed in Post Bridge', async () => {
    const row = makeRow({ id: 'page_pf', status: 'Ready', postBridgeId: 'pb_failed' })
    const notion = fakeNotion({ activeRows: [row], blocks: [para('Hello')] })
    const pb = fakePb({ createReturn: { id: 'pb_new' } })
    pb.deletePost = vi.fn(async () => { throw err(400) })
    pb.getPost = vi.fn(async () => ({ id: 'pb_failed', status: 'failed' }))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.createPost).toHaveBeenCalledTimes(1)
    const calls = notion.updateRow.mock.calls.filter(c => c[0] === 'page_pf')
    expect(calls.at(-1)[1]).toEqual(expect.objectContaining({
      'Post Bridge ID': { rich_text: [{ text: { content: 'pb_new' } }] }
    }))
  })

  it('deletes the old text post even when the row then fails for missing slides', async () => {
    const row = makeRow({ id: 'page_cm', status: 'Ready', postBridgeId: 'pb_text', type: 'Carousel', media: [] })
    const notion = fakeNotion({ activeRows: [row], blocks: [para('Swipe')] })
    const pb = fakePb()
    pb.deletePost = vi.fn(async () => ({}))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.deletePost).toHaveBeenCalledWith('pb_text')
    expect(pb.createPost).not.toHaveBeenCalled()
    expect(notion.updateRow).toHaveBeenCalledWith('page_cm', expect.objectContaining({
      Status: { select: { name: 'Failed' } }
    }))
  })

  it('does not wipe the new ID when the cleanup sweep still sees the row as Ready with its old ID', async () => {
    const row = makeRow({ id: 'page_sw', status: 'Ready', postBridgeId: 'pb_old' })
    const notion = fakeNotion({ activeRows: [row], blocks: [para('Hello')] })
    notion.queryRowsWithPostBridgeIdInUserState = vi.fn(async () => [row])
    const pb = fakePb({ createReturn: { id: 'pb_new' } })
    pb.deletePost = vi.fn(async () => ({}))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.deletePost).toHaveBeenCalledTimes(1)
    const calls = notion.updateRow.mock.calls.filter(c => c[0] === 'page_sw')
    expect(calls.at(-1)[1]).toEqual(expect.objectContaining({
      'Post Bridge ID': { rich_text: [{ text: { content: 'pb_new' } }] }
    }))
  })

  it('deletes a leftover old post before re-creating a row stuck in Scheduling', async () => {
    const row = makeRow({ id: 'page_st', status: 'Scheduling', postBridgeId: 'pb_left' })
    const notion = fakeNotion({ activeRows: [row], blocks: [para('No match')] })
    const pb = fakePb({ createReturn: { id: 'pb_new' } })
    pb.listRecentPosts = vi.fn(async () => ({ data: [] }))
    pb.deletePost = vi.fn(async () => ({}))

    await tick({ notion, pb, accountMap: ACCOUNT_MAP, fetchImpl: vi.fn() })

    expect(pb.deletePost).toHaveBeenCalledWith('pb_left')
    expect(pb.deletePost.mock.invocationCallOrder[0]).toBeLessThan(pb.createPost.mock.invocationCallOrder[0])
  })
})

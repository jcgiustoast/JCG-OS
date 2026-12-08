import { describe, it, expect } from 'vitest'
import { blocksToCaption, stripSourcesHeader, validateForPlatforms, splitLinksForX } from '../src/caption.js'

describe('blocksToCaption', () => {
  it('joins paragraph blocks with double newlines', () => {
    const blocks = [
      { type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'First line.' }] } },
      { type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Second line.' }] } }
    ]
    expect(blocksToCaption(blocks)).toBe('First line.\n\nSecond line.')
  })

  it('handles bulleted_list_item', () => {
    const blocks = [
      { type: 'bulleted_list_item', bulleted_list_item: { rich_text: [{ plain_text: 'one' }] } },
      { type: 'bulleted_list_item', bulleted_list_item: { rich_text: [{ plain_text: 'two' }] } }
    ]
    expect(blocksToCaption(blocks)).toBe('- one\n- two')
  })

  it('handles heading_2', () => {
    const blocks = [
      { type: 'heading_2', heading_2: { rich_text: [{ plain_text: 'Headline' }] } }
    ]
    expect(blocksToCaption(blocks)).toBe('Headline')
  })

  it('returns empty string for empty input', () => {
    expect(blocksToCaption([])).toBe('')
  })

  it('skips unknown block types silently', () => {
    const blocks = [
      { type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'Keep this.' }] } },
      { type: 'image', image: {} },
      { type: 'paragraph', paragraph: { rich_text: [{ plain_text: 'And this.' }] } }
    ]
    expect(blocksToCaption(blocks)).toBe('Keep this.\n\nAnd this.')
  })

  it('does not merge two lists separated by an unknown block', () => {
    const blocks = [
      { type: 'bulleted_list_item', bulleted_list_item: { rich_text: [{ plain_text: 'a' }] } },
      { type: 'image', image: {} },
      { type: 'bulleted_list_item', bulleted_list_item: { rich_text: [{ plain_text: 'b' }] } }
    ]
    expect(blocksToCaption(blocks)).toBe('- a\n\n- b')
  })
})

describe('stripSourcesHeader', () => {
  it('removes the Sources header block', () => {
    const input = '**Sources:** [a](url), [b](url)\n\n---\n\nReal content here.'
    expect(stripSourcesHeader(input)).toBe('Real content here.')
  })

  it('removes Sources + Wiki header', () => {
    const input = '**Sources:** [a](url)\n**Wiki:** [b](url)\n\n---\n\nReal content.'
    expect(stripSourcesHeader(input)).toBe('Real content.')
  })

  it('leaves input untouched when no header', () => {
    expect(stripSourcesHeader('Just content.')).toBe('Just content.')
  })

  it('does not strip a leading --- with no header', () => {
    const input = '\n---\n\nLegit content with a divider at top.'
    expect(stripSourcesHeader(input)).toBe('\n---\n\nLegit content with a divider at top.')
  })

  it('strips Wiki-only header (no Sources)', () => {
    const input = '**Wiki:** [b](url)\n\n---\n\nContent.'
    expect(stripSourcesHeader(input)).toBe('Content.')
  })
})

describe('validateForPlatforms', () => {
  it('passes a short caption for any platform', () => {
    const result = validateForPlatforms('short', ['Twitter', 'LinkedIn'])
    expect(result.ok).toBe(true)
  })

  // Juan's X account has X Premium: Post Bridge allows 25,000 chars (has_x_premium).
  it('fails Twitter when over 25,000 chars', () => {
    const longCaption = 'x'.repeat(25001)
    const result = validateForPlatforms(longCaption, ['Twitter'])
    expect(result.ok).toBe(false)
    expect(result.reason).toMatch(/Twitter.*25000/)
  })

  it('passes a 25,000-char caption on Twitter', () => {
    const exactlyLimit = 'x'.repeat(25000)
    expect(validateForPlatforms(exactlyLimit, ['Twitter']).ok).toBe(true)
  })

  it('passes a long X post (over 280 chars) on Twitter', () => {
    expect(validateForPlatforms('x'.repeat(1116), ['Twitter']).ok).toBe(true)
  })

  // Threads caps posts at 500 chars and Post Bridge cuts longer text silently.
  it('fails Threads when over 500 chars', () => {
    const result = validateForPlatforms('x'.repeat(1116), ['Threads'])
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('Threads caption is 1116 chars, limit is 500')
  })

  it('passes a 500-char caption on Threads', () => {
    expect(validateForPlatforms('x'.repeat(500), ['Threads']).ok).toBe(true)
  })

  it('fails Threads at 501 chars', () => {
    expect(validateForPlatforms('x'.repeat(501), ['Threads']).ok).toBe(false)
  })

  it('names Threads when a long post goes to X and Threads', () => {
    const result = validateForPlatforms('x'.repeat(1116), ['Twitter', 'Threads'])
    expect(result.ok).toBe(false)
    expect(result.reason).toMatch(/^Threads caption is 1116 chars/)
  })

  it('allows long captions when Twitter not selected', () => {
    const longCaption = 'x'.repeat(500)
    expect(validateForPlatforms(longCaption, ['LinkedIn']).ok).toBe(true)
  })
})

describe('splitLinksForX', () => {
  it('moves full URLs out of the X text and into the first comment', () => {
    const r = splitLinksForX('Grab the guide here: https://jcgiusto.com/guide')
    expect(r.text).toBe('Grab the guide here:')
    expect(r.firstComment).toBe('https://jcgiusto.com/guide')
  })

  it('catches www. links and bare domains, and keeps trailing punctuation in the text', () => {
    const r = splitLinksForX('See www.example.com/a. Also jcgiusto.com, thanks')
    expect(r.text).toBe('See. Also, thanks')
    expect(r.firstComment).toBe('www.example.com/a\njcgiusto.com')
  })

  it('leaves text without links untouched and gives no first comment', () => {
    const r = splitLinksForX('Price is $100M. e.g. not a link')
    expect(r.text).toBe('Price is $100M. e.g. not a link')
    expect(r.firstComment).toBeNull()
  })
})

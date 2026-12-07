import { describe, expect, it } from 'vitest'

import { partnerAgentsMarkdown } from '@/lib/partner-agents'
import {
  partnerApiMarkdown,
  partnerDocs,
  partnerDocsIntro,
} from '@/lib/partner-docs'

const appUrl = 'https://www.pulseapp.click'

const fences = (markdown: string) => markdown.match(/^```/gm)?.length ?? 0

describe('partnerApiMarkdown', () => {
  const markdown = partnerApiMarkdown(appUrl)

  it('holds every section and block the /docs/partners page renders', () => {
    const sections = partnerDocs(appUrl)
    const blocks = [
      ...partnerDocsIntro(appUrl),
      ...sections.flatMap((section) => section.blocks),
    ]
    const expected = [
      ...sections.map((section) => `\n## ${section.title}\n`),
      ...blocks.flatMap((block) => {
        switch (block.kind) {
          case 'text':
            return [block.text]
          case 'code':
            return [block.code]
          case 'list':
            return block.items.map((item) => `- ${item}`)
          case 'table':
            return block.rows.map((row) => `| ${row.join(' | ')} |`)
        }
      }),
    ]
    for (const snippet of expected) expect(markdown).toContain(snippet)
  })

  it('gives every table row one cell per column', () => {
    const tables = partnerDocs(appUrl)
      .flatMap((section) => section.blocks)
      .flatMap((block) => (block.kind === 'table' ? [block] : []))
    expect(tables.length).toBeGreaterThan(0)
    for (const table of tables) {
      for (const row of table.rows) expect(row).toHaveLength(table.head.length)
    }
  })

  it('gives every section a unique anchor', () => {
    const ids = partnerDocs(appUrl).map((section) => section.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('closes every code fence it opens', () => {
    expect(fences(markdown)).toSatisfy(
      (count: number) => count > 0 && count % 2 === 0,
    )
  })
})

describe('partnerAgentsMarkdown', () => {
  const markdown = partnerAgentsMarkdown(appUrl)

  it('tells agents how the user gets a key and where to sign in', () => {
    expect(markdown).toContain('support@pulseapp.click')
    expect(markdown).toContain(`${appUrl}/partner/login`)
    expect(markdown).toContain(`${appUrl}/api/partner/v1`)
  })

  it('closes every code fence it opens', () => {
    expect(fences(markdown)).toSatisfy(
      (count: number) => count > 0 && count % 2 === 0,
    )
  })
})

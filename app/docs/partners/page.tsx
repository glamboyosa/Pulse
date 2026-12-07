import Link from 'next/link'

import { pageMetadata } from '../../layout'
import type { PartnerDocBlock } from '@/lib/partner-docs'
import { CopyButton } from '@/components/copy-button'
import { DocInline } from '@/components/doc-inline'
import { PulseLogo } from '@/components/pulse-logo'
import { env } from '@/env'
import { partnerAgentSetupPrompt } from '@/lib/partner-agents'
import {
  partnerApiMarkdown,
  partnerDocs,
  partnerDocsIntro,
} from '@/lib/partner-docs'

const title = 'Partner API'
const description =
  'Offer Pulse to every business on your platform: create accounts and spots, read feedback, receive signed webhooks and manage your pulse pool.'

export const metadata = pageMetadata({
  title,
  description,
  path: '/docs/partners',
})

const blockKey = (block: PartnerDocBlock) => {
  switch (block.kind) {
    case 'text':
      return `${block.kind}:${block.text}`
    case 'code':
      return `${block.kind}:${block.language}:${block.code}`
    case 'list':
      return `${block.kind}:${block.items.join('\0')}`
    case 'table':
      return `${block.kind}:${block.rows.map((row) => row.join('\t')).join('\0')}`
  }
}

// Phones get no header row: the first two cells share a line, and the
// description wraps below them.
const cellClass = (index: number) => {
  if (index === 0) return 'px-3 py-2 whitespace-nowrap max-sm:py-1 max-sm:pr-0'
  if (index === 1) {
    return 'px-3 py-2 [overflow-wrap:anywhere] sm:min-w-[9rem] max-sm:min-w-0 max-sm:flex-1 max-sm:py-1'
  }
  return 'px-3 py-2 sm:min-w-[9rem] max-sm:basis-full max-sm:py-1'
}

const Block = ({
  block,
  section,
}: {
  block: PartnerDocBlock
  section: string
}) => {
  switch (block.kind) {
    case 'text':
      return (
        <p>
          <DocInline text={block.text} />
        </p>
      )
    case 'list':
      return (
        <ul className="list-disc space-y-2 pl-6">
          {block.items.map((item) => (
            <li key={item}>
              <DocInline text={item} />
            </li>
          ))}
        </ul>
      )
    case 'code':
      return (
        <div className="space-y-3">
          <pre
            tabIndex={0}
            className="overflow-x-auto border-2 border-foreground bg-secondary p-4 text-sm leading-relaxed"
          >
            <code>{block.code}</code>
          </pre>
          <CopyButton
            text={block.code}
            describes={`${section}, ${block.language} example`}
          />
        </div>
      )
    case 'table':
      return (
        <div
          tabIndex={0}
          role="region"
          aria-label={`${section} table`}
          className="overflow-x-auto border-2 border-foreground"
        >
          <table className="w-full text-left text-base max-sm:block">
            <thead className="border-b-2 border-foreground bg-secondary max-sm:hidden">
              <tr>
                {block.head.map((cell) => (
                  <th key={cell} scope="col" className="px-3 py-2 font-black">
                    <DocInline text={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="max-sm:block">
              {block.rows.map((row) => (
                <tr
                  key={row.join('\0')}
                  className="border-t border-foreground/20 align-top max-sm:flex max-sm:flex-wrap max-sm:py-2 max-sm:first:border-t-0"
                >
                  {block.head.map((column, index) => (
                    <td key={column} className={cellClass(index)}>
                      {/* Phones hide the header row and its table semantics. */}
                      <span className="sr-only sm:hidden">
                        {column.replaceAll('`', '')}:{' '}
                      </span>
                      <DocInline text={row[index]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
  }
}

export default function PartnerDocsPage() {
  const appUrl = env.SERVER_URL ?? 'https://www.pulseapp.click'
  const sections = partnerDocs(appUrl)

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b-2 border-foreground">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-4 py-4">
          <Link href="/partners" className="inline-flex items-center gap-3">
            <PulseLogo className="size-8" />
            <span className="font-display text-2xl font-extrabold tracking-tight">
              Pulse
            </span>
          </Link>
          <Link href="/partner/login" className="font-bold hover:underline">
            Partner sign in
          </Link>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-3xl px-4 py-12">
        <h1 className="mb-6 text-4xl font-black text-balance md:text-5xl">
          {title}
        </h1>
        <div className="mb-10 max-w-[65ch] space-y-4 text-lg leading-relaxed">
          {partnerDocsIntro(appUrl).map((block) => (
            <Block key={blockKey(block)} block={block} section={title} />
          ))}
        </div>
        <div className="mb-10 flex flex-wrap items-center gap-4">
          <CopyButton
            text={partnerAgentSetupPrompt(appUrl)}
            label="Copy prompt for your coding agent"
          />
          <CopyButton
            text={partnerApiMarkdown(appUrl)}
            label="Copy as Markdown"
          />
          {/* Raw Markdown route handler, not a Next.js page. */}
          {/* oxlint-disable-next-line nextjs/no-html-link-for-pages */}
          <a
            href="/docs/partners.md"
            className="font-bold underline underline-offset-4"
          >
            View as Markdown
          </a>
        </div>
        <nav aria-label="On this page" className="mb-12">
          <ul className="flex flex-wrap gap-x-5 gap-y-2 font-bold">
            {sections.map((section) => (
              <li key={section.id}>
                <a href={`#${section.id}`} className="hover:underline">
                  {section.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="space-y-14">
          {sections.map((section) => (
            <section
              key={section.id}
              id={section.id}
              className="scroll-mt-6 space-y-4 text-lg leading-relaxed [&>p]:max-w-[65ch] [&>ul]:max-w-[65ch]"
            >
              <h2 className="text-3xl font-black text-balance">
                {section.title}
              </h2>
              {section.blocks.map((block) => (
                <Block
                  key={blockKey(block)}
                  block={block}
                  section={section.title}
                />
              ))}
            </section>
          ))}
        </div>
        <p className="mt-14 border-t-2 border-foreground pt-8">
          <Link
            href="/privacy"
            className="font-bold underline underline-offset-4"
          >
            Privacy policy
          </Link>
        </p>
      </main>
    </div>
  )
}

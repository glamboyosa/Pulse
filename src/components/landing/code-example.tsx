import { Braces, Code2, Terminal } from 'lucide-react'
import { CopyButton } from '@/components/copy-button'

const icons = { HTML: Code2, JSON: Braces, cURL: Terminal }

const highlight = (code: string) => {
  const tokens = []
  let start = 0
  for (const match of code.matchAll(/"[^"]*"|\bcurl\b|<\/?script\b/g)) {
    const [token] = match
    tokens.push(code.slice(start, match.index))
    start = match.index + token.length
    const value = token.startsWith('"') && code[start] !== ':'
    tokens.push(
      <span
        key={match.index}
        className={value ? 'text-[#bce5bf]' : 'font-bold text-[#ffe356]'}
      >
        {token}
      </span>,
    )
  }
  return [...tokens, code.slice(start)]
}

export const CodeExample = ({
  language,
  code,
  label,
}: {
  language: keyof typeof icons
  code: string
  label: string
}) => {
  const Icon = icons[language]
  return (
    <figure className="min-w-0 overflow-hidden rounded-xl border-2 border-foreground bg-card shadow-brutal">
      <figcaption className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <span className="inline-flex items-center gap-2 font-mono text-sm font-bold">
          <Icon aria-hidden="true" className="size-5" />
          {language}
        </span>
        <CopyButton text={code} label="Copy" describes={label} />
      </figcaption>
      <pre
        tabIndex={0}
        aria-label={label}
        className="overflow-x-auto bg-[#191713] p-4 font-mono text-xs leading-6 text-[#faf7ed] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-accent sm:p-5 sm:text-sm"
      >
        <code>{highlight(code)}</code>
      </pre>
    </figure>
  )
}

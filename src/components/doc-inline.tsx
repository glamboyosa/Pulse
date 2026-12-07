// `code`, or **bold** (which can hold code), or [a link](https://…).
const INLINE = /(`[^`]+`|\*\*.+?\*\*|\[[^\]]+\]\([^)]+\))/

/** Docs text with the inline Markdown the guides use: code, bold and links. */
export const DocInline = ({ text }: { text: string }) => {
  let offset = 0
  // Splitting on a captured pattern puts the matches at odd indexes.
  const parts = text.split(INLINE).map((part, index) => {
    const start = offset
    offset += part.length
    return { key: `${start}:${part}`, part, isMarkup: index % 2 === 1 }
  })
  return parts.map(({ key, part, isMarkup }) => {
    if (!isMarkup) return part
    if (part.startsWith('`')) {
      return (
        <code
          key={key}
          className="rounded-sm bg-secondary px-1 py-0.5 text-[0.9em] break-words"
        >
          {part.slice(1, -1)}
        </code>
      )
    }
    if (part.startsWith('**')) {
      return (
        <strong key={key} className="font-black">
          <DocInline text={part.slice(2, -2)} />
        </strong>
      )
    }
    const [, label, href] = part.match(/^\[(.+)\]\((.+)\)$/) ?? []
    return (
      <a
        key={key}
        href={href}
        className="font-bold underline underline-offset-4"
      >
        {label}
      </a>
    )
  })
}

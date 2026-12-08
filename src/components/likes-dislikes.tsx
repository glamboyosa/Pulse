/** What a guest liked and didn't, in the owner's summary language. */
export function LikesDislikes({
  likes,
  dislikes,
  className = '',
}: {
  likes: Array<string>
  dislikes: Array<string>
  className?: string
}) {
  const rows = [
    { label: 'Liked', items: likes },
    { label: "Didn't like", items: dislikes },
  ].filter((row) => row.items.length > 0)
  if (rows.length === 0) return null

  return (
    <dl className={`grid gap-1 font-medium ${className}`}>
      {rows.map((row) => (
        <div key={row.label} className="flex gap-2">
          <dt className="shrink-0 font-bold">{row.label}</dt>
          <dd dir="auto">{row.items.join(' · ')}</dd>
        </div>
      ))}
    </dl>
  )
}

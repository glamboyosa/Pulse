/** Shown the moment the owner opens the Feedback tab, while it loads. */
export default function FeedbackTabLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      className="grid grid-cols-1 gap-8 lg:grid-cols-3"
    >
      <span className="sr-only">Loading feedback…</span>
      <div className="space-y-4 lg:col-span-2">
        {[0, 1, 2].map((row) => (
          <div
            key={row}
            className="h-36 animate-pulse motion-reduce:animate-none rounded-lg border-2 border-foreground/20 bg-card"
          />
        ))}
      </div>
      <div className="h-96 animate-pulse motion-reduce:animate-none rounded-lg border-2 border-foreground/20 bg-card" />
    </div>
  )
}

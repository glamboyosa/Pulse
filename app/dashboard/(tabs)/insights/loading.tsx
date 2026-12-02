/** Shown the moment the owner opens the Insights tab, while it loads. */
export default function InsightsTabLoading() {
  return (
    <div role="status" aria-busy="true" className="space-y-6">
      <span className="sr-only">Loading insights…</span>
      <div className="h-48 animate-pulse motion-reduce:animate-none rounded-lg border-2 border-foreground/20 bg-card" />
      <div className="grid gap-6 md:grid-cols-2">
        <div className="h-64 animate-pulse motion-reduce:animate-none rounded-lg border-2 border-foreground/20 bg-card" />
        <div className="h-64 animate-pulse motion-reduce:animate-none rounded-lg border-2 border-foreground/20 bg-card" />
      </div>
    </div>
  )
}

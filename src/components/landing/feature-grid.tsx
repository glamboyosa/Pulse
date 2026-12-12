import type { LucideIcon } from 'lucide-react'

type Item = { icon: LucideIcon; title: string; body: string }

export const FeatureGrid = ({ features }: { features: Item[] }) => (
  <ul className="grid gap-px overflow-hidden rounded-lg border-2 border-foreground bg-foreground sm:grid-cols-2 lg:grid-cols-3">
    {features.map(({ icon: Icon, title, body }) => (
      <li
        key={title}
        className="bg-card p-6 sm:max-lg:[&:last-child:nth-child(odd)]:col-span-2"
      >
        <Icon className="mb-4 size-7" strokeWidth={2.25} aria-hidden="true" />
        <h3 className="mb-2 text-xl font-bold leading-tight">{title}</h3>
        <p className="font-medium text-muted-foreground">{body}</p>
      </li>
    ))}
  </ul>
)

export const Steps = ({ steps }: { steps: Item[] }) => (
  <ol className="grid gap-8 md:grid-cols-3">
    {steps.map(({ icon: Icon, title, body }) => (
      <li
        key={title}
        className="grid grid-cols-[auto_1fr] items-start gap-4 md:block"
      >
        <span className="inline-flex size-11 items-center justify-center rounded-full border-2 border-foreground bg-accent text-black shadow-brutal-sm md:mb-5">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <div>
          <h3 className="mb-2 text-2xl font-bold leading-tight tracking-tight">
            {title}
          </h3>
          <p className="font-medium text-muted-foreground">{body}</p>
        </div>
      </li>
    ))}
  </ol>
)

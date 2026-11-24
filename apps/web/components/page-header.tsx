export function PageHeader({
  title,
  description,
}: {
  title: string
  description?: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      {description && (
        <p className="text-muted-foreground text-sm leading-relaxed">
          {description}
        </p>
      )}
    </div>
  )
}

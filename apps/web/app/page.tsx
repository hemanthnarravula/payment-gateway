import { PageHeader } from "@/components/page-header"
import { Kbd } from "@workspace/ui/components/kbd"

export default function Page() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Project ready!"
        description="You may now add components and start building. The sidebar lives in the root layout, so it stays on every route."
      />
      <p className="text-muted-foreground text-xs">
        Press <Kbd>d</Kbd> to toggle dark mode, <Kbd>Ctrl+B</Kbd> to toggle the
        sidebar
      </p>
    </div>
  )
}

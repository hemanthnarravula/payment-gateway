import { PageHeader } from "@/components/page-header"

export function DemoPage({
  title,
  description,
}: {
  title: string
  description?: string
}) {
  return (
    <PageHeader
      title={title}
      description={
        description ??
        "This page is wrapped by the root layout, so the sidebar stays put while you navigate."
      }
    />
  )
}

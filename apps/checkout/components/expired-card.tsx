import { Clock } from "lucide-react"

import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"

export function ExpiredCard({ cancelUrl }: { cancelUrl: string | null }) {
  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Clock className="size-5" /> Link expired
        </CardTitle>
        <CardDescription>
          This payment link is no longer valid (links expire after 24 hours).
          Ask the merchant for a new one.
        </CardDescription>
      </CardHeader>
      {cancelUrl && (
        <CardContent>
          <Button
            className="w-full"
            nativeButton={false}
            render={<a href={cancelUrl} />}
          >
            Return to merchant
          </Button>
        </CardContent>
      )}
    </Card>
  )
}

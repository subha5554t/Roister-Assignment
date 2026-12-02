import Link from "next/link";
import { ArrowLeft, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function AppNotFound() {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border bg-card px-6 py-16 text-center">
      <div className="flex size-11 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <SearchX className="size-5" aria-hidden="true" />
      </div>
      <h1 className="mt-4 text-lg font-semibold tracking-tight">Page not found</h1>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">
        The campaign or page you are looking for does not exist. It may have been deleted.
      </p>
      <Button asChild variant="outline" className="mt-5">
        <Link href="/campaigns">
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to campaigns
        </Link>
      </Button>
    </div>
  );
}

"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Dashboard route error:", error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4 py-12">
      <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-xl border border-border bg-card p-6 text-center shadow-sm">
        <div className="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
          <AlertTriangle className="size-6" aria-hidden />
        </div>
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">Unable to load this section</h2>
          <p className="text-sm text-muted-foreground">
            Something went wrong while rendering this view. Your data is safe—try again or return to Overview.
          </p>
          {error.digest && (
            <p className="pt-1 font-mono text-xs text-muted-foreground">Ref: {error.digest}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          <Button onClick={reset} size="sm">
            <RefreshCw className="size-4" data-icon="inline-start" />
            Retry
          </Button>
          <Link href="/pharmacy" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Back to Overview
          </Link>
        </div>
      </div>
    </div>
  );
}

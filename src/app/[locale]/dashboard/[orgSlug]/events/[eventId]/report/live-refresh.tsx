"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

const REFRESH_MS = 20_000;

export function LiveRefresh({ pause, resume, active }: { pause: string; resume: string; active: string }) {
  const [enabled, setEnabled] = useState(true);
  const router = useRouter();

  useEffect(() => {
    if (!enabled) return;
    const refresh = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [enabled, router]);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="secondary" onClick={() => setEnabled((value) => !value)}>
        {enabled ? pause : resume}
      </Button>
      {enabled && <span className="text-sm text-fg-muted">{active}</span>}
    </div>
  );
}

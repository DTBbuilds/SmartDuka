"use client";

import { useEffect, useState } from "react";

export function OperationProgress({ label, hint, waitHint, elapsed = true }: {
  label: string;
  hint?: string;
  waitHint?: string;
  elapsed?: boolean;
}) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!elapsed) return;
    const start = performance.now();
    const id = window.setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [elapsed]);

  const detail = seconds >= 15 && waitHint ? waitHint : hint;
  return (
    <div className="w-full min-w-0 space-y-2 rounded-xl border bg-background p-3 text-left text-foreground">
      <div className="flex items-center justify-between gap-3 text-sm font-medium">
        <span role="status">{label}</span>
        {elapsed && <span aria-hidden="true" className="tabular-nums text-muted-foreground">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </span>}
      </div>
      <div role="progressbar" aria-label={label} className="h-1.5 overflow-hidden rounded-full bg-primary/10">
        <div className="sd-activity h-full w-2/5 rounded-full bg-primary" />
      </div>
      <style>{`
        @keyframes sd-activity { from { transform: translateX(0) } to { transform: translateX(150%) } }
        @media (prefers-reduced-motion: no-preference) {
          .sd-activity { animation: sd-activity 1.3s ease-in-out infinite alternate }
        }
        @media (prefers-reduced-motion: reduce) { .sd-activity { width: 100%; opacity: .55 } }
      `}</style>
      {detail && <p className="text-xs text-muted-foreground" aria-live="polite">{detail}</p>}
    </div>
  );
}

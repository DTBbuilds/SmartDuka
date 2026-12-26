import { Button } from '@smartduka/ui';
import { AlertCircle } from 'lucide-react';

type ReviewLine = { productId: string; name: string; quantity: number; available: number };

export function POSStockReview({ lines, checking, onAdjust }: {
  lines: ReviewLine[];
  checking?: boolean;
  onAdjust: (productId: string, available: number) => void;
}) {
  if (!lines.length && !checking) return null;
  return (
    <section aria-label="Cart stock review" className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      <div role={checking ? 'status' : 'alert'} className="flex items-start gap-2">
        <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <div>
          <p className="font-semibold">{checking ? 'Checking stock in your cart…' : 'Some items need a quantity change'}</p>
          <p className="text-muted-foreground">Your cart is still here. Review the quantities before retrying.</p>
        </div>
      </div>
      {lines.length > 0 && <ul className="max-h-52 space-y-1 overflow-y-auto">
        {lines.map((line) => <li key={line.productId} className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-500/20 pt-2">
          <div className="min-w-0 flex-1 basis-28 break-words">
            <p className="font-medium">{line.name}</p>
            <p className="text-xs text-muted-foreground">{line.quantity} in cart · {line.available} available</p>
          </div>
          <Button size="sm" variant="outline" className="min-h-11 shrink-0"
            aria-label={line.available ? `Use ${line.available} for ${line.name}` : `Remove unavailable ${line.name}`}
            onClick={() => onAdjust(line.productId, line.available)}>
            {line.available ? `Use ${line.available}` : 'Remove'}
          </Button>
        </li>)}
      </ul>}
    </section>
  );
}

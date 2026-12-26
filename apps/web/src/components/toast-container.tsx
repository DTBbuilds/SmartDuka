'use client';

import { Toast } from '@/lib/use-toast';

type ToastContainerProps = {
  toasts: Toast[];
  onDismiss: (id: string) => void;
  inlineOnMobile?: boolean;
};

export function ToastContainer({ toasts, onDismiss, inlineOnMobile }: ToastContainerProps) {
  if (!toasts.length) return null;
  return (
    <div aria-live="polite" className={inlineOnMobile
      ? "relative grid gap-2 px-3 py-1.5 lg:fixed lg:right-3 lg:top-20 lg:z-40 lg:w-80"
      : "fixed top-0 right-0 z-50 flex max-w-sm flex-col gap-2 p-4"}>
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`relative rounded-md bg-card p-3 pr-10 text-sm shadow-lg border animate-in slide-in-from-top-2 fade-in ${
            toast.type === 'success'
              ? 'bg-green-500/10 border-green-500/40 text-green-700 dark:text-green-400'
              : toast.type === 'error'
              ? 'bg-red-500/10 border-red-500/40 text-red-700 dark:text-red-400'
              : 'bg-blue-500/10 border-blue-500/40 text-blue-700 dark:text-blue-400'
          }`}
        >
          <div className="font-medium">{toast.title}</div>
          {toast.message && <div className="text-xs opacity-90 mt-1">{toast.message}</div>}
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => onDismiss(toast.id)}
            className="absolute top-2 right-2 text-foreground/50 hover:text-foreground"
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}

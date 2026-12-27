"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { config } from "@/lib/config";
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Button } from "@smartduka/ui";
import { Clock, AlertCircle, ArrowRight } from "lucide-react";

import { CartLoader } from "@/components/ui/cart-loader";

interface ShiftGuardProps {
  children: React.ReactNode;
}

export function ShiftGuard({ children }: ShiftGuardProps) {
  const { user, token } = useAuth();
  const router = useRouter();
  const [verified, setVerified] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!token || user?.role !== "cashier") return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12000);
    let current = true;
    setError(null);
    setVerified(null);
    void (async () => {
      try {
        const res = await fetch(`${config.apiUrl}/shifts/current`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) throw new Error();
        const body = (await res.text()).trim();
        const shift = body ? JSON.parse(body) : null;
        if (!current) return;
        if (shift !== null && (!shift || typeof shift !== "object" || !(shift._id || shift.id))) throw new Error();
        if (shift && !shift.endTime) setVerified(token);
        else router.replace("/cashier/shift-start?from=pos");
      } catch {
        if (current) setError("Check your connection and retry. Your shift has not been changed.");
      } finally {
        window.clearTimeout(timer);
      }
    })();
    return () => { current = false; window.clearTimeout(timer); controller.abort(); };
  }, [token, user?.role, router, retry]);

  if (user?.role === "cashier" && (!token || verified !== token)) {
    if (!error) return <CartLoader fullScreen title="Checking your shift" description="Preparing your register." />;
    return (
      <div className="flex items-center justify-center min-h-screen p-4">
        <Card className="w-full max-w-md border-yellow-500/50 bg-yellow-50 dark:bg-yellow-950">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Clock className="h-6 w-6 text-yellow-600 dark:text-yellow-400" />
              <CardTitle className="text-yellow-900 dark:text-yellow-100">
                Couldn’t check shift
              </CardTitle>
            </div>
            <CardDescription className="text-yellow-700 dark:text-yellow-300">
              Verify your current shift before opening the POS.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {error && (
              <div className="flex items-start gap-2 p-3 rounded-md bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-800">
                <AlertCircle className="h-4 w-4 text-red-600 dark:text-red-400 mt-0.5" />
                <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
              </div>
            )}
            
            <div className="flex gap-2">
              <Button
                className="flex-1"
                onClick={() => setRetry(value => value + 1)}
              >
                <Clock className="h-4 w-4 mr-2" />
                Retry
              </Button>
              <Button
                aria-label="Cashier dashboard"
                variant="outline"
                onClick={() => router.push("/cashier/dashboard")}
              >
                <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return <>{children}</>;
}

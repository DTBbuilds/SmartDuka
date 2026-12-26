'use client';

import Link from 'next/link';
import { CreditCard } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

/** The shop settings page is the only M-Pesa credential editor. */
export function PaymentConfigs() {
  const { user } = useAuth();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CreditCard className="h-5 w-5" /> M-Pesa checkout
        </CardTitle>
        <CardDescription>
          Every branch uses the shop’s verified Paybill or Till.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {user?.role === 'admin' ? (
          <Link href="/settings?tab=mpesa" className="font-medium text-primary underline underline-offset-4">
            Manage M-Pesa in shop settings
          </Link>
        ) : (
          <p className="text-sm text-muted-foreground">Ask the shop owner to check M-Pesa settings.</p>
        )}
      </CardContent>
    </Card>
  );
}

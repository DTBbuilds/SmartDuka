'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { CartLoader } from '@/components/ui/cart-loader';
import { useAuth } from '@/lib/auth-context';

// The public page is available in the initial HTML while the session resolves.
export function HomeSession({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { user, loading, isAuthenticated } = useAuth();

  useEffect(() => {
    if (loading || !isAuthenticated || !user) return;
    if (user.role === 'admin') router.replace('/admin');
    if (user.role === 'cashier') router.replace('/cashier/dashboard');
    if (user.role === 'super_admin') router.replace('/super-admin');
  }, [user, loading, isAuthenticated, router]);

  if (!loading && isAuthenticated && user) return <CartLoader fullScreen title="Opening SmartDuka" description="Preparing your workspace." />;

  return <>{children}</>;
}

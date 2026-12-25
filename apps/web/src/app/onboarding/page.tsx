'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import { CartLoader } from '@/components/ui/cart-loader';

// Compatibility landing for registration and old bookmarks. No duplicate
// profile submission, payment details, or approval workflow for new shops.
export default function OnboardingPage() {
  const { user, shop, loading } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (loading) return;
    if (!user || user.role !== 'admin') { router.replace('/login'); return; }
    if (shop?.status === 'active') router.replace('/admin');
    else if (shop?.status === 'pending' || shop?.status === 'verified') router.replace('/verification-pending');
    else if (shop?.status === 'rejected') router.replace('/verification-rejected');
  }, [loading, user, shop?.status, router]);

  if (!loading && user?.role === 'admin' && (!shop || !['active', 'pending', 'verified', 'rejected'].includes(shop.status))) {
    return <main className="mx-auto max-w-md p-6"><h1 className="text-xl font-semibold">Workspace access unavailable</h1><p className="mt-3 text-sm text-muted-foreground">Your shop access could not be confirmed. Sign in again or contact SmartDuka support.</p><Link href="/login" className="mt-4 inline-flex text-primary underline">Return to sign in</Link></main>;
  }
  return <div role="status" className="flex min-h-[60vh] items-center justify-center"><CartLoader /></div>;
}

'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@smartduka/ui';
import { useAuth } from '@/lib/auth-context';
import { CartLoader } from '@/components/ui/cart-loader';
import { SmartDukaLogo } from '@/components/brand/smartduka-logo';

// Compatibility for registrations created before instant activation. Never
// override a restriction, invent a submission date or promise a review ETA.
export default function LegacyWorkspaceStatusPage() {
  const router = useRouter();
  const { user, shop, loading, refreshShop, logout, enterDemoMode } = useAuth();
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (loading) return;
    if (!user || user.role !== 'admin') router.replace('/login');
    else if (shop?.status === 'active') router.replace('/admin');
    else if (shop?.status === 'rejected') router.replace('/verification-rejected');
  }, [loading, user, shop?.status, router]);

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true); setMessage('');
    try {
      const updated = await refreshShop();
      if (!updated) setMessage('Could not refresh your workspace status. Please try again.');
      else if (updated.status === 'active') router.replace('/admin');
      else if (updated.status === 'rejected') router.replace('/verification-rejected');
      else setMessage('Workspace status: ' + updated.status + '.');
    } catch { setMessage('Could not refresh your workspace status. Please try again.'); }
    finally { setRefreshing(false); }
  };

  if (loading || !user || user.role !== 'admin' || shop?.status === 'active' || shop?.status === 'rejected') {
    return <CartLoader fullScreen title="Opening your workspace" />;
  }
  const legacyPending = shop?.status === 'pending' || shop?.status === 'verified';
  return (
    <main className="min-h-[70vh] grid place-items-center bg-background px-4 py-10">
      <section className="w-full max-w-md rounded-2xl border bg-card p-6 shadow-sm space-y-4">
        <SmartDukaLogo size="lg" />
        <h1 className="text-2xl font-semibold break-words">{legacyPending ? 'Workspace access pending' : 'Workspace access unavailable'}</h1>
        <p className="text-sm text-muted-foreground">New registrations receive workspace access after account verification. {legacyPending ? 'Your existing registration still needs a status review. Contact SmartDuka support if you need assistance.' : 'Your current shop access cannot be confirmed. Contact support for assistance.'}</p>
        {shop && <p className="text-sm font-medium break-words">{shop.name} · {shop.status}</p>}
        <Button className="w-full" onClick={refresh} disabled={refreshing || !shop}>{refreshing ? 'Checking…' : 'Refresh status'}</Button>
        {shop?.status === 'pending' && <Button variant="outline" className="w-full" onClick={() => { enterDemoMode(shop); router.push('/'); }}>Explore demo mode</Button>}
        {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
        <Button variant="outline" className="w-full" onClick={async () => { await logout(); router.replace('/login'); }}>Sign out</Button>
      </section>
    </main>
  );
}

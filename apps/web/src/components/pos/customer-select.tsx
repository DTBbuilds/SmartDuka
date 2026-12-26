'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { useAuth } from '@/lib/auth-context';
import { Search, User, Phone, Gift, Plus, X, Check, Loader2 } from 'lucide-react';
import { Button, Input, Label, Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@smartduka/ui';
import { useCustomerSearch, useCustomers, Customer, CustomerWithLoyalty, PointsPreview } from '@/hooks/use-customers';
import { cn } from '@/lib/utils';

interface CustomerSelectProps {
  selectedCustomer: CustomerWithLoyalty | null;
  onSelectCustomer: (customer: CustomerWithLoyalty | null) => void;
  onPointsRedemption?: (points: number) => void;
  cartTotal?: number;
  pointsToRedeem?: number;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

const tierColors = {
  bronze: 'bg-amber-100 text-amber-800 border-amber-200',
  silver: 'bg-slate-100 text-slate-700 border-slate-200',
  gold: 'bg-yellow-100 text-yellow-800 border-yellow-300',
  platinum: 'bg-violet-100 text-violet-800 border-violet-200',
};

const tierIcons = {
  bronze: '🥉',
  silver: '🥈',
  gold: '🥇',
  platinum: '👑',
};

export function CustomerSelect({
  selectedCustomer,
  onSelectCustomer,
  onPointsRedemption,
  cartTotal = 0,
  pointsToRedeem = 0,
  onOpenChange,
  className,
}: CustomerSelectProps) {
  const { shop, user } = useAuth();
  const { query, results, searching, searchError, search, clear } = useCustomerSearch();
  const { searchCustomers, quickRegister, getCustomerLoyalty, getPointsPreview, getRecentCustomers } = useCustomers(false);
  const [isOpen, setOpen] = useState(false);
  const [register, setRegister] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  const [notice, setNotice] = useState('');
  const busy = useRef(false);
  const alive = useRef(true);
  const owner = useRef(user?.shopId);
  owner.current = user?.shopId;
  const [pointsPreview, setPointsPreview] = useState<PointsPreview | null>(null);
  const [recent, setRecent] = useState<Customer[]>([]);
  const rows = query.trim() ? results : recent;
  const isKenya = shop?.currency === 'KES';

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    if (!isOpen) return;
    onOpenChange?.(true);
    return () => onOpenChange?.(false);
  }, [isOpen, onOpenChange]);
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setRecent([]);
    getRecentCustomers().then(list => { if (active) setRecent(list); });
    return () => { active = false; };
  }, [isOpen, getRecentCustomers]);

  useEffect(() => {
    let active = true;
    setPointsPreview(null);
    if (selectedCustomer?.loyalty && cartTotal > 0) {
      getPointsPreview(selectedCustomer._id, cartTotal).then(value => { if (active) setPointsPreview(value); });
    }
    return () => { active = false; };
  }, [selectedCustomer, cartTotal, getPointsPreview]);

  function close() {
    if (busy.current) return;
    setOpen(false);
    setRegister(false);
    setError('');
    setName('');
    setPhone('');
    clear();
  }

  function startRegistration() {
    const text = query.trim();
    const numeric = /^[+\d() .-]+$/.test(text);
    setName(numeric ? '' : text);
    setPhone(numeric ? text : '');
    setError('');
    setRegister(true);
  }

  async function attach(existing?: Customer) {
    if (busy.current) return;
    const digits = phone.replace(/\D/g, '');
    if (!existing) {
      if (isKenya && /^(?:0[17]|254[17])/.test(digits) && !/^(?:0|254)[17]\d{8}$/.test(digits)) {
        return setError('Use 10 digits starting with 07 or 01, or include the +254 country code.');
      }
      if (!name.trim()) return setError('Enter the customer’s name.');
      if (!/^\+?[\d() .-]+$/.test(phone.trim()) || !/^\d{7,15}$/.test(digits)) {
        return setError('Enter a valid phone number with 7 to 15 digits.');
      }
    }
    busy.current = true;
    setError('');
    try {
      let customer = existing;
      if (!customer) {
        setProgress('Checking for an existing customer…');
        const local = isKenya && /^(?:254|0)?[17]\d{8}$/.test(digits);
        const key = local ? digits.slice(-9) : digits;
        const matches = await searchCustomers(key);
        if (!alive.current || owner.current !== user?.shopId) return;
        if (matches.some(row => {
          const saved = row.phone.replace(/\D/g, '');
          return local ? /^(?:254|0)?[17]\d{8}$/.test(saved) && saved.endsWith(key) : saved === key;
        })) {
          setRegister(false);
          search(key);
          setError('This number is already registered. Check the name and select the correct customer.');
          return;
        }
        setProgress('Registering customer…');
        customer = await quickRegister(name.trim(), digits);
      }
      if (!alive.current || owner.current !== user?.shopId) return;
      setProgress('Checking loyalty points…');
      const account = await getCustomerLoyalty(customer._id, !existing);
      if (!alive.current || owner.current !== user?.shopId) return;
      const loyalty = account && account.tier && Number.isFinite(account.availablePoints) ? account : undefined;
      setNotice((existing ? 'Customer added to sale.' : 'Customer registered and added to sale.') +
        (loyalty ? '' : ' Loyalty balance unavailable. You can continue checkout.'));
      busy.current = false;
      close();
      onSelectCustomer({ ...customer, loyalty });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not add customer. Search by phone before retrying.');
    } finally {
      busy.current = false;
      setProgress('');
    }
  }


  const handleClearCustomer = useCallback(() => {
    setNotice('');
    onSelectCustomer(null);
    onPointsRedemption?.(0);
  }, [onSelectCustomer, onPointsRedemption]);

  const handlePointsChange = useCallback((points: number) => {
    const maxPoints = selectedCustomer?.loyalty?.availablePoints || 0;
    // Checkout requires a positive payable balance.
    const validPoints = Math.min(Math.max(0, points), maxPoints, Math.max(0, Math.ceil(cartTotal) - 1));
    onPointsRedemption?.(validPoints);
  }, [selectedCustomer, cartTotal, onPointsRedemption]);

  // Selected customer display
  if (selectedCustomer) {
    return (
      <div className={cn('rounded-xl border bg-gradient-to-br from-primary/5 to-primary/10 p-4', className)}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <div className="w-12 h-12 rounded-full bg-primary/20 flex items-center justify-center flex-shrink-0">
              <User className="h-6 w-6 text-primary" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h4 className="font-semibold text-base truncate">{selectedCustomer.name}</h4>
                {selectedCustomer.loyalty && (
                  <span className={cn(
                    'px-2 py-0.5 rounded-full text-xs font-medium border flex items-center gap-1',
                    tierColors[selectedCustomer.loyalty.tier]
                  )}>
                    {tierIcons[selectedCustomer.loyalty.tier]}
                    {selectedCustomer.loyalty.tier.charAt(0).toUpperCase() + selectedCustomer.loyalty.tier.slice(1)}
                  </span>
                )}
              </div>
              <p className="text-sm text-muted-foreground flex items-center gap-1">
                <Phone className="h-3 w-3" />
                {selectedCustomer.phone}
              </p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={handleClearCustomer}
            className="text-muted-foreground hover:text-destructive"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        {notice && <p role="status" className="mt-2 text-xs text-muted-foreground">{notice}</p>}
        {/* Loyalty Points Display & Redemption */}
        {selectedCustomer.loyalty && (
          <div className="mt-4 pt-4 border-t border-primary/20 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Gift className="h-4 w-4 text-primary" />
                <span className="text-sm font-medium">Loyalty Points</span>
              </div>
              <div className="text-right">
                <span className="text-xl font-bold text-primary">
                  {selectedCustomer.loyalty.availablePoints.toLocaleString()}
                </span>
                <span className="text-xs text-muted-foreground ml-1">pts</span>
              </div>
            </div>

            {/* Points Earned Preview */}
            {pointsPreview && pointsPreview.pointsToEarn > 0 && (
              <div className="bg-emerald-50 dark:bg-emerald-950/30 rounded-lg px-3 py-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-emerald-700 dark:text-emerald-300">
                    Points earned from this sale
                  </span>
                  <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">
                    +{pointsPreview.pointsToEarn}
                  </span>
                </div>
                {pointsPreview.nextTier && pointsPreview.pointsToNextTier > 0 && (
                  <div className="mt-1.5">
                    <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
                      <span>{pointsPreview.currentTier}</span>
                      <span>{pointsPreview.pointsToNextTier} pts to {pointsPreview.nextTier}</span>
                    </div>
                    <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-1.5">
                      <div
                        className="bg-gradient-to-r from-emerald-400 to-emerald-600 h-1.5 rounded-full transition-all"
                        style={{ width: `${Math.min(100, pointsPreview.tierProgress)}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {selectedCustomer.loyalty.availablePoints > 0 && onPointsRedemption && (
              <div className="bg-white/50 dark:bg-black/20 rounded-lg p-3 space-y-2">
                <Label className="text-xs font-medium text-muted-foreground">
                  Redeem Points (1 pt = KES 1)
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    value={pointsToRedeem || ''}
                    onChange={(e) => handlePointsChange(parseInt(e.target.value) || 0)}
                    placeholder="0"
                    min={0}
                    max={Math.min(selectedCustomer.loyalty.availablePoints, Math.max(0, Math.ceil(cartTotal) - 1))}
                    className="h-10 text-base font-medium"
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handlePointsChange(selectedCustomer.loyalty!.availablePoints)}
                    className="whitespace-nowrap"
                  >
                    Use maximum
                  </Button>
                </div>
                {pointsToRedeem > 0 && (
                  <p className="text-xs text-emerald-600 font-medium">
                    Discount: KES {pointsToRedeem.toLocaleString()}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={className}>
      <button type="button" aria-haspopup="dialog" aria-expanded={isOpen}
        className="flex w-full items-center gap-3 rounded-xl border border-dashed p-3 text-left hover:border-primary hover:bg-primary/5"
        onClick={() => { setOpen(true); }}>
        <User className="h-5 w-5 text-muted-foreground" />
        <span className="flex-1 text-sm font-medium">Add customer
          <span className="block text-xs font-normal text-muted-foreground">Search or register · Optional</span>
        </span>
        <Plus className="h-4 w-4" />
      </button>
      <Dialog open={isOpen} onOpenChange={open => { if (!open) close(); }}>
        <DialogContent className="max-h-[90dvh] w-[94vw] max-w-md overflow-y-auto rounded-xl"
          onEscapeKeyDown={event => { if (busy.current) event.preventDefault(); }}
          onInteractOutside={event => { if (busy.current || register) event.preventDefault(); }}>
          <DialogHeader>
            <DialogTitle>{register ? 'Register customer' : 'Add customer'}</DialogTitle>
            <DialogDescription>{register ? 'Save the customer and attach them to this sale.' : 'Find a customer by name or phone number.'}</DialogDescription>
          </DialogHeader>
          {register ? (
            <form className="space-y-4" onSubmit={event => { event.preventDefault(); void attach(); }}>
              <label className="block text-sm font-medium">Customer name
                <Input autoFocus={!name} className="mt-1 h-11" autoComplete="off" value={name} disabled={!!progress}
                  onChange={e => { setName(e.target.value); setError(''); }} />
              </label>
              <label className="block text-sm font-medium">Phone number
                <Input type="tel" autoFocus={!!name} className="mt-1 h-11" autoComplete="off" value={phone} disabled={!!progress}
                  placeholder={isKenya ? '07… or +254…' : 'Phone number'}
                  onChange={e => { setPhone(e.target.value); setError(''); }} />
              </label>
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              <div className="flex gap-2">
                <Button type="button" variant="outline" disabled={!!progress} onClick={() => {
                  setRegister(false); setError(''); if (phone.trim()) search(phone.replace(/\D/g, ''));
                }}>Back to search</Button>
                <Button type="submit" className="flex-1" disabled={!!progress}>Register</Button>
              </div>
            </form>
          ) : (
            <>
              <Input autoFocus type="search" aria-label="Search by name or phone" placeholder="Name or phone number"
                value={query} disabled={!!progress} onChange={e => { setError(''); search(e.target.value); }} />
              {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              {searchError ? <div role="alert" className="text-sm text-destructive">
                {searchError} <button className="underline" onClick={() => search(query)}>Retry</button>
              </div> : searching ? <p role="status" className="text-sm">Searching customers…</p> :
                <div className="max-h-[35dvh] divide-y overflow-y-auto">
                  {!query && rows.length > 0 && <p className="pb-2 text-xs text-muted-foreground">Recent customers</p>}
                  {query.trim() && !rows.length && <p role="status" className="text-sm">No matching customers.</p>}
                  {rows.map(customer => (
                    <button type="button" key={customer._id} disabled={!!progress} onClick={() => void attach(customer)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg p-3 text-left hover:bg-muted">
                      <span className="min-w-0 truncate text-sm font-medium">{customer.name}
                        <span className="block text-xs text-muted-foreground">{customer.phone}</span>
                      </span>
                      <Plus className="h-4 w-4 shrink-0" />
                    </button>
                  ))}
                </div>}
              <Button type="button" variant="outline" disabled={!!progress} onClick={startRegistration}>Register new customer</Button>
            </>
          )}
          <div role="status" className="flex items-center gap-2 text-sm empty:hidden">
            {progress && <><Loader2 className="h-4 w-4 motion-safe:animate-spin" />{progress}</>}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Compact customer badge for display in cart/checkout summary
 */
export function CustomerBadge({
  customer,
  onRemove,
  className,
}: {
  customer: CustomerWithLoyalty;
  onRemove?: () => void;
  className?: string;
}) {
  return (
    <div className={cn(
      'inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-primary/10 text-sm',
      className
    )}>
      <User className="h-3.5 w-3.5 text-primary" />
      <span className="font-medium">{customer.name}</span>
      {customer.loyalty && (
        <span className={cn(
          'px-1.5 py-0.5 rounded text-xs font-medium',
          tierColors[customer.loyalty.tier]
        )}>
          {customer.loyalty.availablePoints} pts
        </span>
      )}
      {onRemove && (
        <button
          onClick={onRemove}
          className="hover:text-destructive transition-colors"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { config } from '@/lib/config';
import { useAuth } from '@/lib/auth-context';

export interface Customer {
  _id: string;
  id: string;
  shopId: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  notes?: string;
  totalPurchases: number;
  totalSpent: number;
  lastPurchaseDate?: string;
  lastVisit?: string;
  segment: 'vip' | 'regular' | 'inactive';
  preferences?: {
    favoriteProducts?: string[];
    preferredPaymentMethod?: string;
    notes?: string;
  };
  contactPreferences?: {
    sms: boolean;
    email: boolean;
  };
  createdAt: string;
  updatedAt: string;
}

export interface LoyaltyAccount {
  _id: string;
  shopId: string;
  customerId: string;
  programId: string;
  totalPoints: number;
  availablePoints: number;
  redeemedPoints: number;
  tier: 'bronze' | 'silver' | 'gold' | 'platinum';
  lastEarnedAt?: string;
  lastRedeemedAt?: string;
  referralCode?: string;
  referralCount: number;
}

export interface CustomerWithLoyalty extends Customer {
  loyalty?: LoyaltyAccount;
}

export interface PointsPreview {
  pointsToEarn: number;
  currentPoints: number;
  newBalance: number;
  currentTier: string;
  nextTier: string | null;
  pointsToNextTier: number;
  tierProgress: number;
}

interface CreateCustomerDto {
  name: string;
  phone: string;
  email?: string;
  address?: string;
  notes?: string;
  enrollInLoyalty?: boolean;
}

export function customerPayload({ name, phone, email, address, notes }: CreateCustomerDto) {
  return { name: name.trim(), phone: phone.trim(), email, address, notes };
}

function customerError(status: number | undefined, saving: boolean) {
  if (status === 401) return 'Your session expired. Sign in again.';
  if (status === 403) return 'You do not have access to customers. Ask a shop admin for help.';
  if (status === 409) return 'This number is already registered. Search by phone to select the customer.';
  if (status === 429) return 'Too many attempts. Wait a moment and try again.';
  if (saving && (status === 400 || status === 422)) return 'Check the name and phone number, then try again.';
  return saving ? 'Registration could not be confirmed. Search by phone before trying again.'
    : 'Customer search failed. Check your connection and try again.';
}

interface UseCustomersReturn {
  customers: Customer[];
  loading: boolean;
  error: string | null;
  searchCustomers: (query: string) => Promise<Customer[]>;
  getCustomer: (id: string) => Promise<CustomerWithLoyalty | null>;
  createCustomer: (data: CreateCustomerDto) => Promise<Customer | null>;
  quickRegister: (name: string, phone: string) => Promise<Customer>;
  getCustomerLoyalty: (customerId: string, enroll?: boolean) => Promise<LoyaltyAccount | null>;
  getPointsPreview: (customerId: string, amount: number) => Promise<PointsPreview | null>;
  getRecentCustomers: () => Promise<Customer[]>;
  refetch: () => void;
}

// Simple in-memory cache
const customerCache = new Map<string, { data: Customer[]; timestamp: number }>();
const CACHE_TTL = 30000; // 30 seconds

export function useCustomers(preload = true): UseCustomersReturn {
  const { token, user } = useAuth();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchedRef = useRef(false);

  const fetchCustomers = useCallback(async (forceRefresh = false) => {
    if (!token) return;

    const cacheKey = `customers:list:${user?.shopId}:${user?.sub}`;
    const cached = customerCache.get(cacheKey);
    
    if (!forceRefresh && cached && Date.now() - cached.timestamp < CACHE_TTL) {
      setCustomers(cached.data);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch(`${config.apiUrl}/customers?limit=100`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!res.ok) {
        throw new Error('Failed to fetch customers');
      }

      const data = await res.json();
      const customerList = data.data || data || [];
      
      setCustomers(customerList);
      customerCache.set(cacheKey, { data: customerList, timestamp: Date.now() });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [token, user?.shopId, user?.sub]);

  useEffect(() => {
    if (preload && !fetchedRef.current && token) {
      fetchedRef.current = true;
      fetchCustomers();
    }
  }, [fetchCustomers, token, preload]);

  const searchCustomers = useCallback(async (query: string): Promise<Customer[]> => {
    if (!query.trim()) return [];
    if (!token) throw new Error('Sign in again to search customers.');
    const raw = query.trim();
    const literal = /^[+\d() .-]+$/.test(raw) && /\d/.test(raw) ? raw.replace(/\D/g, '') : raw;
    const term = literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const response = await fetch(`${config.apiUrl}/customers/search?q=${encodeURIComponent(term)}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    if (!response?.ok) throw new Error(customerError(response?.status, false));
    const body = await response.json().catch(() => null);
    const rows = body?.data ?? body;
    if (!Array.isArray(rows) || rows.some(row => !row?._id || typeof row.phone !== 'string')) {
      throw new Error('Could not read customer results. Try again.');
    }
    return rows;
  }, [token]);

  const getCustomer = useCallback(async (id: string): Promise<CustomerWithLoyalty | null> => {
    if (!token || !id) return null;

    try {
      const res = await fetch(`${config.apiUrl}/customers/${id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!res.ok) return null;

      const customer = await res.json();

      // Fetch loyalty account
      try {
        const loyaltyRes = await fetch(
          `${config.apiUrl}/loyalty/account/${id}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );

        if (loyaltyRes.ok) {
          const loyaltyText = await loyaltyRes.text();
          const loyalty = loyaltyText ? JSON.parse(loyaltyText) : null;
          if (loyalty) {
            return { ...customer, loyalty };
          }
        }
      } catch {
        // Loyalty fetch failed, return customer without loyalty
      }

      return customer;
    } catch {
      return null;
    }
  }, [token]);

  const createCustomer = useCallback(async (data: CreateCustomerDto): Promise<Customer | null> => {
    if (!token) return null;

    try {
      const res = await fetch(`${config.apiUrl}/customers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(customerPayload(data)),
      });

      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.message || 'Failed to create customer');
      }

      const customer = await res.json();
      
      // Invalidate cache
      customerCache.clear();
      fetchCustomers(true);

      // Auto-enroll in loyalty program if requested
      if (data.enrollInLoyalty && customer._id) {
        try {
          await fetch(`${config.apiUrl}/loyalty/auto-enroll/${customer._id}`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
            },
          });
        } catch {
          // Enrollment failed, but customer was created
        }
      }

      return customer;
    } catch {
      return null;
    }
  }, [token, fetchCustomers]);

  const quickRegister = useCallback(async (name: string, phone: string): Promise<Customer> => {
    if (!token) throw new Error('Sign in again to register a customer.');
    const response = await fetch(`${config.apiUrl}/customers`, {
      method: 'POST', signal: AbortSignal.timeout(12000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(customerPayload({ name, phone })),
    }).catch(() => null);
    if (!response?.ok) throw new Error(customerError(response?.status, true));
    customerCache.clear();
    const saved = await response.json().catch(() => null);
    if (!saved?._id || !saved.name || !saved.phone) throw new Error(customerError(undefined, true));
    return saved;
  }, [token]);

  const getCustomerLoyalty = useCallback(async (customerId: string, enroll = false): Promise<LoyaltyAccount | null> => {
    if (!token || !customerId) return null;

    try {
      const res = await fetch(
        `${config.apiUrl}/loyalty/${enroll ? "auto-enroll" : "account"}/${encodeURIComponent(customerId)}`,
        { method: enroll ? "POST" : "GET", signal: AbortSignal.timeout(4500), headers: { Authorization: `Bearer ${token}` } }
      );

      if (!res.ok) return null;

      const text = await res.text();
      return text ? JSON.parse(text) : null;
    } catch {
      return null;
    }
  }, [token]);

  const getPointsPreview = useCallback(async (customerId: string, amount: number): Promise<PointsPreview | null> => {
    if (!token || !customerId || amount <= 0) return null;

    try {
      const res = await fetch(
        `${config.apiUrl}/loyalty/points-preview?customerId=${customerId}&amount=${amount}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );

      if (!res.ok) return null;

      const text = await res.text();
      return text ? JSON.parse(text) : null;
    } catch {
      return null;
    }
  }, [token]);

  const getRecentCustomers = useCallback(async (): Promise<Customer[]> => {
    if (!token) return [];

    try {
      const res = await fetch(
        `${config.apiUrl}/customers?limit=5`,
        { headers: { Authorization: `Bearer ${token}` } }
      );

      if (!res.ok) return [];

      const data = await res.json();
      const customerList = data.data || data || [];
      return customerList.slice(0, 5);
    } catch {
      return [];
    }
  }, [token]);

  return {
    customers,
    loading,
    error,
    searchCustomers,
    getCustomer,
    createCustomer,
    quickRegister,
    getCustomerLoyalty,
    getPointsPreview,
    getRecentCustomers,
    refetch: () => fetchCustomers(true),
  };
}

/**
 * Hook to search customers with debouncing
 */
export function useCustomerSearch(debounceMs = 250) {
  const { searchCustomers } = useCustomers(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Customer[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [revision, retry] = useState(0);
  const search = useCallback((value: string) => {
    setQuery(value);
    setResults([]);
    setSearchError('');
    setSearching(Boolean(value.trim()));
    retry(n => n + 1);
  }, []);
  const clear = useCallback(() => search(''), [search]);
  useEffect(() => {
    if (!query.trim()) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const rows = await searchCustomers(query);
        if (active) setResults(rows);
      } catch (error) {
        if (active) setSearchError(error instanceof Error ? error.message : 'Search failed. Try again.');
      } finally {
        if (active) setSearching(false);
      }
    }, debounceMs);
    return () => { active = false; clearTimeout(timer); };
  }, [query, revision, searchCustomers, debounceMs]);
  return { query, results, searching, searchError, search, clear };
}

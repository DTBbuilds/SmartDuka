import Dexie, { Table } from 'dexie';
import { offlineCashStockAllowed, type OfflineCashPreparation } from './offline-cash-preparation';
import { validReceiptCurrency } from './provisional-cash-receipt';
import {sameOutboxScope,validOutboxPayload,eligibleOutbox,canonicalCashProof,nextOutboxAttempt,type CashOutboxScope,type OutboxMeta} from './cash-outbox';

export interface StoredProduct {
  _id: string;
  shopId: string; // Multi-tenancy: isolate products by shop
  name: string;
  price: number;
  stock?: number;
  categoryId?: string;
  updatedAt?: string;
  image?: string;
}

export interface PendingOrder {
  id?: number;
  shopId: string; // Multi-tenancy: isolate orders by shop
  createdAt: number;
  outbox?: OutboxMeta;
  payload: {
    items: Array<{
      productId: string;
      name: string;
      quantity: number;
      unitPrice: number;
    }>;
    // QUALITY-CORE1: optional — the server derives tax from shop settings and
    // never trusts a client-sent rate; legacy queued payloads may still carry it.
    taxRate?: number;
    payments: Array<{
      method: string;
      amount: number;
      reference?: string;
      amountTendered?:number;
      change?:number;
    }>;
    status: 'pending' | 'completed' | 'void';
    isOffline: boolean;
    notes?: string;
    customerName?: string;
    cashierId?: string;
    cashierName?: string;
    idempotencyKey?: string;
    expectedTotal?:number;
    cashOutbox?:boolean;
    cashOutboxBranchId?:string;
    customerId?:string;
    customerPhone?:string;
    loyaltyPointsToRedeem?:number;
    shiftId?:string;
  };
}

export interface MetadataRecord {
  key: string;
  shopId?: string; // Multi-tenancy: isolate metadata by shop where applicable
  value: string | number | boolean | null;
  updatedAt: number;
}

const DB_NAME = 'SmartDukaPOS';

class SmartDukaDB extends Dexie {
  products!: Table<StoredProduct, string>;
  pendingOrders!: Table<PendingOrder, number>;
  metadata!: Table<MetadataRecord, string>;

  constructor() {
    super(DB_NAME);
    
    // Single version schema with multi-tenancy support
    // Version 1 with shopId fields for proper tenant isolation
    this.version(1).stores({
      products: '&_id, shopId, name, categoryId, updatedAt',
      pendingOrders: '++id, shopId, createdAt',
      metadata: '&key, shopId, updatedAt',
    });
  }
}

/**
 * Delete the database completely - used for recovery from version errors
 */
export async function deleteDatabase(): Promise<void> {
  if(await db.pendingOrders.count()>0)throw Error('Unsynchronised sales must be preserved.');
  await Dexie.delete(DB_NAME);
}

// Create database instance
export const db = new SmartDukaDB();

// Handle version errors by deleting and recreating the database
if (typeof window !== 'undefined') {
  db.open().catch(async (err) => {
    if (err?.name === 'VersionError') {
      // Never destroy unsynchronised sales to resolve a schema mismatch.
      // A compatible migration or recovery/export is required.
      console.error('Offline database version mismatch. Local records preserved; offline checkout requires recovery.');
    } else {
      console.error('Failed to open database:', err);
    }
  });
}

/**
 * Multi-tenant helper functions
 * These ensure data isolation between shops
 */

/**
 * Get pending orders for a specific shop only
 */
export async function getPendingOrdersByShop(shopId: string): Promise<PendingOrder[]> {
  if (!shopId) return [];
  return db.pendingOrders.where('shopId').equals(shopId).toArray();
}

/**
 * Get pending order count for a specific shop
 */
export async function getPendingOrderCountByShop(shopId: string): Promise<number> {
  if (!shopId) return 0;
  return db.pendingOrders.where('shopId').equals(shopId).count();
}

/**
 * Add a pending order with shop isolation
 */
export async function addPendingOrder(shopId: string, order: Omit<PendingOrder, 'shopId'>): Promise<number> {
  if (!shopId) throw new Error('shopId is required for multi-tenant isolation');
  return db.pendingOrders.add({ ...order, shopId });
}

/**
 * Delete a pending order (verifies shop ownership)
 */
export async function deletePendingOrder(shopId: string, orderId: number): Promise<void> {
  if (!shopId) throw new Error('shopId is required for multi-tenant isolation');
  const order = await db.pendingOrders.get(orderId);
  if (order && order.shopId === shopId && !order.outbox) {
    await db.pendingOrders.delete(orderId);
  }
}

/**
 * Get products for a specific shop only
 */
export async function getProductsByShop(shopId: string): Promise<StoredProduct[]> {
  if (!shopId) return [];
  return db.products.where('shopId').equals(shopId).toArray();
}

/**
 * Clear all local data for a specific shop (useful on logout)
 */
export async function clearShopData(shopId: string): Promise<void> {
  if (!shopId) return;
  await Promise.all([
    db.products.where('shopId').equals(shopId).delete(),
    // Unsynchronised sales are never part of cache cleanup.
    db.metadata.where('shopId').equals(shopId).delete(),
  ]);
}

/**
 * Clear ALL local data (useful when switching shops or full logout)
 */
export async function clearAllLocalData(): Promise<void> {
  await Promise.all([
    db.products.clear(),
    // Unsynchronised sales are never part of cache cleanup.
    db.metadata.clear(),
  ]);
}

/**
 * CASHIER-P0 F-09: session-scoped clear that PRESERVES unsynced offline
 * orders. Logout (manual or inactivity-triggered) previously wiped the
 * entire IndexedDB including pendingOrders — permanently destroying queued
 * sales that had never reached the server.
 *
 * Safety of preservation:
 * - pendingOrders rows are keyed by shopId; every reader/writer
 *   (getPendingOrdersByShop / deletePendingOrder) filters by the *current*
 *   shopId, so a different shop's user on the same device cannot see or
 *   sync another shop's queued sales.
 * - Queued payloads carry their original idempotencyKey; replaying them
 *   after re-login resolves to the canonical order (tenant-scoped unique
 *   index) — no duplicate sale can be created.
 * - Products/metadata caches are still cleared (they are re-fetchable).
 */
export async function clearSessionDataPreservingPendingOrders(): Promise<void> {
  await Promise.all([db.products.clear(), db.metadata.clear()]);
}

/** Initial persistence and claim are one IndexedDB transaction across tabs.
 * No network call occurs until the immutable cash intent has been committed.
 */
export async function persistCashOutbox(scope:CashOutboxScope,payload:PendingOrder['payload'],preparation?:OfflineCashPreparation,receiptCurrency?:string){
 if(!validOutboxPayload(payload,scope))throw Error('Unsupported cash outbox payload');
 return db.transaction('rw',db.pendingOrders,async()=>{
  const rows=await db.pendingOrders.where('shopId').equals(scope.shopId).toArray();
  if(rows.some(r=>r.payload?.idempotencyKey===payload.idempotencyKey))throw Error('Existing cash sale requires review');
  if(payload.isOffline&&(!preparation||!offlineCashStockAllowed(preparation,scope,payload.items,rows)))throw Error('Offline cash readiness or local stock could not be confirmed. Reconnect before taking payment.');
  const now=Date.now(),leaseToken=crypto.randomUUID();
  const row:PendingOrder={shopId:scope.shopId,createdAt:now,payload,outbox:{version:1,userId:scope.userId,branchId:scope.branchId,state:'sending',attempts:1,nextAttemptAt:now,leaseToken,leaseUntil:now+120000,...(validReceiptCurrency(receiptCurrency)?{receiptCurrency}:{})}};
  row.id=await db.pendingOrders.add(row);
  return row;
 });
}
export async function claimCashOutbox(scope:CashOutboxScope,id:number){
 return db.transaction('rw',db.pendingOrders,async()=>{
  const row=await db.pendingOrders.get(id);
  const now=Date.now();
  if(!row||!eligibleOutbox(row,scope,now)||row.outbox!.attempts>=12)return null;
  const outbox:OutboxMeta={...row.outbox!,state:'sending',attempts:row.outbox!.attempts+1,leaseToken:crypto.randomUUID(),leaseUntil:now+120000};
  await db.pendingOrders.update(id,{outbox});
  return {...row,outbox};
 });
}
export async function completeCashOutbox(scope:CashOutboxScope,claimed:PendingOrder,order:unknown){
 return db.transaction('rw',db.pendingOrders,async()=>{
  if(claimed.id==null)return false;
  const row=await db.pendingOrders.get(claimed.id);
  if(!row||!sameOutboxScope(row,scope)||!claimed.outbox?.leaseToken||row.outbox?.leaseToken!==claimed.outbox.leaseToken||!canonicalCashProof(row,scope,order))return false;
  await db.pendingOrders.delete(claimed.id);
  return true;
 });
}
export async function releaseCashOutbox(scope:CashOutboxScope,claimed:PendingOrder,state:'queued'|'review',reason:string){
 return db.transaction('rw',db.pendingOrders,async()=>{
  if(claimed.id==null)return;
  const row=await db.pendingOrders.get(claimed.id);
  if(!row||!sameOutboxScope(row,scope)||!claimed.outbox?.leaseToken||row.outbox?.leaseToken!==claimed.outbox.leaseToken)return;
  const {leaseToken,leaseUntil,...meta}=row.outbox!;
  await db.pendingOrders.update(claimed.id,{outbox:{...meta,state:meta.attempts>=12?'review':state,reason:meta.attempts>=12?'Retry limit reached; review existing sale':reason,nextAttemptAt:nextOutboxAttempt(meta.attempts)}});
 });
}

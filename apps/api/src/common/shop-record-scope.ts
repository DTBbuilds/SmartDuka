import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';

// Resource ownership is always derived from the authenticated shop, not the
// request payload. Invalid and absent resource identifiers are indistinguishable.
export function requireShopObjectId(shopId: unknown): Types.ObjectId {
  if (typeof shopId !== 'string' || !/^[a-fA-F0-9]{24}$/.test(shopId)) {
    throw new ForbiddenException('Shop access required');
  }
  return new Types.ObjectId(shopId);
}

export function ownedRecordFilter(shopId: unknown, recordId: unknown) {
  const tenant = requireShopObjectId(shopId);
  if (typeof recordId !== 'string' || !/^[a-fA-F0-9]{24}$/.test(recordId)) {
    throw new NotFoundException('Record not found');
  }
  return { shopId: tenant, _id: new Types.ObjectId(recordId) };
}

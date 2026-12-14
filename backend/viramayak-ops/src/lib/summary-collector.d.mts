// SPDX-License-Identifier: MPL-2.0
export const SUMMARY_SQL: string;
export function collectSummary(env: { DB: D1Database; PORTAL_STAFF_MAP?: string }): Promise<{
  schemaVersion: number;
  sample: boolean;
  complete: boolean;
  generatedAt: string;
  salesCutoffAt: string;
  inventoryObservedAt: string;
  timezone: string;
  reportDate: string;
  inventory: { capacity: number; remainingSeats: number; categories: Array<{ id: string; capacity: number; remainingSeats: number }> };
  days: Array<{date: string; confirmedSales: number; paidTickets: number; complimentaryTickets: number; approvedOrders: number; channels: unknown[]; categories: unknown[]; verifiers: unknown[]; operators: unknown[]}>;
  hourly: Record<string, unknown[]>;
  awaitingReview: number;
  todayPreviousSales: number | null;
  staffNamesComplete: boolean;
}>;

// SPDX-License-Identifier: MPL-2.0
import { HttpError, isValidEmail } from "./validation";
import { ticketPrice } from "./ticket-offer";

type DraftItem = { categoryId: string; quantity: number };
type CheckoutDraft = {
  referenceCode: string;
  attendeeName: string;
  attendeePhone: string;
  attendeeEmail: string | null;
  items: DraftItem[];
};

/** Drafts accept incomplete contact information, never allocation or payment state. */
export function validateCheckoutDraft(body: unknown): CheckoutDraft {
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new HttpError(400, "Invalid checkout details.");
  const source = body as Record<string, unknown>;
  const text = (value: unknown, max: number): string => {
    if (value === undefined || value === null) return "";
    if (typeof value !== "string" || value.length > max)
      throw new HttpError(400, "Invalid checkout details.");
    return value.trim();
  };
  const referenceCode = text(source.referenceCode, 8).toUpperCase();
  if (!/^VMK[2-9A-HJ-NP-Z]{5}$/.test(referenceCode))
    throw new HttpError(400, "Invalid checkout reference.");
  const attendeeName = text(source.attendeeName, 100);
  const attendeePhone = text(source.attendeePhone, 32);
  if (!/^[+\d ()-]*$/.test(attendeePhone))
    throw new HttpError(400, "Invalid contact number.");
  const email = text(source.attendeeEmail, 254).toLowerCase();
  if (email && !isValidEmail(email)) throw new HttpError(400, "Invalid contact email.");
  if (!Array.isArray(source.items) || !source.items.length || source.items.length > 10)
    throw new HttpError(400, "Invalid ticket selection.");
  const quantities = new Map<string, number>();
  for (const item of source.items) {
    if (!item || typeof item !== "object") throw new HttpError(400, "Invalid ticket selection.");
    const { categoryId, quantity } = item as Record<string, unknown>;
    if (typeof categoryId !== "string" || categoryId === "cat_pos_200" || !/^cat_[a-z0-9_]{1,40}$/.test(categoryId) ||
        typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > 10)
      throw new HttpError(400, "Invalid ticket selection.");
    quantities.set(categoryId, (quantities.get(categoryId) || 0) + quantity);
  }
  const items = [...quantities].sort(([a], [b]) => a.localeCompare(b))
    .map(([categoryId, quantity]) => ({ categoryId, quantity }));
  if (items.reduce((total, item) => total + item.quantity, 0) > 10)
    throw new HttpError(400, "Maximum 10 tickets per checkout.");
  return { referenceCode, attendeeName, attendeePhone, attendeeEmail: email || null, items };
}

/** Bound owner-scoped upsert; browser prices and identity claims are never trusted. */
export async function saveCheckoutDraft(
  db: D1Database, ownerId: string, verifiedEmail: string | null, draft: CheckoutDraft,
): Promise<boolean> {
  const ids = draft.items.map((item) => item.categoryId);
  const { results } = await db.prepare(
    `SELECT id, price FROM ticket_categories WHERE is_active = 1 AND id IN (${ids.map(() => "?").join(",")})`,
  ).bind(...ids).all<{ id: string; price: number }>();
  if (results.length !== ids.length) throw new HttpError(400, "Invalid ticket selection.");
  const prices = new Map(results.map((row) => [row.id, Number(row.price)]));
  const quantity = draft.items.reduce((total, item) => total + item.quantity, 0);
  const pricedAt = Date.now();
  let amount = 0;
  for (const item of draft.items) {
    const price = prices.get(item.categoryId);
    if (price === undefined || !Number.isFinite(price) || price < 0)
      throw new HttpError(503, "Ticket prices unavailable.");
    amount += item.quantity * ticketPrice(price, pricedAt, item.quantity);
  }
  if (!Number.isFinite(amount) || amount < 0) throw new HttpError(503, "Ticket prices unavailable.");
  const result = await db.prepare(`
    INSERT INTO checkout_drafts
      (reference_code, clerk_user_id, attendee_name, attendee_phone, attendee_email, items_json, quantity, amount_due)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?
    WHERE EXISTS (SELECT 1 FROM checkout_drafts WHERE reference_code = ? AND clerk_user_id = ?)
       OR (SELECT COUNT(*) FROM checkout_drafts WHERE clerk_user_id = ? AND created_at >= datetime('now', '-1 hour')) < 25
    ON CONFLICT(reference_code, clerk_user_id) DO UPDATE SET
      attendee_name = excluded.attendee_name, attendee_phone = excluded.attendee_phone,
      attendee_email = excluded.attendee_email, items_json = excluded.items_json,
      quantity = excluded.quantity, amount_due = excluded.amount_due,
      updated_at = CURRENT_TIMESTAMP
    WHERE (checkout_drafts.attendee_name != excluded.attendee_name
       OR checkout_drafts.attendee_phone != excluded.attendee_phone
       OR checkout_drafts.attendee_email IS NOT excluded.attendee_email
       OR checkout_drafts.items_json != excluded.items_json
       OR checkout_drafts.amount_due != excluded.amount_due)
      AND checkout_drafts.updated_at <= datetime('now', '-2 seconds')
  `).bind(draft.referenceCode, ownerId, draft.attendeeName, draft.attendeePhone,
    verifiedEmail || draft.attendeeEmail, JSON.stringify(draft.items), quantity, amount,
    draft.referenceCode, ownerId, ownerId).run();
  if (result.meta.changes > 0) return true;
  // Distinguish an unchanged snapshot from a quota/throttle deferral so clients
  // can retry changed contact details rather than silently treating them as saved.
  const matching = await db.prepare(`SELECT 1 AS saved FROM checkout_drafts
    WHERE reference_code = ? AND clerk_user_id = ? AND attendee_name = ?
      AND attendee_phone = ? AND attendee_email IS ? AND items_json = ? AND amount_due = ?
  `).bind(draft.referenceCode, ownerId, draft.attendeeName, draft.attendeePhone,
    verifiedEmail || draft.attendeeEmail, JSON.stringify(draft.items), amount).first();
  return Boolean(matching);
}

export async function purgeExpiredCheckoutDrafts(db: D1Database): Promise<void> {
  await db.prepare(`DELETE FROM checkout_drafts WHERE rowid IN (
    SELECT rowid FROM checkout_drafts WHERE retain_until <= datetime('now') LIMIT 20
  )`).run();
}

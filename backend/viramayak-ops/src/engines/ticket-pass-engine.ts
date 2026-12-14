// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK 2026 - Standalone Ticket Pass Engine
 *
 * Decoupled presentation & PDF generator for admission passes.
 * Designed for Cloudflare Workers isolates, Node.js, and Browsers.
 *
 * Strict Guidelines:
 * - Official branding: VIRAMAYAK logo & USJ Faculty of Engineering credit
 * - ZERO technical jargon for end users (no HMAC, SHA, SHA-256, tamper-proof, raw hash strings)
 * - User-facing terminology: "Official Admission Pass", "Booking Reference", "Pass Holder", "Scan at Entrance"
 * - Privacy: Attendee NIC is never rendered on tickets or emails
 * - Pure JavaScript vector PDF generation via pdf-lib & uqr
 */

import { encode } from "uqr";
import { type TicketQrPayload, generateTicketQrSvg, serializeTicketPayload } from "./qr-engine";
import { VIRAMAYAK_PASS_BG_JPG_BASE64 } from "./ticket-pass-bg-data";

export interface TicketOrderInfo {
  reference_code: string;
  attendee_name: string;
  category_id?: string;
  category_name?: string;
  quantity?: number;
  amount_due?: number;
  created_at?: string;
}

export interface IssuedTicketInfo {
  id: string;
  ticket_token: string;
  attendee_name?: string;
  category_id?: string;
  category_name?: string;
  price?: number;
  hmac_signature: string;
  is_used?: number | boolean;
  seat_number?: string | null;
}

export interface TicketPassRenderOptions {
  logoUrl?: string;
  eventTitle?: string;
  organizer?: string;
  eventDate?: string;
  venue?: string;
  supportEmail?: string;
  siteBaseUrl?: string;
  /** Adds a visible warning over generated sample passes in staff previews. */
  previewWatermark?: boolean;
}

export const MAX_TICKET_PDF_COUNT = 100;

export const CANONICAL_CATEGORY_NAMES: Record<string, string> = {
  cat_std: "Main Floor",
  cat_gen: "Comfort Zone",
  cat_prem: "Premium Circle",
  cat_vip: "VIP Lounge",
  cat_pos_200: "STUDENT PASS 200",
};

export function resolveCanonicalCategoryName(
  categoryId?: string | null,
  rawName?: string | null,
): string {
  if (categoryId && CANONICAL_CATEGORY_NAMES[categoryId]) {
    return CANONICAL_CATEGORY_NAMES[categoryId];
  }
  if (rawName) {
    const lower = rawName.toLowerCase();
    if (lower.includes("vip")) return "VIP Lounge";
    if (lower.includes("prem") || lower.includes("circle")) return "Premium Circle";
    if (lower.includes("comfort") || lower.includes("gen")) return "Comfort Zone";
    if (lower.includes("floor") || lower.includes("std") || lower.includes("stand"))
      return "Main Floor";
    return rawName;
  }
  return "Official Admission Pass";
}

function voucherData(order: TicketOrderInfo, ticket: IssuedTicketInfo, total: number) {
  const price =
    ticket.price !== null && ticket.price !== undefined
      ? Number(ticket.price)
      : total === 1 && order.amount_due !== null && order.amount_due !== undefined
        ? Number(order.amount_due)
        : null;
  const qrPayload: TicketQrPayload = {
    t: ticket.ticket_token,
    id: ticket.id,
    o: order.reference_code,
    s: ticket.hmac_signature,
  };
  return {
    passHolder: ticket.attendee_name || order.attendee_name || "Valued Attendee",
    category: resolveCanonicalCategoryName(
      ticket.category_id || order.category_id,
      ticket.category_name || order.category_name,
    ),
    priceText: price !== null && Number.isFinite(price) ? `LKR ${price.toLocaleString()}` : "",
    qrPayload,
  };
}

function assertCompleteTicketSet(order: TicketOrderInfo, tickets: IssuedTicketInfo[]) {
  if (
    tickets.length === 0 ||
    (Number.isInteger(Number(order.quantity)) &&
      Number(order.quantity) > 0 &&
      tickets.length !== Number(order.quantity))
  ) {
    throw new Error("Issued pass count does not match the booking quantity");
  }
  if (
    new Set(tickets.map((ticket) => ticket.id)).size !== tickets.length ||
    new Set(tickets.map((ticket) => ticket.ticket_token)).size !== tickets.length ||
    tickets.some(
      (ticket) =>
        !ticket.id || !ticket.ticket_token || !ticket.hmac_signature || !ticket.category_id,
    )
  ) {
    throw new Error("Issued passes contain missing or duplicate QR credentials");
  }
}

export function escapeHtml(str: any): string {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function sanitizePdfText(str: string): string {
  if (!str) return "";
  return str
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2026]/g, "...")
    .replace(/[^\x20-\x7E\u00A0-\u00FF]/g, "?")
    .trim();
}

function fitPdfText(text: string, font: any, maxWidth: number, fontSize: number): string {
  let fitted = sanitizePdfText(text);
  if (font.widthOfTextAtSize(fitted, fontSize) <= maxWidth) return fitted;
  while (fitted.length > 1 && font.widthOfTextAtSize(`${fitted}...`, fontSize) > maxWidth) {
    fitted = fitted.slice(0, -1);
  }
  return fitted.length > 1 ? `${fitted}...` : fitted;
}

const DEFAULT_OPTIONS: Required<TicketPassRenderOptions> = {
  logoUrl: "https://viramayak.live/assets/viramayak-logo.png",
  eventTitle: "VIRAMAYAK 2026",
  organizer: "Faculty of Engineering, University of Sri Jayewardenepura",
  eventDate: "Friday, 20 November 2026",
  venue: "Mathegoda University Auditorium",
  supportEmail: "support@viramayak.live",
  siteBaseUrl: "https://viramayak.live",
  previewWatermark: false,
};

// 1. ENHANCED CONFIRMATION EMAIL HTML GENERATOR

export function generateEmailHtml(
  order: TicketOrderInfo,
  tickets: IssuedTicketInfo[],
  options?: TicketPassRenderOptions,
): string {
  const opt = { ...DEFAULT_OPTIONS, ...options };
  const primaryAttendee = order.attendee_name || "Valued Attendee";
  const refCode = order.reference_code;
  // Build category summary from actual tickets
  const categoryBreakdown: Record<string, number> = {};
  if (Array.isArray(tickets) && tickets.length > 0) {
    for (const t of tickets) {
      const catName = resolveCanonicalCategoryName(
        t.category_id || order.category_id,
        t.category_name || order.category_name,
      );
      categoryBreakdown[catName] = (categoryBreakdown[catName] || 0) + 1;
    }
  }
  const categoryEntries = Object.entries(categoryBreakdown);
  const isMultiCategory = categoryEntries.length > 1;
  const categoryLabel = isMultiCategory
    ? categoryEntries.map(([name, count]) => `${name} × ${count}`).join(" + ")
    : categoryEntries[0]?.[0] ||
      resolveCanonicalCategoryName(order.category_id, order.category_name);
  const totalAmount = order.amount_due
    ? `LKR ${Number(order.amount_due).toLocaleString()}`
    : "Confirmed";
  const qty = tickets.length || order.quantity || 1;

  return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Official Admission Passes: ${escapeHtml(opt.eventTitle)}</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #F8FAFC; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased; color: #0F172A;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #F8FAFC; padding: 32px 12px;">
        <tr>
          <td align="center">
            <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: 600px; background-color: #FFFFFF; border-radius: 20px; overflow: hidden; border: 1px solid #E2E8F0; box-shadow: 0 10px 25px rgba(0,0,0,0.05);">

              <!-- Brand Header with VIRAMAYAK Logo -->
              <tr>
                <td style="background: #0B0F19; padding: 32px 24px; text-align: center;">
                  <img src="${escapeHtml(opt.logoUrl)}" alt="${escapeHtml(opt.eventTitle)}" width="160" style="max-width: 160px; height: auto; display: block; margin: 0 auto 14px auto;" />
                  <span style="display: block; color: #F59E0B; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 2px; margin-bottom: 4px;">
                    ${escapeHtml(opt.eventTitle)} &mdash; Official Admission
                  </span>
                  <span style="display: block; color: #94A3B8; font-size: 12px;">
                    ${escapeHtml(opt.organizer)}
                  </span>
                </td>
              </tr>

              <!-- Main Body -->
              <tr>
                <td style="padding: 36px 32px 28px 32px;">

                  <!-- Greeting -->
                  <h1 style="margin: 0 0 10px 0; font-size: 22px; font-weight: 800; color: #0F172A; line-height: 1.2;">
                    Your Passes are Confirmed!
                  </h1>
                  <p style="margin: 0 0 6px 0; font-size: 15px; line-height: 1.6; color: #334155;">
                    Dear <strong>${escapeHtml(primaryAttendee)}</strong>,
                  </p>
                  <p style="margin: 0 0 28px 0; font-size: 14px; line-height: 1.7; color: #475569;">
                    Thank you for your booking. We are delighted to confirm that your payment has been verified and your official admission passes for <strong>${escapeHtml(opt.eventTitle)}</strong> are ready.
                  </p>

                  <!-- Booking Summary Box -->
                  <div style="background: #F1F5F9; border-radius: 14px; padding: 20px 22px; margin-bottom: 24px; border: 1px solid #E2E8F0;">
                    <div style="font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; color: #64748B; margin-bottom: 12px;">Booking Summary</div>
                    <table width="100%" cellpadding="4" cellspacing="0" border="0" style="font-size: 13px;">
                      <tr>
                        <td style="color: #64748B; width: 42%;">Booking Reference</td>
                        <td style="color: #0F172A; font-weight: 800; font-family: monospace; font-size: 14px; letter-spacing: 0.5px;">${escapeHtml(refCode)}</td>
                      </tr>
                      <tr>
                        <td style="color: #64748B;">Pass Category</td>
                        <td style="color: #0F172A; font-weight: 700;">${escapeHtml(categoryLabel)}</td>
                      </tr>
                      <tr>
                        <td style="color: #64748B;">Quantity</td>
                        <td style="color: #0F172A; font-weight: 700;">${qty} Pass(es)</td>
                      </tr>
                      <tr>
                        <td style="color: #64748B;">Total Amount Paid</td>
                        <td style="color: #059669; font-weight: 800;">${escapeHtml(totalAmount)}</td>
                      </tr>
                      <tr>
                        <td style="color: #64748B;">Event Date</td>
                        <td style="color: #0F172A; font-weight: 600;">${escapeHtml(opt.eventDate)}</td>
                      </tr>
                      <tr>
                        <td style="color: #64748B;">Venue</td>
                        <td style="color: #0F172A; font-weight: 600;">${escapeHtml(opt.venue)}</td>
                      </tr>
                    </table>
                  </div>

                  <!-- PDF Attachment Notice -->
                  <div style="background: #FFFBEB; border: 1.5px solid #F59E0B; border-radius: 14px; padding: 18px 20px; margin-bottom: 24px;">
                    <table width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td style="width: 36px; vertical-align: top; padding-top: 2px;">
                          <div style="width: 32px; height: 32px; background: #FEF3C7; border: 1px solid #FCD34D; border-radius: 8px; text-align: center; line-height: 32px; color: #92400E; font-weight: 800; font-size: 11px; font-family: monospace;">PDF</div>
                        </td>
                        <td style="vertical-align: top; padding-left: 12px;">
                          <strong style="color: #92400E; font-size: 14px; display: block; margin-bottom: 4px;">Your Printable Passes are Attached</strong>
                          <span style="color: #78350F; font-size: 13px; line-height: 1.5; display: block;">
                            Your official A4 voucher sheet <strong>(VIRAMAYAK_2026_Tickets_${escapeHtml(refCode)}.pdf)</strong> is attached to this email. Each pass contains a unique scannable code &mdash; print and cut along the dashed guides, or save to your phone for digital entry.
                          </span>
                        </td>
                      </tr>
                    </table>
                  </div>

                  <!-- Instructions -->
                  <div style="background: #F0FDF4; border: 1px solid #BBF7D0; border-radius: 12px; padding: 16px 20px; margin-bottom: 28px;">
                    <div style="font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; color: #15803D; margin-bottom: 8px;">Admission Instructions</div>
                    <ul style="margin: 0; padding-left: 18px; color: #166534; font-size: 13px; line-height: 1.9;">
                      <li>Open the attached PDF and print on standard A4 paper.</li>
                      <li>Cut along the dashed lines to separate individual passes.</li>
                      <li>Each pass holder must carry their own pass to the venue.</li>
                      <li>The scannable code on each pass will be verified at the entrance gate.</li>
                    </ul>
                  </div>

                  <!-- CTA Button -->
                  <div style="text-align: center;">
                    <a href="${opt.siteBaseUrl}/my-tickets?ref=${encodeURIComponent(refCode)}" style="display: inline-block; background: #0B0F19; color: #F8FAFC; text-decoration: none; padding: 14px 32px; border-radius: 12px; font-size: 13px; font-weight: 700; letter-spacing: 0.5px;">
                      View &amp; Download Passes &rarr;
                    </a>
                  </div>

                </td>
              </tr>

              <!-- Footer -->
              <tr>
                <td style="background: #F8FAFC; border-top: 1px solid #E2E8F0; padding: 22px 28px; text-align: center; font-size: 12px; color: #64748B;">
                  <p style="margin: 0 0 6px 0; font-weight: 700; color: #334155;">${escapeHtml(opt.eventTitle)} Organizing Committee</p>
                  <p style="margin: 0 0 10px 0;">${escapeHtml(opt.organizer)}</p>
                  <p style="margin: 0; font-size: 11px; color: #94A3B8;">
                    Questions? Reach our team at <a href="mailto:${escapeHtml(opt.supportEmail)}" style="color: #0284C7; text-decoration: none;">${escapeHtml(opt.supportEmail)}</a>
                  </p>
                </td>
              </tr>

            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;
}

export interface RejectionEmailOptions {
  reference_code: string;
  attendee_name: string;
  category_name?: string;
  amount_due?: number;
  rejection_type: "GRACE_PERIOD" | "INSTANT_RELEASE";
  rejection_reason?: string;
  rejection_grace_until?: string | null;
}

export function generateRejectionEmailHtml(
  order: RejectionEmailOptions,
  options?: TicketPassRenderOptions,
): string {
  const opt = { ...DEFAULT_OPTIONS, ...options };
  const primaryAttendee = order.attendee_name || "Valued Attendee";
  const refCode = order.reference_code;
  const isGrace = order.rejection_type === "GRACE_PERIOD";
  const reason =
    order.rejection_reason || "Payment deposit slip verification could not be completed.";

  return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Payment Verification Update: ${escapeHtml(opt.eventTitle)} (Ref: ${escapeHtml(refCode)})</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #F8FAFC; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased; color: #0F172A;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #F8FAFC; padding: 32px 12px;">
        <tr>
          <td align="center">
            <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width: 600px; background-color: #FFFFFF; border-radius: 20px; overflow: hidden; border: 1px solid #E2E8F0; box-shadow: 0 10px 25px rgba(0,0,0,0.05);">

              <!-- Brand Header -->
              <tr>
                <td style="background: #0B0F19; padding: 32px 24px; text-align: center;">
                  <img src="${escapeHtml(opt.logoUrl)}" alt="${escapeHtml(opt.eventTitle)}" width="160" style="max-width: 160px; height: auto; display: block; margin: 0 auto 14px auto;" />
                  <span style="display: block; color: ${isGrace ? "#F59E0B" : "#F43F5E"}; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 2px; margin-bottom: 4px;">
                    ${isGrace ? "Action Required &mdash; Payment Verification" : "Order Cancellation Notice"}
                  </span>
                  <span style="display: block; color: #94A3B8; font-size: 12px;">
                    ${escapeHtml(opt.organizer)}
                  </span>
                </td>
              </tr>

              <!-- Main Body -->
              <tr>
                <td style="padding: 36px 32px 28px 32px;">

                  <h1 style="margin: 0 0 10px 0; font-size: 22px; font-weight: 800; color: #0F172A; line-height: 1.2;">
                    ${isGrace ? "Payment Verification Action Required" : "Order Verification Update"}
                  </h1>
                  <p style="margin: 0 0 6px 0; font-size: 15px; line-height: 1.6; color: #334155;">
                    Dear <strong>${escapeHtml(primaryAttendee)}</strong>,
                  </p>
                  <p style="margin: 0 0 24px 0; font-size: 14px; line-height: 1.7; color: #475569;">
                    ${
                      isGrace
                        ? `Our finance verification team has reviewed your payment submission for booking <strong>${escapeHtml(refCode)}</strong>. We were unable to complete verification with the uploaded deposit slip.`
                        : `We were unable to verify the payment deposit for booking <strong>${escapeHtml(refCode)}</strong>.`
                    }
                  </p>

                  <!-- Notice Box with Reason -->
                  <div style="background: ${isGrace ? "#FFFBEB" : "#FEF2F2"}; border-radius: 14px; padding: 20px 22px; margin-bottom: 24px; border: 1.5px solid ${isGrace ? "#FCD34D" : "#FECDD3"};">
                    <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; color: ${isGrace ? "#B45309" : "#BE123C"}; margin-bottom: 8px;">
                      Verification Feedback
                    </div>
                    <div style="font-size: 14px; font-weight: 600; color: ${isGrace ? "#92400E" : "#9F1239"}; line-height: 1.5;">
                      ${escapeHtml(reason)}
                    </div>
                  </div>

                  ${
                    isGrace
                      ? `
                  <!-- Grace Period Details -->
                  <div style="background: #F8FAFC; border-radius: 14px; padding: 20px 22px; margin-bottom: 28px; border: 1px solid #E2E8F0;">
                    <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; color: #64748B; margin-bottom: 12px;">What You Need To Do</div>
                    <ul style="margin: 0; padding-left: 18px; color: #334155; font-size: 13px; line-height: 1.9;">
                      <li>Your reserved pass(es) will remain held for <strong>2 hours</strong>.</li>
                      <li>Please obtain a clear photo or mobile banking screenshot showing the bank account, transfer amount, date, and reference code.</li>
                      <li>Click the button below to re-upload your corrected proof of payment before your reservation expires.</li>
                    </ul>
                  </div>

                  <!-- CTA Button -->
                  <div style="text-align: center; margin-bottom: 24px;">
                    <a href="${opt.siteBaseUrl}/my-tickets?ref=${encodeURIComponent(refCode)}" style="display: inline-block; background: #0284C7; color: #FFFFFF; text-decoration: none; padding: 14px 32px; border-radius: 12px; font-size: 13px; font-weight: 700; letter-spacing: 0.5px; box-shadow: 0 4px 12px rgba(2, 132, 199, 0.25);">
                      Re-Upload Payment Slip Now &rarr;
                    </a>
                  </div>
                  `
                      : `
                  <!-- Cancellation notice -->
                  <div style="background: #F8FAFC; border-radius: 14px; padding: 20px 22px; margin-bottom: 28px; border: 1px solid #E2E8F0;">
                    <p style="margin: 0; font-size: 13px; line-height: 1.7; color: #475569;">
                      Because verification could not be confirmed, the tickets for this order have been returned to available inventory. If you believe this is an error or already transferred the funds, please contact our finance help desk.
                    </p>
                  </div>
                  `
                  }

                </td>
              </tr>

              <!-- Footer -->
              <tr>
                <td style="background: #F8FAFC; border-top: 1px solid #E2E8F0; padding: 22px 28px; text-align: center; font-size: 12px; color: #64748B;">
                  <p style="margin: 0 0 6px 0; font-weight: 700; color: #334155;">${escapeHtml(opt.eventTitle)} Finance Committee</p>
                  <p style="margin: 0 0 10px 0;">${escapeHtml(opt.organizer)}</p>
                  <p style="margin: 0; font-size: 11px; color: #94A3B8;">
                    Questions? Reach our team at <a href="mailto:${escapeHtml(opt.supportEmail)}" style="color: #0284C7; text-decoration: none;">${escapeHtml(opt.supportEmail)}</a>
                  </p>
                </td>
              </tr>

            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;
}

// 2. OFFICIAL PRINTABLE A4 TICKET PDF GENERATOR (PURE JAVASCRIPT / WORKER COMPATIBLE)

function decodeBase64ToUint8Array(base64: string): Uint8Array {
  const nodeBuffer = (globalThis as typeof globalThis & {
    Buffer?: { from(value: string, encoding: string): Uint8Array };
  }).Buffer;
  if (nodeBuffer) {
    return new Uint8Array(nodeBuffer.from(base64, "base64"));
  }
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

/**
 * Generates an official A4 Printable PDF voucher sheet (4-up layout with scissor cut lines).
 * Zero external browser or native binary dependencies - runs natively on Cloudflare Workers.
 */
export async function generateTicketPdf(
  order: TicketOrderInfo,
  tickets: IssuedTicketInfo[],
  options?: TicketPassRenderOptions,
): Promise<Uint8Array> {
  if (tickets.length > MAX_TICKET_PDF_COUNT) {
    throw new RangeError(
      `Ticket PDF generation is limited to ${MAX_TICKET_PDF_COUNT} passes per document.`,
    );
  }
  assertCompleteTicketSet(order, tickets);
  const mergedOptions = { ...DEFAULT_OPTIONS, ...options };
  const opt = {
    ...mergedOptions,
    eventTitle: sanitizePdfText(mergedOptions.eventTitle),
    organizer: sanitizePdfText(mergedOptions.organizer),
    eventDate: sanitizePdfText(mergedOptions.eventDate),
    venue: sanitizePdfText(mergedOptions.venue),
  };
  const { PDFDocument, rgb, StandardFonts, degrees } = await import("pdf-lib");
  const pdfDoc = await PDFDocument.create();
  // Stable metadata keeps identical ticket attachments identical across retries.
  const createdAt = new Date(order.created_at || 0);
  const documentDate = Number.isNaN(createdAt.getTime()) ? new Date(0) : createdAt;
  pdfDoc.setCreationDate(documentDate);
  pdfDoc.setModificationDate(documentDate);

  // Load standard fonts: Helvetica for crisp data, Times-Roman Bold for classical serif headers (matching Cinzel)
  const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const headerFont = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);

  // Embed compressed background image (DCTDecode JPEG XObject embedded once)
  let embeddedBg: any = null;
  if (VIRAMAYAK_PASS_BG_JPG_BASE64) {
    try {
      const bgBytes = decodeBase64ToUint8Array(VIRAMAYAK_PASS_BG_JPG_BASE64);
      embeddedBg = await pdfDoc.embedJpg(bgBytes);
    } catch {
      embeddedBg = null;
    }
  }

  // Standard A4 dimensions in points: 210mm x 297mm = 595.28 x 841.89
  const PAGE_WIDTH = 595.28;
  const PAGE_HEIGHT = 841.89;
  const MARGIN_X = 28.35; // 10mm margins
  const MARGIN_Y = 28.35;

  const USABLE_WIDTH = PAGE_WIDTH - 2 * MARGIN_X;
  const USABLE_HEIGHT = PAGE_HEIGHT - 2 * MARGIN_Y;

  // 4 vouchers per page
  const VOUCHERS_PER_PAGE = 4;
  const VOUCHER_HEIGHT = USABLE_HEIGHT / VOUCHERS_PER_PAGE; // ~196.3 points each (~69mm)

  const totalTickets = tickets.length > 0 ? tickets.length : 1;
  const totalPages = Math.ceil(totalTickets / VOUCHERS_PER_PAGE);

  // Color constants
  const cDarkNavy = rgb(0.043, 0.059, 0.098); // #0B0F19
  const cGold = rgb(0.961, 0.62, 0.043); // #F59E0B
  const cSlate = rgb(0.2, 0.255, 0.333); // #334155
  const cMuted = rgb(0.392, 0.455, 0.545); // #64748B
  const cBorder = rgb(0.886, 0.91, 0.941); // #E2E8F0
  const cCardBg = rgb(1, 1, 1); // White
  const cCutLine = rgb(0.7, 0.73, 0.78); // Light slate for cut lines

  // Palette adapted for artwork background vs fallback plain card
  const titleColor = embeddedBg ? cGold : cDarkNavy;
  const passNumColor = cGold;
  const orgColor = embeddedBg ? rgb(0.85, 0.85, 0.92) : cMuted;
  const dividerColor = embeddedBg ? rgb(0.55, 0.45, 0.2) : cBorder;
  const passHolderLabelColor = embeddedBg ? rgb(0.85, 0.85, 0.92) : cMuted;
  const passHolderColor = embeddedBg ? rgb(1, 1, 1) : cDarkNavy;

  const labelColor = embeddedBg ? rgb(0.85, 0.85, 0.92) : cMuted;
  const catColor = embeddedBg ? rgb(1, 1, 1) : cSlate;
  const priceValueColor = embeddedBg ? rgb(0.3, 0.88, 0.6) : rgb(0.02, 0.588, 0.412);
  const refLabelColor = embeddedBg ? rgb(0.85, 0.85, 0.92) : cMuted;
  const refValueColor = embeddedBg ? rgb(0.4, 0.8, 1) : rgb(0.008, 0.518, 0.78);

  const scheduleLabelColor = embeddedBg ? rgb(0.85, 0.85, 0.92) : cMuted;
  const scheduleTextColor = embeddedBg ? rgb(0.92, 0.92, 0.96) : cSlate;
  const admissionRuleColor = embeddedBg ? rgb(0.82, 0.82, 0.9) : cMuted;
  const scanLabelColor = embeddedBg ? cGold : rgb(0.02, 0.588, 0.412);

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    const page = pdfDoc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    const pageTickets = tickets.slice(
      pageIdx * VOUCHERS_PER_PAGE,
      (pageIdx + 1) * VOUCHERS_PER_PAGE,
    );

    for (let slotIdx = 0; slotIdx < pageTickets.length; slotIdx++) {
      const ticket = pageTickets[slotIdx];
      const globalIdx = pageIdx * VOUCHERS_PER_PAGE + slotIdx;
      const voucher = voucherData(order, ticket, totalTickets);
      const priceText = sanitizePdfText(voucher.priceText);

      // Voucher Card Bounding Box
      const cardY = PAGE_HEIGHT - MARGIN_Y - (slotIdx + 1) * VOUCHER_HEIGHT;
      const innerY = cardY + 7;
      const innerHeight = VOUCHER_HEIGHT - 14;

      // Draw Voucher Card Background & Border
      if (embeddedBg) {
        page.drawImage(embeddedBg, {
          x: MARGIN_X,
          y: innerY,
          width: USABLE_WIDTH,
          height: innerHeight,
        });
        page.drawRectangle({
          x: MARGIN_X,
          y: innerY,
          width: USABLE_WIDTH,
          height: innerHeight,
          borderColor: rgb(0.85, 0.7, 0.25),
          borderWidth: 0.75,
        });
      } else {
        page.drawRectangle({
          x: MARGIN_X,
          y: innerY,
          width: USABLE_WIDTH,
          height: innerHeight,
          color: cCardBg,
          borderColor: cBorder,
          borderWidth: 1,
        });

        // Left Accent Strip (Gold)
        page.drawRectangle({
          x: MARGIN_X,
          y: innerY,
          width: 10,
          height: innerHeight,
          color: cGold,
        });
      }

      // Horizontal boundaries
      const cardRight = MARGIN_X + USABLE_WIDTH;
      const qrDividerX = cardRight - 120;
      const contentLeft = MARGIN_X + 22;
      const contentRight = qrDividerX - 10;
      const maxContentWidth = contentRight - contentLeft;

      // Top Header of Card
      const headerY = innerY + innerHeight - 19;
      const passNumberStr = `PASS ${globalIdx + 1} OF ${totalTickets}`;
      const passNumWidth = helveticaBold.widthOfTextAtSize(passNumberStr, 8);
      const titleWidth = Math.max(160, maxContentWidth - passNumWidth - 16);

      page.drawText(fitPdfText(opt.eventTitle, headerFont, titleWidth, 13.5), {
        x: contentLeft,
        y: headerY,
        size: 13.5,
        font: headerFont,
        color: titleColor,
      });

      page.drawText(passNumberStr, {
        x: contentRight - passNumWidth,
        y: headerY + 1,
        size: 8,
        font: helveticaBold,
        color: passNumColor,
      });

      // Sub-header organizer credit
      page.drawText(fitPdfText(opt.organizer, helvetica, maxContentWidth, 7.5), {
        x: contentLeft,
        y: headerY - 13,
        size: 7.5,
        font: helvetica,
        color: orgColor,
      });

      // Top Divider Line
      page.drawLine({
        start: { x: contentLeft, y: headerY - 20 },
        end: { x: contentRight, y: headerY - 20 },
        thickness: 0.75,
        color: dividerColor,
      });

      // Pass Holder Name
      page.drawText("PASS HOLDER", {
        x: contentLeft,
        y: headerY - 32,
        size: 6.5,
        font: helveticaBold,
        color: passHolderLabelColor,
      });

      const passHolder = fitPdfText(
        voucher.passHolder.toUpperCase(),
        headerFont,
        maxContentWidth,
        11.5,
      );
      page.drawText(passHolder, {
        x: contentLeft,
        y: headerY - 45,
        size: 11.5,
        font: headerFont,
        color: passHolderColor,
      });

      // Subgrid Data Columns (Dedicated slots - zero overlap guaranteed)
      const dataLabelY = headerY - 60;
      const dataValueY = headerY - 73;

      // 3 Columns: Category (140pt) | Value (110pt) | Ref (125pt)
      const col1X = contentLeft;
      const col2X = contentLeft + 145;
      const col3X = contentLeft + 265;

      // Col 1: Category
      page.drawText("CATEGORY", {
        x: col1X,
        y: dataLabelY,
        size: 6.5,
        font: helveticaBold,
        color: labelColor,
      });
      page.drawText(fitPdfText(voucher.category, helveticaBold, 135, 9.5), {
        x: col1X,
        y: dataValueY,
        size: 9.5,
        font: helveticaBold,
        color: catColor,
      });

      // Col 2: Pass Value
      page.drawText("PASS VALUE", {
        x: col2X,
        y: dataLabelY,
        size: 6.5,
        font: helveticaBold,
        color: labelColor,
      });
      page.drawText(fitPdfText(priceText || "Included", helveticaBold, 105, 9.5), {
        x: col2X,
        y: dataValueY,
        size: 9.5,
        font: helveticaBold,
        color: priceValueColor,
      });

      // Col 3: Reference
      page.drawText("BOOKING REFERENCE", {
        x: col3X,
        y: dataLabelY,
        size: 6.5,
        font: helveticaBold,
        color: refLabelColor,
      });
      page.drawText(fitPdfText(order.reference_code || "VMK2026", helveticaBold, 120, 9.5), {
        x: col3X,
        y: dataValueY,
        size: 9.5,
        font: helveticaBold,
        color: refValueColor,
      });

      // Middle Divider Line
      page.drawLine({
        start: { x: contentLeft, y: headerY - 84 },
        end: { x: contentRight, y: headerY - 84 },
        thickness: 0.75,
        color: dividerColor,
      });

      // Event Date & Venue
      page.drawText("EVENT SCHEDULE & VENUE", {
        x: contentLeft,
        y: headerY - 95,
        size: 6.5,
        font: helveticaBold,
        color: scheduleLabelColor,
      });

      page.drawText(
        fitPdfText(`${opt.eventDate}   |   ${opt.venue}`, helvetica, maxContentWidth, 8),
        {
          x: contentLeft,
          y: headerY - 107,
          size: 8,
          font: helvetica,
          color: scheduleTextColor,
        },
      );

      // Admission Rule Footer
      page.drawText(
        "Official Admission Pass • Valid for single admission • Present physical voucher or digital pass at entrance gate.",
        {
          x: contentLeft,
          y: innerY + 11,
          size: 6.5,
          font: helvetica,
          color: admissionRuleColor,
        },
      );

      // Vertical Divider before QR code
      page.drawLine({
        start: { x: qrDividerX, y: innerY + 8 },
        end: { x: qrDividerX, y: innerY + innerHeight - 8 },
        thickness: 0.75,
        color: dividerColor,
      });

      // Vector qr code rendering (direct boolean matrix to vector rectangles)
      const qrPayloadStr = serializeTicketPayload(voucher.qrPayload);
      const qrEncoded = encode(qrPayloadStr, { ecc: "Q", border: 2 });
      const qrMatrix = qrEncoded.data;
      const qrMatrixSize = qrEncoded.size;

      const qrBoxSize = 92; // 92x92 pt QR code
      const qrX = qrDividerX + (120 - qrBoxSize) / 2;
      const qrY = innerY + (innerHeight - qrBoxSize) / 2 + 5;
      const moduleSize = qrBoxSize / qrMatrixSize;

      // Draw pure white background for QR
      page.drawRectangle({
        x: qrX - 2,
        y: qrY - 2,
        width: qrBoxSize + 4,
        height: qrBoxSize + 4,
        color: rgb(1, 1, 1),
      });

      // Draw crisp vector dark modules
      for (let r = 0; r < qrMatrixSize; r++) {
        for (let c = 0; c < qrMatrixSize; c++) {
          if (qrMatrix[r][c]) {
            page.drawRectangle({
              x: qrX + c * moduleSize,
              y: qrY + (qrMatrixSize - 1 - r) * moduleSize, // Invert Y for PDF coordinates
              width: moduleSize + 0.05, // Slight overlap prevents micro sub-pixel gaps
              height: moduleSize + 0.05,
              color: cDarkNavy,
            });
          }
        }
      }

      // "SCAN AT ENTRANCE" label below QR
      const scanText = "SCAN AT ENTRANCE";
      const scanTextWidth = helveticaBold.widthOfTextAtSize(scanText, 6.5);
      page.drawText(scanText, {
        x: qrX + (qrBoxSize - scanTextWidth) / 2,
        y: qrY - 11,
        size: 6.5,
        font: helveticaBold,
        color: scanLabelColor,
      });

      // Dashed scissor cutting guides (between Vouchers)
      if (slotIdx < pageTickets.length - 1) {
        const cutY = cardY;

        // Draw Scissor Symbol & text guide
        page.drawText(
          "[cut here] - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -",
          {
            x: MARGIN_X + 2,
            y: cutY - 3,
            size: 6,
            font: helvetica,
            color: cCutLine,
          },
        );
      }
    }

    // Page Number Footer (Tiny & unobtrusive)
    const pageFooter = fitPdfText(
      `VIRAMAYAK 2026 Official Admission Pass Sheet  |  Page ${pageIdx + 1} of ${totalPages}  |  Booking Ref: ${order.reference_code}`,
      helvetica,
      USABLE_WIDTH,
      6.5,
    );
    page.drawText(pageFooter, {
      x: MARGIN_X,
      y: 12,
      size: 6.5,
      font: helvetica,
      color: cMuted,
    });

    if (opt.previewWatermark) {
      page.drawText("PREVIEW - NOT VALID FOR ENTRY", {
        x: 104,
        y: PAGE_HEIGHT / 2,
        size: 22,
        font: helveticaBold,
        color: rgb(0.72, 0.12, 0.12),
        opacity: 0.58,
        rotate: degrees(32),
      });
    }
  }

  return await pdfDoc.save();
}

// 3. WEB TICKET CARD RENDERER (For /my-tickets Portal)

export const VIRAMAYAK_PASS_BACKGROUND_URL = "/assets/ticket-pass-background.png";

export function renderWebTicketCardHtml(
  ticket: IssuedTicketInfo,
  order: TicketOrderInfo,
  index: number,
  total: number,
  options?: TicketPassRenderOptions,
): string {
  const opt = { ...DEFAULT_OPTIONS, ...options };
  const voucher = voucherData(order, ticket, total);
  const passHolder = voucher.passHolder;
  const refCode = order.reference_code;
  const category = voucher.category;
  const priceText = voucher.priceText;
  const isUsed = Boolean(ticket.is_used);

  const qrSvg = generateTicketQrSvg(voucher.qrPayload, { size: 160, ecc: "Q" });
  const bgUrl = `${opt.siteBaseUrl || "https://viramayak.live"}/assets/ticket-pass-background.png`;

  return `
    <div class="ticket-web-card p-5 sm:p-6 rounded-2xl shadow-sm hover:shadow-md transition-shadow relative overflow-hidden"
         style="background-color: #0B0F19; background-image: url('${bgUrl}'); background-size: cover; background-position: center; background-repeat: no-repeat; border: 1px solid rgba(234, 179, 8, 0.28); font-family: 'Poppins', -apple-system, sans-serif;"
         data-ticket-id="${escapeHtml(ticket.id)}">
      <!-- Top Card Header -->
      <div class="flex items-center justify-between gap-2 pb-4 border-b border-amber-500/20">
        <div class="flex items-center gap-2">
          <span class="w-2.5 h-2.5 rounded-full ${isUsed ? "bg-slate-500" : "bg-emerald-400 animate-pulse"}" ${isUsed ? "" : 'style="box-shadow: 0 0 8px #34D399;"'}></span>
          <span class="text-xs font-mono font-bold uppercase tracking-wider text-amber-400">
            Pass ${index + 1} of ${total}
          </span>
        </div>
        <span class="px-2.5 py-1 rounded-full text-[10px] font-bold tracking-wider uppercase border ${
          isUsed
            ? "bg-slate-800/80 text-slate-400 border-slate-700"
            : "bg-emerald-950/80 text-emerald-300 border-emerald-500/30"
        }">
          ${isUsed ? "ALREADY ADMITTED" : "VALID FOR ENTRY"}
        </span>
      </div>

      <!-- Main Body -->
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-6 items-center py-5">
        <!-- Details Column (2 spans on desktop) -->
        <div class="sm:col-span-2 space-y-3.5">
          <div>
            <div class="text-[10px] uppercase font-bold tracking-wider text-amber-300/80">Pass Holder</div>
            <div class="text-base sm:text-lg font-black text-white leading-tight" style="font-family: 'Cinzel Decorative', 'Cinzel', Georgia, serif;">
              ${escapeHtml(passHolder)}
            </div>
          </div>

          <div class="grid grid-cols-3 gap-2 text-xs">
            <div>
              <div class="text-[10px] uppercase font-bold text-amber-300/70">Category</div>
              <div class="font-bold text-slate-200 truncate">${escapeHtml(category)}</div>
            </div>
            <div>
              <div class="text-[10px] uppercase font-bold text-amber-300/70">Value</div>
              <div class="font-bold font-mono text-amber-400">${escapeHtml(priceText || "Included")}</div>
            </div>
            <div>
              <div class="text-[10px] uppercase font-bold text-amber-300/70">Booking Ref</div>
              <div class="font-mono font-extrabold text-amber-300">${escapeHtml(refCode)}</div>
            </div>
          </div>

          <div class="text-xs text-slate-300 space-y-1 pt-1">
            <div class="flex items-center gap-1.5 font-medium">
              <svg class="w-3.5 h-3.5 text-amber-400/80 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>
              <span>${escapeHtml(opt.eventDate)}</span>
            </div>
            <div class="flex items-center gap-1.5 font-medium">
              <svg class="w-3.5 h-3.5 text-amber-400/80 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/></svg>
              <span>${escapeHtml(opt.venue)}</span>
            </div>
          </div>
        </div>

        <!-- QR Code Column -->
        <div class="flex flex-col items-center justify-center p-3 rounded-xl bg-slate-900/60 backdrop-blur-xs border border-amber-500/20 text-center">
          <div class="w-36 h-36 flex items-center justify-center bg-white p-2 rounded-lg border border-amber-500/30 shadow-md">
            ${qrSvg}
          </div>
          <span class="text-[10px] font-bold text-amber-400 tracking-wider uppercase mt-2">
            Scan at Entrance
          </span>
        </div>
      </div>

      <!-- Footer Info -->
      <div class="pt-3 border-t border-amber-500/20 text-[11px] text-slate-400 flex items-center justify-between flex-wrap gap-2">
        <span>${escapeHtml(opt.organizer)}</span>
        <span class="font-medium text-amber-400/80">Valid for 1 Entry</span>
      </div>
    </div>
  `;
}

// 4. PRINTABLE A4 WEB VIEW HTML (For /tickets/print)

export function renderPrintableA4Html(
  order: TicketOrderInfo,
  tickets: IssuedTicketInfo[],
  options?: TicketPassRenderOptions,
): string {
  if (tickets.length > 0) assertCompleteTicketSet(order, tickets);
  const opt = { ...DEFAULT_OPTIONS, ...options };
  const total = tickets.length || order.quantity || 1;

  // Chunk tickets into batches of 4 per page
  const PAGE_SIZE = 4;
  const ticketBatches: IssuedTicketInfo[][] = [];
  for (let i = 0; i < tickets.length; i += PAGE_SIZE) {
    ticketBatches.push(tickets.slice(i, i + PAGE_SIZE));
  }
  if (ticketBatches.length === 0) {
    ticketBatches.push([]);
  }

  const pagesHtml = ticketBatches
    .map((batch, pageIdx) => {
      const vouchersHtml = batch
        .map((t, idxInBatch) => {
          const globalIdx = pageIdx * PAGE_SIZE + idxInBatch;
          const voucher = voucherData(order, t, tickets.length);
          const passHolder = voucher.passHolder;
          const category = voucher.category;
          const priceText = voucher.priceText;
          const qrSvg = generateTicketQrSvg(voucher.qrPayload, { size: 140, ecc: "Q" });

          return `
        <div class="voucher-card" data-ticket-id="${escapeHtml(t.id)}">
          <div class="voucher-accent"></div>
          <div class="voucher-content">
            <div class="voucher-details">
              <div class="voucher-header">
                <div>
                  <span class="event-title">${escapeHtml(opt.eventTitle)}</span>
                  <span class="event-org">${escapeHtml(opt.organizer)}</span>
                </div>
                <span class="pass-count">Pass ${globalIdx + 1} of ${total}</span>
              </div>

              <div class="voucher-info-grid">
                <div>
                  <div class="info-label">Pass Holder</div>
                  <div class="info-value-large">${escapeHtml(passHolder)}</div>
                </div>
                <div class="sub-grid" style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px;">
                  <div>
                    <div class="info-label">Category</div>
                    <div class="info-value">${escapeHtml(category)}</div>
                  </div>
                  <div>
                    <div class="info-label">Value</div>
                    <div class="info-value" style="color: #059669; font-weight: 800;">${escapeHtml(priceText || "Included")}</div>
                  </div>
                  <div>
                    <div class="info-label">Reference</div>
                    <div class="info-value-code">${escapeHtml(order.reference_code)}</div>
                  </div>
                </div>
                <div>
                  <div class="info-label">Date & Venue</div>
                  <div class="info-value-small">${escapeHtml(opt.eventDate)} • ${escapeHtml(opt.venue)}</div>
                </div>
              </div>

              <div class="voucher-rule">
                Official Admission Pass • Valid for single entry • Present physical printout or digital QR at gate.
              </div>
            </div>

            <div class="voucher-qr-box">
              <div class="qr-frame">
                ${qrSvg}
              </div>
              <div class="qr-label">Scan at Entrance</div>
            </div>
          </div>
        </div>
        ${idxInBatch < batch.length - 1 ? `<div class="cut-guide"><span>Cut</span> - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -</div>` : ""}
      `;
        })
        .join("");

      return `
      <div class="page-sheet">
        ${vouchersHtml}
      </div>
    `;
    })
    .join("\n");

  return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <title>Printable Tickets: ${escapeHtml(order.reference_code)} - ${escapeHtml(opt.eventTitle)}</title>
      <style>
        @import url("https://fonts.googleapis.com/css2?family=Cinzel+Decorative:wght@700&family=Cinzel:wght@600;700;800;900&display=swap");
        @page {
          size: A4 portrait;
          margin: 10mm;
        }
        * {
          box-sizing: border-box;
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
        }
        body {
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
          margin: 0;
          padding: 0;
          background: #FFFFFF;
          color: #0F172A;
        }
        .page-sheet {
          max-width: 210mm;
          margin: 0 auto;
          background: white;
        }
        .voucher-card {
          position: relative;
          border: 1px solid rgba(234, 179, 8, 0.35);
          border-radius: 10px;
          margin-bottom: 2mm;
          overflow: hidden;
          background-color: #0B0F19;
          background-image: url('${opt.siteBaseUrl || "https://viramayak.live"}/assets/ticket-pass-background.png');
          background-size: cover;
          background-position: center;
          background-repeat: no-repeat;
          display: flex;
          height: 64mm;
        }
        .voucher-accent {
          width: 5mm;
          background: #EAB308;
          flex-shrink: 0;
        }
        .voucher-content {
          flex: 1;
          display: flex;
          padding: 3mm 4mm;
          gap: 4mm;
        }
        .voucher-details {
          flex: 1;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
        }
        .voucher-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          border-bottom: 1px solid rgba(234, 179, 8, 0.2);
          padding-bottom: 1.5mm;
        }
        .event-title {
          font-family: 'Cinzel', 'Cinzel Decorative', Georgia, serif;
          font-size: 13pt;
          font-weight: 800;
          color: #EAB308;
          display: block;
          line-height: 1.1;
        }
        .event-org {
          font-size: 7.5pt;
          color: #94A3B8;
          display: block;
        }
        .pass-count {
          font-size: 8pt;
          font-family: monospace;
          font-weight: 700;
          color: #EAB308;
          background: rgba(15, 23, 42, 0.7);
          border: 1px solid rgba(234, 179, 8, 0.3);
          padding: 1mm 2.5mm;
          border-radius: 4px;
        }
        .voucher-info-grid {
          margin: 1.5mm 0;
        }
        .info-label {
          font-size: 6.5pt;
          font-weight: 700;
          color: #FCD34D;
          text-transform: uppercase;
          letter-spacing: 0.4px;
        }
        .info-value-large {
          font-family: 'Cinzel', 'Cinzel Decorative', Georgia, serif;
          font-size: 11pt;
          font-weight: 800;
          color: #FFFFFF;
          line-height: 1.2;
        }
        .sub-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          margin-top: 1mm;
        }
        .info-value {
          font-size: 9pt;
          font-weight: 700;
          color: #E2E8F0;
        }
        .info-value-code {
          font-size: 9pt;
          font-weight: 800;
          font-family: monospace;
          color: #EAB308;
        }
        .info-value-small {
          font-size: 7.5pt;
          color: #CBD5E1;
          margin-top: 1mm;
        }
        .voucher-rule {
          font-size: 6pt;
          color: #94A3B8;
          border-top: 1px solid rgba(234, 179, 8, 0.2);
          padding-top: 1mm;
        }
        .voucher-qr-box {
          width: 42mm;
          border-left: 1px dashed rgba(234, 179, 8, 0.3);
          padding-left: 3mm;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          background: rgba(15, 23, 42, 0.5);
          border-radius: 6px;
        }
        .qr-frame {
          background: white;
          padding: 1.5mm;
          border: 1px solid rgba(234, 179, 8, 0.3);
          border-radius: 4px;
        }
        .qr-label {
          font-size: 6.5pt;
          font-weight: 800;
          color: #EAB308;
          text-transform: uppercase;
          margin-top: 1.5mm;
          letter-spacing: 0.5px;
        }
        .cut-guide {
          font-size: 7pt;
          color: #94A3B8;
          text-align: center;
          margin: 1.5mm 0;
          letter-spacing: 1px;
          height: 3mm;
          line-height: 3mm;
        }
        .no-print-bar {
          background: #0B0F19;
          color: white;
          padding: 12px 20px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 20px;
          border-radius: 8px;
        }
        @media print {
          .no-print-bar {
            display: none !important;
          }
          body {
            background: none;
          }
          .page-sheet {
            page-break-after: always;
            break-after: page;
            height: 297mm;
          }
          .page-sheet:last-child {
            page-break-after: auto;
            break-after: auto;
          }
        }
      </style>
    </head>
    <body>
      <div class="no-print-bar">
        <div>
          <strong>Print Official Admission Passes</strong> • Booking Ref: <code>${escapeHtml(order.reference_code)}</code>
        </div>
        <div>
          <button onclick="window.print()" style="background: #F59E0B; color: #0B0F19; border: none; padding: 8px 18px; border-radius: 6px; font-weight: bold; cursor: pointer;">
            Print / Save as PDF
          </button>
        </div>
      </div>
      ${pagesHtml}
    </body>
    </html>
  `;
}

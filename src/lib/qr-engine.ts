// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK 2026 - High-Performance Anti-Tamper Ticket QR Engine
 *
 * Generates cryptographic, tamper-evident QR codes for admission passes.
 * Optimized for Cloudflare Workers V8 isolates, Node.js, and Browsers.
 * Produces vector SVGs, Data URLs, and raw boolean matrices with zero DOM dependencies.
 */

import { renderSVG } from "uqr";

/**
 * Standard Ticket QR Payload specified in API_CONTRACT.md
 */
export interface TicketQrPayload {
  t: string; // ticket_token (e.g. "v1_tk_1725969200_a8f9")
  id: string; // ticket_id (e.g. "tkt_84f92a10")
  o: string; // reference_code (e.g. "VMK7B9A")
  s: string; // 32-character HMAC-SHA256 signature
}

export interface TicketQrOptions {
  /** Pixel dimension for the rendered SVG (default: 280) */
  size?: number;
  /** Foreground module color (default: "#0F172A" deep slate) */
  darkColor?: string;
  /** Background color (default: "#FFFFFF") */
  lightColor?: string;
  /** Quiet zone border modules (default: 2) */
  border?: number;
  /** Error correction level: 'L' (7%), 'M' (15%), 'Q' (25%), 'H' (30%) (default: 'Q') */
  ecc?: "L" | "M" | "Q" | "H";
  /** If true, formats payload as a direct HTTPS scanner URL instead of raw JSON */
  asUrl?: boolean;
  /** Base URL for scanner landing page (default: "https://payment.viramayak.live/verify") */
  verifyBaseUrl?: string;
}

export interface TicketSignatureInput {
  ticketId: string;
  orderId: string;
  categoryId: string;
  attendeeName: string;
}

/**
 * Generates anti-tamper HMAC-SHA256 signature (32-character hex) using Web Crypto API.
 */
export async function createTicketHmacSignature(
  input: TicketSignatureInput,
  secretKey: string,
): Promise<string> {
  if (!secretKey) throw new Error("Ticket signing secret is not configured.");
  const enc = new TextEncoder();
  const rawData = `${input.ticketId}:${input.orderId}:${input.categoryId}:${input.attendeeName}`;

  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const signature = await crypto.subtle.sign("HMAC", key, enc.encode(rawData));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32); // Compact 32-hex format for optimal QR scanning
}

/**
 * Validates a scanned QR payload against the expected attendee data and HMAC secret.
 */
export async function verifyTicketQrSignature(
  input: TicketSignatureInput,
  scannedSignature: string,
  secretKey: string,
): Promise<{ valid: boolean; reason?: string }> {
  if (!scannedSignature || scannedSignature.length !== 32) {
    return {
      valid: false,
      reason: "Malformed or missing cryptographic signature",
    };
  }

  const expectedHmac = await createTicketHmacSignature(input, secretKey);
  if (expectedHmac !== scannedSignature) {
    return {
      valid: false,
      reason: "Cryptographic signature mismatch. Possible counterfeit ticket.",
    };
  }

  return { valid: true };
}

/**
 * Serializes payload into either compact JSON string or scanner verification URL.
 */
export function serializeTicketPayload(
  payload: TicketQrPayload,
  options?: TicketQrOptions,
): string {
  if (options?.asUrl) {
    const baseUrl = options.verifyBaseUrl || "https://payment.viramayak.live/verify";
    const params = new URLSearchParams({
      t: payload.t,
      id: payload.id,
      o: payload.o,
      s: payload.s,
    });
    return `${baseUrl}?${params.toString()}`;
  }

  // Canonical compact JSON serialization
  return JSON.stringify({
    t: payload.t,
    id: payload.id,
    o: payload.o,
    s: payload.s,
  });
}

/**
 * Encodes ticket data into QR matrix and renders a high-contrast scalable SVG string.
 * Optimized with unified vector path for minimal payload size (~2-3 KB).
 */
export function generateTicketQrSvg(payload: TicketQrPayload, options?: TicketQrOptions): string {
  const dataString = serializeTicketPayload(payload, options);
  const ecc = options?.ecc || "Q"; // Level Q (25% error recovery) recommended for tickets
  const border = options?.border ?? 2;
  const darkColor = options?.darkColor || "#0F172A";
  const lightColor = options?.lightColor || "#FFFFFF";
  const size = options?.size || 280;

  const rawSvg = renderSVG(dataString, {
    ecc,
    border,
    whiteColor: lightColor,
    blackColor: darkColor,
  });

  // Inject crisp responsive width, height, and accessibility attributes
  return rawSvg.replace(
    "<svg ",
    `<svg width="${size}" height="${size}" role="img" aria-label="VIRAMAYAK 2026 Ticket Admission Pass QR Code" `,
  );
}

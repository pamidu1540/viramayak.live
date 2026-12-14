// SPDX-License-Identifier: MPL-2.0
/**
 * Gemini Multimodal Vision OCR Engine
 * Extracts Sri Lankan bank receipt details using the Gemini multimodal API.
 */

declare const Buffer: {
  from(
    data: Uint8Array | ArrayBuffer | string,
    encoding?: string,
  ): {
    toString(encoding?: string): string;
  };
};

import { reportErrorToHoneybadger } from "./honeybadger";

export interface BankSlipOcrResult {
  is_payment_receipt: boolean;
  amount?: number;
  booking_reference?: string;
  trace_number?: string;
  reference_number?: string;
  bank_name?: string;
  transaction_date?: string;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  warning?: string;
  description?: string;
  image_summary?: string;
  raw_text?: string;
  fallback: boolean;
  error?: string;
  retryable?: boolean;
}

const OCR_MODELS = ["gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-3.1-flash-lite"];
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function boundedText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.replace(/[\u0000-\u001F\u007F]/g, " ").trim();
  return normalized ? normalized.slice(0, maxLength) : undefined;
}

export async function runGeminiVisionOcr(
  apiKey: string | undefined,
  type: "bank_slip",
  imageBytes: ArrayBuffer,
  mimeType = "image/jpeg",
  honeybadgerApiKey?: string,
  ctx?: { waitUntil: (p: Promise<any>) => void },
  honeybadgerEnvironment = "production",
): Promise<BankSlipOcrResult> {
  if (!apiKey) {
    console.warn("[Gemini OCR] No GEMINI_API_KEY provided. Using manual verifier review fallback.");
    console.info(
      JSON.stringify({ event: "ocr.fallback", type: "bank_slip", reason: "missing_api_key" }),
    );
    return {
      fallback: true,
      confidence: "LOW",
      raw_text: "Automatic receipt reading is unavailable. Please check the receipt yourself.",
      is_payment_receipt: false,
      warning: "Automatic receipt reading is unavailable. Please check the receipt yourself.",
    };
  }

  const normalizedMimeType = mimeType.split(";", 1)[0].trim().toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(normalizedMimeType)) {
    throw new Error("Please choose a JPG, PNG, or WebP receipt image.");
  }
  if (imageBytes.byteLength === 0 || imageBytes.byteLength > MAX_IMAGE_BYTES) {
    throw new Error("Please choose a receipt image smaller than 8 MB. Empty files cannot be used.");
  }

  // Fast binary to base64 via nodejs_compat Buffer
  let base64Image = "";
  try {
    base64Image = Buffer.from(imageBytes).toString("base64");
  } catch {
    const bytes = new Uint8Array(imageBytes);
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    base64Image = btoa(binary);
  }

  const bankSlipPrompt = `Extract payment receipt values. Return ONLY pure JSON:
{
  "is_payment_receipt": boolean,
  "amount": number or null,
  "booking_reference": string or null,
  "trace_number": string or null,
  "bank_name": string or null,
  "transaction_date": string or null,
  "confidence": "HIGH" | "MEDIUM" | "LOW",
  "description": string or null,
  "warning": string or null
}
Rules:
- amount: Number only in LKR (e.g. 5000).
- booking_reference: Reference/Remarks/Narration code (e.g. VMK...).
- trace_number: Internal bank trace/Txn ID/STAN/Seq No.
- is_payment_receipt: true if bank transfer, slip, ATM/CDM receipt, or wallet confirmation; false otherwise.
- description: ONLY if NOT a payment receipt, give a short description under 10 words (e.g. "selfie photo", "social media screenshot"). If it IS a receipt, return null.
- warning: Explain any major problem or blur in plain language for staff, otherwise null. Do not use technical terms such as OCR, API, model, JSON, payload, or confidence score.
Output pure JSON only, no markdown.`;

  const prompt = bankSlipPrompt;

  // Try bounded model fallbacks here; the durable outbox handles delayed exponential retries.
  let lastErrorText = "";
  let retryable = false;
  modelLoop: for (const model of OCR_MODELS) {
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: prompt },
                  {
                    inline_data: {
                      mime_type: normalizedMimeType,
                      data: base64Image,
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 768,
              responseMimeType: "application/json",
            },
          }),
          signal: AbortSignal.timeout(30000), // Bounded inference time; deferred retries use the durable outbox.
        });

        if (!res.ok) {
          const errorBody = (await res.text()).slice(0, 500);
          lastErrorText = `HTTP ${res.status}${errorBody ? `: ${errorBody}` : ""}`;
          retryable ||= res.status === 408 || res.status === 429 || res.status >= 500;
          console.info(
            JSON.stringify({
              event: "ocr.model_attempt",
              type: "bank_slip",
              model,
              attempt,
              status: res.status,
            }),
          );
          console.warn(
            `[Gemini OCR] Model ${model} (attempt ${attempt}/${maxAttempts}) returned ${res.status}.`,
          );

          // If auth error (401/403), key is invalid - stop all models immediately
          if (res.status === 401 || res.status === 403) {
            retryable = false;
            break modelLoop;
          }

          // If client error that will not change on retry (not 404/429 and < 500), stop all attempts for this model
          if (![404, 408, 429].includes(res.status) && res.status < 500) {
            break;
          }

          // Brief jitter for transient responses before the second in-process attempt.
          if ((res.status === 408 || res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
            const delayMs = 600 + Math.floor(Math.random() * 400); // 600-1000ms backoff
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            continue;
          }

          break;
        }

        const data = (await res.json()) as any;
        const parts = data.candidates?.[0]?.content?.parts || [];
        const candidateText = parts
          .filter((p: any) => !p.thought)
          .map((p: any) => p.text || "")
          .filter(Boolean)
          .join("\n")
          .trim();

        if (!candidateText) {
          console.warn(`[Gemini OCR] Model ${model} returned empty content.`);
          break;
        }

        // Clean JSON string against accidental fences or poisoning
        let cleanedJson = candidateText
          .replace(/^```json\s*/i, "")
          .replace(/^```\s*/i, "")
          .replace(/\s*```$/i, "")
          .trim();

        // If wrapped in extraneous text, extract outermost JSON object
        const jsonMatch = cleanedJson.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          cleanedJson = jsonMatch[0];
        }

        const parsed = JSON.parse(cleanedJson);

        if (type === "bank_slip") {
          // Sanitize and normalize bank slip fields
          let normAmount: number | undefined = undefined;
          if (parsed.amount !== undefined && parsed.amount !== null) {
            const num = Number(String(parsed.amount).replace(/[^0-9.]/g, ""));
            if (!isNaN(num) && num > 0) normAmount = num;
          }

          const isReceipt =
            typeof parsed.is_payment_receipt === "boolean" ? parsed.is_payment_receipt : true;

          const bookingRef = boundedText(parsed.booking_reference, 100);

          const traceNo = boundedText(parsed.trace_number, 100);

          // Priority for reference_number: booking_reference > parsed.reference_number > trace_number
          const normRef =
            bookingRef ||
            (boundedText(parsed.reference_number, 100)
              ? boundedText(parsed.reference_number, 100)
              : traceNo);

          const normBank = boundedText(parsed.bank_name, 80);

          const normDate = boundedText(parsed.transaction_date, 40);

          const conf =
            parsed.confidence === "HIGH" ||
            parsed.confidence === "MEDIUM" ||
            parsed.confidence === "LOW"
              ? parsed.confidence
              : "MEDIUM";

          const descriptionText = boundedText(parsed.description, 80);

          const warningMsg = boundedText(parsed.warning, 240)
            ? boundedText(parsed.warning, 240)
            : !isReceipt
              ? descriptionText
                ? `Non-receipt detected: ${descriptionText}`
                : "Uploaded image does not appear to be a payment receipt."
              : undefined;

          console.info(
            JSON.stringify({ event: "ocr.completed", type: "bank_slip", model, fallback: false }),
          );
          return {
            is_payment_receipt: isReceipt,
            amount: normAmount,
            booking_reference: bookingRef,
            trace_number: traceNo,
            reference_number: normRef,
            bank_name: normBank,
            transaction_date: normDate,
            confidence: conf,
            warning: warningMsg,
            description: descriptionText,
            image_summary: descriptionText,
            raw_text: candidateText.slice(0, 2000),
            fallback: false,
          };
        }
      } catch (err: any) {
        retryable = true; // Network, timeout, or malformed model output may recover later.
        const message = err instanceof Error ? err.message : "Unknown OCR request error";
        console.warn(
          `[Gemini OCR] Model ${model} (attempt ${attempt}) execution failed:`,
          message.slice(0, 300),
        );
        console.info(
          JSON.stringify({
            event: "ocr.model_attempt",
            type: "bank_slip",
            model,
            attempt,
            status: "error",
          }),
        );
        lastErrorText = message.slice(0, 500);
        if (err instanceof SyntaxError && attempt === maxAttempts) {
          break;
        }
        if (attempt < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          continue;
        }
        break;
      }
    }
  }

  console.error(`[Gemini OCR Error] All models failed for bank receipt OCR.`);
  console.info(
    JSON.stringify({
      event: "ocr.fallback",
      type: "bank_slip",
      modelsAttempted: OCR_MODELS.length,
    }),
  );
  if (honeybadgerApiKey && !retryable) {
    reportErrorToHoneybadger(
      new Error(`[Gemini OCR Outage] All models failed for bank_slip.`),
      honeybadgerApiKey,
      ctx,
      {
        ocrType: "bank_slip",
        modelsAttempted: OCR_MODELS,
        lastError: lastErrorText || undefined,
      },
      honeybadgerEnvironment,
    );
  }
  return {
    fallback: true,
    confidence: "LOW",
    raw_text: "Automatic receipt reading is unavailable. Please check the receipt yourself.",
    is_payment_receipt: false,
    warning: "We couldn't read this image. Please check the receipt yourself.",
    error: lastErrorText || undefined,
    retryable,
  };
}

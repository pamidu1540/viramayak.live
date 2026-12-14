// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK 2026 - Edge Worker Boundary Validation & Error Handling Module
 * Zero-dependency, lightweight validation and error boundaries designed for Cloudflare Workers runtime.
 */

export interface ApiErrorPayload {
  success: false;
  error: string;
  code?: string;
  details?: string | Record<string, string>;
  requestId?: string;
}

export class HttpError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: string | Record<string, string>;

  constructor(
    status: number,
    message: string,
    code: string = "BAD_REQUEST",
    details?: string | Record<string, string>,
  ) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Read JSON with an aggregate byte limit before parsing attacker-controlled bodies. */
export async function parseJsonLimited(request: Request, maxBytes: number): Promise<unknown> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (!Number.isSafeInteger(declared) || declared < 0) {
      throw new HttpError(400, "Invalid Content-Length header.", "INVALID_CONTENT_LENGTH");
    }
    if (declared > maxBytes)
      throw new HttpError(413, "Request body is too large.", "BODY_TOO_LARGE");
  }
  if (!request.body) throw new HttpError(400, "Request body is required.", "EMPTY_BODY");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new HttpError(413, "Request body is too large.", "BODY_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new HttpError(400, "Invalid JSON body.", "INVALID_JSON");
  }
}

export interface ValidatedOrderItem {
  categoryId: string;
  name?: string;
  quantity: number;
}

export interface ValidatedOrderCreateInput {
  items: ValidatedOrderItem[];
  primaryCategoryId: string;
  attendeeName: string;
  attendeePhone: string;
  attendeeEmail: string | null;
  attendeeNic: string | null;
  clerkUserId: string;
  referenceCode?: string;
  studentRegNo?: string | null;
}

/**
 * Validates Sri Lankan phone numbers:
 * Accept: +947XXXXXXXX, 07XXXXXXXX, 011XXXXXXX, etc. (9 or 10 digits without +94)
 */
export function isValidPhone(phone: string): boolean {
  if (!phone || typeof phone !== "string") return false;
  const clean = phone.replace(/[\s\-\(\)]/g, "");
  return /^(?:\+94|0094|0)?(?:7[0-9]{8}|[1-9][0-9]{7,8})$/.test(clean);
}

/**
 * Validates Sri Lankan National Identity Card (NIC) formats:
 * - Old format: 9 digits followed by 'V' or 'X' (e.g., 991234567V)
 * - New format: 12 digits (e.g., 199912345678)
 */
export function isValidNic(nic: string): boolean {
  if (!nic || typeof nic !== "string") return false;
  const clean = nic.trim().toUpperCase();
  return /^[0-9]{9}[VX]$/.test(clean) || /^[0-9]{12}$/.test(clean);
}

/**
 * Validates standard email addresses.
 */
export function isValidEmail(email: string): boolean {
  if (!email || typeof email !== "string") return false;
  return /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email.trim());
}

/**
 * Boundary Validator for POST /api/order/create
 */
export function validateOrderCreatePayload(
  body: unknown,
  authenticatedUserId?: string | null,
): ValidatedOrderCreateInput {
  if (!authenticatedUserId?.trim()) {
    throw new HttpError(401, "Sign in is required to book tickets.", "AUTH_REQUIRED");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "Invalid request body. Expected JSON object.", "INVALID_PAYLOAD");
  }

  const data = body as Record<string, any>;
  const errors: Record<string, string> = {};

  // Attendee Name
  const attendeeName = typeof data.attendeeName === "string" ? data.attendeeName.trim() : "";
  if (!attendeeName || attendeeName.length < 2) {
    errors.attendeeName = "Attendee full name is required (min 2 characters).";
  } else if (attendeeName.length > 100) {
    errors.attendeeName = "Attendee name cannot exceed 100 characters.";
  }

  // Attendee Phone
  const attendeePhone = typeof data.attendeePhone === "string" ? data.attendeePhone.trim() : "";
  if (!attendeePhone) {
    errors.attendeePhone = "Contact phone number is required.";
  } else if (!isValidPhone(attendeePhone)) {
    errors.attendeePhone =
      "Please provide a valid Sri Lankan phone number (e.g. 07XXXXXXXX or +947XXXXXXXX).";
  }

  // Attendee Email (optional or from session)
  let attendeeEmail: string | null = null;
  if (typeof data.attendeeEmail === "string" && data.attendeeEmail.trim()) {
    const rawEmail = data.attendeeEmail.trim().toLowerCase();
    if (!isValidEmail(rawEmail)) {
      errors.attendeeEmail = "Please provide a valid email address.";
    } else {
      attendeeEmail = rawEmail;
    }
  }

  // Attendee NIC (optional but if provided must match format)
  let attendeeNic: string | null = null;
  if (typeof data.attendeeNic === "string" && data.attendeeNic.trim()) {
    const rawNic = data.attendeeNic.trim().toUpperCase();
    if (!isValidNic(rawNic)) {
      errors.attendeeNic = "Please provide a valid National Identity Card (NIC) number.";
    } else {
      attendeeNic = rawNic;
    }
  }

  // Items / Category processing
  const validatedItems: ValidatedOrderItem[] = [];
  let primaryCategoryId = "cat_std";

  if (Array.isArray(data.items) && data.items.length > 0) {
    for (let i = 0; i < data.items.length; i++) {
      const it = data.items[i];
      if (!it || typeof it !== "object") {
        errors[`items[${i}]`] = "Invalid cart item entry.";
        continue;
      }
      const categoryId = typeof it.categoryId === "string" ? it.categoryId.trim() : "";
      if (categoryId === "cat_pos_200") {
        errors[`items[${i}].categoryId`] = "This category is available at the box office only.";
        continue;
      }
      if (!categoryId) {
        errors[`items[${i}].categoryId`] = "Pass category ID is required.";
        continue;
      }
      if (categoryId === "cat_stu") {
        errors[`items[${i}].categoryId`] = "Student passes are no longer available.";
        continue;
      }
      const rawQty = Number(it.quantity);
      if (!Number.isInteger(rawQty) || rawQty < 1 || rawQty > 10) {
        errors[`items[${i}].quantity`] = "Quantity must be a number between 1 and 10.";
        continue;
      }
      validatedItems.push({
        categoryId,
        name: typeof it.name === "string" ? it.name.trim() : undefined,
        quantity: rawQty,
      });
    }
    if (validatedItems.length > 0) {
      primaryCategoryId = validatedItems[0].categoryId;
    }
  } else if (typeof data.categoryId === "string" && data.categoryId.trim().length > 0) {
    primaryCategoryId = data.categoryId.trim();
    if (primaryCategoryId === "cat_pos_200") {
      errors.categoryId = "This category is available at the box office only.";
    }
    if (primaryCategoryId === "cat_stu") {
      errors.categoryId = "Student passes are no longer available.";
    }
    const qty = data.quantity === undefined ? 1 : Number(data.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 10) {
      errors.quantity = "Quantity must be a whole number between 1 and 10.";
    } else {
      validatedItems.push({ categoryId: primaryCategoryId, quantity: qty });
    }
  } else {
    // Default fallback
    const qty = data.quantity === undefined ? 1 : Number(data.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 10) {
      errors.quantity = "Quantity must be a whole number between 1 and 10.";
    } else {
      validatedItems.push({ categoryId: "cat_std", quantity: qty });
    }
  }

  // Enforce overall cart limit across all items
  const totalCartQty = validatedItems.reduce((sum, it) => sum + it.quantity, 0);
  if (totalCartQty > 10) {
    errors.items = "Maximum 10 tickets allowed per total order booking.";
  }

  // Reference Code format check (if passed by client)
  let referenceCode: string | undefined;
  if (typeof data.referenceCode === "string" && data.referenceCode.trim()) {
    const ref = data.referenceCode.trim().toUpperCase();
    if (/^VMK[2-9A-HJ-NP-Z]{5}$/i.test(ref)) {
      referenceCode = ref;
    } else {
      errors.referenceCode = "Invalid booking reference format.";
    }
  }

  // Reject retired allocation fields instead of silently changing a seat booking.
  if (data.seatIds !== undefined || data.holdToken !== undefined) {
    errors.seatIds = "Choose ticket categories and quantities. Seat allocation is no longer supported.";
  }

  const rawStudentId = data.studentRegNo ?? data.studentId;
  const studentRegNo = typeof rawStudentId === "string" && rawStudentId.trim()
    ? rawStudentId.trim()
    : null;
  if (validatedItems.some((item) => item.categoryId === "cat_std") && !studentRegNo) {
    errors.studentRegNo = "Student index number is required for the Student Only pass.";
  } else if (studentRegNo && (studentRegNo.length > 64 || /[\u0000-\u001f\u007f]/.test(studentRegNo))) {
    errors.studentRegNo = "Please enter a valid student index number of up to 64 characters.";
  }

  if (Object.keys(errors).length > 0) {
    throw new HttpError(
      400,
      "Validation failed. Please check your submitted details.",
      "VALIDATION_ERROR",
      errors,
    );
  }

  // Account ownership is derived only from the verified Clerk session. Never trust
  // a client-supplied clerkUserId.
  const clerkUserId = authenticatedUserId;

  return {
    items: validatedItems,
    primaryCategoryId,
    attendeeName,
    attendeePhone,
    attendeeEmail,
    attendeeNic,
    clerkUserId,
    referenceCode,
    studentRegNo,
  };
}

export interface ValidatedSlipUploadInput {
  orderId: string;
  slipFile: Blob & { name?: string; size: number; type: string };
}

/**
 * Boundary Validator for POST /api/order/upload-slip
 */
export function validateSlipUploadFormData(formData: FormData): ValidatedSlipUploadInput {
  if (formData.has("studentId")) {
    throw new HttpError(
      400,
      "Student identity uploads are no longer supported.",
      "UNSUPPORTED_UPLOAD_FIELD",
    );
  }
  const orderId = formData.get("orderId")?.toString().trim();
  if (!orderId) {
    throw new HttpError(400, "Missing required order ID.", "MISSING_ORDER_ID");
  }

  const slipFile = formData.get("slip") as any;
  if (!slipFile || typeof slipFile === "string" || !(slipFile instanceof Blob)) {
    throw new HttpError(400, "Missing valid binary payment receipt file.", "MISSING_SLIP_FILE");
  }

  if (slipFile.size === 0) {
    throw new HttpError(
      400,
      "Uploaded payment receipt is empty (0 bytes). Please re-select your file.",
      "EMPTY_SLIP_FILE",
    );
  }

  // Max 2 MB ceiling at edge
  const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
  if (slipFile.size > MAX_UPLOAD_BYTES) {
    throw new HttpError(400, "Uploaded receipt image exceeds the 2 MB limit.", "FILE_TOO_LARGE");
  }

  // Validate MIME type and extension
  const isImageMime = ["image/jpeg", "image/png", "image/webp"].includes(slipFile.type);
  const slipName = typeof (slipFile as any).name === "string" ? (slipFile as any).name : "";
  const hasImageExt = /\.(jpe?g|png|webp)$/i.test(slipName);

  if (!isImageMime || !hasImageExt) {
    throw new HttpError(
      400,
      "Invalid receipt format. Please upload an image (JPG, PNG, or WEBP).",
      "INVALID_FILE_TYPE",
    );
  }

  return {
    orderId,
    slipFile,
  };
}

export type RasterImageType = "image/jpeg" | "image/png" | "image/webp";

/** Verify actual file signatures instead of trusting browser-provided MIME metadata. */
export async function detectRasterImageType(file: Blob): Promise<RasterImageType | null> {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

/** Parse multipart bodies under a strict aggregate size limit before allocating FormData. */
export async function parseFormDataLimited(request: Request, maxBytes: number): Promise<FormData> {
  const contentType = request.headers.get("content-type") || "";
  if (!/^multipart\/form-data\s*;/i.test(contentType)) {
    throw new HttpError(400, "Expected multipart/form-data.", "INVALID_MULTIPART");
  }
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new HttpError(413, "Upload request is too large.", "UPLOAD_TOO_LARGE");
  }
  if (!request.body) {
    throw new HttpError(400, "Upload request has no body.", "EMPTY_MULTIPART");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new HttpError(413, "Upload request is too large.", "UPLOAD_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Response(body, { headers: { "Content-Type": contentType } }).formData();
}

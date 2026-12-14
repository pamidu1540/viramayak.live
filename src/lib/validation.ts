// SPDX-License-Identifier: MPL-2.0
/**
 * VIRAMAYAK 2026 - Client-Side Boundary Validation Module
 * Sanitizes and validates user input before network transmission.
 */

export interface ValidationResult {
  isValid: boolean;
  errors: Record<string, string>;
}

/**
 * Validates Sri Lankan phone numbers:
 * Accept: +947XXXXXXXX, 07XXXXXXXX, 011XXXXXXX, etc.
 */
export function isValidSriLankanPhone(phone: string): boolean {
  if (!phone || typeof phone !== "string") return false;
  const clean = phone.replace(/[\s\-\(\)]/g, "");
  return /^(?:\+94|0094|0)?(?:7[0-9]{8}|[1-9][0-9]{7,8})$/.test(clean);
}

/**
 * Validates standard email addresses.
 */
export function isValidEmail(email: string): boolean {
  if (!email || typeof email !== "string") return false;
  return /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email.trim());
}

/**
 * Validates Sri Lankan National Identity Card (NIC) numbers:
 * - Old format: 9 digits followed by 'V' or 'X' (e.g., 991234567V)
 * - New format: 12 digits (e.g., 199912345678)
 */
export function isValidSriLankanNic(nic: string): boolean {
  if (!nic || typeof nic !== "string") return false;
  const clean = nic.trim().toUpperCase();
  return /^[0-9]{9}[VX]$/.test(clean) || /^[0-9]{12}$/.test(clean);
}

/**
 * Validates uploaded image file boundaries:
 * Ensures file is an image, non-zero size, and under max limit.
 */
export function validateImageFile(
  file: File | null,
  fieldName: string = "image",
  maxSizeBytes: number = 20 * 1024 * 1024,
): { valid: boolean; error?: string } {
  if (!file) {
    return { valid: false, error: `Please select an image file for ${fieldName}.` };
  }

  if (file.size === 0) {
    return { valid: false, error: `Selected ${fieldName} file is empty (0 bytes).` };
  }

  if (file.size > maxSizeBytes) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
    const maxMb = (maxSizeBytes / (1024 * 1024)).toFixed(0);
    return {
      valid: false,
      error: `Selected ${fieldName} (${sizeMb} MB) exceeds the ${maxMb} MB source image limit.`,
    };
  }

  const isImageMime = file.type && file.type.startsWith("image/");
  const hasImageExt = /\.(jpe?g|png|webp|heic|heif|jfif|bmp)$/i.test(file.name);

  if (!isImageMime && !hasImageExt) {
    return {
      valid: false,
      error: `Invalid file format for ${fieldName}. Please choose a JPG, PNG, or WEBP image.`,
    };
  }

  return { valid: true };
}

/**
 * Validates attendee checkout form values before network dispatch.
 */
export function validateCheckoutForm(data: {
  attendeeName: string;
  attendeePhone: string;
  attendeeNic?: string;
  hasSlipFile: boolean;
}): ValidationResult {
  const errors: Record<string, string> = {};

  const name = data.attendeeName.trim();
  if (!name || name.length < 2) {
    errors.attendeeName = "Please enter attendee full name (minimum 2 characters).";
  }

  const phone = data.attendeePhone.trim();
  if (!phone) {
    errors.attendeePhone = "Please enter your contact phone number.";
  } else if (!isValidSriLankanPhone(phone)) {
    errors.attendeePhone = "Please enter a valid Sri Lankan phone number (e.g., 0771234567).";
  }

  if (data.attendeeNic && data.attendeeNic.trim()) {
    const nic = data.attendeeNic.trim().toUpperCase();
    if (!isValidSriLankanNic(nic)) {
      errors.attendeeNic = "Please enter a valid National Identity Card (NIC) number.";
    }
  }

  if (!data.hasSlipFile) {
    errors.slipFile = "Please upload your bank deposit receipt or transfer confirmation.";
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

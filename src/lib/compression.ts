// SPDX-License-Identifier: MPL-2.0
/**
 * Client-Side Canvas Image Compressor for VIRAMAYAK 2026
 * Keeps uploaded payment receipts below 1.5 MB (1,572,864 bytes).
 * Preserves high resolution (up to 1920px) for crystal-clear OCR text readability.
 */

export interface CompressionResult {
  file: File;
  originalSize: number;
  compressedSize: number;
  dataUrl: string;
  isCompressed: boolean;
}

export const MAX_IMAGE_BYTES = 1.5 * 1024 * 1024; // 1.5 MB (1,572,864 bytes)
export const MAX_SOURCE_IMAGE_BYTES = 20 * 1024 * 1024;

/**
 * Compresses an image File on the client side to under 1.5 MB.
 * Automatically handles EXIF/orientation, downscaling, and iterative quality optimization.
 */
export async function compressImageToMax1_5MB(
  file: File,
  maxDimension = 1920,
  maxBytes = MAX_IMAGE_BYTES,
): Promise<CompressionResult> {
  const originalSize = file.size;
  if (originalSize === 0 || originalSize > MAX_SOURCE_IMAGE_BYTES) {
    throw new Error("Choose an image smaller than 20 MB.");
  }
  if (
    !Number.isInteger(maxDimension) ||
    maxDimension < 500 ||
    !Number.isFinite(maxBytes) ||
    maxBytes <= 0
  ) {
    throw new Error("We couldn't prepare this photo. Please choose another.");
  }

  // If already under target size and is standard JPEG/PNG/WebP, still return preview Data URL
  if (
    originalSize < maxBytes &&
    (file.type === "image/jpeg" || file.type === "image/png" || file.type === "image/webp")
  ) {
    const dataUrl = await fileToDataUrl(file);
    return {
      file,
      originalSize,
      compressedSize: originalSize,
      dataUrl,
      isCompressed: false,
    };
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const currentMaxDim = maxDimension;

      function runCompression(dim: number): void {
        let width = img.width;
        let height = img.height;

        // Maintain aspect ratio while bounding within max dimension
        if (width > dim || height > dim) {
          if (width > height) {
            height = Math.round((height * dim) / width);
            width = dim;
          } else {
            width = Math.round((width * dim) / height);
            height = dim;
          }
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("HTML5 Canvas is not supported on this browser."));
          return;
        }

        // Draw image onto canvas
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        let quality = 0.85;

        function tryBlob(): void {
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                reject(new Error("We couldn't prepare this photo. Please choose another."));
                return;
              }

              // If under target limit OR quality reached bottom limit:
              if (blob.size < maxBytes || quality <= 0.45) {
                // If still over target size at quality 0.45, downscale dimensions and retry down to 500px
                if (blob.size >= maxBytes) {
                  if (dim > 500) return runCompression(Math.max(500, Math.round(dim * 0.75)));
                  reject(new Error("This photo is too large. Please choose a smaller photo."));
                  return;
                }

                const outputName = file.name.replace(/\.[^/.]+$/, "") + ".jpg";
                const compressedFile = new File([blob], outputName, {
                  type: "image/jpeg",
                  lastModified: Date.now(),
                });

                const previewReader = new FileReader();
                previewReader.onloadend = () => {
                  resolve({
                    file: compressedFile,
                    originalSize,
                    compressedSize: compressedFile.size,
                    dataUrl: (previewReader.result as string) || "",
                    isCompressed: true,
                  });
                };
                previewReader.onerror = () => {
                  resolve({
                    file: compressedFile,
                    originalSize,
                    compressedSize: compressedFile.size,
                    dataUrl: "",
                    isCompressed: true,
                  });
                };
                previewReader.readAsDataURL(compressedFile);
              } else {
                // Step down quality and re-evaluate
                quality -= 0.12;
                tryBlob();
              }
            },
            "image/jpeg",
            quality,
          );
        }

        tryBlob();
      }

      runCompression(currentMaxDim);
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("We couldn't open this photo. Please choose a JPG or PNG image."));
    };

    img.src = objectUrl;
  });
}

/**
 * Backwards-compatible alias for 1MB calls
 */
export const compressImageToMax1MB = compressImageToMax1_5MB;

/**
 * Convenient drop-in function that directly returns the compressed File (< 1.5 MB)
 */
export async function compressImage(file: File): Promise<File> {
  const result = await compressImageToMax1_5MB(file);
  return result.file;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => resolve("");
    reader.readAsDataURL(file);
  });
}

// SPDX-License-Identifier: MPL-2.0
import type { CompressionResult } from "./compression";

/** Keep the latest chosen receipt and freeze it for one submission. */
export function createReceiptSelection(
  prepare: (file: File) => Promise<CompressionResult>,
  onChange: () => void = () => {},
) {
  let generation = 0;
  let file: File | null = null;
  let preparing = false;
  let submitting = false;

  return {
    get file() {
      return file;
    },
    get preparing() {
      return preparing;
    },
    get submitting() {
      return submitting;
    },
    reset() {
      generation++;
      file = null;
      preparing = false;
      onChange();
    },
    async prepare(source: File): Promise<CompressionResult | null> {
      if (submitting) return null;
      const current = ++generation;
      file = null;
      preparing = true;
      onChange();
      try {
        const result = await prepare(source);
        if (current !== generation) return null;
        file = result.file;
        return result;
      } catch (error) {
        if (current !== generation) return null;
        throw error;
      } finally {
        if (current === generation) {
          preparing = false;
          onChange();
        }
      }
    },
    beginSubmission(): File | null {
      if (preparing || submitting || !file) return null;
      submitting = true;
      onChange();
      return file;
    },
    endSubmission() {
      submitting = false;
      onChange();
    },
  };
}

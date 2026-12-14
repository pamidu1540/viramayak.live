// SPDX-License-Identifier: MPL-2.0
export type CheckoutDraftSnapshot = {
  ownerId: string;
  referenceCode: string;
  attendeeName: string;
  attendeePhone: string;
  attendeeEmail: string | null;
  items: { categoryId: string; quantity: number }[];
};

/** Serialized, debounced capture; failures never change the booking flow. */
export function createCheckoutDraftLogger(
  send: (snapshot: CheckoutDraftSnapshot) => Promise<boolean>,
  debounceMs = 1000,
) {
  let pending: CheckoutDraftSnapshot | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight = false;
  let lastSaved = "";
  let retryMs = 2000;
  const cancelTimer = () => { clearTimeout(timer); timer = undefined; };

  async function flush(): Promise<void> {
    cancelTimer();
    if (inFlight || !pending) return;
    const snapshot = pending;
    const signature = JSON.stringify(snapshot);
    if (signature === lastSaved) { pending = undefined; return; }
    inFlight = true;
    let saved = false;
    try { saved = await send(snapshot); } catch { /* Retry without blocking checkout. */ }
    finally {
      inFlight = false;
      if (saved) {
        lastSaved = signature;
        retryMs = 2000;
        if (pending === snapshot) pending = undefined;
      } else retryMs = Math.min(retryMs * 2, 60_000);
      if (pending) timer = setTimeout(() => { void flush(); }, saved ? debounceMs : retryMs);
    }
  }

  return {
    schedule(snapshot: CheckoutDraftSnapshot) {
      pending = snapshot;
      cancelTimer();
      timer = setTimeout(() => { void flush(); }, debounceMs);
    },
    flush,
    clear() { cancelTimer(); pending = undefined; },
  };
}

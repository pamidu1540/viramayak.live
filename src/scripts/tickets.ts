// SPDX-License-Identifier: MPL-2.0
import { OFFER_START, OFFER_END, offerActive, ticketPrice } from "../lib/ticket-offer";
import { API_BASE, apiFetch, userMessage } from "../lib/api";
import { $userStore, $authStore, $isLoadedStore } from "@clerk/astro/client";
import { compressImageToMax1_5MB } from "../lib/compression";
import { validateImageFile, validateCheckoutForm } from "../lib/validation";
import { createBookingVerification } from "../lib/turnstile";
import { createReceiptSelection } from "../lib/receipt-selection";
import { CHECKOUT_WINDOW_MS, checkoutSecondsRemaining, formatCheckoutTime, restoreCheckoutDeadline } from "../lib/checkout-window";
import { createCheckoutDraftLogger } from "../lib/checkout-draft";
import { checkoutToken } from "../lib/checkout-auth";

const bookingVerification = createBookingVerification(
  document.getElementById("booking-turnstile"),
  document.getElementById("booking-verification-status"),
  { onRequired: hideSubmitLoading, onComplete: () => showSubmitLoading() },
);

// API Base resolution (fallback to port 8787 if accessed from standalone Astro port 4321)
// Dynamic 8-Character Alphanumeric Generator (VMKXXXXX)
function generateAlphanumericRef(): string {
  const chars = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  let randomPart = "";
  for (let i = 0; i < 5; i++) {
    randomPart += chars[Math.floor(Math.random() * chars.length)];
  }
  return `VMK${randomPart}`;
}

// Pre-generate unique reference code for this checkout session
const refCodeDisplay = document.getElementById("ref-code-display");
const refCodeInline = document.getElementById("ref-code-inline");
let activeSessionRef = generateAlphanumericRef();

function refreshSessionRefCode() {
  activeSessionRef = generateAlphanumericRef();
  if (refCodeDisplay) refCodeDisplay.innerText = activeSessionRef;
  if (refCodeInline) refCodeInline.innerText = activeSessionRef;
}

if (refCodeDisplay) refCodeDisplay.innerText = activeSessionRef;
if (refCodeInline) refCodeInline.innerText = activeSessionRef;

// Cart State: { [categoryId]: quantity }
const cart: Record<string, { name: string; price: number; quantity: number }> = {};
const categoriesData: Record<
  string,
  { name: string; price: number; isStudent: boolean; available: number }
> = {};

// Active checkout session state (reset on tier alteration or return to pass selection)
let activeCreatedOrderId: string | null = null;
let activeCreatedOrderRef: string | null = null;
let activeCreatedUploadToken: string | null = null;

let activeCategoryFilter: string | null = null;
const localOfferPreview = import.meta.env.DEV && window.location.hostname === "127.0.0.1" && new URLSearchParams(window.location.search).get("preview") === "15-16";
const ticketCount = () => Object.values(cart).reduce((sum, item) => sum + item.quantity, 0);
let restoredQuantities: Record<string, number> = {};
try {
  const saved = JSON.parse(localStorage.getItem("viramayak_pending_cart") || "null");
  if (saved?.quantities && Date.now() - Number(saved.savedAt) < 4 * 60 * 60 * 1000) {
    restoredQuantities = saved.quantities;
  }
} catch { /* Cart storage is optional. */ }
function savePendingCartToStorage() {
  try {
    localStorage.setItem("viramayak_pending_cart", JSON.stringify({
      quantities: Object.fromEntries(Object.entries(cart).map(([id, item]) => [id, item.quantity])),
      savedAt: Date.now(),
    }));
  } catch { /* Cart storage is optional. */ }
}

function resetActiveOrderSession() {
  if (activeCreatedOrderId) {
    // Order was already registered with the backend using activeSessionRef.
    // Refresh reference code so the attendee does not transfer using a code that collides in D1.
    refreshSessionRefCode();
      checkoutDeadline = 0;
      try { sessionStorage.removeItem(checkoutWindowKey); } catch { /* Optional storage. */ }
  }
  activeCreatedOrderId = null;
  activeCreatedOrderRef = null;
  activeCreatedUploadToken = null;
  const submitBtn = document.getElementById("btn-submit-booking");
  if (submitBtn) {
    submitBtn.removeAttribute("disabled");
    submitBtn.innerHTML = "Confirm Reservation &amp; Submit Slip &rarr;";
  }
}

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// Elements
const heroSection = document.getElementById("hero-section")!;
const categoriesSection = document.getElementById("categories-section")!;
const tiersCards = document.querySelectorAll(".tier-card");

const cartFloatingBar = document.getElementById("cart-floating-bar")!;
const cartPassesCount = document.getElementById("cart-passes-count")!;
const cartGrandTotal = document.getElementById("cart-grand-total")!;
const btnGotoCheckout = document.getElementById("btn-goto-checkout")!;

const checkoutSection = document.getElementById("checkout-section")!;
const btnCancelCheckout = document.getElementById("btn-cancel-checkout");
const btnCancelCheckoutBottom = document.getElementById("btn-cancel-checkout-bottom");
const cartSummaryItems = document.getElementById("cart-summary-items")!;
const summaryGrandTotal = document.getElementById("summary-grand-total")!;
const footerTotalDisplay = document.getElementById("footer-total-display")!;

let checkoutDeadline = 0;
let checkoutTimer: number | undefined;
let checkoutReviewOpen = false;
const checkoutWindowKey = "viramayak_checkout_window";
let reviewPricingAt: number | undefined;

function setCheckoutView(open: boolean) {
  checkoutReviewOpen = open;
  heroSection.classList.toggle("hidden", open);
  categoriesSection.classList.toggle("hidden", open);
  checkoutSection.classList.toggle("hidden", !open);
  cartFloatingBar.classList.toggle("hidden", open || ticketCount() === 0);
  try {
    if (open) sessionStorage.setItem("viramayak_resume_checkout", "true");
    else sessionStorage.removeItem("viramayak_resume_checkout");
  } catch { /* The URL also preserves the current step when storage is unavailable. */ }
  const url = new URL(window.location.href);
  if (open) url.searchParams.set("checkout", "true");
  else url.searchParams.delete("checkout");
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}
const checkoutCartKey = () => JSON.stringify(Object.entries(cart).map(([id, item]) => [id, item.quantity]).sort());
function persistCheckoutWindow() {
  try {
    sessionStorage.setItem(checkoutWindowKey, JSON.stringify({ cartKey: checkoutCartKey(), deadline: checkoutDeadline, reference: activeSessionRef }));
  } catch { /* The in-memory timer still works when storage is unavailable. */ }
}
function renderCheckoutTimer() {
  const seconds = checkoutSecondsRemaining(checkoutDeadline);
  const countdown = document.getElementById("checkout-countdown");
  if (countdown) countdown.textContent = formatCheckoutTime(seconds);
  const message = document.getElementById("checkout-window-message");
  if (message && seconds === 0) {
    message.textContent = activeCreatedOrderId
      ? "Your upload window may have expired. Check this booking in My Tickets. Keep your receipt and do not make another payment."
      : "Your checkout window has ended. Submit to recheck availability before continuing. Your receipt is kept; do not pay again if you already transferred.";
  }
}
function startCheckoutWindow() {
  let saved: any = null;
  try { saved = JSON.parse(sessionStorage.getItem(checkoutWindowKey) || "null"); } catch { /* Optional storage. */ }
  const key = checkoutCartKey();
  checkoutDeadline = restoreCheckoutDeadline(saved, key);
  if (saved?.cartKey === key && /^VMK[2-9A-HJ-NP-Z]{5}$/.test(saved.reference || "")) {
    activeSessionRef = saved.reference;
    if (refCodeDisplay) refCodeDisplay.textContent = activeSessionRef;
    if (refCodeInline) refCodeInline.textContent = activeSessionRef;
  }
  persistCheckoutWindow();
  window.clearInterval(checkoutTimer);
  checkoutTimer = window.setInterval(renderCheckoutTimer, 1000);
  renderCheckoutTimer();
}


// Toast Notification System (Creamy Theme)
const toastStack = document.getElementById("toast-stack");

function showToast(
  title: string,
  message: string = "",
  type: "success" | "info" | "warning" | "error" = "info",
  duration = 4000,
) {
  if (!toastStack) return;
  if (message)
    message = userMessage(message, "We couldn't complete this request. Please try again.");

  const toast = document.createElement("div");
  toast.className =
    "toast-item toast-enter pointer-events-auto flex flex-col overflow-hidden rounded-2xl bg-[#FAF7F2]/98 backdrop-blur-md border-2 border-[#E5DDD0] shadow-xl text-slate-900 transition-all duration-300 transform select-none";

  let iconBg = "bg-sky-100 text-sky-800 border border-sky-300";
  let barBg = "bg-sky-600";
  let iconSvg = `
      <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9" stroke-width="2"></circle>
        <path stroke-linecap="round" stroke-width="2" d="M12 16v-4m0-4h.01"></path>
      </svg>
    `;

  if (type === "success") {
    iconBg = "bg-emerald-100 text-emerald-800 border border-emerald-300";
    barBg = "bg-emerald-600";
    iconSvg = `
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7"></path>
        </svg>
      `;
  } else if (type === "warning") {
    iconBg = "bg-amber-100 text-amber-900 border border-amber-300";
    barBg = "bg-amber-600";
    iconSvg = `
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path>
        </svg>
      `;
  } else if (type === "error") {
    iconBg = "bg-rose-100 text-rose-800 border border-rose-300";
    barBg = "bg-rose-600";
    iconSvg = `
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M6 18L18 6M6 6l12 12"></path>
        </svg>
      `;
  }

  toast.innerHTML = `
      <div class="p-3.5 flex items-start gap-3">
        <div class="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${iconBg}">
          ${iconSvg}
        </div>
        <div class="flex-1 min-w-0 pr-1">
          <h4 class="text-xs font-bold text-slate-900 tracking-wide font-sans">${escapeHtml(title)}</h4>
          ${message ? `<p class="text-[11px] text-slate-600 leading-snug mt-0.5">${escapeHtml(message)}</p>` : ""}
        </div>
        <button type="button" class="toast-close-btn text-slate-400 hover:text-slate-700 text-base leading-none p-1 rounded-md hover:bg-black/5 cursor-pointer transition-colors" aria-label="Dismiss">&times;</button>
      </div>
      <div class="h-1 w-full bg-slate-200/60 overflow-hidden">
        <div class="toast-progress-bar h-full ${barBg}" style="animation-duration: ${duration}ms;"></div>
      </div>
    `;

  toastStack.appendChild(toast);

  let remainingTime = duration;
  let startTime = Date.now();
  let timerId: any = null;
  let isDismissed = false;

  const dismiss = () => {
    if (isDismissed) return;
    isDismissed = true;
    if (timerId) clearTimeout(timerId);
    toast.classList.remove("toast-enter");
    toast.style.opacity = "0";
    toast.style.transform = "translateX(100%)";
    setTimeout(() => {
      toast.remove();
    }, 300);
  };

  timerId = setTimeout(dismiss, remainingTime);

  toast.addEventListener("mouseenter", () => {
    if (isDismissed) return;
    clearTimeout(timerId);
    remainingTime -= Date.now() - startTime;
    toast.classList.add("toast-paused");
  });

  toast.addEventListener("mouseleave", () => {
    if (isDismissed) return;
    startTime = Date.now();
    toast.classList.remove("toast-paused");
    if (remainingTime <= 0) {
      dismiss();
    } else {
      timerId = setTimeout(dismiss, remainingTime);
    }
  });

  const closeBtn = toast.querySelector(".toast-close-btn");
  if (closeBtn) {
    closeBtn.addEventListener("click", dismiss);
  }
}

// Copy Buttons
const copyAccBtn = document.getElementById("copy-acc-btn");
const copyRefBtn = document.getElementById("copy-ref-btn");
copyAccBtn?.addEventListener("click", async () => {
  captureCheckoutDraft();
  void checkoutDraftLogger.flush();
  try {
    await navigator.clipboard.writeText(document.getElementById("bank-acc-no")!.textContent!.trim());
    copyAccBtn.innerText = "Copied!";
    setTimeout(() => (copyAccBtn.innerText = "Copy"), 2000);
  } catch { showToast("Copy unavailable", "Select and copy the displayed account number.", "info"); }
});
copyRefBtn?.addEventListener("click", () => {
  captureCheckoutDraft();
  void checkoutDraftLogger.flush();
  navigator.clipboard.writeText(activeSessionRef);
  copyRefBtn.innerText = "Copied!";
  setTimeout(() => (copyRefBtn.innerText = "Copy"), 2000);
});

// Initialize Categories metadata from cards
tiersCards.forEach((card) => {
  const el = card as HTMLElement;
  const id = el.dataset.tierId!;
  const name = el.dataset.tierName!;
  const price = parseInt(el.dataset.tierPrice!, 10);
  const isStudent = el.dataset.isStudent === "true";
  const available = localOfferPreview ? 10 : parseInt(el.dataset.available!, 10);
  categoriesData[id] = { name, price, isStudent, available };
  const restored = restoredQuantities[id];
  if (Number.isInteger(restored) && restored > 0 && restored <= 10 && ticketCount() + restored <= 10) {
    cart[id] = { name, price, quantity: restored };
  }
});

// Dynamic live inventory refresh from API
function setAvailabilityFallback() {
  tiersCards.forEach((tierCard) => {
    const availability = tierCard.querySelector<HTMLElement>("[data-tier-availability]");
    if (availability) availability.innerText = "Availability is confirmed at checkout";
  });
}

async function refreshLiveCategories(): Promise<boolean> {
  if (localOfferPreview) return true;
  try {
    const token = await getClerkToken();
    const categoriesUrl = new URL(`${API_BASE}/api/tickets/categories`, window.location.href);
    categoriesUrl.searchParams.set("ref", activeSessionRef);
    const res = await apiFetch(categoriesUrl.toString(), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      setAvailabilityFallback();
      return false;
    }
    const data = await res.json();
    if (data.categories && Array.isArray(data.categories)) {
      data.categories.forEach((cat: any) => {
        if (!categoriesData[cat.id]) return;
        const available = Number(cat.available_seats);
        if (Number.isFinite(available) && available >= 0) {
          categoriesData[cat.id].available = available;
          const card = Array.from(tiersCards).find(
            (tierCard) => (tierCard as HTMLElement).dataset.tierId === cat.id,
          ) as HTMLElement | undefined;
          const availability = card?.querySelector<HTMLElement>("[data-tier-availability]");
          if (availability) {
            availability.innerText =
              available === 0
                ? "Currently sold out"
                : `${available.toLocaleString()} passes currently available`;
          }
        }
        const price = Number(cat.price);
        if (Number.isFinite(price) && price >= 0) categoriesData[cat.id].price = price;
        if (typeof cat.name === "string") categoriesData[cat.id].name = cat.name;
        if (cart[cat.id]) {
          cart[cat.id].name = categoriesData[cat.id].name;
          cart[cat.id].price = categoriesData[cat.id].price;
        }
      });
      updateTicketDisplays();
      return true;
    }
  } catch {
    setAvailabilityFallback();
  }
  return false;
}
const CATEGORY_REFRESH_INTERVAL_MS = 60_000;
let categoryRefreshTimer: number | null = null;
let lastCategoryRefreshAt: number | null = null;

function isCategorySectionVisible(): boolean {
  if (document.visibilityState !== "visible") return false;
  const bounds = categoriesSection.getBoundingClientRect();
  return (
    bounds.width > 0 && bounds.height > 0 && bounds.bottom > 0 && bounds.top < window.innerHeight
  );
}

function scheduleCategoryRefresh() {
  if (categoryRefreshTimer !== null) {
    window.clearTimeout(categoryRefreshTimer);
    categoryRefreshTimer = null;
  }
  if (!isCategorySectionVisible()) return;

  const delay =
    lastCategoryRefreshAt === null
      ? 0
      : Math.max(0, CATEGORY_REFRESH_INTERVAL_MS - (performance.now() - lastCategoryRefreshAt));
  categoryRefreshTimer = window.setTimeout(async () => {
    categoryRefreshTimer = null;
    if (!isCategorySectionVisible()) return;
    lastCategoryRefreshAt = performance.now();
    await refreshLiveCategories();
    scheduleCategoryRefresh();
  }, delay);
}

if (typeof IntersectionObserver !== "undefined") {
  const categoryVisibilityObserver = new IntersectionObserver(() => scheduleCategoryRefresh());
  categoryVisibilityObserver.observe(categoriesSection);
} else {
  window.addEventListener("scroll", scheduleCategoryRefresh, { passive: true });
  window.addEventListener("resize", scheduleCategoryRefresh);
}
document.addEventListener("visibilitychange", scheduleCategoryRefresh);
scheduleCategoryRefresh();

const requestedCategory = new URLSearchParams(window.location.search).get("category");
if (requestedCategory && categoriesData[requestedCategory]) activeCategoryFilter = requestedCategory;
function setQuantity(catId: string, value: number) {
  if (isSubmittingBooking || !categoriesData[catId]) return;
  activeCategoryFilter = catId;
  const meta = categoriesData[catId];
  const otherCount = ticketCount() - (cart[catId]?.quantity || 0);
  const max = Math.max(0, Math.min(10 - otherCount, meta.available));
  const quantity = Math.max(0, Math.min(max, Math.floor(Number(value) || 0)));
  resetActiveOrderSession();
  if (quantity) cart[catId] = { name: meta.name, price: meta.price, quantity };
  else delete cart[catId];
  savePendingCartToStorage();
  updateTicketDisplays();
}
function clearTicketCart() {
  if (isSubmittingBooking) return;
  void checkoutDraftLogger.flush();
  checkoutDraftLogger.clear();
  const hadItems = ticketCount() > 0;
  resetActiveOrderSession();
  for (const id of Object.keys(cart)) delete cart[id];
  activeCategoryFilter = null;
  checkoutDeadline = 0;
  window.clearInterval(checkoutTimer);
  try { sessionStorage.removeItem(checkoutWindowKey); } catch { /* Optional storage. */ }
  savePendingCartToStorage();
  updateTicketDisplays();
  setCheckoutView(false);
  if (hadItems) showToast("Cart cleared", "All ticket counts have been reset.", "info");
}
document.getElementById("clear-ticket-cart")?.addEventListener("click", clearTicketCart);
tiersCards.forEach((card) => {
  const catId = (card as HTMLElement).dataset.tierId!;
  const input = card.querySelector<HTMLInputElement>("[data-ticket-quantity]")!;
  input.addEventListener("change", () => setQuantity(catId, input.valueAsNumber));
  card.querySelector("[data-quantity-decrease]")!.addEventListener("click", () => setQuantity(catId, Number(input.value) - 1));
  card.querySelector("[data-quantity-increase]")!.addEventListener("click", () => setQuantity(catId, Number(input.value) + 1));
});
function updateSoldOutBadge(card: Element, available: number) {
  const soldOut = available === 0;
  card.querySelector("[data-tier-default-badge]")?.classList.toggle("hidden", soldOut);
  card.querySelector("[data-tier-sold-out-badge]")?.classList.toggle("hidden", !soldOut);
  card.querySelector("[data-tier-availability]")?.classList.toggle("hidden", !soldOut);
  card.setAttribute("data-available", String(available));
  card.setAttribute("data-sold-out", String(soldOut));
}

function updateTicketDisplays() {
  const now = localOfferPreview ? OFFER_START : Date.now();
  const pricedAt = checkoutReviewOpen ? reviewPricingAt ?? now : now;
  let total = 0;
  for (const [id, item] of Object.entries(cart)) {
    if (categoriesData[id]) { item.name = categoriesData[id].name; item.price = ticketPrice(categoriesData[id].price, pricedAt, item.quantity); }
    total += item.price * item.quantity;
  }
  const count = ticketCount();
  const clearCartButton = document.getElementById("clear-ticket-cart") as HTMLButtonElement | null;
  if (clearCartButton) clearCartButton.disabled = count === 0 || isSubmittingBooking;
  const formatted = `LKR ${total.toLocaleString()}`;
  tiersCards.forEach((card) => {
    const id = (card as HTMLElement).dataset.tierId!;
    updateSoldOutBadge(card, categoriesData[id].available);
    const original = categoriesData[id].price;
    const quantity = cart[id]?.quantity || 0;
    const discounted = ticketPrice(original, now, quantity);
    const current = card.querySelector<HTMLElement>("[data-tier-current]");
    const crossedOut = card.querySelector<HTMLElement>("[data-tier-original]");
    if (current) {
      current.textContent = "LKR " + discounted.toLocaleString();
      current.classList.toggle("text-amber-300", discounted !== original);
      current.classList.toggle("text-white", discounted === original);
    }
    if (crossedOut) {
      crossedOut.textContent = "LKR " + original.toLocaleString();
      crossedOut.classList.toggle("hidden", discounted === original);
    }
    const badge = card.querySelector<HTMLElement>("[data-tier-offer]");
    if (badge) {
      badge.hidden = !offerActive(now) || (original !== 1000 && original !== 2000);
      badge.textContent = original === 2000 ? "25% off every ticket" : "2–3: 10% off · 4+: 20% off";
    }
    const input = card.querySelector<HTMLInputElement>("[data-ticket-quantity]")!;
    const max = Math.max(0, Math.min(categoriesData[id].available, 10 - count + quantity));
    input.value = String(quantity);
    input.max = String(max);
    input.disabled = categoriesData[id].available === 0 && quantity === 0;
    (card.querySelector("[data-quantity-decrease]") as HTMLButtonElement).disabled = quantity <= 0;
    (card.querySelector("[data-quantity-increase]") as HTMLButtonElement).disabled = quantity >= max;
  });
  cartPassesCount.innerText = `${count} ${count === 1 ? "Pass" : "Passes"}`;
  cartGrandTotal.innerText = formatted;
  cartFloatingBar.classList.toggle("hidden", count === 0 || checkoutReviewOpen);
  summaryGrandTotal.innerText = formatted;
  footerTotalDisplay.innerText = formatted;
  cartSummaryItems.innerHTML = Object.values(cart).map(item => `<div class="flex justify-between p-3 rounded-lg bg-white/5"><span>${escapeHtml(item.name)} × ${item.quantity}</span><strong>LKR ${(item.price * item.quantity).toLocaleString()}</strong></div>`).join("");
  document.getElementById("quantity-cart-summary")!.innerText = Object.values(cart).map(item => `${item.name} × ${item.quantity}`).join(" · ") || "Choose a category and ticket count.";
  updateStudentIdVisibility();
}

function updateStudentIdVisibility() {
  const studentIdWrapper = document.getElementById("student-id-wrapper");
  const studentIdInput = document.getElementById("student-id") as HTMLInputElement | null;
  if (!studentIdWrapper) return;
  const hasStudentCategory = Object.keys(cart).some((id) => categoriesData[id]?.isStudent);
  if (hasStudentCategory) {
    studentIdWrapper.classList.remove("hidden");
    if (studentIdInput) studentIdInput.required = true;
  } else {
    studentIdWrapper.classList.add("hidden");
    if (studentIdInput) {
      studentIdInput.required = false;
      studentIdInput.value = "";
    }
  }
}

function ensureClerkLoaded(): Promise<string | null> {
  const getUserId = () =>
    $userStore.get()?.id ||
    $authStore.get()?.userId ||
    (window as any).Clerk?.user?.id ||
    (window as any).Clerk?.session?.userId ||
    null;

  const currentId = getUserId();
  if (currentId) return Promise.resolve(currentId);

  // Only a loaded Clerk instance can confirm that the visitor is signed out.
  if ((window as any).Clerk?.loaded) {
    return Promise.resolve(null);
  }

  return new Promise((resolve, reject) => {
    let resolved = false;
    const done = (id: string | null) => {
      if (!resolved) {
        resolved = true;
        resolve(id);
      }
    };

    const unsubscribe = $isLoadedStore.subscribe((loaded) => {
      if (loaded && (window as any).Clerk?.loaded) {
        // Allow a brief tick for $userStore or window.Clerk.user to populate
        setTimeout(() => {
          unsubscribe();
          done(getUserId());
        }, 50);
      }
    });

    // Do not treat a slow/failed authentication download as a signed-out session.
    setTimeout(() => {
      unsubscribe();
      if (resolved) return;
      if ((window as any).Clerk?.loaded) done(getUserId());
      else {
        resolved = true;
        window.dispatchEvent(new Event("viramayak:auth-load-error"));
        reject(new Error("Sign-in is still unavailable. Check your connection and retry sign-in."));
      }
    }, 45000);
  });
}

async function getClerkToken(): Promise<string | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const clerk = (window as any).Clerk;
      if (clerk?.session?.getToken) {
        const token = await clerk.session.getToken();
        if (token) return token;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  return null;
}

const checkoutDraftLogger = createCheckoutDraftLogger(async (snapshot) => {
  let authTimeout: number | undefined;
  let token: string | null;
  try {
    token = await Promise.race([
      getClerkToken(),
      new Promise<null>((resolve) => { authTimeout = window.setTimeout(() => resolve(null), 8000); }),
    ]);
  } finally { window.clearTimeout(authTimeout); }
  const userId = $userStore.get()?.id || (window as any).Clerk?.user?.id;
  if (!token || userId !== snapshot.ownerId) return false;
  const { ownerId: _ownerId, ...details } = snapshot;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await apiFetch(`${API_BASE}/api/order/checkout-draft`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(details),
      keepalive: true,
      signal: controller.signal,
    });
    if (!response.ok) return false;
    return (await response.json()).saved === true;
  } finally { window.clearTimeout(timeout); }
});

function captureCheckoutDraft() {
  if (!checkoutReviewOpen || activeCreatedOrderId || !ticketCount()) return;
  const user = $userStore.get() || (window as any).Clerk?.user;
  if (!user?.id) return;
  const value = (id: string, limit: number) =>
    (document.getElementById(id) as HTMLInputElement | null)?.value.trim().slice(0, limit) || "";
  const enteredEmail = value("attendee-email", 254);
  const phone = value("attendee-phone", 32);
  checkoutDraftLogger.schedule({
    ownerId: user.id,
    referenceCode: activeSessionRef,
    attendeeName: value("attendee-name", 100),
    attendeePhone: /^[+\d ()-]*$/.test(phone) ? phone : "",
    attendeeEmail: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(enteredEmail)
      ? enteredEmail : user.primaryEmailAddress?.emailAddress || null,
    items: Object.entries(cart).sort(([a], [b]) => a.localeCompare(b))
      .map(([categoryId, item]) => ({ categoryId, quantity: item.quantity })),
  });
}

for (const id of ["attendee-name", "attendee-phone", "attendee-email"]) {
  document.getElementById(id)?.addEventListener("input", captureCheckoutDraft);
  document.getElementById(id)?.addEventListener("change", captureCheckoutDraft);
}
window.addEventListener("pagehide", () => { void checkoutDraftLogger.flush(); });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) void checkoutDraftLogger.flush();
});

function redirectToSignInForCheckout() {
  savePendingCartToStorage();
  const returnUrl = new URL("/tickets", window.location.origin);
  returnUrl.searchParams.set("checkout", "true");
  if (activeCategoryFilter) {
    returnUrl.searchParams.set("category", activeCategoryFilter);
  }
  const returnPath = `${returnUrl.pathname}${returnUrl.search}`;
  window.location.href = `/sign-in?redirect_url=${encodeURIComponent(returnPath)}`;
}

async function showCheckoutReview() {
  const currentUserId = await ensureClerkLoaded();

  if (!currentUserId) {
    redirectToSignInForCheckout();
    return;
  }

  // Prefill user details directly from verified Clerk attendee account
  const clerkUser = $userStore.get();
  const userObj = clerkUser || (window as any).Clerk?.user;
  const nameInput = document.getElementById("attendee-name") as HTMLInputElement;
  const emailInput = document.getElementById("attendee-email") as HTMLInputElement;

  if (userObj) {
    (window as any).setObservabilityUser?.(
      currentUserId,
      userObj.primaryEmailAddress?.emailAddress,
    );
    (window as any).addObservabilityBreadcrumb?.("Opened checkout review", "checkout", {
      items: Object.entries(cart).map(([categoryId, item]) => ({ categoryId, quantity: item.quantity })),
    });
    if (nameInput && !nameInput.value) {
      const fullName = [userObj.firstName, userObj.lastName].filter(Boolean).join(" ");
      if (fullName) nameInput.value = fullName;
    }
    if (emailInput && !emailInput.value) {
      const email = userObj.primaryEmailAddress?.emailAddress;
      if (email) emailInput.value = email;
    }
  }

  reviewPricingAt = localOfferPreview ? OFFER_START : Date.now();
  setCheckoutView(true);
  updateTicketDisplays();
  startCheckoutWindow();
  captureCheckoutDraft();
  void checkoutDraftLogger.flush();
  updateStudentIdVisibility();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function handleProceedCheckout() {
  if (!ticketCount()) { showToast("Choose tickets", "Select a category and ticket count to continue.", "warning"); return; }
  let currentUserId: string | null;
  try { currentUserId = await ensureClerkLoaded(); }
  catch { showToast("Sign-in unavailable", "Check your connection and use Retry sign-in above. Your ticket counts are kept.", "warning"); return; }
  if (!currentUserId) { redirectToSignInForCheckout(); return; }
  if (!(await refreshLiveCategories())) {
    showToast("Availability unavailable", "Please retry once we can confirm the latest ticket availability.", "warning");
    return;
  }
  if (Object.entries(cart).some(([id, item]) => item.quantity > categoriesData[id].available)) {
    showToast("Availability changed", "Reduce the selected count for the unavailable category before continuing.", "warning");
    return;
  }
  await showCheckoutReview();
}

btnGotoCheckout?.addEventListener("click", handleProceedCheckout);

function returnToPassSelection() {
  if (isSubmittingBooking) return;
  void checkoutDraftLogger.flush();
  checkoutDraftLogger.clear();
  resetActiveOrderSession();
  (window as any).addObservabilityBreadcrumb?.(
    "Returned to ticket selection from review",
    "navigation",
  );
  setCheckoutView(false);
  updateTicketDisplays();
  window.clearInterval(checkoutTimer);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

btnCancelCheckout?.addEventListener("click", returnToPassSelection);
btnCancelCheckoutBottom?.addEventListener("click", returnToPassSelection);


for (const boundary of [OFFER_START, OFFER_END]) {
  const delay = boundary - Date.now();
  if (delay > 0 && delay <= 2_147_483_647) window.setTimeout(updateTicketDisplays, delay);
}

// Restore category quantities after sign-in without restoring old seat selections.
window.setTimeout(() => {
  updateTicketDisplays();
  let resumeCheckout = new URLSearchParams(location.search).get("checkout") === "true";
  try {
    const savedWindow = JSON.parse(sessionStorage.getItem(checkoutWindowKey) || "null");
    resumeCheckout ||= sessionStorage.getItem("viramayak_resume_checkout") === "true" && savedWindow?.cartKey === checkoutCartKey();
  } catch { /* Optional storage. */ }
  if (resumeCheckout && ticketCount()) void handleProceedCheckout();
  else if (!ticketCount()) setCheckoutView(false);
}, 0);

// File Upload Handlers (Client-Side Compression Strictly < 1.5 MB)
const slipDropZone = document.getElementById("slip-drop-zone")!;
const slipInput = document.getElementById("slip-input") as HTMLInputElement;
const slipPickBtn = document.getElementById("slip-pick-btn") as HTMLButtonElement;
const slipPrompt = document.getElementById("slip-prompt")!;
const slipPreview = document.getElementById("slip-preview")!;
const slipThumb = document.getElementById("slip-thumb") as HTMLImageElement;
const slipFilename = document.getElementById("slip-filename")!;
const slipChangeBtn = document.getElementById("slip-change-btn")!;
const checkoutReceipt = createReceiptSelection(compressImageToMax1_5MB, () => {
  btnSubmitBooking?.toggleAttribute(
    "disabled",
    checkoutReceipt.preparing || checkoutReceipt.submitting || isSubmittingBooking,
  );
  slipInput.disabled = checkoutReceipt.submitting;
  slipPickBtn.disabled = checkoutReceipt.submitting;
  slipChangeBtn.toggleAttribute("disabled", checkoutReceipt.submitting);
  slipDropZone.setAttribute("aria-busy", String(checkoutReceipt.preparing));
});

function resetSlipInput(errorMsg?: string) {
  checkoutReceipt.reset();
  slipInput.value = "";
  slipPrompt.classList.remove("hidden");
  slipPreview.classList.add("hidden");
  slipThumb.src = "";
  slipFilename.innerText = errorMsg || "deposit_receipt.jpg";
}

async function processSlipFile(file: File) {
  if (checkoutReceipt.submitting) return;
  const check = validateImageFile(file, "Bank Deposit Receipt");
  if (!check.valid) {
    (window as any).addObservabilityBreadcrumb?.("Invalid bank slip file selected", "upload", {
      error: check.error,
      type: file.type,
    });
    showSubmitError("Invalid File Selected", check.error || "Please select a valid image file.");
    resetSlipInput();
    return;
  }
  (window as any).addObservabilityBreadcrumb?.(
    "Bank deposit slip selected for optimization",
    "upload",
    {
      name: file.name,
      sizeKB: Math.round(file.size / 1024),
      type: file.type,
    },
  );
  slipFilename.innerText = "Preparing your photo...";
  slipPreview.classList.add("hidden");
  slipPrompt.classList.remove("hidden");
  try {
    const result = await checkoutReceipt.prepare(file);
    if (!result) return;
    slipThumb.src = result.dataUrl || URL.createObjectURL(result.file);
    const sizeMb = (result.compressedSize / (1024 * 1024)).toFixed(2);
    slipFilename.innerText = `${file.name} (${sizeMb} MB)`;
    slipPrompt.classList.add("hidden");
    slipPreview.classList.remove("hidden");
    (window as any).addObservabilityBreadcrumb?.("Bank deposit slip optimized", "upload", {
      originalKB: Math.round(result.originalSize / 1024),
      compressedKB: Math.round(result.compressedSize / 1024),
    });
  } catch (err: any) {
    (window as any).addObservabilityBreadcrumb?.(
      "Bank deposit slip optimization failed",
      "upload",
      {
        error: err?.message,
      },
    );
    showSubmitError(
      "Image Optimization Failed",
      err.message || "Failed to process image. Please try another photo.",
    );
    resetSlipInput();
  }
}

// Clear input value on click so choosing the exact same file fires the 'change' event reliably
slipInput.addEventListener("click", (e) => {
  e.stopPropagation();
  slipInput.value = "";
});

slipDropZone.addEventListener("click", (e) => {
  if (e.target === slipInput || checkoutReceipt.submitting) return;
  slipInput.click();
});
slipChangeBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  slipInput.click();
});
slipInput.addEventListener("change", async () => {
  if (slipInput.files && slipInput.files[0]) {
    await processSlipFile(slipInput.files[0]);
  }
});

// Drag-and-drop for Payment Slip Drop Zone
let slipDragDepth = 0;
slipDropZone.addEventListener("dragenter", (e) => {
  e.preventDefault();
  e.stopPropagation();
  slipDragDepth++;
  slipDropZone.classList.add("border-sky-500", "bg-sky-50");
});

slipDropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  e.stopPropagation();
});

slipDropZone.addEventListener("dragleave", (e) => {
  e.preventDefault();
  e.stopPropagation();
  slipDragDepth--;
  if (slipDragDepth <= 0) {
    slipDragDepth = 0;
    slipDropZone.classList.remove("border-sky-500", "bg-sky-50");
  }
});

slipDropZone.addEventListener("drop", async (e) => {
  e.preventDefault();
  e.stopPropagation();
  slipDragDepth = 0;
  slipDropZone.classList.remove("border-sky-500", "bg-sky-50");
  const dragEv = e as DragEvent;
  if (dragEv.dataTransfer && dragEv.dataTransfer.files && dragEv.dataTransfer.files[0]) {
    await processSlipFile(dragEv.dataTransfer.files[0]);
  }
});

// Prevent browser window navigation on unhandled file drops
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

// Checkout Form Submission (Idempotent 2-phase with in-memory mutex)
const checkoutForm = document.getElementById("checkout-form") as HTMLFormElement;
const btnSubmitBooking = document.getElementById("btn-submit-booking");
const submitLoadingModal = document.getElementById("submit-loading-modal");
const submitSpinnerIcon = document.getElementById("submit-spinner-icon");
const submitCheckIcon = document.getElementById("submit-check-icon");
const submitErrorIcon = document.getElementById("submit-error-icon");
const submitErrorDesc = document.getElementById("submit-error-desc");
const submitDismissErrorBtn = document.getElementById("submit-dismiss-error-btn");
const submitResumeCheckout = document.getElementById("submit-resume-checkout") as HTMLAnchorElement;
const submitLoadingTitle = document.getElementById("submit-loading-title");

let isSubmittingBooking = false;

function showSubmitLoading(title: string = "Processing booking...") {
  submitResumeCheckout?.classList.add("hidden");
  document.getElementById("booking-turnstile")?.classList.add("invisible");
  if (submitSpinnerIcon) submitSpinnerIcon.classList.remove("hidden");
  if (submitCheckIcon) submitCheckIcon.classList.add("hidden");
  if (submitErrorIcon) submitErrorIcon.classList.add("hidden");
  if (submitErrorDesc) submitErrorDesc.classList.add("hidden");
  if (submitDismissErrorBtn) submitDismissErrorBtn.classList.add("hidden");
  if (submitLoadingTitle) submitLoadingTitle.innerText = title;
  if (submitLoadingModal) submitLoadingModal.classList.remove("hidden");
}

function showSubmitSuccess(title: string = "Booking Confirmed!") {
  submitResumeCheckout?.classList.add("hidden");
  if (submitSpinnerIcon) submitSpinnerIcon.classList.add("hidden");
  if (submitCheckIcon) submitCheckIcon.classList.remove("hidden");
  if (submitErrorIcon) submitErrorIcon.classList.add("hidden");
  if (submitErrorDesc) submitErrorDesc.classList.add("hidden");
  if (submitDismissErrorBtn) submitDismissErrorBtn.classList.add("hidden");
  if (submitLoadingTitle) submitLoadingTitle.innerText = title;
  if (submitLoadingModal) submitLoadingModal.classList.remove("hidden");
}

function showSubmitError(title: string, desc?: string) {
  if (submitResumeCheckout) {
    submitResumeCheckout.classList.toggle("hidden", !activeCreatedOrderId);
    submitResumeCheckout.href = activeCreatedOrderRef
      ? `/my-tickets?ref=${encodeURIComponent(activeCreatedOrderRef)}`
      : "/my-tickets";
  }
  if (submitSpinnerIcon) submitSpinnerIcon.classList.add("hidden");
  if (submitCheckIcon) submitCheckIcon.classList.add("hidden");
  if (submitErrorIcon) submitErrorIcon.classList.remove("hidden");
  if (submitLoadingTitle) submitLoadingTitle.innerText = title;
  if (submitErrorDesc) {
    submitErrorDesc.innerText = desc
      ? userMessage(desc, "We couldn't complete your booking. Please try again.")
      : "";
    submitErrorDesc.classList.remove("hidden");
  }
  if (submitDismissErrorBtn) submitDismissErrorBtn.classList.remove("hidden");
  if (submitLoadingModal) submitLoadingModal.classList.remove("hidden");
}

function hideSubmitLoading() {
  document.getElementById("booking-turnstile")?.classList.remove("invisible");
  if (submitLoadingModal) submitLoadingModal.classList.add("hidden");
}

submitDismissErrorBtn?.addEventListener("click", () => {
  hideSubmitLoading();
});

// Reset active order session when restoring from bfcache (Back button)
window.addEventListener("pageshow", (e) => {
  if (e.persisted) {
    isSubmittingBooking = false;
    checkoutReceipt.endSubmission();
    hideSubmitLoading();
    resetActiveOrderSession();
  }
});

checkoutForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (isSubmittingBooking || checkoutReceipt.submitting || checkoutReceipt.preparing) return;
  if (checkoutDeadline && checkoutSecondsRemaining(checkoutDeadline) === 0) {
    if (activeCreatedOrderId) {
      showSubmitError("Check Your Saved Checkout", "Open this booking in My Tickets before continuing. Keep your receipt and do not make another payment.");
      return;
    }
    if (!(await refreshLiveCategories())) {
      showSubmitError("Availability unavailable", "We couldn't recheck availability. Your receipt is kept; please retry.");
      return;
    }
    if (Object.entries(cart).some(([id, item]) => item.quantity > categoriesData[id].available)) {
      showSubmitError("Availability changed", "Return to the categories to adjust your count. Keep your receipt if you have paid; do not transfer again.");
      return;
    }
    checkoutDeadline = Date.now() + CHECKOUT_WINDOW_MS;
    persistCheckoutWindow();
    renderCheckoutTimer();
    const message = document.getElementById("checkout-window-message");
    if (message) message.textContent = "Availability was refreshed. Check your total and receipt, then submit again. Do not make another payment if you have already transferred.";
    showToast("Availability refreshed", "Review the total and submit your existing receipt to continue.", "info");
    return;
  }

  const selectedItems = Object.entries(cart).map(([categoryId, it]) => ({
    categoryId,
    name: categoriesData[categoryId]?.name || it.name || categoryId,
    quantity: it.quantity,
  }));

  if (selectedItems.length === 0) {
    showSubmitError(
      "No Passes Selected",
      "Please select at least one ticket category before submitting your booking.",
    );
    return;
  }

  const attendeeName = (document.getElementById("attendee-name") as HTMLInputElement).value.trim();
  const attendeePhone = (
    document.getElementById("attendee-phone") as HTMLInputElement
  ).value.trim();
  const attendeeNic = (document.getElementById("attendee-nic") as HTMLInputElement).value.trim();
  const formValidation = validateCheckoutForm({
    attendeeName,
    attendeePhone,
    attendeeNic,
    hasSlipFile: !!checkoutReceipt.file,
  });

  if (!formValidation.isValid) {
    const firstError = Object.values(formValidation.errors)[0];
    showSubmitError("Please Check Your Information", firstError);
    return;
  }

  const hasStudentCategory = selectedItems.some(
    (it) => categoriesData[it.categoryId]?.isStudent,
  );
  const studentIdInput = document.getElementById("student-id") as HTMLInputElement | null;
  const studentRegNo = studentIdInput?.value.trim() || "";
  if (hasStudentCategory && !studentRegNo) {
    showSubmitError(
      "Student Index Number Required",
      "Please enter your student index number for the Student Only pass.",
    );
    return;
  }

  const receiptFileForUpload = checkoutReceipt.beginSubmission();
  if (!receiptFileForUpload) {
    showSubmitError("Receipt Required", "Please add your bank deposit receipt to continue.");
    return;
  }

  isSubmittingBooking = true;
  showSubmitLoading();
  if (btnSubmitBooking) {
    btnSubmitBooking.setAttribute("disabled", "true");
    btnSubmitBooking.innerText = "Processing...";
  }

  (window as any).addObservabilityBreadcrumb?.("Initiating booking submission", "checkout", {
    ticketCount: ticketCount(),
    totalPrice: summaryGrandTotal?.innerText,
    hasSlip: !!receiptFileForUpload,
  });

  try {
    const clerkUser = $userStore.get();
    const emailInputVal = (
      document.getElementById("attendee-email") as HTMLInputElement
    )?.value.trim();
    const authenticatedUserId = clerkUser?.id || (await ensureClerkLoaded());
    if (!authenticatedUserId) {
      redirectToSignInForCheckout();
      isSubmittingBooking = false;
      checkoutReceipt.endSubmission();
      hideSubmitLoading();
      btnSubmitBooking?.removeAttribute("disabled");
      if (btnSubmitBooking)
        btnSubmitBooking.innerHTML = "Confirm Reservation &amp; Submit Slip &rarr;";
      return;
    }
    const attendeeEmail =
      clerkUser?.primaryEmailAddress?.emailAddress ||
      (window as any).Clerk?.user?.primaryEmailAddress?.emailAddress ||
      emailInputVal ||
      null;

    // Step 1: Create Order ONLY if not already created in this form session
    let orderId = activeCreatedOrderId;
    let ref = activeCreatedOrderRef;

    if (!orderId) {
      const intentPayload = JSON.stringify({
        userId: authenticatedUserId,
        items: selectedItems.map((item) => [item.categoryId, item.quantity]).sort(),
        
        attendeeName,
        attendeePhone,
        attendeeEmail,
        attendeeNic,
        studentRegNo: (hasStudentCategory && studentRegNo) ? studentRegNo : undefined,
      });
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(intentPayload));
      const fingerprint = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
      let idempotencyKey = crypto.randomUUID();
      try {
        const existing = JSON.parse(sessionStorage.getItem("viramayak_booking_intent") || "null");
        if (existing?.fingerprint === fingerprint && typeof existing.key === "string")
          idempotencyKey = existing.key;
        sessionStorage.setItem(
          "viramayak_booking_intent",
          JSON.stringify({ fingerprint, key: idempotencyKey }),
        );
      } catch {
        /* Storage restrictions must not block checkout. */
      }
      const createHeaders: Record<string, string> = { "Content-Type": "application/json" };
      const verificationToken = await bookingVerification.getToken();
      createHeaders.Authorization = `Bearer ${await checkoutToken((window as any).Clerk, authenticatedUserId)}`;
      showSubmitLoading("Processing booking...");
      const createRes = await apiFetch(`${API_BASE}/api/order/create`, {
        method: "POST",
        headers: createHeaders,
        body: JSON.stringify({
          "cf-turnstile-response": verificationToken,
          idempotencyKey,
          items: selectedItems,
          expectedAmount: Object.values(cart).reduce((sum, item) => sum + item.price * item.quantity, 0),
          attendeeName,
          attendeePhone,
          attendeeEmail,
          attendeeNic,
          studentRegNo: (hasStudentCategory && studentRegNo) ? studentRegNo : undefined,
          referenceCode: activeSessionRef,
        }),
      });

      const createData = await createRes
        .json()
        .catch(() => ({ error: "We couldn't confirm your booking. Please try again." }));
      if (!createRes.ok) {
        if (createData.code === "INTENT_CLOSED") {
          try {
            sessionStorage.removeItem("viramayak_booking_intent");
          } catch {
            /* Optional storage. */
          }
        }
        throw new Error(createData.error || "Failed to create reservation");
      }

      orderId = createData.orderId || createData.order?.id;
      ref = createData.referenceCode || createData.order?.reference_code;
      if (!orderId) {
        throw new Error("We couldn't confirm your booking. Please try again.");
      }

      activeCreatedOrderId = orderId;
      checkoutDraftLogger.clear();
      activeCreatedOrderRef = ref;
      activeCreatedUploadToken = createData.uploadToken || null;
      const expiresAt = createData.order?.expires_at;
      const serverDeadline = typeof expiresAt === "string" ? Date.parse(expiresAt.replace(" ", "T") + (/Z$|[+-]\d\d:\d\d$/.test(expiresAt) ? "" : "Z")) : NaN;
      if (Number.isFinite(serverDeadline)) {
        checkoutDeadline = serverDeadline;
        persistCheckoutWindow();
        renderCheckoutTimer();
      }
      (window as any).addObservabilityBreadcrumb?.("Order reservation created", "api", {
        orderId,
        refCode: ref,
      });
    }

    // Step 2: Upload the optimized bank receipt image.
    showSubmitLoading("Uploading receipt...");
    const uploadFormData = new FormData();
    uploadFormData.append("orderId", orderId);
    if (activeCreatedUploadToken) uploadFormData.append("uploadToken", activeCreatedUploadToken);
    uploadFormData.append("slip", receiptFileForUpload);

    const uploadHeaders: Record<string, string> = {};
    uploadHeaders.Authorization = `Bearer ${await checkoutToken((window as any).Clerk, authenticatedUserId)}`;
    const uploadRes = await apiFetch(
      `${API_BASE}/api/order/upload-slip`,
      {
        method: "POST",
        headers: uploadHeaders,
        body: uploadFormData,
      },
      75_000,
    );

    const uploadData = await uploadRes.json().catch(() => ({ error: "Receipt upload failed" }));
    if (!uploadRes.ok) {
      throw new Error(
        uploadData.error ||
          "Failed to upload deposit receipt. Please retry uploading your receipt.",
      );
    }

    (window as any).addObservabilityBreadcrumb?.("Deposit receipt uploaded", "api", {
      orderId,
      refCode: ref,
    });

    // Only surface the order in My Tickets after the receipt is accepted.
    if (ref) {
      try {
        const rawRecent = localStorage.getItem("viramayak_recent_orders");
        const parsedRecent = rawRecent ? JSON.parse(rawRecent) : [];
        const recentOrders = Array.isArray(parsedRecent) ? parsedRecent : [];
        if (!recentOrders.includes(ref)) {
          recentOrders.unshift(ref);
          localStorage.setItem(
            "viramayak_recent_orders",
            JSON.stringify(recentOrders.slice(0, 10)),
          );
        }
      } catch {}
    }

    // Step 3: Clean pending cart from localStorage
    try {
      localStorage.removeItem("viramayak_pending_cart");
      sessionStorage.removeItem("viramayak_resume_checkout");
      sessionStorage.removeItem(checkoutWindowKey);
    } catch {}

    // Step 4: Show Booking Confirmed checkmark and redirect to /my-tickets
    (window as any).addObservabilityBreadcrumb?.(
      "Booking confirmed, redirecting to portal",
      "checkout",
      {
        refCode: ref,
      },
    );
    showSubmitSuccess("Booking Confirmed!");
    window.clearInterval(checkoutTimer);
    const ticketsUrl = new URL("/my-tickets", window.location.origin);
    if (ref) ticketsUrl.searchParams.set("ref", ref);
    window.setTimeout(() => window.location.assign(ticketsUrl.href), 700);
  } catch (err: any) {
    isSubmittingBooking = false;
    checkoutReceipt.endSubmission();
    const isStateConflict =
      err.message &&
      (err.message.includes("Cannot accept payment slip") ||
        err.message.includes("already be approved") ||
        err.message.includes("expired"));

    const isSecurityChallenge =
      err.message &&
      (err.message.includes("security check") ||
        err.message.includes("Security check") ||
        err.message.includes("Booking verification"));

    if (isStateConflict && activeCreatedOrderId) {
      showSubmitError(
        "Check Your Saved Checkout",
        "This checkout may already be submitted or its reservation may have expired. Open your saved checkout in My Tickets to check its status. If you have already paid, do not make another transfer.",
      );
    } else if (isStateConflict) {
      resetActiveOrderSession();
      showSubmitError(
        "Reservation Session Refreshed",
        "This order session was already processed or expired. We have refreshed your booking reference so you can re-submit your receipt cleanly.",
      );
    } else if (isSecurityChallenge) {
      showSubmitError(
        "Security Check Required",
        err.message || "Please complete the security check again and retry your booking.",
      );
    } else {
      (window as any).Honeybadger?.notify(err, {
        context: {
          step: activeCreatedOrderId ? "slip_upload" : "order_creation",
          orderId: activeCreatedOrderId || undefined,
          ref: activeSessionRef || undefined,
        },
      });
      showSubmitError(
        "Submission Failed",
        userMessage(
          err,
          "Failed to process your order. Please check your internet connection and try again.",
        ),
      );
      if (
        err.message &&
        (err.message.includes("claimed by another") ||
          err.message.includes("held by another") ||
          err.message.includes("no longer available"))
      ) {
        void refreshLiveCategories();
      }
    }

    if (btnSubmitBooking) {
      btnSubmitBooking.removeAttribute("disabled");
      btnSubmitBooking.innerHTML = activeCreatedOrderId
        ? "Retry Uploading Receipt &rarr;"
        : "Confirm Reservation &amp; Submit Slip &rarr;";
    }
  } finally {
    bookingVerification.reset();
  }
});

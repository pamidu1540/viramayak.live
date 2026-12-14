// SPDX-License-Identifier: MPL-2.0
import { API_BASE, apiFetch, userMessage } from "../lib/api";
import { $userStore, $authStore, $isLoadedStore } from "@clerk/astro/client";
import { renderWebTicketCardHtml } from "../lib/ticket-pass-engine";
import { compressImageToMax1_5MB } from "../lib/compression";
import { createReceiptSelection } from "../lib/receipt-selection";
import { validateImageFile } from "../lib/validation";
import { checkoutToken } from "../lib/checkout-auth";
const lookupForm = document.getElementById("lookup-form") as HTMLFormElement;
const refInput = document.getElementById("ref-input") as HTMLInputElement;
const btnLookup = document.getElementById("btn-lookup") as HTMLButtonElement;
const loadingState = document.getElementById("loading-state")!;
const emptyState = document.getElementById("empty-state")!;
const resultContainer = document.getElementById("result-container")!;
const recentChips = document.getElementById("recent-chips")!;
const chipsContainer = document.getElementById("chips-container")!;

// Re-Upload Modal Elements
const reuploadModal = document.getElementById("reupload-modal") as HTMLDivElement;
const reuploadModalRef = document.getElementById("reupload-modal-ref") as HTMLElement;
const closeReuploadBtn = document.getElementById("close-reupload-btn") as HTMLButtonElement;
const reuploadCancelBtn = document.getElementById("reupload-cancel-btn") as HTMLButtonElement;
const reuploadForm = document.getElementById("reupload-form") as HTMLFormElement;
const reuploadOrderIdInput = document.getElementById("reupload-order-id") as HTMLInputElement;
const reuploadOrderRefInput = document.getElementById("reupload-order-ref") as HTMLInputElement;
const reuploadDropzone = document.getElementById("reupload-dropzone") as HTMLDivElement;
const reuploadFileInput = document.getElementById("reupload-file-input") as HTMLInputElement;
const reuploadPickBtn = document.getElementById("reupload-pick-btn") as HTMLButtonElement;
const reuploadModalTitle = document.getElementById("reupload-modal-title") as HTMLElement;
const reuploadPrompt = document.getElementById("reupload-prompt") as HTMLDivElement;
const reuploadPreviewBox = document.getElementById("reupload-preview-box") as HTMLDivElement;
const reuploadPreviewImg = document.getElementById("reupload-preview-img") as HTMLImageElement;
const reuploadFilename = document.getElementById("reupload-filename") as HTMLElement;
const reuploadError = document.getElementById("reupload-error") as HTMLDivElement;
const reuploadSubmitBtn = document.getElementById("reupload-submit-btn") as HTMLButtonElement;
const reuploadStatusOverlay = document.getElementById("reupload-status-overlay") as HTMLDivElement;
const reuploadStateLoading = document.getElementById("reupload-state-loading") as HTMLDivElement;
const reuploadStateSuccess = document.getElementById("reupload-state-success") as HTMLDivElement;
const reuploadStateError = document.getElementById("reupload-state-error") as HTMLDivElement;
const reuploadErrorMsg = document.getElementById("reupload-error-msg") as HTMLDivElement;
const reuploadRetryBtn = document.getElementById("reupload-retry-btn") as HTMLButtonElement;

let receiptSubmitLabel = "Submit Corrected Slip";
let receiptReturnFocus: HTMLElement | null = null;
const reuploadReceipt = createReceiptSelection(compressImageToMax1_5MB, () => {
  reuploadSubmitBtn.disabled = reuploadReceipt.preparing || reuploadReceipt.submitting;
  reuploadSubmitBtn.innerText = reuploadReceipt.preparing
    ? "Preparing photo..."
    : reuploadReceipt.submitting
      ? "Uploading & Processing..."
      : receiptSubmitLabel;
  reuploadFileInput.disabled = reuploadReceipt.submitting;
  reuploadPickBtn.disabled = reuploadReceipt.submitting;
  closeReuploadBtn.disabled = reuploadReceipt.submitting;
  reuploadCancelBtn.disabled = reuploadReceipt.submitting;
  reuploadDropzone.setAttribute("aria-busy", String(reuploadReceipt.preparing));
});
let userOrders: any[] = [];
const orderTicketsCache: Record<string, any[]> = {};
const orderStatusRequests = new Map<string, number>();
let activeLookupRequest = 0;
let activeExpandedRef: string | null = null;

// Toast Notification System
const toastStack = document.getElementById("toast-stack");

function showToast(
  title: string,
  message: string = "",
  type: "success" | "info" | "warning" | "error" = "info",
  duration = 3500,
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

  // Pause countdown timer and progress bar on hover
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
  closeBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    dismiss();
  });
}

// Get the Clerk session JWT for authenticated API requests
async function getClerkToken(): Promise<string> {
  try {
    const clerk = (window as any).Clerk;
    return await checkoutToken(clerk, clerk?.user?.id || "");
  } catch { return ""; }
}

function escapeHtml(str: any): string {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function getOrderPassSummary(order: any): string {
  if (order.items_json) {
    try {
      const items =
        typeof order.items_json === "string" ? JSON.parse(order.items_json) : order.items_json;
      if (Array.isArray(items) && items.length > 0) {
        return items
          .map((it: any) => `${it.name || it.categoryId || "Pass"} × ${it.quantity}`)
          .join(", ");
      }
    } catch {}
  }
  if (order.category_name) {
    return `${order.category_name} × ${order.quantity || 1}`;
  }
  return `Pass × ${order.quantity || 1}`;
}

function formatOrderDate(dateStr?: string): string {
  if (!dateStr) return "";
  try {
    const d = new Date(dateStr);
    return d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function getOrderStatusInfo(order: any) {
  const isApproved = order.status === "APPROVED";
  const isUnderReview = order.status === "UNDER_REVIEW";
  const isPendingUpload = order.status === "PENDING_UPLOAD";
  const isRevoked = order.status === "REVOKED";
  const isGrace =
    order.status === "REJECTED_GRACE" &&
    (!order.rejection_grace_until || new Date(order.rejection_grace_until).getTime() > Date.now());
  const isRejected = (order.status === "REJECTED" || order.status === "REJECTED_GRACE") && !isGrace;

  const badgeClass = isApproved
    ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
    : isUnderReview
      ? "bg-amber-500/10 text-amber-300 border-amber-500/30"
      : isGrace
        ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
        : isPendingUpload
          ? "bg-sky-500/10 text-sky-300 border-sky-500/30"
          : isRevoked
            ? "bg-rose-500/15 text-rose-300 border-rose-500/40"
            : "bg-rose-500/10 text-rose-400 border-rose-500/30";

  const statusLabel = isApproved
    ? "CONFIRMED"
    : isUnderReview
      ? "PAYMENT REVIEWING"
      : isGrace
        ? "ACTION REQUIRED"
        : isPendingUpload
          ? "RECEIPT REQUIRED"
          : isRevoked
            ? "SEATS REVOKED / VOIDED"
            : "UNVERIFIED";

  const statusIcon = isApproved
    ? '<svg class="w-5 h-5 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg>'
    : isUnderReview
      ? '<svg class="w-5 h-5 text-[#e8c56a] animate-pulse" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>'
      : isGrace
        ? '<svg class="w-5 h-5 text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>'
        : isPendingUpload
          ? '<svg class="w-5 h-5 text-sky-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z"/></svg>'
          : isRevoked
            ? '<svg class="w-5 h-5 text-rose-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636"/></svg>'
            : '<svg class="w-5 h-5 text-rose-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>';

  return {
    isApproved,
    isUnderReview,
    isPendingUpload,
    isGrace,
    isRejected,
    isRevoked,
    badgeClass,
    statusLabel,
    statusIcon,
  };
}

// Check if signed-in user has existing orders and display all of them
async function loadUserOrders() {
  try {
    loadingState.classList.remove("hidden");
    emptyState.classList.add("hidden");

    const token = await getClerkToken();
    const res = await apiFetch(
      `${API_BASE}/api/order/user-orders?includePending=1`,
      token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
    );
    if (!res.ok) {
      loadingState.classList.add("hidden");
      return;
    }
    const data = await res.json().catch(() => null);
    if (data && Array.isArray(data.orders) && data.orders.length > 0) {
      userOrders = data.orders.map((o: any) => {
        let parsedSeats: string[] = [];
        try {
          if (o.seat_numbers_json) {
            const s = JSON.parse(o.seat_numbers_json);
            if (Array.isArray(s)) parsedSeats = s;
          }
        } catch {}
        return {
          ...o,
          seats: Array.isArray(o.seats) && o.seats.length > 0 ? o.seats : parsedSeats,
        };
      });
      (window as any).addObservabilityBreadcrumb?.("User order history loaded", "api", {
        orderCount: userOrders.length,
      });
      const firstApproved = userOrders.find((o) => o.status === "APPROVED");
      const unfinishedCheckout = userOrders.find((o) => o.status === "PENDING_UPLOAD");
      const targetRef = (
        urlParams.get("ref") ||
        refInput.value.trim() ||
        unfinishedCheckout?.reference_code ||
        firstApproved?.reference_code ||
        userOrders[0].reference_code
      ).toUpperCase();
      activeExpandedRef = targetRef;
      if (!refInput.value.trim()) {
        refInput.value = targetRef;
      }
      await renderOrdersList(userOrders, activeExpandedRef);
      checkAndScheduleAdaptivePolling();
    } else {
      (window as any).addObservabilityBreadcrumb?.("No orders found for user", "api");
      if (!userOrders.length) {
        emptyState.classList.remove("hidden");
      }
    }
  } catch {
    if (!userOrders.length) {
      emptyState.classList.remove("hidden");
    }
  } finally {
    loadingState.classList.add("hidden");
  }
}

// BUG-011 FIX: Single sequential initialization chain — prevents concurrent mutations of userOrders
$isLoadedStore.subscribe(async (isLoaded) => {
  if (!isLoaded) return;
  const user = $userStore.get();
  const userId = user?.id || $authStore.get()?.userId || (window as any).Clerk?.user?.id;
  const userEmail =
    user?.primaryEmailAddress?.emailAddress ||
    (window as any).Clerk?.user?.primaryEmailAddress?.emailAddress;
  // Step 1: Load full order history
  if (userId) {
    (window as any).setObservabilityUser?.(userId, userEmail);
    await loadUserOrders();
  }
  // Step 2: After history is loaded, expand ref-code from URL if present
  const urlRef = new URLSearchParams(window.location.search).get("ref");
  if (urlRef) {
    (window as any).addObservabilityBreadcrumb?.("Auto-tracking URL reference", "navigation", {
      ref: urlRef,
    });
    refInput.value = urlRef.trim().toUpperCase();
    await trackOrder(urlRef.trim().toUpperCase());
  }
});

// Render recent search chips from localStorage
function renderRecentChips() {
  try {
    const raw = localStorage.getItem("viramayak_recent_orders");
    const parsed = raw ? JSON.parse(raw) : [];
    const recent: string[] = Array.isArray(parsed)
      ? parsed.filter((c) => typeof c === "string" && c.trim().length > 0)
      : [];
    if (recent.length > 0) {
      chipsContainer.innerHTML = recent
        .map(
          (code) => `
            <button type="button" class="chip-btn font-mono text-xs font-bold px-2.5 py-1 rounded-md bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 transition-all cursor-pointer">
              ${escapeHtml(code)}
            </button>
          `,
        )
        .join("");
      recentChips.classList.remove("hidden");

      chipsContainer.querySelectorAll(".chip-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const code = btn.textContent?.trim() || "";
          refInput.value = code;
          trackOrder(code);
        });
      });
    }
  } catch {
    try {
      localStorage.removeItem("viramayak_recent_orders");
    } catch {}
  }
}
renderRecentChips();

// URL query parameter auto-track (?ref=VMKXXXX) — handled by the consolidated $isLoadedStore subscription above
const urlParams = new URLSearchParams(window.location.search);
const initialRef = urlParams.get("ref");
if (initialRef) {
  // Pre-fill the input field immediately for UX (subscription handles actual load)
  refInput.value = initialRef.trim().toUpperCase();
}

lookupForm?.addEventListener("submit", (e) => {
  e.preventDefault();
  const code = refInput.value.trim().toUpperCase();
  if (!code) {
    showToast(
      "Booking Code Required",
      "Please enter your 8-character booking reference code.",
      "warning",
      3500,
    );
    refInput.focus();
    return;
  }
  trackOrder(code);
});

let adaptivePollingInterval: number | null = null;
let isPollingUnderReview = false;
async function refreshPendingOrders() {
  if (document.visibilityState === "hidden" || isPollingUnderReview) return;
  isPollingUnderReview = true;
  try {
    for (const order of userOrders.filter((o) => o.status === "UNDER_REVIEW")) {
      if (order.reference_code) await trackOrder(order.reference_code, true, true);
    }
  } finally { isPollingUnderReview = false; }
}
function checkAndScheduleAdaptivePolling() {
  const hasUnderReview = userOrders.some((o) => o.status === "UNDER_REVIEW");
  if (!hasUnderReview) {
    if (adaptivePollingInterval) {
      window.clearInterval(adaptivePollingInterval);
      adaptivePollingInterval = null;
    }
    return;
  }

  if (!adaptivePollingInterval) {
    adaptivePollingInterval = window.setInterval(refreshPendingOrders, 20000);
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    checkAndScheduleAdaptivePolling();
    void refreshPendingOrders();
  }
});

window.addEventListener("pageshow", (event) => {
  if (event.persisted) void refreshPendingOrders();
});

async function trackOrder(refCode: string, forceRefresh = false, silent = false) {
  const cleanCode = refCode.trim().toUpperCase();
  if (!cleanCode) return;
  const lookupVersion = silent ? activeLookupRequest : ++activeLookupRequest;

  if (!silent) {
    (window as any).addObservabilityBreadcrumb?.("Tracking order status", "action", {
      refCode: cleanCode,
      forceRefresh,
    });
  }

  // Expand an existing card immediately, then always fetch the authoritative status.
  if (!forceRefresh) {
    const existing = userOrders.find(
      (o) => o.reference_code && o.reference_code.toUpperCase() === cleanCode,
    );
    if (existing) {
      activeExpandedRef = cleanCode;
      renderOrdersList(userOrders, activeExpandedRef);
      const card = document.getElementById(`order-card-${cleanCode}`);
      if (card) {
        card.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  }

  if (!silent) {
    loadingState.classList.remove("hidden");
    emptyState.classList.add("hidden");
    btnLookup.setAttribute("disabled", "true");
    showToast(
      "Searching Booking",
      `Checking verification status for ${cleanCode}...`,
      "info",
      2500,
    );
  }

  const requestVersion = (orderStatusRequests.get(cleanCode) || 0) + 1;
  orderStatusRequests.set(cleanCode, requestVersion);
  try {
    const token = await getClerkToken();
    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await apiFetch(
      `${API_BASE}/api/order/status?ref=${encodeURIComponent(cleanCode)}`,
      { headers },
    );
    const data = await res.json().catch(() => null);
    if (orderStatusRequests.get(cleanCode) !== requestVersion ||
        (!silent && activeLookupRequest !== lookupVersion)) return;

    // Handle Phase 2: found:false means unauthenticated or not owner
    if (data && data.found === false) {
      if (!silent) {
        resultContainer.innerHTML = `
            <div class="p-6 rounded-2xl bg-amber-50 border border-amber-200 text-center text-xs">
              <div class="w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center mx-auto mb-1.5"><svg class="w-4 h-4 text-amber-800" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/></svg></div>
              <span class="font-bold text-amber-800 block mb-1">Sign In Required</span>
              <span class="text-amber-700">Please sign in to view your booking status. Only the order owner can access pass details.</span>
            </div>
          `;
        showToast(
          "Sign In Required",
          "Please sign in to view your booking details.",
          "warning",
          4000,
        );
      }
      return;
    }

    if (!res.ok || !data || !data.order) {
      throw new Error(
        data?.error || `We couldn't find your booking. Check the code and try again.`,
      );
    }

    const prevOrder = userOrders.find((o) => o.reference_code === data.order.reference_code);
    const wasUnderReview = prevOrder?.status === "UNDER_REVIEW";

    // Cache tickets
    if (data.tickets) {
      orderTicketsCache[data.order.reference_code] = data.tickets;
    }

    // Merge into userOrders list so all user orders stay visible together
    const existingIndex = userOrders.findIndex((o) => o.reference_code === data.order.reference_code);
    userOrders = existingIndex < 0
      ? [data.order, ...userOrders]
      : userOrders.map((order, index) => index === existingIndex ? data.order : order);
    if (!silent && activeLookupRequest === lookupVersion) activeExpandedRef = data.order.reference_code;
    await renderOrdersList(userOrders, activeExpandedRef);

    if (!silent) {
      showToast(
        "Booking Located",
        `Found booking ${cleanCode} with ${data.order.quantity || 1} pass(es).`,
        "success",
        3500,
      );
    } else if (wasUnderReview && data.order.status === "APPROVED") {
      showToast(
        "Payment Approved!",
        "Your payment has been verified and your passes are issued!",
        "success",
        6000,
      );
    }

    // Refresh adaptive polling state
    checkAndScheduleAdaptivePolling();

    // Save to recent list
    try {
      const recent: string[] = JSON.parse(localStorage.getItem("viramayak_recent_orders") || "[]");
      if (!recent.includes(cleanCode)) {
        recent.unshift(cleanCode);
        localStorage.setItem("viramayak_recent_orders", JSON.stringify(recent.slice(0, 8)));
        renderRecentChips();
      }
    } catch {}
  } catch (err: any) {
    if (orderStatusRequests.get(cleanCode) !== requestVersion) return;
    if (!silent && activeLookupRequest !== lookupVersion) return;
    if (!silent) {
      (window as any).Honeybadger?.notify(err, {
        context: {
          page: "my-tickets",
          action: "trackOrder",
          code: cleanCode,
        },
      });
      resultContainer.innerHTML = `
          <div class="p-6 rounded-2xl bg-red-50 border border-red-200 text-center text-xs">
            <div class="w-8 h-8 rounded-full bg-rose-100 flex items-center justify-center mx-auto mb-1.5"><svg class="w-4 h-4 text-rose-700" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg></div>
            <span class="font-bold text-red-800 block mb-1">Lookup Failed</span>
            <span class="text-red-700">${escapeHtml(userMessage(err, "We couldn't find your booking. Please try again."))}</span>
          </div>
        `;
      showToast(
        "Lookup Failed",
        err.message || "Could not find a booking matching this code.",
        "error",
        4500,
      );
    }
  } finally {
    if (!silent && activeLookupRequest === lookupVersion) {
      loadingState.classList.add("hidden");
      btnLookup.removeAttribute("disabled");
    }
  }
}

function closeReuploadModal() {
  if (reuploadReceipt.submitting) return;
  if (reuploadModal) reuploadModal.classList.add("hidden");
  if (reuploadStatusOverlay) reuploadStatusOverlay.classList.add("hidden");
  if (reuploadStateLoading) reuploadStateLoading.classList.add("hidden");
  if (reuploadStateSuccess) reuploadStateSuccess.classList.add("hidden");
  if (reuploadStateError) reuploadStateError.classList.add("hidden");
  reuploadReceipt.reset();
  if (reuploadFileInput) reuploadFileInput.value = "";
  if (reuploadPreviewBox) reuploadPreviewBox.classList.add("hidden");
  if (reuploadPrompt) reuploadPrompt.classList.remove("hidden");
  if (reuploadError) reuploadError.classList.add("hidden");
  if (reuploadSubmitBtn) {
    reuploadSubmitBtn.disabled = false;
    reuploadSubmitBtn.innerText = receiptSubmitLabel;
  }
  receiptReturnFocus?.focus();
  receiptReturnFocus = null;
}

closeReuploadBtn?.addEventListener("click", closeReuploadModal);
reuploadCancelBtn?.addEventListener("click", closeReuploadModal);
reuploadModal?.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    closeReuploadModal();
  }
  if (event.key !== "Tab") return;
  const controls = Array.from(
    reuploadModal.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([type="hidden"]):not([disabled]), [tabindex="0"]',
    ),
  ).filter((control) => control.getClientRects().length > 0);
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (!first) return;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

reuploadRetryBtn?.addEventListener("click", () => {
  if (reuploadStatusOverlay) reuploadStatusOverlay.classList.add("hidden");
  if (reuploadStateError) reuploadStateError.classList.add("hidden");
  if (reuploadSubmitBtn) {
    reuploadSubmitBtn.disabled = reuploadReceipt.preparing || reuploadReceipt.submitting;
    reuploadSubmitBtn.innerText = receiptSubmitLabel;
  }
});

reuploadDropzone?.addEventListener("click", (event) => {
  if (event.target === reuploadFileInput || reuploadReceipt.submitting) return;
  reuploadFileInput?.click();
});
reuploadFileInput?.addEventListener("click", (event) => {
  event.stopPropagation();
  reuploadFileInput.value = "";
});

reuploadDropzone?.addEventListener("dragover", (e) => {
  e.preventDefault();
  reuploadDropzone.classList.add("border-amber-500", "bg-amber-50/50");
});

reuploadDropzone?.addEventListener("dragleave", (e) => {
  e.preventDefault();
  reuploadDropzone.classList.remove("border-amber-500", "bg-amber-50/50");
});

reuploadDropzone?.addEventListener("drop", async (e) => {
  e.preventDefault();
  reuploadDropzone.classList.remove("border-amber-500", "bg-amber-50/50");
  if (e.dataTransfer?.files?.[0]) {
    await handleReuploadFile(e.dataTransfer.files[0]);
  }
});

reuploadFileInput?.addEventListener("change", async () => {
  if (reuploadFileInput.files?.[0]) {
    await handleReuploadFile(reuploadFileInput.files[0]);
  }
});

async function handleReuploadFile(file: File) {
  if (reuploadReceipt.submitting) return;
  const validation = validateImageFile(file, "Payment Receipt");
  if (!validation.valid) {
    reuploadReceipt.reset();
    reuploadPreviewBox.classList.add("hidden");
    reuploadPrompt.classList.remove("hidden");
    (window as any).addObservabilityBreadcrumb?.("Invalid re-upload image type", "upload", {
      type: file.type,
    });
    if (reuploadError) {
      reuploadError.innerText = validation.error || "Please select an image file (PNG, JPG, WEBP).";
      reuploadError.classList.remove("hidden");
    }
    showToast("Invalid Image", "Please select an image file (PNG, JPG, WEBP).", "warning", 3500);
    return;
  }
  if (reuploadError) reuploadError.classList.add("hidden");
  reuploadPreviewBox.classList.add("hidden");
  reuploadPrompt.classList.remove("hidden");

  try {
    const res = await reuploadReceipt.prepare(file);
    if (!res) return;
    (window as any).addObservabilityBreadcrumb?.("Re-upload slip optimized", "upload", {
      originalKB: Math.round(file.size / 1024),
      compressedKB: Math.round(res.compressedSize / 1024),
    });
    if (reuploadPreviewImg) reuploadPreviewImg.src = res.dataUrl;
    if (reuploadFilename)
      reuploadFilename.innerText = `${file.name} (${Math.round(res.compressedSize / 1024)} KB)`;
    if (reuploadPrompt) reuploadPrompt.classList.add("hidden");
    if (reuploadPreviewBox) reuploadPreviewBox.classList.remove("hidden");
    showToast("Slip Attached", `${file.name} optimized and ready for submission.`, "info", 3000);
  } catch (err: any) {
    (window as any).Honeybadger?.notify(err, {
      context: {
        page: "my-tickets",
        action: "processSlipFile",
        fileName: file?.name,
        fileSize: file?.size,
      },
    });
    (window as any).addObservabilityBreadcrumb?.("Re-upload slip optimization failed", "upload", {
      error: err?.message,
    });
    if (reuploadError) {
      reuploadError.innerText = userMessage(
        err,
        "Could not prepare your photo. Please choose another.",
      );
      reuploadError.classList.remove("hidden");
    }
    showToast(
      "Image Processing Failed",
      err.message || "Could not prepare your photo. Please choose another.",
      "error",
      4000,
    );
  }
}

reuploadForm?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (reuploadReceipt.preparing || reuploadReceipt.submitting) return;
  const orderId = reuploadOrderIdInput.value;
  const orderRef = reuploadOrderRefInput.value;
  const startingOrder = userOrders.find((order) => order.id === orderId);
  if (!orderId || !reuploadReceipt.file) {
    if (reuploadError) {
      reuploadError.innerText = "Please select a bank slip image to upload.";
      reuploadError.classList.remove("hidden");
    }
    showToast("Slip Required", "Please select a bank slip image to upload.", "warning", 3500);
    return;
  }
  const receiptFile = reuploadReceipt.beginSubmission();
  if (!receiptFile) return;
  let uploadSucceeded = false;
  let clerkToken = "";
  const showAcceptedReceipt = () => {
    uploadSucceeded = true;
    reuploadStateLoading?.classList.add("hidden");
    reuploadStateError?.classList.add("hidden");
    reuploadStateSuccess?.classList.remove("hidden");
    showToast(
      "Receipt Submitted",
      `Payment receipt for ${orderRef || "booking"} submitted successfully.`,
      "success",
      4000,
    );
    setTimeout(() => {
      reuploadReceipt.endSubmission();
      closeReuploadModal();
      if (orderRef) trackOrder(orderRef, true);
    }, 1800);
  };

  reuploadSubmitBtn.disabled = true;
  reuploadSubmitBtn.innerText = "Uploading & Processing...";
  if (reuploadError) reuploadError.classList.add("hidden");
  showToast(
    "Uploading Slip",
    "Uploading your payment slip to the verification queue...",
    "info",
    3000,
  );

  // Show in-page rendered status overlay with iterating circle
  if (reuploadStatusOverlay) {
    reuploadStatusOverlay.classList.remove("hidden");
    if (reuploadStateLoading) reuploadStateLoading.classList.remove("hidden");
    if (reuploadStateSuccess) reuploadStateSuccess.classList.add("hidden");
    if (reuploadStateError) reuploadStateError.classList.add("hidden");
  }

  (window as any).addObservabilityBreadcrumb?.("Submitting re-uploaded slip", "upload", {
    refCode: orderRef,
  });

  try {
    const formData = new FormData();
    formData.append("orderId", orderId);
    formData.append("slip", receiptFile, receiptFile.name || "slip.png");

    clerkToken = await getClerkToken();
    if (!clerkToken) throw new Error("Please sign in again to upload your receipt.");
    const uploadHeaders: Record<string, string> = {};
    if (clerkToken) uploadHeaders.Authorization = `Bearer ${clerkToken}`;

    const res = await apiFetch(
      `${API_BASE}/api/order/upload-slip`,
      {
        method: "POST",
        headers: uploadHeaders,
        body: formData,
      },
      75_000,
    );

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Your receipt could not be uploaded. Please try again.`);
    }

    (window as any).addObservabilityBreadcrumb?.("Re-uploaded slip accepted", "upload", {
      refCode: orderRef,
    });

    showAcceptedReceipt();
  } catch (err: any) {
    // A failed response can follow an accepted upload. Resolve the saved order before retrying.
    if (clerkToken && orderRef) {
      try {
        const status = await apiFetch(
          `${API_BASE}/api/order/status?ref=${encodeURIComponent(orderRef)}`,
          { headers: { Authorization: `Bearer ${clerkToken}` } },
        );
        const latest = await status.json().catch(() => null);
        if (status.ok && latest?.order?.id === orderId) {
          const receiptAdvanced = startingOrder?.status === "PENDING_UPLOAD" ||
            (startingOrder && Number(latest.order.verification_attempt) >
              Number(startingOrder.verification_attempt || 1));
          if (receiptAdvanced && ["UNDER_REVIEW", "APPROVED"].includes(latest.order.status)) {
            showAcceptedReceipt();
            return;
          }
          userOrders = [latest.order, ...userOrders.filter((order) => order.id !== orderId)];
          await renderOrdersList(userOrders, orderRef);
        }
      } catch {
        /* Keep the selected photo so a transient status failure can be retried. */
      }
    }
    (window as any).Honeybadger?.notify(err, {
      context: {
        page: "my-tickets",
        action: "uploadResubmittedSlip",
        orderId,
        orderRef,
      },
    });
    // Transition to rendered error state with message
    if (reuploadStateLoading) reuploadStateLoading.classList.add("hidden");
    if (reuploadStateError) reuploadStateError.classList.remove("hidden");
    if (reuploadErrorMsg) {
      reuploadErrorMsg.innerText = userMessage(
        err,
        "Your receipt could not be uploaded. Please try again.",
      );
    }
    showToast(
      "Upload Failed",
      userMessage(err, "Failed to upload payment slip. Please check your connection and retry."),
      "error",
      5000,
    );
  } finally {
    if (!uploadSucceeded) reuploadReceipt.endSubmission();
  }
});

function renderOrderBodyHtml(order: any, tickets: any[] | null): string {
  const { isApproved, isUnderReview, isPendingUpload, isGrace, isRejected, isRevoked } =
    getOrderStatusInfo(order);
  const passSummary = getOrderPassSummary(order);

  // Congratulation notification banner logic:
  // Only display on the initial open of an approved order. Dismiss permanently once viewed or closed.
  const seenCongratKey = `viramayak_seen_congrat_${order.reference_code}`;
  let hasSeenCongrat = false;
  try {
    hasSeenCongrat = localStorage.getItem(seenCongratKey) === "true";
  } catch {
    // Storage restrictions must not prevent customers viewing issued passes.
  }

  let congratBannerHtml = "";
  if (isApproved && !hasSeenCongrat) {
    congratBannerHtml = `
        <div id="congrat-banner-${escapeHtml(order.reference_code)}" class="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200 flex items-start justify-between gap-3 transition-all duration-300">
          <div class="flex items-start gap-3">
            <svg class="w-5 h-5 text-emerald-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
            <div>
              <span class="font-bold block mb-0.5 text-white font-serif">Payment confirmed! Your passes are ready</span>
              Show the QR code below at the event entrance on event day.
            </div>
          </div>
          <button
            type="button"
            class="dismiss-congrat-btn text-emerald-400 hover:text-white font-bold p-1 rounded-md hover:bg-emerald-500/20 cursor-pointer text-base leading-none"
            data-ref="${escapeHtml(order.reference_code)}"
            title="Dismiss notification"
          >
            &times;
          </button>
        </div>
      `;
    // Mark as seen after initial display so subsequent visits or page refreshes don't clutter the view
    try {
      localStorage.setItem(seenCongratKey, "true");
    } catch {}
  }

  let statusNarrativeHtml = "";
  if (isPendingUpload) {
    const expiryText = String(order.expires_at || "");
    const expiry = new Date(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(expiryText)
        ? expiryText.replace(" ", "T") + "Z"
        : expiryText,
    );
    const canResume = Number.isFinite(expiry.getTime()) && expiry.getTime() > Date.now();
    statusNarrativeHtml = `
      <div class="p-5 rounded-2xl bg-sky-500/10 border border-sky-500/30 text-xs text-sky-100 space-y-3">
        <span class="font-bold text-sm text-white font-serif block">Unfinished checkout</span>
        <p>${
          canResume
            ? `Your receipt has not been submitted. If you have already paid, upload your receipt to continue without making another transfer. Your seats are reserved until ${escapeHtml(formatOrderDate(expiry.toISOString()))}.`
            : "This checkout's reservation has expired. If you have already paid, contact support before making another booking or payment."
        }</p>
        ${canResume ? `<button type="button" class="btn-open-reupload px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#d4af37] via-[#f3e5ab] to-[#aa771c] text-black font-bold text-xs" data-order-id="${escapeHtml(order.id)}" data-order-ref="${escapeHtml(order.reference_code)}" data-pending-checkout="true">Continue Receipt Upload &rarr;</button>` : ""}
      </div>`;
  } else if (isUnderReview) {
    statusNarrativeHtml = `
        <div class="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-start gap-3">
          <svg class="w-5 h-5 text-[#e8c56a] shrink-0 animate-pulse" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
          <div>
            <span class="font-bold block mb-0.5 text-white font-serif">Your payment receipt is being checked</span>
            Our team is verifying your payment with the bank. Once confirmed, your entry passes will appear right here.
          </div>
        </div>
      `;
  } else if (isApproved) {
    statusNarrativeHtml = congratBannerHtml;
  } else if (isGrace) {
    statusNarrativeHtml = `
        <div class="p-5 rounded-2xl bg-amber-500/10 border-2 border-amber-500/40 text-xs text-amber-100 space-y-3">
          <div class="flex items-start gap-3">
            <svg class="w-6 h-6 text-amber-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
            <div class="space-y-1">
              <span class="font-bold text-sm text-white font-serif block">Payment Slip Needs Resubmission</span>
              <p class="text-zinc-300 leading-relaxed">
                Reason: <strong class="text-rose-400">${escapeHtml(order.rejection_reason || "Deposit slip illegible or reference missing.")}</strong>
              </p>
              <p class="text-zinc-400 text-[11px]">
                Your reservation is held until <strong class="font-mono text-[#e8c56a]">${order.rejection_grace_until ? new Date(order.rejection_grace_until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "2 hours"}</strong>. Please upload a clear photo of your bank transfer slip to retry verification.
              </p>
            </div>
          </div>
          <div class="pt-1 flex justify-end">
            <button
              type="button"
              class="btn-open-reupload px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#d4af37] via-[#f3e5ab] to-[#aa771c] hover:brightness-110 text-black font-bold font-serif text-xs shadow-md transition-all cursor-pointer flex items-center gap-2"
              data-order-id="${escapeHtml(order.id)}"
              data-order-ref="${escapeHtml(order.reference_code)}"
            >
              <span>Re-upload Corrected Slip &rarr;</span>
            </button>
          </div>
        </div>
      `;
  } else if (isRevoked) {
    const reasonText = order.rejection_reason?.startsWith("REVOKED: ")
      ? order.rejection_reason.replace("REVOKED: ", "")
      : order.rejection_reason || "This booking was cancelled and voided by event administration.";
    statusNarrativeHtml = `
        <div class="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 space-y-2">
          <div class="flex items-start gap-3">
            <svg class="w-5 h-5 text-rose-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636"/></svg>
            <div class="space-y-1">
              <span class="font-bold text-sm text-white font-serif block">Booking Revoked & Passes Voided</span>
              <p class="text-rose-200 leading-relaxed">This reservation has been cancelled by event administration. Any QR code passes issued for this order are void and will be denied at venue entry gates.</p>
              ${reasonText ? `<p class="mt-2 text-zinc-300"><strong class="text-zinc-200">Cancellation Reason:</strong> ${escapeHtml(reasonText)}</p>` : ""}
            </div>
          </div>
        </div>
      `;
  } else if (isRejected) {
    statusNarrativeHtml = `
        <div class="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-start gap-3">
          <svg class="w-5 h-5 text-rose-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
          <div>
            <span class="font-bold block mb-0.5 text-white font-serif">Payment could not be verified</span>
            ${escapeHtml(order.rejection_reason || "We could not find a matching bank deposit. Please contact our support team.")}
          </div>
        </div>
      `;
  }

  let ticketsSectionHtml = "";
  if (isApproved) {
    if (tickets === null) {
      ticketsSectionHtml = `
          <div id="tickets-container-${escapeHtml(order.reference_code)}" class="p-8 text-center bg-black/40 rounded-2xl border border-white/10">
            <div class="w-8 h-8 border-2 border-[#e8c56a] border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
            <span class="text-xs text-zinc-400 font-medium">Loading admission passes...</span>
          </div>
        `;
    } else if (tickets.length > 0) {
      ticketsSectionHtml = `
          <div id="tickets-container-${escapeHtml(order.reference_code)}" class="space-y-5">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-white/10">
              <div>
                <h3 class="text-base sm:text-lg font-extrabold text-white flex items-center gap-2 font-serif">
                  <svg class="w-5 h-5 text-[#e8c56a] inline-block" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 5v2m0 4v2m0 4v2M5 5a2 2 0 00-2 2v3a2 2 0 110 4v3a2 2 0 002 2h14a2 2 0 002-2v-3a2 2 0 110-4V7a2 2 0 00-2-2H5z"/></svg>
                  <span>Official Admission Passes (${tickets.length})</span>
                </h3>
                <p class="text-xs text-zinc-400">Present each pass QR code at the entrance for express entry.</p>
              </div>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  data-pdf-ref="${escapeHtml(order.reference_code)}"
                  class="pdf-download-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#d4af37] via-[#f3e5ab] to-[#aa771c] hover:brightness-110 text-black font-bold font-serif text-xs shadow-xs transition-colors cursor-pointer"
                >
                  <span>Download PDF</span>
                </button>

                <a
                  href="/tickets/print?ref=${encodeURIComponent(order.reference_code)}"
                  target="_blank"
                  data-print-ref="${escapeHtml(order.reference_code)}"
                  class="print-sheet-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold font-serif text-xs border border-white/10 transition-colors"
                >
                  <span>Print Sheet</span>
                </a>
              </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              ${tickets
                .map((t, idx) =>
                  renderWebTicketCardHtml(
                    {
                      id: t.id,
                      ticket_token: t.ticket_token,
                      attendee_name: t.attendee_name || order.attendee_name,
                      category_id: t.category_id,
                      category_name: t.category_name || order.category_name,
                      price: t.price,
                      hmac_signature: t.hmac_signature,
                      is_used: t.is_used,
                      seat_number:
                        t.seat_number || (Array.isArray(order.seats) ? order.seats[idx] : null),
                    },
                    {
                      reference_code: order.reference_code,
                      attendee_name: order.attendee_name,
                      category_name: order.category_name,
                      quantity: order.quantity,
                      amount_due: order.amount_due,
                    },
                    idx,
                    tickets.length,
                  ),
                )
                .join("")}
            </div>
          </div>
        `;
    }
  }

  return `
      <div class="space-y-6">
        <!-- Details Grid -->
        <div class="grid grid-cols-1 sm:grid-cols-${Array.isArray(order.seats) && order.seats.length > 0 ? "4" : "3"} gap-4 text-xs">
          <div class="order-detail-card p-3.5 rounded-xl bg-black/40 border border-white/10">
            <span class="text-zinc-400 block text-[10px] uppercase font-bold">Attendee Name</span>
            <span class="font-bold text-white text-sm">${escapeHtml(order.attendee_name)}</span>
          </div>
          <div class="order-detail-card p-3.5 rounded-xl bg-black/40 border border-white/10">
            <span class="text-zinc-400 block text-[10px] uppercase font-bold">Pass Details</span>
            <span class="font-bold text-white text-sm">${escapeHtml(passSummary)}</span>
          </div>
          ${
            Array.isArray(order.seats) && order.seats.length > 0
              ? `
          <div class="order-detail-card p-3.5 rounded-xl bg-black/40 border border-white/10">
            <span class="${isRevoked ? "text-rose-400" : "text-[#e8c56a]"} block text-[10px] uppercase font-bold">${isRevoked ? "Seats (Released)" : "Auditorium Seats"}</span>
            <span class="font-mono ${isRevoked ? "text-zinc-400 line-through" : "text-[#e8c56a] font-bold"} text-xs">${escapeHtml(order.seats.join(", "))}</span>
          </div>
          `
              : ""
          }
          <div class="order-detail-card p-3.5 rounded-xl bg-black/40 border border-white/10">
            <span class="text-zinc-400 block text-[10px] uppercase font-bold">Total Price</span>
            <span class="font-extrabold text-[#e8c56a] text-sm">LKR ${Number(order.amount_due || 0).toLocaleString()}</span>
          </div>
        </div>

        <!-- Status Narrative Banner -->
        ${statusNarrativeHtml}

        <!-- Issued Tickets -->
        ${ticketsSectionHtml}
      </div>
    `;
}

async function renderOrdersList(orders: any[], expandedRef: string | null) {
  if (!orders || orders.length === 0) {
    resultContainer.innerHTML = "";
    emptyState.classList.remove("hidden");
    return;
  }

  emptyState.classList.add("hidden");

  // Generate collapsible rows for all orders
  const drafts = orders.filter((order) => order.status === "PENDING_UPLOAD");
  const bookings = orders.filter((order) => order.status !== "PENDING_UPLOAD");
  const cardsHtml = [...drafts, ...bookings]
    .map((order, index) => {
      const isExpanded = order.reference_code === expandedRef;
      const { badgeClass, statusLabel, statusIcon } = getOrderStatusInfo(order);
      const passSummary = getOrderPassSummary(order);
      const orderDate = formatOrderDate(order.created_at);
      const cachedTickets = orderTicketsCache[order.reference_code] || null;

      return `
          ${drafts.length && index === 0 ? '<h2 class="text-base font-bold text-white font-serif">Unfinished checkouts</h2><p class="text-xs text-zinc-400">Continue a receipt upload. These checkouts have not been submitted for review.</p>' : ""}
          ${drafts.length && bookings.length && index === drafts.length ? '<h2 class="text-base font-bold text-white font-serif pt-4">Your bookings</h2>' : ""}
          <div class="order-card rounded-2xl dark-glass-card border border-white/10 overflow-hidden shadow-2xl transition-all duration-200" id="order-card-${escapeHtml(order.reference_code)}">
            <!-- Collapsible Row Header -->
            <div
              role="button"
              tabindex="0"
              class="order-header-btn w-full text-left p-4 sm:p-5 flex items-center justify-between gap-3 sm:gap-4 cursor-pointer hover:bg-white/5 transition-colors select-none"
              data-ref="${escapeHtml(order.reference_code)}"
            >
              <div class="flex items-center gap-3 sm:gap-3.5 min-w-0">
                <div class="w-10 h-10 rounded-xl flex items-center justify-center text-base sm:text-lg shrink-0 border ${badgeClass}">
                  ${statusIcon}
                </div>
                <div class="min-w-0">
                  <div class="flex items-center gap-2 flex-wrap">
                    <span class="font-mono font-black text-base sm:text-lg text-white">${escapeHtml(order.reference_code)}</span>
                    <button
                      type="button"
                      class="copy-ref-btn inline-flex items-center gap-1 text-[11px] font-mono font-bold text-zinc-400 hover:text-white bg-white/5 hover:bg-white/10 border border-white/10 px-2 py-0.5 rounded-md transition-all cursor-pointer"
                      data-copy-ref="${escapeHtml(order.reference_code)}"
                      title="Copy booking code"
                    >
                      <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path></svg>
                      <span class="copy-btn-label">Copy</span>
                    </button>
                    ${orderDate ? `<span class="text-[11px] text-zinc-400 font-medium">${escapeHtml(orderDate)}</span>` : ""}
                  </div>
                  <p class="text-xs text-zinc-300 font-medium truncate mt-0.5">${escapeHtml(passSummary)}</p>
                </div>
              </div>

              <div class="flex items-center gap-2.5 sm:gap-3 shrink-0">
                <div class="text-right hidden sm:block">
                  <span class="text-zinc-400 block font-bold text-[10px] uppercase tracking-wider">Total</span>
                  <span class="font-extrabold text-[#e8c56a] text-sm">LKR ${Number(order.amount_due || 0).toLocaleString()}</span>
                </div>
                <span class="px-2.5 sm:px-3 py-1 rounded-full border text-[11px] sm:text-xs font-bold ${badgeClass}">
                  ${statusLabel}
                </span>
                <svg class="chevron-icon w-5 h-5 text-zinc-400 transform transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
                </svg>
              </div>
            </div>

            <!-- Collapsible Order Body -->
            <div id="order-body-${escapeHtml(order.reference_code)}" class="order-body-container ${isExpanded ? "" : "hidden"} border-t border-white/10 p-5 sm:p-7 bg-transparent">
              ${isExpanded ? renderOrderBodyHtml(order, cachedTickets) : ""}
            </div>
          </div>
        `;
    })
    .join("");

  resultContainer.innerHTML = cardsHtml;

  // If an approved order is expanded and tickets haven't been fetched yet, load them
  if (expandedRef) {
    const activeOrder = orders.find((o) => o.reference_code === expandedRef);
    if (activeOrder && activeOrder.status === "APPROVED" && !orderTicketsCache[expandedRef]) {
      loadTicketsForOrder(activeOrder);
    }
  }
}

async function loadTicketsForOrder(order: any) {
  const container = document.getElementById(`tickets-container-${order.reference_code}`);
  try {
    const token = await getClerkToken();
    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await apiFetch(
      `${API_BASE}/api/order/status?ref=${encodeURIComponent(order.reference_code)}`,
      { headers },
    );
    const data = await res.json().catch(() => null);

    if (data && data.tickets) {
      orderTicketsCache[order.reference_code] = data.tickets;
      const bodyContainer = document.getElementById(`order-body-${order.reference_code}`);
      if (bodyContainer) {
        bodyContainer.innerHTML = renderOrderBodyHtml(order, data.tickets);
      }
    } else {
      if (container) {
        container.innerHTML = `
            <div class="p-4 text-center text-xs text-slate-500">
              Passes will appear here once payment verification is complete.
            </div>
          `;
      }
    }
  } catch {
    if (container) {
      container.innerHTML = `
          <div class="p-4 text-center text-xs text-red-600">
            Failed to load passes. Please refresh or try again.
          </div>
        `;
    }
  }
}

// Delegated event listener for all order cards in resultContainer
resultContainer.addEventListener("click", async (e) => {
  const target = e.target as HTMLElement;

  // 1. Copy Booking Reference Button
  const copyBtn = target.closest(".copy-ref-btn") as HTMLButtonElement | null;
  if (copyBtn) {
    e.stopPropagation();
    const code = copyBtn.dataset.copyRef;
    if (code) {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(code);
        } else {
          const ta = document.createElement("textarea");
          ta.value = code;
          document.body.appendChild(ta);
          ta.select();
          (document as any).execCommand?.("copy");
          document.body.removeChild(ta);
        }
        const label = copyBtn.querySelector(".copy-btn-label");
        if (label) label.textContent = "Copied!";
        setTimeout(() => {
          if (label) label.textContent = "Copy";
        }, 1500);
        showToast("Code Copied", `Booking reference ${code} copied to clipboard.`, "success", 3000);
      } catch {
        showToast("Copy Failed", `Please manually copy code: ${code}`, "warning", 3500);
      }
    }
    return;
  }

  // 2. Print Sheet Anchor Click
  const printBtn = target.closest(".print-sheet-btn") as HTMLElement | null;
  if (printBtn) {
    showToast("Print Passes", "Opening printer-ready admission passes in a new tab.", "info", 3000);
    return;
  }

  // 3. Accordion Header Toggle
  const headerBtn = target.closest(".order-header-btn") as HTMLElement | null;
  if (headerBtn) {
    const ref = headerBtn.dataset.ref;
    if (!ref) return;

    const bodyContainer = document.getElementById(`order-body-${ref}`);
    const chevron = headerBtn.querySelector(".chevron-icon");
    const order = userOrders.find((o) => o.reference_code === ref);

    if (bodyContainer && order) {
      const isCurrentlyHidden = bodyContainer.classList.contains("hidden");
      if (isCurrentlyHidden) {
        // Expand this row
        bodyContainer.innerHTML = renderOrderBodyHtml(order, orderTicketsCache[ref] || null);
        bodyContainer.classList.remove("hidden");
        chevron?.classList.add("rotate-180");
        activeExpandedRef = ref;
        refInput.value = ref;

        // If approved and tickets not cached yet, fetch them
        if (order.status === "APPROVED" && !orderTicketsCache[ref]) {
          loadTicketsForOrder(order);
        }
      } else {
        // Collapse this row
        bodyContainer.classList.add("hidden");
        chevron?.classList.remove("rotate-180");
        if (activeExpandedRef === ref) {
          activeExpandedRef = null;
        }
      }
    }
    return;
  }

  // 4. Dismiss Congratulation Banner
  const dismissBtn = target.closest(".dismiss-congrat-btn") as HTMLButtonElement | null;
  if (dismissBtn) {
    const ref = dismissBtn.dataset.ref;
    if (ref) {
      const banner = document.getElementById(`congrat-banner-${ref}`);
      if (banner) {
        banner.style.opacity = "0";
        banner.style.transition = "opacity 0.2s ease";
        setTimeout(() => banner.remove(), 250);
      }
      try {
        localStorage.setItem(`viramayak_seen_congrat_${ref}`, "true");
      } catch {}
    }
    return;
  }

  // 5. Open Re-Upload Modal (Grace Period)
  const reuploadBtn = target.closest(".btn-open-reupload") as HTMLButtonElement | null;
  if (reuploadBtn) {
    if (reuploadReceipt.submitting) return;
    closeReuploadModal();
    const orderId = reuploadBtn.dataset.orderId || "";
    const orderRef = reuploadBtn.dataset.orderRef || "";
    if (reuploadOrderIdInput) reuploadOrderIdInput.value = orderId;
    if (reuploadOrderRefInput) reuploadOrderRefInput.value = orderRef;
    if (reuploadModalRef) reuploadModalRef.innerText = `Ref: ${orderRef}`;
    const pendingCheckout = reuploadBtn.dataset.pendingCheckout === "true";
    receiptSubmitLabel = pendingCheckout ? "Submit Receipt" : "Submit Corrected Slip";
    reuploadModalTitle.innerText = pendingCheckout
      ? "Continue Receipt Upload"
      : "Re-upload Deposit Slip";
    reuploadSubmitBtn.innerText = receiptSubmitLabel;
    receiptReturnFocus = reuploadBtn;
    if (reuploadModal) reuploadModal.classList.remove("hidden");
    reuploadPickBtn.focus();
    return;
  }

  // 6. Download PDF Button
  const pdfBtn = target.closest(".pdf-download-btn") as HTMLButtonElement | null;
  if (pdfBtn) {
    const ref = pdfBtn.dataset.pdfRef;
    if (!ref) return;
    pdfBtn.disabled = true;
    pdfBtn.textContent = "Downloading...";
    showToast(
      "Generating PDF Passes",
      `Preparing official PDF admission passes for ${ref}...`,
      "info",
      3500,
    );

    try {
      const token = await getClerkToken();
      const headers: Record<string, string> = {};
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const pdfRes = await apiFetch(`${API_BASE}/api/tickets/pdf?ref=${encodeURIComponent(ref)}`, {
        headers,
      });
      if (!pdfRes.ok) {
        const errData = await pdfRes.json().catch(() => ({}));
        const errMsg = errData?.error || `Failed to download PDF passes (status ${pdfRes.status}).`;
        (window as any).Honeybadger?.notify(new Error(errMsg), {
          context: {
            page: "my-tickets",
            action: "downloadPdfPasses",
            ref,
            status: pdfRes.status,
          },
        });
        showToast("Download Failed", errMsg, "error", 5000);
        return;
      }
      const blob = await pdfRes.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = `VIRAMAYAK_2026_Tickets_${ref}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
      showToast(
        "Passes Downloaded",
        `Official PDF passes for ${ref} saved to your downloads.`,
        "success",
        4000,
      );
    } catch (err: any) {
      (window as any).Honeybadger?.notify(err, {
        context: {
          page: "my-tickets",
          action: "downloadPdfPasses",
          ref,
        },
      });
      showToast(
        "Download Failed",
        userMessage(err, "Your tickets could not be downloaded. Please try again."),
        "error",
        5000,
      );
    } finally {
      pdfBtn.disabled = false;
      pdfBtn.innerHTML = "<span>Download PDF</span>";
    }
    return;
  }

  // 7. Print Sheet Link (ensure token and email are attached if opening)
  const printLink = target.closest(".print-sheet-btn") as HTMLAnchorElement | null;
  if (printLink) {
    const ref = printLink.dataset.printRef;
    if (ref) {
      e.preventDefault();
      const dest = `/tickets/print?ref=${encodeURIComponent(ref)}`;
      window.open(dest, "_blank", "noopener,noreferrer");
      return;
    }
  }
});

// Keyboard navigation for order-header-btn
resultContainer.addEventListener("keydown", (e) => {
  const target = e.target as HTMLElement;
  if (e.key === "Enter" || e.key === " ") {
    const headerBtn = target.closest(".order-header-btn") as HTMLElement | null;
    if (headerBtn && !target.closest("button") && !target.closest("a")) {
      e.preventDefault();
      headerBtn.click();
    }
  }
});

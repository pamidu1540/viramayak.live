// SPDX-License-Identifier: MPL-2.0
// Session State
let verifierSession = null;
let currentActiveOrder = null;
let lockTimerInterval = null;
let lockSecondsRemaining = 900; // 15-minute lease standard
let allCachedOrders = [];
let filteredOrders = [];
let currentFilter = "all";
let currentStatusFilter = "all";
let currentCategoryFilter = "all";
let searchQuery = "";
let currentPage = 1;
const pageSize = 20;
let totalQueueOrders = 0;
let queueSearchTimer = null;
let queueRefreshRequested = false;
let activityLoadActive = false;
let inspectionOpener = null;

function userMessage(value, fallback) {
    const text = typeof value === "string" ? value : value instanceof Error ? value.message : "";
    const technical = /\b(?:api|ocr|r2|d1|json|payload|database|storage|worker|gateway|schema|sql|hmac|sha256|jwt|csrf|cors|idempotency|mutex|atomic|ledger|lease|leasing|locking|inventory|stack|TypeError|ReferenceError|SyntaxError|AbortError|undefined)\b|\b(?:server|http)\s+(?:error|status)|failed to fetch|fetch failed|is not defined|not configured|configuration|Cloudflare|Zero Trust|Gate [12]|[A-Z][A-Z0-9]*_(?:KEY|SECRET|TOKEN)|request (?:body|key)|request was aborted/i;
    return text && text.length <= 500 && !technical.test(text) ? text : fallback;
}

function orderStatusLabel(status) {
    return ({ APPROVED: "Approved", REJECTED: "Rejected", REJECTED_GRACE: "Awaiting a new receipt", UNDER_REVIEW: "Awaiting review", REVOKED: "Revoked / Voided" })[status] || "View only";
}

async function cockpitFetch(input, init = {}, timeoutMs = 20000) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(new DOMException("Cockpit request timed out", "TimeoutError")), timeoutMs);
    try {
        const response = await window.fetch(input, { ...init, signal: controller.signal });
        if (response.status >= 500) window.Honeybadger?.notify(new Error("Staff request failed"), {
            context: { action: "cockpit_request", status: response.status, path: new URL(input, window.location.origin).pathname }
        });
        return response;
    }
    finally {
        window.clearTimeout(timeout);
    }
}

const dashboardReadFailures = new Set();

async function fetchDashboardRead(url) {
    const options = { credentials: "include" };
    for (let attempt = 0; ; attempt++) {
        try {
            if (navigator.onLine === false) throw new TypeError("Cockpit is offline");
            return await cockpitFetch(url, options);
        } catch (error) {
            if (!(error instanceof TypeError)) throw error;
            if (attempt || navigator.onLine === false) {
                const failure = new Error("Cockpit read could not connect", { cause: error });
                failure.name = "CockpitReadTransportError";
                throw failure;
            }
            await new Promise(resolve => window.setTimeout(resolve, 600));
        }
    }
}

function reportDashboardReadFailure(error, action) {
    if (error.name === "CockpitReadTransportError" || error.name === "TimeoutError") {
        if (navigator.onLine === false || dashboardReadFailures.has(action)) return;
        dashboardReadFailures.add(action);
    }
    window.Honeybadger?.notify(error, { context: { action } });
}

// BUG-002: HTML sanitization utility to prevent XSS
function escapeHtml(str) {
    if (str === null || str === undefined) return "";
    const div = document.createElement("div");
    div.textContent = String(str);
    return div.innerHTML;
}
// Viewport Pan/Zoom State
let zoomLevel = 1.0;
let rotationDeg = 0;
let isPanning = false;
let startX = 0;
let startY = 0;
let currentTranslateX = 0;
let currentTranslateY = 0;
let activeImageTab = "slip";
// Elements
const pinModal = document.getElementById("pin-modal");
const pinForm = document.getElementById("pin-form");
const pinInput = document.getElementById("pin-input");
const pinError = document.getElementById("pin-error");
const pinSubmitBtn = document.getElementById("pin-submit-btn");
const pinZtEmail = document.getElementById("pin-zt-email");
// Profile Header Elements
const verifierAvatarBtn = document.getElementById("verifier-avatar-btn");
const verifierDropdownMenu = document.getElementById("verifier-dropdown-menu");
const headerVerifierName = document.getElementById("header-verifier-name");
const dropdownEmail = document.getElementById("dropdown-email");
const avatarGlyph = document.getElementById("avatar-glyph");
const menuSignOutBtn = document.getElementById("menu-sign-out-btn");
// Dashboard Stats Elements & Clickable Filters
const statPending = document.getElementById("stat-pending");
const statApproved = document.getElementById("stat-approved");
const statRejected = document.getElementById("stat-rejected");
const statGrace = document.getElementById("stat-grace");
const statFilterBtns = document.querySelectorAll(".stat-filter-btn");
const queueHeading = document.getElementById("queue-heading");
const ordersList = document.getElementById("orders-list");
const refreshQueueBtn = document.getElementById("refresh-queue-btn");
const queueLastUpdated = document.getElementById("queue-last-updated");
// Search & Filter & Pagination Elements
const searchInput = document.getElementById("search-input");
const filterChips = document.querySelectorAll(".filter-chip");
const paginationBar = document.getElementById("pagination-bar");
const paginationSummary = document.getElementById("pagination-summary");
const paginationButtons = document.getElementById("pagination-buttons");
const activityFeed = document.getElementById("activity-feed");
const activityCount = document.getElementById("activity-count");
// Inspection Workspace Elements
const inspectionWorkspace = document.getElementById("inspection-workspace");
const closeInspectionBtn = document.getElementById("close-inspection-btn");
const lockCountdownEl = document.getElementById("lock-countdown");
const inspRef = document.getElementById("insp-ref");
const inspAttendee = document.getElementById("insp-attendee");
const inspTier = document.getElementById("insp-tier");
const viewportContainer = document.getElementById("viewport-container");
const viewportImage = document.getElementById("viewport-image");
const imageLoadingSpinner = document.getElementById("image-loading-spinner");
const tabSlip = document.getElementById("tab-slip");
const tabPrevSlip = document.getElementById("tab-prev-slip");
const btnZoomIn = document.getElementById("btn-zoom-in");
const btnZoomOut = document.getElementById("btn-zoom-out");
const btnZoomReset = document.getElementById("btn-zoom-reset");
const btnRotate = document.getElementById("btn-rotate");
const btnDownload = document.getElementById("btn-download");
// Order Details in Right Pane
const detailRefNo = document.getElementById("detail-ref-no");
const detailName = document.getElementById("detail-name");
const detailPhone = document.getElementById("detail-phone");
const detailNic = document.getElementById("detail-nic");
const detailStudentId = document.getElementById("detail-student-id");
const particularStudentRow = document.getElementById("particular-student-row");
const detailTierQty = document.getElementById("detail-tier-qty");
const detailAmount = document.getElementById("detail-amount");
// Re-verification Banner
const reverifyNoticeBanner = document.getElementById("reverify-notice-banner");
const reverifyPreviousReason = document.getElementById("reverify-previous-reason");
// Slip Reference Verification Input
const slipRefInput = document.getElementById("slip-ref-input");
const refMatchBadge = document.getElementById("ref-match-badge");
const verifyExpectedRef = document.getElementById("verify-expected-ref");
const btnUseOcrRef = document.getElementById("btn-use-ocr-ref");
// OCR Visual Cards
const ocrSlipCard = document.getElementById("ocr-slip-card");
const btnRerunOcr = document.getElementById("btn-rerun-ocr");
const ocrBankName = document.getElementById("ocr-bank-name");
const ocrAmount = document.getElementById("ocr-amount");
const ocrAmountMatch = document.getElementById("ocr-amount-match");
const ocrReference = document.getElementById("ocr-reference");
const ocrRefSource = document.getElementById("ocr-ref-source");
const ocrTraceNo = document.getElementById("ocr-trace-no");
const ocrDate = document.getElementById("ocr-date");
const ocrConfidenceBadge = document.getElementById("ocr-confidence-badge");
const ocrImageSummary = document.getElementById("ocr-image-summary");
const ocrWarningBox = document.getElementById("ocr-warning-box");
const verifierNotes = document.getElementById("verifier-notes");
const btnApprove = document.getElementById("btn-approve");
const btnReject = document.getElementById("btn-reject");
const previewEmailBtn = document.getElementById("preview-email-btn");
const previewTicketsBtn = document.getElementById("preview-tickets-btn");
const readonlyNotice = document.getElementById("readonly-inspection-banner");
const readonlyStatusText = document.getElementById("readonly-status-text");
const readonlyReasonText = document.getElementById("readonly-reason-text");
let currentActiveOrderIsReadOnly = false;
// Modals
const approvalModal = document.getElementById("approval-modal");
const cancelApprovalBtn = document.getElementById("cancel-approval-btn");
const confirmApprovalBtn = document.getElementById("confirm-approval-btn");
const modalApprRef = document.getElementById("modal-appr-ref");
const modalApprName = document.getElementById("modal-appr-name");
const modalApprTier = document.getElementById("modal-appr-tier");
const modalApprAmount = document.getElementById("modal-appr-amount");
const modalRejRef = document.getElementById("modal-rej-ref");
const modalRejName = document.getElementById("modal-rej-name");
const rejectModal = document.getElementById("reject-modal");
const closeRejectModalBtn = document.getElementById("close-reject-modal-btn");
const cancelRejectBtn = document.getElementById("cancel-reject-btn");
const confirmRejectBtn = document.getElementById("confirm-reject-btn");
const rejectionPreset = document.getElementById("rejection-reason-preset");
const rejectionCustom = document.getElementById("rejection-custom-reason");
const alertModal = document.getElementById("alert-modal");
const alertIcon = document.getElementById("alert-icon");
const alertTitle = document.getElementById("alert-title");
const alertMessage = document.getElementById("alert-message");
const closeAlertBtn = document.getElementById("close-alert-btn");
const emailPreviewModal = document.getElementById("email-preview-modal");
const closeEmailPreviewBtn = document.getElementById("close-email-preview-btn");
const emailPreviewContainer = document.getElementById("email-preview-container");
const ticketPreviewModal = document.getElementById("ticket-preview-modal");
const closeTicketPreviewBtn = document.getElementById("close-ticket-preview-btn");
const ticketPreviewFrame = document.getElementById("ticket-preview-frame");
const ticketPreviewStatus = document.getElementById("ticket-preview-status");
const ticketPreviewNote = document.getElementById("ticket-preview-note");
const toastContainer = document.getElementById("toast-container");
// 1. In-App Toast Engine
function showToast(message, type = "info") {
    const toast = document.createElement("div");
    toast.className = `p-3.5 rounded-2xl shadow-xl border text-xs font-semibold flex items-center gap-2.5 max-w-sm pointer-events-auto transition-all transform duration-200 translate-y-2 ${type === "success"
        ? "bg-emerald-50 text-emerald-900 border-emerald-200"
        : type === "error"
            ? "bg-rose-50 text-rose-900 border-rose-200"
            : type === "warning"
                ? "bg-amber-50 text-amber-900 border-amber-200"
                : "bg-sky-50 text-sky-900 border-sky-200"}`;
    const icon = type === "success" ? "✓" : type === "error" ? "✕" : type === "warning" ? "⚠️" : "ℹ️";
    toast.innerHTML = `<span class="text-sm font-bold">${icon}</span><span>${escapeHtml(message)}</span>`;
    toastContainer.appendChild(toast);
    setTimeout(() => toast.classList.remove("translate-y-2"), 10);
    setTimeout(() => {
        toast.classList.add("opacity-0", "translate-y-2");
        setTimeout(() => toast.remove(), 300);
    }, 4000);
}
function showAlert(title, message, icon = "⚠️") {
    message = userMessage(message, "We couldn't complete this request. Please try again.");
    alertTitle.innerText = title;
    alertMessage.innerText = message;
    alertIcon.innerText = icon;
    alertModal.classList.remove("hidden");
    closeAlertBtn.focus();
}
closeAlertBtn.addEventListener("click", () => alertModal.classList.add("hidden"));
// 2. Activity Feed Tracker (Prominently shows verifier username, pagination, SLST)
let allActivities = [];
let activityCurrentPage = 1;
const activityPageSize = 10;
let activitySortAsc = false; // false = newest first, true = oldest first

const activityPagination = document.getElementById("activity-pagination");
const activityPageInfo = document.getElementById("activity-page-info");
const activityPageNum = document.getElementById("activity-page-num");
const activityPrevBtn = document.getElementById("activity-prev-btn");
const activityNextBtn = document.getElementById("activity-next-btn");
const activitySortToggle = document.getElementById("activity-sort-toggle");

function formatSlstTime(isoOrSqlString) {
    if (!isoOrSqlString) return "--:--";
    try {
        const utcStr = isoOrSqlString.includes("T") ? isoOrSqlString : isoOrSqlString.replace(" ", "T") + "Z";
        const d = new Date(utcStr);
        if (isNaN(d.getTime())) return isoOrSqlString;
        return new Intl.DateTimeFormat("en-GB", {
            timeZone: "Asia/Colombo",
            year: "numeric",
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: true,
        }).format(d) + " SLST";
    } catch {
        return isoOrSqlString;
    }
}

function renderActivities() {
    const total = allActivities.length;
    if (total === 0) {
        activityCount.innerText = "0 operations";
        activityFeed.innerHTML = `<div class="text-xs text-slate-400 text-center py-3">No verification actions performed yet during this session.</div>`;
        if (activityPagination) activityPagination.classList.add("hidden");
        return;
    }

    activityCount.innerText = `${total} ${total === 1 ? 'operation' : 'operations'}`;
    const totalPages = Math.ceil(total / activityPageSize);
    if (activityCurrentPage > totalPages) activityCurrentPage = totalPages;
    if (activityCurrentPage < 1) activityCurrentPage = 1;

    const startIdx = (activityCurrentPage - 1) * activityPageSize;
    const endIdx = Math.min(startIdx + activityPageSize, total);
    const pageItems = allActivities.slice(startIdx, endIdx);

    activityFeed.innerHTML = pageItems
        .map((act) => {
            let badgeClass = "text-slate-600 bg-slate-100 border-slate-200";
            let prefix = "System";
            if (act.actorType === "verifier") {
                badgeClass = "text-emerald-800 bg-emerald-50 border-emerald-200";
                prefix = "Verifier";
            } else if (act.actorType === "attendee") {
                badgeClass = "text-sky-800 bg-sky-50 border-sky-200";
                prefix = "Attendee";
            } else {
                badgeClass = "text-amber-800 bg-amber-50 border-amber-200";
                prefix = "System";
            }

            return `
                <div class="text-xs text-slate-700 py-2.5 border-b border-[#E8E1D7] last:border-none flex items-center justify-between flex-wrap gap-2">
                    <div class="flex items-center gap-2 flex-wrap">
                        <span class="font-mono text-[11px] text-slate-600 font-semibold bg-slate-100 px-2 py-0.5 rounded border border-slate-200">${escapeHtml(act.timeStr)}</span>
                        <span class="font-medium text-slate-900">${escapeHtml(act.note)}</span>
                    </div>
                    <span class="text-[10px] ${badgeClass} px-2 py-0.5 rounded-full border font-semibold">${prefix}: ${escapeHtml(act.actorName)}</span>
                </div>
            `;
        })
        .join("");

    if (activityPagination) {
        activityPagination.classList.remove("hidden");
        activityPageInfo.innerText = `Showing ${startIdx + 1}-${endIdx} of ${total} entries`;
        activityPageNum.innerText = `${activityCurrentPage} / ${totalPages}`;
        activityPrevBtn.disabled = activityCurrentPage <= 1;
        activityNextBtn.disabled = activityCurrentPage >= totalPages;
    }
}

if (activityPrevBtn) {
    activityPrevBtn.addEventListener("click", () => {
        if (activityCurrentPage > 1) {
            activityCurrentPage--;
            renderActivities();
        }
    });
}

if (activityNextBtn) {
    activityNextBtn.addEventListener("click", () => {
        const totalPages = Math.ceil(allActivities.length / activityPageSize);
        if (activityCurrentPage < totalPages) {
            activityCurrentPage++;
            renderActivities();
        }
    });
}

if (activitySortToggle) {
    activitySortToggle.addEventListener("click", () => {
        activitySortAsc = !activitySortAsc;
        activitySortToggle.innerText = activitySortAsc ? "Sort: Oldest First" : "Sort: Newest First";
        allActivities.reverse();
        activityCurrentPage = 1;
        renderActivities();
    });
}

function addActivityLog(text, verifierName) {
    const verifier = verifierName || verifierSession?.name || "Verifier";
    const nowIso = new Date().toISOString();
    const newEntry = {
        timeStr: formatSlstTime(nowIso),
        timestamp: Date.now(),
        note: text,
        actorType: "verifier",
        actorName: verifier,
    };
    if (activitySortAsc) {
        allActivities.push(newEntry);
    } else {
        allActivities.unshift(newEntry);
    }
    renderActivities();
}

async function loadRecentActivities() {
    if (!verifierSession || activityLoadActive) return;
    activityLoadActive = true;
    try {
        const sortParam = activitySortAsc ? "asc" : "desc";
        const res = await fetchDashboardRead(`/api/admin/orders/activity?sort=${sortParam}`);
        if (!res.ok) return;
        const data = await res.json();
        if (Array.isArray(data.activities)) {
            allActivities = data.activities.map((act) => {
                let note = act.event_type;
                let actorType = "system";
                let actorName = "Automated Engine";
                try {
                    const p = JSON.parse(act.payload);
                    const ref = p.reference_code || p.referenceCode || act.reference_code || p.orderId || act.order_id || "";
                    const attendee = (p.attendeeName && p.attendeeName !== "Unknown" ? p.attendeeName : "") || (act.attendee_name && act.attendee_name !== "Unknown" ? act.attendee_name : "");

                    if (p.verifier) {
                        actorType = "verifier";
                        actorName = p.verifier;
                    } else if (attendee) {
                        actorType = "attendee";
                        actorName = attendee;
                    } else {
                        actorType = "system";
                        actorName = "Security Guard";
                    }

                    switch (act.event_type) {
                        case "ORDER_APPROVED":
                            note = `Approved Order ${ref}: ${p.passDetails || "Passes issued"}`;
                            break;
                        case "ORDER_REVOKED": {
                            const revRef = p.reference_code || p.referenceCode || act.reference_code || ref;
                            note = `Revoked Order ${revRef}: ${p.reason || "Passes voided & seats returned to inventory"}`;
                            actorType = "verifier";
                            actorName = p.operator || "Admin Operator";
                            break;
                        }
                        case "ORDER_REJECTED":
                            note = `Rejected Order ${ref}: ${userMessage(p.decisionNotes, "Time allowed to upload a new receipt")}`;
                            break;
                        case "INSPECTION_LOCKED":
                            note = `Started reviewing Order ${ref}`;
                            break;
                        case "INSPECTION_RELEASED":
                            note = `Finished reviewing Order ${ref}`;
                            break;
                        case "ORDER_RESERVED":
                            note = `Reserved passes for ${ref} (${p.passDetails || ""})`;
                            actorType = "attendee";
                            actorName = attendee || "Customer";
                            break;
                        case "SLIP_SUBMITTED":
                            note = `Initial deposit slip uploaded for ${ref}`;
                            actorType = "attendee";
                            actorName = attendee || "Customer";
                            break;
                        case "SLIP_REUPLOAD":
                            note = `Replacement slip re-uploaded for ${ref}`;
                            actorType = "attendee";
                            actorName = attendee || "Customer";
                            break;
                        case "UPLOAD_FAILED":
                            note = `Upload rejected for ${ref}: ${p.decisionNotes || p.passDetails || "Invalid order state"}`;
                            actorType = "system";
                            actorName = "Upload Validator";
                            break;
                        case "ORDER_EXPIRED":
                            note = `Order Expired: ${ref} (15-min unpaid window, seats reclaimed)`;
                            actorType = "system";
                            actorName = "Booking service";
                            break;
                        default:
                            note = `${act.event_type}: ${ref} (${p.decisionNotes || p.passDetails || "Logged"})`;
                    }
                } catch {
                    note = `${act.event_type} on ${act.order_id}`;
                }
                return {
                    timeStr: formatSlstTime(act.created_at),
                    timestamp: act.created_at ? new Date(act.created_at.replace(" ", "T") + "Z").getTime() : 0,
                    note: note,
                    actorType: actorType,
                    actorName: actorName,
                };
            });
            activityCurrentPage = 1;
            renderActivities();
            dashboardReadFailures.delete("cockpit_load_activity");
        }
    } catch (error) {
        reportDashboardReadFailure(error, "cockpit_load_activity");
    }
    finally {
        activityLoadActive = false;
    }
}
// 3. Profile Avatar & Session
verifierAvatarBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    verifierDropdownMenu.classList.toggle("hidden");
});
window.addEventListener("click", () => verifierDropdownMenu.classList.add("hidden"));
let verifierIdentity = "";
async function endVerifierSession() {
    stopQueuePolling();
    verifierSession = null;
    verifierDropdownMenu.classList.add("hidden");
    try {
        await cockpitFetch("/api/admin/auth/logout", { method: "POST", credentials: "include" });
    } catch {
        // Reload into the locked screen even when logout cannot reach the Worker.
    } finally {
        window.location.reload();
    }
}
menuSignOutBtn.addEventListener("click", endVerifierSession);

// BUG-022 FIX: 30-minute inactivity auto-lockout
let _inactivityTimer = null;
function resetInactivityTimer() {
    clearTimeout(_inactivityTimer);
    _inactivityTimer = setTimeout(() => {
        // Auto-lockout after 30 minutes of inactivity
        endVerifierSession();
    }, 30 * 60 * 1000);
}
['click', 'keydown', 'mousemove', 'touchstart'].forEach(evt =>
    document.addEventListener(evt, resetInactivityTimer, { passive: true })
);

async function checkSession() {
    try {
        const res = await cockpitFetch("/api/admin/auth/session", { credentials: "include" });
        if (!res.ok) {
            showGateError("We couldn't confirm your sign-in. Please try again.");
            return;
        }
        const data = await res.json();
        verifierIdentity = data.zeroTrustEmail || "Authorized Verifier";
        if (pinZtEmail)
            pinZtEmail.innerText = verifierIdentity;
        // Check Gate 1
        if (!data.gate1Passed) {
            showGateError("Sign in with an authorized staff account.");
            return;
        }
        // Check Gate 2
        if (data.gate2Passed) {
            unlockSession(verifierIdentity);
        }
        else {
            pinModal.style.display = "flex";
            pinModal.classList.remove("hidden");
            pinModal.classList.add("flex");
            pinInput.focus();
        }
    }
    catch (err) {
        console.error("Session check error:", err);
        pinModal.classList.remove("hidden");
    }
}
function showGateError(msg) {
    pinError.innerText = userMessage(msg, "We couldn't sign you in. Please try again.");
    pinError.classList.remove("hidden");
    pinModal.style.display = "flex";
    pinModal.classList.remove("hidden");
    pinModal.classList.add("flex");
    if (pinSubmitBtn)
        pinSubmitBtn.disabled = true;
}
function unlockSession(email) {
    verifierSession = { email, name: email };
    pinError.classList.add("hidden");
    pinModal.style.display = "none";
    pinModal.classList.remove("flex");
    pinModal.classList.add("hidden");
    const displayName = email.includes("@") ? email.split("@")[0] : email;
    headerVerifierName.innerText = displayName;
    dropdownEmail.innerText = email;
    avatarGlyph.innerText = (displayName[0] || "P").toUpperCase();
    // BUG-008: History API — create dashboard guard state ahead of Cloudflare Access OTP
    history.replaceState({ app: "cockpit", view: "dashboard" }, document.title, window.location.pathname);
    history.pushState({ app: "cockpit", view: "dashboard" }, document.title, window.location.pathname);
    loadPendingQueue();
    loadRecentActivities();
    // BUG-022 FIX: Start inactivity timer on successful login
    resetInactivityTimer();
    startQueuePolling();
}
pinForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pin = pinInput.value.trim();
    if (pin.length !== 6) {
        pinError.innerText = "PIN must be exactly 6 digits.";
        pinError.classList.remove("hidden");
        return;
    }
    if (pinSubmitBtn)
        pinSubmitBtn.disabled = true;
    pinError.classList.add("hidden");
    try {
        const res = await cockpitFetch("/api/admin/auth/verify-pin", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ pin }),
        });
        const data = await res.json();
        if (!res.ok) {
            pinError.innerText = userMessage(data.error, "Could not sign in. Check your PIN and try again.");
            pinError.classList.remove("hidden");
            return;
        }
        const sessionRes = await cockpitFetch("/api/admin/auth/session", { credentials: "include" });
        const sessionData = await sessionRes.json().catch(() => ({}));
        if (!sessionRes.ok || !sessionData.fullyUnlocked) {
            pinError.innerText = "Your sign-in couldn't be saved. Allow cookies for this site and try again.";
            pinError.classList.remove("hidden");
            return;
        }
        pinInput.value = "";
        unlockSession(data.email || verifierIdentity);
    }
    catch (err) {
        window.Honeybadger?.notify(err, {
            context: {
                action: "cockpit_pin_verify_network_error",
            }
        });
        pinError.innerText = "Couldn't connect. Please try again.";
        pinError.classList.remove("hidden");
    }
    finally {
        if (pinSubmitBtn)
            pinSubmitBtn.disabled = false;
    }
});
// 4. Fetch Queue & Real-Time Dashboard Updates
let queuePollingInterval = null;
let pendingQueueLoadActive = false;
function startQueuePolling() {
    stopQueuePolling();
    queuePollingInterval = setInterval(refreshDashboardReads, 15000);
}
function refreshDashboardReads() {
    if (!verifierSession || document.visibilityState === "hidden" || currentActiveOrder || navigator.onLine === false) return;
    if (!pendingQueueLoadActive) void loadPendingQueue(true);
    void loadRecentActivities();
}
window.addEventListener("online", refreshDashboardReads);
function stopQueuePolling() {
    if (queuePollingInterval) {
        clearInterval(queuePollingInterval);
        queuePollingInterval = null;
    }
}

async function loadPendingQueue(silent = false) {
    if (!verifierSession)
        return false;
    if (pendingQueueLoadActive) {
        queueRefreshRequested = true;
        return false;
    }
    pendingQueueLoadActive = true;
    refreshQueueBtn.disabled = true;
    refreshQueueBtn.setAttribute("aria-busy", "true");
    ordersList.setAttribute("aria-busy", "true");
    if (queueLastUpdated && !silent) queueLastUpdated.innerText = "Refreshing queue…";
    if (!silent && allCachedOrders.length === 0) {
        ordersList.innerHTML = `<div class="p-8 text-center text-slate-400 bg-white rounded-2xl border border-[#E8E1D7]">Refreshing orders...</div>`;
    }
    try {
        const queueParams = new URLSearchParams({
            status: currentStatusFilter,
            category: currentCategoryFilter,
            search: searchQuery.trim(),
            page: String(currentPage),
            pageSize: String(pageSize),
        });
        const res = await fetchDashboardRead(`/api/admin/orders/pending?${queueParams}`);
        if (res.status === 401 || res.status === 403) {
            verifierSession = null;
            queueRefreshRequested = false;
            if (queuePollingInterval) {
                window.clearInterval(queuePollingInterval);
                queuePollingInterval = null;
            }
            let session = null;
            try {
                const sessionRes = await cockpitFetch("/api/admin/auth/session", { credentials: "include" });
                if (sessionRes.ok) session = await sessionRes.json();
            } catch {}
            if (!session?.gate1Passed) {
                showGateError("Sign in with an authorized staff account.");
            } else if (!session?.gate2Passed) {
                pinError.innerText = "Please enter your PIN again to continue.";
                pinError.classList.remove("hidden");
                if (pinSubmitBtn) pinSubmitBtn.disabled = false;
                pinModal.style.display = "flex";
                pinModal.classList.remove("hidden");
                pinModal.classList.add("flex");
                pinInput.focus();
            } else {
                showGateError("You do not have permission to review orders. Ask an administrator to check your staff permissions.");
            }
            return false;
        }
        if (!res.ok) {
            if (queueLastUpdated) {
                queueLastUpdated.innerText = allCachedOrders.length
                    ? "Refresh failed · showing last results"
                    : "Queue unavailable · try refreshing";
                queueLastUpdated.className = "text-[11px] text-rose-700";
            }
            if (!silent && allCachedOrders.length === 0) {
                ordersList.innerHTML = `<div class="p-6 text-center text-rose-700 bg-rose-50 rounded-2xl border border-rose-200">Failed to load queue (${res.status}).</div>`;
            }
            return false;
        }
        const data = await res.json();
        if (!Array.isArray(data.orders)) throw new Error("Invalid cockpit queue response");
        const { orders = [], stats = {} } = data;
        // Real-time Dashboard DOM Updates (Totals without 'today' restrictions)
        statPending.innerText = stats.pending ?? 0;
        statApproved.innerText = stats.approved ?? 0;
        statRejected.innerText = stats.rejected ?? 0;
        statGrace.innerText = stats.grace ?? 0;
        allCachedOrders = orders;
        filteredOrders = orders;
        totalQueueOrders = Number(data.total) || 0;
        renderCurrentPage();
        dashboardReadFailures.delete("cockpit_load_pending_queue");
        if (queueLastUpdated) {
            const updatedAt = new Date();
            queueLastUpdated.innerText = `Updated ${updatedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
            queueLastUpdated.title = updatedAt.toLocaleString();
            queueLastUpdated.className = "text-[11px] text-emerald-700";
        }
        return true;
    }
    catch (err) {
        reportDashboardReadFailure(err, "cockpit_load_pending_queue");
        if (!silent && allCachedOrders.length === 0) {
            ordersList.innerHTML = `<div class="p-6 text-center text-rose-700">Could not load orders. Please try again.</div>`;
        }
        if (queueLastUpdated) {
            queueLastUpdated.innerText = allCachedOrders.length
                ? "Connection issue · showing last results"
                : "Could not connect · try refreshing";
            queueLastUpdated.className = "text-[11px] text-rose-700";
        }
        return false;
    }
    finally {
        pendingQueueLoadActive = false;
        refreshQueueBtn.disabled = false;
        refreshQueueBtn.setAttribute("aria-busy", "false");
        ordersList.setAttribute("aria-busy", "false");
        if (queueRefreshRequested) {
            queueRefreshRequested = false;
            window.setTimeout(() => loadPendingQueue(true), 0);
        }
    }
}
// Interactive Stat Filter Cards
statFilterBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
        const filter = btn.dataset.statFilter;
        statFilterBtns.forEach((b) => {
            b.setAttribute("aria-pressed", String(b === btn));
            b.classList.remove("border-2", "border-amber-400", "border-emerald-400", "border-rose-400", "border-sky-400");
            b.classList.add("border-[#E8E1D7]");
        });
        btn.classList.remove("border-[#E8E1D7]");
        btn.classList.add("border-2");
        if (filter === "UNDER_REVIEW") {
            btn.classList.add("border-amber-400");
            currentStatusFilter = "pending";
            currentFilter = "pending";
            queueHeading.innerText = "Awaiting Review Queue";
        }
        else if (filter === "APPROVED") {
            btn.classList.add("border-emerald-400");
            currentStatusFilter = "approved";
            currentFilter = "approved";
            queueHeading.innerText = "Approved Tickets & Orders";
        }
        else if (filter === "REJECTED") {
            btn.classList.add("border-rose-400");
            currentStatusFilter = "rejected";
            currentFilter = "rejected";
            queueHeading.innerText = "Rejected Submissions";
        }
        else if (filter === "GRACE") {
            btn.classList.add("border-sky-400");
            currentStatusFilter = "grace";
            queueHeading.innerText = "Awaiting a New Receipt";
        }
        // Reset category filter when using status filter
        currentCategoryFilter = "all";
        filterChips.forEach((c) => {
            c.setAttribute("aria-pressed", String(c.dataset.filter === "all"));
            c.className = "filter-chip px-3 py-1 rounded-full bg-[#FAF8F5] hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer text-xs border border-[#E8E1D7]";
        });
        const allChip = document.querySelector('.filter-chip[data-filter="all"]');
        if (allChip) {
            allChip.className = "filter-chip active px-3 py-1 rounded-full bg-slate-900 text-white font-semibold cursor-pointer text-xs";
        }
        applyFiltersAndRender();
    });
});
refreshQueueBtn.addEventListener("click", async () => {
    await loadPendingQueue();
});
// 5. Search & Filter & Pagination Logic
filterChips.forEach((chip) => {
    chip.addEventListener("click", () => {
    filterChips.forEach((c) => {
            c.setAttribute("aria-pressed", String(c === chip));
            c.className = "filter-chip px-3 py-1 rounded-full bg-[#FAF8F5] hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer text-xs border border-[#E8E1D7]";
        });
        chip.className = "filter-chip active px-3 py-1 rounded-full bg-slate-900 text-white font-semibold cursor-pointer text-xs";
        const selectedFilter = chip.dataset.filter || "all";
        if (selectedFilter === "grace") {
            currentStatusFilter = "grace";
            currentCategoryFilter = "all";
            queueHeading.innerText = "Awaiting a New Receipt";
        } else if (selectedFilter === "revoked") {
            currentStatusFilter = "revoked";
            currentCategoryFilter = "all";
            queueHeading.innerText = "Revoked & Voided Passes";
        } else {
            currentCategoryFilter = selectedFilter;
            if (currentStatusFilter === "grace" || currentStatusFilter === "revoked") currentStatusFilter = "all";
        }
        applyFiltersAndRender();
    });
});
function applyFiltersAndRender() {
    currentPage = 1;
    loadPendingQueue();
}
searchInput.addEventListener("input", (e) => {
    searchQuery = e.target.value;
    clearTimeout(queueSearchTimer);
    queueSearchTimer = setTimeout(() => applyFiltersAndRender(), 250);
});


function renderCurrentPage() {
    if (totalQueueOrders === 0 || filteredOrders.length === 0) {
        ordersList.innerHTML = `
        <div class="p-12 text-center text-slate-500 bg-white rounded-2xl border border-[#E8E1D7]">
          <div class="text-3xl mb-2">🎉</div>
          <div class="font-bold text-slate-900">No submissions matching criteria</div>
          <div class="text-xs text-slate-500 mt-1">All filtered submissions verified or queue empty.</div>
        </div>
      `;
        paginationBar.classList.add("hidden");
        return;
    }
    const totalOrders = totalQueueOrders;
    const totalPages = Math.max(1, Math.ceil(totalOrders / pageSize));
    if (currentPage > totalPages) {
        currentPage = totalPages;
        loadPendingQueue(true);
        return;
    }
    const startIdx = (currentPage - 1) * pageSize;
    const endIdx = Math.min(startIdx + filteredOrders.length, totalOrders);
    const pageOrders = filteredOrders;
    ordersList.innerHTML = pageOrders.map((o) => {
        const isLockedByOther = o.is_locked && o.locked_by_verifier_id !== verifierSession?.name;
        const isApproved = o.status === "APPROVED";
        const isRevoked = o.status === "REVOKED";
        const isRejected = o.status.startsWith("REJECT") && o.status !== "REJECTED_GRACE";
        const isGrace = o.status === "REJECTED_GRACE";
        const canReview = o.status === "UNDER_REVIEW" && o.reviewable !== false && Boolean(o.slip_r2_key || o.slip_url);
        const isReverify = Boolean(o.status !== "APPROVED" && o.status !== "REVOKED" && o.verification_attempt && o.verification_attempt > 1) && Boolean(o.previous_slip_r2_key);
        // Itemized badge
        let tierBadge = `${escapeHtml(o.category_name || "Pass")} &times; ${escapeHtml(String(o.quantity))}`;
        try {
            if (o.items_json) {
                const parsed = JSON.parse(o.items_json);
                if (Array.isArray(parsed) && parsed.length > 0) {
                    tierBadge = parsed.map((it) => `${escapeHtml(it.name || it.categoryId || 'Pass')} &times; ${escapeHtml(String(it.quantity))}`).join(", ");
                }
            }
        }
        catch { }
        return `
        <div class="p-4 sm:p-5 rounded-2xl bg-white border border-[#E8E1D7] shadow-xs hover:border-sky-300 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div class="space-y-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2.5 py-0.5 rounded-lg text-xs font-mono font-bold bg-sky-50 text-sky-900 border border-sky-200">${escapeHtml(o.reference_code)}</span>
              <span class="text-xs font-semibold text-slate-800">${tierBadge}</span>
              ${isApproved ? `<span class="text-[11px] px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold border border-emerald-300">✓ Approved</span>` : ""}
              ${isRevoked ? `<span class="text-[11px] px-2 py-0.5 rounded bg-rose-100 text-rose-900 font-bold border border-rose-300">🚫 Revoked / Voided</span>` : ""}
              ${isRejected ? `<span class="text-[11px] px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-bold border border-rose-300">✕ Rejected</span>` : ""}
              ${isGrace ? `<span class="text-[11px] px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-bold border border-amber-300">⏳ Awaiting a new receipt</span>` : ""}
              ${isReverify ? `<span class="text-[11px] px-2 py-0.5 rounded bg-purple-100 text-purple-900 font-bold border border-purple-300">🔄 Second Verification</span>` : ""}
              ${isLockedByOther ? `
                <span class="text-[11px] px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 font-medium">
                  Being reviewed by ${escapeHtml(o.locked_by_verifier_name || "Another Verifier")}
                </span>
              ` : ""}
            </div>
            <div class="text-sm font-bold text-slate-900">${escapeHtml(o.attendee_name)}</div>
            <div class="text-xs text-slate-500">
              Phone: ${escapeHtml(o.attendee_phone)} &bull; Total: <span class="font-bold text-emerald-700">LKR ${(o.amount_due || 0).toLocaleString()}</span> &bull; Submitted: ${(() => {
                const s = (o.created_at || "").replace(" ", "T") + ((o.created_at || "").includes("Z") ? "" : "Z");
                const d = new Date(s);
                return !isNaN(d.getTime()) ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : "--:--";
              })()}
            </div>
          </div>

          <div class="flex items-center gap-2">
            ${isLockedByOther ? `
              <button disabled class="px-4 py-2 rounded-xl bg-slate-100 text-slate-400 text-xs font-bold cursor-not-allowed">
                Under Review
              </button>
            ` : isApproved ? `
              <button data-action="inspect" data-order-id="${escapeHtml(o.id)}" class="inspect-btn px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer flex items-center gap-1">
                <span>✓</span> View Passes &rarr;
              </button>
            ` : isRevoked ? `
              <button data-action="inspect" data-order-id="${escapeHtml(o.id)}" class="inspect-btn px-4 py-2 rounded-xl bg-rose-800 hover:bg-rose-900 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer flex items-center gap-1">
                <span>🚫</span> View Revoked &rarr;
              </button>
            ` : isRejected ? `
              <button data-action="inspect" data-order-id="${escapeHtml(o.id)}" class="inspect-btn px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer flex items-center gap-1">
                <span>✕</span> View Rejection &rarr;
              </button>
            ` : isGrace ? `
              <button data-action="inspect" data-order-id="${escapeHtml(o.id)}" class="inspect-btn px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold cursor-pointer">
                View Receipt &rarr;
              </button>
            ` : canReview ? `
              <button data-action="inspect" data-order-id="${escapeHtml(o.id)}" class="inspect-btn px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer flex items-center gap-1">
                <span>🔍</span> Inspect &amp; Verify &rarr;
              </button>
            ` : ""}
          </div>
        </div>
      `;
    }).join("");
    // Pagination bar
    paginationSummary.innerText = `Showing ${startIdx + 1}–${endIdx} of ${totalOrders} orders`;
    paginationButtons.innerHTML = "";
    if (totalPages > 1) {
        paginationBar.classList.remove("hidden");
        // Prev Button
        const prevBtn = document.createElement("button");
        prevBtn.className = `px-2.5 py-1 rounded-lg border border-[#E8E1D7] text-xs font-bold ${currentPage > 1 ? 'hover:bg-slate-50 text-slate-700 cursor-pointer' : 'text-slate-300 cursor-not-allowed'}`;
        prevBtn.innerText = "← Prev";
        prevBtn.disabled = currentPage === 1;
        prevBtn.onclick = () => {
            if (currentPage > 1) {
                currentPage--;
                loadPendingQueue(true);
            }
        };
        paginationButtons.appendChild(prevBtn);
        // Page numbers
        const firstPage = Math.max(1, currentPage - 2);
        const lastPage = Math.min(totalPages, currentPage + 2);
        for (let p = firstPage; p <= lastPage; p++) {
            const pageBtn = document.createElement("button");
            pageBtn.className = `w-7 h-7 rounded-lg text-xs font-bold ${p === currentPage ? 'bg-slate-900 text-white' : 'border border-[#E8E1D7] hover:bg-slate-50 text-slate-700 cursor-pointer'}`;
            pageBtn.innerText = p.toString();
            pageBtn.onclick = () => {
                currentPage = p;
                loadPendingQueue(true);
            };
            paginationButtons.appendChild(pageBtn);
        }
        // Next Button
        const nextBtn = document.createElement("button");
        nextBtn.className = `px-2.5 py-1 rounded-lg border border-[#E8E1D7] text-xs font-bold ${currentPage < totalPages ? 'hover:bg-slate-50 text-slate-700 cursor-pointer' : 'text-slate-300 cursor-not-allowed'}`;
        nextBtn.innerText = "Next →";
        nextBtn.disabled = currentPage === totalPages;
        nextBtn.onclick = () => {
            if (currentPage < totalPages) {
                currentPage++;
                loadPendingQueue(true);
            }
        };
        paginationButtons.appendChild(nextBtn);
    }
    else {
        paginationBar.classList.add("hidden");
    }
}
// Event delegation for queue inspection buttons
ordersList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action='inspect']");
    if (btn && btn.dataset.orderId) {
        window.startInspection(btn.dataset.orderId);
    }
});
// 6. Concurrency Lock & Split-Screen Inspection
let isAcquiringLock = false;
window.startInspection = async (orderId) => {
    if (!verifierSession || isAcquiringLock)
        return;
    inspectionOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    isAcquiringLock = true;
    // Release previous order's lock if switching without closing
    if (currentActiveOrder && currentActiveOrder.id !== orderId) {
        await closeInspection(true);
    }
    try {
        const res = await cockpitFetch("/api/admin/orders/lock", {
            method: "POST",
            credentials: "include",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                orderId,
                verifierId: verifierSession.name,
                verifierName: verifierSession.name,
            }),
        });
        const data = await res.json().catch(() => ({ error: `We couldn't complete this request. Please try again.` }));
        if (!res.ok) {
            if (data.refreshQueue || data.code === "ORDER_NOT_REVIEWABLE" || res.status === 423 || res.status === 404) {
                allCachedOrders = allCachedOrders.filter((order) => order.id !== orderId);
                await loadPendingQueue();
                return;
            }
            showAlert("Review unavailable", data.error || "Could not open this review. Please try again.");
            await loadPendingQueue();
            return;
        }
        const isReadOnly = Boolean(data.readOnly);
        const cached = allCachedOrders.find((o) => o.id === orderId);
        const rawOrder = data.order || cached;
        if (!rawOrder) {
            showAlert("Order Not Found", "Order details missing. Refreshing queue.");
            loadPendingQueue();
            return;
        }
        const order = {
            ...cached,
            ...rawOrder,
            slip_url: rawOrder.slip_url || (rawOrder.slip_r2_key ? `/api/admin/orders/slip?key=${encodeURIComponent(rawOrder.slip_r2_key)}` : null),
            previous_slip_url: rawOrder.previous_slip_url || (rawOrder.previous_slip_r2_key ? `/api/admin/orders/slip?key=${encodeURIComponent(rawOrder.previous_slip_r2_key)}` : null),
        };
        currentActiveOrder = order;
        currentActiveOrderIsReadOnly = isReadOnly;
        openInspectionModal(order, isReadOnly);
    }
    catch (err) {
        window.Honeybadger?.notify(err, {
            context: {
                action: "cockpit_start_inspection",
                orderId,
                verifier: verifierSession?.name,
            }
        });
        showAlert("Review unavailable", "Could not connect. Please try again.");
    }
    finally {
        isAcquiringLock = false;
    }
};

function renderActiveOrderOcrDetails(order) {
    if (!order) return;
    let slipOcr = null;
    try {
        slipOcr = typeof order.slip_ocr_text === "string" ? JSON.parse(order.slip_ocr_text) : order.slip_ocr_text;
    } catch { }

    if (slipOcr) {
        if (ocrBankName) ocrBankName.innerText = slipOcr.bank_name || "Detected from Receipt";
        if (ocrAmount) ocrAmount.innerText = slipOcr.amount ? `LKR ${slipOcr.amount.toLocaleString()}` : "Not parsed";

        const detectedRef = slipOcr.booking_reference || slipOcr.reference_number || "None";
        if (ocrReference) ocrReference.innerText = detectedRef;
        if (ocrRefSource) {
            if (slipOcr.booking_reference) {
                ocrRefSource.innerText = "(from Remarks / Narration)";
                ocrRefSource.classList.remove("hidden");
            } else {
                ocrRefSource.classList.add("hidden");
            }
        }
        if (ocrTraceNo) ocrTraceNo.innerText = slipOcr.trace_number || "-";
        if (ocrDate) ocrDate.innerText = slipOcr.transaction_date || "Present on slip";
        if (ocrConfidenceBadge) ocrConfidenceBadge.innerText = ({ HIGH: "Clear reading", MEDIUM: "Check details", LOW: "Check image" })[slipOcr.confidence] || "Check details";

        if (ocrAmountMatch) {
            if (slipOcr.amount) {
                const parsedOcrAmount = Number(String(slipOcr.amount).replace(/[^0-9.]/g, ""));
                const orderAmount = Number(order.amount_due);
                if (!isNaN(parsedOcrAmount) && !isNaN(orderAmount) && parsedOcrAmount === orderAmount) {
                    ocrAmountMatch.innerText = "✓ Exact Match with Order Total";
                    ocrAmountMatch.className = "text-[10px] font-bold block text-emerald-600";
                } else {
                    ocrAmountMatch.innerText = `⚠️ Detected amount: LKR ${slipOcr.amount}; expected: LKR ${order.amount_due}`;
                    ocrAmountMatch.className = "text-[10px] font-bold block text-amber-600";
                }
            } else {
                ocrAmountMatch.innerText = "Verify amount on original image";
                ocrAmountMatch.className = "text-[10px] font-medium block text-slate-400";
            }
        }

        if (ocrImageSummary) {
            if (slipOcr.image_summary) {
                ocrImageSummary.innerHTML = `<strong>Image content:</strong> ${escapeHtml(userMessage(slipOcr.image_summary, "Please check the image yourself."))}`;
                ocrImageSummary.classList.remove("hidden");
            } else {
                ocrImageSummary.classList.add("hidden");
            }
        }

        if (ocrWarningBox) {
            let warnMsg = "";
            if (slipOcr.fallback === true) {
                warnMsg = "We couldn't read this image. Please check the receipt yourself.";
            } else if (slipOcr.is_payment_receipt === false) {
                warnMsg = `This image does not appear to be a payment receipt. ${userMessage(slipOcr.image_summary, "Please check the original image.")}`;
            } else if (slipOcr.warning) {
                warnMsg = userMessage(slipOcr.warning, "Check the receipt carefully before making a decision.");
            }

            if (warnMsg) {
                ocrWarningBox.innerText = warnMsg;
                ocrWarningBox.className = slipOcr.is_payment_receipt === false && slipOcr.fallback !== true
                    ? "p-2.5 rounded-lg bg-rose-50 border-2 border-rose-300 text-rose-800 text-[11px] font-bold"
                    : "p-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-medium";
                ocrWarningBox.classList.remove("hidden");
            } else {
                ocrWarningBox.classList.add("hidden");
            }
        }
        if (ocrSlipCard) ocrSlipCard.classList.remove("hidden");
    } else {
        if (ocrBankName) ocrBankName.innerText = "Manual Inspection";
        if (ocrAmount) ocrAmount.innerText = "See Receipt Image";
        if (ocrAmountMatch) ocrAmountMatch.innerText = "";
        if (ocrReference) ocrReference.innerText = "None";
        if (ocrRefSource) ocrRefSource.classList.add("hidden");
        if (ocrTraceNo) ocrTraceNo.innerText = "-";
        if (ocrDate) ocrDate.innerText = "See Image";
        if (ocrConfidenceBadge) ocrConfidenceBadge.innerText = "Manual Review";
        if (ocrImageSummary) ocrImageSummary.classList.add("hidden");
        if (ocrWarningBox) ocrWarningBox.classList.add("hidden");
        if (ocrSlipCard) ocrSlipCard.classList.remove("hidden");
    }

}

if (btnRerunOcr) {
    btnRerunOcr.addEventListener("click", async () => {
        if (!currentActiveOrder?.id) return;
        btnRerunOcr.disabled = true;
        btnRerunOcr.innerText = "Reading receipt...";
        try {
            const res = await cockpitFetch("/api/admin/orders/run-ocr", {
                method: "POST",
                credentials: "include",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    orderId: currentActiveOrder.id,
                    type: "slip",
                }),
            });
            const data = await res.json();
            if (!res.ok) {
                showAlert("Receipt details", data.error || "Could not read this receipt.", "⚠️");
                return;
            }
            if (data.slipOcr) {
                currentActiveOrder.slip_ocr_text = JSON.stringify(data.slipOcr);
            }
            renderActiveOrderOcrDetails(currentActiveOrder);
            showAlert("Receipt details", "Deposit slip details extracted successfully.", "✓");
        } catch (err) {
            window.Honeybadger?.notify(err, {
                context: {
                    action: "cockpit_rerun_ocr",
                    orderId: currentActiveOrder?.id,
                    ref: currentActiveOrder?.reference_code,
                }
            });
            showAlert("Receipt details", err.message || "Network error", "⚠️");
        } finally {
            btnRerunOcr.disabled = false;
            btnRerunOcr.innerText = "Read receipt again";
        }
    });
}

function openInspectionModal(order, isReadOnly = false) {
    // BUG-005: Clear verifier notes from previous inspection
    verifierNotes.value = "";
    inspRef.innerText = order.reference_code;
    verifyExpectedRef.innerText = order.reference_code;
    detailRefNo.innerText = order.reference_code;
    inspAttendee.innerText = order.attendee_name;
    let tierStr = `${order.category_name || "Pass"} × ${order.quantity}`;
    try {
        if (order.items_json) {
            const items = JSON.parse(order.items_json);
            if (Array.isArray(items) && items.length > 0) {
                tierStr = items.map((it) => `${it.name || it.categoryId || 'Pass'} × ${it.quantity}`).join(", ");
            }
        }
    }
    catch { }
    inspTier.innerText = tierStr;
    detailName.innerText = order.attendee_name;
    detailPhone.innerText = order.attendee_phone || "N/A";
    detailNic.innerText = order.attendee_nic || "N/A";
    if (particularStudentRow && detailStudentId) {
        if (order.student_reg_no) {
            detailStudentId.innerText = order.student_reg_no;
            particularStudentRow.classList.remove("hidden");
        } else {
            particularStudentRow.classList.add("hidden");
        }
    }
    detailTierQty.innerText = tierStr;
    // BUG-012: Safe fallback for null amount_due
    detailAmount.innerText = `LKR ${(order.amount_due || 0).toLocaleString()}`;
    // BUG-009: Strict check for previous rejected slip — must have a distinct previous slip AND be on attempt > 1 or in grace period
    const hasPreviousRejectedSlip = Boolean(
        order.status !== "APPROVED" &&
        order.status !== "REVOKED" &&
        order.previous_slip_r2_key &&
        order.previous_slip_r2_key !== order.slip_r2_key &&
        (order.verification_attempt > 1 || order.status === "REJECTED_GRACE")
    );
    if (hasPreviousRejectedSlip) {
        reverifyNoticeBanner.classList.remove("hidden");
        reverifyPreviousReason.innerText = order.rejection_reason || "Previous slip was blurry, incomplete, or unreadable. Review comparison.";
        tabPrevSlip.classList.remove("hidden");
        // Dynamic tab labels
        tabSlip.innerText = `Current Slip (Attempt #${order.verification_attempt || 2})`;
        tabPrevSlip.innerHTML = `<span>🕒</span> Previous Slip (Rejected)`;
    }
    else {
        reverifyNoticeBanner.classList.add("hidden");
        tabPrevSlip.classList.add("hidden");
        // Default tab label
        tabSlip.innerText = "Bank Deposit Slip";
        if (activeImageTab === "previous_slip") activeImageTab = "slip";
    }
    // Reset Reference Input
    slipRefInput.value = "";
    refMatchBadge.className = "text-[10px] px-2 py-0.5 rounded-full font-bold bg-slate-200 text-slate-700";
    refMatchBadge.innerText = "Pending Check";
    renderActiveOrderOcrDetails(order);
    activeImageTab = "slip";
    updateActiveImage();
    if (isReadOnly) {
        clearInterval(lockTimerInterval);
        lockCountdownEl.innerText = "View only";
        lockCountdownEl.parentElement.classList.add("opacity-75");
        closeInspectionBtn.innerText = "✕ Close";
        btnApprove.classList.add("hidden");
        btnReject.classList.add("hidden");
        btnApprove.disabled = true;
        btnReject.disabled = true;
        slipRefInput.disabled = true;
        verifierNotes.disabled = true;
        if (readonlyNotice) {
            readonlyNotice.classList.remove("hidden");
            if (order.status === "REJECTED_GRACE") {
                readonlyNotice.className = "p-3.5 rounded-xl bg-amber-50 border-2 border-amber-300 text-amber-950 text-xs text-center font-medium space-y-1";
                const graceUntil = order.rejection_grace_until ? new Date(order.rejection_grace_until).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'}) : "2 hours";
                readonlyNotice.innerHTML = `
                    <div class="font-bold text-amber-900 flex items-center justify-center gap-1.5 text-sm">
                        <span>⏳</span> Awaiting a new receipt
                    </div>
                    <div class="text-[11px] text-amber-800">The customer can upload a new receipt until <strong>${graceUntil}</strong>.</div>
                    ${order.rejection_reason ? `<div class="text-[11px] text-rose-700 font-semibold mt-1">Rejection Reason: ${escapeHtml(order.rejection_reason)}</div>` : ""}
                `;
            } else if (order.status === "REVOKED") {
                readonlyNotice.className = "p-3.5 rounded-xl bg-rose-50 border-2 border-rose-300 text-rose-950 text-xs text-center font-medium space-y-1";
                readonlyNotice.innerHTML = `
                    <div class="font-bold text-rose-900 flex items-center justify-center gap-1.5 text-sm">
                        <span>🚫</span> Order Revoked / Passes Voided
                    </div>
                    <div class="text-[11px] text-rose-800">This order and all associated admission passes have been voided and returned to venue inventory.</div>
                    ${order.rejection_reason ? `<div class="text-[11px] text-rose-700 font-semibold mt-1">Revocation Reason: ${escapeHtml(order.rejection_reason)}</div>` : ""}
                `;
            } else if (order.status === "APPROVED") {
                readonlyNotice.className = "p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs text-center font-bold";
                readonlyNotice.innerHTML = `<span>✓</span> Viewing verified order — <span id="readonly-status-text" class="font-mono text-emerald-900 font-extrabold">APPROVED</span>`;
            } else {
                readonlyNotice.className = "p-3 rounded-xl bg-slate-100 border border-slate-300 text-slate-700 text-xs text-center font-bold";
                readonlyNotice.innerHTML = `<span>🔒</span> Viewing receipt — <span id="readonly-status-text" class="font-mono text-sky-900 font-extrabold">${escapeHtml(orderStatusLabel(order.status))}</span>${order.rejection_reason ? `<span class="block mt-1 text-[11px] text-rose-700 font-semibold">Reason: ${escapeHtml(order.rejection_reason)}</span>` : ""}`;
            }
        }
    } else {
        lockCountdownEl.parentElement.classList.remove("opacity-75");
        closeInspectionBtn.innerText = "✕ Finish Review & Close";
        btnApprove.classList.remove("hidden");
        btnReject.classList.remove("hidden");
        btnApprove.disabled = false;
        btnReject.disabled = false;
        slipRefInput.disabled = false;
        verifierNotes.disabled = false;
        if (readonlyNotice) {
            readonlyNotice.classList.add("hidden");
        }
        startLockTimer(900);
    }
    inspectionWorkspace.classList.remove("hidden");
    closeInspectionBtn.focus();
    // BUG-008: Push inspection history state so Back button exits inspection instead of logging out
    if (window.location.hash !== `#inspect-${order.reference_code}`) {
        history.pushState({ app: "cockpit", view: "inspection", orderId: order.id, ref: order.reference_code }, document.title, `#inspect-${order.reference_code}`);
    }
}
// 7. Slip Reference Matching Input Feedback
slipRefInput.addEventListener("input", () => {
    const entered = slipRefInput.value.toUpperCase().trim();
    const expected = (currentActiveOrder?.reference_code || "").toUpperCase();
    if (!entered) {
        refMatchBadge.className = "text-[10px] px-2 py-0.5 rounded-full font-bold bg-slate-200 text-slate-700";
        refMatchBadge.innerText = "Pending Check";
    }
    else if (entered === expected) {
        refMatchBadge.className = "text-[10px] px-2 py-0.5 rounded-full font-bold bg-emerald-100 text-emerald-800 border border-emerald-300";
        refMatchBadge.innerText = "✓ Matches Order Ref";
    }
    else {
        refMatchBadge.className = "text-[10px] px-2 py-0.5 rounded-full font-bold bg-rose-100 text-rose-800 border border-rose-300";
        refMatchBadge.innerText = "⚠️ Ref Mismatch";
    }
});
btnUseOcrRef.addEventListener("click", () => {
    if (ocrReference.innerText && ocrReference.innerText !== "None") {
        slipRefInput.value = ocrReference.innerText;
        slipRefInput.dispatchEvent(new Event("input"));
    }
});
// 8. Image Tabs & Viewport Controls
let currentBlobUrl = null;

async function updateActiveImage() {
    if (!currentActiveOrder)
        return;
    // Revoke previous blob URL to avoid memory leak
    if (currentBlobUrl) {
        URL.revokeObjectURL(currentBlobUrl);
        currentBlobUrl = null;
    }
    // BUG-013: Reset spinner text to prevent stale error messages from previous image loads
    imageLoadingSpinner.innerText = "Loading receipt...";
    imageLoadingSpinner.classList.remove("hidden");
    resetTransform();

    const hasPreviousRejectedSlip = Boolean(
        currentActiveOrder.previous_slip_r2_key &&
        currentActiveOrder.previous_slip_r2_key !== currentActiveOrder.slip_r2_key &&
        (currentActiveOrder.verification_attempt > 1 || currentActiveOrder.status === "REJECTED_GRACE")
    );

    // Fallback active tab if current selected tab is not available on this order
    if (activeImageTab === "previous_slip" && !hasPreviousRejectedSlip) {
        activeImageTab = "slip";
    }

    const isSlip = activeImageTab === "slip";
    const isPrevSlip = activeImageTab === "previous_slip";

    tabSlip.className = isSlip ? "px-3 py-1 rounded-lg text-xs font-bold bg-sky-800 text-white cursor-pointer" : "px-3 py-1 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer";
    tabPrevSlip.className = (isPrevSlip ? "px-3 py-1 rounded-lg text-xs font-bold bg-amber-700 text-white cursor-pointer" : "px-3 py-1 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer") + (hasPreviousRejectedSlip ? "" : " hidden");

    let targetUrl = currentActiveOrder.slip_url;
    let filename = `slip-${currentActiveOrder.reference_code}.png`;
    if (isPrevSlip) {
        targetUrl = currentActiveOrder.previous_slip_url;
        filename = `prev-slip-${currentActiveOrder.reference_code}.png`;
    }

    if (targetUrl) {
        // BUG-019 FIX: Authenticate via HTTP headers and session cookie, never leak PIN in query string
        try {
            const res = await cockpitFetch(targetUrl, {
                credentials: "include"
            });
            if (!res.ok) {
                throw new Error(`HTTP ${res.status}`);
            }
            const blob = await res.blob();
            currentBlobUrl = URL.createObjectURL(blob);
            viewportImage.src = currentBlobUrl;
            btnDownload.href = currentBlobUrl;
            btnDownload.setAttribute("download", filename);
            imageLoadingSpinner.classList.add("hidden");
        }
        catch (err) {
            console.error("Failed to load image from R2:", err);
            viewportImage.src = "";
            imageLoadingSpinner.innerText = "Could not load this receipt. Please try again.";
            btnDownload.removeAttribute("href");
        }
    }
    else {
        viewportImage.src = "";
        imageLoadingSpinner.innerText = "No image available";
        btnDownload.href = "#";
        btnDownload.removeAttribute("download");
    }
}
tabSlip.addEventListener("click", () => { activeImageTab = "slip"; updateActiveImage(); });
tabPrevSlip.addEventListener("click", () => { activeImageTab = "previous_slip"; updateActiveImage(); });
function applyTransform() {
    viewportImage.style.transform = `translate(${currentTranslateX}px, ${currentTranslateY}px) scale(${zoomLevel}) rotate(${rotationDeg}deg)`;
    btnZoomReset.innerText = `${Math.round(zoomLevel * 100)}%`;
}
function resetTransform() {
    zoomLevel = 1.0;
    rotationDeg = 0;
    currentTranslateX = 0;
    currentTranslateY = 0;
    applyTransform();
}
btnZoomIn.addEventListener("click", () => { zoomLevel = Math.min(zoomLevel + 0.25, 4.0); applyTransform(); });
btnZoomOut.addEventListener("click", () => { zoomLevel = Math.max(zoomLevel - 0.25, 0.5); applyTransform(); });
btnZoomReset.addEventListener("click", resetTransform);
btnRotate.addEventListener("click", () => { rotationDeg = (rotationDeg + 90) % 360; applyTransform(); });
let activePointers = new Map();
let initialPinchDistance = null;
let initialPinchZoom = 1.0;

viewportContainer.addEventListener("pointerdown", (e) => {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { viewportContainer.setPointerCapture(e.pointerId); } catch {}
    if (activePointers.size === 1) {
        isPanning = true;
        startX = e.clientX - currentTranslateX;
        startY = e.clientY - currentTranslateY;
    } else if (activePointers.size === 2) {
        isPanning = false;
        const pts = Array.from(activePointers.values());
        initialPinchDistance = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        initialPinchZoom = zoomLevel;
    }
});

viewportContainer.addEventListener("pointermove", (e) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1 && isPanning) {
        currentTranslateX = e.clientX - startX;
        currentTranslateY = e.clientY - startY;
        applyTransform();
    } else if (activePointers.size === 2 && initialPinchDistance) {
        const pts = Array.from(activePointers.values());
        const currentDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        zoomLevel = Math.min(Math.max(initialPinchZoom * (currentDist / initialPinchDistance), 0.5), 4.0);
        applyTransform();
    }
});

const endPointer = (e) => {
    activePointers.delete(e.pointerId);
    try { viewportContainer.releasePointerCapture(e.pointerId); } catch {}
    if (activePointers.size < 2) initialPinchDistance = null;
    if (activePointers.size === 1) {
        const remaining = Array.from(activePointers.values())[0];
        isPanning = true;
        startX = remaining.x - currentTranslateX;
        startY = remaining.y - currentTranslateY;
    } else if (activePointers.size === 0) {
        isPanning = false;
    }
};
viewportContainer.addEventListener("pointerup", endPointer);
viewportContainer.addEventListener("pointercancel", endPointer);
// 9. Lock Lease Countdown & Release
function startLockTimer(seconds) {
    clearInterval(lockTimerInterval);
    lockSecondsRemaining = seconds;
    updateTimerDisplay();
    lockTimerInterval = setInterval(() => {
        lockSecondsRemaining--;
        updateTimerDisplay();
        if (lockSecondsRemaining <= 0) {
            clearInterval(lockTimerInterval);
            showAlert("Review time ended", "Your 15-minute review session has ended. Open the order again to continue.");
            closeInspection();
        }
    }, 1000);
}
function updateTimerDisplay() {
    const mins = Math.floor(lockSecondsRemaining / 60);
    const secs = lockSecondsRemaining % 60;
    lockCountdownEl.innerText = `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}
async function closeInspection(skipReload = false, fromPopstate = false) {
    clearInterval(lockTimerInterval);
    if (currentBlobUrl) {
        URL.revokeObjectURL(currentBlobUrl);
        currentBlobUrl = null;
    }
    viewportImage.src = "";
    inspectionWorkspace.classList.add("hidden");
    if (!fromPopstate && window.location.hash.startsWith("#inspect-")) {
        history.replaceState({ app: "cockpit", view: "dashboard" }, document.title, window.location.pathname);
    }
    if (currentActiveOrder && verifierSession && !currentActiveOrderIsReadOnly) {
        try {
            await cockpitFetch("/api/admin/orders/release", {
                method: "POST",
                credentials: "include",
                headers: {
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({
                    orderId: currentActiveOrder.id,
                    verifierId: verifierSession.name,
                }),
            });
        }
        catch { }
    }
    currentActiveOrder = null;
    currentActiveOrderIsReadOnly = false;
    if (inspectionOpener?.isConnected) inspectionOpener.focus();
    inspectionOpener = null;
    if (!skipReload)
        loadPendingQueue();
}
closeInspectionBtn.addEventListener("click", () => closeInspection());
// 10. In-App Approval Flow (Zero Browser Confirm)
btnApprove.addEventListener("click", () => {
    if (!currentActiveOrder)
        return;
    modalApprRef.innerText = currentActiveOrder.reference_code;
    modalApprName.innerText = currentActiveOrder.attendee_name;
    modalApprTier.innerText = inspTier.innerText;
    modalApprAmount.innerText = `LKR ${(currentActiveOrder.amount_due || 0).toLocaleString()}`;
    approvalModal.classList.remove("hidden");
    cancelApprovalBtn.focus();
});
cancelApprovalBtn.addEventListener("click", () => approvalModal.classList.add("hidden"));
confirmApprovalBtn.addEventListener("click", async () => {
    if (!currentActiveOrder || !verifierSession || confirmApprovalBtn.disabled)
        return;
    confirmApprovalBtn.disabled = true;
    cancelApprovalBtn.disabled = true;
    confirmApprovalBtn.innerText = "Issuing Passes...";
    try {
        const res = await cockpitFetch("/api/admin/orders/verify", {
            method: "POST",
            credentials: "include",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                orderId: currentActiveOrder.id,
                action: "APPROVE",
                verifierName: verifierSession.name,
                bankTxRef: slipRefInput.value.trim() || undefined,
                notes: verifierNotes.value.trim() || undefined,
            }),
        });
        const data = await res.json().catch(() => ({ error: `We couldn't complete this request. Please try again.` }));
        approvalModal.classList.add("hidden");
        if (res.ok) {
            showToast(`Passes issued for order ${currentActiveOrder.reference_code}`, "success");
            addActivityLog(`Approved ${currentActiveOrder.reference_code} for ${currentActiveOrder.attendee_name}`);
            // Auto-Advance Queue to next pending order
            const previousId = currentActiveOrder.id;
            await closeInspection(true);
            await loadPendingQueue();
            const nextOrder = allCachedOrders.find((o) => o.id !== previousId && !o.is_locked && o.status === "UNDER_REVIEW");
            if (nextOrder) {
                window.startInspection(nextOrder.id);
            }
        }
        else {
            showAlert("Approval Error", data.error || "Failed to approve order.");
        }
    }
    catch (err) {
        approvalModal.classList.add("hidden");
        window.Honeybadger?.notify(err, {
            context: {
                action: "cockpit_approve_order",
                orderId: currentActiveOrder?.id,
                ref: currentActiveOrder?.reference_code,
                verifier: verifierSession?.name,
            }
        });
        showAlert("Connection problem", "We couldn't confirm your decision. Refresh the order before trying again.");
    }
    finally {
        confirmApprovalBtn.disabled = false;
        cancelApprovalBtn.disabled = false;
        confirmApprovalBtn.innerText = "Confirm & Issue Passes";
    }
});
btnReject.addEventListener("click", () => {
    if (!currentActiveOrder)
        return;
    modalRejRef.innerText = currentActiveOrder.reference_code;
    modalRejName.innerText = currentActiveOrder.attendee_name;
    rejectionCustom.value = rejectionPreset.value === "CUSTOM" ? "" : rejectionPreset.value;
    rejectModal.classList.remove("hidden");
    closeRejectModalBtn.focus();
});
rejectionPreset.addEventListener("change", () => {
    rejectionCustom.value = rejectionPreset.value === "CUSTOM" ? "" : rejectionPreset.value;
    if (rejectionPreset.value === "CUSTOM")
        rejectionCustom.focus();
});
closeRejectModalBtn.addEventListener("click", () => rejectModal.classList.add("hidden"));
cancelRejectBtn.addEventListener("click", () => rejectModal.classList.add("hidden"));
confirmRejectBtn.addEventListener("click", async () => {
    if (!currentActiveOrder || !verifierSession || confirmRejectBtn.disabled)
        return;
    const reason = rejectionCustom.value.trim();
    if (!reason) {
        showAlert("Add a reason", "Please provide an explanation for rejection.");
        return;
    }
    const typeRadio = document.querySelector('input[name="rejection-type"]:checked');
    const rejectionType = typeRadio?.value || "GRACE_PERIOD";
    confirmRejectBtn.disabled = true;
    cancelRejectBtn.disabled = true;
    closeRejectModalBtn.disabled = true;
    confirmRejectBtn.innerText = "Processing Rejection...";
    try {
        const res = await cockpitFetch("/api/admin/orders/verify", {
            method: "POST",
            credentials: "include",
            headers: {
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                orderId: currentActiveOrder.id,
                action: "REJECT",
                rejectionType,
                rejectionReason: reason,
                verifierName: verifierSession.name,
                bankTxRef: slipRefInput.value.trim() || undefined,
                notes: verifierNotes.value.trim() || undefined,
            }),
        });
        const data = await res.json().catch(() => ({ error: `We couldn't complete this request. Please try again.` }));
        rejectModal.classList.add("hidden");
        if (res.ok) {
            showToast(rejectionType === "GRACE_PERIOD" ? "Customer has 2 hours to upload a new receipt" : "Order rejected & seats released", "warning");
            addActivityLog(`Rejected (${rejectionType}) ${currentActiveOrder.reference_code}: ${escapeHtml(reason)}`);
            const previousId = currentActiveOrder.id;
            await closeInspection(true);
            await loadPendingQueue();
            const nextOrder = allCachedOrders.find((o) => o.id !== previousId && !o.is_locked && o.status === "UNDER_REVIEW");
            if (nextOrder) {
                window.startInspection(nextOrder.id);
            }
        }
        else {
            showAlert("Rejection Error", data.error || "Failed to reject order.");
        }
    }
    catch (err) {
        rejectModal.classList.add("hidden");
        window.Honeybadger?.notify(err, {
            context: {
                action: "cockpit_reject_order",
                orderId: currentActiveOrder?.id,
                ref: currentActiveOrder?.reference_code,
                verifier: verifierSession?.name,
                rejectionType,
            }
        });
        showAlert("Connection problem", "We couldn't confirm your decision. Refresh the order before trying again.");
    }
    finally {
        confirmRejectBtn.disabled = false;
        cancelRejectBtn.disabled = false;
        closeRejectModalBtn.disabled = false;
        confirmRejectBtn.innerText = "Confirm Rejection & Dispatch Email";
    }
});
// 12. Preview the exact confirmation template used by the email queue.
const emailPreviewFrame = document.getElementById("email-preview-frame");
const emailPreviewStatus = document.getElementById("email-preview-status");
const emailPreviewSubject = document.getElementById("email-preview-subject");
let emailPreviewObjectUrl = null;
function clearEmailPreviewFrame() {
    if (emailPreviewObjectUrl) URL.revokeObjectURL(emailPreviewObjectUrl);
    emailPreviewObjectUrl = null;
    emailPreviewFrame.removeAttribute("src");
}
previewEmailBtn.addEventListener("click", async () => {
    if (!currentActiveOrder || previewEmailBtn.disabled) return;
    emailPreviewModal.classList.remove("hidden");
    emailPreviewFrame.classList.add("hidden");
    emailPreviewSubject.classList.add("hidden");
    clearEmailPreviewFrame();
    emailPreviewStatus.innerText = "Preparing the attendee email preview…";
    emailPreviewStatus.classList.remove("hidden", "text-rose-700");
    previewEmailBtn.disabled = true;
    try {
        const query = new URLSearchParams({ orderId: currentActiveOrder.id });
        const response = await cockpitFetch(`/api/admin/orders/email-preview?${query}`, {
            credentials: "include",
            headers: { Accept: "application/json" },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || typeof data.html !== "string") {
            throw new Error(userMessage(data.error, "We couldn't prepare this email preview. Please try again."));
        }
        emailPreviewSubject.innerText = `Subject: ${data.subject || "Official Admission Passes"}`;
        emailPreviewSubject.classList.remove("hidden");
        emailPreviewObjectUrl = URL.createObjectURL(new Blob([data.html], { type: "text/html;charset=utf-8" }));
        emailPreviewFrame.src = emailPreviewObjectUrl;
        emailPreviewFrame.classList.remove("hidden");
        emailPreviewStatus.classList.add("hidden");
    } catch (error) {
        emailPreviewStatus.innerText = userMessage(error, "We couldn't prepare this email preview. Please try again.");
        emailPreviewStatus.classList.add("text-rose-700");
    } finally {
        previewEmailBtn.disabled = false;
    }
    closeEmailPreviewBtn.focus();
});
closeEmailPreviewBtn.addEventListener("click", () => {
    clearEmailPreviewFrame();
    emailPreviewModal.classList.add("hidden");
});

// Render the same A4 PDF as issued tickets in an isolated inline viewer.
let ticketPreviewObjectUrl = null;
function clearTicketPreviewFrame() {
    if (ticketPreviewObjectUrl) URL.revokeObjectURL(ticketPreviewObjectUrl);
    ticketPreviewObjectUrl = null;
    ticketPreviewFrame.removeAttribute("src");
}
previewTicketsBtn.addEventListener("click", async () => {
    if (!currentActiveOrder || previewTicketsBtn.disabled) return;
    ticketPreviewModal.classList.remove("hidden");
    ticketPreviewFrame.classList.add("hidden");
    ticketPreviewNote.classList.add("hidden");
    ticketPreviewStatus.innerText = "Preparing the ticket PDF preview…";
    ticketPreviewStatus.classList.remove("hidden", "text-rose-700");
    clearTicketPreviewFrame();
    previewTicketsBtn.disabled = true;
    try {
        const query = new URLSearchParams({ orderId: currentActiveOrder.id });
        const response = await cockpitFetch(`/api/admin/orders/ticket-preview?${query}`, {
            credentials: "include",
            headers: { Accept: "application/pdf, application/json" },
        });
        if (!response.ok) {
            const data = await response.json().catch(() => ({}));
            throw new Error(userMessage(data.error, "We couldn't prepare this ticket preview. Please try again."));
        }
        const pdf = await response.blob();
        if (!pdf.size || pdf.type !== "application/pdf") {
            throw new Error("The ticket preview could not be displayed. Please try again.");
        }
        ticketPreviewObjectUrl = URL.createObjectURL(pdf);
        ticketPreviewFrame.src = ticketPreviewObjectUrl;
        ticketPreviewFrame.classList.remove("hidden");
        const mode = response.headers.get("X-Ticket-Preview-Mode");
        ticketPreviewNote.innerText = mode === "sample"
            ? "Sample preview only. The QR codes are invalid for entry. Issued orders display their actual passes."
            : "Showing the issued passes for this order. This preview does not download or send the PDF.";
        ticketPreviewNote.classList.remove("hidden");
        ticketPreviewStatus.classList.add("hidden");
    } catch (error) {
        ticketPreviewStatus.innerText = userMessage(error, "We couldn't prepare this ticket preview. Please try again.");
        ticketPreviewStatus.classList.add("text-rose-700");
    } finally {
        previewTicketsBtn.disabled = false;
    }
    closeTicketPreviewBtn.focus();
});
closeTicketPreviewBtn.addEventListener("click", () => {
    clearTicketPreviewFrame();
    ticketPreviewModal.classList.add("hidden");
});

// Keep keyboard focus inside the topmost modal and provide predictable Escape behavior.
document.addEventListener("keydown", (event) => {
    const openDialogs = Array.from(
        document.querySelectorAll('[role="dialog"], [role="alertdialog"]'),
    ).filter((dialog) => !dialog.classList.contains("hidden"));
    if (openDialogs.length === 0) return;

    const topDialog = openDialogs
        .map((dialog) => ({ dialog, zIndex: Number.parseInt(getComputedStyle(dialog).zIndex, 10) || 0 }))
        .sort((a, b) => b.zIndex - a.zIndex)[0].dialog;

    if (event.key === "Escape") {
        if (topDialog === alertModal) closeAlertBtn.click();
        else if (topDialog === emailPreviewModal) closeEmailPreviewBtn.click();
        else if (topDialog === ticketPreviewModal) closeTicketPreviewBtn.click();
        else if (topDialog === rejectModal) cancelRejectBtn.click();
        else if (topDialog === approvalModal) cancelApprovalBtn.click();
        else if (topDialog === inspectionWorkspace) closeInspectionBtn.click();
        else return; // Keep the required PIN gate open until authentication succeeds.
        event.preventDefault();
        return;
    }

    if (event.key !== "Tab") return;
    const focusable = Array.from(
        topDialog.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'),
    ).filter((element) => element.getClientRects().length > 0);
    if (focusable.length === 0) {
        event.preventDefault();
        topDialog.focus();
        return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || !topDialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !topDialog.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
    }
});

// BUG-008: Popstate History Trap Listener (Protects against Cloudflare Zero Trust OTP redirection)
window.addEventListener("popstate", async (e) => {
    // Level 1: Close any open sub-modals first
    if (!emailPreviewModal.classList.contains("hidden")) {
        closeEmailPreviewBtn.click();
        return;
    }
    if (!ticketPreviewModal.classList.contains("hidden")) {
        closeTicketPreviewBtn.click();
        return;
    }
    if (!rejectModal.classList.contains("hidden")) {
        rejectModal.classList.add("hidden");
        return;
    }
    if (!approvalModal.classList.contains("hidden")) {
        approvalModal.classList.add("hidden");
        return;
    }
    if (!alertModal.classList.contains("hidden")) {
        alertModal.classList.add("hidden");
        return;
    }

    // Level 2: If inspection workspace is open, close it cleanly (release lock & return to queue)
    if (!inspectionWorkspace.classList.contains("hidden")) {
        await closeInspection(false, true);
        return;
    }

// Level 3: Verifier is on the dashboard — absorb Back button press to prevent navigating to Cloudflare Zero Trust OTP
    history.pushState({ app: "cockpit", view: "dashboard" }, document.title, window.location.pathname);
});

// BUG-012 FIX: Auto-release held lock on tab/browser close via sendBeacon
window.addEventListener("beforeunload", () => {
    if (currentActiveOrder && verifierSession && !currentActiveOrderIsReadOnly) {
        try {
            navigator.sendBeacon("/api/admin/orders/release", JSON.stringify({
                orderId: currentActiveOrder.id,
                verifierId: verifierSession.name || verifierSession.email
            }));
        } catch (_) {}
    }
});

// Initial Boot
checkSession();

// SPDX-License-Identifier: MPL-2.0
const API_BASE = window.location.origin;

function userMessage(value, fallback) {
    const text = typeof value === "string" ? value : value instanceof Error ? value.message : "";
    const technical = /\b(?:api|ocr|r2|d1|json|payload|database|storage|worker|gateway|schema|sql|hmac|sha256|jwt|csrf|cors|idempotency|mutex|atomic|ledger|lease|leasing|locking|inventory|stack|TypeError|ReferenceError|SyntaxError|AbortError|undefined)\b|\b(?:server|http)\s+(?:error|status)|failed to fetch|fetch failed|is not defined|not configured|configuration|Cloudflare|Zero Trust|Gate [12]|[A-Z][A-Z0-9]*_(?:KEY|SECRET|TOKEN)|request (?:body|key)|request was aborted/i;
    return text && text.length <= 500 && !technical.test(text) ? text : fallback;
}

    const readTransportFailures = new Set();
    const availabilityError = "Ticket availability could not be loaded. Reconnecting automatically.";
    const counterReadDeadlineMs = 8_000;

    function reportReadFailure(error, action) {
      if (error.name === "PosReadTransportError") {
        if (navigator.onLine === false || readTransportFailures.has(action)) return;
        readTransportFailures.add(action);
      }
      window.Honeybadger?.notify(error, { context: { action } });
    }

    async function posFetch(input, init = {}, timeoutMs = 15_000) {
      const readOnly = (init.method || "GET").toUpperCase() === "GET";
      for (let attempt = 0; ; attempt++) {
        const controller = new AbortController();
        const timeout = setTimeout(
          () => controller.abort(new DOMException("POS request timed out", "TimeoutError")),
          timeoutMs,
        );
        let response;
        try {
          const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
          response = await window.fetch(input, { ...init, signal });
        } catch (error) {
          if (!readOnly || init.signal?.aborted ||
              !(error instanceof TypeError || error?.name === "TimeoutError" || error?.name === "AbortError")) throw error;
          if (attempt >= 1 || navigator.onLine === false) {
            const failure = new Error("POS read could not connect", { cause: error });
            failure.name = "PosReadTransportError";
            throw failure;
          }
        } finally {
          clearTimeout(timeout);
        }
        const retryableResponse = response && [502, 503, 504].includes(response.status);
        if (!response || (readOnly && attempt === 0 && retryableResponse &&
            navigator.onLine !== false && !init.signal?.aborted)) {
          if (response?.body) void response.body.cancel().catch(() => {});
          await new Promise(resolve => setTimeout(resolve, 500 + Math.floor(Math.random() * 250)));
          if (init.signal?.aborted) throw init.signal.reason;
          continue;
        }
        if (response.status >= 500) window.Honeybadger?.notify(new Error("Staff request failed"), {
          context: { action: "pos_request", status: response.status, path: new URL(input, window.location.origin).pathname }
        });
        if ((response.status === 401 || response.status === 403) && new URL(input, window.location.origin).pathname.startsWith("/api/pos/")) lockModal();
        return response;
      }
    }

    // State
    let categoriesData = {
      cat_vip: { id: "cat_vip", name: "VIP Lounge", price: 5000 },
      cat_prem: { id: "cat_prem", name: "Premium Circle", price: 3000 },
      cat_gen: { id: "cat_gen", name: "Comfort Zone", price: 2000 },
      cat_std: { id: "cat_std", name: "Main Floor", price: 1000 },
      cat_pos_200: { id: "cat_pos_200", name: "STUDENT PASS 200", price: 200 },
    };
    const categoryQuantities = {};
    let categoriesReady = false;
    const getItems = () => Object.entries(categoryQuantities).filter(([, quantity]) => quantity > 0).map(([categoryId, quantity]) => ({ categoryId, quantity }));
    const getTicketCount = () => getItems().reduce((sum, item) => sum + item.quantity, 0);
    let currentPaymentMethod = "CASH";
    let isProcessing = false;
    let activeOrderRef = "";

    // Clock
    function updateClock() {
      const now = new Date();
      const el = document.getElementById("pos-clock");
      if (el) {
        el.innerText = now.toLocaleTimeString("en-US", { timeZone: "Asia/Colombo", hour12: false });
      }
    }
    setInterval(updateClock, 1000);
    updateClock();

    // DOM Elements
    const pinModal = document.getElementById("pin-modal");
    const pinForm = document.getElementById("pin-form");
    const pinInput = document.getElementById("station-pin-input");
    const pinError = document.getElementById("pin-error");
    const btnUnlockStation = document.getElementById("btn-unlock-station");
    const btnLockStation = document.getElementById("btn-lock-station");
    const operatorEmailEl = document.getElementById("operator-email");

    const catCards = document.querySelectorAll(".cat-card");
    const selectedTicketPills = document.getElementById("selected-tickets-pills");
    const btnClearTickets = document.getElementById("btn-clear-tickets");


    function escapeHtml(str) {
      if (!str) return "";
      return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
    }
    const posIssueForm = document.getElementById("pos-issue-form");
    const discountCheckbox = document.getElementById("pos-apply-discount");
    const offer1516Checkbox = document.getElementById("pos-apply-1516-offer");
    const payBtns = document.querySelectorAll(".pay-btn");
    const posUnitCalc = document.getElementById("pos-unit-calc");
    const posTotalAmount = document.getElementById("pos-total-amount");
    const posFormError = document.getElementById("pos-form-error");
    const posErrorText = document.getElementById("pos-error-text");
    const btnIssuePass = document.getElementById("btn-issue-pass");

    const preIssueModal = document.getElementById("pre-issue-modal");
    const preIssueName = document.getElementById("pre-issue-name");
    const preIssuePhone = document.getElementById("pre-issue-phone");
    const preIssueBreakdown = document.getElementById("pre-issue-breakdown");
    const preIssuePaymethod = document.getElementById("pre-issue-paymethod");
    const preIssueAmount = document.getElementById("pre-issue-amount");
    const cancelPreIssueBtn = document.getElementById("cancel-pre-issue-btn");
    const confirmPreIssueBtn = document.getElementById("confirm-pre-issue-btn");

    const confirmationModal = document.getElementById("confirmation-modal");
    const confirmRefCode = document.getElementById("confirm-ref-code");
    const confirmCustomerName = document.getElementById("confirm-customer-name");
    const confirmCustomerPhone = document.getElementById("confirm-customer-phone");
    const confirmPaymentMethod = document.getElementById("confirm-payment-method");
    const confirmAmount = document.getElementById("confirm-amount");
    const confirmCategoriesList = document.getElementById("confirm-categories-list");
    const confirmPrintBtn = document.getElementById("confirm-print-btn");
    const confirmDismissBtn = document.getElementById("confirm-dismiss-btn");

    const posLoadingOverlay = document.getElementById("pos-loading-overlay");
    const posAuditCount = document.getElementById("pos-audit-count");
    const posAuditList = document.getElementById("pos-audit-list");

    // 1. PIN & Session Verification Flow
    async function initSession() {
      // BUG-014 FIX: No PIN pre-fill or local dev bypass — always require PIN entry
      try {
        const res = await posFetch(`${API_BASE}/api/pos/auth/session`, {
          credentials: "include",
        });
        const data = await res.json().catch(() => ({}));
        if (data.gate2Passed) {
          unlockModal();
          loadInitialData();
        } else {
          lockModal();
        }
      } catch (err) {
        lockModal();
      }
    }

    // BUG-022 FIX: 30-minute inactivity auto-lockout for Box Office POS
    let _posInactivityTimer = null;
    function resetInactivityTimer() {
      if (!pinModal.classList.contains("hidden")) return;
      clearTimeout(_posInactivityTimer);
      _posInactivityTimer = setTimeout(() => {
        lockStation();
      }, 30 * 60 * 1000);
    }
    ['click', 'keydown', 'mousemove', 'touchstart'].forEach(evt =>
      document.addEventListener(evt, resetInactivityTimer, { passive: true })
    );

    function lockModal() {
      clearTimeout(_posInactivityTimer);
      if (pinModal.classList.contains("hidden")) {
        pinModal.classList.remove("hidden");
        pinInput.value = "";
      }
      pinInput.focus();
    }

    function unlockModal() {
      pinModal.classList.add("hidden");
      resetInactivityTimer();
    }

    pinForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const pin = pinInput.value.trim();
      if (pin.length !== 6) {
        pinError.innerText = "PIN must be exactly 6 digits.";
        pinError.classList.remove("hidden");
        return;
      }

      btnUnlockStation.disabled = true;
      pinError.classList.add("hidden");

      try {
        const res = await posFetch(`${API_BASE}/api/pos/auth/verify-pin`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ pin }),
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok) {
          pinError.innerText = userMessage(data.error, "Could not sign in. Check your PIN and try again.");
          pinError.classList.remove("hidden");
          return;
        }

        const sessionRes = await posFetch(`${API_BASE}/api/pos/auth/session`, { credentials: "include" });
        const sessionData = await sessionRes.json().catch(() => ({}));
        if (!sessionRes.ok || !sessionData.gate2Passed) {
          pinError.innerText = "Your sign-in couldn't be saved. Allow cookies for this site and try again.";
          pinError.classList.remove("hidden");
          return;
        }

        unlockModal();
        loadInitialData();
      } catch (err) {
        window.Honeybadger?.notify(err, {
          context: {
            page: "pos",
            action: "verify_pin",
          },
        });
        pinError.innerText = userMessage(err, "Couldn't connect. Please try again.");
        pinError.classList.remove("hidden");
      } finally {
        btnUnlockStation.disabled = false;
      }
    });

    async function lockStation() {
      try {
        await posFetch(`${API_BASE}/api/pos/auth/logout`, {
          method: "POST",
          credentials: "include",
        });
      } catch {}
      lockModal();
    }
    btnLockStation.addEventListener("click", () => lockStation());

    function loadInitialData() {
      loadCategories();

      loadActivityLog();
    }

    // 2. Categories & Tier Selection
    let categoryLoadActive = false;
    let activityLoadActive = false;
    let counterRetryTimer;
    function scheduleCounterReadRetry() {
      if (counterRetryTimer !== undefined || navigator.onLine === false ||
          document.visibilityState !== "visible" || !pinModal.classList.contains("hidden")) return;
      counterRetryTimer = setTimeout(() => {
        counterRetryTimer = undefined;
        refreshCounterReads();
      }, 5_000 + Math.floor(Math.random() * 1_000));
    }
    async function loadCategories() {
      if (categoryLoadActive || navigator.onLine === false) return;
      categoryLoadActive = true;
      try {
        const res = await posFetch("/api/pos/categories", { credentials: "include" }, counterReadDeadlineMs);
        if (res.status === 401 || res.status === 403) {
          categoriesReady = false;
          return;
        }
        if (res.redirected && !(res.headers.get("content-type") || "").includes("application/json")) {
          lockModal();
          return;
        }
        if ([502, 503, 504].includes(res.status)) scheduleCounterReadRetry();
        const data = await res.json();
        if (!res.ok || !Array.isArray(data.categories) || !data.categories.length) throw new Error("Ticket availability could not be loaded.");
        if (navigator.onLine === false) return;
        categoriesData = Object.fromEntries(data.categories.map(category => [category.id, category]));
        categoriesReady = true;
        readTransportFailures.delete("pos_load_categories");
        if (posErrorText.innerText === availabilityError) hideError();
      } catch (err) {
        categoriesReady = false;
        if (err.name === "PosReadTransportError") scheduleCounterReadRetry();
        reportReadFailure(err, "pos_load_categories");
        if (posFormError.classList.contains("hidden")) showError(availabilityError);
      } finally {
        categoryLoadActive = false;
        updateCartSummary();
      }
    }
    function refreshCounterReads() {
      if (!isProcessing && document.visibilityState === "visible" && pinModal.classList.contains("hidden")) {
        loadInitialData();
      }
    }
    setInterval(refreshCounterReads, 30_000);
    document.addEventListener("visibilitychange", refreshCounterReads);
    window.addEventListener("online", refreshCounterReads);
    window.addEventListener("offline", () => {
      categoriesReady = false;
      if (pinModal.classList.contains("hidden") && posFormError.classList.contains("hidden")) showError(availabilityError);
      updateCartSummary();
    });
    function setQuantity(catId, value) {
      if (isProcessing || !categoriesReady) return;
      const available = Number(categoriesData[catId]?.available_seats || 0);
      const otherCount = getTicketCount() - (categoryQuantities[catId] || 0);
      categoryQuantities[catId] = Math.max(0, Math.min(Math.floor(Number(value) || 0), available, 20 - otherCount));
      updateCartSummary();
    }
    catCards.forEach(card => {
      const catId = card.dataset.cat;
      const input = card.querySelector("[data-ticket-quantity]");
      input.addEventListener("change", () => setQuantity(catId, input.valueAsNumber));
      card.querySelector("[data-quantity-decrease]").addEventListener("click", () => setQuantity(catId, Number(input.value) - 1));
      card.querySelector("[data-quantity-increase]").addEventListener("click", () => setQuantity(catId, Number(input.value) + 1));
    });
    btnClearTickets.addEventListener("click", () => {
      if (isProcessing) return;
      Object.keys(categoryQuantities).forEach(id => delete categoryQuantities[id]);
      updateCartSummary();
    });
    const offerPrices = new Map([[1000, 890], [2000, 1780], [3000, 2670], [5000, 4450]]);

    function checkoutPrice(categoryId, paymentMethod, applyDiscount, apply1516Offer = false, quantity = 1) {
      if (paymentMethod === "COMPLIMENTARY") return 0;
      const original = Number(categoriesData[categoryId]?.price || 0);
      if (apply1516Offer) {
        if (original === 2000) return 1500;
        if (original === 1000 && quantity >= 4) return 800;
        if (original === 1000 && quantity >= 2) return 900;
        return original;
      }
      return applyDiscount ? offerPrices.get(original) ?? original : original;
    }

    discountCheckbox.addEventListener("change", () => {
      if (discountCheckbox.checked) offer1516Checkbox.checked = false;
      updateCartSummary();
    });
    offer1516Checkbox.addEventListener("change", () => {
      if (offer1516Checkbox.checked) discountCheckbox.checked = false;
      updateCartSummary();
    });
    function updateCartSummary() {
      if (currentPaymentMethod === "COMPLIMENTARY") discountCheckbox.checked = false;
      discountCheckbox.disabled = isProcessing || currentPaymentMethod === "COMPLIMENTARY";
      const canUseOffer = currentPaymentMethod !== "COMPLIMENTARY";
      if (!canUseOffer) offer1516Checkbox.checked = false;
      offer1516Checkbox.disabled = isProcessing || !canUseOffer;
      const apply1516Offer = offer1516Checkbox.checked;
      const applyDiscount = discountCheckbox.checked;
      const items = getItems();
      const count = getTicketCount();
      const total = items.reduce((sum, item) => sum + checkoutPrice(item.categoryId, currentPaymentMethod, applyDiscount, apply1516Offer, item.quantity) * item.quantity, 0);
      catCards.forEach(card => {
        const catId = card.dataset.cat;
        const quantity = categoryQuantities[catId] || 0;
        const available = Number(categoriesData[catId]?.available_seats || 0);
        const max = Math.max(0, Math.min(available, 20 - count + quantity));
        const input = card.querySelector("[data-ticket-quantity]");
        input.value = String(quantity);
        input.max = String(max);
        input.disabled = !categoriesReady || isProcessing || available <= 0;
        card.querySelector("[data-quantity-decrease]").disabled = !categoriesReady || isProcessing || quantity <= 0;
        card.querySelector("[data-quantity-increase]").disabled = !categoriesReady || isProcessing || quantity >= max;
        card.querySelector("[data-category-availability]").innerText = categoriesReady ? (available > 0 ? available + " available" : "Sold out") : "Availability unavailable";
        card.classList.toggle("is-selected", quantity > 0);
        card.classList.toggle("is-sold-out", categoriesReady && available <= 0);
        card.querySelector("[data-category-availability]").classList.toggle("sold-out", categoriesReady && available <= 0);
        card.classList.toggle("ring-2", quantity > 0);
        card.classList.toggle("ring-cyan-600", quantity > 0);
        const badge = card.querySelector(".cat-badge-count");
        if (badge) { badge.innerText = quantity; badge.classList.toggle("hidden", !quantity); }
      });
      selectedTicketPills.innerHTML = items.map(item => `<span class="px-3 py-1 rounded-lg bg-white/10">${escapeHtml(categoriesData[item.categoryId]?.name || item.categoryId)} × ${item.quantity}</span>`).join("") || "No tickets selected yet.";
      document.getElementById("pos-order-lines").innerHTML = items.map(item => {
        const price = checkoutPrice(item.categoryId, currentPaymentMethod, applyDiscount, apply1516Offer, item.quantity) * item.quantity;
        return '<div class="receipt-line"><span>' + escapeHtml(categoriesData[item.categoryId]?.name || item.categoryId) + '<small>× ' + item.quantity + '</small></span><span>' + price.toLocaleString() + '</span></div>';
      }).join("") || "<p>Choose tickets to begin.</p>";
      document.getElementById("pos-comp-note").hidden = currentPaymentMethod !== "COMPLIMENTARY";
      posUnitCalc.innerText = `${count} passes selected`;
      posTotalAmount.innerText = `LKR ${total.toLocaleString()}`;
      btnIssuePass.disabled = !categoriesReady || !count || isProcessing;
    }

    // 5. Payment Method Selection    // 5. Payment Method Selection
    payBtns.forEach(b => {
      b.addEventListener("click", () => {
        if (isProcessing) return;
        payBtns.forEach(p => {
          p.classList.remove("active", "border-slate-900", "bg-slate-900", "text-white");
          p.classList.add("border-slate-200", "bg-slate-50", "text-slate-700");
          p.setAttribute("aria-pressed", "false");
        });
        b.classList.add("active", "border-slate-900", "bg-slate-900", "text-white");
        b.classList.remove("border-slate-200", "bg-slate-50", "text-slate-700");
        b.setAttribute("aria-pressed", "true");
        currentPaymentMethod = b.dataset.pay;
        updateCartSummary();
      });
    });

    // 6. Form Submission & Direct Digital Issuance
    let pendingIssuanceData = null;

    posIssueForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (isProcessing) return;

      const itemsPayload = getItems();
      const totalCount = getTicketCount();
      if (!categoriesReady || totalCount === 0) {
        showError("Please choose a ticket category and count.");
        return;
      }

      const attendeeName = document.getElementById("pos-name").value.trim();
      const attendeePhone = document.getElementById("pos-phone").value.trim();
      const attendeeEmail = document.getElementById("pos-email").value.trim() || undefined;
      const attendeeNic = document.getElementById("pos-nic").value.trim() || undefined;

      if (!attendeeName || !attendeePhone) {
        showError("Attendee Name and Mobile Phone are required.");
        return;
      }

      hideError();

      const breakdownParts = itemsPayload.map(item => `${categoriesData[item.categoryId]?.name || item.categoryId} × ${item.quantity}`);
      const apply1516Offer = offer1516Checkbox.checked && currentPaymentMethod !== "COMPLIMENTARY";
      const applyDiscount = discountCheckbox.checked && currentPaymentMethod !== "COMPLIMENTARY";
      const totalAmount = itemsPayload.reduce((sum, item) => sum + checkoutPrice(item.categoryId, currentPaymentMethod, applyDiscount, apply1516Offer, item.quantity) * item.quantity, 0);
      const discounted = currentPaymentMethod !== "COMPLIMENTARY" && itemsPayload.some(item =>
        checkoutPrice(item.categoryId, currentPaymentMethod, applyDiscount, apply1516Offer, item.quantity) < Number(categoriesData[item.categoryId]?.price || 0));

      const payMethodNames = {
        CASH: "Cash",
        CARD: "Card POS",
        COMPLIMENTARY: "Complimentary",
      };

      pendingIssuanceData = {
        itemsPayload,
        attendeeName,
        attendeePhone,
        attendeeEmail,
        attendeeNic,
        paymentMethod: currentPaymentMethod,
        applyDiscount: discounted && applyDiscount,
        apply1516Offer: discounted && apply1516Offer,
        expectedAmount: totalAmount,
      };

      if (preIssueName) preIssueName.innerText = discounted ? (apply1516Offer ? "(15/16 Offer) " + attendeeName : attendeeName + " (11.11 Discount)") : attendeeName;
      if (preIssuePhone) preIssuePhone.innerText = attendeePhone;
      if (preIssueBreakdown) preIssueBreakdown.innerText = breakdownParts.join(", ") || `${totalCount} passes`;
      if (preIssuePaymethod) preIssuePaymethod.innerText = payMethodNames[currentPaymentMethod] || currentPaymentMethod;
      if (preIssueAmount) preIssueAmount.innerText = `LKR ${totalAmount.toLocaleString()}`;

      if (preIssueModal) {
        preIssueModal.classList.remove("hidden");
        cancelPreIssueBtn?.focus();
      }
    });

    cancelPreIssueBtn?.addEventListener("click", () => {
      preIssueModal?.classList.add("hidden");
      pendingIssuanceData = null;
    });

    preIssueModal?.addEventListener("click", (e) => {
      if (e.target === preIssueModal) {
        preIssueModal.classList.add("hidden");
        pendingIssuanceData = null;
      }
    });

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && preIssueModal && !preIssueModal.classList.contains("hidden")) {
        preIssueModal.classList.add("hidden");
        pendingIssuanceData = null;
      }
    });

    confirmPreIssueBtn?.addEventListener("click", async () => {
      if (!pendingIssuanceData || isProcessing || confirmPreIssueBtn.disabled) return;
      if (!categoriesReady) {
        preIssueModal?.classList.add("hidden");
        pendingIssuanceData = null;
        showError(availabilityError);
        return;
      }
      const dataToIssue = pendingIssuanceData;
      confirmPreIssueBtn.disabled = true;
      if (cancelPreIssueBtn) cancelPreIssueBtn.disabled = true;
      confirmPreIssueBtn.innerText = "Issuing Passes...";

      try {
        preIssueModal?.classList.add("hidden");
        await executePosIssuance(dataToIssue);
        pendingIssuanceData = null;
      } finally {
        confirmPreIssueBtn.disabled = false;
        if (cancelPreIssueBtn) cancelPreIssueBtn.disabled = false;
        confirmPreIssueBtn.innerText = "Confirm & Issue Passes";
      }
    });

    let lastIssuanceIntent = null;

    async function executePosIssuance(data) {
      const { itemsPayload, attendeeName, attendeePhone, attendeeEmail, attendeeNic, paymentMethod, applyDiscount, apply1516Offer, expectedAmount } = data;
      hideError();
      acquireStateLock();
      let awaitingConfirmation = false;

      try {
        const payload = {
          items: itemsPayload,
          attendeeName,
          attendeePhone,
          attendeeEmail,
          attendeeNic,
          paymentMethod,
          ...(applyDiscount ? { applyDiscount } : {}),
          ...(apply1516Offer ? { apply1516Offer } : {}),
          expectedAmount,
          notes: `Box Office Issuance (${paymentMethod})`,
        };
        const payloadDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(payload)));
        const fingerprint = Array.from(new Uint8Array(payloadDigest), (byte) => byte.toString(16).padStart(2, "0")).join("");
        let prior = lastIssuanceIntent;
        try {
          prior ??= JSON.parse(sessionStorage.getItem("viramayak_pos_intent") || "null");
        } catch { /* Storage restrictions must not block issuance. */ }
        const idempotencyKey = prior?.fingerprint === fingerprint && typeof prior.key === "string"
          ? prior.key : crypto.randomUUID();
        lastIssuanceIntent = { fingerprint, key: idempotencyKey };
        try {
          sessionStorage.setItem("viramayak_pos_intent", JSON.stringify(lastIssuanceIntent));
        } catch { /* Same-page retries can still use the in-memory intent. */ }
        payload.idempotencyKey = idempotencyKey;

        awaitingConfirmation = true;
        const res = await posFetch(`${API_BASE}/api/pos/issue`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          credentials: "include",
          body: JSON.stringify(payload),
        }, 45_000);

        const resData = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (res.status === 409) {
            await loadCategories();
            showError(resData.error || "Ticket availability changed. Review the counts and retry.");
            return;
          }

          if (res.status < 500) {
            showError(resData.error || "Could not issue tickets. Please check your inputs.");
            return;
          }

          throw new Error(resData.error || "Could not issue tickets. Please try again.");
        }

        if (!resData.order?.referenceCode) throw new Error("Invalid POS issuance confirmation");
        awaitingConfirmation = false;
        handleIssuanceSuccess(resData.order);
        lastIssuanceIntent = null;
        try { sessionStorage.removeItem("viramayak_pos_intent"); } catch { /* Optional storage. */ }
      } catch (err) {
        window.Honeybadger?.notify(err, {
          context: {
            page: "pos",
            action: "pos_issue_tickets",
            paymentMethod,
            confirmationPending: awaitingConfirmation,
          },
        });
        showError(awaitingConfirmation
          ? "Sale status is unconfirmed. Check Recent activity before collecting payment again. If you retry, keep the sale details and ticket counts the same."
          : "Could not issue tickets. Please try again.");
      } finally {
        releaseStateLock();
      }
    }

    function handleIssuanceSuccess(order) {
      activeOrderRef = order.referenceCode;
      confirmRefCode.innerText = `Ref: ${order.referenceCode}`;
      confirmCustomerName.innerText = order.attendeeName;
      confirmCustomerPhone.innerText = order.attendeePhone;
      confirmPaymentMethod.innerText = order.paymentMethod;
      confirmAmount.innerText = `LKR ${Number(order.totalAmount || 0).toLocaleString()}`;

      confirmCategoriesList.innerHTML = (order.tickets || []).map(ticket => `<span class="px-2 py-1 rounded bg-emerald-100 text-emerald-800 text-xs">${escapeHtml(ticket.categoryName)}</span>`).join("");

      confirmationModal.classList.remove("hidden");
      confirmDismissBtn.focus();

      posIssueForm.reset();
      Object.keys(categoryQuantities).forEach(id => delete categoryQuantities[id]);
      updateCartSummary();
      loadActivityLog();
      void loadCategories();
    }

    confirmDismissBtn.addEventListener("click", () => {
      confirmationModal.classList.add("hidden");
      document.getElementById("pos-name").focus();
    });

    confirmationModal.addEventListener("keydown", (event) => {
      if (event.key === "Escape") confirmDismissBtn.click();
    });

    confirmPrintBtn.addEventListener("click", () => {
      if (activeOrderRef) {
        window.open(`/api/pos/tickets/pdf?ref=${encodeURIComponent(activeOrderRef)}`, "_blank", "noopener,noreferrer");
      }
    });

    // 7. Activity Log
    // Activity controls operate only on the existing staff feed; no extra requests per page.
    let activityEntries = [];
    let revokedActivityEntries = null;
    let activityPage = 1;
    let activityHasLoaded = false;
    const activitySearch = document.getElementById("activity-search");
    const activitySort = document.getElementById("activity-sort");
    const activityPageSize = document.getElementById("activity-page-size");
    const activityPageSelect = document.getElementById("activity-page");
    let activityFilter = "all";

    function activityTimestamp(entry) {
      const raw = entry.activityAt || entry.createdAt;
      if (typeof raw !== "string" || !raw) return 0;
      const value = Date.parse(raw.replace(" ", "T") + (/Z$|[+-]\d\d:\d\d$/.test(raw) ? "" : "Z"));
      return Number.isFinite(value) ? value : 0;
    }

    function buildActivityPage(entries, options) {
      const query = String(options.search || "").trim().toLowerCase();
      const matching = entries.filter(entry => {
        const revoked = entry.eventType === "ORDER_REVOKED" || entry.status === "REVOKED";
        return (options.filter === "all" || (options.filter === "revoked" ? revoked : !revoked)) &&
          (!query || [entry.attendeeName, entry.referenceCode].some(value => String(value || "").toLowerCase().includes(query)));
      });
      const amount = entry => Number.isFinite(Number(entry.amountDue)) ? Number(entry.amountDue) : 0;
      matching.sort((a, b) => {
        let order;
        if (options.sort === "oldest") order = activityTimestamp(a) - activityTimestamp(b);
        else if (options.sort === "amount-high") order = amount(b) - amount(a);
        else if (options.sort === "amount-low") order = amount(a) - amount(b);
        else if (options.sort === "name") order = String(a.attendeeName || "").localeCompare(String(b.attendeeName || ""));
        else order = activityTimestamp(b) - activityTimestamp(a);
        return order || String(a.id || a.referenceCode || "").localeCompare(String(b.id || b.referenceCode || ""));
      });
      const size = [5, 10, 20].includes(Number(options.pageSize)) ? Number(options.pageSize) : 5;
      const pages = Math.max(1, Math.ceil(matching.length / size));
      const page = Math.max(1, Math.min(Number.isSafeInteger(options.page) ? options.page : 1, pages));
      const start = (page - 1) * size;
      return { entries: matching.slice(start, start + size), total: matching.length, pages, page, start };
    }

    function renderActivityEntry(entry) {
      const revoked = entry.eventType === "ORDER_REVOKED";
      const subsequentlyRevoked = !revoked && entry.status === "REVOKED";
      const label = revoked ? "Revoked" : subsequentlyRevoked ? "Sale · revoked later" : "Issued";
      const name = escapeHtml(entry.attendeeName || "Customer");
      const items = Array.isArray(entry.items) ? entry.items : [];
      const breakdown = items.map(item => (item.name || categoriesData[item.categoryId]?.name || item.categoryId) + " × " + item.quantity).join(", ");
      const timestamp = activityTimestamp(entry);
      const time = timestamp ? new Date(timestamp).toLocaleString("en-GB", { timeZone: "Asia/Colombo", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "Time unavailable";
      const amount = Number.isFinite(Number(entry.amountDue)) ? Number(entry.amountDue) : 0;
      const paymentLabel = entry.paymentMethod === "COMPLIMENTARY" ? "Comp." : entry.paymentMethod === "CARD" ? "Card" : entry.paymentMethod === "CASH" ? "Cash" : entry.paymentMethod || "—";
      const paymentIcon = entry.paymentMethod === "COMPLIMENTARY" ? "gift" : entry.paymentMethod === "CARD" ? "card" : "cash";
      const detail = revoked ? '<div class="activity-row-detail">' + escapeHtml(entry.reason || "No reason recorded") + (entry.operator ? " · " + escapeHtml(entry.operator) : "") + '</div>' : "";
      return '<tr><td><div class="customer-cell"><span class="customer-initial">' + escapeHtml(String(entry.attendeeName || "C").trim().slice(0, 1)) + '</span><div><strong>' + name + '</strong><span class="reference">' + escapeHtml(entry.referenceCode || "—") + '</span></div></div>' + detail + '</td><td>' + escapeHtml(String(entry.quantity || 0)) + (Number(entry.quantity) === 1 ? ' ticket' : ' tickets') + '<span class="ticket-detail" title="' + escapeHtml(breakdown) + '">' + escapeHtml(breakdown || "Category unavailable") + '</span></td><td><span class="payment-pill"><svg aria-hidden="true"><use href="#' + paymentIcon + '"/></svg>' + escapeHtml(paymentLabel) + '</span></td><td class="numeric"><span class="amount' + (revoked || subsequentlyRevoked ? ' void' : '') + '">' + amount.toLocaleString() + '</span></td><td><span class="row-status' + (revoked || subsequentlyRevoked ? ' revoked' : '') + '">' + label + '</span><span class="row-time">' + escapeHtml(time) + '</span></td></tr>';
    }

    function renderActivityLog() {
      const entries = activityFilter === "revoked" ? (revokedActivityEntries || activityEntries) : activityEntries;
      const result = buildActivityPage(entries, { filter: activityFilter, search: activitySearch.value, sort: activitySort.value, pageSize: activityPageSize.value, page: activityPage });
      activityPage = result.page;
      posAuditCount.innerText = String(entries.length);
      posAuditList.innerHTML = result.entries.map(renderActivityEntry).join("");
      document.getElementById("empty-activity").hidden = result.total > 0;
      document.getElementById("empty-description").innerText = activitySearch.value.trim() ? "Try a different name or reference." : "New sales will appear here.";
      document.getElementById("activity-results").innerText = result.total ? "Showing " + (result.start + 1) + "–" + (result.start + result.entries.length) + " of " + result.total + " loaded entries" : "0 loaded entries";
      activityPageSelect.innerHTML = Array.from({ length: result.pages }, (_, index) => '<option value="' + (index + 1) + '">' + (index + 1) + '</option>').join("");
      activityPageSelect.value = String(activityPage);
      activityPageSelect.disabled = result.total === 0;
      document.getElementById("activity-page-total").innerText = "of " + result.pages;
      document.getElementById("activity-prev").disabled = activityPage === 1;
      document.getElementById("activity-next").disabled = activityPage === result.pages;
    }

    function changeActivityView() {
      activityPage = 1;
      renderActivityLog();
      document.querySelector(".activity-scroll").scrollTop = 0;
    }
    activitySearch.addEventListener("input", changeActivityView);
    activitySort.addEventListener("change", changeActivityView);
    activityPageSize.addEventListener("change", changeActivityView);
    document.querySelectorAll("[data-filter]").forEach(button => button.addEventListener("click", () => {
      activityFilter = button.dataset.filter;
      document.querySelectorAll("[data-filter]").forEach(other => { other.classList.toggle("selected", other === button); other.setAttribute("aria-pressed", String(other === button)); });
      changeActivityView();
      void loadActivityLog();
    }));
    document.getElementById("activity-prev").addEventListener("click", () => { activityPage--; renderActivityLog(); document.querySelector(".activity-scroll").scrollTop = 0; });
    document.getElementById("activity-next").addEventListener("click", () => { activityPage++; renderActivityLog(); document.querySelector(".activity-scroll").scrollTop = 0; });
    activityPageSelect.addEventListener("change", () => { activityPage = Number(activityPageSelect.value); renderActivityLog(); document.querySelector(".activity-scroll").scrollTop = 0; });
    document.getElementById("refresh-activity").addEventListener("click", () => { void loadActivityLog(); });
    document.getElementById("retry-activity").addEventListener("click", () => { void loadActivityLog(); });

    async function loadActivityLog() {
      if (activityLoadActive || navigator.onLine === false) return;
      activityLoadActive = true;
      const requestedView = activityFilter === "revoked" ? "revoked" : "all";
      document.getElementById("refresh-activity").disabled = true;
      try {
        const res = await posFetch(API_BASE + "/api/pos/activity" + (requestedView === "revoked" ? "?view=revoked" : ""), { credentials: "include" }, counterReadDeadlineMs);
        if (res.status === 401 || res.status === 403) return;
        if (res.redirected && !(res.headers.get("content-type") || "").includes("application/json")) {
          lockModal();
          throw new Error("Staff session needs to be renewed.");
        }
        if ([502, 503, 504].includes(res.status)) scheduleCounterReadRetry();
        if (!res.ok) throw new Error("Counter activity refresh failed (" + res.status + ").");
        const data = await res.json().catch(() => ({}));
        if (!Array.isArray(data.activities)) throw new Error("Counter activity response is invalid.");
        if (requestedView === "revoked") revokedActivityEntries = data.activities;
        else activityEntries = data.activities;
        if (requestedView === "all") activityHasLoaded = true;
        readTransportFailures.delete("pos_load_activity");
        renderActivityLog();
        if (requestedView !== (activityFilter === "revoked" ? "revoked" : "all")) return;
        document.getElementById("activity-error").hidden = true;
        document.getElementById("updated-label").innerText = "Updated " + new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Colombo", hour: "2-digit", minute: "2-digit" });
      } catch (err) {
        if (requestedView !== (activityFilter === "revoked" ? "revoked" : "all")) return;
        if (err.name === "PosReadTransportError") scheduleCounterReadRetry();
        document.getElementById("activity-error").hidden = false;
        document.getElementById("activity-results").innerText = (requestedView === "revoked" ? revokedActivityEntries !== null : activityHasLoaded) ? "Refresh unavailable — showing previous activity" : "Activity unavailable. Please retry.";
        reportReadFailure(err, "pos_load_activity");
      } finally {
        activityLoadActive = false;
        document.getElementById("refresh-activity").disabled = false;
        if (requestedView !== (activityFilter === "revoked" ? "revoked" : "all")) void loadActivityLog();
      }
    }

    // State lock helpers
    function acquireStateLock() {
      isProcessing = true;
      discountCheckbox.disabled = true;
      offer1516Checkbox.disabled = true;
      posLoadingOverlay.classList.remove("hidden");
      btnIssuePass.disabled = true;
    }

    function releaseStateLock() {
      isProcessing = false;
      posLoadingOverlay.classList.add("hidden");
      updateCartSummary();
    }

    function showError(msg) {
      posErrorText.innerText = userMessage(msg, "Could not issue tickets. Please try again.");
      posFormError.classList.remove("hidden");
    }

    function hideError() {
      posFormError.classList.add("hidden");
    }

    function showToast(msg, type = "info") {
      const toast = document.getElementById("pos-toast");
      const msgEl = document.getElementById("pos-toast-msg");
      const iconEl = document.getElementById("pos-toast-icon");
      if (!toast || !msgEl) return;

      msgEl.innerText = msg;
      iconEl.innerText = type === "success" ? "✓" : (type === "warning" ? "!" : "i");
      toast.classList.remove("hidden");
      setTimeout(() => { toast.classList.add("hidden"); }, 4000);
    }

    document.getElementById("pos-toast-close")?.addEventListener("click", () => {
      document.getElementById("pos-toast")?.classList.add("hidden");
    });

    // Run on mount
    initSession();

// SPDX-License-Identifier: MPL-2.0
import { API_BASE, apiFetch, userMessage } from "../lib/api";
import { $isLoadedStore } from "@clerk/astro/client";
import { renderPrintableA4Html } from "../lib/ticket-pass-engine";

const root = (document.getElementById("print-container") ||
  document.getElementById("print-sheet-root"))!;
const urlParams = new URLSearchParams(window.location.search);
const refCode = urlParams.get("ref")?.trim().toUpperCase();
const autoPrint = urlParams.get("autoprint") === "1";

if (!refCode) {
  root.innerHTML = `
        <div style="padding: 40px; text-align: center; color: #B91C1C;">
          <h2 style="font-size: 1.25rem; font-weight: 700; margin-bottom: 8px;">Missing Booking Reference</h2>
          <p style="margin-bottom: 16px; color: #64748B;">Please specify a booking reference code to view printable passes.</p>
          <a href="/my-tickets" style="color: #0284C7; font-weight: bold; text-decoration: none;">&larr; Return to My Tickets</a>
        </div>
      `;
} else {
  initPassLoading(refCode);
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

async function getClerkToken(): Promise<string> {
  for (let i = 0; i < 15; i++) {
    try {
      const clerk = (window as any).Clerk;
      if (clerk?.session) {
        const token = await clerk.session.getToken();
        if (token) return token;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  return "";
}

async function initPassLoading(ref: string) {
  // Otherwise wait for Clerk to load
  let loaded = false;
  const unsubscribe = $isLoadedStore.subscribe(async (isLoaded) => {
    if (!isLoaded || loaded) return;
    loaded = true;
    const token = await getClerkToken();
    await loadTickets(ref, token);
  });

  // Fallback timeout after 3s if Clerk takes too long
  setTimeout(async () => {
    if (!loaded) {
      loaded = true;
      try {
        unsubscribe();
      } catch {}
      const token = await getClerkToken();
      await loadTickets(ref, token);
    }
  }, 3000);
}

async function loadTickets(ref: string, token: string = "") {
  const safeRef = ref.trim().toUpperCase();
  if (!token) {
    const signInUrl = `/sign-in?redirect_url=${encodeURIComponent(`/tickets/print?ref=${safeRef}`)}`;
    root.innerHTML = `
            <div style="padding:40px;text-align:center;color:#475569;">
              <h2 style="font-size:1.25rem;font-weight:700;margin-bottom:8px;">Sign in to view your passes</h2>
              <p style="margin-bottom:16px;">Your sign-in session is missing or expired.</p>
              <a href="${escapeHtml(signInUrl)}" style="color:#0284C7;font-weight:bold;text-decoration:none;">Sign in and return to printing</a>
            </div>`;
    return;
  }
  try {
    const headers: Record<string, string> = {};
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }

    const res = await apiFetch(`${API_BASE}/api/order/status?ref=${encodeURIComponent(safeRef)}`, {
      headers,
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok || !data.order) {
      throw new Error(data.error || "Order not found");
    }

    if (data.order.status !== "APPROVED") {
      root.innerHTML = `
            <div style="padding: 40px; text-align: center; color: #92400E; background: #FEF3C7; border-radius: 12px; border: 1px solid #FCD34D;">
              <h2 style="font-size: 1.25rem; font-weight: 700; margin-bottom: 8px;">Payment Verification Pending</h2>
              <p style="margin-bottom: 8px;">Passes for booking <strong>${escapeHtml(safeRef)}</strong> are currently being verified by our finance team.</p>
              <p style="margin-bottom: 16px; font-size: 0.875rem; color: #B45309;">Once approved, printable vouchers will be available here.</p>
              <a href="/my-tickets?ref=${encodeURIComponent(safeRef)}" style="color: #0284C7; font-weight: bold; text-decoration: none; display: inline-block;">Check Status in Portal &rarr;</a>
            </div>
          `;
      return;
    }

    const tickets = data.tickets || [];
    if (tickets.length === 0) {
      root.innerHTML = `<div style="padding: 40px; text-align: center; color: #64748B;">No tickets issued for this order.</div>`;
      return;
    }

    // Render printable A4 markup into page
    const fullHtml = renderPrintableA4Html(data.order, tickets);

    // Extract all .page-sheet contents and stylesheet from renderPrintableA4Html
    const parser = new DOMParser();
    const doc = parser.parseFromString(fullHtml, "text/html");
    const sheetElements = doc.querySelectorAll(".page-sheet");
    const styleTag = doc.querySelector("style");

    if (styleTag) {
      const prev = document.getElementById("injected-printable-css");
      if (prev) prev.remove();
      styleTag.id = "injected-printable-css";
      document.head.appendChild(styleTag);
    }

    if (sheetElements.length > 0) {
      root.innerHTML = Array.from(sheetElements)
        .map((el) => el.outerHTML)
        .join("\n");
    } else {
      root.innerHTML = doc.body.innerHTML;
    }

    if (autoPrint) {
      setTimeout(() => {
        window.print();
      }, 600);
    }
  } catch (err: any) {
    console.error("Failed to render printable passes:", err);
    (window as any).Honeybadger?.notify(err, {
      context: {
        page: "tickets/print",
        ref,
        hasToken: !!token,
      },
    });
    root.innerHTML = `
          <div style="padding: 40px; text-align: center; color: #B91C1C; background: #FEF2F2; border-radius: 12px; border: 1px solid #FECACA;">
            <h2 style="font-size: 1.25rem; font-weight: 700; margin-bottom: 8px;">Unable to load passes</h2>
            <p style="margin-bottom: 16px; color: #7F1D1D;">${escapeHtml(userMessage(err, "We couldn't load your tickets. Please try again."))}</p>
            <a href="/my-tickets" style="color: #0284C7; font-weight: bold; text-decoration: none;">&larr; Return to My Tickets</a>
          </div>
        `;
  }
}

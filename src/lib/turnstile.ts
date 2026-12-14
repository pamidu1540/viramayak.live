// SPDX-License-Identifier: MPL-2.0
type TurnstileApi = {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      execution: "execute";
      appearance: "interaction-only";
      theme: "light";
      size: "flexible" | "compact";
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => boolean;
      "timeout-callback": () => void;
      "before-interactive-callback": () => void;
    },
  ): string;
  execute(widgetId: string): void;
  reset(widgetId: string): void;
};

/** One widget per checkout, with a fresh single-use token for every booking attempt. */
export function createBookingVerification(
  container: HTMLElement | null,
  status: HTMLElement | null,
  interaction: { onRequired: () => void; onComplete: () => void },
) {
  const browser = window as Window & { turnstile?: TurnstileApi };
  let widgetId: string | undefined;
  let loading: Promise<void> | undefined;
  let awaitingInteraction = false;
  let pending: { resolve: (token: string) => void; reject: (error: Error) => void } | undefined;
  const message = (text: string) => {
    if (status) {
      status.textContent = text;
      status.classList.toggle("hidden", !text);
    }
  };
  const fail = (text: string) => {
    message(text);
    pending?.reject(new Error(text));
    pending = undefined;
  };

  async function initialize(): Promise<void> {
    if (!container?.dataset.sitekey)
      throw new Error("Booking verification is unavailable. Please reload and retry.");
    if (widgetId !== undefined) return;
    if (!browser.turnstile) {
      loading ??= new Promise<void>((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        const timer = window.setTimeout(() => {
          script.remove();
          reject(new Error("Security check could not load. Check your connection and retry."));
        }, 20_000);
        script.addEventListener(
          "load",
          () => {
            window.clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
        script.addEventListener(
          "error",
          () => {
            window.clearTimeout(timer);
            script.remove();
            reject(new Error("Security check could not load. Check your connection and retry."));
          },
          { once: true },
        );
        document.head.appendChild(script);
      }).catch((error) => {
        loading = undefined;
        throw error;
      });
      await loading;
    }
    if (!browser.turnstile)
      throw new Error("Security check is unavailable. Please reload and retry.");
    widgetId = browser.turnstile.render(container, {
      sitekey: container.dataset.sitekey,
      action: "booking_create",
      execution: "execute",
      appearance: "interaction-only",
      theme: "light",
      size: container.clientWidth < 300 ? "compact" : "flexible",
      callback: (token) => {
        message("");
        if (awaitingInteraction) interaction.onComplete();
        awaitingInteraction = false;
        pending?.resolve(token);
        pending = undefined;
      },
      "expired-callback": () => fail("Security check expired. Please retry."),
      "error-callback": () => {
        fail("Security check failed. Please retry.");
        return true;
      },
      "timeout-callback": () => fail("Security check timed out. Please retry."),
      "before-interactive-callback": () => {
        awaitingInteraction = true;
        interaction.onRequired();
        message("Please confirm below to continue.");
        container.scrollIntoView({ block: "nearest" });
      },
    });
  }

  return {
    async getToken(): Promise<string> {
      message("");
      await initialize();
      return new Promise<string>((resolve, reject) => {
        const timer = window.setTimeout(
          () => fail("Security check timed out. Please retry."),
          120_000,
        );
        pending = {
          resolve: (token) => {
            window.clearTimeout(timer);
            resolve(token);
          },
          reject: (error) => {
            window.clearTimeout(timer);
            reject(error);
          },
        };
        try {
          browser.turnstile!.execute(widgetId!);
        } catch {
          fail("Security check could not start. Please retry.");
        }
      });
    },
    reset(): void {
      awaitingInteraction = false;
      if (widgetId !== undefined) {
        try {
          browser.turnstile?.reset(widgetId);
        } catch {
          /* Next attempt reports availability. */
        }
      }
      message("");
    },
  };
}

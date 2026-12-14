// SPDX-License-Identifier: MPL-2.0
import type { SignInProps } from "@clerk/astro/types";

/** Override the dashboard logo consistently inside both authentication forms. */
export const clerkBrandAppearance = {
  options: {
    logoImageUrl: "/assets/wiramayak-logo2.png",
  },
} satisfies NonNullable<SignInProps["appearance"]>;

/** Preserve the Clerk cards; the surrounding page supplies only navigation. */
export const clerkAuthAppearance = {
  ...clerkBrandAppearance,
  variables: {
    colorPrimary: "#0369a1",
    colorBackground: "#ffffff",
    colorText: "#0f172a",
    colorTextSecondary: "#475569",
    colorInputBackground: "#FAF8F5",
    colorInputText: "#0f172a",
    borderRadius: "1rem",
  },
  elements: {
    card: "border-2 border-[#E8E1D7] shadow-xl bg-white rounded-3xl p-6 sm:p-8",
    headerTitle: "text-xl font-bold font-serif text-slate-900",
    headerSubtitle: "text-xs text-slate-500",
    formButtonPrimary:
      "bg-sky-700 hover:bg-sky-800 text-white font-bold text-xs tracking-wide py-3 rounded-xl shadow-md transition-all",
    formFieldInput:
      "border border-[#E8E1D7] focus:border-sky-500 focus:ring-2 focus:ring-sky-200 rounded-xl bg-[#FAF8F5]",
    footerActionLink: "text-sky-700 hover:text-sky-800 font-bold",
    socialButtonsBlockButton:
      "border border-[#E8E1D7] hover:bg-[#FAF8F5] rounded-xl text-slate-700 font-semibold text-xs",
    dividerLine: "bg-[#E8E1D7]",
    dividerText: "text-xs text-slate-400 font-medium",
  },
} satisfies NonNullable<SignInProps["appearance"]>;

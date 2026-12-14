// SPDX-License-Identifier: MPL-2.0
/** Deployment-owned public details, visible to website visitors. */
export const paymentAccount = {
  bank: import.meta.env.PUBLIC_PAYMENT_BANK_NAME || "",
  name: import.meta.env.PUBLIC_PAYMENT_ACCOUNT_NAME || "",
  number: import.meta.env.PUBLIC_PAYMENT_ACCOUNT_NUMBER || "",
};

export const whatsappContacts = [1, 2, 3].flatMap((index) => {
  const name = import.meta.env[`PUBLIC_WHATSAPP_${index}_NAME`] || "Ticket support";
  const number = String(import.meta.env[`PUBLIC_WHATSAPP_${index}_NUMBER`] || "").replace(/\D/g, "");
  return /^\d{8,15}$/.test(number) ? [{ name, number, display: `+${number}` }] : [];
});

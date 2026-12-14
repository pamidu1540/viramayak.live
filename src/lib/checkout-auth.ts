// SPDX-License-Identifier: MPL-2.0
type CheckoutClerk = {
  user?: { id: string } | null;
  session?: { getToken(): Promise<string | null> } | null;
};

/** Obtain auth at the request boundary; a security challenge may outlive a JWT. */
export async function checkoutToken(
  clerk: CheckoutClerk | undefined,
  expectedUserId: string,
  timeoutMs = 8000,
): Promise<string> {
  const sameUser = () => Boolean(expectedUserId && clerk?.user?.id === expectedUserId);
  if (!sameUser() || !clerk?.session) throw new Error("Please sign in again to continue your saved checkout.");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const token = await Promise.race([
      clerk.session.getToken(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Sign-in took too long. Please retry your saved checkout.")), timeoutMs);
      }),
    ]);
    if (!token || !sameUser()) throw new Error("Please sign in again to continue your saved checkout.");
    return token;
  } finally {
    clearTimeout(timer);
  }
}

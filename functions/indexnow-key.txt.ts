// SPDX-License-Identifier: MPL-2.0
interface Env {
  INDEXNOW_KEY?: string;
}

const INDEXNOW_KEY_PATTERN = /^[A-Za-z0-9-]{8,128}$/;

export const onRequestGet = ({ env }: { env: Env }): Response => {
  const key = env.INDEXNOW_KEY?.trim();

  if (!key || !INDEXNOW_KEY_PATTERN.test(key)) {
    return new Response("Not found", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }

  return new Response(key, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
};

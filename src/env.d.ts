/// <reference path="../.astro/types.d.ts" />

type ClerkLocals = import("@clerk/astro/server").ClerkLocals;

declare namespace App {
  interface Locals extends ClerkLocals {
    mockRole?: string;
  }
}

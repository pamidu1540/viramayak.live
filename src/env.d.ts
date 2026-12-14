// SPDX-License-Identifier: MPL-2.0
/// <reference path="../.astro/types.d.ts" />

type ClerkLocals = import("@clerk/astro/server").ClerkLocals;

declare namespace App {
  interface Locals extends ClerkLocals {
    mockRole?: string;
  }
}

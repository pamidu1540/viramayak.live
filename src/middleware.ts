// SPDX-License-Identifier: MPL-2.0
import { clerkMiddleware } from "@clerk/astro/server";

export const onRequest = clerkMiddleware();

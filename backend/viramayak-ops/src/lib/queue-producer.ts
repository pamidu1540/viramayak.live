// SPDX-License-Identifier: MPL-2.0
import { publishOutboxTask } from "./task-outbox";
import type { BundledTaskMessage } from "../queue/consumer";
export type { BundledTaskMessage } from "../queue/consumer";

export async function dispatchBundledTask(
  env: any,
  _ctx: { waitUntil: (promise: Promise<any>) => void },
  message: BundledTaskMessage,
): Promise<void> {
  await publishOutboxTask(env, message);
}

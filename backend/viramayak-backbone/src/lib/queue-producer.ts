// SPDX-License-Identifier: MPL-2.0
import { publishOutboxTask } from "./task-outbox";
export interface BundledTaskMessage {
  eventId: string;
  eventType:
    "ORDER_CREATED" | "SLIP_UPLOADED" | "ORDER_APPROVED" | "ORDER_REJECTED" | "ORDER_CANCELLED";
  orderId: string;
  payload: {
    order?: any;
    slipKey?: string;
    receiptReplaced?: boolean;
    emailData?: any;
    drSyncPayload?: any;
  };
  actions: Array<"DISPATCH_EMAIL" | "SYNC_DR" | "RUN_SLIP_OCR" | "SEND_TELEGRAM_PENDING">;
  timestamp: number;
}

export async function dispatchBundledTask(
  env: any,
  _ctx: { waitUntil: (promise: Promise<any>) => void },
  message: BundledTaskMessage,
): Promise<void> {
  await publishOutboxTask(env, message);
}

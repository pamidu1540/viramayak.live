// SPDX-License-Identifier: MPL-2.0
package com.example.data

import androidx.room.Entity
import androidx.room.PrimaryKey
import com.google.gson.annotations.SerializedName

import androidx.room.ColumnInfo
import androidx.room.Index

@Entity(tableName = "tickets", indices = [Index(value = ["ticket_id"], unique = true)])
data class TicketEntity(
    @PrimaryKey
    @SerializedName(value = "qrPayload", alternate = ["qr_payload", "payload", "qr"])
    val qrPayload: String,

    @ColumnInfo(name = "ticket_id")
    val ticketId: String = "",

    @ColumnInfo(name = "reference_code")
    @SerializedName(value = "referenceCode", alternate = ["reference_code", "ref_code", "ref"])
    val referenceCode: String,

    @ColumnInfo(name = "token")
    val token: String = "",

    @ColumnInfo(name = "seat_number")
    val seatNumber: String = "",

    @SerializedName(value = "attendeeName", alternate = ["attendee_name", "name"])
    val attendeeName: String,

    @SerializedName(value = "ticketCategory", alternate = ["ticket_category", "category"])
    val ticketCategory: String, // e.g. "cat_vip", "cat_prem", "cat_gen", "cat_std"

    @SerializedName(value = "isScanned", alternate = ["is_scanned", "scanned"])
    val isScanned: Boolean = false,

    @SerializedName(value = "scannedAt", alternate = ["scanned_at"])
    val scannedAt: String? = null,

    @SerializedName(value = "scannedGate", alternate = ["scanned_gate", "gate_id", "gate"])
    val scannedGate: String? = null,

    @SerializedName(value = "isPendingSync", alternate = ["is_pending_sync"])
    val isPendingSync: Boolean = false,

    @ColumnInfo(name = "sync_conflict")
    val syncConflict: String? = null
)

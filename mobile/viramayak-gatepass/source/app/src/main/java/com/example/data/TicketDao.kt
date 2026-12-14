// SPDX-License-Identifier: MPL-2.0
package com.example.data

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import androidx.room.Update
import androidx.room.Transaction
import kotlinx.coroutines.flow.Flow

@Dao
interface TicketDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertAll(tickets: List<TicketEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insert(ticket: TicketEntity)

    @Query("SELECT * FROM tickets WHERE qrPayload = :qr LIMIT 1")
    suspend fun getTicketByQr(qr: String): TicketEntity?

    @Query("SELECT * FROM tickets WHERE qrPayload = :query OR ticket_id = :query OR token = :query OR reference_code = :query LIMIT 1")
    suspend fun getTicketByQrOrRef(query: String): TicketEntity?

    @Update
    suspend fun updateTicket(ticket: TicketEntity)

    @Query("SELECT * FROM tickets WHERE isPendingSync = 1 AND sync_conflict IS NULL")
    suspend fun getPendingSyncTickets(): List<TicketEntity>

    @Query("SELECT * FROM tickets")
    suspend fun getAllTickets(): List<TicketEntity>

    @Query("SELECT * FROM registry_state WHERE id = 1")
    suspend fun getRegistryState(): RegistryState?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun putRegistryState(state: RegistryState)

    @Transaction
    suspend fun activateRegistry(tickets: List<TicketEntity>, state: RegistryState): Int {
        mergeRegistry(tickets)
        putRegistryState(state)
        return tickets.size
    }

    @Query("DELETE FROM tickets WHERE isPendingSync = 0 AND isScanned = 0")
    suspend fun clearUnscannedRegistry()

    @Query("UPDATE tickets SET isScanned = 1, scannedAt = :time, scannedGate = :gate, isPendingSync = 1 WHERE ticket_id = :id AND isScanned = 0")
    suspend fun admitOffline(id: String, time: String, gate: String): Int

    @Query("UPDATE tickets SET isPendingSync = 0 WHERE ticket_id = :id")
    suspend fun confirmSynced(id: String)

    @Query("UPDATE tickets SET sync_conflict = :reason WHERE ticket_id = :id AND isPendingSync = 1")
    suspend fun recordSyncConflict(id: String, reason: String)

    @Query("SELECT * FROM tickets WHERE isPendingSync = 1 AND sync_conflict IS NOT NULL")
    fun observeSyncConflicts(): Flow<List<TicketEntity>>

    @Query("UPDATE tickets SET isPendingSync = 0 WHERE ticket_id = :id AND sync_conflict IS NOT NULL")
    suspend fun acknowledgeConflict(id: String)

    @Transaction
    suspend fun mergeRegistry(tickets: List<TicketEntity>): Int {
        val existing = getAllTickets().associateBy { it.ticketId }
        // Remove revoked passes absent from the authoritative snapshot, retaining admissions.
        clearUnscannedRegistry()
        val merged = tickets.mapNotNull { remote ->
            val local = existing[remote.ticketId]
            if (local?.isPendingSync == true || local?.syncConflict != null) null
            else if (local?.isScanned == true && !remote.isScanned) remote.copy(
                isScanned = true, scannedAt = local.scannedAt, scannedGate = local.scannedGate
            ) else remote
        }
        insertAll(merged)
        return merged.size
    }

    @Query("SELECT COUNT(*) FROM tickets WHERE scannedGate = :gateId AND isScanned = 1")
    suspend fun getShiftCount(gateId: String): Int

    @Query("SELECT COUNT(*) FROM tickets")
    suspend fun getTotalTicketsCount(): Int

    @Query("SELECT COUNT(*) FROM tickets WHERE isScanned = 1")
    suspend fun getTotalAdmittedCount(): Int

    @Query("SELECT COUNT(*) FROM tickets WHERE scannedGate = :gateId AND isScanned = 1")
    fun observeShiftCount(gateId: String): Flow<Int>

    @Query("SELECT COUNT(*) FROM tickets")
    fun observeTotalCount(): Flow<Int>

    @Query("SELECT COUNT(*) FROM tickets WHERE isPendingSync = 1")
    fun observePendingSyncCount(): Flow<Int>

    @Query("SELECT COUNT(*) FROM tickets WHERE isScanned = 1")
    fun observeTotalAdmittedCount(): Flow<Int>

    @Query("DELETE FROM tickets")
    suspend fun clearAll()
}

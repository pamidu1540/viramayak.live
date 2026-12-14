// SPDX-License-Identifier: MPL-2.0
package com.example

import com.example.data.TicketDao
import com.example.data.TicketEntity
import com.example.domain.GateRepository
import com.example.domain.ScanResult
import com.example.remote.*
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import retrofit2.Response
import java.io.IOException
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.test.resetMain
import com.example.presentation.GateViewModel
import okhttp3.ResponseBody.Companion.toResponseBody

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
@OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
class GateRepositoryRegressionTest {
    private class MemoryDao : TicketDao {
        val tickets = linkedMapOf<String, TicketEntity>()
        private var registryState: com.example.data.RegistryState? = null
        override suspend fun insertAll(tickets: List<TicketEntity>) { tickets.forEach { insert(it) } }
        override suspend fun insert(ticket: TicketEntity) { tickets[ticket.ticketId] = ticket }
        override suspend fun getTicketByQr(qr: String) = tickets.values.find { it.qrPayload == qr }
        override suspend fun getTicketByQrOrRef(query: String) = tickets.values.find {
            query in listOf(it.qrPayload, it.ticketId, it.token, it.referenceCode)
        }
        override suspend fun updateTicket(ticket: TicketEntity) { insert(ticket) }
        override suspend fun getPendingSyncTickets() = tickets.values.filter { it.isPendingSync && it.syncConflict == null }
        override suspend fun getAllTickets() = tickets.values.toList()
        override suspend fun clearUnscannedRegistry() { tickets.entries.removeAll { !it.value.isScanned && !it.value.isPendingSync } }
        override suspend fun admitOffline(id: String, time: String, gate: String): Int {
            val ticket = tickets[id] ?: return 0
            if (ticket.isScanned) return 0
            tickets[id] = ticket.copy(isScanned = true, scannedAt = time, scannedGate = gate, isPendingSync = true)
            return 1
        }
        override suspend fun confirmSynced(id: String) { tickets[id]?.let { tickets[id] = it.copy(isPendingSync = false) } }
        override suspend fun recordSyncConflict(id: String, reason: String) { tickets[id]?.let { tickets[id] = it.copy(syncConflict = reason) } }
        override fun observeSyncConflicts() = emptyFlow<List<TicketEntity>>()
        override suspend fun acknowledgeConflict(id: String) { tickets[id]?.let { tickets[id] = it.copy(isPendingSync = false) } }
        override suspend fun getShiftCount(gateId: String) = 0
        override suspend fun getTotalTicketsCount() = tickets.size
        override suspend fun getTotalAdmittedCount() = tickets.values.count { it.isScanned }
        override fun observeShiftCount(gateId: String) = emptyFlow<Int>()
        override fun observeTotalCount() = emptyFlow<Int>()
        override fun observePendingSyncCount() = emptyFlow<Int>()
        override fun observeTotalAdmittedCount() = emptyFlow<Int>()
        override suspend fun getRegistryState() = registryState
        override suspend fun putRegistryState(state: com.example.data.RegistryState) { registryState = state }
        override suspend fun clearAll() { tickets.clear() }
    }

    private open class OfflineApi : ApiService {
        val batches = mutableListOf<Int>()
        override suspend fun authenticateStation(): retrofit2.Response<Unit> = retrofit2.Response.success(Unit)
        override suspend fun registryPage(format: String, snapshot: String?, page: Int): Response<okhttp3.ResponseBody> =
            Response.success("[]".toResponseBody(), okhttp3.Headers.headersOf("Date", java.time.format.DateTimeFormatter.RFC_1123_DATE_TIME.format(java.time.ZonedDateTime.now(java.time.ZoneOffset.UTC))))
        override suspend fun queryPass(request: GateQueryRequest): Response<GateQueryResponse> = throw IOException("offline test")
        override suspend fun batchSync(tickets: List<TicketEntity>): Response<BatchSyncResponse> {
            batches.add(tickets.size)
            return Response.success(BatchSyncResponse(status = "SUCCESS", syncedTicketIds = tickets.map { it.ticketId }))
        }
    }

    private fun ticket(id: String = "tkt_test") = TicketEntity(
        qrPayload = """{"id":"$id","t":"token-$id","s":"test-signature","ref":"TEST-ORDER"}""",
        ticketId = id, token = "token-$id", referenceCode = "TEST-ORDER",
        attendeeName = "Test", ticketCategory = "cat_std", seatNumber = "A1"
    )

    @After fun resetStation() { ApiClient.setStationPin("") }

    @Test fun offlineAdmissionRequiresMatchingCachedProof() = runBlocking {
        val dao = MemoryDao()
        val pass = ticket()
        dao.insert(pass)
        val repo = GateRepository(dao, OfflineApi())
        repo.downloadDatabase().getOrThrow()
        dao.insert(pass)
        ApiClient.setStationPin("test-only")
        ApiClient.stationAuthenticated = true
        assertTrue(repo.verify(pass.ticketId) is ScanResult.Invalid)
        assertTrue(repo.verify(pass.qrPayload.replace("test-signature", "different")) is ScanResult.Invalid)
        assertFalse(dao.tickets.getValue(pass.ticketId).isScanned)
        val admitted = repo.verify(pass.qrPayload)
        assertTrue(admitted is ScanResult.Valid)
        assertEquals("A1", (admitted as ScanResult.Valid).seatNumber)
        assertTrue(dao.tickets.getValue(pass.ticketId).scannedAt!!.endsWith("Z"))
        assertTrue(repo.verify(pass.qrPayload) is ScanResult.Duplicate)
    }

    @Test fun pendingAdmissionsAreSentInBoundedBatches() = runBlocking {
        val dao = MemoryDao()
        repeat(205) { dao.insert(ticket("tkt_$it").copy(isScanned = true, isPendingSync = true)) }
        val api = OfflineApi()
        assertEquals(205, GateRepository(dao, api).syncPendingAdmissions().getOrThrow())
        assertEquals(listOf(100, 100, 5), api.batches)
        assertTrue(dao.getPendingSyncTickets().isEmpty())
    }

    @Test fun authenticatedGateOnlyUploadsItsOwnPendingAdmissions() = runBlocking {
        val dao = MemoryDao()
        dao.insert(ticket("first").copy(isScanned = true, isPendingSync = true, scannedGate = "gate-1"))
        dao.insert(ticket("second").copy(isScanned = true, isPendingSync = true, scannedGate = "gate-2"))
        val api = object : OfflineApi() {
            override suspend fun authenticateStation(): Response<Unit> =
                Response.success(Unit, okhttp3.Headers.headersOf("X-Gate-Id", "gate-2"))
        }
        val repository = GateRepository(dao, api)
        val gate = repository.authenticateStation().getOrThrow()
        assertEquals("gate-2", gate)
        assertEquals(1, repository.syncPendingAdmissions(gate).getOrThrow())
        assertEquals(listOf(1), api.batches)
        assertEquals(listOf("first"), dao.getPendingSyncTickets().map { it.ticketId })
    }

    @Test fun registryRefreshRemovesRevocationsAndPreservesPendingAdmissions() = runBlocking {
        val dao = MemoryDao()
        dao.insert(ticket("revoked"))
        dao.insert(ticket("pending").copy(isScanned = true, isPendingSync = true))
        dao.mergeRegistry(listOf(ticket("new"), ticket("pending")))
        assertFalse(dao.tickets.containsKey("revoked"))
        assertTrue(dao.tickets.getValue("pending").isPendingSync)
        assertTrue(dao.tickets.containsKey("new"))
    }

    @Test fun registryRefreshActivatesStudentPassAlongsideExistingCategories() = runBlocking {
        val dao = MemoryDao()
        dao.insert(ticket("old"))
        dao.insert(ticket("pending").copy(isScanned = true, isPendingSync = true))
        val payload = ApiClient.gson.toJson(listOf(
            ticket("student").copy(ticketCategory = "cat_pos_200"),
            ticket("regular"),
        ))
        val generatedAt = System.currentTimeMillis()
        val digest = java.security.MessageDigest.getInstance("SHA-256")
            .digest(payload.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
        val envelope = ApiClient.gson.toJson(mapOf(
            "version" to 2, "snapshotId" to "student-fixture", "generatedAt" to generatedAt,
            "total" to 2, "page" to 0, "pageCount" to 1, "payload" to payload, "sha256" to digest,
        ))
        val api = object : OfflineApi() {
            override suspend fun registryPage(format: String, snapshot: String?, page: Int) =
                Response.success(envelope.toResponseBody())
        }
        GateRepository(dao, api).downloadDatabase().getOrThrow()
        assertEquals("cat_pos_200", dao.tickets.getValue("student").ticketCategory)
        assertTrue(dao.tickets.containsKey("regular"))
        assertFalse(dao.tickets.containsKey("old"))
        assertTrue(dao.tickets.getValue("pending").isPendingSync)
        assertEquals(generatedAt, dao.getRegistryState()?.generatedAt)
    }

    @Test fun scannerRequiresServerAuthenticationAndLockClearsIt() = runBlocking {
        Dispatchers.setMain(Dispatchers.Unconfined)
        val store = androidx.lifecycle.ViewModelStore()
        try {
            val response = CompletableDeferred<Response<Unit>>()
            val api = object : OfflineApi() { override suspend fun authenticateStation() = response.await() }
            val model = GateViewModel(GateRepository(MemoryDao(), api))
            store.put("station", model)
            model.unlockStation("12345678")
            assertFalse(model.stationUnlocked.value)
            response.complete(Response.success(Unit))
            withTimeout(5000) { model.stationUnlocked.first { it } }
            assertTrue(ApiClient.stationAuthenticated)
            model.lockStation()
            assertFalse(model.stationUnlocked.value)
            assertFalse(ApiClient.stationAuthenticated)
            assertEquals("", ApiClient.stationPin)
        } finally { store.clear(); Dispatchers.resetMain() }
    }

    @Test fun invalidPinAndCancelledUnlockNeverRevealScanner() = runBlocking {
        Dispatchers.setMain(Dispatchers.Unconfined)
        val store = androidx.lifecycle.ViewModelStore()
        try {
            val invalid = GateViewModel(GateRepository(MemoryDao(), object : OfflineApi() {
                override suspend fun authenticateStation(): Response<Unit> = Response.error(401, "{}".toResponseBody())
            }))
            store.put("invalid", invalid)
            invalid.unlockStation("12345678")
            withTimeout(5000) { invalid.unlockError.first { it != null } }
            assertFalse(invalid.stationUnlocked.value)
            assertEquals("", ApiClient.stationPin)
            invalid.lockStation()
            val response = CompletableDeferred<Response<Unit>>()
            val cancelled = GateViewModel(GateRepository(MemoryDao(), object : OfflineApi() {
                override suspend fun authenticateStation() = response.await()
            }))
            store.put("cancelled", cancelled)
            cancelled.unlockStation("12345678")
            cancelled.lockStation()
            response.complete(Response.success(Unit))
            assertFalse(cancelled.stationUnlocked.value)
            assertFalse(ApiClient.stationAuthenticated)
        } finally { store.clear(); Dispatchers.resetMain() }
    }
}

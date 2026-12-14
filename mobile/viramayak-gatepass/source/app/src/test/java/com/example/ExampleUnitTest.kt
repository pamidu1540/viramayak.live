// SPDX-License-Identifier: MPL-2.0
package com.example

import com.example.data.TicketDao
import com.example.data.TicketEntity
import com.example.domain.GateRepository
import kotlinx.coroutines.flow.emptyFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ExampleUnitTest {
  private val dummyTicketDao = object : TicketDao {
    override suspend fun insertAll(tickets: List<TicketEntity>) {}
    override suspend fun insert(ticket: TicketEntity) {}
    override suspend fun getTicketByQr(qr: String) = null
    override suspend fun getTicketByQrOrRef(query: String) = null
    override suspend fun updateTicket(ticket: TicketEntity) {}
    override suspend fun getPendingSyncTickets() = emptyList<TicketEntity>()
    override suspend fun getAllTickets() = emptyList<TicketEntity>()
    override suspend fun clearUnscannedRegistry() {}
    override suspend fun admitOffline(id: String, time: String, gate: String) = 0
    override suspend fun confirmSynced(id: String) {}
    override suspend fun recordSyncConflict(id: String, reason: String) {}
    override fun observeSyncConflicts() = emptyFlow<List<TicketEntity>>()
    override suspend fun acknowledgeConflict(id: String) {}
    override suspend fun getShiftCount(gateId: String) = 0
    override suspend fun getTotalTicketsCount() = 0
    override suspend fun getTotalAdmittedCount() = 0
    override fun observeShiftCount(gateId: String) = emptyFlow<Int>()
    override fun observeTotalCount() = emptyFlow<Int>()
    override fun observePendingSyncCount() = emptyFlow<Int>()
    override fun observeTotalAdmittedCount() = emptyFlow<Int>()
    override suspend fun getRegistryState(): com.example.data.RegistryState? = null
    override suspend fun putRegistryState(state: com.example.data.RegistryState) {}
    override suspend fun clearAll() {}
  }

  private val dummyApiService = object : com.example.remote.ApiService {
    override suspend fun authenticateStation(): retrofit2.Response<Unit> = retrofit2.Response.success(Unit)
    override suspend fun registryPage(format: String, snapshot: String?, page: Int): retrofit2.Response<okhttp3.ResponseBody> = throw java.io.IOException("Unused registry request in this fixture")
    override suspend fun queryPass(request: com.example.remote.GateQueryRequest): retrofit2.Response<com.example.remote.GateQueryResponse> =

        retrofit2.Response.success(com.example.remote.GateQueryResponse())
    override suspend fun batchSync(tickets: List<TicketEntity>): retrofit2.Response<com.example.remote.BatchSyncResponse> =
        retrofit2.Response.success(com.example.remote.BatchSyncResponse())
  }

  @Test
  fun addition_isCorrect() {
    assertEquals(4, 2 + 2)
  }

  @Test
  fun testParseQrJson() {
    val repo = GateRepository(dummyTicketDao, dummyApiService)
    val json = """{"id":"tkt_123","t":"v1_tk_abc","o":"VM26-VIP-9021","s":"sig_xyz"}"""
    val parsed = repo.parseQrString(json)
    assertEquals("tkt_123", parsed.id)
    assertEquals("v1_tk_abc", parsed.token)
    assertEquals("VM26-VIP-9021", parsed.ref)
    assertEquals("sig_xyz", parsed.sig)
  }

  @Test
  fun testParseQrUrl() {
    val repo = GateRepository(dummyTicketDao, dummyApiService)
    val url = "https://payment.viramayak.live/verify?id=tkt_456&t=v1_tk_def&o=VM26-GEN-4101&s=sig_456"
    val parsed = repo.parseQrString(url)
    assertEquals("tkt_456", parsed.id)
    assertEquals("v1_tk_def", parsed.token)
    assertEquals("VM26-GEN-4101", parsed.ref)
    assertEquals("sig_456", parsed.sig)
  }

  @Test
  fun testParseRawTokens() {
    val repo = GateRepository(dummyTicketDao, dummyApiService)
    val parsedId = repo.parseQrString("tkt_999")
    assertEquals("tkt_999", parsedId.id)

    val parsedToken = repo.parseQrString("v1_tk_999")
    assertEquals("v1_tk_999", parsedToken.token)

    val parsedRaw = repo.parseQrString("VIRAMAYAK26-VIP-001")
    assertEquals("VIRAMAYAK26-VIP-001", parsedRaw.raw)
    assertNull(parsedRaw.id)
  }
}

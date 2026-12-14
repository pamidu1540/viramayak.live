// SPDX-License-Identifier: MPL-2.0
package com.example.domain

import com.example.data.TicketDao
import com.example.data.TicketEntity
import com.example.data.RegistryState
import com.example.remote.RemoteTicket
import android.os.SystemClock
import android.provider.Settings
import java.security.MessageDigest
import java.io.File
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import com.example.remote.ApiClient
import com.example.remote.ApiService
import com.example.remote.GateQueryRequest
import com.example.remote.GateQueryResponse
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import java.time.Instant
import android.content.Context
import java.util.UUID
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.CancellationException

sealed class ScanResult {
    data class Valid(
        val name: String,
        val category: String,
        val ref: String,
        val isVip: Boolean = false,
        val notice: String? = null,
        val isOfflineFallback: Boolean = false,
        val seatNumber: String? = null
    ) : ScanResult()

    data class Duplicate(
        val name: String? = null,
        val category: String? = null,
        val ref: String? = null,
        val scannedAt: String,
        val gate: String,
        val notice: String? = null,
        val alternatives: List<String> = emptyList()
    ) : ScanResult()

    data class Denied(
        val title: String,
        val notice: String,
        val attendeeName: String? = null,
        val ref: String? = null,
        val alternatives: List<String> = emptyList(),
        val isTampered: Boolean = false
    ) : ScanResult()

    data class Invalid(
        val notice: String = "Ticket not found in the official system."
    ) : ScanResult()
}

data class ParsedQr(
    val raw: String,
    val id: String? = null,
    val token: String? = null,
    val sig: String? = null,
    val ref: String? = null
)

class GateRepository(
    private val ticketDao: TicketDao,
    private val apiService: ApiService = ApiClient.service,
    private val context: Context? = null
) {
    private val preferences = context?.applicationContext?.getSharedPreferences("gate_operating_state", Context.MODE_PRIVATE)
    private val deviceId = preferences?.getString("device_id", null) ?: UUID.randomUUID().toString().also {
        preferences?.edit()?.putString("device_id", it)?.apply()
    }
    val stationIdentity: String = "Gate 1 ${deviceId.take(8)}"
    private val _registryUpdatedAt = MutableStateFlow(0L)
    val registryUpdatedAt: StateFlow<Long> = _registryUpdatedAt
    private val downloadMutex = Mutex()
    private val _downloadProgress = MutableStateFlow("Ready to download")
    val downloadProgress: StateFlow<String> = _downloadProgress
    suspend fun authenticateStation(): Result<String> = withContext(Dispatchers.IO) {
        try {
            val response = apiService.authenticateStation()
            when {
                response.isSuccessful -> {
                    val gate = response.headers()["X-Gate-Id"]
                    if (gate != null && !Regex("gate-[1-4]").matches(gate)) {
                        Result.failure(IllegalStateException("Station identity is invalid. Contact the event supervisor."))
                    } else {
                        Result.success(gate ?: stationIdentity)
                    }
                }
                response.code() == 401 || response.code() == 403 -> Result.failure(IllegalStateException("Incorrect station PIN. Try again."))
                response.code() == 429 -> Result.failure(IllegalStateException("Too many attempts. Try again in 15 minutes."))
                response.code() == 426 -> Result.failure(IllegalStateException("Update GatePass to use this station PIN."))
                else -> Result.failure(IllegalStateException("Station service unavailable. Try again shortly."))
            }
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { Result.failure(IllegalStateException("Connect to the internet to unlock this station.")) }
    }
    private fun bootCount(): Int = context?.let { Settings.Global.getInt(it.contentResolver, Settings.Global.BOOT_COUNT, -1) } ?: -1
    suspend fun restoreRegistryState() { _registryUpdatedAt.value = ticketDao.getRegistryState()?.generatedAt ?: 0L }
    suspend fun offlineRegistryReady(): Boolean = registryIsFresh() && ApiClient.stationAuthenticated
    private suspend fun registryIsFresh(): Boolean {
        val state = ticketDao.getRegistryState() ?: return false
        val wallAge = System.currentTimeMillis() - state.generatedAt
        val elapsed = SystemClock.elapsedRealtime() - state.activatedUptime
        val initialAge = state.activatedAt - state.generatedAt
        return state.bootCount == bootCount() && elapsed >= 0 && wallAge >= 0 && initialAge >= 0 &&
            maxOf(wallAge, initialAge + elapsed) < 30 * 60 * 1000L
    }
    fun observeSyncConflicts(): Flow<List<TicketEntity>> = ticketDao.observeSyncConflicts()
    suspend fun acknowledgeConflict(id: String) = ticketDao.acknowledgeConflict(id)

    fun observeTotalAdmittedCount(): Flow<Int> = ticketDao.observeTotalAdmittedCount()
    fun observeTotalCount(): Flow<Int> = ticketDao.observeTotalCount()
    fun observePendingSyncCount(): Flow<Int> = ticketDao.observePendingSyncCount()

    suspend fun getTotalTicketsCount(): Int = withContext(Dispatchers.IO) {
        ticketDao.getTotalTicketsCount()
    }

    suspend fun getTotalAdmittedCount(): Int = withContext(Dispatchers.IO) {
        ticketDao.getTotalAdmittedCount()
    }

    fun parseQrString(qr: String): ParsedQr {
        val trimmed = qr.trim()
        try {
            // Check if JSON payload: {"id":"tkt_xxxx","t":"v1_tk_xxxx","o":"VMKxxxx","s":"<32-hex-hmac>"}
            if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
                val obj = JsonParser.parseString(trimmed).asJsonObject
                fun getString(vararg keys: String): String? {
                    for (k in keys) {
                        val el = obj.get(k)
                        if (el != null && !el.isJsonNull) {
                            return el.asString
                        }
                    }
                    return null
                }
                val id = getString("id", "ticketId")
                val token = getString("t", "token", "ticketToken")
                val sig = getString("s", "sig", "signature")
                val ref = getString("o", "ref", "reference_code")
                return ParsedQr(raw = trimmed, id = id, token = token, sig = sig, ref = ref)
            }
        } catch (_: Exception) { }

        try {
            // Check if verification URL: https://payment.viramayak.live/verify?id=tkt_xxxx&t=v1_tk_xxxx&s=<32-hex-hmac>
            if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
                val url = java.net.URL(trimmed)
                val query = url.query ?: ""
                val params = query.split("&").mapNotNull { pair ->
                    val idx = pair.indexOf("=")
                    if (idx != -1) {
                        java.net.URLDecoder.decode(pair.substring(0, idx), "UTF-8") to
                                java.net.URLDecoder.decode(pair.substring(idx + 1), "UTF-8")
                    } else null
                }.toMap()
                val id = params["id"] ?: params["ticketId"]
                val token = params["t"] ?: params["token"] ?: params["ticketToken"]
                val sig = params["s"] ?: params["sig"] ?: params["signature"]
                val ref = params["o"] ?: params["ref"] ?: params["reference_code"]
                return ParsedQr(raw = trimmed, id = id, token = token, sig = sig, ref = ref)
            }
        } catch (_: Exception) { }

        // Raw token (v1_tk_...) or Ticket ID (tkt_...) or custom payload
        if (trimmed.startsWith("tkt_")) {
            return ParsedQr(raw = trimmed, id = trimmed)
        }
        if (trimmed.startsWith("v1_tk_")) {
            return ParsedQr(raw = trimmed, token = trimmed)
        }

        return ParsedQr(raw = trimmed)
    }

    suspend fun verify(qrPayload: String, gate: String = "Gate 1"): ScanResult = withContext(Dispatchers.IO) {
        if (ApiClient.stationPin.isBlank()) {
            return@withContext ScanResult.Denied(
                title = "STATION LOCKED",
                notice = "Enter the station PIN before scanning tickets."
            )
        }
        val parsed = parseQrString(qrPayload)
        val timestamp = Instant.now().toString()

        // BUG-008 FIX: Check local Room DB first to prevent double admission on offline-to-online transition
        val initialLocalTicket = findLocalTicket(parsed)
        if (ApiClient.stationAuthenticated && initialLocalTicket != null && initialLocalTicket.isScanned) {
            return@withContext ScanResult.Duplicate(
                name = initialLocalTicket.attendeeName,
                category = null,
                ref = initialLocalTicket.referenceCode,
                scannedAt = initialLocalTicket.scannedAt ?: "Earlier",
                gate = initialLocalTicket.scannedGate ?: gate,
                notice = "This pass was already admitted at this gate.",
                alternatives = emptyList()
            )
        }

        // 1. Attempt Cloudflare Worker Gate Query (POST /api/gate/query)
        val onlineResult: ScanResult? = try {
            val request = GateQueryRequest(
                qr = parsed.raw,
                id = parsed.id,
                token = parsed.token,
                sig = parsed.sig,
                gate = gate,
                action = "check_in"
            )

            val response = apiService.queryPass(request)

            val status = response.body()?.status
            if (response.isSuccessful && status in listOf("CHECKED_IN", "ALREADY_CHECKED_IN")) {
                ApiClient.stationAuthenticated = true
            }

            if (response.isSuccessful) {
                val body = response.body()
                if (body != null) {
                    when {
                        // 1. Successful Admission
                        body.status == "CHECKED_IN" || (body.found == true && body.checkedIn == true) -> {
                            val name = body.attendeeName ?: "Attendee"
                            val category = body.categoryName ?: if (body.isVip == true) "VIP Pass" else "General Pass"
                            val ref = body.referenceCode ?: body.ticketId ?: "VMK-OK"
                            val isVip = body.isVip == true || body.categoryId == "cat_vip"
                            val admittedGate = body.gate ?: gate

                            // Persist the actual ticket identity. Empty ticket IDs violate
                            // the unique Room index when a second pass is scanned.
                            val existing = findLocalTicket(parsed)
                            val admittedTicketId = body.ticketId?.takeIf { it.isNotBlank() }
                                ?: parsed.id.orEmpty()
                            val admittedToken = parsed.token.orEmpty()
                            val canonicalQr = if (admittedTicketId.isNotBlank() &&
                                admittedToken.isNotBlank() && !parsed.sig.isNullOrBlank()) {
                                JsonObject().apply {
                                    addProperty("id", admittedTicketId)
                                    addProperty("t", admittedToken)
                                    addProperty("s", parsed.sig)
                                    addProperty("o", ref)
                                }.toString()
                            } else parsed.raw
                            val updated = existing?.copy(
                                ticketId = admittedTicketId.ifBlank { existing.ticketId },
                                token = admittedToken.ifBlank { existing.token },
                                seatNumber = body.seatNumber.orEmpty().ifBlank { existing.seatNumber },
                                isScanned = true,
                                scannedAt = timestamp,
                                scannedGate = admittedGate,
                                isPendingSync = false
                            ) ?: TicketEntity(
                                qrPayload = canonicalQr,
                                ticketId = admittedTicketId,
                                token = admittedToken,
                                seatNumber = body.seatNumber.orEmpty(),
                                attendeeName = name,
                                ticketCategory = body.categoryId ?: if (isVip) "cat_vip" else "cat_gen",
                                referenceCode = ref,
                                isScanned = true,
                                scannedAt = timestamp,
                                scannedGate = admittedGate,
                                isPendingSync = false
                            )
                            var cacheWarning: String? = null
                            try {
                                if (updated.ticketId.isNotBlank()) {
                                    ticketDao.insert(updated)
                                } else {
                                    cacheWarning = "Local cache needs a registry refresh."
                                }
                            } catch (_: Exception) {
                                // Cloud check-in already committed; never retry it as offline.
                                cacheWarning = "Local cache update failed. Refresh the registry."
                            }

                            ScanResult.Valid(
                                name = name,
                                category = category,
                                ref = ref,
                                isVip = isVip,
                                notice = listOfNotNull(body.notice, cacheWarning).joinToString(" "),
                                isOfflineFallback = false,
                                seatNumber = body.seatNumber?.takeIf { it.isNotBlank() }
                            )
                        }

                        // 2. Duplicate Scan / Already Used (200 OK)
                        body.status == "ALREADY_CHECKED_IN" || body.alreadyCheckedIn == true -> {
                            val name = body.attendeeName
                            val category = body.categoryName
                            val ref = body.referenceCode ?: body.ticketId
                            val scannedAt = body.usedAt ?: "Earlier"
                            val checkedInGate = body.checkedInBy ?: body.gate ?: gate
                            val notice = body.notice ?: "This pass was already scanned and admitted."
                            val alternatives = body.alternatives ?: listOf(
                                "Refer to the event help desk for attendee verification.",
                                "Check for duplicate pass sharing or screenshot fraud",
                                "Direct attendee to Event Help Desk"
                            )

                            // Update local record if found
                            try {
                                findLocalTicket(parsed)?.let { local ->
                                    ticketDao.updateTicket(
                                        local.copy(isScanned = true, scannedAt = scannedAt, scannedGate = checkedInGate)
                                    )
                                }
                            } catch (_: Exception) {
                                // The authoritative online duplicate result still stands.
                            }

                            ScanResult.Duplicate(
                                name = name,
                                category = category,
                                ref = ref,
                                scannedAt = scannedAt,
                                gate = checkedInGate,
                                notice = notice,
                                alternatives = alternatives
                            )
                        }

                        body.status == "TAMPERED_OR_FORGED_TICKET" -> {
                            ScanResult.Denied(
                                title = "TAMPERED / FORGED PASS",
                                notice = body.notice ?: "Pass Verification Failed — Please report to the Event Help Desk.",
                                attendeeName = body.attendeeName,
                                ref = body.referenceCode ?: body.ticketId,
                                alternatives = body.alternatives ?: listOf(
                                    "Refer to the event help desk for attendee verification.",
                                    "Check booking reference in Cockpit",
                                    "Direct attendee to Event Help Desk"
                                ),
                                isTampered = true
                            )
                        }

                        body.status == "REVOKED_OR_PENDING" -> {
                            ScanResult.Denied(
                                title = "ORDER NOT APPROVED / PENDING",
                                notice = body.notice ?: "This pass belongs to an order with status 'PENDING'. Admission denied.",
                                attendeeName = body.attendeeName,
                                ref = body.referenceCode ?: body.ticketId,
                                alternatives = body.alternatives ?: listOf(
                                    "Verify booking status with attendee",
                                    "Direct attendee to Event Help Desk"
                                ),
                                isTampered = false
                            )
                        }

                        body.status == "NOT_FOUND" || body.found == false -> {
                            ScanResult.Invalid(
                                notice = body.notice ?: "Ticket not found in the official system."
                            )
                        }

                        else -> ScanResult.Denied(
                            title = "UNEXPECTED VERIFICATION RESPONSE",
                            notice = "The server response could not be verified. Contact the event help desk."
                        )
                    }
                } else {
                    ScanResult.Denied(
                        title = "UNEXPECTED VERIFICATION RESPONSE",
                        notice = "The server returned no ticket result. Contact the event help desk."
                    )
                }
            } else {
                // Non-200 responses: parse error body
                val errBodyStr = response.errorBody()?.string()
                val parsedErr = try {
                    ApiClient.gson.fromJson(errBodyStr, GateQueryResponse::class.java)
                } catch (_: Exception) {
                    null
                }

                when (response.code()) {
                    403 -> {
                        val isTampered = parsedErr?.status == "TAMPERED_OR_FORGED_TICKET"
                        val title = if (isTampered) "TAMPERED / FORGED PASS" else "ORDER NOT APPROVED / PENDING"
                        val notice = parsedErr?.notice ?: if (isTampered) {
                            "Pass Verification Failed — Please report to the Event Help Desk."
                        } else {
                            "This pass belongs to an unapproved order. Admission denied."
                        }
                        ScanResult.Denied(
                            title = title,
                            notice = notice,
                            attendeeName = parsedErr?.attendeeName,
                            ref = parsedErr?.referenceCode ?: parsedErr?.ticketId,
                            alternatives = parsedErr?.alternatives ?: listOf(
                                    "Refer to the event help desk for attendee verification.",
                                "Direct attendee to Event Help Desk"
                            ),
                            isTampered = isTampered
                        )
                    }
                    404 -> {
                        ScanResult.Invalid(
                            notice = parsedErr?.notice ?: "Ticket not found in the official system."
                        )
                    }
                    409 -> {
                        ScanResult.Duplicate(
                            name = parsedErr?.attendeeName,
                            category = parsedErr?.categoryName,
                            ref = parsedErr?.referenceCode ?: parsedErr?.ticketId,
                            scannedAt = parsedErr?.usedAt ?: "Earlier",
                            gate = parsedErr?.checkedInBy ?: parsedErr?.gate ?: gate,
                            notice = parsedErr?.notice ?: "This pass was already scanned and admitted.",
                            alternatives = parsedErr?.alternatives ?: listOf("Direct attendee to Event Help Desk")
                        )
                    }
                    401 -> {
                        ApiClient.stationAuthenticated = false
                        ScanResult.Denied(
                            title = "STATION PIN REJECTED",
                            notice = "Enter the current station PIN before scanning tickets."
                        )
                    }
                    else -> ScanResult.Denied(
                        title = "ONLINE VERIFICATION UNAVAILABLE",
                        notice = "The server rejected verification (HTTP ${response.code()}). Contact the event help desk."
                    )
                }
            }
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            // Network timeout / connection failure
            null
        }

        if (onlineResult != null) {
            return@withContext onlineResult
        }

        if (!ApiClient.stationAuthenticated) {
            return@withContext ScanResult.Denied(
                title = "OFFLINE VERIFICATION LOCKED",
                notice = "Connect once with a valid station PIN before using the offline cache."
            )
        }

        // 2. Instant Local Room Database Offline Fallback
        if (!registryIsFresh()) {
            return@withContext ScanResult.Denied(
                title = "OFFLINE REGISTRY EXPIRED",
                notice = "Refresh the registry online. Offline admission requires a cache refreshed within 30 minutes."
            )
        }
        val localTicket = findLocalTicket(parsed)
        if (localTicket == null) {
            ScanResult.Invalid(notice = "Unregistered ticket. Not found in local registry.")
        } else if (localTicket.isScanned) {
            ScanResult.Duplicate(
                name = localTicket.attendeeName,
                category = categoryDisplayName(localTicket.ticketCategory),
                ref = localTicket.referenceCode,
                scannedAt = localTicket.scannedAt ?: "Earlier",
                gate = localTicket.scannedGate ?: gate,
                notice = "Already admitted (Offline Cache).",
                alternatives = listOf("Direct attendee to Event Help Desk")
            )
        } else {
            // Admitted locally offline
            if (ticketDao.admitOffline(localTicket.ticketId, timestamp, gate) != 1) {
                return@withContext ScanResult.Denied(
                    title = "PASS STATE CHANGED",
                    notice = "This pass was updated by another scan or registry refresh. Scan again."
                )
            }
            ScanResult.Valid(
                name = localTicket.attendeeName,
                category = categoryDisplayName(localTicket.ticketCategory),
                ref = localTicket.referenceCode,
                isVip = localTicket.ticketCategory == "cat_vip",
                notice = "Admitted locally (Offline Mode). Queued for sync.",
                isOfflineFallback = true,
                seatNumber = localTicket.seatNumber.takeIf { it.isNotBlank() }
            )
        }
    }

    private suspend fun findLocalTicket(parsed: ParsedQr): TicketEntity? {
        if (parsed.id.isNullOrBlank() || parsed.token.isNullOrBlank() || parsed.sig.isNullOrBlank()) return null
        val candidates = listOfNotNull(
            parsed.raw.takeIf { it.isNotBlank() },
            parsed.id.takeIf { it.isNotBlank() },
            parsed.token.takeIf { it.isNotBlank() }
        )
        for (query in candidates) {
            val ticket = ticketDao.getTicketByQrOrRef(query)
            if (ticket != null) {
                val cached = parseQrString(ticket.qrPayload)
                if (parsed.id == ticket.ticketId && parsed.token == ticket.token &&
                    !cached.sig.isNullOrBlank() && parsed.sig.equals(cached.sig, ignoreCase = true)) return ticket
            }
        }
        return null
    }

    suspend fun downloadDatabase(): Result<Int> = withContext(Dispatchers.IO) {
        downloadMutex.withLock {
            val stagedFiles = mutableListOf<File>()
            try {
                // Staging never touches the active Room registry. Interrupted downloads
                // can be retried from the beginning without changing admission evidence.
                context?.cacheDir?.listFiles()?.filter { it.name.startsWith("registry-stage-") }?.forEach { it.delete() }
                val tickets = mutableListOf<TicketEntity>()
                var snapshotId: String? = null
                var generatedAt = 0L
                var expectedTotal = -1
                var pageCount = 1
                var page = 0
                do {
                    _downloadProgress.value = "Downloading page "+(page+1)+" of "+pageCount
                    var response: retrofit2.Response<okhttp3.ResponseBody>? = null
                    for (attempt in 0..2) {
                        response = try { apiService.registryPage(snapshot = snapshotId, page = page) }
                        catch (error: java.io.IOException) { null }
                        if (response?.code() == 401 || response?.code() == 403) {
                            ApiClient.stationAuthenticated = false
                            throw IllegalStateException("Station authorization expired. Enter the PIN again.")
                        }
                        if (response?.isSuccessful == true) break
                        val retryable = response == null || response.code() >= 500 || response.code() == 429
                        val retryAfter = response?.headers()?.get("Retry-After")?.toLongOrNull()?.coerceIn(1, 30)
                        response?.errorBody()?.close()
                        if (!retryable || attempt == 2) throw IllegalStateException("Download unavailable. Previous registry retained; retry online.")
                        delay(retryAfter?.times(1000) ?: (500L shl attempt))
                    }
                    val result = response ?: throw IllegalStateException("Connection unavailable.")
                    val raw = result.body()?.byteStream()?.use { input ->
                        val output = java.io.ByteArrayOutputStream()
                        val buffer = ByteArray(8192)
                        var n = input.read(buffer)
                        while (n >= 0) {
                            if (output.size() + n > 8 * 1024 * 1024) throw IllegalStateException("Registry response too large.")
                            output.write(buffer, 0, n)
                            n = input.read(buffer)
                        }
                        output.toString("UTF-8")
                    } ?: throw IllegalStateException("Empty registry response.")
                    val document = JsonParser.parseString(raw)
                    val payload: String
                    if (document.isJsonArray) {
                        // Compatibility with the deployed v1.5 endpoint. Use server Date,
                        // never download-completion time, to determine snapshot freshness.
                        if (page != 0) throw IllegalStateException("Registry format changed during download.")
                        generatedAt = result.headers().getDate("Date")?.time
                            ?: throw IllegalStateException("Server snapshot time unavailable.")
                        snapshotId = "legacy-"+generatedAt
                        expectedTotal = document.asJsonArray.size()
                        pageCount = 1
                        payload = raw
                    } else {
                        val envelope = document.asJsonObject
                        if (envelope.get("version").asInt != 2 || envelope.get("page").asInt != page) throw IllegalStateException("Invalid registry page.")
                        val id = envelope.get("snapshotId").asString
                        val time = envelope.get("generatedAt").asLong
                        val total = envelope.get("total").asInt
                        val pages = envelope.get("pageCount").asInt
                        if (page == 0) { snapshotId = id; generatedAt = time; expectedTotal = total; pageCount = pages }
                        if (snapshotId != id || generatedAt != time || expectedTotal != total || pageCount != pages || pages !in 1..40)
                            throw IllegalStateException("Registry snapshot changed. Start again.")
                        payload = envelope.get("payload").asString
                        val digest = MessageDigest.getInstance("SHA-256").digest(payload.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
                        if (digest != envelope.get("sha256").asString) throw IllegalStateException("Registry integrity check failed.")
                    }
                    if (expectedTotal !in 0..10000 || System.currentTimeMillis() - generatedAt !in 0 until 30 * 60 * 1000L)
                        throw IllegalStateException("Registry snapshot expired or exceeds capacity.")
                    val array = JsonParser.parseString(payload).asJsonArray
                    if (document.isJsonObject && (pageCount != maxOf(1, (expectedTotal + 249) / 250) ||
                        array.size() != minOf(250, maxOf(0, expectedTotal - page * 250))))
                        throw IllegalStateException("Incomplete registry page.")
                    context?.cacheDir?.let { dir ->
                        File.createTempFile("registry-stage-", ".json", dir).also { stagedFiles.add(it); it.writeText(payload) }
                    }
                    for (element in array) {
                        val remote = ApiClient.gson.fromJson(element, RemoteTicket::class.java)
                            ?: throw IllegalStateException("Invalid ticket record.")
                        val parsed = parseQrString(remote.qrPayload.orEmpty())
                        val id = remote.ticketId.orEmpty().ifBlank { parsed.id.orEmpty() }
                        val token = remote.token.orEmpty().ifBlank { parsed.token.orEmpty() }
                        val ref = remote.referenceCode.orEmpty().ifBlank { parsed.ref.orEmpty() }
                        if (id.isBlank() || token.isBlank() || ref.isBlank() || parsed.sig.isNullOrBlank() || parsed.id != id || parsed.token != token || parsed.ref != ref || remote.isScanned == null || remote.ticketCategory !in setOf("cat_vip", "cat_prem", "cat_gen", "cat_std", "cat_pos_200"))
                            throw IllegalStateException("Invalid ticket record. Previous registry retained.")
                        tickets.add(TicketEntity(qrPayload = remote.qrPayload!!, ticketId = id, token = token,
                            referenceCode = ref, attendeeName = remote.attendeeName.orEmpty().ifBlank { "Guest" },
                            ticketCategory = remote.ticketCategory!!, isScanned = remote.isScanned == true,
                            scannedAt = remote.scannedAt, scannedGate = remote.scannedGate))
                    }
                    _downloadProgress.value = "Downloaded "+tickets.size+" of "+expectedTotal+" passes"
                    page++
                } while (page < pageCount)
                if (tickets.size != expectedTotal || tickets.map { it.ticketId }.toSet().size != expectedTotal || tickets.map { it.token }.toSet().size != expectedTotal)
                    throw IllegalStateException("Incomplete or duplicate registry. Previous registry retained.")
                val activatedAt = System.currentTimeMillis()
                if (activatedAt - generatedAt !in 0 until 30 * 60 * 1000L) throw IllegalStateException("Registry expired before activation.")
                val count = ticketDao.activateRegistry(tickets, RegistryState(generatedAt = generatedAt,
                    activatedAt = activatedAt, activatedUptime = SystemClock.elapsedRealtime(), bootCount = bootCount(), snapshotId = snapshotId))
                _registryUpdatedAt.value = generatedAt
                ApiClient.stationAuthenticated = true
                _downloadProgress.value = "Ready · "+count+" passes downloaded"
                Result.success(count)
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                _downloadProgress.value = error.message ?: "Download failed. Previous registry retained."
                Result.failure(error)
            } finally { stagedFiles.forEach { it.delete() } }
        }
    }

    suspend fun syncPendingAdmissions(gate: String? = null): Result<Int> = withContext(Dispatchers.IO) {
        try {
            val queued = ticketDao.getPendingSyncTickets()
            val pending = if (gate == null) queued else queued.filter { it.scannedGate == gate }
            if (pending.isEmpty()) {
                if (queued.isNotEmpty()) return@withContext Result.failure(
                    IllegalStateException("Pending admissions belong to another station. Sign in with that station’s PIN to upload them.")
                )
                return@withContext Result.success(0)
            }

            var confirmedCount = 0
            for (chunk in pending.chunked(100)) {
            val response = apiService.batchSync(chunk)
            if (response.isSuccessful) {
                val confirmedIds = response.body()?.syncedTicketIds?.toSet().orEmpty()
                val conflicts = response.body()?.conflicts.orEmpty().associateBy { it.ticketId }
                chunk.forEach { ticket ->
                    val id = ticket.ticketId.ifBlank { parseQrString(ticket.qrPayload).id.orEmpty() }
                    if (id in confirmedIds) {
                        ticketDao.confirmSynced(ticket.ticketId)
                        confirmedCount++
                    } else if (id in conflicts) {
                        ticketDao.recordSyncConflict(ticket.ticketId, conflicts[id]?.reason ?: "REVIEW_REQUIRED")
                    }
                }
            } else {
                if (response.code() == 401 || response.code() == 403) ApiClient.stationAuthenticated = false
                return@withContext Result.failure(Exception("Batch sync returned HTTP ${response.code()}; $confirmedCount admissions synced"))
            }
            }
            if (confirmedCount == 0) Result.failure(Exception("No admissions confirmed by server; pending items retained"))
            else Result.success(confirmedCount)
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            Result.failure(e)
        }
    }

    suspend fun seedDemoDataIfEmpty(): Int = withContext(Dispatchers.IO) {
        val count = ticketDao.getTotalTicketsCount()
        if (count == 0) {
            val sample = getSampleTickets()
            ticketDao.insertAll(sample)
            sample.size
        } else {
            count
        }
    }

    private fun getSampleTickets(): List<TicketEntity> = listOf(
        TicketEntity(
            qrPayload = "VIRAMAYAK26-VIP-001",
            attendeeName = "Prof. Ranjith Senaratne",
            ticketCategory = "cat_vip",
            referenceCode = "VM26-VIP-9021"
        ),
        TicketEntity(
            qrPayload = "VIRAMAYAK26-VIP-002",
            attendeeName = "Dr. Chamila Wickramasinghe",
            ticketCategory = "cat_vip",
            referenceCode = "VM26-VIP-9022"
        ),
        TicketEntity(
            qrPayload = "VIRAMAYAK26-GEN-101",
            attendeeName = "Kasun Perera",
            ticketCategory = "cat_gen",
            referenceCode = "VM26-GEN-4101"
        ),
        TicketEntity(
            qrPayload = "VIRAMAYAK26-GEN-102",
            attendeeName = "Nisansala Jayawardena",
            ticketCategory = "cat_gen",
            referenceCode = "VM26-GEN-4102"
        ),
        TicketEntity(
            qrPayload = "VIRAMAYAK26-DUP-DEMO",
            attendeeName = "Nuwan Gunasekara",
            ticketCategory = "cat_gen",
            referenceCode = "VM26-GEN-9999",
            isScanned = true,
            scannedAt = "18:24:10",
            scannedGate = "Gate 1",
            isPendingSync = false
        )
    )
}

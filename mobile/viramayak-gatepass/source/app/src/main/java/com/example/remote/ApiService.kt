// SPDX-License-Identifier: MPL-2.0
package com.example.remote

import com.example.data.TicketEntity
import com.google.gson.Gson
import com.google.gson.annotations.SerializedName
import okhttp3.OkHttpClient
import okhttp3.ResponseBody
import retrofit2.Response
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Query
import retrofit2.http.Streaming
import java.util.concurrent.TimeUnit

data class GateQueryRequest(
    @SerializedName("qr")
    val qr: String? = null,

    @SerializedName("id")
    val id: String? = null,

    @SerializedName("token")
    val token: String? = null,

    @SerializedName("sig")
    val sig: String? = null,

    @SerializedName("gate")
    val gate: String = "Gate 1",

    @SerializedName("action")
    val action: String = "check_in"
)

data class GateQueryResponse(
    @SerializedName("found")
    val found: Boolean? = null,

    @SerializedName("already_checked_in")
    val alreadyCheckedIn: Boolean? = null,

    @SerializedName("checked_in")
    val checkedIn: Boolean? = null,

    @SerializedName("status")
    val status: String? = null, // "CHECKED_IN", "ALREADY_CHECKED_IN", "TAMPERED_OR_FORGED_TICKET", "REVOKED_OR_PENDING", "NOT_FOUND"

    @SerializedName("ticket_id")
    val ticketId: String? = null,

    @SerializedName("reference_code")
    val referenceCode: String? = null,

    @SerializedName("attendee_name")
    val attendeeName: String? = null,

    @SerializedName("category_name")
    val categoryName: String? = null,

    @SerializedName("category_id")
    val categoryId: String? = null,

    @SerializedName("admitted_at")
    val admittedAt: String? = null,

    @SerializedName("used_at")
    val usedAt: String? = null,

    @SerializedName("gate")
    val gate: String? = null,

    @SerializedName("checked_in_by")
    val checkedInBy: String? = null,

    @SerializedName("notice")
    val notice: String? = null,


    @SerializedName("is_vip")
    val isVip: Boolean? = null,

    @SerializedName("alternatives")
    val alternatives: List<String>? = null,

    @SerializedName("seat_number")
    val seatNumber: String? = null
)

data class BatchSyncResponse(
    @SerializedName("status")
    val status: String? = null,

    @SerializedName("synced_count")
    val syncedCount: Int? = null,

    @SerializedName("synced_ticket_ids")
    val syncedTicketIds: List<String>? = null,

    @SerializedName("message")
    val message: String? = null,
    @SerializedName("conflicts") val conflicts: List<AdmissionConflict>? = null
)

data class AdmissionConflict(
    @SerializedName("ticket_id") val ticketId: String? = null,
    @SerializedName("reason") val reason: String? = null
)

// Network JSON is untrusted and may omit optional fields. Map it into a
// non-null Room entity only after validating and normalizing every field.
data class RemoteTicket(
    @SerializedName("qrPayload") val qrPayload: String? = null,
    @SerializedName("ticketId") val ticketId: String? = null,
    @SerializedName("token") val token: String? = null,
    @SerializedName("seatNumber") val seatNumber: String? = null,
    @SerializedName("referenceCode") val referenceCode: String? = null,
    @SerializedName("attendeeName") val attendeeName: String? = null,
    @SerializedName("ticketCategory") val ticketCategory: String? = null,
    @SerializedName("isScanned") val isScanned: Boolean? = null,
    @SerializedName("scannedAt") val scannedAt: String? = null,
    @SerializedName("scannedGate") val scannedGate: String? = null
)

interface ApiService {
    @POST("api/gate/session")
    suspend fun authenticateStation(): Response<Unit>

    @Streaming
    @GET("api/gate/sync")
    suspend fun registryPage(
        @Query("format") format: String = "v2",
        @Query("snapshot") snapshot: String? = null,
        @Query("page") page: Int = 0
    ): Response<ResponseBody>

    @POST("api/gate/query")
    suspend fun queryPass(@Body request: GateQueryRequest): Response<GateQueryResponse>

    @POST("api/gate/batch-sync")
    suspend fun batchSync(@Body tickets: List<TicketEntity>): Response<BatchSyncResponse>
}

object ApiClient {
    private const val BASE_URL = "https://viramayak.live/"
    @Volatile var stationPin: String = ""
        private set
    @Volatile var stationAuthenticated: Boolean = false

    fun setStationPin(pin: String) {
        stationAuthenticated = false
        stationPin = pin
    }
    val gson: Gson = Gson()

    val okHttpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(5, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .callTimeout(30, TimeUnit.SECONDS)
            .addInterceptor { chain ->
                val request = chain.request().newBuilder().apply {
                    val pin = stationPin
                    if (pin.isNotBlank()) {
                        header("x-station-pin", pin)
                        header("X-Gate-Client", "scoped-v1")
                    }
                }.build()
                chain.proceed(request)
            }
            .build()
    }

    val service: ApiService by lazy {
        Retrofit.Builder()
            .baseUrl(BASE_URL)
            .client(okHttpClient)
            .addConverterFactory(GsonConverterFactory.create(gson))
            .build()
            .create(ApiService::class.java)
    }
}

// SPDX-License-Identifier: MPL-2.0
package com.example.data

import androidx.room.Entity
import androidx.room.PrimaryKey

@Entity(tableName = "registry_state")
data class RegistryState(
    @PrimaryKey val id: Int = 1,
    val generatedAt: Long,
    val activatedAt: Long,
    val activatedUptime: Long,
    val bootCount: Int,
    val snapshotId: String
)

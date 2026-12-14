// SPDX-License-Identifier: MPL-2.0
package com.example.data

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

@Database(entities = [TicketEntity::class, RegistryState::class], version = 3, exportSchema = true)
abstract class AppDatabase : RoomDatabase() {

    abstract fun ticketDao(): TicketDao

    companion object {
        @Volatile
        private var INSTANCE: AppDatabase? = null

        fun getDatabase(context: Context): AppDatabase {
            return INSTANCE ?: synchronized(this) {
                val instance = Room.databaseBuilder(
                    context.applicationContext,
                    AppDatabase::class.java,
                    "viramayak_gate_tickets.db"
                ).addMigrations(object : Migration(1, 2) {
                    override fun migrate(db: SupportSQLiteDatabase) {
                        db.execSQL("ALTER TABLE tickets ADD COLUMN sync_conflict TEXT")
                    }
                }, object : Migration(2, 3) {
                    override fun migrate(db: SupportSQLiteDatabase) {
                        db.execSQL("CREATE TABLE IF NOT EXISTS registry_state (id INTEGER NOT NULL PRIMARY KEY, generatedAt INTEGER NOT NULL, activatedAt INTEGER NOT NULL, activatedUptime INTEGER NOT NULL, bootCount INTEGER NOT NULL, snapshotId TEXT NOT NULL)")
                    }
                }).build()
                INSTANCE = instance
                instance
            }
        }
    }
}

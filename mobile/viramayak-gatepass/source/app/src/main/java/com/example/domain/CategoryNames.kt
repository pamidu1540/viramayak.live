// SPDX-License-Identifier: MPL-2.0
package com.example.domain

fun categoryDisplayName(category: String): String = when (category) {
    "cat_vip" -> "VIP Lounge"
    "cat_prem" -> "Premium Circle"
    "cat_gen" -> "Comfort Zone"
    "cat_std" -> "Main Floor"
    "cat_pos_200" -> "Student Pass 200"
    else -> category
}

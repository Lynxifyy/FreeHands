package dev.openhands.agentcanvas.freehands

/**
 * Chooses the RAM the on-device agent may use from the device's own memory.
 *
 * The cap is deliberately a share of total RAM with a hard 200–900 MB range:
 * a 2 GB phone gets a small slice that still leaves the OS and the UI alive,
 * while an 8 GB phone is not allowed to grow without bound just because it
 * could. Available RAM lowers the cap further so the agent does not start a
 * model into memory the system is already using.
 */
object OnDeviceMemoryBudgetPolicy {
    const val MIN_MB = 200L
    const val MAX_MB = 900L

    private const val TOTAL_RAM_SHARE_PERCENT = 20L
    private const val AVAILABLE_RAM_SHARE_PERCENT = 50L

    fun budgetMb(totalRamMb: Long, availableRamMb: Long): Long {
        val totalBased = if (totalRamMb > 0) {
            totalRamMb * TOTAL_RAM_SHARE_PERCENT / 100L
        } else {
            MAX_MB
        }
        val availableBased = if (availableRamMb > 0) {
            availableRamMb * AVAILABLE_RAM_SHARE_PERCENT / 100L
        } else {
            totalBased
        }
        return minOf(totalBased, availableBased).coerceIn(MIN_MB, MAX_MB)
    }

    fun forProfile(profile: DeviceProfile): Long =
        budgetMb(profile.totalRamMb, profile.availableRamMb)
}

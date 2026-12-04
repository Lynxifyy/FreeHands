package dev.openhands.agentcanvas.freehands

import org.junit.Assert.assertEquals
import org.junit.Test

class OnDeviceMemoryBudgetTest {

    @Test
    fun `a flagship phone is capped at the maximum`() {
        assertEquals(900L, OnDeviceMemoryBudgetPolicy.budgetMb(8192, 4096))
    }

    @Test
    fun `a four gigabyte phone gets about a fifth of its ram`() {
        assertEquals(819L, OnDeviceMemoryBudgetPolicy.budgetMb(4096, 2048))
    }

    @Test
    fun `available ram can lower the cap below the total share`() {
        assertEquals(512L, OnDeviceMemoryBudgetPolicy.budgetMb(4096, 1024))
    }

    @Test
    fun `a low memory phone never goes below the floor`() {
        assertEquals(200L, OnDeviceMemoryBudgetPolicy.budgetMb(1024, 128))
    }

    @Test
    fun `an unknown total ram uses the maximum and still respects availability`() {
        assertEquals(900L, OnDeviceMemoryBudgetPolicy.budgetMb(0, 0))
        assertEquals(300L, OnDeviceMemoryBudgetPolicy.budgetMb(0, 600))
    }

    @Test
    fun `the profile overload uses the detected totals`() {
        val profile = DeviceProfile(
            model = "Pixel",
            manufacturer = "Google",
            totalRamMb = 3072,
            availableRamMb = 1536,
        )

        assertEquals(614L, OnDeviceMemoryBudgetPolicy.forProfile(profile))
    }
}

package org.ajeet.inventory;

import org.junit.jupiter.api.Test;

import java.time.LocalDate;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

/** The day of a sale or a delivery (InventoryService.pastDay): a real date, not in the future beyond the time-zone slack. */
class PastDayTest {

    private static final LocalDate TODAY = LocalDate.of(2026, 3, 10);

    @Test
    void pastTodayAndTheOfficesTomorrowAreFine() {
        assertEquals(LocalDate.of(2025, 12, 31), InventoryService.pastDay("2025-12-31", TODAY));
        assertEquals(TODAY, InventoryService.pastDay("2026-03-10", TODAY));
        assertEquals(LocalDate.of(2026, 3, 11), InventoryService.pastDay("2026-03-11", TODAY));
    }

    @Test
    void futureOrMissingDaysAreRefused() {
        assertThrows(IllegalArgumentException.class, () -> InventoryService.pastDay("2026-03-12", TODAY));
        assertThrows(IllegalArgumentException.class, () -> InventoryService.pastDay("", TODAY));
        assertThrows(IllegalArgumentException.class, () -> InventoryService.pastDay("2026-02-30", TODAY));
    }
}

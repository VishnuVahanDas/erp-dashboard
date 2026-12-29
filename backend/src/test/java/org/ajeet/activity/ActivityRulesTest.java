package org.ajeet.activity;

import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** The activity log's own rules (ActivityService): one readable line per entry, and the filter's inputs. */
class ActivityRulesTest {

    @Test
    void aDetailIsOneTrimmedLine() {
        assertEquals("forgot to punch out · back at 6", ActivityService.clean("  forgot to punch\n out ·\tback at 6 "));
        assertEquals("", ActivityService.clean(null));
    }

    @Test
    void aLongDetailIsCutWithAnEllipsis() {
        String d = ActivityService.clean("x".repeat(ActivityService.MAX_DETAIL + 50));
        assertEquals(ActivityService.MAX_DETAIL, d.length());
        assertTrue(d.endsWith("…"));
        assertEquals("y".repeat(ActivityService.MAX_DETAIL), ActivityService.clean("y".repeat(ActivityService.MAX_DETAIL)));
    }

    @Test
    void filterDaysAreDatesOrNothing() {
        assertEquals(LocalDate.of(2026, 12, 29), ActivityService.day(" 2026-12-29 ", "from"));
        assertNull(ActivityService.day("", "from"));
        assertNull(ActivityService.day(null, "to"));
        assertThrows(IllegalArgumentException.class, () -> ActivityService.day("29-12-2026", "from"));
        assertThrows(IllegalArgumentException.class, () -> ActivityService.day("2026-02-30", "to"));
    }

    @Test
    void filterListsAreCommaSeparatedWithoutBlanksOrRepeats() {
        assertEquals(List.of("leave", "payroll"), ActivityService.list(" leave, payroll,,leave "));
        assertEquals(List.of(), ActivityService.list(""));
        assertEquals(List.of(), ActivityService.list(null));
    }

    @Test
    void recordingAnUnknownAreaIsAProgrammingError() {
        ActivityService s = new ActivityService(null);
        assertThrows(IllegalStateException.class, () -> s.record(1L, "nowhere", "x", null, ""));
    }
}

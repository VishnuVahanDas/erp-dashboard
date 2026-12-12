package org.ajeet.onduty;

import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * OnDutyService.workingDays: the days of a request that count (and that payroll and the
 * attendance views fill in) skip Sundays and company holidays, like leave.
 * 2 Nov 2026 is a Monday; 5 Nov is a holiday here; 8 Nov is a Sunday.
 */
class OnDutyRulesTest {

    private static final Set<LocalDate> HOLIDAYS = Set.of(d(5));

    private static LocalDate d(int day) { return LocalDate.of(2026, 11, day); }

    @Test
    void aWeekInTheFieldSkipsTheSundayAndTheHoliday() {
        assertEquals(List.of(d(2), d(3), d(4), d(6), d(7), d(9)), OnDutyService.workingDays(d(2), d(9), HOLIDAYS));
    }

    @Test
    void oneWorkingDayIsOneDay() {
        assertEquals(List.of(d(3)), OnDutyService.workingDays(d(3), d(3), HOLIDAYS));
    }

    @Test
    void onlyDaysOffMeansNothingToCount() {
        assertTrue(OnDutyService.workingDays(d(8), d(8), HOLIDAYS).isEmpty());
        assertTrue(OnDutyService.workingDays(d(5), d(5), HOLIDAYS).isEmpty());
    }
}

package org.ajeet.payroll;

import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.YearMonth;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

/**
 * The pay rules in PayrollRules.compute / missedMinutes (moved from PayrollStore). These pin today's
 * results so the Spring Boot move can't change anyone's pay unnoticed.
 * November 2026: 30 days, Sundays on the 1st, 8th, 15th, 22nd and 29th.
 */
class PayrollRulesTest {

    private static final YearMonth NOV = YearMonth.of(2026, 11);
    private static final double GROSS = 30_000; // day rate 1000, hour rate 125

    // ------------------------------------------------------------ missed minutes

    @Test
    void fullSpanMissesNothing() {
        assertEquals(0, PayrollRules.missedMinutes(510, 510));
        assertEquals(0, PayrollRules.missedMinutes(510, 600));
    }

    @Test
    void tenMinutesAreForgiven() {
        assertEquals(0, PayrollRules.missedMinutes(510, 500));
    }

    @Test
    void moreThanGraceRoundsUpToTheHalfHour() {
        assertEquals(30, PayrollRules.missedMinutes(510, 499)); // 11 min short
        assertEquals(30, PayrollRules.missedMinutes(510, 480)); // 30 min short
        assertEquals(60, PayrollRules.missedMinutes(510, 470)); // 40 min short
    }

    @Test
    void anAbsentDayCostsAtMostEightHours() {
        assertEquals(480, PayrollRules.missedMinutes(510, 0));
    }

    @Test
    void halfDayLeaveLowersTheRequiredSpan() {
        assertEquals(0, PayrollRules.missedMinutes(240, 245));
        assertEquals(30, PayrollRules.missedMinutes(240, 220)); // 20 min short
        assertEquals(60, PayrollRules.missedMinutes(240, 200)); // 40 min short
    }

    // ------------------------------------------------------------------ compute

    @Test
    void aMonthWithShortAbsentLeaveHolidayAndOvertime() {
        Map<LocalDate, LocalDateTime[]> spans = fullSpans(NOV.atDay(1));
        spans.put(day(3), span(3, "09:00", "17:15"));   // 8:15 -> 15 min short -> 30 min missed
        spans.remove(day(4));                           // absent -> 8 h missed
        spans.put(day(6), span(6, "09:00", "13:05"));   // half-day leave, 4:05 of 4:00 needed
        spans.remove(day(9));                           // full-day leave

        Map<LocalDate, PayrollRules.Leave> leave = Map.of(
                day(6), new PayrollRules.Leave(false, PayrollRules.SHIFT_MIN - PayrollRules.HALF_DAY_REQUIRED_MIN, "Personal leave (first half)"),
                day(9), new PayrollRules.Leave(true, PayrollRules.SHIFT_MIN, "Sick leave"));
        Map<LocalDate, PayrollRules.Overtime> ot = Map.of(day(10), new PayrollRules.Overtime(180, 0.5, "overtime 3:00 h"));

        PayrollRules.Computed c = PayrollRules.compute(NOV, GROSS, LocalDate.of(2026, 10, 1), NOV.atEndOfMonth(),
                Map.of(day(5), "Diwali"), leave, spans, Map.of(), ot, 0);

        // 25 Mon-Sat days, minus the holiday and the full leave day
        assertEquals(23, c.workingDays());
        assertEquals(8.5, c.missedHours(), 1e-9);
        assertEquals(1000, c.dayRate(), 1e-9);
        assertEquals(125, c.hourRate(), 1e-9);
        assertEquals(30_000, c.gross(), 1e-9);
        assertEquals(1062.5, c.cut(), 1e-9);
        assertEquals(0.5, c.otDays(), 1e-9);
        assertEquals(500, c.otPay(), 1e-9);
        assertEquals(29_437.5, c.net(), 1e-9);

        assertEquals("sunday", type(c, 1));
        assertEquals("work", type(c, 3));
        assertEquals(30, dayOf(c, 3).missedMin());
        assertEquals(480, dayOf(c, 4).missedMin());
        assertEquals("holiday", type(c, 5));
        assertEquals("Diwali", dayOf(c, 5).note());
        assertEquals(240, dayOf(c, 6).requiredMin());
        assertEquals(0, dayOf(c, 6).missedMin());
        assertEquals("leave", type(c, 9));
        assertEquals(0.5, dayOf(c, 10).otDays(), 1e-9);
        assertEquals(30, c.days().size());
    }

    @Test
    void midMonthStartProratesGrossAndSkipsEarlierDays() {
        PayrollRules.Computed c = PayrollRules.compute(NOV, GROSS, day(16), NOV.atEndOfMonth(),
                Map.of(), Map.of(), fullSpans(day(16)), Map.of(), Map.of(), 0);

        assertEquals(15_000, c.gross(), 1e-9);      // 15 days at 1000
        assertEquals(13, c.workingDays());          // 16-30 without the 22nd and 29th
        assertEquals(0, c.cut(), 1e-9);
        assertEquals(15_000, c.net(), 1e-9);
        assertEquals("before", type(c, 15));
        assertEquals("work", type(c, 16));
    }

    @Test
    void directorCorrectionAddsToMissedHours() {
        PayrollRules.Computed c = PayrollRules.compute(NOV, GROSS, LocalDate.of(2026, 10, 1), NOV.atEndOfMonth(),
                Map.of(), Map.of(), fullSpans(NOV.atDay(1)), Map.of(), Map.of(), 2);
        assertEquals(250, c.cut(), 1e-9);
        assertEquals(29_750, c.net(), 1e-9);
    }

    @Test
    void daysAfterCountUntilAreNotCountedYet() {
        PayrollRules.Computed c = PayrollRules.compute(NOV, GROSS, LocalDate.of(2026, 10, 1), day(10),
                Map.of(), Map.of(), Map.of(), Map.of(), Map.of(), 0);
        assertEquals(8, c.workingDays());           // 2-7, 9, 10
        assertEquals(64, c.missedHours(), 1e-9);    // all absent: 8 x 8 h
        assertEquals("future", type(c, 11));
    }

    @Test
    void overtimeIsPaidOnASundayToo() {
        PayrollRules.Computed c = PayrollRules.compute(NOV, GROSS, LocalDate.of(2026, 10, 1), NOV.atEndOfMonth(),
                Map.of(), Map.of(), fullSpans(NOV.atDay(1)),
                Map.of(), Map.of(day(8), new PayrollRules.Overtime(420, 1, null)), 0);
        assertEquals(1, c.otDays(), 1e-9);
        assertEquals(31_000, c.net(), 1e-9);
        assertEquals("sunday", type(c, 8));
    }

    // ------------------------------------------------------------- widening a span

    @Test
    void anInAndOutFromOutsideTheDeviceFillsAnEmptyDay() {
        LocalDateTime[] s = PayrollRules.widen(null, span(3, "09:00", "18:00")[0], span(3, "09:00", "18:00")[1]);
        assertEquals("09:00-18:00", hm(s));
    }

    @Test
    void wideningKeepsTheEarliestInAndTheLatestOut() {
        // office from 09:15, then on field at a site 13:00-18:00: the day runs 09:15-18:00
        LocalDateTime[] office = span(3, "09:15", "09:15"), site = span(3, "13:00", "18:00");
        assertEquals("09:15-18:00", hm(PayrollRules.widen(office, site[0], site[1])));
        // a fix inside the device span changes nothing
        LocalDateTime[] inside = span(3, "10:00", "12:00");
        assertEquals("09:00-17:35", hm(PayrollRules.widen(span(3, "09:00", "17:35"), inside[0], inside[1])));
    }

    @Test
    void aDayWidenedByOnDutyCountsAsAFullDay() {
        // 3 Nov: one device punch at 09:15, on field 13:00-18:00 - no cut that day
        Map<LocalDate, LocalDateTime[]> spans = fullSpans(NOV.atDay(1));
        LocalDateTime[] site = span(3, "13:00", "18:00");
        spans.put(day(3), PayrollRules.widen(span(3, "09:15", "09:15"), site[0], site[1]));
        PayrollRules.Computed c = PayrollRules.compute(NOV, GROSS, LocalDate.of(2026, 10, 1), NOV.atEndOfMonth(),
                Map.of(), Map.of(), spans, Map.of(day(3), "on field at Site A 13:00-18:00"), Map.of(), 0);
        assertEquals(0, dayOf(c, 3).missedMin());
        assertEquals("work", type(c, 3));
        assertEquals(GROSS, c.net(), 1e-9);
    }

    @Test
    void onFieldWorkOnADayOffIsOvertimeFromTheFirstHour() {
        // Sun 8 Nov on field 09:00-18:00 (9 h): a full overtime day; Sun 15 Nov 09:00-13:30 (4:30 h): half a day
        Map<LocalDate, LocalDateTime[]> spans = fullSpans(NOV.atDay(1));
        spans.put(day(8), span(8, "09:00", "18:00"));
        spans.put(day(15), span(15, "09:00", "13:30"));
        Map<LocalDate, PayrollRules.Overtime> overtime = new HashMap<>();
        PayrollRules.addDayOffWork(overtime, spans, Map.of(),
                Map.of(day(8), "on field at Site A", day(15), "on field at Site B"), NOV.atEndOfMonth());
        assertEquals(1, overtime.get(day(8)).days(), 1e-9);
        assertEquals(540, overtime.get(day(8)).otMin());
        assertEquals("on field at Site A: day off, overtime 1 day", overtime.get(day(8)).note());
        assertEquals(0.5, overtime.get(day(15)).days(), 1e-9);
        assertEquals(2, overtime.size()); // the full Mon-Sat days are working days: no overtime without a claim
        PayrollRules.Computed c = PayrollRules.compute(NOV, GROSS, LocalDate.of(2026, 10, 1), NOV.atEndOfMonth(),
                Map.of(), Map.of(), spans, Map.of(), overtime, 0);
        assertEquals("sunday", type(c, 8));
        assertEquals(1, dayOf(c, 8).otDays(), 1e-9);
        assertEquals(GROSS + 1500, c.net(), 1e-9); // 1.5 overtime days at the 1000 day rate
    }

    @Test
    void punchesOnASundayOrHolidayAreOvertimeWithoutAClaim() {
        // office punches, no request: Sun 22 Nov 10:00-13:00 (3 h) = half a day, holiday Wed 25 Nov 09:00-17:00
        // (8 h) = a full day; a 12 h Monday is a working day and still needs a claim
        Map<LocalDate, LocalDateTime[]> spans = new HashMap<>(Map.of(day(22), span(22, "10:00", "13:00"),
                day(25), span(25, "09:00", "17:00"), day(23), span(23, "08:00", "20:00")));
        Map<LocalDate, String> holidays = Map.of(day(25), "Company day");
        Map<LocalDate, PayrollRules.Overtime> overtime = new HashMap<>();
        PayrollRules.addDayOffWork(overtime, spans, holidays, Map.of(), NOV.atEndOfMonth());
        assertEquals(0.5, overtime.get(day(22)).days(), 1e-9);
        assertEquals("worked 10:00-13:00: day off, overtime 0.5 day", overtime.get(day(22)).note());
        assertEquals(1, overtime.get(day(25)).days(), 1e-9);
        assertEquals(null, overtime.get(day(23)));
        PayrollRules.Computed c = PayrollRules.compute(NOV, GROSS, LocalDate.of(2026, 10, 1), NOV.atEndOfMonth(),
                holidays, Map.of(), spans, Map.of(), overtime, 0);
        assertEquals("holiday", type(c, 25));
        assertEquals(1, dayOf(c, 25).otDays(), 1e-9);
    }

    @Test
    void dayOffWorkReplacesASmallerClaimAndIsNeverAddedToOne() {
        // 10:30 h on Sun 8 Nov: a claim past 9 h pays 0.25, the day off pays 1 - only the 1 is paid
        Map<LocalDate, LocalDateTime[]> spans = new HashMap<>(Map.of(day(8), span(8, "08:00", "18:30")));
        Map<LocalDate, PayrollRules.Overtime> overtime = new HashMap<>(Map.of(day(8), new PayrollRules.Overtime(90, 0.25, "claim")));
        PayrollRules.addDayOffWork(overtime, spans, Map.of(), Map.of(), NOV.atEndOfMonth());
        assertEquals(1, overtime.get(day(8)).days(), 1e-9);
        // a claim that already pays more stays as it is: 4:30 h would be half a day
        spans.put(day(15), span(15, "09:00", "13:30"));
        overtime.put(day(15), new PayrollRules.Overtime(600, 0.75, "granted"));
        PayrollRules.addDayOffWork(overtime, spans, Map.of(), Map.of(), NOV.atEndOfMonth());
        assertEquals("granted", overtime.get(day(15)).note());
    }

    @Test
    void dayOffWorkIsPaidOnceTheDayIsCountedAndFromAWholeHour() {
        // Sun 29 Nov is after countUntil (20 Nov): not paid yet; Sun 15 Nov 09:00-09:45 is under an hour,
        // and Sun 8 Nov has a single punch (no span)
        Map<LocalDate, LocalDateTime[]> spans = new HashMap<>(Map.of(day(29), span(29, "09:00", "18:00"),
                day(15), span(15, "09:00", "09:45"), day(8), span(8, "10:00", "10:00")));
        Map<LocalDate, PayrollRules.Overtime> overtime = new HashMap<>();
        PayrollRules.addDayOffWork(overtime, spans, Map.of(), Map.of(), day(20));
        assertEquals(Map.of(), overtime);
    }

    @Test
    void netWithoutBonusOrDeductionsIsGrossLessCutPlusOvertime() {
        assertEquals(30_750, PayrollRules.net(GROSS, 250, 1_000, 0, 0, 0), 1e-9);
    }

    @Test
    void bonusIsAddedAndPfAndMiscAreTakenOff() {
        // 30,000 - 250 cut - 1,800 PF - 200 misc = 27,750; + 1,000 overtime + 5,000 bonus
        assertEquals(33_750, PayrollRules.net(GROSS, 250, 1_000, 5_000, 1_800, 200), 1e-9);
    }

    @Test
    void deductionsNeverTakeNetBelowOvertimeAndBonus() {
        // cut + PF + misc exceed gross: the pay part stops at 0, overtime and bonus are still paid
        assertEquals(1_500, PayrollRules.net(GROSS, 29_000, 1_000, 500, 1_500, 200), 1e-9);
    }

    // ----------------------------------------------------------------- CTC

    @Test
    void employerEpfIs12PercentOfBasicUpToTheWageCeiling() {
        assertEquals(1_200, PayrollRules.employerPf(10_000), 1e-9);
        assertEquals(1_800, PayrollRules.employerPf(15_000), 1e-9);
        assertEquals(1_800, PayrollRules.employerPf(18_000), 1e-9); // basic above 15,000: capped
    }

    @Test
    void gratuityIs481PercentOfBasic() {
        assertEquals(865.80, PayrollRules.gratuity(18_000), 1e-9);
        assertEquals(0, PayrollRules.gratuity(0), 1e-9);
    }

    @Test
    void ctcIsAYearOfGrossAndEmployerContributionsPlusVariablePay() {
        // 30,000 gross + 1,800 EPF + 865.80 gratuity = 32,665.80 a month, x 12 = 3,91,989.60; + 50,000 variable a year
        assertEquals(441_989.60, PayrollRules.annualCtc(GROSS, 1_800, 865.80, 50_000), 1e-6);
        assertEquals(360_000, PayrollRules.annualCtc(GROSS, 0, 0, 0), 1e-9);
    }

    // ------------------------------------------------------------------ helpers

    private static String hm(LocalDateTime[] s) {
        return s[0].toLocalTime() + "-" + s[1].toLocalTime();
    }

    private static LocalDate day(int d) { return NOV.atDay(d); }

    private static LocalDateTime[] span(int d, String in, String out) {
        return new LocalDateTime[]{LocalDateTime.parse(day(d) + "T" + in), LocalDateTime.parse(day(d) + "T" + out)};
    }

    /** 09:00-17:35 (8:35 h, a full day) on every Monday-Saturday from 'from' to month end. */
    private static Map<LocalDate, LocalDateTime[]> fullSpans(LocalDate from) {
        Map<LocalDate, LocalDateTime[]> m = new HashMap<>();
        for (LocalDate d = from; !d.isAfter(NOV.atEndOfMonth()); d = d.plusDays(1))
            if (d.getDayOfWeek() != java.time.DayOfWeek.SUNDAY) m.put(d, span(d.getDayOfMonth(), "09:00", "17:35"));
        return m;
    }

    private static PayrollRules.Day dayOf(PayrollRules.Computed c, int d) {
        List<PayrollRules.Day> days = c.days();
        return days.stream().filter(x -> x.date().equals(day(d).toString())).findFirst().orElseThrow();
    }

    private static String type(PayrollRules.Computed c, int d) { return dayOf(c, d).type(); }
}

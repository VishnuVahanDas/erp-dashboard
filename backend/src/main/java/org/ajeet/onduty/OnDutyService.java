package org.ajeet.onduty;

import org.ajeet.activity.ActivityService;
import org.ajeet.attendance.AttendanceService;
import org.ajeet.auth.AuthService;
import org.ajeet.web.Forbidden;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.DayOfWeek;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Set;

/**
 * On-duty requests, called "On field" on screen (asked for and decided in Punch history): work
 * outside the office. "I worked at <place> from <date> to <date>,
 * <start>-<end> each day, for <purpose>." The employee asks before or after the visit; any of
 * their reporting managers, or any director, approves or declines it (declining needs a reason).
 * Nobody decides their own request, and the first decision wins.
 *
 * An approved request counts as time at work: payroll and the attendance views treat its start
 * and end like a punch in and a punch out on each day of the range, so it adds to any device
 * punches that day - office in the morning and a site in the afternoon still make a full day. On a
 * working day that is all (it isn't overtime; that is claimed in the overtime module as before).
 * On a Sunday or company holiday the work is overtime from its first hour, paid by payroll
 * (PayrollRules.addDayOffWork, as for any work on a day off); approving the request approves it. No leave quota is used.
 * days = the working days in the range; the rest are days off.
 *
 * One open (pending or approved) request per person per day: applying takes a lock on the person
 * for the transaction, so two requests at once can't overlap. A request covers at most
 * {@value #MAX_DAYS} days.
 *
 * Cancelling: the employee may cancel while pending, or while approved and not yet started.
 * Approvers may cancel any pending / approved request in their scope.
 *
 * A request touching a month whose payroll is finalized or paid can't be sent, approved, or
 * cancelled once approved (declining and withdrawing a pending one still work: they don't change
 * pay). A director reopens the month first.
 */
@Service
public class OnDutyService {

    /** verifyLabel of an approved request in the punch history views ("On field · <place>"). */
    public static final String LABEL = "On field";
    static final int MAX_DAYS = 31;
    private static final int MAX_SPAN_MIN = 16 * 60;
    private static final int MAX_PLACE = 200;
    private static final int MAX_TEXT = 1000;

    /** One request as the portal shows it. Times are device-local HH:mm; timestamps epoch millis. */
    public record OnDuty(long id, long accountId, String name, String email, String from, String to,
                         String start, String end, int days, String place, String purpose, String status,
                         long appliedAt, Long decidedAt, String decidedBy, String note,
                         Long cancelledAt, String cancelledBy) {}

    /** What the employee sends. */
    public record OnDutyInput(String from, String to, String start, String end, String place, String purpose) {}

    private static final String TEAM = """
            o.account_id <> ? AND o.account_id IN (SELECT employee_id FROM reporting_lines WHERE manager_id = ?)""";

    private final OnDutyRepository repo;
    private final ActivityService activity;

    OnDutyService(OnDutyRepository repo, ActivityService activity) {
        this.activity = activity;
        this.repo = repo;
    }

    // ----------------------------------------------------------------- reads

    public List<OnDuty> mine(long accountId) {
        return repo.requests("o.account_id = ?", accountId);
    }

    /** Requests of everyone who reports to this manager (never the manager's own). */
    public List<OnDuty> forTeam(long managerId) {
        return repo.requests(TEAM, managerId, managerId);
    }

    public List<OnDuty> all() {
        return repo.requests("true");
    }

    /**
     * Approved requests as log entries (a start and an end per working day, past days only), so
     * the punch history views show them next to device punches. enrolls = whose (null = everyone).
     */
    public List<AttendanceService.AttendancePunch> approvedPunches(Collection<Integer> enrolls, LocalDate from,
                                                                   LocalDate toExclusive) {
        if (enrolls != null && enrolls.isEmpty()) return List.of();
        return repo.approvedPunches(enrolls, from, toExclusive);
    }

    // ---------------------------------------------------------------- writes

    @Transactional(rollbackFor = Exception.class)
    public long apply(AuthService.Account who, OnDutyInput in) {
        LocalDate from = date(in.from(), "from");
        LocalDate to = date(in.to(), "to");
        if (to.isBefore(from)) throw new IllegalArgumentException("'to' date is before 'from' date");
        if (ChronoUnit.DAYS.between(from, to) >= MAX_DAYS)
            throw new IllegalArgumentException("one request covers at most " + MAX_DAYS + " days - send another for the rest");
        LocalTime start = time(in.start(), "start"), end = time(in.end(), "end");
        if (!end.isAfter(start)) throw new IllegalArgumentException("the end time must be after the start time");
        if (Duration.between(start, end).toMinutes() > MAX_SPAN_MIN) throw new IllegalArgumentException("that's more than 16 hours a day");
        String place = text(in.place(), MAX_PLACE, "say where you worked (site, client or city)", "place");
        String purpose = text(in.purpose(), MAX_TEXT, "say what the work was", "purpose");

        int days = workingDays(from, to, repo.holidays(from, to)).size(); // 0 is fine: days off only (overtime)

        repo.lockAccount(who.id());
        requireOpenPayroll(from, to);
        List<OnDutyRepository.Booked> clash = repo.bookedBetween(who.id(), from, to);
        if (!clash.isEmpty()) {
            OnDutyRepository.Booked b = clash.get(0);
            throw new IllegalArgumentException("overlaps your " + b.status() + " on-field request for " + range(b.from(), b.to()));
        }
        long id = repo.insert(who.id(), from, to, start, end, days, place, purpose);
        activity.record(who.id(), ActivityService.ON_FIELD, "requested", who.id(),
                range(from, to) + " · " + start + "–" + end + " · " + place + " · " + purpose);
        return id;
    }

    /** Approve or decline (a reason is required) a pending request. First decision wins. */
    @Transactional(rollbackFor = Exception.class)
    public void decide(AuthService.Account who, long id, boolean approve, String note) {
        OnDuty r = require(id);
        if (r.accountId() == who.id()) throw new Forbidden("you can't decide your own on-field request");
        if (!canManage(who, r.accountId()))
            throw new Forbidden("only their reporting manager or a director can decide this request");
        String n = note == null ? "" : note.trim();
        if (!approve && n.isEmpty()) throw new IllegalArgumentException("say why the request is declined");
        if (n.length() > MAX_TEXT) throw new IllegalArgumentException("note is too long");
        repo.lockAccount(r.accountId());
        r = require(id); // as it is now that no other change for this person can run
        if (!r.status().equals("pending")) throw new IllegalArgumentException("this request is already " + r.status());
        if (approve) requireOpenPayroll(LocalDate.parse(r.from()), LocalDate.parse(r.to()));
        if (repo.decide(id, approve ? "approved" : "rejected", who.id(), n) == 0)
            throw new IllegalArgumentException("this request was already decided");
        activity.record(who.id(), ActivityService.ON_FIELD, approve ? "approved" : "declined", r.accountId(),
                range(LocalDate.parse(r.from()), LocalDate.parse(r.to())) + " · " + r.place() + (n.isEmpty() ? "" : " · " + n));
    }

    /**
     * Owner: pending, or approved and not yet started. Approver (the person's manager, or a
     * director): any pending / approved request. An approved request in a month whose payroll is
     * finalized or paid stays (it was paid that way).
     */
    @Transactional(rollbackFor = Exception.class)
    public void cancel(AuthService.Account who, long id) {
        OnDuty r = require(id);
        boolean own = r.accountId() == who.id();
        if (!own && !canManage(who, r.accountId())) throw new Forbidden("you can't cancel this request");
        repo.lockAccount(r.accountId());
        r = require(id);
        if (!r.status().equals("pending") && !r.status().equals("approved"))
            throw new IllegalArgumentException("this request is already " + r.status());
        if (own && r.status().equals("approved") && !LocalDate.parse(r.from()).isAfter(repo.today()))
            throw new IllegalArgumentException("an approved request that has already started can't be withdrawn - ask your manager");
        if (r.status().equals("approved")) requireOpenPayroll(LocalDate.parse(r.from()), LocalDate.parse(r.to()));
        if (repo.cancel(id, who.id()) == 0) throw new IllegalArgumentException("this request was already decided");
        activity.record(who.id(), ActivityService.ON_FIELD, "cancelled", r.accountId(),
                range(LocalDate.parse(r.from()), LocalDate.parse(r.to())) + " · " + r.place() + (r.status().equals("approved") ? " · was approved" : ""));
    }

    // --------------------------------------------------------------- helpers

    /** The working days in [from, to]: not a Sunday and not a company holiday (the others are overtime). */
    static List<LocalDate> workingDays(LocalDate from, LocalDate to, Set<LocalDate> holidays) {
        List<LocalDate> out = new ArrayList<>();
        for (LocalDate d = from; !d.isAfter(to); d = d.plusDays(1))
            if (d.getDayOfWeek() != DayOfWeek.SUNDAY && !holidays.contains(d)) out.add(d);
        return out;
    }

    /**
     * Refuses a request touching a month whose payroll is finalized or paid: the payslip is
     * already fixed. Holds those months' payroll locks (shared) until the transaction ends.
     */
    private void requireOpenPayroll(LocalDate from, LocalDate to) {
        String locked = repo.lockedPayroll(from, to);
        if (locked != null)
            throw new IllegalArgumentException("payroll for " + locked + " - on-field days in that month can't change; ask a director");
    }

    private boolean canManage(AuthService.Account who, long employeeId) {
        if (who.has(AuthService.DIRECTOR)) return true;
        if (!who.has(AuthService.MANAGER)) return false;
        return repo.reportsTo(employeeId, who.id());
    }

    private OnDuty require(long id) {
        List<OnDuty> l = repo.requests("o.id = ?", id);
        if (l.isEmpty()) throw new IllegalArgumentException("on-field request not found");
        return l.get(0);
    }

    private static String range(LocalDate from, LocalDate to) {
        return from.equals(to) ? from.toString() : from + " to " + to;
    }

    private static String text(String s, int max, String missing, String field) {
        String t = s == null ? "" : s.trim();
        if (t.isEmpty()) throw new IllegalArgumentException(missing);
        if (t.length() > max) throw new IllegalArgumentException(field + " is too long (max " + max + " characters)");
        return t;
    }

    private static LocalDate date(String s, String field) {
        if (s == null || s.isBlank()) throw new IllegalArgumentException("'" + field + "' date is required");
        try {
            return LocalDate.parse(s.trim());
        } catch (DateTimeParseException e) {
            throw new IllegalArgumentException("'" + field + "' must be a date like 2026-12-24");
        }
    }

    private static LocalTime time(String s, String field) {
        if (s == null || s.isBlank()) throw new IllegalArgumentException("the " + field + " time is required");
        try {
            return LocalTime.parse(s.trim());
        } catch (DateTimeParseException e) {
            throw new IllegalArgumentException("the " + field + " time must look like 09:30");
        }
    }
}

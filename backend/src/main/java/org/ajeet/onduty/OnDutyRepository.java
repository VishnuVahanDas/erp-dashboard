package org.ajeet.onduty;

import org.ajeet.attendance.AttendanceService;
import org.springframework.context.annotation.DependsOn;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.sql.Date;
import java.sql.Time;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * SQL for on-duty requests (table on_duty_requests; never writes punches, which belong to the sync
 * agent). Creates its table at startup. After accounts: it references them.
 */
@Repository
@DependsOn("authRepository")
class OnDutyRepository {

    private final JdbcClient db;

    OnDutyRepository(JdbcClient db) {
        this.db = db;
        db.sql("""
                CREATE TABLE IF NOT EXISTS on_duty_requests (
                    id            BIGSERIAL PRIMARY KEY,
                    account_id    BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                    from_date     DATE NOT NULL,
                    to_date       DATE NOT NULL,
                    start_time    TIME NOT NULL,
                    end_time      TIME NOT NULL,
                    days          INT NOT NULL,
                    place         TEXT NOT NULL,
                    purpose       TEXT NOT NULL,
                    status        TEXT NOT NULL DEFAULT 'pending'
                                  CHECK (status IN ('pending','approved','rejected','cancelled')),
                    applied_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
                    decided_at    TIMESTAMPTZ,
                    decided_by    BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    decision_note TEXT NOT NULL DEFAULT '',
                    cancelled_at  TIMESTAMPTZ,
                    cancelled_by  BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    CHECK (to_date >= from_date),
                    CHECK (end_time > start_time)
                )""").update();
        db.sql("CREATE INDEX IF NOT EXISTS on_duty_requests_account ON on_duty_requests (account_id, from_date)").update();
    }

    // ----------------------------------------------------------------- reads

    /** Requests matching where (positional ? params), newest applied first. */
    List<OnDutyService.OnDuty> requests(String where, Object... params) {
        return db.sql("""
                        SELECT o.id, o.account_id, COALESCE(NULLIF(a.full_name,''), a.email), a.email,
                               o.from_date::text, o.to_date::text,
                               to_char(o.start_time, 'HH24:MI'), to_char(o.end_time, 'HH24:MI'),
                               o.days, o.place, o.purpose, o.status,
                               (EXTRACT(EPOCH FROM o.applied_at) * 1000)::bigint,
                               (EXTRACT(EPOCH FROM o.decided_at) * 1000)::bigint,
                               COALESCE(NULLIF(d.full_name,''), d.email), o.decision_note,
                               (EXTRACT(EPOCH FROM o.cancelled_at) * 1000)::bigint,
                               COALESCE(NULLIF(c.full_name,''), c.email)
                        FROM on_duty_requests o
                        JOIN accounts a ON a.id = o.account_id
                        LEFT JOIN accounts d ON d.id = o.decided_by
                        LEFT JOIN accounts c ON c.id = o.cancelled_by
                        """ + "WHERE (" + where + ") ORDER BY o.applied_at DESC LIMIT 1000")
                .params(params)
                .query((rs, n) -> new OnDutyService.OnDuty(rs.getLong(1), rs.getLong(2), rs.getString(3),
                        rs.getString(4), rs.getString(5), rs.getString(6), rs.getString(7), rs.getString(8),
                        rs.getInt(9), rs.getString(10), rs.getString(11), rs.getString(12), rs.getLong(13),
                        (Long) rs.getObject(14), rs.getString(15), rs.getString(16),
                        (Long) rs.getObject(17), rs.getString(18)))
                .list();
    }

    /** This account's pending / approved requests touching [from, to]. */
    record Booked(LocalDate from, LocalDate to, String status) {}

    List<Booked> bookedBetween(long accountId, LocalDate from, LocalDate to) {
        return db.sql("""
                        SELECT from_date, to_date, status FROM on_duty_requests
                        WHERE account_id = ? AND status IN ('pending','approved')
                          AND from_date <= ? AND to_date >= ?
                        ORDER BY from_date""")
                .params(accountId, Date.valueOf(to), Date.valueOf(from))
                .query((rs, n) -> new Booked(rs.getDate(1).toLocalDate(), rs.getDate(2).toLocalDate(), rs.getString(3)))
                .list();
    }

    /**
     * Approved requests as two log entries per working day (the end, then the start), for past
     * days only, newest day first. Sundays and company holidays are left out, as payroll does.
     * enrolls null = everyone; people not linked to a device user are left out (they have no log).
     */
    List<AttendanceService.AttendancePunch> approvedPunches(Collection<Integer> enrolls, LocalDate from,
                                                            LocalDate toExclusive) {
        StringBuilder sql = new StringBuilder("""
                SELECT a.enroll_number, COALESCE(NULLIF(u.name,''), NULLIF(a.full_name,''), a.email),
                       g.d::date::text, to_char(o.start_time, 'HH24:MI:SS'), to_char(o.end_time, 'HH24:MI:SS'),
                       o.place, COALESCE(NULLIF(d.full_name,''), d.email, 'a manager')
                FROM on_duty_requests o
                JOIN accounts a ON a.id = o.account_id
                LEFT JOIN users u ON u.enroll_number = a.enroll_number
                LEFT JOIN accounts d ON d.id = o.decided_by
                CROSS JOIN LATERAL generate_series(o.from_date, o.to_date, interval '1 day') AS g(d)
                WHERE o.status = 'approved' AND a.enroll_number IS NOT NULL
                  AND g.d < current_date AND EXTRACT(ISODOW FROM g.d) <> 7""");
        if (tableExists("payroll_holidays"))
            sql.append(" AND NOT EXISTS (SELECT 1 FROM payroll_holidays h WHERE h.day = g.d::date)");
        if (enrolls != null) sql.append(" AND a.enroll_number IN (:enrolls)");
        if (from != null) sql.append(" AND g.d >= :from");
        if (toExclusive != null) sql.append(" AND g.d < :to");
        sql.append(" ORDER BY g.d DESC LIMIT 1000");
        JdbcClient.StatementSpec q = db.sql(sql.toString());
        if (enrolls != null) q = q.param("enrolls", List.copyOf(enrolls));
        if (from != null) q = q.param("from", Date.valueOf(from));
        if (toExclusive != null) q = q.param("to", Date.valueOf(toExclusive));
        List<AttendanceService.AttendancePunch> out = new ArrayList<>();
        q.query(rs -> {
            String day = rs.getString(3), label = OnDutyService.LABEL + " · " + rs.getString(6), by = rs.getString(7);
            out.add(new AttendanceService.AttendancePunch(rs.getInt(1), rs.getString(2), day + " " + rs.getString(5), label, by));
            out.add(new AttendanceService.AttendancePunch(rs.getInt(1), rs.getString(2), day + " " + rs.getString(4), label, by));
        });
        return out;
    }

    /**
     * Company holidays in [from, to]. They live in payroll_holidays (one list for leave, attendance
     * and payroll, managed in Payroll); the table may not exist yet on a brand-new database.
     */
    Set<LocalDate> holidays(LocalDate from, LocalDate to) {
        Set<LocalDate> out = new HashSet<>();
        if (!tableExists("payroll_holidays")) return out;
        db.sql("SELECT day FROM payroll_holidays WHERE day BETWEEN ? AND ?")
                .params(Date.valueOf(from), Date.valueOf(to))
                .query(rs -> { out.add(rs.getDate(1).toLocalDate()); });
        return out;
    }

    boolean reportsTo(long employeeId, long managerId) {
        return db.sql("SELECT 1 FROM reporting_lines WHERE employee_id = ? AND manager_id = ? LIMIT 1")
                .params(employeeId, managerId).query(Integer.class).optional().isPresent();
    }

    /** "Today" from the database, the same clock the attendance views use. */
    LocalDate today() {
        return db.sql("SELECT current_date").query(Date.class).single().toLocalDate();
    }

    // ---------------------------------------------------------------- writes

    /** Until the transaction ends, no other on-duty change for this person (the overlap check). */
    void lockAccount(long accountId) {
        db.sql("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))")
                .param("key", "on-duty:" + accountId).query((rs, n) -> 1).single();
    }

    long insert(long accountId, LocalDate from, LocalDate to, LocalTime start, LocalTime end, int days,
                String place, String purpose) {
        return db.sql("""
                        INSERT INTO on_duty_requests (account_id, from_date, to_date, start_time, end_time, days, place, purpose)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id""")
                .params(accountId, Date.valueOf(from), Date.valueOf(to), Time.valueOf(start), Time.valueOf(end),
                        days, place, purpose)
                .query(Long.class).single();
    }

    /** Approves or rejects a request that is still pending; 0 = already decided. */
    int decide(long id, String status, long by, String note) {
        return db.sql("""
                        UPDATE on_duty_requests SET status = ?, decided_at = now(), decided_by = ?, decision_note = ?
                        WHERE id = ? AND status = 'pending'""")
                .params(status, by, note, id).update();
    }

    /** Cancels a pending or approved request; 0 = it was neither any more. */
    int cancel(long id, long by) {
        return db.sql("""
                        UPDATE on_duty_requests SET status = 'cancelled', cancelled_at = now(), cancelled_by = ?
                        WHERE id = ? AND status IN ('pending','approved')""")
                .params(by, id).update();
    }

    /**
     * The first month in [from, to] whose payroll is finalized or paid, as "2026-11 is finalized";
     * null when every month is open (or there's no payroll yet). Takes each month's payroll lock
     * shared, oldest first, until the transaction ends, so none is finalized before the write
     * (PayrollRepository.lockMonth takes it exclusive).
     */
    String lockedPayroll(LocalDate from, LocalDate to) {
        if (!tableExists("payroll_runs")) return null;
        for (YearMonth m = YearMonth.from(from); !m.isAfter(YearMonth.from(to)); m = m.plusMonths(1)) {
            db.sql("SELECT pg_advisory_xact_lock_shared(hashtextextended(:key, 0))")
                    .param("key", "payroll-run:" + m).query((rs, n) -> 1).single();
            String s = db.sql("SELECT status FROM payroll_runs WHERE month = ? AND status <> 'draft'")
                    .params(Date.valueOf(m.atDay(1))).query(String.class).optional().orElse(null);
            if (s != null) return m + " is " + s;
        }
        return null;
    }

    private boolean tableExists(String table) {
        return Boolean.TRUE.equals(db.sql("SELECT to_regclass(?) IS NOT NULL").params(table).query(Boolean.class).single());
    }
}

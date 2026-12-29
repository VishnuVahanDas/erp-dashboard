package org.ajeet.activity;

import org.springframework.context.annotation.DependsOn;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.util.ArrayList;
import java.util.List;

/**
 * SQL for the activity log (table activity_log): one row per change anyone makes, append-only (never
 * updated or deleted). Created after accounts (it references them) and after the inventory and expense
 * tables, whose in-charge and accountant lists it copies in once as the first entries.
 */
@Repository
@DependsOn({"authRepository", "inventoryRepository", "expenseRepository"})
class ActivityRepository {

    private final JdbcClient db;

    ActivityRepository(JdbcClient db) {
        this.db = db;
        db.sql("""
                CREATE TABLE IF NOT EXISTS activity_log (
                    id         BIGSERIAL PRIMARY KEY,
                    at         TIMESTAMPTZ NOT NULL DEFAULT now(),
                    actor_id   BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    area       TEXT NOT NULL,
                    action     TEXT NOT NULL,
                    subject_id BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    detail     TEXT NOT NULL DEFAULT ''
                )""").update();
        db.sql("CREATE INDEX IF NOT EXISTS activity_log_at ON activity_log (at DESC, id DESC)").update();
        db.sql("CREATE INDEX IF NOT EXISTS activity_log_area ON activity_log (area, at DESC)").update();
        db.sql("CREATE INDEX IF NOT EXISTS activity_log_actor ON activity_log (actor_id, at DESC)").update();
        db.sql("CREATE INDEX IF NOT EXISTS activity_log_subject ON activity_log (subject_id, at DESC)").update();
        // the in-charges and accountants named before the log was kept, once: while it has no such entry
        db.sql("""
                INSERT INTO activity_log (at, actor_id, area, action, subject_id, detail)
                SELECT added_at, added_by, 'inventory', 'incharge-added', account_id, 'before the activity log was kept'
                FROM inventory_incharges
                WHERE NOT EXISTS (SELECT 1 FROM activity_log WHERE action LIKE 'incharge-%')""").update();
        db.sql("""
                INSERT INTO activity_log (at, actor_id, area, action, subject_id, detail)
                SELECT added_at, added_by, 'expenses', 'accountant-added', account_id, 'before the activity log was kept'
                FROM expense_accountants
                WHERE NOT EXISTS (SELECT 1 FROM activity_log WHERE action LIKE 'accountant-%')""").update();
    }

    void insert(Long actorId, String area, String action, Long subjectId, String detail) {
        db.sql("INSERT INTO activity_log (actor_id, area, action, subject_id, detail) VALUES (?, ?, ?, ?, ?)")
                .params(actorId, area, action, subjectId, detail).update();
    }

    /**
     * Entries matching the filter, newest first, at most limit. from / to: yyyy-MM-dd, office days (Asia/Kolkata),
     * to inclusive; person: the one who did it or whom it was about; before: the last id of a page, for the next one.
     */
    List<ActivityService.Entry> find(ActivityService.Filter f, int limit) {
        List<String> where = new ArrayList<>();
        List<Object> params = new ArrayList<>();
        if (f.from() != null) { where.add("l.at >= (?::date)::timestamp AT TIME ZONE 'Asia/Kolkata'"); params.add(f.from().toString()); }
        if (f.to() != null) { where.add("l.at < ((?::date) + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'"); params.add(f.to().toString()); }
        if (!f.areas().isEmpty()) { where.add("l.area = ANY (?)"); params.add(f.areas().toArray(String[]::new)); }
        if (!f.actions().isEmpty()) { where.add("l.action = ANY (?)"); params.add(f.actions().toArray(String[]::new)); }
        if (f.person() != null) { where.add("(l.actor_id = ? OR l.subject_id = ?)"); params.add(f.person()); params.add(f.person()); }
        // the next page: entries older than that one (same order as below: time, then id)
        if (f.before() != null) { where.add("(l.at, l.id) < (SELECT at, id FROM activity_log WHERE id = ?)"); params.add(f.before()); }
        if (!f.q().isEmpty()) {
            where.add("""
                    (l.detail ILIKE ? OR l.action ILIKE ? OR a.full_name ILIKE ? OR a.email ILIKE ?
                     OR s.full_name ILIKE ? OR s.email ILIKE ?)""");
            String like = "%" + f.q().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
            for (int i = 0; i < 6; i++) params.add(like);
        }
        params.add(limit);
        return db.sql("""
                        SELECT l.id, (EXTRACT(EPOCH FROM l.at) * 1000)::bigint, l.area, l.action,
                               l.actor_id, COALESCE(NULLIF(a.full_name, ''), a.email),
                               l.subject_id, COALESCE(NULLIF(s.full_name, ''), s.email), l.detail
                        FROM activity_log l
                        LEFT JOIN accounts a ON a.id = l.actor_id
                        LEFT JOIN accounts s ON s.id = l.subject_id
                        """ + "WHERE " + (where.isEmpty() ? "true" : String.join(" AND ", where))
                        + " ORDER BY l.at DESC, l.id DESC LIMIT ?")
                .params(params)
                .query((rs, n) -> new ActivityService.Entry(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getString(4),
                        (Long) rs.getObject(5), rs.getString(6), (Long) rs.getObject(7), rs.getString(8), rs.getString(9)))
                .list();
    }
}

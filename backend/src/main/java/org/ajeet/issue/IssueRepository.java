package org.ajeet.issue;

import org.springframework.context.annotation.DependsOn;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.util.List;

/**
 * SQL for issues (tables issues, issue_comments).
 * Creates its tables at startup; after accounts (references them).
 */
@Repository
@DependsOn("authRepository")
class IssueRepository {

    private final JdbcClient db;

    IssueRepository(JdbcClient db) {
        this.db = db;
        db.sql("""
                CREATE TABLE IF NOT EXISTS issues (
                    id              BIGSERIAL PRIMARY KEY,
                    subject         TEXT NOT NULL,
                    against         TEXT NOT NULL,
                    description     TEXT NOT NULL DEFAULT '',
                    status          TEXT NOT NULL DEFAULT 'hold'
                                    CHECK (status IN ('hold','on','resolved')),
                    created_by      BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
                    assigned_to     BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
                    resolved_by     BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    resolved_at     TIMESTAMPTZ
                )""").update();
        db.sql("CREATE INDEX IF NOT EXISTS issues_created_by ON issues (created_by)").update();
        db.sql("CREATE INDEX IF NOT EXISTS issues_assigned_to ON issues (assigned_to)").update();
        db.sql("CREATE INDEX IF NOT EXISTS issues_status ON issues (status)").update();

        db.sql("""
                CREATE TABLE IF NOT EXISTS issue_comments (
                    id              BIGSERIAL PRIMARY KEY,
                    issue_id        BIGINT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
                    changed_by      BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                    old_status      TEXT,
                    new_status      TEXT NOT NULL CHECK (new_status IN ('hold','on','resolved')),
                    comment         TEXT NOT NULL DEFAULT '',
                    changed_at      TIMESTAMPTZ NOT NULL DEFAULT now()
                )""").update();
        db.sql("CREATE INDEX IF NOT EXISTS issue_comments_issue ON issue_comments (issue_id)").update();
    }

    // ----------------------------------------------------------------- reads

    List<IssueService.Issue> issues(String where, Object... params) {
        return db.sql("""
                        SELECT i.id, i.subject, i.against, i.description, i.status,
                               i.created_by, COALESCE(NULLIF(c.full_name,''), c.email),
                               i.assigned_to, COALESCE(NULLIF(a.full_name,''), a.email),
                               i.resolved_by, COALESCE(NULLIF(r.full_name,''), r.email),
                               (EXTRACT(EPOCH FROM i.created_at) * 1000)::bigint,
                               (EXTRACT(EPOCH FROM i.updated_at) * 1000)::bigint,
                               (EXTRACT(EPOCH FROM i.resolved_at) * 1000)::bigint
                        FROM issues i
                        JOIN accounts c ON c.id = i.created_by
                        LEFT JOIN accounts a ON a.id = i.assigned_to
                        LEFT JOIN accounts r ON r.id = i.resolved_by
                        """ + "WHERE (" + where + ") ORDER BY i.updated_at DESC")
                .params(params)
                .query((rs, n) -> new IssueService.Issue(
                        rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
                        rs.getLong(6), rs.getString(7), rs.getLong(8), rs.getString(9),
                        rs.getLong(10), rs.getString(11),
                        rs.getLong(12), rs.getLong(13), rs.getLong(14)))
                .list();
    }

    IssueService.Issue getById(long id) {
        return db.sql("""
                        SELECT i.id, i.subject, i.against, i.description, i.status,
                               i.created_by, COALESCE(NULLIF(c.full_name,''), c.email),
                               i.assigned_to, COALESCE(NULLIF(a.full_name,''), a.email),
                               i.resolved_by, COALESCE(NULLIF(r.full_name,''), r.email),
                               (EXTRACT(EPOCH FROM i.created_at) * 1000)::bigint,
                               (EXTRACT(EPOCH FROM i.updated_at) * 1000)::bigint,
                               (EXTRACT(EPOCH FROM i.resolved_at) * 1000)::bigint
                        FROM issues i
                        JOIN accounts c ON c.id = i.created_by
                        LEFT JOIN accounts a ON a.id = i.assigned_to
                        LEFT JOIN accounts r ON r.id = i.resolved_by
                        WHERE i.id = ?""")
                .params(id)
                .query((rs, n) -> new IssueService.Issue(
                        rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
                        rs.getLong(6), rs.getString(7), rs.getLong(8), rs.getString(9),
                        rs.getLong(10), rs.getString(11),
                        rs.getLong(12), rs.getLong(13), rs.getLong(14)))
                .optional()
                .orElse(null);
    }

    List<IssueService.Comment> getComments(long issueId) {
        return db.sql("""
                        SELECT ic.id, ic.issue_id, ic.changed_by, COALESCE(NULLIF(a.full_name,''), a.email),
                               ic.old_status, ic.new_status, ic.comment,
                               (EXTRACT(EPOCH FROM ic.changed_at) * 1000)::bigint
                        FROM issue_comments ic
                        JOIN accounts a ON a.id = ic.changed_by
                        WHERE ic.issue_id = ?
                        ORDER BY ic.changed_at""")
                .params(issueId)
                .query((rs, n) -> new IssueService.Comment(
                        rs.getLong(1), rs.getLong(2), rs.getLong(3), rs.getString(4),
                        rs.getString(5), rs.getString(6), rs.getString(7), rs.getLong(8)))
                .list();
    }

    // ----------------------------------------------------------------- writes

    long create(long createdBy, String subject, String against, String description, Long assignedTo) {
        return db.sql("""
                INSERT INTO issues (created_by, subject, against, description, assigned_to)
                VALUES (?, ?, ?, ?, ?) RETURNING id""")
                .params(createdBy, subject, against, description != null ? description : "", assignedTo)
                .query(Long.class).single();
    }

    int updateStatus(long id, String newStatus, long changedBy, String comment) {
        db.sql("""
                INSERT INTO issue_comments (issue_id, changed_by, old_status, new_status, comment)
                SELECT id, ?, status, ?, ? FROM issues WHERE id = ?""")
                .params(changedBy, newStatus, comment != null ? comment : "", id)
                .update();

        return db.sql("""
                UPDATE issues
                SET status = ?, updated_at = now()
                WHERE id = ?""")
                .params(newStatus, id)
                .update();
    }

    int resolve(long id, long resolvedBy) {
        db.sql("""
                INSERT INTO issue_comments (issue_id, changed_by, old_status, new_status, comment)
                SELECT id, ?, status, 'resolved', '' FROM issues WHERE id = ? AND status <> 'resolved'""")
                .params(resolvedBy, id)
                .update();

        return db.sql("""
                UPDATE issues
                SET status = 'resolved', resolved_by = ?, resolved_at = now(), updated_at = now()
                WHERE id = ? AND status <> 'resolved'""")
                .params(resolvedBy, id)
                .update();
    }

    boolean activeAccount(long accountId) {
        return db.sql("SELECT 1 FROM accounts WHERE id = ? AND status = 'active'")
                .params(accountId)
                .query(Integer.class)
                .optional()
                .isPresent();
    }

    boolean manages(long managerId, long employeeId) {
        return db.sql("""
                SELECT 1 FROM reporting_lines
                WHERE manager_id = ? AND employee_id = ?""")
                .params(managerId, employeeId)
                .query(Integer.class)
                .optional()
                .isPresent();
    }
}

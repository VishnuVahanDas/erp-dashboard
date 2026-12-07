package org.ajeet.expenses;

import org.springframework.context.annotation.DependsOn;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.sql.Date;
import java.util.List;

/**
 * SQL for expenses (claims, approvals, categories).
 * Creates and migrates its tables at startup.
 */
@Repository
@DependsOn("authRepository")
class ExpensesRepository {

    private final JdbcClient db;

    ExpensesRepository(JdbcClient db) {
        this.db = db;
        db.sql("""
                CREATE TABLE IF NOT EXISTS expense_categories (
                    id          BIGSERIAL PRIMARY KEY,
                    name        TEXT NOT NULL UNIQUE,
                    description TEXT NOT NULL DEFAULT '',
                    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
                )""").update();
        db.sql("""
                CREATE TABLE IF NOT EXISTS expenses (
                    id              BIGSERIAL PRIMARY KEY,
                    account_id      BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                    category        TEXT NOT NULL,
                    amount          NUMERIC(12,2) NOT NULL CHECK (amount > 0),
                    description     TEXT NOT NULL,
                    status          TEXT NOT NULL DEFAULT 'pending'
                                    CHECK (status IN ('pending','approved','rejected','paid')),
                    submitted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
                    decided_by      BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    decided_at      TIMESTAMPTZ,
                    decision_note   TEXT NOT NULL DEFAULT '',
                    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
                )""").update();
        db.sql("CREATE INDEX IF NOT EXISTS expenses_account ON expenses (account_id, status)").update();
    }

    // ------------------------------------------------- read

    List<ExpensesService.Expense> expenses(String where, Object... params) {
        return db.sql("""
                        SELECT e.id, e.account_id, COALESCE(NULLIF(a.full_name,''), a.email),
                               a.email, e.category, e.amount, e.description, e.status,
                               (EXTRACT(EPOCH FROM e.submitted_at) * 1000)::bigint,
                               COALESCE(NULLIF(d.full_name,''), d.email),
                               (EXTRACT(EPOCH FROM e.decided_at) * 1000)::bigint, e.decision_note
                        FROM expenses e
                        JOIN accounts a ON a.id = e.account_id
                        LEFT JOIN accounts d ON d.id = e.decided_by
                        """ + "WHERE " + where + " ORDER BY e.created_at DESC")
                .params(params)
                .query((rs, n) -> new ExpensesService.Expense(rs.getLong(1), rs.getLong(2), rs.getString(3),
                        rs.getString(4), rs.getString(5), rs.getDouble(6), rs.getString(7), rs.getString(8),
                        rs.getLong(9), rs.getString(10), (Long) rs.getObject(11), rs.getString(12)))
                .list();
    }

    /** Who submitted the claim, or null when there's no such expense. */
    Long ownerOf(long id) {
        return db.sql("SELECT account_id FROM expenses WHERE id = ?").params(id).query(Long.class).optional().orElse(null);
    }

    boolean reportsTo(long employeeId, long managerId) {
        return db.sql("SELECT 1 FROM reporting_lines WHERE employee_id = ? AND manager_id = ? LIMIT 1")
                .params(employeeId, managerId).query(Integer.class).optional().isPresent();
    }

    // ------------------------------------------------- write

    long insertExpense(long accountId, String category, double amount, String description) {
        return db.sql("""
                        INSERT INTO expenses (account_id, category, amount, description)
                        VALUES (?, ?, ?, ?) RETURNING id""")
                .params(accountId, category, amount, description).query(Long.class).single();
    }

    int approveExpense(long id, long by, String note) {
        return db.sql("""
                        UPDATE expenses SET status = 'approved', decided_by = ?, decided_at = now(),
                            decision_note = ? WHERE id = ? AND status = 'pending'""")
                .params(by, note, id).update();
    }

    int rejectExpense(long id, long by, String note) {
        return db.sql("""
                        UPDATE expenses SET status = 'rejected', decided_by = ?, decided_at = now(),
                            decision_note = ? WHERE id = ? AND status = 'pending'""")
                .params(by, note, id).update();
    }

    int markPaid(long id) {
        return db.sql("UPDATE expenses SET status = 'paid' WHERE id = ? AND status = 'approved'")
                .params(id).update();
    }
}

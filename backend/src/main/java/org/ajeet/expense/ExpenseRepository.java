package org.ajeet.expense;

import org.springframework.context.annotation.DependsOn;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.util.List;

/**
 * SQL for expenses (tables expense_accountants, expense_requests, expense_attachments).
 * Creates its tables at startup; after accounts (references them).
 */
@Repository
@DependsOn("authRepository")
class ExpenseRepository {

    private final JdbcClient db;

    ExpenseRepository(JdbcClient db) {
        this.db = db;
        // the people who pay approved claims: a list directors keep, like the inventory in-charges
        db.sql("""
                CREATE TABLE IF NOT EXISTS expense_accountants (
                    account_id BIGINT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
                    added_by   BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    added_at   TIMESTAMPTZ NOT NULL DEFAULT now()
                )""").update();
        db.sql("""
                CREATE TABLE IF NOT EXISTS expense_requests (
                    id              BIGSERIAL PRIMARY KEY,
                    account_id      BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                    type            TEXT NOT NULL,
                    remark          TEXT NOT NULL DEFAULT '',
                    amount          NUMERIC(12,2) NOT NULL CHECK (amount > 0),
                    receiver_id     BIGINT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
                    status          TEXT NOT NULL DEFAULT 'pending'
                                    CHECK (status IN ('pending','approved','accounts_review','receiver_pending','completed','cancelled')),
                    approved_by     BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    approved_at     TIMESTAMPTZ,
                    approval_note   TEXT NOT NULL DEFAULT '',
                    decided_by      BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    decided_at      TIMESTAMPTZ,
                    decided_status  TEXT CHECK (decided_status IN ('paid','unpaid')),
                    received_by     BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    received_at     TIMESTAMPTZ,
                    receipt_status  TEXT CHECK (receipt_status IN ('received','not_received')),
                    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
                )""").update();
        // the accountant's reason when they decline to pay
        db.sql("ALTER TABLE expense_requests ADD COLUMN IF NOT EXISTS accounts_note TEXT NOT NULL DEFAULT ''").update();
        db.sql("CREATE INDEX IF NOT EXISTS expense_requests_account ON expense_requests (account_id, created_at)").update();
        db.sql("CREATE INDEX IF NOT EXISTS expense_requests_receiver ON expense_requests (receiver_id, status)").update();
        db.sql("CREATE INDEX IF NOT EXISTS expense_requests_status ON expense_requests (status)").update();

        db.sql("""
                CREATE TABLE IF NOT EXISTS expense_attachments (
                    id            BIGSERIAL PRIMARY KEY,
                    request_id    BIGINT NOT NULL REFERENCES expense_requests(id) ON DELETE CASCADE,
                    file_name     TEXT NOT NULL,
                    file_data     BYTEA NOT NULL,
                    uploaded_at   TIMESTAMPTZ NOT NULL DEFAULT now()
                )""").update();
        db.sql("CREATE INDEX IF NOT EXISTS expense_attachments_request ON expense_attachments (request_id)").update();
    }

    // ----------------------------------------------------------- accountants

    boolean isAccountant(long accountId) {
        return db.sql("SELECT 1 FROM expense_accountants WHERE account_id = ?")
                .params(accountId).query(Integer.class).optional().isPresent();
    }

    List<ExpenseService.Accountant> accountants() {
        return db.sql("""
                        SELECT a.id, COALESCE(NULLIF(a.full_name,''), a.email), a.email, a.status,
                               COALESCE(NULLIF(b.full_name,''), b.email), (EXTRACT(EPOCH FROM x.added_at) * 1000)::bigint
                        FROM expense_accountants x
                        JOIN accounts a ON a.id = x.account_id
                        LEFT JOIN accounts b ON b.id = x.added_by
                        ORDER BY 2""")
                .query((rs, n) -> new ExpenseService.Accountant(rs.getLong(1), rs.getString(2), rs.getString(3),
                        rs.getString(4), rs.getString(5), rs.getLong(6)))
                .list();
    }

    /** 0 = they already were one. */
    int addAccountant(long accountId, long by) {
        return db.sql("INSERT INTO expense_accountants (account_id, added_by) VALUES (?, ?) ON CONFLICT DO NOTHING")
                .params(accountId, by).update();
    }

    int removeAccountant(long accountId) {
        return db.sql("DELETE FROM expense_accountants WHERE account_id = ?").params(accountId).update();
    }

    // ----------------------------------------------------------------- reads

    List<ExpenseService.ExpenseRequest> requests(String where, Object... params) {
        return db.sql("""
                        SELECT r.id, r.account_id, COALESCE(NULLIF(a.full_name,''), a.email), a.email,
                               r.type, r.remark, r.amount, r.receiver_id, COALESCE(NULLIF(rec.full_name,''), rec.email),
                               r.status, r.approved_by, COALESCE(NULLIF(apr.full_name,''), apr.email),
                               r.approval_note, r.decided_by, COALESCE(NULLIF(dec.full_name,''), dec.email),
                               r.decided_status, r.accounts_note, r.received_by, r.receipt_status,
                               (EXTRACT(EPOCH FROM r.created_at) * 1000)::bigint,
                               (EXTRACT(EPOCH FROM r.approved_at) * 1000)::bigint,
                               (EXTRACT(EPOCH FROM r.decided_at) * 1000)::bigint,
                               (EXTRACT(EPOCH FROM r.received_at) * 1000)::bigint
                        FROM expense_requests r
                        JOIN accounts a ON a.id = r.account_id
                        JOIN accounts rec ON rec.id = r.receiver_id
                        LEFT JOIN accounts apr ON apr.id = r.approved_by
                        LEFT JOIN accounts dec ON dec.id = r.decided_by
                        """ + "WHERE (" + where + ") ORDER BY r.created_at DESC")
                .params(params)
                .query((rs, n) -> new ExpenseService.ExpenseRequest(
                        rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getString(4),
                        rs.getString(5), rs.getString(6), rs.getBigDecimal(7), rs.getLong(8), rs.getString(9),
                        rs.getString(10), rs.getLong(11), rs.getString(12), rs.getString(13),
                        rs.getLong(14), rs.getString(15), rs.getString(16), rs.getString(17),
                        rs.getLong(18), rs.getString(19),
                        rs.getLong(20), rs.getLong(21), rs.getLong(22), rs.getLong(23)))
                .list();
    }

    ExpenseService.ExpenseRequest getById(long id) {
        return requests("r.id = ?", id).stream().findFirst().orElse(null);
    }

    List<ExpenseService.Attachment> getAttachments(long requestId) {
        return db.sql("""
                        SELECT id, file_name, (EXTRACT(EPOCH FROM uploaded_at) * 1000)::bigint
                        FROM expense_attachments
                        WHERE request_id = ?
                        ORDER BY uploaded_at""")
                .params(requestId)
                .query((rs, n) -> new ExpenseService.Attachment(rs.getLong(1), rs.getString(2), rs.getLong(3)))
                .list();
    }

    /** The file of one attachment of this claim (null when the claim has no such attachment). */
    byte[] getAttachmentData(long requestId, long attachmentId) {
        return db.sql("SELECT file_data FROM expense_attachments WHERE id = ? AND request_id = ?")
                .params(attachmentId, requestId)
                .query(byte[].class)
                .optional()
                .orElse(null);
    }

    // ----------------------------------------------------------------- writes

    long create(long accountId, String type, String remark, java.math.BigDecimal amount, long receiverId) {
        return db.sql("""
                INSERT INTO expense_requests (account_id, type, remark, amount, receiver_id)
                VALUES (?, ?, ?, ?, ?) RETURNING id""")
                .params(accountId, type, remark, amount, receiverId)
                .query(Long.class).single();
    }

    int approve(long id, long approvedBy, String note) {
        return db.sql("""
                UPDATE expense_requests
                SET status = 'approved', approved_by = ?, approved_at = now(), approval_note = ?
                WHERE id = ? AND status = 'pending'""")
                .params(approvedBy, note, id)
                .update();
    }

    int reject(long id, long approvedBy, String note) {
        return db.sql("""
                UPDATE expense_requests
                SET status = 'cancelled', approved_by = ?, approved_at = now(), approval_note = ?
                WHERE id = ? AND status = 'pending'""")
                .params(approvedBy, note, id)
                .update();
    }

    int markForAccountsReview(long id) {
        return db.sql("""
                UPDATE expense_requests
                SET status = 'accounts_review'
                WHERE id = ? AND status = 'approved'""")
                .params(id)
                .update();
    }

    /** paid: on to the receiver to confirm; unpaid: declined by the accountant (ends the claim). */
    int markPaid(long id, long decidedBy, String paidStatus, String note) {
        return db.sql("""
                UPDATE expense_requests
                SET status = ?, decided_by = ?, decided_at = now(), decided_status = ?, accounts_note = ?
                WHERE id = ? AND status = 'accounts_review'""")
                .params(paidStatus.equals("paid") ? "receiver_pending" : "cancelled", decidedBy, paidStatus, note, id)
                .update();
    }

    int confirmReceipt(long id, long receivedBy, String receiptStatus) {
        return db.sql("""
                UPDATE expense_requests
                SET status = 'completed', received_by = ?, received_at = now(), receipt_status = ?
                WHERE id = ? AND status = 'receiver_pending'""")
                .params(receivedBy, receiptStatus, id)
                .update();
    }

    int addAttachment(long requestId, String fileName, byte[] fileData) {
        return db.sql("""
                INSERT INTO expense_attachments (request_id, file_name, file_data)
                VALUES (?, ?, ?)""")
                .params(requestId, fileName, fileData)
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

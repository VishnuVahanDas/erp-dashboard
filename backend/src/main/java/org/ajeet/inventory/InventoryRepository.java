package org.ajeet.inventory;

import org.springframework.context.annotation.DependsOn;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.util.List;

/**
 * SQL for the inventory (tables inventory_incharges, inventory_items, inventory_requests).
 * Creates its tables at startup; after accounts (references them).
 */
@Repository
@DependsOn("authRepository")
class InventoryRepository {

    private final JdbcClient db;

    InventoryRepository(JdbcClient db) {
        this.db = db;
        db.sql("""
                CREATE TABLE IF NOT EXISTS inventory_incharges (
                    account_id BIGINT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
                    added_by   BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    added_at   TIMESTAMPTZ NOT NULL DEFAULT now()
                )""").update();
        db.sql("""
                CREATE TABLE IF NOT EXISTS inventory_items (
                    id          BIGSERIAL PRIMARY KEY,
                    name        TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    stock       INT NOT NULL DEFAULT 0 CHECK (stock >= 0),
                    active      BOOLEAN NOT NULL DEFAULT true,
                    created_by  BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
                    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
                )""").update();
        // one item per name (ignoring case), so the list has no look-alikes
        db.sql("CREATE UNIQUE INDEX IF NOT EXISTS inventory_items_name ON inventory_items (lower(name))").update();
        // item metadata: brand, category, SKU
        db.sql("ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS brand TEXT NOT NULL DEFAULT ''").update();
        db.sql("ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT ''").update();
        db.sql("ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS sku TEXT NOT NULL DEFAULT ''").update();
        db.sql("""
                CREATE TABLE IF NOT EXISTS inventory_requests (
                    id            BIGSERIAL PRIMARY KEY,
                    account_id    BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                    item_id       BIGINT NOT NULL REFERENCES inventory_items(id),
                    quantity      INT NOT NULL CHECK (quantity > 0),
                    reason        TEXT NOT NULL DEFAULT '',
                    priority      TEXT NOT NULL DEFAULT 'medium'
                                  CHECK (priority IN ('low','medium','high','critical')),
                    status        TEXT NOT NULL DEFAULT 'pending'
                                  CHECK (status IN ('pending','approved','rejected','cancelled','delivered')),
                    decided_by    BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    decided_at    TIMESTAMPTZ,
                    decision_note TEXT NOT NULL DEFAULT '',
                    delivered_at  TIMESTAMPTZ,
                    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
                )""").update();
        db.sql("ALTER TABLE inventory_requests ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','critical'))").update();
        db.sql("""
                CREATE TABLE IF NOT EXISTS inventory_returns (
                    id              BIGSERIAL PRIMARY KEY,
                    request_id      BIGINT NOT NULL REFERENCES inventory_requests(id) ON DELETE CASCADE,
                    item_id         BIGINT NOT NULL REFERENCES inventory_items(id),
                    account_id      BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                    quantity        INT NOT NULL CHECK (quantity > 0),
                    reason          TEXT NOT NULL DEFAULT '',
                    condition       TEXT NOT NULL DEFAULT 'pending'
                                    CHECK (condition IN ('pending','damaged','good')),
                    status          TEXT NOT NULL DEFAULT 'pending'
                                    CHECK (status IN ('pending', 'inspected', 'completed')),
                    inspected_by    BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    inspected_at    TIMESTAMPTZ,
                    inspection_note TEXT NOT NULL DEFAULT '',
                    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
                )""").update();
        // one return per delivered request; skipped while older duplicate rows exist, so startup never fails
        // (requestReturn also locks the request row, so the rule holds either way)
        db.sql("""
                DO $$ BEGIN
                    IF NOT EXISTS (SELECT 1 FROM inventory_returns GROUP BY request_id HAVING count(*) > 1) THEN
                        CREATE UNIQUE INDEX IF NOT EXISTS inventory_returns_request ON inventory_returns (request_id);
                    END IF;
                END $$""").update();
    }

    // ------------------------------------------------------------ in-charges

    boolean isIncharge(long accountId) {
        return db.sql("SELECT 1 FROM inventory_incharges WHERE account_id = ?")
                .params(accountId).query(Integer.class).optional().isPresent();
    }

    List<InventoryService.Incharge> incharges() {
        return db.sql("""
                        SELECT a.id, COALESCE(NULLIF(a.full_name,''), a.email), a.email, a.status,
                               COALESCE(NULLIF(b.full_name,''), b.email), (EXTRACT(EPOCH FROM i.added_at) * 1000)::bigint
                        FROM inventory_incharges i
                        JOIN accounts a ON a.id = i.account_id
                        LEFT JOIN accounts b ON b.id = i.added_by
                        ORDER BY 2""")
                .query((rs, n) -> new InventoryService.Incharge(rs.getLong(1), rs.getString(2), rs.getString(3),
                        rs.getString(4), rs.getString(5), rs.getLong(6)))
                .list();
    }

    /** false when the account doesn't exist or isn't active. */
    boolean activeAccount(long accountId) {
        return db.sql("SELECT 1 FROM accounts WHERE id = ? AND status = 'active'")
                .params(accountId).query(Integer.class).optional().isPresent();
    }

    void addIncharge(long accountId, long by) {
        db.sql("INSERT INTO inventory_incharges (account_id, added_by) VALUES (?, ?) ON CONFLICT DO NOTHING")
                .params(accountId, by).update();
    }

    int removeIncharge(long accountId) {
        return db.sql("DELETE FROM inventory_incharges WHERE account_id = ?").params(accountId).update();
    }

    // ----------------------------------------------------------------- items

    /** Items, by name; activeOnly hides retired ones. pending = units asked for and waiting. */
    List<InventoryService.Item> items(boolean activeOnly) {
        return db.sql("""
                        SELECT i.id, i.name, i.description, i.stock, i.active,
                               COALESCE((SELECT SUM(r.quantity) FROM inventory_requests r
                                         WHERE r.item_id = i.id AND r.status = 'pending'), 0)::int,
                               i.brand, i.category, i.sku
                        FROM inventory_items i
                        """ + (activeOnly ? "WHERE i.active " : "") + "ORDER BY lower(i.name)")
                .query((rs, n) -> new InventoryService.Item(rs.getLong(1), rs.getString(2), rs.getString(3),
                        rs.getInt(4), rs.getBoolean(5), rs.getInt(6), rs.getString(7), rs.getString(8), rs.getString(9)))
                .list();
    }

    /** Throws DuplicateKeyException when an item has that name. */
    long insertItem(String name, String description, int stock, long by) {
        return insertItem(name, description, stock, by, "", "", "");
    }

    long insertItem(String name, String description, int stock, long by, String brand, String category, String sku) {
        return db.sql("""
                        INSERT INTO inventory_items (name, description, stock, created_by, brand, category, sku)
                        VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id""")
                .params(name, description, stock, by, brand, category, sku).query(Long.class).single();
    }

    /** Throws DuplicateKeyException when another item has that name; 0 = no such item. */
    int updateItem(long id, String name, String description, int stock, boolean active) {
        return updateItem(id, name, description, stock, active, "", "", "");
    }

    int updateItem(long id, String name, String description, int stock, boolean active, String brand, String category, String sku) {
        return db.sql("""
                        UPDATE inventory_items SET name = ?, description = ?, stock = ?, active = ?, brand = ?, category = ?, sku = ?, updated_at = now()
                        WHERE id = ?""")
                .params(name, description, stock, active, brand, category, sku, id).update();
    }

    /** The item's stock, locked for this transaction (approvals of the same item run one at a time); null = none. */
    Integer lockStock(long itemId) {
        return db.sql("SELECT stock FROM inventory_items WHERE id = ? FOR UPDATE")
                .params(itemId).query(Integer.class).optional().orElse(null);
    }

    Boolean itemActive(long itemId) {
        return db.sql("SELECT active FROM inventory_items WHERE id = ?")
                .params(itemId).query(Boolean.class).optional().orElse(null);
    }

    void takeStock(long itemId, int quantity) {
        db.sql("UPDATE inventory_items SET stock = stock - ?, updated_at = now() WHERE id = ?")
                .params(quantity, itemId).update();
    }

    // -------------------------------------------------------------- requests

    /** Requests matching where (positional ? params), by priority then newest first. */
    List<InventoryService.Request> requests(String where, Object... params) {
        return db.sql("""
                        SELECT r.id, r.account_id, COALESCE(NULLIF(a.full_name,''), a.email), a.email,
                               r.item_id, i.name, r.quantity, r.reason, r.priority, r.status,
                               COALESCE(NULLIF(d.full_name,''), d.email),
                               (EXTRACT(EPOCH FROM r.decided_at) * 1000)::bigint, r.decision_note,
                               (EXTRACT(EPOCH FROM r.delivered_at) * 1000)::bigint,
                               (EXTRACT(EPOCH FROM r.created_at) * 1000)::bigint,
                               (SELECT CASE WHEN x.status = 'pending' THEN 'pending' ELSE x.condition END
                                FROM inventory_returns x WHERE x.request_id = r.id ORDER BY x.id LIMIT 1)
                        FROM inventory_requests r
                        JOIN accounts a ON a.id = r.account_id
                        JOIN inventory_items i ON i.id = r.item_id
                        LEFT JOIN accounts d ON d.id = r.decided_by
                        """ + "WHERE " + where + " ORDER BY CASE r.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, r.created_at DESC LIMIT 500")
                .params(params)
                .query((rs, n) -> new InventoryService.Request(rs.getLong(1), rs.getLong(2), rs.getString(3),
                        rs.getString(4), rs.getLong(5), rs.getString(6), rs.getInt(7), rs.getString(8),
                        rs.getString(9), rs.getString(10), rs.getString(11), (Long) rs.getObject(12), rs.getString(13),
                        (Long) rs.getObject(14), rs.getLong(15), rs.getString(16)))
                .list();
    }

    /** Locks a request row until the transaction ends; false if there is no such request. */
    boolean lockRequest(long id) {
        return db.sql("SELECT id FROM inventory_requests WHERE id = ? FOR UPDATE").params(id)
                .query(Long.class).optional().isPresent();
    }

    long insertRequest(long accountId, long itemId, int quantity, String reason, String priority) {
        return db.sql("""
                        INSERT INTO inventory_requests (account_id, item_id, quantity, reason, priority)
                        VALUES (?, ?, ?, ?, ?) RETURNING id""")
                .params(accountId, itemId, quantity, reason, priority != null ? priority : "medium").query(Long.class).single();
    }

    /** Moves a request from one status to the next as a decision; 0 = it wasn't in that status any more. */
    int decide(long id, String from, String to, long by, String note) {
        return db.sql("""
                        UPDATE inventory_requests SET status = ?, decided_by = ?, decided_at = now(), decision_note = ?
                        WHERE id = ? AND status = ?""")
                .params(to, by, note, id, from).update();
    }

    /** The requester withdraws; 0 = not pending any more. */
    int cancel(long id) {
        return db.sql("UPDATE inventory_requests SET status = 'cancelled' WHERE id = ? AND status = 'pending'")
                .params(id).update();
    }

    /** The receiver confirms they have it; 0 = not approved (waiting for delivery) any more. */
    int deliver(long id) {
        return db.sql("""
                        UPDATE inventory_requests SET status = 'delivered', delivered_at = now()
                        WHERE id = ? AND status = 'approved'""")
                .params(id).update();
    }

    // ----------------------------------------------------------------- returns

    /** Employee initiates item return. */
    long insertReturn(long requestId, long itemId, long accountId, int quantity, String reason) {
        return db.sql("""
                        INSERT INTO inventory_returns (request_id, item_id, account_id, quantity, reason)
                        VALUES (?, ?, ?, ?, ?) RETURNING id""")
                .params(requestId, itemId, accountId, quantity, reason).query(Long.class).single();
    }

    /** Incharge inspects return and marks condition. */
    int inspectReturn(long id, String condition, long by, String note) {
        return db.sql("""
                        UPDATE inventory_returns SET condition = ?, status = 'inspected',
                            inspected_by = ?, inspected_at = now(), inspection_note = ?
                        WHERE id = ? AND status = 'pending'""")
                .params(condition, by, note, id).update();
    }

    /** Mark return as completed. */
    int completeReturn(long id) {
        return db.sql("UPDATE inventory_returns SET status = 'completed' WHERE id = ? AND status = 'inspected'")
                .params(id).update();
    }

    /** Returns matching where (positional ? params), newest first. */
    List<InventoryService.Return> returns(String where, Object... params) {
        return db.sql("""
                        SELECT ir.id, ir.request_id, ir.item_id, ir.account_id, COALESCE(NULLIF(a.full_name,''), a.email),
                               a.email, i.name, ir.quantity, ir.reason, ir.condition, ir.status,
                               COALESCE(NULLIF(insp.full_name,''), insp.email),
                               (EXTRACT(EPOCH FROM ir.inspected_at) * 1000)::bigint, ir.inspection_note,
                               (EXTRACT(EPOCH FROM ir.created_at) * 1000)::bigint
                        FROM inventory_returns ir
                        JOIN accounts a ON a.id = ir.account_id
                        JOIN inventory_items i ON i.id = ir.item_id
                        LEFT JOIN accounts insp ON insp.id = ir.inspected_by
                        """ + "WHERE " + where + " ORDER BY ir.created_at DESC")
                .params(params)
                .query((rs, n) -> new InventoryService.Return(rs.getLong(1), rs.getLong(2), rs.getLong(3),
                        rs.getLong(4), rs.getString(5), rs.getString(6), rs.getString(7), rs.getInt(8),
                        rs.getString(9), rs.getString(10), rs.getString(11), rs.getString(12),
                        (Long) rs.getObject(13), rs.getString(14), rs.getLong(15)))
                .list();
    }

    /** Restore stock when return is marked as good. */
    void restoreStock(long itemId, int quantity) {
        db.sql("UPDATE inventory_items SET stock = stock + ?, updated_at = now() WHERE id = ?")
                .params(quantity, itemId).update();
    }
}

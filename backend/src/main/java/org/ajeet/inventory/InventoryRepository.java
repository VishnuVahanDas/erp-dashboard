package org.ajeet.inventory;

import org.springframework.context.annotation.DependsOn;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

/**
 * SQL for the inventory (tables inventory_incharges, inventory_warehouses, inventory_items, inventory_requests,
 * inventory_returns, inventory_sales, inventory_movements). Stock only changes through changeStock,
 * which also writes the movement. Creates its tables at startup; after accounts (references them).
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
        db.sql("""
                CREATE TABLE IF NOT EXISTS inventory_warehouses (
                    id         BIGSERIAL PRIMARY KEY,
                    name       TEXT NOT NULL,
                    location   TEXT NOT NULL DEFAULT '',
                    created_by BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
                )""").update();
        db.sql("CREATE UNIQUE INDEX IF NOT EXISTS inventory_warehouses_name ON inventory_warehouses (lower(name))").update();
        // where the item is kept; null = no warehouse set (items from before warehouses)
        db.sql("ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS warehouse_id BIGINT REFERENCES inventory_warehouses(id)").update();
        // one item per name (ignoring case) in a warehouse, so its list has no look-alikes; the new index comes
        // first, so the rule never lapses while the old one (one name overall) goes
        db.sql("CREATE UNIQUE INDEX IF NOT EXISTS inventory_items_warehouse_name ON inventory_items (COALESCE(warehouse_id, 0), lower(name))").update();
        db.sql("DROP INDEX IF EXISTS inventory_items_name").update();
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
        // units sold directly, without a request; never edited or deleted: a wrong one is cancelled and stays listed
        db.sql("""
                CREATE TABLE IF NOT EXISTS inventory_sales (
                    id            BIGSERIAL PRIMARY KEY,
                    item_id       BIGINT NOT NULL REFERENCES inventory_items(id),
                    quantity      INT NOT NULL CHECK (quantity > 0),
                    customer      TEXT NOT NULL,
                    note          TEXT NOT NULL DEFAULT '',
                    sold_on       DATE NOT NULL,
                    recorded_by   BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
                    cancelled_by  BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    cancelled_at  TIMESTAMPTZ,
                    cancel_reason TEXT NOT NULL DEFAULT ''
                )""").update();
        // in-charges are warned when the stock is below min_stock (0 = never); needs_approval: a manager first
        db.sql("ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS min_stock INT NOT NULL DEFAULT 0 CHECK (min_stock >= 0)").update();
        db.sql("ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS needs_approval BOOLEAN NOT NULL DEFAULT false").update();
        // the manager's step before the in-charge's: none (not needed) | waiting | approved | rejected
        db.sql("ALTER TABLE inventory_requests ADD COLUMN IF NOT EXISTS manager_state TEXT NOT NULL DEFAULT 'none' CHECK (manager_state IN ('none','waiting','approved','rejected'))").update();
        db.sql("ALTER TABLE inventory_requests ADD COLUMN IF NOT EXISTS manager_by BIGINT REFERENCES accounts(id) ON DELETE SET NULL").update();
        db.sql("ALTER TABLE inventory_requests ADD COLUMN IF NOT EXISTS manager_at TIMESTAMPTZ").update();
        db.sql("ALTER TABLE inventory_requests ADD COLUMN IF NOT EXISTS manager_note TEXT NOT NULL DEFAULT ''").update();
        // every stock change, append-only; balance = the stock right after it
        db.sql("""
                CREATE TABLE IF NOT EXISTS inventory_movements (
                    id          BIGSERIAL PRIMARY KEY,
                    item_id     BIGINT NOT NULL REFERENCES inventory_items(id),
                    kind        TEXT NOT NULL CHECK (kind IN ('opening','received','issued','returned','damaged',
                                                              'sold','sale_cancelled','corrected','moved')),
                    delta       INT NOT NULL,
                    balance     INT NOT NULL,
                    party       TEXT NOT NULL DEFAULT '',
                    ref         TEXT NOT NULL DEFAULT '',
                    note        TEXT NOT NULL DEFAULT '',
                    happened_on DATE,
                    by_account  BIGINT REFERENCES accounts(id) ON DELETE SET NULL,
                    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
                )""").update();
        db.sql("CREATE INDEX IF NOT EXISTS inventory_movements_item ON inventory_movements (item_id, id)").update();
        seedItPark();
        // the history of items from before it was kept starts with the stock they have now
        db.sql("""
                INSERT INTO inventory_movements (item_id, kind, delta, balance, note)
                SELECT i.id, 'opening', i.stock, i.stock, 'stock when the history began' FROM inventory_items i
                WHERE NOT EXISTS (SELECT 1 FROM inventory_movements m WHERE m.item_id = i.id)""").update();
    }

    /**
     * The first warehouse, IT Park, with the items of the inventory master sheet (inventory/it-park.tsv: name,
     * category, brand, description, stock, active). Only while there is no warehouse at all, and in one statement,
     * so it happens once: later stock changes are never overwritten.
     */
    private void seedItPark() {
        String rows;
        try {
            rows = new ClassPathResource("inventory/it-park.tsv").getContentAsString(StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        db.sql("""
                        WITH w AS (
                            INSERT INTO inventory_warehouses (name, location)
                            SELECT 'IT Park', 'IT Park' WHERE NOT EXISTS (SELECT 1 FROM inventory_warehouses)
                            RETURNING id
                        )
                        INSERT INTO inventory_items (warehouse_id, name, category, brand, description, stock, active)
                        SELECT w.id, f[1], f[2], f[3], f[4], f[5]::int, f[6]::boolean
                        FROM w, (SELECT string_to_array(line, chr(9)) AS f
                                 FROM regexp_split_to_table(?, '[\\r\\n]+') AS line WHERE line <> '') t""")
                .params(rows).update();
    }

    // ------------------------------------------------------------ warehouses

    List<InventoryService.Warehouse> warehouses() {
        return db.sql("SELECT id, name, location FROM inventory_warehouses ORDER BY lower(name)")
                .query((rs, n) -> new InventoryService.Warehouse(rs.getLong(1), rs.getString(2), rs.getString(3)))
                .list();
    }

    boolean warehouseExists(long id) {
        return db.sql("SELECT 1 FROM inventory_warehouses WHERE id = ?")
                .params(id).query(Integer.class).optional().isPresent();
    }

    /** Throws DuplicateKeyException when a warehouse has that name. */
    long insertWarehouse(String name, String location, long by) {
        return db.sql("INSERT INTO inventory_warehouses (name, location, created_by) VALUES (?, ?, ?) RETURNING id")
                .params(name, location, by).query(Long.class).single();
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

    /** 0 = they already were one. */
    int addIncharge(long accountId, long by) {
        return db.sql("INSERT INTO inventory_incharges (account_id, added_by) VALUES (?, ?) ON CONFLICT DO NOTHING")
                .params(accountId, by).update();
    }

    int removeIncharge(long accountId) {
        return db.sql("DELETE FROM inventory_incharges WHERE account_id = ?").params(accountId).update();
    }

    // ----------------------------------------------------------------- items

    /** Items, by name; activeOnly hides retired ones. pending = units asked for and waiting. */
    List<InventoryService.Item> items(boolean activeOnly) {
        return items(activeOnly ? "i.active" : "true");
    }

    /** null = no such item. */
    InventoryService.Item item(long id) {
        List<InventoryService.Item> l = items("i.id = ?", id);
        return l.isEmpty() ? null : l.get(0);
    }

    /** Items matching where (positional ? params), by name. */
    List<InventoryService.Item> items(String where, Object... params) {
        return db.sql("""
                        SELECT i.id, i.name, i.description, i.stock, i.active,
                               COALESCE((SELECT SUM(r.quantity) FROM inventory_requests r
                                         WHERE r.item_id = i.id AND r.status = 'pending'), 0)::int,
                               i.brand, i.category, i.sku, i.warehouse_id, COALESCE(w.name, ''),
                               i.min_stock, i.needs_approval, (EXTRACT(EPOCH FROM i.updated_at) * 1000)::bigint
                        FROM inventory_items i
                        LEFT JOIN inventory_warehouses w ON w.id = i.warehouse_id
                        """ + "WHERE " + where + " ORDER BY lower(i.name)")
                .params(params)
                .query((rs, n) -> new InventoryService.Item(rs.getLong(1), rs.getString(2), rs.getString(3),
                        rs.getInt(4), rs.getBoolean(5), rs.getInt(6), rs.getString(7), rs.getString(8), rs.getString(9),
                        (Long) rs.getObject(10), rs.getString(11), rs.getInt(12), rs.getBoolean(13), rs.getLong(14)))
                .list();
    }

    /** Throws DuplicateKeyException when that warehouse has an item with that name. Its stock starts at 0. */
    long insertItem(InventoryService.ItemForm f, long by) {
        return db.sql("""
                        INSERT INTO inventory_items (name, description, stock, created_by, brand, category, sku, warehouse_id,
                                                     min_stock, needs_approval)
                        VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?) RETURNING id""")
                .params(f.name(), f.description(), by, f.brand(), f.category(), f.sku(), f.warehouseId(), f.minStock(), f.needsApproval())
                .query(Long.class).single();
    }

    /** Everything but the stock. Throws DuplicateKeyException when another item in that warehouse has that name. */
    void updateItem(long id, InventoryService.ItemForm f, boolean active) {
        db.sql("""
                        UPDATE inventory_items SET name = ?, description = ?, active = ?, brand = ?, category = ?, sku = ?,
                            warehouse_id = ?, min_stock = ?, needs_approval = ?, updated_at = now()
                        WHERE id = ?""")
                .params(f.name(), f.description(), active, f.brand(), f.category(), f.sku(), f.warehouseId(), f.minStock(),
                        f.needsApproval(), id).update();
    }

    /** The item of the same name in a warehouse, created with no stock when it isn't there yet. */
    long twinIn(long itemId, long warehouseId, long by) {
        db.sql("""
                        INSERT INTO inventory_items (name, description, stock, active, created_by, brand, category, sku,
                                                     warehouse_id, needs_approval)
                        SELECT name, description, 0, active, ?, brand, category, sku, ?, needs_approval
                        FROM inventory_items WHERE id = ? ON CONFLICT DO NOTHING""")
                .params(by, warehouseId, itemId).update();
        return db.sql("""
                        SELECT t.id FROM inventory_items t JOIN inventory_items i ON lower(t.name) = lower(i.name)
                        WHERE i.id = ? AND t.warehouse_id = ?""")
                .params(itemId, warehouseId).query(Long.class).single();
    }

    /** The item's stock, locked for this transaction (approvals of the same item run one at a time); null = none. */
    Integer lockStock(long itemId) {
        return db.sql("SELECT stock FROM inventory_items WHERE id = ? FOR UPDATE")
                .params(itemId).query(Integer.class).optional().orElse(null);
    }

    /**
     * The only way stock changes: adds delta (0 = only a note in the history) and records why, in one statement.
     * party = supplier, customer, person or warehouses; ref = invoice; day = when it happened, null = now.
     */
    void changeStock(long itemId, int delta, String kind, String party, String ref, String note, LocalDate day, long by) {
        db.sql("""
                        WITH i AS (
                            UPDATE inventory_items SET stock = stock + ?, updated_at = now() WHERE id = ? RETURNING id, stock
                        )
                        INSERT INTO inventory_movements (item_id, kind, delta, balance, party, ref, note, happened_on, by_account)
                        SELECT id, ?::text, ?::int, stock, ?::text, ?::text, ?::text, ?::date, ?::bigint FROM i""")
                .params(delta, itemId, kind, delta, party, ref, note, day == null ? null : day.toString(), by).update();
    }

    /** One item's movements, latest first. */
    List<InventoryService.Movement> movements(long itemId) {
        return db.sql("""
                        SELECT m.id, m.kind, m.delta, m.balance, m.party, m.ref, m.note, m.happened_on::text,
                               COALESCE(NULLIF(a.full_name,''), a.email), (EXTRACT(EPOCH FROM m.created_at) * 1000)::bigint
                        FROM inventory_movements m LEFT JOIN accounts a ON a.id = m.by_account
                        WHERE m.item_id = ? ORDER BY m.id DESC""")
                .params(itemId)
                .query((rs, n) -> new InventoryService.Movement(rs.getLong(1), rs.getString(2), rs.getInt(3), rs.getInt(4),
                        rs.getString(5), rs.getString(6), rs.getString(7), rs.getString(8), rs.getString(9), rs.getLong(10)))
                .list();
    }

    // -------------------------------------------------------------- requests

    /** Requests matching where (positional ? params), waiting ones first, by priority, then newest. */
    List<InventoryService.Request> requests(String where, Object... params) {
        return db.sql("""
                        SELECT r.id, r.account_id, COALESCE(NULLIF(a.full_name,''), a.email), a.email,
                               r.item_id, i.name, r.quantity, r.reason, r.priority, r.status,
                               COALESCE(NULLIF(d.full_name,''), d.email),
                               (EXTRACT(EPOCH FROM r.decided_at) * 1000)::bigint, r.decision_note,
                               (EXTRACT(EPOCH FROM r.delivered_at) * 1000)::bigint,
                               (EXTRACT(EPOCH FROM r.created_at) * 1000)::bigint,
                               (SELECT CASE WHEN x.status = 'pending' THEN 'pending' ELSE x.condition END
                                FROM inventory_returns x WHERE x.request_id = r.id ORDER BY x.id LIMIT 1),
                               COALESCE(w.name, ''), r.manager_state, COALESCE(NULLIF(m.full_name,''), m.email),
                               (EXTRACT(EPOCH FROM r.manager_at) * 1000)::bigint, r.manager_note
                        FROM inventory_requests r
                        JOIN accounts a ON a.id = r.account_id
                        JOIN inventory_items i ON i.id = r.item_id
                        LEFT JOIN inventory_warehouses w ON w.id = i.warehouse_id
                        LEFT JOIN accounts d ON d.id = r.decided_by
                        LEFT JOIN accounts m ON m.id = r.manager_by
                        """ + "WHERE " + where + " ORDER BY (r.status = 'pending') DESC, CASE r.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END, r.created_at DESC LIMIT 500")
                .params(params)
                .query((rs, n) -> new InventoryService.Request(rs.getLong(1), rs.getLong(2), rs.getString(3),
                        rs.getString(4), rs.getLong(5), rs.getString(6), rs.getInt(7), rs.getString(8),
                        rs.getString(9), rs.getString(10), rs.getString(11), (Long) rs.getObject(12), rs.getString(13),
                        (Long) rs.getObject(14), rs.getLong(15), rs.getString(16), rs.getString(17), rs.getString(18),
                        rs.getString(19), (Long) rs.getObject(20), rs.getString(21)))
                .list();
    }

    /** Locks a request row until the transaction ends; false if there is no such request. */
    boolean lockRequest(long id) {
        return db.sql("SELECT id FROM inventory_requests WHERE id = ? FOR UPDATE").params(id)
                .query(Long.class).optional().isPresent();
    }

    long insertRequest(long accountId, long itemId, int quantity, String reason, String priority, String managerState) {
        return db.sql("""
                        INSERT INTO inventory_requests (account_id, item_id, quantity, reason, priority, manager_state)
                        VALUES (?, ?, ?, ?, ?, ?) RETURNING id""")
                .params(accountId, itemId, quantity, reason, priority != null ? priority : "medium", managerState).query(Long.class).single();
    }

    /** Moves a request from one status to the next as a decision; 0 = it wasn't in that status any more. */
    int decide(long id, String from, String to, long by, String note) {
        return db.sql("""
                        UPDATE inventory_requests SET status = ?, decided_by = ?, decided_at = now(), decision_note = ?
                        WHERE id = ? AND status = ?""")
                .params(to, by, note, id, from).update();
    }

    /** The manager's step; declining ends the request. 0 = it isn't waiting for a manager any more. */
    int managerDecide(long id, boolean approve, long by, String note) {
        return approve
                ? db.sql("""
                        UPDATE inventory_requests SET manager_state = 'approved', manager_by = ?, manager_at = now(), manager_note = ?
                        WHERE id = ? AND status = 'pending' AND manager_state = 'waiting'""")
                    .params(by, note, id).update()
                : db.sql("""
                        UPDATE inventory_requests SET manager_state = 'rejected', manager_by = ?, manager_at = now(), manager_note = ?,
                            status = 'rejected', decided_by = ?, decided_at = now(), decision_note = ?
                        WHERE id = ? AND status = 'pending' AND manager_state = 'waiting'""")
                    .params(by, note, by, note, id).update();
    }

    boolean managerOf(long managerId, long employeeId) {
        return db.sql("SELECT 1 FROM reporting_lines WHERE manager_id = ? AND employee_id = ? LIMIT 1")
                .params(managerId, employeeId).query(Integer.class).optional().isPresent();
    }

    /** Received and not handed back, by person; where filters on r (the request), positional ? params. */
    List<InventoryService.Holding> holdings(String where, Object... params) {
        return db.sql("""
                        SELECT r.id, r.account_id, COALESCE(NULLIF(a.full_name,''), a.email), a.email, a.status, i.name, i.category,
                               r.quantity, (EXTRACT(EPOCH FROM r.delivered_at) * 1000)::bigint
                        FROM inventory_requests r
                        JOIN accounts a ON a.id = r.account_id
                        JOIN inventory_items i ON i.id = r.item_id
                        WHERE r.status = 'delivered' AND NOT EXISTS (SELECT 1 FROM inventory_returns x WHERE x.request_id = r.id)
                        """ + "AND (" + where + ") ORDER BY lower(COALESCE(NULLIF(a.full_name,''), a.email)), r.account_id, r.delivered_at")
                .params(params)
                .query((rs, n) -> new InventoryService.Holding(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getString(4),
                        rs.getString(5), rs.getString(6), rs.getString(7), rs.getInt(8), rs.getLong(9)))
                .list();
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

    // ------------------------------------------------------------------ sales

    /** Sales, newest first; the item's name and warehouse are today's. */
    List<InventoryService.Sale> sales() {
        return db.sql("""
                        SELECT s.id, s.item_id, i.name, COALESCE(w.name, ''), s.quantity, s.customer, s.note, s.sold_on::text,
                               COALESCE(NULLIF(a.full_name,''), a.email), (EXTRACT(EPOCH FROM s.created_at) * 1000)::bigint,
                               COALESCE(NULLIF(c.full_name,''), c.email), (EXTRACT(EPOCH FROM s.cancelled_at) * 1000)::bigint,
                               s.cancel_reason
                        FROM inventory_sales s
                        JOIN inventory_items i ON i.id = s.item_id
                        LEFT JOIN inventory_warehouses w ON w.id = i.warehouse_id
                        LEFT JOIN accounts a ON a.id = s.recorded_by
                        LEFT JOIN accounts c ON c.id = s.cancelled_by
                        ORDER BY s.sold_on DESC, s.id DESC""")
                .query((rs, n) -> new InventoryService.Sale(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getString(4),
                        rs.getInt(5), rs.getString(6), rs.getString(7), rs.getString(8), rs.getString(9), rs.getLong(10),
                        rs.getString(11), (Long) rs.getObject(12), rs.getString(13)))
                .list();
    }

    long insertSale(long itemId, int quantity, String customer, String note, LocalDate soldOn, long by) {
        return db.sql("""
                        INSERT INTO inventory_sales (item_id, quantity, customer, note, sold_on, recorded_by)
                        VALUES (?, ?, ?, ?, ?, ?) RETURNING id""")
                .params(itemId, quantity, customer, note, soldOn, by).query(Long.class).single();
    }

    /** Cancels a sale; the caller puts the units back. Empty = no such sale, or already cancelled. */
    Optional<InventoryService.Sold> cancelSale(long id, String reason, long by) {
        return db.sql("""
                        UPDATE inventory_sales SET cancelled_by = ?, cancelled_at = now(), cancel_reason = ?
                        WHERE id = ? AND cancelled_at IS NULL RETURNING item_id, quantity, customer""")
                .params(by, reason, id)
                .query((rs, n) -> new InventoryService.Sold(rs.getLong(1), rs.getInt(2), rs.getString(3))).optional();
    }
}

package org.ajeet.inventory;

import org.ajeet.activity.ActivityService;
import org.ajeet.auth.AuthService;
import org.ajeet.web.Forbidden;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;

/**
 * Inventory: an item list with stock, kept by the inventory in-charges (people
 * a director names; any account can be one). Anyone signed in asks for an item
 * and a quantity; an in-charge approves (the stock is taken then) or declines
 * it with a reason, never their own request. The person who asked confirms
 * once they have received it. Directors see everyone's requests and managers
 * their reportees', read only.
 *
 *   pending -> approved -> delivered
 *   pending -> rejected | cancelled (withdrawn by the requester)
 *
 * A delivered item can be handed back once; another in-charge inspects it:
 * good puts the units back in stock, damaged writes them off.
 *
 * Units sold without a request are recorded by an in-charge as a sale, which takes
 * the stock; a wrong sale is cancelled (the units go back) but stays on the list.
 *
 * Items are kept in warehouses, which the in-charges add; the first one, IT Park,
 * comes with the items of the inventory master sheet (InventoryRepository).
 *
 * An item can need a manager's approval first: its requests wait for the requester's
 * manager (or a director) before the in-charge can approve them. Directors' own don't.
 *
 * Every stock change (received, issued, returned, sold, moved, corrected) is written
 * to the item's history with the stock after it; changing the count by hand needs a reason.
 *
 * Approving locks the item row, so two approvals can't take the same units.
 * Requests are never deleted, and items are retired instead of deleted.
 */
@Service
public class InventoryService {

    private static final int MAX_TEXT = 500;
    private static final int MAX_NAME = 120;
    private static final int MAX_TAG = 60;
    private static final int MAX_QUANTITY = 10_000;

    public record Incharge(long id, String name, String email, String status, String addedBy, long addedAt) {}

    public record Warehouse(long id, String name, String location) {}

    /** pending = units asked for in requests still waiting for a decision. warehouseId null, warehouse "" = none set. minStock 0 = none set. */
    public record Item(long id, String name, String description, int stock, boolean active, int pending,
                       String brand, String category, String sku, Long warehouseId, String warehouse, int minStock,
                       boolean needsApproval, long updatedAt) {}

    /** What an in-charge fills in; the stock isn't part of it, it only changes with a movement. */
    public record ItemForm(String name, String description, String brand, String category, String sku, Long warehouseId,
                           int minStock, boolean needsApproval) {}

    /**
     * kind: opening | received | issued | returned | damaged | sold | sale_cancelled | corrected | moved.
     * balance = stock after it; day (yyyy-MM-dd) only when a date was given (received, sold).
     */
    public record Movement(long id, String kind, int delta, int balance, String party, String ref, String note,
                           String day, String by, long at) {}

    /** Units a person received and hasn't handed back. */
    public record Holding(long requestId, long accountId, String name, String email, String accountStatus, String item,
                          String category, int quantity, long since) {}

    record Sold(long itemId, int quantity, String customer) {}

    /**
     * status: pending | approved | rejected | cancelled | delivered. priority: low | medium | high | critical.
     * returnState: null (not handed back), pending (waiting for inspection), good (back in stock) or damaged.
     * warehouse: where the item is kept, "" = none set.
     * managerState: none (not needed) | waiting | approved | rejected.
     */
    public record Request(long id, long accountId, String name, String email, long itemId, String item, int quantity,
                          String reason, String priority, String status, String decidedBy, Long decidedAt, String decisionNote,
                          Long deliveredAt, long createdAt, String returnState, String warehouse,
                          String managerState, String managerBy, Long managerAt, String managerNote) {}

    /** condition: pending | damaged | good. status: pending | inspected | completed. */
    public record Return(long id, long requestId, long itemId, long accountId, String name, String email, String item,
                         int quantity, String reason, String condition, String status, String inspectedBy,
                         Long inspectedAt, String inspectionNote, long createdAt) {}

    /** Units sold without a request. soldOn yyyy-MM-dd; cancelledAt null = the sale stands. */
    public record Sale(long id, long itemId, String item, String warehouse, int quantity, String customer, String note,
                       String soldOn, String recordedBy, long createdAt, String cancelledBy, Long cancelledAt,
                       String cancelReason) {}

    private final InventoryRepository repo;
    private final ActivityService activity;

    InventoryService(InventoryRepository repo, ActivityService activity) {
        this.activity = activity;
        this.repo = repo;
    }

    // ----------------------------------------------------------------- reads

    public boolean isIncharge(long accountId) {
        return repo.isIncharge(accountId);
    }

    public List<Item> activeItems() {
        return repo.items(true);
    }

    public List<Request> mine(long accountId) {
        return repo.requests("r.account_id = ?", accountId);
    }

    /** The in-charge desk: every item (retired too) and every request. */
    public List<Item> allItems(AuthService.Account who) {
        requireIncharge(who);
        return repo.items(false);
    }

    public List<Request> all() {
        return repo.requests("true");
    }

    public List<Request> desk(AuthService.Account who) {
        requireIncharge(who);
        return all();
    }

    /** Read-only history: a director sees everyone, a manager their reportees (never their own). */
    public List<Request> history(AuthService.Account who) {
        if (who.has(AuthService.DIRECTOR)) return all();
        if (!who.has(AuthService.MANAGER)) throw new Forbidden("director or manager role required");
        return repo.requests("""
                r.account_id <> ? AND r.account_id IN
                    (SELECT employee_id FROM reporting_lines WHERE manager_id = ?)""", who.id(), who.id());
    }

    public List<Incharge> incharges() {
        return repo.incharges();
    }

    // ------------------------------------------------------- the requester

    public long request(AuthService.Account who, long itemId, int quantity, String reason, String priority) {
        Item item = repo.item(itemId);
        if (item == null) throw new IllegalArgumentException("pick an item");
        if (!item.active()) throw new IllegalArgumentException("this item isn't available any more");
        if (quantity < 1 || quantity > MAX_QUANTITY) throw new IllegalArgumentException("quantity must be between 1 and " + MAX_QUANTITY);
        if (priority != null && !priority.matches("(low|medium|high|critical)"))
            throw new IllegalArgumentException("priority must be low, medium, high, or critical");
        String why = text(reason, "reason");
        String managerState = item.needsApproval() && !who.has(AuthService.DIRECTOR) ? "waiting" : "none";
        long id = repo.insertRequest(who.id(), itemId, quantity, why, priority, managerState);
        activity.record(who.id(), ActivityService.INVENTORY, "requested", who.id(), quantity + " × " + item.name() + " · " + (priority == null ? "medium" : priority)
                + (managerState.equals("waiting") ? " · waits for a manager" : "") + (why.isEmpty() ? "" : " · " + why));
        return id;
    }

    /** "2 × Laptop", for the activity log. */
    private static String what(Request r) {
        return r.quantity() + " × " + r.item();
    }

    /** The step before the in-charge: the requester's manager or a director, never one's own request. */
    public void managerDecide(AuthService.Account who, long id, boolean approve, String note) {
        Request r = require(id);
        if (r.accountId() == who.id()) throw new Forbidden("you can't approve your own request");
        if (!who.has(AuthService.DIRECTOR) && !(who.has(AuthService.MANAGER) && repo.managerOf(who.id(), r.accountId())))
            throw new Forbidden("only their manager or a director can approve this request");
        String n = text(note, "note");
        if (!approve && n.isEmpty()) throw new IllegalArgumentException("say why the request is declined");
        if (repo.managerDecide(id, approve, who.id(), n) == 0)
            throw new IllegalArgumentException("this request isn't waiting for a manager any more");
        activity.record(who.id(), ActivityService.INVENTORY, approve ? "manager-approved" : "manager-declined", r.accountId(), what(r) + (n.isEmpty() ? "" : " · " + n));
    }

    public void cancel(AuthService.Account who, long id) {
        Request r = require(id);
        if (r.accountId() != who.id()) throw new Forbidden("you can only withdraw your own request");
        if (repo.cancel(id) == 0) throw new IllegalArgumentException("this request isn't pending any more");
        activity.record(who.id(), ActivityService.INVENTORY, "cancelled", who.id(), what(r));
    }

    /** The person who asked confirms they have received it. */
    public void confirmDelivery(AuthService.Account who, long id) {
        Request r = require(id);
        if (r.accountId() != who.id()) throw new Forbidden("only the person who asked can confirm the delivery");
        if (repo.deliver(id) == 0)
            throw new IllegalArgumentException(r.status().equals("delivered") ? "you already confirmed this delivery"
                    : "this request isn't approved, so there is nothing to receive");
        activity.record(who.id(), ActivityService.INVENTORY, "received", who.id(), what(r));
    }

    // --------------------------------------------------------- the in-charge

    /** Approve (takes the stock) or decline (needs a reason). Never one's own request. */
    @Transactional(rollbackFor = Exception.class)
    public void decide(AuthService.Account who, long id, boolean approve, String note) {
        requireIncharge(who);
        Request r = require(id);
        if (r.accountId() == who.id()) throw new Forbidden("you can't decide your own request - ask another in-charge");
        String n = text(note, "note");
        if (!approve) {
            if (n.isEmpty()) throw new IllegalArgumentException("say why the request is declined");
            if (repo.decide(id, "pending", "rejected", who.id(), n) == 0)
                throw new IllegalArgumentException("this request was already decided");
            activity.record(who.id(), ActivityService.INVENTORY, "declined", r.accountId(), what(r) + " · " + n);
            return;
        }
        if (r.managerState().equals("waiting")) throw new IllegalArgumentException("a manager has to approve this request first");
        Integer stock = repo.lockStock(r.itemId()); // held until commit
        if (stock == null) throw new IllegalArgumentException("item not found");
        if (stock < r.quantity())
            throw new IllegalArgumentException("only " + stock + " " + r.item() + " in stock - " + r.quantity() + " asked for");
        if (repo.decide(id, "pending", "approved", who.id(), n) == 0)
            throw new IllegalArgumentException("this request was already decided");
        repo.changeStock(r.itemId(), -r.quantity(), "issued", r.name(), "", r.reason(), null, who.id());
        activity.record(who.id(), ActivityService.INVENTORY, "approved", r.accountId(), what(r) + (n.isEmpty() ? "" : " · " + n));
    }

    /** Every item and warehouse for a director's item list, read only (the controller checks the role). */
    public List<Item> stockItems() {
        return repo.items(false);
    }

    public List<Warehouse> stockWarehouses() {
        return repo.warehouses();
    }

    public List<Warehouse> warehouses(AuthService.Account who) {
        requireIncharge(who);
        return repo.warehouses();
    }

    public long addWarehouse(AuthService.Account who, String name, String location) {
        requireIncharge(who);
        String nm = tag(name, "name");
        if (nm.isEmpty()) throw new IllegalArgumentException("name the warehouse");
        try {
            long id = repo.insertWarehouse(nm, text(location, "location"), who.id());
            activity.record(who.id(), ActivityService.INVENTORY, "warehouse-added", null, nm);
            return id;
        } catch (DuplicateKeyException e) {
            throw new IllegalArgumentException("there is already a warehouse called " + nm);
        }
    }

    /** The first stock count starts the item's history. */
    @Transactional(rollbackFor = Exception.class)
    public long addItem(AuthService.Account who, ItemForm form, int stock) {
        requireIncharge(who);
        ItemForm f = checked(form);
        int count = stock(stock);
        long id;
        try {
            id = repo.insertItem(f, who.id());
        } catch (DuplicateKeyException e) {
            throw sameName(f.name(), f.warehouseId());
        }
        repo.changeStock(id, count, "opening", "", "", "item added", null, who.id());
        activity.record(who.id(), ActivityService.INVENTORY, "item-added", null, f.name() + " · " + f.category() + " · " + count + " in stock");
        return id;
    }

    /** Edit an item. stock null = leave it; another count than now is a correction and needs a reason. */
    @Transactional(rollbackFor = Exception.class)
    public void updateItem(AuthService.Account who, long id, ItemForm form, boolean active, Integer stock, String reason) {
        requireIncharge(who);
        ItemForm f = checked(form);
        Integer now = repo.lockStock(id);
        if (now == null) throw new IllegalArgumentException("item not found");
        String why = text(reason, "reason");
        boolean corrected = stock != null && stock(stock) != now;
        if (corrected && why.isEmpty()) throw new IllegalArgumentException("say why the stock is changed");
        String from = repo.item(id).warehouse();
        try {
            repo.updateItem(id, f, active);
        } catch (DuplicateKeyException e) {
            throw sameName(f.name(), f.warehouseId());
        }
        String to = repo.item(id).warehouse();
        if (!to.equals(from)) repo.changeStock(id, 0, "moved", place(from) + " → " + place(to), "", "the whole item", null, who.id());
        if (corrected) repo.changeStock(id, stock - now, "corrected", "", "", why, null, who.id());
        activity.record(who.id(), ActivityService.INVENTORY, "item-updated", null, f.name() + (active ? "" : " · retired") + (to.equals(from) ? "" : " · " + place(from) + " → " + place(to))
                + (corrected ? " · stock " + now + " → " + stock + " · " + why : ""));
    }

    /** Units bought or delivered. */
    @Transactional(rollbackFor = Exception.class)
    public void receive(AuthService.Account who, long id, int quantity, String supplier, String invoice, String day, String note) {
        requireIncharge(who);
        String from = party(supplier, "supplier", "say who it came from");
        String ref = tag(invoice, "invoice");
        String n = text(note, "note");
        LocalDate on = pastDay(day, LocalDate.now());
        Integer stock = repo.lockStock(id);
        if (stock == null) throw new IllegalArgumentException("pick an item");
        stock(stock + quantity(quantity));
        repo.changeStock(id, quantity, "received", from, ref, n, on, who.id());
        activity.record(who.id(), ActivityService.INVENTORY, "stock-in", null, quantity + " × " + repo.item(id).name() + " · from " + from + (ref.isEmpty() ? "" : " · invoice " + ref));
    }

    /** Moves some units to the item of the same name in another warehouse (added there when missing). */
    @Transactional(rollbackFor = Exception.class)
    public void move(AuthService.Account who, long id, int quantity, Long warehouseId, String note) {
        requireIncharge(who);
        quantity(quantity);
        String n = text(note, "note");
        if (warehouseId == null) throw new IllegalArgumentException("pick a warehouse from the list");
        requireWarehouse(warehouseId);
        Item item = repo.item(id);
        if (item == null) throw new IllegalArgumentException("pick an item");
        if (warehouseId.equals(item.warehouseId())) throw new IllegalArgumentException("the item is already in that warehouse");
        long target = repo.twinIn(id, warehouseId, who.id());
        repo.lockStock(Math.min(id, target)); // always in this order, so two moves can't wait for each other
        repo.lockStock(Math.max(id, target));
        int stock = repo.item(id).stock();
        if (stock < quantity) throw new IllegalArgumentException("only " + stock + " in stock - " + quantity + " to move");
        String way = place(item.warehouse()) + " → " + repo.item(target).warehouse();
        repo.changeStock(id, -quantity, "moved", way, "", n, null, who.id());
        repo.changeStock(target, quantity, "moved", way, "", n, null, who.id());
        activity.record(who.id(), ActivityService.INVENTORY, "moved", null, quantity + " × " + item.name() + " · " + way);
    }

    /** Every movement of one item, for an in-charge or a director. */
    public List<Movement> movements(AuthService.Account who, long id) {
        if (!who.has(AuthService.DIRECTOR)) requireIncharge(who);
        return repo.movements(id);
    }

    /** Items below their minimum, for the in-charges' bell. */
    public List<Item> lowStock() {
        return repo.items("i.stock < i.min_stock");
    }

    /** Who has what: a director sees everyone's, a manager their reportees'. */
    public List<Holding> holdings(AuthService.Account who) {
        if (who.has(AuthService.DIRECTOR)) return repo.holdings("true");
        if (!who.has(AuthService.MANAGER)) throw new Forbidden("director or manager role required");
        return repo.holdings("r.account_id <> ? AND r.account_id IN (SELECT employee_id FROM reporting_lines WHERE manager_id = ?)",
                who.id(), who.id());
    }

    /** Every sale, for the desk and the director (the controller checks who). */
    public List<Sale> sales() {
        return repo.sales();
    }

    /** Units sold without a request: takes the stock, like an approval. */
    @Transactional(rollbackFor = Exception.class)
    public long recordSale(AuthService.Account who, long itemId, int quantity, String customer, String soldOn, String note) {
        requireIncharge(who);
        quantity(quantity);
        String buyer = party(customer, "customer", "say who it was sold to");
        LocalDate day = pastDay(soldOn, LocalDate.now());
        String n = text(note, "note");
        Integer stock = repo.lockStock(itemId); // held until commit
        if (stock == null) throw new IllegalArgumentException("pick an item");
        if (stock < quantity) throw new IllegalArgumentException("only " + stock + " in stock - " + quantity + " sold");
        long id = repo.insertSale(itemId, quantity, buyer, n, day, who.id());
        repo.changeStock(itemId, -quantity, "sold", buyer, "", n, day, who.id());
        activity.record(who.id(), ActivityService.INVENTORY, "sold", null, quantity + " × " + repo.item(itemId).name() + " · to " + buyer + " · " + day);
        return id;
    }

    /** A sale recorded by mistake: the units go back in stock and the record stays, with the reason. */
    @Transactional(rollbackFor = Exception.class)
    public void cancelSale(AuthService.Account who, long id, String reason) {
        requireIncharge(who);
        String n = text(reason, "reason");
        if (n.isEmpty()) throw new IllegalArgumentException("say why the sale is cancelled");
        Sold s = repo.cancelSale(id, n, who.id())
                .orElseThrow(() -> new IllegalArgumentException("sale not found, or already cancelled"));
        repo.changeStock(s.itemId(), s.quantity(), "sale_cancelled", s.customer(), "", n, null, who.id());
        activity.record(who.id(), ActivityService.INVENTORY, "sale-cancelled", null, s.quantity() + " × " + repo.item(s.itemId()).name() + " · to " + s.customer() + " · " + n);
    }

    /** Not in the future; one day of slack because the server's clock (UTC) is behind the office's. */
    static LocalDate pastDay(String s, LocalDate today) {
        LocalDate day;
        try {
            day = LocalDate.parse(s);
        } catch (DateTimeParseException e) {
            throw new IllegalArgumentException("give the date");
        }
        if (day.isAfter(today.plusDays(1))) throw new IllegalArgumentException("the date can't be in the future");
        return day;
    }

    // ------------------------------------------------------- the director

    public void addIncharge(AuthService.Account who, long accountId) {
        if (!repo.activeAccount(accountId)) throw new IllegalArgumentException("pick an active person");
        if (repo.addIncharge(accountId, who.id()) > 0) activity.record(who.id(), ActivityService.INVENTORY, "incharge-added", accountId, "");
    }

    public void removeIncharge(AuthService.Account who, long accountId) {
        if (repo.removeIncharge(accountId) == 0) throw new IllegalArgumentException("this person isn't an in-charge");
        activity.record(who.id(), ActivityService.INVENTORY, "incharge-removed", accountId, "");
    }

    // --------------------------------------------------------------- helpers

    private void requireIncharge(AuthService.Account who) {
        if (!repo.isIncharge(who.id())) throw new Forbidden("inventory in-charge only");
    }

    private void requireWarehouse(Long id) {
        if (id != null && !repo.warehouseExists(id)) throw new IllegalArgumentException("pick a warehouse from the list");
    }

    private static IllegalArgumentException sameName(String name, Long warehouseId) {
        return new IllegalArgumentException("there is already an item called " + name
                + (warehouseId == null ? "" : " in this warehouse"));
    }

    private Request require(long id) {
        List<Request> l = repo.requests("r.id = ?", id);
        if (l.isEmpty()) throw new IllegalArgumentException("request not found");
        return l.get(0);
    }

    // -------------------------------------------------------- returns

    public List<Return> returns(AuthService.Account who) {
        requireIncharge(who);
        return repo.returns("true");
    }

    /** Hand back a delivered item, once per request: the request row stays locked until commit. */
    @Transactional(rollbackFor = Exception.class)
    public long requestReturn(AuthService.Account who, long requestId, String reason) {
        if (!repo.lockRequest(requestId)) throw new IllegalArgumentException("request not found");
        Request r = require(requestId);
        if (r.accountId() != who.id()) throw new Forbidden("only the person who asked can request a return");
        if (!r.status().equals("delivered")) throw new IllegalArgumentException("can only return items that were delivered");
        if (r.returnState() != null) throw new IllegalArgumentException("this item was already handed back");
        try {
            String why = text(reason, "reason");
            long id = repo.insertReturn(requestId, r.itemId(), who.id(), r.quantity(), why);
            activity.record(who.id(), ActivityService.INVENTORY, "return-requested", who.id(), what(r) + (why.isEmpty() ? "" : " · " + why));
            return id;
        } catch (DuplicateKeyException e) {
            throw new IllegalArgumentException("this item was already handed back");
        }
    }

    /** good puts the units back in stock, damaged writes them off. Never one's own return; the first decision wins. */
    @Transactional(rollbackFor = Exception.class)
    public void inspectReturn(AuthService.Account who, long returnId, String condition, String note) {
        requireIncharge(who);
        if (!condition.equals("damaged") && !condition.equals("good"))
            throw new IllegalArgumentException("condition must be 'damaged' or 'good'");
        List<Return> rets = repo.returns("ir.id = ?", returnId);
        if (rets.isEmpty()) throw new IllegalArgumentException("return not found");
        Return ret = rets.get(0);
        if (ret.accountId() == who.id()) throw new Forbidden("you can't inspect your own return - ask another in-charge");
        if (repo.inspectReturn(returnId, condition, who.id(), text(note, "note")) == 0)
            throw new IllegalArgumentException("this return was already inspected");
        if (condition.equals("good")) {
            repo.changeStock(ret.itemId(), ret.quantity(), "returned", ret.name(), "", ret.reason(), null, who.id());
            repo.completeReturn(returnId);
        } else {
            repo.changeStock(ret.itemId(), 0, "damaged", ret.name(), "", ret.quantity() + " returned damaged, written off", null, who.id());
        }
        activity.record(who.id(), ActivityService.INVENTORY, condition.equals("good") ? "return-good" : "return-damaged", ret.accountId(), ret.quantity() + " × " + ret.item());
    }

    /** The form with every field checked and trimmed. */
    private ItemForm checked(ItemForm f) {
        requireWarehouse(f.warehouseId());
        if (f.minStock() < 0 || f.minStock() > 1_000_000) throw new IllegalArgumentException("minimum stock must be 0 or more");
        return new ItemForm(name(f.name()), text(f.description(), "description"), tag(f.brand(), "brand"), category(f.category()),
                tag(f.sku(), "SKU"), f.warehouseId(), f.minStock(), f.needsApproval());
    }

    private static int quantity(int quantity) {
        if (quantity < 1 || quantity > MAX_QUANTITY) throw new IllegalArgumentException("quantity must be between 1 and " + MAX_QUANTITY);
        return quantity;
    }

    /** A supplier or customer: required, one line. */
    private static String party(String s, String field, String missing) {
        String n = s == null ? "" : s.trim();
        if (n.isEmpty()) throw new IllegalArgumentException(missing);
        if (n.length() > MAX_NAME) throw new IllegalArgumentException(field + " is too long");
        return n;
    }

    private static String place(String warehouse) {
        return warehouse.isEmpty() ? "no warehouse" : warehouse;
    }

    private static String name(String s) {
        String n = s == null ? "" : s.trim();
        if (n.isEmpty()) throw new IllegalArgumentException("name the item");
        if (n.length() > MAX_NAME) throw new IllegalArgumentException("name is too long");
        return n;
    }

    private static int stock(int stock) {
        if (stock < 0 || stock > 1_000_000) throw new IllegalArgumentException("stock must be between 0 and 10,00,000");
        return stock;
    }

    private static String text(String s, String field) {
        String n = s == null ? "" : s.trim();
        if (n.length() > MAX_TEXT) throw new IllegalArgumentException(field + " is too long");
        return n;
    }

    /** The item's type, always given: the item list filters and counts by it. */
    private static String category(String s) {
        String n = tag(s, "category");
        if (n.isEmpty()) throw new IllegalArgumentException("give the item's category / type");
        return n;
    }

    /** brand, SKU, invoice (optional), category, a warehouse's name: one line. */
    private static String tag(String s, String field) {
        String n = s == null ? "" : s.trim();
        if (n.length() > MAX_TAG) throw new IllegalArgumentException(field + " is too long (" + MAX_TAG + " characters at most)");
        return n;
    }
}

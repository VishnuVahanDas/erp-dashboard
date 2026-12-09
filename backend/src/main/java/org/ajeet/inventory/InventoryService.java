package org.ajeet.inventory;

import org.ajeet.auth.AuthService;
import org.ajeet.web.Forbidden;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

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

    /** pending = units asked for in requests still waiting for a decision. */
    public record Item(long id, String name, String description, int stock, boolean active, int pending,
                       String brand, String category, String sku) {}

    /**
     * status: pending | approved | rejected | cancelled | delivered. priority: low | medium | high | critical.
     * returnState: null (not handed back), pending (waiting for inspection), good (back in stock) or damaged.
     */
    public record Request(long id, long accountId, String name, String email, long itemId, String item, int quantity,
                          String reason, String priority, String status, String decidedBy, Long decidedAt, String decisionNote,
                          Long deliveredAt, long createdAt, String returnState) {}

    /** condition: pending | damaged | good. status: pending | inspected | completed. */
    public record Return(long id, long requestId, long itemId, long accountId, String name, String email, String item,
                         int quantity, String reason, String condition, String status, String inspectedBy,
                         Long inspectedAt, String inspectionNote, long createdAt) {}

    private final InventoryRepository repo;

    InventoryService(InventoryRepository repo) {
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
        Boolean active = repo.itemActive(itemId);
        if (active == null) throw new IllegalArgumentException("pick an item");
        if (!active) throw new IllegalArgumentException("this item isn't available any more");
        if (quantity < 1 || quantity > MAX_QUANTITY) throw new IllegalArgumentException("quantity must be between 1 and " + MAX_QUANTITY);
        if (priority != null && !priority.matches("(low|medium|high|critical)"))
            throw new IllegalArgumentException("priority must be low, medium, high, or critical");
        return repo.insertRequest(who.id(), itemId, quantity, text(reason, "reason"), priority);
    }

    public void cancel(AuthService.Account who, long id) {
        Request r = require(id);
        if (r.accountId() != who.id()) throw new Forbidden("you can only withdraw your own request");
        if (repo.cancel(id) == 0) throw new IllegalArgumentException("this request isn't pending any more");
    }

    /** The person who asked confirms they have received it. */
    public void confirmDelivery(AuthService.Account who, long id) {
        Request r = require(id);
        if (r.accountId() != who.id()) throw new Forbidden("only the person who asked can confirm the delivery");
        if (repo.deliver(id) == 0)
            throw new IllegalArgumentException(r.status().equals("delivered") ? "you already confirmed this delivery"
                    : "this request isn't approved, so there is nothing to receive");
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
            return;
        }
        Integer stock = repo.lockStock(r.itemId()); // held until commit
        if (stock == null) throw new IllegalArgumentException("item not found");
        if (stock < r.quantity())
            throw new IllegalArgumentException("only " + stock + " " + r.item() + " in stock - " + r.quantity() + " asked for");
        if (repo.decide(id, "pending", "approved", who.id(), n) == 0)
            throw new IllegalArgumentException("this request was already decided");
        repo.takeStock(r.itemId(), r.quantity());
    }

    public long addItem(AuthService.Account who, String name, String description, int stock,
                        String brand, String category, String sku) {
        requireIncharge(who);
        String nm = name(name);
        try {
            return repo.insertItem(nm, text(description, "description"), stock(stock), who.id(),
                    tag(brand, "brand"), tag(category, "category"), tag(sku, "SKU"));
        } catch (DuplicateKeyException e) {
            throw new IllegalArgumentException("there is already an item called " + nm);
        }
    }

    /** Edit an item; the stock is set to the count given (a recount or a restock). */
    @Transactional(rollbackFor = Exception.class)
    public void updateItem(AuthService.Account who, long id, String name, String description, int stock, boolean active,
                           String brand, String category, String sku) {
        requireIncharge(who);
        String nm = name(name);
        if (repo.lockStock(id) == null) throw new IllegalArgumentException("item not found");
        try {
            repo.updateItem(id, nm, text(description, "description"), stock(stock), active,
                    tag(brand, "brand"), tag(category, "category"), tag(sku, "SKU"));
        } catch (DuplicateKeyException e) {
            throw new IllegalArgumentException("there is already an item called " + nm);
        }
    }

    // ------------------------------------------------------- the director

    public void addIncharge(AuthService.Account who, long accountId) {
        if (!repo.activeAccount(accountId)) throw new IllegalArgumentException("pick an active person");
        repo.addIncharge(accountId, who.id());
    }

    public void removeIncharge(long accountId) {
        if (repo.removeIncharge(accountId) == 0) throw new IllegalArgumentException("this person isn't an in-charge");
    }

    // --------------------------------------------------------------- helpers

    private void requireIncharge(AuthService.Account who) {
        if (!repo.isIncharge(who.id())) throw new Forbidden("inventory in-charge only");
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
            return repo.insertReturn(requestId, r.itemId(), who.id(), r.quantity(), text(reason, "reason"));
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
            repo.restoreStock(ret.itemId(), ret.quantity());
            repo.completeReturn(returnId);
        }
    }

    private static String name(String s) {
        String n = s == null ? "" : s.trim();
        if (n.isEmpty()) throw new IllegalArgumentException("name the item");
        if (n.length() > MAX_NAME) throw new IllegalArgumentException("name is too long");
        return n;
    }

    private static int stock(int stock) {
        if (stock < 0 || stock > 1_000_000) throw new IllegalArgumentException("stock must be 0 or more");
        return stock;
    }

    private static String text(String s, String field) {
        String n = s == null ? "" : s.trim();
        if (n.length() > MAX_TEXT) throw new IllegalArgumentException(field + " is too long");
        return n;
    }

    /** brand, category, SKU: optional, one line. */
    private static String tag(String s, String field) {
        String n = s == null ? "" : s.trim();
        if (n.length() > MAX_TAG) throw new IllegalArgumentException(field + " is too long (" + MAX_TAG + " characters at most)");
        return n;
    }
}

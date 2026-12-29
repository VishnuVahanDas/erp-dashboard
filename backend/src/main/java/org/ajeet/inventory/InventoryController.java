package org.ajeet.inventory;

import org.ajeet.auth.AuthService;
import org.ajeet.web.CurrentAccount;
import org.ajeet.web.Guard;
import org.ajeet.web.JsonBody;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * /api/inventory: anyone asks for an item and confirms receiving it; the in-charges keep the items and
 * decide requests; directors (everyone) and managers (reportees) see the history; directors name the
 * in-charges. Checked in {@link InventoryService}.
 */
@RestController
@RequestMapping("/api/inventory")
class InventoryController {

    private final InventoryService inventory;
    private final JsonBody json;

    InventoryController(InventoryService inventory, JsonBody json) {
        this.inventory = inventory;
        this.json = json;
    }

    /** {incharge, items (available), requests (own)}. */
    @GetMapping("/my")
    Map<String, Object> my(@CurrentAccount AuthService.Account me) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("incharge", inventory.isIncharge(me.id()));
        out.put("items", inventory.activeItems());
        out.put("requests", inventory.mine(me.id()));
        return out;
    }

    /** {itemId, quantity, reason?, priority?}. */
    @PostMapping("/requests")
    ResponseEntity<Map<String, Object>> request(@CurrentAccount AuthService.Account me,
                                                @RequestBody(required = false) byte[] raw) {
        JsonNode b = json.read(raw);
        long id = inventory.request(me, b.path("itemId").asLong(0), wholeNumber(b, "quantity"),
                                   b.path("reason").asString(""), b.path("priority").asString(null));
        return ResponseEntity.status(201).body(Map.of("ok", true, "id", id));
    }

    /** cancel / received: the requester, no body; approve / reject {note} (required to reject): an in-charge. */
    @PostMapping("/requests/{id:[0-9]+}/{action:approve|reject|cancel|received}")
    Map<String, Boolean> act(@CurrentAccount AuthService.Account me, @PathVariable String id,
                             @PathVariable String action, @RequestBody(required = false) byte[] raw) {
        long requestId = Long.parseLong(id);
        switch (action) {
            case "cancel" -> inventory.cancel(me, requestId);
            case "received" -> inventory.confirmDelivery(me, requestId);
            default -> inventory.decide(me, requestId, action.equals("approve"), json.read(raw).path("note").asString(""));
        }
        return Map.of("ok", true);
    }

    /** In-charge: {warehouses, items (retired too), requests (everyone's), sales}. */
    @GetMapping("/desk")
    Map<String, Object> desk(@CurrentAccount AuthService.Account me) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("warehouses", inventory.warehouses(me));
        out.put("items", inventory.allItems(me));
        out.put("requests", inventory.desk(me));
        out.put("sales", inventory.sales());
        return out;
    }

    /** Director, read only: {incharge, warehouses, items (retired too), sales}. */
    @GetMapping("/stock")
    Map<String, Object> stock(@CurrentAccount AuthService.Account me) {
        Guard.requireRole(me, AuthService.DIRECTOR);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("incharge", inventory.isIncharge(me.id()));
        out.put("warehouses", inventory.stockWarehouses());
        out.put("items", inventory.stockItems());
        out.put("sales", inventory.sales());
        return out;
    }

    /** In-charge: {itemId, quantity, customer, soldOn (yyyy-MM-dd), note?}: sold without a request; takes the stock. */
    @PostMapping("/sales")
    ResponseEntity<Map<String, Object>> recordSale(@CurrentAccount AuthService.Account me,
                                                   @RequestBody(required = false) byte[] raw) {
        JsonNode b = json.read(raw);
        long id = inventory.recordSale(me, b.path("itemId").asLong(0), wholeNumber(b, "quantity"),
                b.path("customer").asString(""), b.path("soldOn").asString(""), b.path("note").asString(""));
        return ResponseEntity.status(201).body(Map.of("ok", true, "id", id));
    }

    /** In-charge: {reason}: puts the units back; the sale stays listed as cancelled. */
    @PostMapping("/sales/{id:[0-9]+}/cancel")
    Map<String, Boolean> cancelSale(@CurrentAccount AuthService.Account me, @PathVariable String id,
                                    @RequestBody(required = false) byte[] raw) {
        inventory.cancelSale(me, Long.parseLong(id), json.read(raw).path("reason").asString(""));
        return Map.of("ok", true);
    }

    /** In-charge: {name, location?}. */
    @PostMapping("/warehouses")
    ResponseEntity<Map<String, Object>> addWarehouse(@CurrentAccount AuthService.Account me,
                                                     @RequestBody(required = false) byte[] raw) {
        JsonNode b = json.read(raw);
        long id = inventory.addWarehouse(me, b.path("name").asString(""), b.path("location").asString(""));
        return ResponseEntity.status(201).body(Map.of("ok", true, "id", id));
    }

    /** In-charge: {name, category, stock, description?, brand?, sku?, warehouseId?, minStock?, needsApproval?}. */
    @PostMapping("/items")
    ResponseEntity<Map<String, Object>> addItem(@CurrentAccount AuthService.Account me,
                                                @RequestBody(required = false) byte[] raw) {
        JsonNode b = json.read(raw);
        long id = inventory.addItem(me, itemForm(b), wholeNumber(b, "stock"));
        return ResponseEntity.status(201).body(Map.of("ok", true, "id", id));
    }

    /** In-charge: as above plus active; stock? = a new count, which needs {stockReason} when it differs. */
    @PutMapping("/items/{id:[0-9]+}")
    Map<String, Boolean> updateItem(@CurrentAccount AuthService.Account me, @PathVariable String id,
                                    @RequestBody(required = false) byte[] raw) {
        JsonNode b = json.read(raw);
        inventory.updateItem(me, Long.parseLong(id), itemForm(b), b.path("active").asBoolean(true),
                b.hasNonNull("stock") ? (Integer) wholeNumber(b, "stock") : null, b.path("stockReason").asString(""));
        return Map.of("ok", true);
    }

    /** In-charge: {quantity, supplier, day (yyyy-MM-dd), invoice?, note?}: units that came in. */
    @PostMapping("/items/{id:[0-9]+}/receive")
    Map<String, Boolean> receive(@CurrentAccount AuthService.Account me, @PathVariable String id,
                                 @RequestBody(required = false) byte[] raw) {
        JsonNode b = json.read(raw);
        inventory.receive(me, Long.parseLong(id), wholeNumber(b, "quantity"), b.path("supplier").asString(""),
                b.path("invoice").asString(""), b.path("day").asString(""), b.path("note").asString(""));
        return Map.of("ok", true);
    }

    /** In-charge: {quantity, warehouseId, note?}: some units to another warehouse. */
    @PostMapping("/items/{id:[0-9]+}/move")
    Map<String, Boolean> move(@CurrentAccount AuthService.Account me, @PathVariable String id,
                              @RequestBody(required = false) byte[] raw) {
        JsonNode b = json.read(raw);
        inventory.move(me, Long.parseLong(id), wholeNumber(b, "quantity"), warehouseId(b), b.path("note").asString(""));
        return Map.of("ok", true);
    }

    /** In-charge or director: every stock change of the item, latest first. */
    @GetMapping("/items/{id:[0-9]+}/history")
    Map<String, List<InventoryService.Movement>> movements(@CurrentAccount AuthService.Account me, @PathVariable String id) {
        return Map.of("movements", inventory.movements(me, Long.parseLong(id)));
    }

    /** The requester's manager or a director, for an item that needs it: {note} (required to reject). */
    @PostMapping("/requests/{id:[0-9]+}/{action:manager-approve|manager-reject}")
    Map<String, Boolean> managerDecide(@CurrentAccount AuthService.Account me, @PathVariable String id,
                                       @PathVariable String action, @RequestBody(required = false) byte[] raw) {
        inventory.managerDecide(me, Long.parseLong(id), action.equals("manager-approve"), json.read(raw).path("note").asString(""));
        return Map.of("ok", true);
    }

    /** Who has what, read only: directors everyone, managers their reportees. */
    @GetMapping("/holdings")
    Map<String, List<InventoryService.Holding>> holdings(@CurrentAccount AuthService.Account me) {
        return Map.of("holdings", inventory.holdings(me));
    }

    /** Read only: directors everyone's requests, managers their reportees'. */
    @GetMapping("/history")
    Map<String, List<InventoryService.Request>> history(@CurrentAccount AuthService.Account me) {
        Guard.requireAnyRole(me, AuthService.DIRECTOR, AuthService.MANAGER);
        return Map.of("requests", inventory.history(me));
    }

    @GetMapping("/incharges")
    Map<String, List<InventoryService.Incharge>> incharges(@CurrentAccount AuthService.Account me) {
        Guard.requireRole(me, AuthService.DIRECTOR);
        return Map.of("incharges", inventory.incharges());
    }

    /** Director: {accountId}. */
    @PostMapping("/incharges")
    ResponseEntity<Map<String, Boolean>> addIncharge(@CurrentAccount AuthService.Account me,
                                                     @RequestBody(required = false) byte[] raw) {
        Guard.requireRole(me, AuthService.DIRECTOR);
        inventory.addIncharge(me, json.read(raw).path("accountId").asLong(0));
        return ResponseEntity.status(201).body(Map.of("ok", true));
    }

    @DeleteMapping("/incharges/{id:[0-9]+}")
    Map<String, Boolean> removeIncharge(@CurrentAccount AuthService.Account me, @PathVariable String id) {
        Guard.requireRole(me, AuthService.DIRECTOR);
        inventory.removeIncharge(me, Long.parseLong(id));
        return Map.of("ok", true);
    }

    // ----------------------------------------------------------------- returns

    /** Employee requests item return: {requestId, reason?}. */
    @PostMapping("/returns")
    ResponseEntity<Map<String, Object>> requestReturn(@CurrentAccount AuthService.Account me,
                                                      @RequestBody(required = false) byte[] raw) {
        JsonNode b = json.read(raw);
        long id = inventory.requestReturn(me, b.path("requestId").asLong(0), b.path("reason").asString(""));
        return ResponseEntity.status(201).body(Map.of("ok", true, "id", id));
    }

    /** In-charge: list pending returns. */
    @GetMapping("/returns")
    Map<String, List<InventoryService.Return>> returns(@CurrentAccount AuthService.Account me) {
        return Map.of("returns", inventory.returns(me));
    }

    /** In-charge: inspect return and decide: {condition: 'good'|'damaged', note?}. */
    @PostMapping("/returns/{id:[0-9]+}/inspect")
    Map<String, Boolean> inspectReturn(@CurrentAccount AuthService.Account me, @PathVariable String id,
                                      @RequestBody(required = false) byte[] raw) {
        JsonNode b = json.read(raw);
        inventory.inspectReturn(me, Long.parseLong(id), b.path("condition").asString(""), b.path("note").asString(""));
        return Map.of("ok", true);
    }

    private static InventoryService.ItemForm itemForm(JsonNode b) {
        return new InventoryService.ItemForm(b.path("name").asString(""), b.path("description").asString(""),
                b.path("brand").asString(""), b.path("category").asString(""), b.path("sku").asString(""), warehouseId(b),
                b.hasNonNull("minStock") ? wholeNumber(b, "minStock") : 0, b.path("needsApproval").asBoolean(false));
    }

    /** Missing or null = no warehouse; anything else must be one of the list (0 never is). */
    private static Long warehouseId(JsonNode b) {
        JsonNode v = b.path("warehouseId");
        return v.isMissingNode() || v.isNull() ? null : (Long) v.asLong(0);
    }

    private static int wholeNumber(JsonNode b, String field) {
        double v = JsonBody.number(b, field);
        if (v != Math.rint(v) || Math.abs(v) > Integer.MAX_VALUE) throw new IllegalArgumentException(field + " must be a whole number");
        return (int) v;
    }
}

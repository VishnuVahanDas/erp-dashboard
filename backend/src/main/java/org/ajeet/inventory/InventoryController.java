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

    /** In-charge: {items (retired too), requests (everyone's)}. */
    @GetMapping("/desk")
    Map<String, Object> desk(@CurrentAccount AuthService.Account me) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("items", inventory.allItems(me));
        out.put("requests", inventory.desk(me));
        return out;
    }

    /** In-charge: {name, description?, stock, brand?, category?, sku?}. */
    @PostMapping("/items")
    ResponseEntity<Map<String, Object>> addItem(@CurrentAccount AuthService.Account me,
                                                @RequestBody(required = false) byte[] raw) {
        JsonNode b = json.read(raw);
        long id = inventory.addItem(me, b.path("name").asString(""), b.path("description").asString(""), wholeNumber(b, "stock"),
                b.path("brand").asString(""), b.path("category").asString(""), b.path("sku").asString(""));
        return ResponseEntity.status(201).body(Map.of("ok", true, "id", id));
    }

    /** In-charge: {name, description?, stock, active, brand?, category?, sku?}. */
    @PutMapping("/items/{id:[0-9]+}")
    Map<String, Boolean> updateItem(@CurrentAccount AuthService.Account me, @PathVariable String id,
                                    @RequestBody(required = false) byte[] raw) {
        JsonNode b = json.read(raw);
        inventory.updateItem(me, Long.parseLong(id), b.path("name").asString(""), b.path("description").asString(""),
                wholeNumber(b, "stock"), b.path("active").asBoolean(true),
                b.path("brand").asString(""), b.path("category").asString(""), b.path("sku").asString(""));
        return Map.of("ok", true);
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
        inventory.removeIncharge(Long.parseLong(id));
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

    private static int wholeNumber(JsonNode b, String field) {
        double v = JsonBody.number(b, field);
        if (v != Math.rint(v) || Math.abs(v) > Integer.MAX_VALUE) throw new IllegalArgumentException(field + " must be a whole number");
        return (int) v;
    }
}

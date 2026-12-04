package org.ajeet.expenses;

import org.ajeet.auth.AuthService;
import org.ajeet.web.CurrentAccount;
import org.ajeet.web.Guard;
import org.ajeet.web.JsonBody;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.List;
import java.util.Map;

/**
 * /api/expenses: employees submit claims, directors/managers approve or reject.
 */
@RestController
@RequestMapping("/api/expenses")
class ExpensesController {

    private final ExpensesService expenses;
    private final JsonBody json;

    ExpensesController(ExpensesService expenses, JsonBody json) {
        this.expenses = expenses;
        this.json = json;
    }

    /** Expense claim: {category, amount, description?}. */
    @PostMapping
    ResponseEntity<Map<String, Object>> submit(@CurrentAccount AuthService.Account me,
                                               @RequestBody(required = false) byte[] raw) {
        JsonNode b = json.read(raw);
        long id = expenses.submit(me, b.path("category").asString(""), JsonBody.number(b, "amount"),
                b.path("description").asString(""));
        return ResponseEntity.status(201).body(Map.of("ok", true, "id", id));
    }

    /** Own claims. */
    @GetMapping("/my")
    Map<String, List<ExpensesService.Expense>> my(@CurrentAccount AuthService.Account me) {
        return Map.of("expenses", expenses.mine(me.id()));
    }

    /** Team claims: directors everyone, managers their reportees. */
    @GetMapping
    Map<String, List<ExpensesService.Expense>> list(@CurrentAccount AuthService.Account me) {
        Guard.requireAnyRole(me, AuthService.DIRECTOR, AuthService.MANAGER);
        if (me.has(AuthService.DIRECTOR)) return Map.of("expenses", expenses.all());
        return Map.of("expenses", expenses.team(me.id()));
    }

    /** approve / reject {note} (required to reject): directors/managers. */
    @PostMapping("/{id:\\d+}/{action:approve|reject}")
    Map<String, Boolean> decide(@CurrentAccount AuthService.Account me, @PathVariable String id,
                               @PathVariable String action, @RequestBody(required = false) byte[] raw) {
        Guard.requireAnyRole(me, AuthService.DIRECTOR, AuthService.MANAGER);
        long expenseId = Long.parseLong(id);
        String note = json.read(raw).path("note").asString("");
        if (action.equals("approve")) expenses.approve(me, expenseId, note);
        else expenses.reject(me, expenseId, note);
        return Map.of("ok", true);
    }
}

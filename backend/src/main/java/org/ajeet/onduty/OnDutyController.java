package org.ajeet.onduty;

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
 * /api/on-duty: field work outside the office. Anyone asks; their reporting manager or a director
 * decides (checked in {@link OnDutyService}).
 */
@RestController
@RequestMapping("/api/on-duty")
class OnDutyController {

    private final OnDutyService onDuty;
    private final JsonBody json;

    OnDutyController(OnDutyService onDuty, JsonBody json) {
        this.onDuty = onDuty;
        this.json = json;
    }

    @GetMapping("/my")
    Map<String, List<OnDutyService.OnDuty>> my(@CurrentAccount AuthService.Account me) {
        return Map.of("requests", onDuty.mine(me.id()));
    }

    @GetMapping("/team")
    Map<String, List<OnDutyService.OnDuty>> team(@CurrentAccount AuthService.Account me) {
        Guard.requireRole(me, AuthService.MANAGER);
        return Map.of("requests", onDuty.forTeam(me.id()));
    }

    @GetMapping("/all")
    Map<String, List<OnDutyService.OnDuty>> all(@CurrentAccount AuthService.Account me) {
        Guard.requireRole(me, AuthService.DIRECTOR);
        return Map.of("requests", onDuty.all());
    }

    /** {from, to, start, end, place, purpose}: dates YYYY-MM-DD, times HH:mm (the same every day). */
    @PostMapping
    ResponseEntity<Map<String, Object>> apply(@CurrentAccount AuthService.Account me,
                                              @RequestBody(required = false) byte[] raw) {
        JsonNode b = json.read(raw);
        long id = onDuty.apply(me, new OnDutyService.OnDutyInput(
                b.path("from").asString(""), b.path("to").asString(""),
                b.path("start").asString(""), b.path("end").asString(""),
                b.path("place").asString(""), b.path("purpose").asString("")));
        return ResponseEntity.status(201).body(Map.of("ok", true, "id", id));
    }

    /** approve: {note?}; reject: {note} (required); cancel: the employee or an approver. */
    @PostMapping("/{id:\\d+}/{action:approve|reject|cancel}")
    Map<String, Boolean> decide(@CurrentAccount AuthService.Account me, @PathVariable String id,
                                @PathVariable String action, @RequestBody(required = false) byte[] raw) {
        long requestId = Long.parseLong(id);
        if (action.equals("cancel")) onDuty.cancel(me, requestId);
        else onDuty.decide(me, requestId, action.equals("approve"), json.read(raw).path("note").asString(""));
        return Map.of("ok", true);
    }
}

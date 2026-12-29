package org.ajeet.activity;

import org.ajeet.auth.AuthService;
import org.ajeet.web.CurrentAccount;
import org.ajeet.web.Guard;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** /api/activity: the activity log, read only, for directors. */
@RestController
@RequestMapping("/api/activity")
class ActivityController {

    private final ActivityService activity;

    ActivityController(ActivityService activity) {
        this.activity = activity;
    }

    /**
     * Newest first, ActivityService.PAGE at a time: {entries, more}. All optional: from / to (yyyy-MM-dd, office
     * days, to included), area and action (comma-separated), person (an account id: who did it or whom it was
     * about), q (text in the names or the detail), before (the last id of the previous page).
     */
    @GetMapping
    Map<String, Object> list(@CurrentAccount AuthService.Account me,
                             @RequestParam(required = false) String from, @RequestParam(required = false) String to,
                             @RequestParam(required = false) String area, @RequestParam(required = false) String action,
                             @RequestParam(required = false) String person, @RequestParam(required = false) String before,
                             @RequestParam(required = false) String q) {
        Guard.requireRole(me, AuthService.DIRECTOR);
        List<ActivityService.Entry> entries = activity.find(from, to, area, action, id(person, "person"), id(before, "before"), q);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("entries", entries);
        out.put("more", entries.size() == ActivityService.PAGE);
        return out;
    }

    private static Long id(String s, String field) {
        if (s == null || s.isBlank()) return null;
        if (!s.matches("\\d{1,18}")) throw new IllegalArgumentException(field + " must be an id");
        return Long.parseLong(s);
    }
}

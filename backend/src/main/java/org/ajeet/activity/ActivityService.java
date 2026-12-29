package org.ajeet.activity;

import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Arrays;
import java.util.List;
import java.util.Set;

/**
 * The activity log: who did what, to whom and when, for directors to read (the Activity log tab).
 *
 * Every service that changes something calls record() with the change, inside its own transaction where it has
 * one, so a change and its entry are saved (or rolled back) together. Entries are never edited or deleted.
 *
 * What is never logged: passwords, session tokens, what someone typed into a failed sign-in, and the mailbox
 * (who writes to whom stays between them, Bcc included).
 */
@Service
public class ActivityService {

    /** The areas, as the Activity log groups and filters them. */
    public static final String ACCOUNT = "account", PEOPLE = "people", PUNCH_FIX = "punch-fix", ON_FIELD = "on-field",
            LEAVE = "leave", OVERTIME = "overtime", MBO = "mbo", PAYROLL = "payroll", INVENTORY = "inventory",
            EXPENSES = "expenses", SYNC = "sync";
    static final Set<String> AREAS = Set.of(ACCOUNT, PEOPLE, PUNCH_FIX, ON_FIELD, LEAVE, OVERTIME, MBO, PAYROLL,
            INVENTORY, EXPENSES, SYNC);

    static final int MAX_DETAIL = 300, PAGE = 200;

    /** at: epoch millis. actor / subject: names now (null ids = nobody, or an account gone). */
    public record Entry(long id, long at, String area, String action, Long actorId, String actor,
                        Long subjectId, String subject, String detail) {}

    /** All optional: an empty list or null means any. */
    record Filter(LocalDate from, LocalDate to, List<String> areas, List<String> actions, Long person, Long before, String q) {}

    private final ActivityRepository repo;

    ActivityService(ActivityRepository repo) {
        this.repo = repo;
    }

    /**
     * Records one change. actorId: who did it (null = the system); subjectId: whom it was about (null = nobody
     * in particular); action: a short key such as "approved" or "incharge-added"; detail: one line for people
     * to read, cut to MAX_DETAIL characters.
     */
    public void record(Long actorId, String area, String action, Long subjectId, String detail) {
        if (!AREAS.contains(area)) throw new IllegalStateException("unknown activity area " + area);
        repo.insert(actorId, area, action, subjectId, clean(detail));
    }

    /** One line (any run of spaces / line breaks becomes one space), at most MAX_DETAIL characters. */
    static String clean(String detail) {
        String d = detail == null ? "" : detail.replaceAll("\\s+", " ").trim();
        return d.length() > MAX_DETAIL ? d.substring(0, MAX_DETAIL - 1) + "…" : d;
    }

    /** One page of the log, newest first (the controller checks it is a director). */
    List<Entry> find(String from, String to, String areas, String actions, Long person, Long before, String q) {
        LocalDate f = day(from, "from"), t = day(to, "to");
        if (f != null && t != null && t.isBefore(f)) throw new IllegalArgumentException("the end date is before the start date");
        List<String> a = list(areas);
        for (String x : a) if (!AREAS.contains(x)) throw new IllegalArgumentException("unknown area " + x);
        String text = q == null ? "" : q.trim();
        if (text.length() > 100) throw new IllegalArgumentException("search is too long");
        return repo.find(new Filter(f, t, a, list(actions), person, before, text), PAGE);
    }

    static LocalDate day(String s, String field) {
        if (s == null || s.isBlank()) return null;
        try {
            return LocalDate.parse(s.trim());
        } catch (DateTimeParseException e) {
            throw new IllegalArgumentException(field + " must be YYYY-MM-DD");
        }
    }

    static List<String> list(String csv) {
        if (csv == null || csv.isBlank()) return List.of();
        return Arrays.stream(csv.split(",")).map(String::trim).filter(x -> !x.isEmpty()).distinct().toList();
    }
}

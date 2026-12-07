package org.ajeet.issue;

import org.ajeet.auth.AuthService;
import org.ajeet.web.Forbidden;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/**
 * Issue tracking: employees/managers register issues, directors and issuer's manager resolve them.
 *
 * An issue is created by an employee or manager, assigned to someone (optional), and
 * visible to directors, the issuer, the issuer's manager, and the assigned person.
 * Status can be: hold (initial), on (being worked), resolved (finished).
 */
@Service
public class IssueService {

    public record Issue(long id, String subject, String against, String description, String status,
                        long createdBy, String creatorName, Long assignedTo, String assignedName,
                        Long resolvedBy, String resolverName,
                        long createdAt, long updatedAt, Long resolvedAt) {}

    public record Comment(long id, long issueId, long changedBy, String changerName,
                         String oldStatus, String newStatus, String comment, long changedAt) {}

    public record IssueInput(String subject, String against, String description, Long assignedTo) {}

    private final IssueRepository repo;

    IssueService(IssueRepository repo) {
        this.repo = repo;
    }

    // ----------------------------------------------------------------- reads

    public List<Issue> listVisible(AuthService.Account me) {
        if (me.roles().contains("director"))
            return repo.issues("true");

        // Non-directors see: their own issues + issues assigned to them + issues where they're the manager
        return repo.issues("""
                i.created_by = ? OR i.assigned_to = ?
                OR i.created_by IN (SELECT employee_id FROM reporting_lines WHERE manager_id = ?)
                """, me.id(), me.id(), me.id());
    }

    /**
     * The issues for the dashboard being viewed: as employee the ones they raised or are assigned,
     * as manager their reportees' plus the ones assigned to them, as director all. Without a role:
     * all they may see.
     */
    public List<Issue> listVisible(AuthService.Account me, String as) {
        if (as == null || as.isBlank()) return listVisible(me);
        if (!AuthService.ROLES.contains(as) || !me.has(as)) throw new Forbidden("you don't have the " + as + " role");
        if (as.equals(AuthService.DIRECTOR)) return repo.issues("true");
        if (as.equals(AuthService.MANAGER))
            return repo.issues("i.created_by IN (SELECT employee_id FROM reporting_lines WHERE manager_id = ?) "
                    + "OR i.assigned_to = ?", me.id(), me.id());
        return repo.issues("i.created_by = ? OR i.assigned_to = ?", me.id(), me.id());
    }

    /** Unresolved issues assigned to this person (the bell). */
    public List<Issue> assignedOpen(long accountId) {
        return repo.issues("i.assigned_to = ? AND i.status <> 'resolved'", accountId);
    }

    /** One issue, for someone who may see it: the same people who may update it. */
    public Issue detail(AuthService.Account who, long id) {
        Issue issue = require(id);
        if (!canUpdate(who, issue))
            throw new Forbidden("you can't see this issue");
        return issue;
    }

    public List<Comment> getComments(long issueId) {
        return repo.getComments(issueId);
    }

    // ---------------------------------------------------------------- writes

    @Transactional(rollbackFor = Exception.class)
    public long createIssue(AuthService.Account who, IssueInput input) {
        if (input.subject() == null || input.subject().isBlank())
            throw new IllegalArgumentException("subject is required");
        if (input.against() == null || input.against().isBlank())
            throw new IllegalArgumentException("against is required");

        if (input.assignedTo() != null && input.assignedTo() > 0) {
            if (!repo.activeAccount(input.assignedTo()))
                throw new Forbidden("assigned person account is not active");
        }

        return repo.create(who.id(), input.subject(), input.against(), input.description(), input.assignedTo());
    }

    @Transactional(rollbackFor = Exception.class)
    public void updateStatus(AuthService.Account who, long id, String newStatus, String comment) {
        if (!newStatus.equals("hold") && !newStatus.equals("on") && !newStatus.equals("resolved"))
            throw new IllegalArgumentException("status must be 'hold', 'on', or 'resolved'");

        Issue issue = require(id);
        if (!canUpdate(who, issue))
            throw new Forbidden("you don't have permission to update this issue");

        int updated = repo.updateStatus(id, newStatus, who.id(), comment);
        if (updated == 0)
            throw new IllegalArgumentException("issue not found");
    }

    @Transactional(rollbackFor = Exception.class)
    public void resolve(AuthService.Account who, long id) {
        Issue issue = require(id);
        if (!canUpdate(who, issue))
            throw new Forbidden("you don't have permission to resolve this issue");

        int updated = repo.resolve(id, who.id());
        if (updated == 0)
            throw new IllegalArgumentException("issue not found or already resolved");
    }

    // ----------------------------------------------------------------- helpers

    private Issue require(long id) {
        Issue issue = repo.getById(id);
        if (issue == null)
            throw new IllegalArgumentException("issue not found");
        return issue;
    }

    private boolean canUpdate(AuthService.Account who, Issue issue) {
        // Director can always update
        if (who.roles().contains("director"))
            return true;

        // Issuer can update their own issues
        if (issue.createdBy() == who.id())
            return true;

        // Assigned person can update
        if (issue.assignedTo() != null && issue.assignedTo() == who.id())
            return true;

        // Issuer's manager can update
        return repo.manages(who.id(), issue.createdBy());
    }
}

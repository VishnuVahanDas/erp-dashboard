package org.ajeet.expense;

import org.ajeet.activity.ActivityService;
import org.ajeet.auth.AuthService;
import org.ajeet.web.Forbidden;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.List;

/**
 * Expense claims. Anyone signed in submits a claim (type, remark, amount, who gets the money,
 * the bill); their reporting manager or a director approves or declines it; an accountant pays
 * it or declines with a reason; the receiver confirms the money arrived. Accountants are a list
 * directors keep (like the inventory in-charges), not a role, and never pay a claim that is
 * theirs or pays them. The first decision at each stage wins.
 * pending -> accounts_review -> receiver_pending -> completed; pending | accounts_review -> cancelled
 */
@Service
public class ExpenseService {

    public record ExpenseRequest(long id, long accountId, String name, String email, String type, String remark,
                                 BigDecimal amount, long receiverId, String receiverName, String status,
                                 Long approvedBy, String approverName, String approvalNote,
                                 Long decidedBy, String accountsName, String paidStatus, String accountsNote,
                                 Long receivedBy, String receiptStatus,
                                 long createdAt, Long approvedAt, Long decidedAt, Long receivedAt) {}

    public record Attachment(long id, String fileName, long uploadedAt) {}

    public record Accountant(long id, String name, String email, String status, String addedBy, long addedAt) {}

    public record ExpenseInput(String type, String remark, BigDecimal amount, Long receiverId, byte[] attachment, String fileName) {}

    private static final long MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

    private final ExpenseRepository repo;
    private final ActivityService activity;

    ExpenseService(ExpenseRepository repo, ActivityService activity) {
        this.activity = activity;
        this.repo = repo;
    }

    // ----------------------------------------------------------------- reads

    /**
     * The claims for the dashboard being viewed: as employee their own and the ones paid to them,
     * as manager their reportees', as director everyone's. Without a role: all they may see.
     */
    public List<ExpenseRequest> visible(AuthService.Account me, String as) {
        if (as == null || as.isBlank()) {
            if (me.has(AuthService.DIRECTOR)) return all();
            return me.has(AuthService.MANAGER) ? forTeam(me.id()) : forAccount(me.id());
        }
        if (!AuthService.ROLES.contains(as) || !me.has(as)) throw new Forbidden("you don't have the " + as + " role");
        if (as.equals(AuthService.DIRECTOR)) return all();
        if (as.equals(AuthService.MANAGER))
            return repo.requests("r.account_id IN (SELECT employee_id FROM reporting_lines WHERE manager_id = ?)", me.id());
        return repo.requests("r.account_id = ? OR r.receiver_id = ?", me.id(), me.id());
    }

    public List<ExpenseRequest> forAccount(long accountId) {
        return repo.requests("r.account_id = ?", accountId);
    }

    /** A manager's own claims and their reportees'. */
    public List<ExpenseRequest> forTeam(long managerId) {
        return repo.requests("""
                r.account_id = ? OR r.account_id IN (SELECT employee_id FROM reporting_lines WHERE manager_id = ?)""",
                managerId, managerId);
    }

    public List<ExpenseRequest> forReceiver(long receiverId) {
        return repo.requests("r.receiver_id = ? AND r.status IN ('receiver_pending')", receiverId);
    }

    public boolean isAccountant(long accountId) {
        return repo.isAccountant(accountId);
    }

    /** Approved claims waiting to be paid (the accountants' queue). */
    public List<ExpenseRequest> toPay() {
        return repo.requests("r.status = 'accounts_review'");
    }

    /** The accountants' queue, for an accountant. */
    public List<ExpenseRequest> toPay(AuthService.Account who) {
        requireAccountant(who);
        return toPay();
    }

    public List<Accountant> accountants() {
        return repo.accountants();
    }

    public List<ExpenseRequest> all() {
        return repo.requests("true");
    }

    /** One claim, for someone who may see it (see {@link #requireCanSee}). */
    public ExpenseRequest detail(AuthService.Account who, long id) {
        ExpenseRequest r = require(id);
        requireCanSee(who, r);
        return r;
    }

    public List<Attachment> getAttachments(long requestId) {
        return repo.getAttachments(requestId);
    }

    /** An attachment's file, for someone who may see its claim. */
    public byte[] attachment(AuthService.Account who, long id, long attachmentId) {
        requireCanSee(who, require(id));
        byte[] data = repo.getAttachmentData(id, attachmentId);
        if (data == null) throw new IllegalArgumentException("attachment not found");
        return data;
    }

    // ---------------------------------------------------------------- writes

    @Transactional(rollbackFor = Exception.class)
    public long submitClaim(AuthService.Account who, ExpenseInput input) {
        if (input.amount() == null || input.amount().compareTo(BigDecimal.ZERO) <= 0)
            throw new IllegalArgumentException("amount must be greater than 0");
        if (input.type() == null || input.type().isBlank())
            throw new IllegalArgumentException("type is required");
        if (input.receiverId() == null || input.receiverId() <= 0)
            throw new IllegalArgumentException("receiver is required");
        if (!repo.activeAccount(input.receiverId()))
            throw new Forbidden("receiver account is not active");

        long id = repo.create(who.id(), input.type(), input.remark() != null ? input.remark() : "", input.amount(), input.receiverId());

        if (input.attachment() != null && input.attachment().length > 0) {
            if (input.attachment().length > MAX_FILE_SIZE)
                throw new IllegalArgumentException("attachment must be smaller than 5 MB");
            String fileName = input.fileName() != null ? input.fileName() : "receipt";
            repo.addAttachment(id, fileName, input.attachment());
        }
        ExpenseRequest c = require(id);
        activity.record(who.id(), ActivityService.EXPENSES, "claimed", who.id(),
                what(c) + (c.receiverId() == who.id() ? "" : " · paid to " + c.receiverName()));
        return id;
    }

    /** "#12 · 1500 · Travel", for the activity log. */
    private static String what(ExpenseRequest r) {
        return "#" + r.id() + " · " + r.amount().toPlainString() + " · " + r.type();
    }

    @Transactional(rollbackFor = Exception.class)
    public void approve(AuthService.Account who, long id, String note) {
        ExpenseRequest r = require(id);
        if (r.status().equals("rejected") || r.status().equals("cancelled"))
            throw new IllegalArgumentException("this claim cannot be approved");
        if (!canApprove(who, r.accountId()))
            throw new Forbidden("only their reporting manager or a director can approve this claim");

        int updated = repo.approve(id, who.id(), note != null ? note : "");
        if (updated == 0)
            throw new IllegalArgumentException("this claim was already decided");

        repo.markForAccountsReview(id);
        activity.record(who.id(), ActivityService.EXPENSES, "approved", r.accountId(), what(r) + (note == null || note.isBlank() ? "" : " · " + note.strip()));
    }

    @Transactional(rollbackFor = Exception.class)
    public void reject(AuthService.Account who, long id, String note) {
        ExpenseRequest r = require(id);
        if (!r.status().equals("pending"))
            throw new IllegalArgumentException("only pending claims can be rejected");
        if (!canApprove(who, r.accountId()))
            throw new Forbidden("only their reporting manager or a director can reject this claim");

        int updated = repo.reject(id, who.id(), note != null ? note : "");
        if (updated == 0)
            throw new IllegalArgumentException("this claim was already decided");
        activity.record(who.id(), ActivityService.EXPENSES, "declined", r.accountId(), what(r) + (note == null || note.isBlank() ? "" : " · " + note.strip()));
    }

    /** An accountant pays an approved claim (the receiver confirms next) or declines it with a reason. */
    @Transactional(rollbackFor = Exception.class)
    public void markPaid(AuthService.Account who, long id, String paidStatus, String note) {
        requireAccountant(who);
        if (!paidStatus.equals("paid") && !paidStatus.equals("unpaid"))
            throw new IllegalArgumentException("status must be 'paid' or 'unpaid'");

        ExpenseRequest r = require(id);
        if (r.accountId() == who.id() || r.receiverId() == who.id())
            throw new Forbidden("another accountant pays a claim that is yours or pays you");
        if (!r.status().equals("accounts_review"))
            throw new IllegalArgumentException("only approved claims can be paid or declined");

        if (repo.markPaid(id, who.id(), paidStatus, note == null ? "" : note.strip()) == 0)
            throw new IllegalArgumentException("this claim was already decided");
        activity.record(who.id(), ActivityService.EXPENSES, paidStatus.equals("paid") ? "paid" : "not-paid", r.accountId(),
                what(r) + (note == null || note.isBlank() ? "" : " · " + note.strip()));
    }

    @Transactional(rollbackFor = Exception.class)
    public void confirmReceipt(AuthService.Account who, long id, String receiptStatus) {
        if (!receiptStatus.equals("received") && !receiptStatus.equals("not_received"))
            throw new IllegalArgumentException("status must be 'received' or 'not_received'");

        ExpenseRequest r = require(id);
        if (r.receiverId() != who.id())
            throw new Forbidden("only the receiver can confirm receipt");
        if (!r.status().equals("receiver_pending"))
            throw new IllegalArgumentException("this claim is not awaiting receiver confirmation");

        int updated = repo.confirmReceipt(id, who.id(), receiptStatus);
        if (updated == 0)
            throw new IllegalArgumentException("this claim cannot be confirmed");
        activity.record(who.id(), ActivityService.EXPENSES, receiptStatus.equals("received") ? "money-received" : "money-not-received", r.accountId(), what(r));
    }

    // ------------------------------------------------------- the director

    public void addAccountant(AuthService.Account who, long accountId) {
        if (!repo.activeAccount(accountId)) throw new IllegalArgumentException("pick an active person");
        if (repo.addAccountant(accountId, who.id()) > 0) activity.record(who.id(), ActivityService.EXPENSES, "accountant-added", accountId, "");
    }

    public void removeAccountant(AuthService.Account who, long accountId) {
        if (repo.removeAccountant(accountId) == 0) throw new IllegalArgumentException("this person isn't an accountant");
        activity.record(who.id(), ActivityService.EXPENSES, "accountant-removed", accountId, "");
    }

    // ----------------------------------------------------------------- helpers

    private void requireAccountant(AuthService.Account who) {
        if (!repo.isAccountant(who.id())) throw new Forbidden("accountants only");
    }

    private ExpenseRequest require(long id) {
        ExpenseRequest r = repo.getById(id);
        if (r == null)
            throw new IllegalArgumentException("claim not found");
        return r;
    }

    /** Nobody decides their own claim; otherwise a director, or the claimant's reporting manager. */
    private boolean canApprove(AuthService.Account who, long claimantId) {
        if (claimantId == who.id())
            throw new Forbidden("you can't decide your own expense claim");
        if (who.roles().contains("director"))
            return true;
        return repo.manages(who.id(), claimantId);
    }

    /**
     * A claim (and its receipts) is seen by the claimant, the receiver, a director, the
     * accountants and the claimant's reporting managers; nobody else.
     */
    private void requireCanSee(AuthService.Account who, ExpenseRequest r) {
        if (r.accountId() == who.id() || r.receiverId() == who.id()
                || who.has(AuthService.DIRECTOR) || repo.isAccountant(who.id())
                || repo.manages(who.id(), r.accountId()))
            return;
        throw new Forbidden("you can't see this expense claim");
    }
}

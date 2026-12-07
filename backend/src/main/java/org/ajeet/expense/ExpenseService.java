package org.ajeet.expense;

import org.ajeet.auth.AuthService;
import org.ajeet.web.Forbidden;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.List;

/**
 * Expense tracking: employee claims, manager/director approval, accounts review,
 * and receiver confirmation.
 *
 * An employee submits an expense claim with type, remark, amount, and receiver.
 * A manager or director approves it. Accounts marks it paid/unpaid. The receiver
 * confirms receipt or not received. The first decision at each stage wins.
 */
@Service
public class ExpenseService {

    public record ExpenseRequest(long id, long accountId, String name, String email, String type, String remark,
                                 BigDecimal amount, long receiverId, String receiverName, String status,
                                 Long approvedBy, String approverName, String approvalNote,
                                 Long decidedBy, String accountsName, String paidStatus,
                                 Long receivedBy, String receiptStatus,
                                 long createdAt, Long approvedAt, Long decidedAt, Long receivedAt) {}

    public record Attachment(long id, String fileName, long uploadedAt) {}

    public record ExpenseInput(String type, String remark, BigDecimal amount, Long receiverId, byte[] attachment, String fileName) {}

    private static final long MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB

    private final ExpenseRepository repo;

    ExpenseService(ExpenseRepository repo) {
        this.repo = repo;
    }

    // ----------------------------------------------------------------- reads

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

    public List<ExpenseRequest> forAccountsReview() {
        return repo.requests("r.status IN ('approved', 'accounts_review')");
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

        return id;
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
    }

    @Transactional(rollbackFor = Exception.class)
    public void markPaid(AuthService.Account who, long id, String paidStatus) {
        if (!who.roles().contains("accounts"))
            throw new Forbidden("only accounts role can mark expenses as paid/unpaid");
        if (!paidStatus.equals("paid") && !paidStatus.equals("unpaid"))
            throw new IllegalArgumentException("status must be 'paid' or 'unpaid'");

        ExpenseRequest r = require(id);
        if (!r.status().equals("accounts_review") && !r.status().equals("approved"))
            throw new IllegalArgumentException("only approved claims can be marked as paid");

        int updated = repo.markPaid(id, who.id(), paidStatus);
        if (updated == 0)
            throw new IllegalArgumentException("this claim cannot be marked as paid");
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
    }

    // ----------------------------------------------------------------- helpers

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
     * A claim (and its receipts) is seen by the claimant, the receiver, a director, the accounts
     * team and the claimant's reporting managers; nobody else.
     */
    private void requireCanSee(AuthService.Account who, ExpenseRequest r) {
        if (r.accountId() == who.id() || r.receiverId() == who.id()
                || who.has(AuthService.DIRECTOR) || who.has(AuthService.ACCOUNTS)
                || repo.manages(who.id(), r.accountId()))
            return;
        throw new Forbidden("you can't see this expense claim");
    }
}

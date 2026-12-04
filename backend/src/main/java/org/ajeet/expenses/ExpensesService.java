package org.ajeet.expenses;

import org.ajeet.auth.AuthService;
import org.ajeet.web.Forbidden;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/**
 * Expenses: employees submit claims, directors/managers approve or reject.
 */
@Service
public class ExpensesService {

    private static final int MAX_DESC = 500;

    public record Expense(long id, long accountId, String name, String email, String category,
                         double amount, String description, String status, long submittedAt,
                         String decidedBy, Long decidedAt, String decisionNote) {}

    private final ExpensesRepository repo;

    ExpensesService(ExpensesRepository repo) {
        this.repo = repo;
    }

    public List<Expense> mine(long accountId) {
        return repo.expenses("e.account_id = ?", accountId);
    }

    public List<Expense> team(long managerId) {
        return repo.expenses("""
                e.account_id <> ? AND e.account_id IN
                (SELECT employee_id FROM reporting_lines WHERE manager_id = ?)""", managerId, managerId);
    }

    public List<Expense> all() {
        return repo.expenses("true");
    }

    @Transactional(rollbackFor = Exception.class)
    public long submit(AuthService.Account who, String category, double amount, String description) {
        if (category == null || category.trim().isEmpty()) throw new IllegalArgumentException("select a category");
        if (amount <= 0 || amount > 1_000_000) throw new IllegalArgumentException("amount must be between 0 and 1,000,000");
        String desc = description == null ? "" : description.trim();
        if (desc.length() > MAX_DESC) throw new IllegalArgumentException("description is too long");
        return repo.insertExpense(who.id(), category.trim(), amount, desc);
    }

    @Transactional(rollbackFor = Exception.class)
    public void approve(AuthService.Account who, long expenseId, String note) {
        if (!who.has(AuthService.DIRECTOR) && !who.has(AuthService.MANAGER))
            throw new Forbidden("director or manager role required");
        String n = note == null ? "" : note.trim();
        if (n.length() > MAX_DESC) throw new IllegalArgumentException("note is too long");
        if (repo.approveExpense(expenseId, who.id(), n) == 0)
            throw new IllegalArgumentException("expense not found or not pending");
    }

    @Transactional(rollbackFor = Exception.class)
    public void reject(AuthService.Account who, long expenseId, String note) {
        if (!who.has(AuthService.DIRECTOR) && !who.has(AuthService.MANAGER))
            throw new Forbidden("director or manager role required");
        String n = note == null ? "" : note.trim();
        if (n.isEmpty()) throw new IllegalArgumentException("say why the expense is rejected");
        if (n.length() > MAX_DESC) throw new IllegalArgumentException("note is too long");
        if (repo.rejectExpense(expenseId, who.id(), n) == 0)
            throw new IllegalArgumentException("expense not found or not pending");
    }
}

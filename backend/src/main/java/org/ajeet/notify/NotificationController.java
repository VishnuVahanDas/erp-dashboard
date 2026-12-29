package org.ajeet.notify;

import com.fasterxml.jackson.annotation.JsonInclude;
import org.ajeet.attendance.PunchFixService;
import org.ajeet.auth.AuthService;
import org.ajeet.expense.ExpenseService;
import org.ajeet.inventory.InventoryService;
import org.ajeet.leave.LeaveService;
import org.ajeet.mail.MailService;
import org.ajeet.mbo.MboService;
import org.ajeet.onduty.OnDutyService;
import org.ajeet.overtime.OvertimeService;
import org.ajeet.payroll.PayrollService;
import org.ajeet.web.CurrentAccount;
import org.ajeet.web.Forbidden;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.function.LongPredicate;

/** GET /api/notifications: what's waiting on you in the role you're viewing as (the bell). */
@RestController
class NotificationController {

    private final AuthService auth;
    private final LeaveService leave;
    private final MboService mbo;
    private final PayrollService payroll;
    private final PunchFixService punchFixes;
    private final OvertimeService overtime;
    private final InventoryService inventory;
    private final ExpenseService expenses;
    private final MailService mail;
    private final OnDutyService onDuty;

    NotificationController(AuthService auth, LeaveService leave, MboService mbo, PayrollService payroll,
                           PunchFixService punchFixes, OvertimeService overtime, InventoryService inventory,
                           ExpenseService expenses, MailService mail, OnDutyService onDuty) {
        this.auth = auth;
        this.leave = leave;
        this.mbo = mbo;
        this.payroll = payroll;
        this.punchFixes = punchFixes;
        this.overtime = overtime;
        this.inventory = inventory;
        this.expenses = expenses;
        this.mail = mail;
        this.onDuty = onDuty;
    }

    /** One bell item. {@code as} is set only when the item belongs to another role than the one asked. */
    record Item(String kind, long id, String title, String detail, String tab, long at,
                @JsonInclude(JsonInclude.Include.NON_NULL) String as) {}

    record Notifications(int count, List<Item> items) {}

    @GetMapping("/api/notifications")
    Notifications notifications(@CurrentAccount AuthService.Account acct,
                                @RequestParam(required = false) String as) throws IOException {
        if (as == null || as.isBlank()) as = AuthService.EMPLOYEE;
        if (!AuthService.ROLES.contains(as) || !acct.has(as)) throw new Forbidden("you don't have the " + as + " role");
        List<Item> items = items(acct, as);
        return new Notifications(items.size(), items);
    }

    /**
     * Items waiting on this account, newest first. As a director: everything
     * they can decide; as a manager: their reportees'; as an employee: MBOs on
     * their turn plus their own requests (leave, punch fix, on field, overtime)
     * decided in the last 7 days, expenses paid to them and their decided
     * claims. In every role anyone gets their own item requests decided (approved
     * ones until they confirm), an accountant gets claims to pay, anyone gets
     * their newest unread messages, and an inventory in-charge gets pending
     * item requests (once the manager approved, where needed) and low stock in
     * every role. Each item
     * names the tab the dashboard should open.
     */
    private List<Item> items(AuthService.Account acct, String as) throws IOException {
        List<Item> out = new ArrayList<>();
        long me = acct.id();
        long weekAgo = System.currentTimeMillis() - 7L * 24 * 3600 * 1000;
        if (as.equals(AuthService.EMPLOYEE)) {
            for (MboService.MboThread t : mbo.forAccount(me))
                if (t.status().equals("open") && "employee".equals(t.waitingOn()))
                    out.add(item("mbo", t.id(), "Objective waiting on you", t.title(), "mbo", t.updatedAt()));
            for (LeaveService.LeaveRequest r : leave.forAccount(me))
                if (r.decidedAt() != null && r.decidedAt() > weekAgo && !r.status().equals("cancelled"))
                    out.add(item("leave-decided", r.id(), "Leave " + r.status(),
                            r.from() + (r.to().equals(r.from()) ? "" : " to " + r.to()) + " · by " + r.decidedBy(), "leave", r.decidedAt()));
            for (PunchFixService.PunchFix f : punchFixes.mine(me))
                if (f.decidedAt() != null && f.decidedAt() > weekAgo && !f.status().equals("cancelled"))
                    out.add(item("fix-decided", f.id(),
                            "Punch fix " + (f.status().equals("rejected") ? "declined" : f.status()),
                            f.day() + " · by " + f.decidedBy()
                                    + (f.decisionNote() == null || f.decisionNote().isBlank() ? "" : " - \"" + f.decisionNote() + "\""),
                            "log", f.decidedAt()));
            for (OnDutyService.OnDuty r : onDuty.mine(me))
                if (r.decidedAt() != null && r.decidedAt() > weekAgo && !r.status().equals("cancelled"))
                    out.add(item("onduty-decided", r.id(),
                            "On-field request " + (r.status().equals("rejected") ? "declined" : r.status()),
                            range(r.from(), r.to()) + " · " + r.place() + " · by " + r.decidedBy()
                                    + (r.note() == null || r.note().isBlank() ? "" : " - \"" + r.note() + "\""),
                            "log", r.decidedAt()));
            for (OvertimeService.Claim c : overtime.mine(me))
                if (c.selfRequested() && c.decidedAt() != null && c.decidedAt() > weekAgo && !c.status().equals("cancelled"))
                    out.add(item("overtime-decided", c.id(),
                            "Overtime " + (c.status().equals("rejected") ? "declined" : c.status()),
                            c.day() + " · " + days(c.days()) + " · by " + c.decidedBy()
                                    + (c.decisionNote() == null || c.decisionNote().isBlank() ? "" : " - \"" + c.decisionNote() + "\""),
                            "payslips", c.decidedAt()));
            for (ExpenseService.ExpenseRequest r : expenses.forReceiver(me))
                out.add(item("expense-receive", r.id(), "Expense paid - confirm you received it",
                        rupees(r.amount()) + " · " + r.type() + " · claimed by " + r.name(), "expenses", r.decidedAt()));
            for (ExpenseService.ExpenseRequest r : expenses.forAccount(me)) {
                if ("unpaid".equals(r.paidStatus())) {
                    if (r.decidedAt() > weekAgo)
                        out.add(item("expense-decided", r.id(), "Expense declined by accounts",
                                rupees(r.amount()) + " · " + r.type() + " · by " + r.accountsName()
                                        + (r.accountsNote().isBlank() ? "" : " - \"" + r.accountsNote() + "\""),
                                "expenses", r.decidedAt()));
                } else if (r.approvedAt() > weekAgo && !r.status().equals("pending"))
                    out.add(item("expense-decided", r.id(), r.status().equals("cancelled") ? "Expense declined" : "Expense approved",
                            rupees(r.amount()) + " · " + r.type() + " · by " + r.approverName()
                                    + (r.approvalNote() == null || r.approvalNote().isBlank() ? "" : " - \"" + r.approvalNote() + "\""),
                            "expenses", r.approvedAt()));
            }
        } else {
            boolean director = as.equals(AuthService.DIRECTOR);
            // a manager-view only covers their reportees, even for someone who is also a director
            Set<Long> team = new HashSet<>();
            if (!director) for (AuthService.TeamMember m : auth.team(me)) team.add(m.id());
            LongPredicate inScope = id -> id != me && (director || team.contains(id));
            for (LeaveService.LeaveRequest r : director ? leave.all() : leave.forTeam(me))
                if (r.status().equals("pending") && inScope.test(r.accountId()))
                    out.add(item("leave", r.id(), "Leave request · " + r.name(),
                            r.category() + " · " + r.from() + (r.to().equals(r.from()) ? "" : " to " + r.to()), "leave", r.appliedAt()));
            for (PunchFixService.PunchFix f : director ? punchFixes.all() : punchFixes.forTeam(me))
                if (f.status().equals("pending") && inScope.test(f.accountId()))
                    out.add(item("fix", f.id(), "Punch fix · " + f.name(), f.day() + " · " + f.in() + "-" + f.out(), "today", f.createdAt()));
            for (OnDutyService.OnDuty r : director ? onDuty.all() : onDuty.forTeam(me))
                if (r.status().equals("pending") && inScope.test(r.accountId()))
                    out.add(item("onduty", r.id(), "On-field request · " + r.name(),
                            range(r.from(), r.to()) + " · " + r.place(), "all", r.appliedAt()));
            for (OvertimeService.Claim c : director ? overtime.all() : overtime.forTeam(me))
                if (c.status().equals("pending") && inScope.test(c.accountId()))
                    out.add(item("overtime", c.id(), "Overtime claim · " + c.name(),
                            c.day() + " · " + c.first() + "-" + c.last() + " · " + days(c.days()), "payroll", c.createdAt()));
            for (PayrollService.Recommendation r : payroll.recommendations(acct))
                if (r.status().equals("pending") && inScope.test(r.accountId()))
                    out.add(item("recommendation", r.id(), "Payroll recommendation · " + r.name(),
                            "by " + r.recommendedBy() + " — set a salary to approve", "payroll", r.createdAt()));
            for (PayrollService.Salary s : payroll.salaries(acct))
                if (s.status().equals("pending") && inScope.test(s.accountId()))
                    out.add(item("salary", s.id(), "Salary proposal · " + s.name(), "proposed by " + s.createdBy(), "payroll", s.createdAt()));
            for (MboService.MboThread t : director ? mbo.allExcept(me) : mbo.forTeam(me))
                if (t.status().equals("open") && "manager".equals(t.waitingOn())
                        && (t.managerId() == null || t.managerId() == me))
                    out.add(item("mbo", t.id(), "Objective waiting on you · " + t.employeeName(), t.title(), "mbo", t.updatedAt()));
            for (InventoryService.Request r : inventory.all())
                if (r.status().equals("pending") && r.managerState().equals("waiting") && inScope.test(r.accountId()))
                    out.add(item("inventory-manager", r.id(), "Approve item request · " + r.name(),
                            r.quantity() + " × " + r.item(), "inventory", r.createdAt()));
            for (ExpenseService.ExpenseRequest r : director ? expenses.all() : expenses.forTeam(me))
                if (r.status().equals("pending") && inScope.test(r.accountId()))
                    out.add(item("expense", r.id(), "Expense claim · " + r.name(),
                            rupees(r.amount()) + " · " + r.type(), "expenses", r.createdAt()));
        }
        // your own item requests, in every role: each dashboard's Inventory tab has them
        for (InventoryService.Request r : inventory.mine(me)) {
            if (r.status().equals("approved"))
                out.add(item("inventory-approved", r.id(), "Item approved - confirm when you receive it",
                        r.quantity() + " × " + r.item() + " · by " + r.decidedBy(), "inventory", r.decidedAt()));
            else if (r.status().equals("rejected") && r.decidedAt() != null && r.decidedAt() > weekAgo)
                out.add(item("inventory-decided", r.id(), "Item request declined",
                        r.quantity() + " × " + r.item() + " · by " + r.decidedBy()
                                + (r.decisionNote().isBlank() ? "" : " - \"" + r.decisionNote() + "\""),
                        "inventory", r.decidedAt()));
        }
        // accountants pay approved claims (never their own), and unread mail reaches its recipient, in every role
        if (expenses.isAccountant(me))
            for (ExpenseService.ExpenseRequest r : expenses.toPay())
                if (r.accountId() != me && r.receiverId() != me)
                    out.add(item("expense-pay", r.id(), "Expense to pay · " + r.name(),
                            rupees(r.amount()) + " · " + r.type() + " · approved by " + r.approverName(), "expenses", r.approvedAt()));
        for (MailService.Message m : mail.unreadForBell(me))
            out.add(item("mail", m.id(), "Message from " + m.senderName() + ("to".equals(m.kind()) ? "" : " · " + m.kind()),
                    m.subject(), "mailbox", m.sentAt()));
        // an inventory in-charge decides requests from the Inventory tab of every dashboard
        if (inventory.isIncharge(me))
            for (InventoryService.Request r : inventory.all())
                if (r.status().equals("pending") && r.accountId() != me && !r.managerState().equals("waiting"))
                    out.add(item("inventory", r.id(), "Item request · " + r.name(),
                            r.quantity() + " × " + r.item(), "inventory", r.createdAt()));
        if (inventory.isIncharge(me))
            for (InventoryService.Item i : inventory.lowStock())
                out.add(item("inventory-low", i.id(), "Low stock · " + i.name(),
                        i.stock() + " left, minimum " + i.minStock() + (i.warehouse().isEmpty() ? "" : " · " + i.warehouse()),
                        "inventory", i.updatedAt()));
        // your own incomplete punches, in every role: a manager asks their own reporting manager,
        // so the item opens the employee Punch history where the fix is requested
        for (PunchFixService.MissingDay d : punchFixes.missingDays(me, acct.enrollNumber())) {
            LocalDate day = LocalDate.parse(d.day());
            String what = d.punches().size() == 1
                    ? "only one punch (" + d.punches().get(0) + ")"
                    : d.punches().size() + " punches, the last " + d.punches().get(d.punches().size() - 1);
            // NB: the server's time zone, as before (UTC in Docker); to be fixed after the move
            out.add(new Item("missed-punch", Long.parseLong(d.day().replace("-", "")), "You didn't punch properly",
                    day.format(DateTimeFormatter.ofPattern("EEE d MMM", Locale.ENGLISH))
                            + ": " + what + " - ask your manager for a fix", "log",
                    day.plusDays(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli(),
                    AuthService.EMPLOYEE));
        }
        out.sort(Comparator.comparingLong(Item::at).reversed());
        return out;
    }

    private static String range(String from, String to) {
        return from.equals(to) ? from : from + " to " + to;
    }

    private static String days(double d) {
        return (d == Math.floor(d) ? String.valueOf((long) d) : String.valueOf(d)) + " day overtime";
    }

    private static String rupees(BigDecimal amount) {
        return "Rs " + amount.stripTrailingZeros().toPlainString();
    }

    private static Item item(String kind, long id, String title, String detail, String tab, long at) {
        return new Item(kind, id, title, detail, tab, at, null);
    }
}

package org.ajeet.expense;

import org.ajeet.auth.AuthService;
import org.ajeet.web.CurrentAccount;
import org.ajeet.web.Guard;
import org.ajeet.web.JsonBody;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/expenses")
class ExpenseController {

    private final ExpenseService service;
    private final JsonBody json;

    ExpenseController(ExpenseService service, JsonBody json) {
        this.service = service;
        this.json = json;
    }

    // ----------------------------------------------------------------- reads

    /**
     * ?as=director|manager|employee: {expenses, accountant}: the claims for the dashboard being
     * viewed (see ExpenseService.visible) and whether you are one of the accountants.
     */
    @GetMapping
    Map<String, Object> list(@CurrentAccount AuthService.Account me, @RequestParam(required = false) String as) {
        return Map.of("expenses", service.visible(me, as), "accountant", service.isAccountant(me.id()));
    }

    /** Accountants: approved claims waiting to be paid. */
    @GetMapping("/accounts")
    Map<String, Object> toPay(@CurrentAccount AuthService.Account me) {
        return Map.of("expenses", service.toPay(me));
    }

    @GetMapping("/accountants")
    Map<String, List<ExpenseService.Accountant>> accountants(@CurrentAccount AuthService.Account me) {
        Guard.requireRole(me, AuthService.DIRECTOR);
        return Map.of("accountants", service.accountants());
    }

    @GetMapping("/receive-queue")
    Map<String, Object> receiveQueue(@CurrentAccount AuthService.Account me) {
        List<ExpenseService.ExpenseRequest> expenses = service.forReceiver(me.id());
        return Map.of("expenses", expenses);
    }

    @GetMapping("/{id:\\d+}")
    Map<String, Object> getById(@CurrentAccount AuthService.Account me, @PathVariable String id) {
        long expenseId = Long.parseLong(id);
        ExpenseService.ExpenseRequest expense = service.detail(me, expenseId);
        List<ExpenseService.Attachment> attachments = service.getAttachments(expenseId);
        return Map.of("expense", expense, "attachments", attachments);
    }

    @GetMapping("/{id:\\d+}/attachment/{attachmentId:\\d+}")
    ResponseEntity<byte[]> downloadAttachment(@CurrentAccount AuthService.Account me,
                                              @PathVariable String id, @PathVariable String attachmentId) {
        byte[] data = service.attachment(me, Long.parseLong(id), Long.parseLong(attachmentId));

        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.attachment().filename("receipt").build().toString())
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .body(data);
    }

    // ----------------------------------------------------------------- writes

    @PostMapping
    Map<String, Object> create(@CurrentAccount AuthService.Account me,
                               @RequestParam(required = false) String type,
                               @RequestParam(required = false) String remark,
                               @RequestParam(required = false) String amount,
                               @RequestParam(required = false) Long receiverId,
                               @RequestParam(required = false) MultipartFile attachment) throws IOException {
        BigDecimal amt = amount != null ? new BigDecimal(amount) : null;
        byte[] fileData = null;
        String fileName = null;
        if (attachment != null && !attachment.isEmpty()) {
            fileData = attachment.getBytes();
            fileName = attachment.getOriginalFilename();
        }

        ExpenseService.ExpenseInput input = new ExpenseService.ExpenseInput(type, remark, amt, receiverId, fileData, fileName);
        long id = service.submitClaim(me, input);
        return Map.of("id", id);
    }

    @PostMapping("/{id:\\d+}/approve")
    Map<String, String> approve(@PathVariable long id,
                                @RequestBody(required = false) byte[] body,
                                @CurrentAccount AuthService.Account me) {
        Guard.requireAnyRole(me, "director", "manager");
        String note = json.read(body).path("note").asString("");
        service.approve(me, id, note);
        return Map.of("status", "approved");
    }

    @PostMapping("/{id:\\d+}/reject")
    Map<String, String> reject(@PathVariable long id,
                               @RequestBody(required = false) byte[] body,
                               @CurrentAccount AuthService.Account me) {
        Guard.requireAnyRole(me, "director", "manager");
        String note = json.read(body).path("note").asString("");
        service.reject(me, id, note);
        return Map.of("status", "rejected");
    }

    /** Accountants: {status: paid | unpaid, note}; unpaid declines the claim and the note says why. */
    @PostMapping("/{id:\\d+}/mark-paid")
    Map<String, String> markPaid(@PathVariable long id,
                                 @RequestBody(required = false) byte[] body,
                                 @CurrentAccount AuthService.Account me) {
        var b = json.read(body);
        String status = b.path("status").asString("paid");
        service.markPaid(me, id, status, b.path("note").asString(""));
        return Map.of("status", status);
    }

    @PostMapping("/{id:\\d+}/confirm-receipt")
    Map<String, String> confirmReceipt(@PathVariable long id,
                                       @RequestBody(required = false) byte[] body,
                                       @CurrentAccount AuthService.Account me) {
        String status = json.read(body).path("status").asString("received");
        service.confirmReceipt(me, id, status);
        return Map.of("status", status);
    }

    // ------------------------------------------------------- the director

    /** Director: {accountId}. */
    @PostMapping("/accountants")
    ResponseEntity<Map<String, Boolean>> addAccountant(@CurrentAccount AuthService.Account me,
                                                       @RequestBody(required = false) byte[] body) {
        Guard.requireRole(me, AuthService.DIRECTOR);
        service.addAccountant(me, json.read(body).path("accountId").asLong(0));
        return ResponseEntity.status(201).body(Map.of("ok", true));
    }

    @DeleteMapping("/accountants/{id:\\d+}")
    Map<String, Boolean> removeAccountant(@CurrentAccount AuthService.Account me, @PathVariable String id) {
        Guard.requireRole(me, AuthService.DIRECTOR);
        service.removeAccountant(me, Long.parseLong(id));
        return Map.of("ok", true);
    }
}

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
    private final Guard guard;
    private final JsonBody json;

    ExpenseController(ExpenseService service, Guard guard, JsonBody json) {
        this.service = service;
        this.guard = guard;
        this.json = json;
    }

    // ----------------------------------------------------------------- reads

    @GetMapping
    Map<String, Object> list(@CurrentAccount AuthService.Account me) {
        List<ExpenseService.ExpenseRequest> expenses;
        if (me.roles().contains("director")) {
            expenses = service.all();
        } else if (me.roles().contains("manager")) {
            expenses = service.forTeam(me.id());
        } else {
            expenses = service.forAccount(me.id());
        }
        return Map.of("expenses", expenses);
    }

    @GetMapping("/accounts")
    Map<String, Object> forAccountsReview(@CurrentAccount AuthService.Account me) {
        guard.requireRole(me, "accounts");
        List<ExpenseService.ExpenseRequest> expenses = service.forAccountsReview();
        return Map.of("expenses", expenses);
    }

    @GetMapping("/receive-queue")
    Map<String, Object> receiveQueue(@CurrentAccount AuthService.Account me) {
        List<ExpenseService.ExpenseRequest> expenses = service.forReceiver(me.id());
        return Map.of("expenses", expenses);
    }

    @GetMapping("/{id}")
    Map<String, Object> getById(@PathVariable long id, @CurrentAccount AuthService.Account me) {
        ExpenseService.ExpenseRequest expense = service.getById(id);
        if (expense == null)
            throw new IllegalArgumentException("expense not found");
        List<ExpenseService.Attachment> attachments = service.getAttachments(id);
        return Map.of("expense", expense, "attachments", attachments);
    }

    @GetMapping("/{id}/attachment/{attachmentId}")
    ResponseEntity<byte[]> downloadAttachment(@PathVariable long id, @PathVariable long attachmentId,
                                              @CurrentAccount AuthService.Account me) {
        ExpenseService.ExpenseRequest expense = service.getById(id);
        if (expense == null)
            throw new IllegalArgumentException("expense not found");

        byte[] data = service.getAttachmentData(attachmentId);
        if (data == null)
            throw new IllegalArgumentException("attachment not found");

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

    @PostMapping("/{id}/approve")
    Map<String, String> approve(@PathVariable long id,
                                @RequestBody(required = false) byte[] body,
                                @CurrentAccount AuthService.Account me) {
        guard.requireAnyRole(me, "director", "manager");
        String note = json.read(body).path("note").asString("");
        service.approve(me, id, note);
        return Map.of("status", "approved");
    }

    @PostMapping("/{id}/reject")
    Map<String, String> reject(@PathVariable long id,
                               @RequestBody(required = false) byte[] body,
                               @CurrentAccount AuthService.Account me) {
        guard.requireAnyRole(me, "director", "manager");
        String note = json.read(body).path("note").asString("");
        service.reject(me, id, note);
        return Map.of("status", "rejected");
    }

    @PostMapping("/{id}/mark-paid")
    Map<String, String> markPaid(@PathVariable long id,
                                 @RequestBody(required = false) byte[] body,
                                 @CurrentAccount AuthService.Account me) {
        guard.requireRole(me, "accounts");
        String status = json.read(body).path("status").asString("paid");
        service.markPaid(me, id, status);
        return Map.of("status", status);
    }

    @PostMapping("/{id}/confirm-receipt")
    Map<String, String> confirmReceipt(@PathVariable long id,
                                       @RequestBody(required = false) byte[] body,
                                       @CurrentAccount AuthService.Account me) {
        String status = json.read(body).path("status").asString("received");
        service.confirmReceipt(me, id, status);
        return Map.of("status", status);
    }
}

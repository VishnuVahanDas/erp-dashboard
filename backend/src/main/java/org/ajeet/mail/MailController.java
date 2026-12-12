package org.ajeet.mail;

import org.ajeet.auth.AuthService;
import org.ajeet.web.CurrentAccount;
import org.ajeet.web.JsonBody;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** /api/mail: the mailbox. Everyone signed in; each person only reaches their own messages. */
@RestController
@RequestMapping("/api/mail")
class MailController {

    private final MailService service;
    private final JsonBody json;

    MailController(MailService service, JsonBody json) {
        this.service = service;
        this.json = json;
    }

    /** ?box=inbox (default) | sent: {messages (newest first), unread}. */
    @GetMapping
    Map<String, Object> list(@CurrentAccount AuthService.Account me, @RequestParam(required = false) String box) {
        return Map.of("messages", service.box(me, box), "unread", service.unread(me.id()));
    }

    @GetMapping("/unread")
    Map<String, Object> unread(@CurrentAccount AuthService.Account me) {
        return Map.of("unread", service.unread(me.id()));
    }

    /** The conversation of any message in it: {id, subject, messages (oldest first)}. */
    @GetMapping("/{id:\\d+}")
    MailService.Conversation conversation(@CurrentAccount AuthService.Account me, @PathVariable String id) {
        return service.conversation(me, Long.parseLong(id));
    }

    /** {to, cc, bcc: [account ids], subject, body, replyTo?} -> {id, threadId}. */
    @PostMapping
    MailService.Sent send(@CurrentAccount AuthService.Account me, @RequestBody(required = false) byte[] body) {
        JsonNode b = json.read(body);
        long replyTo = b.path("replyTo").asLong(0);
        return service.send(me, new MailService.Draft(ids(b, "to"), ids(b, "cc"), ids(b, "bcc"),
                b.path("subject").asString(""), b.path("body").asString(""), replyTo > 0 ? replyTo : null));
    }

    /** Marks what you received in the message's conversation as read: {read: how many were unread}. */
    @PostMapping("/{id:\\d+}/read")
    Map<String, Object> read(@CurrentAccount AuthService.Account me, @PathVariable String id) {
        return Map.of("read", service.markRead(me, Long.parseLong(id)));
    }

    /** A list of account ids; missing or null = none. */
    private static List<Long> ids(JsonNode b, String field) {
        JsonNode v = b.path(field);
        List<Long> out = new ArrayList<>();
        if (v.isMissingNode() || v.isNull()) return out;
        if (!v.isArray()) throw new IllegalArgumentException(field + " must be a list of people");
        for (JsonNode n : v) out.add(n.asLong(0));
        return out;
    }
}

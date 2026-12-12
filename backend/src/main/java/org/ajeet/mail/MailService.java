package org.ajeet.mail;

import org.ajeet.auth.AuthService;
import org.ajeet.web.Forbidden;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The mailbox: messages between people in the company, addressed by name (account ids, never
 * typed email addresses) as To, Cc or Bcc. Anyone signed in may write to any active person.
 *
 * A message is seen only by its sender and its recipients. To and Cc are shown to all of them;
 * Bcc only to the sender, and each Bcc recipient sees just themselves there. A reply belongs to
 * the conversation (thread) of the message it answers, and each person sees only the messages of
 * a conversation they sent or received. Messages are never edited or deleted.
 */
@Service
public class MailService {

    static final int SUBJECT_MAX = 200;
    static final int BODY_MAX = 10_000;
    static final int RECIPIENTS_MAX = 100;
    static final int PREVIEW = 200;      // characters of the body in a list
    static final int LIST_MAX = 500;     // newest messages per box
    static final int BELL_MAX = 20;      // newest unread messages in the bell

    public record Person(long id, String name) {}

    /**
     * One message as one person sees it. {@code kind}: how it reached them (to / cc / bcc), null
     * when they sent it; {@code unread} only for what they received. In a list {@code body} is the
     * first {@value #PREVIEW} characters.
     */
    public record Message(long id, long threadId, long senderId, String senderName, String subject, String body,
                          long sentAt, String kind, boolean unread,
                          List<Person> to, List<Person> cc, List<Person> bcc) {}

    public record Conversation(long id, String subject, List<Message> messages) {}

    public record Draft(List<Long> to, List<Long> cc, List<Long> bcc, String subject, String body, Long replyTo) {}

    public record Sent(long id, long threadId) {}

    /** The recipients of a draft, checked and each person once (To before Cc before Bcc). */
    record Addressed(List<Long> to, List<Long> cc, List<Long> bcc) {
        List<Long> all() {
            List<Long> out = new ArrayList<>(to);
            out.addAll(cc);
            out.addAll(bcc);
            return out;
        }
    }

    private final MailRepository repo;

    MailService(MailRepository repo) {
        this.repo = repo;
    }

    // ----------------------------------------------------------------- reads

    /** box = inbox (received) or sent; newest first. */
    public List<Message> box(AuthService.Account me, String box) {
        if (box == null || box.isBlank() || box.equals("inbox"))
            return view(me.id(), repo.inbox(me.id(), false, PREVIEW, LIST_MAX));
        if (box.equals("sent"))
            return view(me.id(), repo.sent(me.id(), PREVIEW, LIST_MAX));
        throw new IllegalArgumentException("box must be inbox or sent");
    }

    public int unread(long accountId) {
        return repo.unread(accountId);
    }

    /** The newest unread messages (the bell). */
    public List<Message> unreadForBell(long accountId) {
        return view(accountId, repo.inbox(accountId, true, PREVIEW, BELL_MAX));
    }

    /** The conversation a message belongs to: the messages of it this person sent or received. */
    public Conversation conversation(AuthService.Account me, long messageId) {
        MailRepository.Ref ref = require(messageId);
        List<Message> messages = view(me.id(), repo.thread(ref.threadId(), me.id()));
        if (messages.isEmpty()) throw new Forbidden("you're not part of this conversation");
        return new Conversation(ref.threadId(), ref.threadSubject(), messages);
    }

    // ---------------------------------------------------------------- writes

    @Transactional(rollbackFor = Exception.class)
    public Sent send(AuthService.Account me, Draft d) {
        Addressed rcpt = address(me.id(), d.to(), d.cc(), d.bcc());
        if (repo.activeCount(rcpt.all()) != rcpt.all().size())
            throw new IllegalArgumentException("one of the people you picked isn't active any more - remove them and send again");

        Long threadId = null;
        String subject = d.subject() == null ? "" : d.subject().strip();
        if (d.replyTo() != null) {
            MailRepository.Ref ref = repo.ref(d.replyTo());
            if (ref == null) throw new IllegalArgumentException("the message you're replying to doesn't exist");
            if (!repo.participant(ref.id(), me.id())) throw new Forbidden("you're not part of this conversation");
            threadId = ref.threadId();
            if (subject.isEmpty()) subject = replySubject(ref.threadSubject());
        }
        if (subject.isEmpty()) throw new IllegalArgumentException("subject is required");
        if (subject.length() > SUBJECT_MAX)
            throw new IllegalArgumentException("subject is too long (at most " + SUBJECT_MAX + " characters)");
        String body = d.body() == null ? "" : d.body().strip();
        if (body.isEmpty()) throw new IllegalArgumentException("write a message");
        if (body.length() > BODY_MAX)
            throw new IllegalArgumentException("message is too long (at most " + BODY_MAX + " characters)");

        long id = repo.insertMessage(threadId, me.id(), subject, body);
        for (long p : rcpt.to()) repo.insertRecipient(id, p, "to");
        for (long p : rcpt.cc()) repo.insertRecipient(id, p, "cc");
        for (long p : rcpt.bcc()) repo.insertRecipient(id, p, "bcc");
        return new Sent(id, threadId == null ? id : threadId);
    }

    /** Marks what this person received in the message's conversation as read. */
    @Transactional(rollbackFor = Exception.class)
    public int markRead(AuthService.Account me, long messageId) {
        return repo.markThreadRead(require(messageId).threadId(), me.id());
    }

    // ----------------------------------------------------------------- rules

    /**
     * Checks the recipients: at least one in To, nobody twice (the first field wins), not the
     * sender, at most {@value #RECIPIENTS_MAX} people.
     */
    static Addressed address(long sender, List<Long> to, List<Long> cc, List<Long> bcc) {
        Set<Long> seen = new HashSet<>();
        Addressed a = new Addressed(pick(sender, to, seen), pick(sender, cc, seen), pick(sender, bcc, seen));
        if (a.to().isEmpty()) throw new IllegalArgumentException("add at least one person in To");
        if (seen.size() > RECIPIENTS_MAX)
            throw new IllegalArgumentException("a message can go to at most " + RECIPIENTS_MAX + " people");
        return a;
    }

    private static List<Long> pick(long sender, List<Long> ids, Set<Long> seen) {
        List<Long> out = new ArrayList<>();
        for (Long id : ids == null ? List.<Long>of() : ids) {
            if (id == null || id <= 0) throw new IllegalArgumentException("pick people from the list");
            if (id == sender) throw new IllegalArgumentException("you can't send a message to yourself");
            if (seen.add(id)) out.add(id);
        }
        return out;
    }

    /** "Re: " + the conversation's subject, once. */
    static String replySubject(String subject) {
        String s = subject == null ? "" : subject.strip();
        String re = s.regionMatches(true, 0, "re:", 0, 3) ? s : "Re: " + s;
        return re.length() > SUBJECT_MAX ? re.substring(0, SUBJECT_MAX) : re;
    }

    /**
     * What {@code viewer} may see of each message's recipients: To and Cc always; Bcc in full
     * only when they sent it, else only themselves if they were Bcc'd.
     */
    static Message visible(long viewer, MailRepository.Row r, List<MailRepository.Recipient> recipients) {
        List<Person> to = new ArrayList<>(), cc = new ArrayList<>(), bcc = new ArrayList<>();
        boolean sender = r.senderId() == viewer;
        for (MailRepository.Recipient x : recipients) {
            Person p = new Person(x.accountId(), x.name());
            switch (x.kind()) {
                case "to" -> to.add(p);
                case "cc" -> cc.add(p);
                default -> { if (sender || x.accountId() == viewer) bcc.add(p); }
            }
        }
        return new Message(r.id(), r.threadId(), r.senderId(), r.senderName(), r.subject(), r.body(),
                r.sentAt(), sender ? null : r.kind(), !sender && r.unread(), to, cc, bcc);
    }

    private List<Message> view(long viewer, List<MailRepository.Row> rows) {
        if (rows.isEmpty()) return List.of();
        Map<Long, List<MailRepository.Recipient>> byMessage =
                repo.recipients(rows.stream().map(MailRepository.Row::id).toList());
        return rows.stream().map(r -> visible(viewer, r, byMessage.getOrDefault(r.id(), List.of()))).toList();
    }

    private MailRepository.Ref require(long messageId) {
        MailRepository.Ref ref = repo.ref(messageId);
        if (ref == null) throw new IllegalArgumentException("message not found");
        return ref;
    }
}

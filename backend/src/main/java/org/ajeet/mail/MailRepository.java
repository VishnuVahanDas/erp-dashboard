package org.ajeet.mail;

import org.springframework.context.annotation.DependsOn;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * SQL for the mailbox (tables mail_messages, mail_recipients). Creates its tables at startup,
 * after accounts (both reference them). Messages are never edited or deleted; the only update is
 * a recipient's read_at, and a new conversation's thread_id right after its first message.
 */
@Repository
@DependsOn("authRepository")
class MailRepository {

    /** One message as stored, seen by one person: kind / unread are theirs (null / false for their own). */
    record Row(long id, long threadId, long senderId, String senderName, String subject, String body,
               long sentAt, String kind, boolean unread) {}

    record Recipient(long accountId, String name, String kind) {}

    /** A message and the subject of the conversation it belongs to. */
    record Ref(long id, long threadId, String threadSubject) {}

    private final JdbcClient db;

    MailRepository(JdbcClient db) {
        this.db = db;
        db.sql("""
                CREATE TABLE IF NOT EXISTS mail_messages (
                    id          BIGSERIAL PRIMARY KEY,
                    thread_id   BIGINT REFERENCES mail_messages(id) ON DELETE CASCADE,
                    sender_id   BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                    subject     TEXT NOT NULL,
                    body        TEXT NOT NULL,
                    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
                )""").update();
        db.sql("CREATE INDEX IF NOT EXISTS mail_messages_thread ON mail_messages (thread_id)").update();
        db.sql("CREATE INDEX IF NOT EXISTS mail_messages_sender ON mail_messages (sender_id, created_at)").update();
        db.sql("""
                CREATE TABLE IF NOT EXISTS mail_recipients (
                    message_id  BIGINT NOT NULL REFERENCES mail_messages(id) ON DELETE CASCADE,
                    account_id  BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
                    kind        TEXT NOT NULL CHECK (kind IN ('to','cc','bcc')),
                    read_at     TIMESTAMPTZ,
                    PRIMARY KEY (message_id, account_id)
                )""").update();
        db.sql("CREATE INDEX IF NOT EXISTS mail_recipients_account ON mail_recipients (account_id, read_at)").update();
    }

    /** A person's name as the org chart shows it (never their full email). */
    private static String name(String a) {
        return "COALESCE(NULLIF(" + a + ".full_name,''), (SELECT NULLIF(u.name,'') FROM users u WHERE u.enroll_number = "
                + a + ".enroll_number), split_part(" + a + ".email, '@', 1))";
    }

    private static final String SENT_AT = "(EXTRACT(EPOCH FROM m.created_at) * 1000)::bigint";

    private static Row row(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Row(rs.getLong(1), rs.getLong(2), rs.getLong(3), rs.getString(4), rs.getString(5),
                rs.getString(6), rs.getLong(7), rs.getString(8), rs.getBoolean(9));
    }

    // ----------------------------------------------------------------- reads

    /** Messages this person received, newest first, the body cut to {@code preview} characters. */
    List<Row> inbox(long accountId, boolean unreadOnly, int preview, int limit) {
        return db.sql("SELECT m.id, m.thread_id, m.sender_id, " + name("s") + ", m.subject, LEFT(m.body, ?), "
                        + SENT_AT + ", r.kind, r.read_at IS NULL"
                        + " FROM mail_recipients r"
                        + " JOIN mail_messages m ON m.id = r.message_id"
                        + " JOIN accounts s ON s.id = m.sender_id"
                        + " WHERE r.account_id = ?" + (unreadOnly ? " AND r.read_at IS NULL" : "")
                        + " ORDER BY m.created_at DESC, m.id DESC LIMIT ?")
                .params(preview, accountId, limit)
                .query((rs, n) -> row(rs))
                .list();
    }

    /** Messages this person sent, newest first, the body cut to {@code preview} characters. */
    List<Row> sent(long accountId, int preview, int limit) {
        return db.sql("SELECT m.id, m.thread_id, m.sender_id, " + name("s") + ", m.subject, LEFT(m.body, ?), "
                        + SENT_AT + ", NULL, false"
                        + " FROM mail_messages m"
                        + " JOIN accounts s ON s.id = m.sender_id"
                        + " WHERE m.sender_id = ?"
                        + " ORDER BY m.created_at DESC, m.id DESC LIMIT ?")
                .params(preview, accountId, limit)
                .query((rs, n) -> row(rs))
                .list();
    }

    /** The messages of one conversation this person sent or received, oldest first, in full. */
    List<Row> thread(long threadId, long accountId) {
        return db.sql("SELECT m.id, m.thread_id, m.sender_id, " + name("s") + ", m.subject, m.body, "
                        + SENT_AT + ", r.kind, (r.account_id IS NOT NULL AND r.read_at IS NULL)"
                        + " FROM mail_messages m"
                        + " JOIN accounts s ON s.id = m.sender_id"
                        + " LEFT JOIN mail_recipients r ON r.message_id = m.id AND r.account_id = ?"
                        + " WHERE m.thread_id = ? AND (m.sender_id = ? OR r.account_id IS NOT NULL)"
                        + " ORDER BY m.created_at, m.id")
                .params(accountId, threadId, accountId)
                .query((rs, n) -> row(rs))
                .list();
    }

    /** message id -> everyone it went to (all kinds; the service hides Bcc), by name. */
    Map<Long, List<Recipient>> recipients(Collection<Long> messageIds) {
        Map<Long, List<Recipient>> out = new HashMap<>();
        if (messageIds.isEmpty()) return out;
        db.sql("SELECT r.message_id, r.account_id, " + name("a") + ", r.kind"
                        + " FROM mail_recipients r JOIN accounts a ON a.id = r.account_id"
                        + " WHERE r.message_id IN (:ids)"
                        + " ORDER BY r.message_id, 3, r.account_id")
                .param("ids", List.copyOf(messageIds))
                .query(rs -> {
                    out.computeIfAbsent(rs.getLong(1), k -> new ArrayList<>())
                            .add(new Recipient(rs.getLong(2), rs.getString(3), rs.getString(4)));
                });
        return out;
    }

    Ref ref(long messageId) {
        return db.sql("""
                        SELECT m.id, m.thread_id, t.subject
                        FROM mail_messages m JOIN mail_messages t ON t.id = m.thread_id
                        WHERE m.id = ?""")
                .params(messageId)
                .query((rs, n) -> new Ref(rs.getLong(1), rs.getLong(2), rs.getString(3)))
                .optional()
                .orElse(null);
    }

    /** Whether this person sent or received the message. */
    boolean participant(long messageId, long accountId) {
        return db.sql("""
                        SELECT EXISTS (SELECT 1 FROM mail_messages WHERE id = ? AND sender_id = ?)
                            OR EXISTS (SELECT 1 FROM mail_recipients WHERE message_id = ? AND account_id = ?)""")
                .params(messageId, accountId, messageId, accountId)
                .query(Boolean.class)
                .single();
    }

    int unread(long accountId) {
        return db.sql("SELECT count(*) FROM mail_recipients WHERE account_id = ? AND read_at IS NULL")
                .params(accountId)
                .query(Long.class)
                .single()
                .intValue();
    }

    /** How many of these ids are active accounts. */
    int activeCount(Collection<Long> accountIds) {
        if (accountIds.isEmpty()) return 0;
        return db.sql("SELECT count(*) FROM accounts WHERE status = 'active' AND id IN (:ids)")
                .param("ids", List.copyOf(accountIds))
                .query(Long.class)
                .single()
                .intValue();
    }

    // ----------------------------------------------------------------- writes

    /** A new message; without a thread it starts its own conversation (thread_id = its id). */
    long insertMessage(Long threadId, long senderId, String subject, String body) {
        long id = db.sql("""
                        INSERT INTO mail_messages (thread_id, sender_id, subject, body)
                        VALUES (?, ?, ?, ?) RETURNING id""")
                .params(threadId, senderId, subject, body)
                .query(Long.class)
                .single();
        if (threadId == null)
            db.sql("UPDATE mail_messages SET thread_id = id WHERE id = ?").params(id).update();
        return id;
    }

    void insertRecipient(long messageId, long accountId, String kind) {
        db.sql("INSERT INTO mail_recipients (message_id, account_id, kind) VALUES (?, ?, ?)")
                .params(messageId, accountId, kind)
                .update();
    }

    /** Marks everything this person received in the conversation as read; returns how many were unread. */
    int markThreadRead(long threadId, long accountId) {
        return db.sql("""
                        UPDATE mail_recipients r SET read_at = now()
                        FROM mail_messages m
                        WHERE m.id = r.message_id AND m.thread_id = ? AND r.account_id = ? AND r.read_at IS NULL""")
                .params(threadId, accountId)
                .update();
    }
}

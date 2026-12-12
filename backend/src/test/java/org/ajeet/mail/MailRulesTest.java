package org.ajeet.mail;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The mailbox rules in MailService: who a message goes to (address) and who sees whom among its
 * recipients (visible). Bcc must never show up for anyone but the sender and that Bcc recipient.
 */
class MailRulesTest {

    // people: 1 = sender, 2 = To, 3 = Cc, 4 and 5 = Bcc
    private static final MailRepository.Row SENT_BY_1 =
            new MailRepository.Row(10, 10, 1, "Asha", "Plan", "body", 0, "to", true);
    private static final List<MailRepository.Recipient> RECIPIENTS = List.of(
            new MailRepository.Recipient(2, "Ravi", "to"),
            new MailRepository.Recipient(3, "Meera", "cc"),
            new MailRepository.Recipient(4, "Kiran", "bcc"),
            new MailRepository.Recipient(5, "Dev", "bcc"));

    private static List<Long> ids(MailService.Message m, String kind) {
        List<MailService.Person> list = switch (kind) {
            case "to" -> m.to();
            case "cc" -> m.cc();
            default -> m.bcc();
        };
        return list.stream().map(MailService.Person::id).toList();
    }

    // ------------------------------------------------------------- visibility

    @Test
    void senderSeesEveryone() {
        MailService.Message m = MailService.visible(1, SENT_BY_1, RECIPIENTS);
        assertEquals(List.of(2L), ids(m, "to"));
        assertEquals(List.of(3L), ids(m, "cc"));
        assertEquals(List.of(4L, 5L), ids(m, "bcc"));
        assertNull(m.kind());
        assertFalse(m.unread()); // your own message is never unread
    }

    @Test
    void toAndCcNeverSeeBcc() {
        for (long viewer : new long[] {2, 3}) {
            MailService.Message m = MailService.visible(viewer, SENT_BY_1, RECIPIENTS);
            assertEquals(List.of(2L), ids(m, "to"));
            assertEquals(List.of(3L), ids(m, "cc"));
            assertTrue(m.bcc().isEmpty(), "viewer " + viewer + " must not see Bcc");
        }
    }

    @Test
    void bccRecipientSeesOnlyThemselves() {
        MailService.Message m = MailService.visible(4, SENT_BY_1, RECIPIENTS);
        assertEquals(List.of(4L), ids(m, "bcc"));
        assertEquals(List.of(2L), ids(m, "to"));
        assertEquals(List.of(3L), ids(m, "cc"));
    }

    // -------------------------------------------------------------- addressing

    @Test
    void eachPersonOnceFirstFieldWins() {
        MailService.Addressed a = MailService.address(1, List.of(2L, 3L, 2L), List.of(3L, 4L), List.of(4L, 5L, 2L));
        assertEquals(List.of(2L, 3L), a.to());
        assertEquals(List.of(4L), a.cc());
        assertEquals(List.of(5L), a.bcc());
    }

    @Test
    void needsSomeoneInTo() {
        assertThrows(IllegalArgumentException.class, () -> MailService.address(1, List.of(), List.of(2L), List.of()));
        assertThrows(IllegalArgumentException.class, () -> MailService.address(1, null, null, null));
    }

    @Test
    void notToYourselfNorUnknownIds() {
        assertThrows(IllegalArgumentException.class, () -> MailService.address(1, List.of(2L), List.of(), List.of(1L)));
        assertThrows(IllegalArgumentException.class, () -> MailService.address(1, List.of(0L), List.of(), List.of()));
    }

    @Test
    void atMostAHundredPeople() {
        List<Long> many = new ArrayList<>();
        for (long i = 2; i <= MailService.RECIPIENTS_MAX + 1; i++) many.add(i);
        assertEquals(MailService.RECIPIENTS_MAX, MailService.address(1, many, List.of(), List.of()).all().size());
        many.add(5_000L);
        assertThrows(IllegalArgumentException.class, () -> MailService.address(1, many, List.of(), List.of()));
    }

    @Test
    void replySubjectAddsReOnce() {
        assertEquals("Re: Plan", MailService.replySubject("Plan"));
        assertEquals("Re: Plan", MailService.replySubject("Re: Plan"));
        assertEquals("RE: Plan", MailService.replySubject("RE: Plan"));
    }
}

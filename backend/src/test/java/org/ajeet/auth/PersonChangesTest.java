package org.ajeet.auth;

import org.junit.jupiter.api.Test;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** What the activity log says about a person's edit (AuthService.changes): what changed, never the PAN itself. */
class PersonChangesTest {

    private static final AuthService.Account WAS = new AuthService.Account(7, "ravi@x.test", "Ravi", List.of("employee"),
            12, "active", "E-7", "Pilot");
    private static final List<AuthService.ReportingLine> MEERA = List.of(new AuthService.ReportingLine(2, "Meera", "Drones"));

    @Test
    void nothingChangedSaysNothing() {
        assertEquals("", AuthService.changes(WAS, "ravi@x.test", "Ravi", "E-7", false, "Pilot", 12,
                new LinkedHashSet<>(List.of("employee")), "active", MEERA, MEERA));
    }

    @Test
    void eachChangeIsNamedWithBeforeAndAfter() {
        String c = AuthService.changes(WAS, "ravi.k@x.test", "Ravi Kumar", "E-7", false, "Senior pilot", null,
                new LinkedHashSet<>(List.of("employee", "manager")), "disabled", MEERA, List.of());
        assertTrue(c.contains("disabled"), c);
        assertTrue(c.contains("roles employee → employee, manager"), c);
        assertTrue(c.contains("name Ravi → Ravi Kumar"), c);
        assertTrue(c.contains("email ravi@x.test → ravi.k@x.test"), c);
        assertTrue(c.contains("device user #12 → none"), c);
        assertTrue(c.contains("designation Pilot → Senior pilot"), c);
        assertTrue(c.contains("reports to Meera (Drones) → none"), c);
        assertFalse(c.contains("employee ID"), c);
    }

    @Test
    void aPanChangeNeverShowsTheNumber() {
        String c = AuthService.changes(WAS, "ravi@x.test", "Ravi", "E-7", true, "Pilot", 12,
                Set.of("employee"), "active", MEERA, MEERA);
        assertEquals("PAN changed", c);
    }
}

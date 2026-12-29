package org.ajeet.inventory;

import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;

import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * inventory/it-park.tsv is loaded at startup (InventoryRepository.seedItPark), so a bad row would stop the app
 * from starting: every row must fit the item rules in InventoryService.
 */
class ItParkSeedTest {

    @Test
    void everyRowIsAValidItem() throws Exception {
        List<String> rows = new ClassPathResource("inventory/it-park.tsv")
                .getContentAsString(StandardCharsets.UTF_8).lines().toList();
        assertFalse(rows.isEmpty());
        Set<String> names = new HashSet<>();
        for (String row : rows) {
            String[] f = row.split("\t", -1);
            assertEquals(6, f.length, row);
            assertTrue(!f[0].isBlank() && f[0].length() <= 120, row);
            assertTrue(names.add(f[0].toLowerCase()), "listed twice: " + f[0]);
            assertTrue(!f[1].isBlank() && f[1].length() <= 60 && f[2].length() <= 60 && f[3].length() <= 500, row);
            assertTrue(Integer.parseInt(f[4]) >= 0, row);
            assertTrue(f[5].equals("true") || f[5].equals("false"), row);
        }
    }
}

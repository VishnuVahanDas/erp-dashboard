package org.ajeet.orgchart;

import org.ajeet.auth.AuthService;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Reads accounts and reporting_lines (owned by auth); no tables of its own. */
@Repository
class OrgChartRepository {

    private final JdbcClient db;

    OrgChartRepository(JdbcClient db) {
        this.db = db;
    }

    record PersonRow(long id, String name, String employeeCode, String designation, List<String> roles) {}

    /** Active accounts by name; a person with no name shows the part of their email before the @. */
    List<PersonRow> activePeople() {
        return db.sql("""
                        SELECT a.id, COALESCE(NULLIF(a.full_name,''), u.name, split_part(a.email, '@', 1)),
                               a.employee_code, a.designation,
                               COALESCE((SELECT string_agg(r.role, ',') FROM account_roles r
                                         WHERE r.account_id = a.id), '')
                        FROM accounts a LEFT JOIN users u ON u.enroll_number = a.enroll_number
                        WHERE a.status = 'active'
                        ORDER BY 2, a.id""")
                .query((rs, n) -> {
                    Set<String> held = Set.of(rs.getString(5).split(","));
                    List<String> roles = AuthService.ROLES.stream().filter(held::contains).toList();
                    return new PersonRow(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), roles);
                })
                .list();
    }

    /** employee id -> their reporting lines, both ends active. */
    Map<Long, List<OrgChartService.OrgLine>> activeLines() {
        Map<Long, List<OrgChartService.OrgLine>> out = new LinkedHashMap<>();
        db.sql("""
                        SELECT l.employee_id, l.manager_id, l.project
                        FROM reporting_lines l
                        JOIN accounts e ON e.id = l.employee_id AND e.status = 'active'
                        JOIN accounts m ON m.id = l.manager_id AND m.status = 'active'
                        ORDER BY l.employee_id, l.manager_id, l.project""")
                .query(rs -> {
                    out.computeIfAbsent(rs.getLong(1), k -> new ArrayList<>())
                            .add(new OrgChartService.OrgLine(rs.getLong(2), rs.getString(3)));
                });
        return out;
    }
}

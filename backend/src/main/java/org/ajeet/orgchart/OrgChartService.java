package org.ajeet.orgchart;

import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Map;

/**
 * The org chart: every active person with their name, employee ID, designation, roles and who they
 * report to (one line per manager and project, so a person can sit under several managers).
 *
 * Everyone signed in may read it, so it carries only what a colleague may see: never email, PAN,
 * device link or salary. Disabled accounts and lines to or from them are left out; the frontend
 * builds the tree (and the directors' "no manager" list) from this flat list.
 */
@Service
public class OrgChartService {

    /** One reporting line upwards: reports to {@code managerId}, optionally for a project. */
    public record OrgLine(long managerId, String project) {}

    public record OrgPerson(long id, String name, String employeeCode, String designation,
                            List<String> roles, List<OrgLine> managers) {}

    private final OrgChartRepository repo;

    OrgChartService(OrgChartRepository repo) {
        this.repo = repo;
    }

    public List<OrgPerson> people() {
        Map<Long, List<OrgLine>> lines = repo.activeLines();
        return repo.activePeople().stream()
                .map(p -> new OrgPerson(p.id(), p.name(), p.employeeCode(), p.designation(), p.roles(),
                        lines.getOrDefault(p.id(), List.of())))
                .toList();
    }
}

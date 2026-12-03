package org.ajeet.orgchart;

import org.ajeet.auth.AuthService;
import org.ajeet.web.CurrentAccount;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/** /api/org-chart: the whole organisation, read-only, for everyone signed in. */
@RestController
@RequestMapping("/api/org-chart")
class OrgChartController {

    private final OrgChartService org;

    OrgChartController(OrgChartService org) {
        this.org = org;
    }

    record Chart(List<OrgChartService.OrgPerson> people) {}

    @GetMapping
    Chart chart(@CurrentAccount AuthService.Account me) {
        return new Chart(org.people());
    }
}

package org.ajeet.issue;

import org.ajeet.auth.AuthService;
import org.ajeet.web.CurrentAccount;
import org.ajeet.web.JsonBody;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/issues")
class IssueController {

    private final IssueService service;
    private final JsonBody json;

    IssueController(IssueService service, JsonBody json) {
        this.service = service;
        this.json = json;
    }

    // ----------------------------------------------------------------- reads

    @GetMapping
    Map<String, Object> list(@CurrentAccount AuthService.Account me) {
        List<IssueService.Issue> issues = service.listVisible(me);
        return Map.of("issues", issues);
    }

    @GetMapping("/{id}")
    Map<String, Object> getById(@PathVariable long id, @CurrentAccount AuthService.Account me) {
        IssueService.Issue issue = service.getById(id);
        if (issue == null)
            throw new IllegalArgumentException("issue not found");

        List<IssueService.Comment> comments = service.getComments(id);
        return Map.of("issue", issue, "comments", comments);
    }

    // ----------------------------------------------------------------- writes

    @PostMapping
    Map<String, Object> create(@CurrentAccount AuthService.Account me,
                               @RequestBody(required = false) byte[] body) {
        var b = this.json.read(body);
        String subject = b.path("subject").asString(null);
        String against = b.path("against").asString(null);
        String description = b.path("description").asString("");
        Long assignedTo = b.path("assignedTo").asLong(0);

        IssueService.IssueInput input = new IssueService.IssueInput(
                subject, against, description, assignedTo > 0 ? assignedTo : null);

        long id = service.createIssue(me, input);
        return Map.of("id", id);
    }

    @PostMapping("/{id}/status")
    Map<String, String> updateStatus(@PathVariable long id,
                                      @RequestBody(required = false) byte[] body,
                                      @CurrentAccount AuthService.Account me) {
        var b = this.json.read(body);
        String status = b.path("status").asString("hold");
        String comment = b.path("comment").asString("");

        service.updateStatus(me, id, status, comment);
        return Map.of("status", status);
    }

    @PostMapping("/{id}/resolve")
    Map<String, String> resolve(@PathVariable long id,
                                @CurrentAccount AuthService.Account me) {
        service.resolve(me, id);
        return Map.of("status", "resolved");
    }
}

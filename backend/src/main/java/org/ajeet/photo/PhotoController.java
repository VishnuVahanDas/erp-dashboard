package org.ajeet.photo;

import org.ajeet.auth.AuthService;
import org.ajeet.web.CurrentAccount;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.util.Map;

@RestController
@RequestMapping("/api/photos")
class PhotoController {

    private final PhotoService service;

    PhotoController(PhotoService service) {
        this.service = service;
    }

    // ----------------------------------------------------------------- reads

    /**
     * GET /api/photos/{accountId}: retrieve a photo by account ID, for anyone signed in.
     * Returns the binary image data with appropriate content type. Cached privately: the
     * browser keeps it, shared caches must not (the photo is not public).
     */
    @GetMapping("/{id:\\d+}")
    ResponseEntity<byte[]> getPhoto(@CurrentAccount AuthService.Account me, @PathVariable String id) {
        long accountId = Long.parseLong(id);
        var photo = service.getPhoto(accountId);
        if (photo.isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok()
                .contentType(MediaType.IMAGE_JPEG)
                .header(HttpHeaders.CACHE_CONTROL, "private, max-age=86400")
                .body(photo.get());
    }

    // ----------------------------------------------------------------- writes

    /**
     * POST /api/photos: upload a photo for the current user.
     * Expects multipart form with 'photo' field containing the image.
     */
    @PostMapping
    Map<String, String> uploadPhoto(@CurrentAccount AuthService.Account me,
                                    @RequestParam(required = false) MultipartFile photo) throws IOException {
        if (photo == null || photo.isEmpty()) {
            throw new IllegalArgumentException("Photo file is required");
        }
        byte[] fileData = photo.getBytes();
        String fileName = photo.getOriginalFilename();
        service.uploadPhoto(me, fileData, fileName);
        return Map.of("status", "uploaded");
    }

    /**
     * DELETE /api/photos/{accountId}: remove a photo.
     * The account owner or a director can remove it.
     */
    @DeleteMapping("/{id:\\d+}")
    Map<String, String> removePhoto(@CurrentAccount AuthService.Account me,
                                    @PathVariable String id) {
        long accountId = Long.parseLong(id);
        service.removePhoto(me, accountId);
        return Map.of("status", "removed");
    }
}

package org.ajeet.photo;

import org.ajeet.auth.AuthService;
import org.ajeet.web.Forbidden;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Optional;

/**
 * Photo upload, retrieval and deletion. Upload size checked before storing (100 KB max).
 * Employees can upload/remove their own photo. Directors can remove any photo.
 * Any logged-in user can view a photo.
 */
@Service
public class PhotoService {

    private static final int MAX_SIZE_KB = 150;
    private static final int MAX_SIZE_BYTES = MAX_SIZE_KB * 1024;

    private final PhotoRepository repo;

    PhotoService(PhotoRepository repo) {
        this.repo = repo;
    }

    // ---------------------------------------------------------------- reads

    public Optional<byte[]> getPhoto(long accountId) {
        return repo.getPhoto(accountId);
    }

    // ---------------------------------------------------------------- writes

    @Transactional(rollbackFor = Exception.class)
    public void uploadPhoto(AuthService.Account me, byte[] fileData, String fileName) {
        if (fileData.length > MAX_SIZE_BYTES) {
            throw new IllegalArgumentException("Photo must be under " + MAX_SIZE_KB + " KB");
        }
        repo.savePhoto(me.id(), fileData, fileName);
    }

    @Transactional(rollbackFor = Exception.class)
    public void removePhoto(AuthService.Account me, long accountId) {
        if (me.id() != accountId && !me.roles().contains(AuthService.DIRECTOR)) {
            throw new Forbidden("Only the account owner or a director can remove a photo");
        }
        repo.deletePhoto(accountId);
    }
}

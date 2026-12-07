package org.ajeet.photo;

import org.springframework.context.annotation.DependsOn;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.util.Optional;

/**
 * SQL for employee photos (table account_photos). Creates its table at startup; after accounts
 * (references them). Stores one photo per account as BYTEA.
 */
@Repository
@DependsOn("authRepository")
class PhotoRepository {

    private final JdbcClient db;

    PhotoRepository(JdbcClient db) {
        this.db = db;
        db.sql("""
                CREATE TABLE IF NOT EXISTS account_photos (
                    account_id BIGINT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
                    file_data  BYTEA NOT NULL,
                    file_name  TEXT NOT NULL,
                    uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()
                )""").update();
    }

    // ---------------------------------------------------------------- reads

    Optional<byte[]> getPhoto(long accountId) {
        return db.sql("SELECT file_data FROM account_photos WHERE account_id = ?")
                .params(accountId).query(byte[].class).optional();
    }

    // ---------------------------------------------------------------- writes

    void savePhoto(long accountId, byte[] fileData, String fileName) {
        db.sql("""
                INSERT INTO account_photos (account_id, file_data, file_name)
                VALUES (?, ?, ?)
                ON CONFLICT (account_id) DO UPDATE SET file_data = ?, file_name = ?, uploaded_at = now()""")
                .params(accountId, fileData, fileName, fileData, fileName).update();
    }

    void deletePhoto(long accountId) {
        db.sql("DELETE FROM account_photos WHERE account_id = ?")
                .params(accountId).update();
    }
}

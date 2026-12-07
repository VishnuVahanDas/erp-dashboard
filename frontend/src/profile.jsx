import { useState } from 'react';
import { Avatar } from './ui.jsx';

function PhotoUpload({ me, onUpload }) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(null);

  const handleFileSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 100 * 1024) {
      setError('Photo must be under 100 KB');
      return;
    }

    setUploading(true);
    setError(null);

    const formData = new FormData();
    formData.append('photo', file);

    try {
      const res = await fetch('/api/photos', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${me.token}` },
        body: formData,
      });
      if (!res.ok) throw new Error('Upload failed');
      onUpload?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setUploading(false);
    }
  };

  const handleRemove = async () => {
    if (!confirm('Remove your photo?')) return;

    setUploading(true);
    setError(null);

    try {
      const res = await fetch(`/api/photos/${me.id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${me.token}` },
      });
      if (!res.ok) throw new Error('Remove failed');
      onUpload?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Your profile photo</h3>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '16px' }}>
        <Avatar label={me.name || me.email} accountId={me.id} />
        <div style={{ flex: 1 }}>
          <input
            type="file"
            accept="image/*"
            onChange={handleFileSelect}
            disabled={uploading}
            style={{ cursor: 'pointer' }}
          />
          <small style={{ display: 'block', marginTop: '4px', color: 'var(--muted)' }}>
            JPG or PNG, under 100 KB
          </small>
          {error && <small style={{ display: 'block', marginTop: '4px', color: 'var(--red)' }}>{error}</small>}
        </div>
      </div>

      <button onClick={handleRemove} disabled={uploading} style={{ marginTop: '8px' }}>
        Remove photo
      </button>
    </section>
  );
}

export { PhotoUpload };

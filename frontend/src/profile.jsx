import { useEffect, useRef, useState } from 'react';
import { Avatar, Icon } from './ui.jsx';

function PhotoUpload({ me, onUpload }) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(null);

  const handleFileSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 150 * 1024) {
      setError('Photo must be under 150 KB');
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
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Upload failed (${res.status})`);
      }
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
            JPG or PNG, under 150 KB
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

const menuItem = {
  display: 'flex', alignItems: 'center', gap: '8px', width: '100%', textAlign: 'left',
  fontSize: '13px', color: 'var(--text)', background: 'none', border: 'none', cursor: 'pointer', padding: '6px 0',
};

/** Profile menu for top-right corner: your photo (upload / remove), change password and sign out. */
export function ProfileMenu({ me, onPhotoChange, onPassword, onLogout }) {
  const [open, setOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(null);
  const fileInputRef = useRef(null);
  const box = useRef(null);

  // Like the notifications bell: a tap / click anywhere outside the menu, or Escape, closes it.
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); window.removeEventListener('keydown', esc); };
  }, [open]);

  const handleFileSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 150 * 1024) {
      setError('Photo must be under 150 KB');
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
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Upload failed (${res.status})`);
      }
      onPhotoChange?.();
      setOpen(false);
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
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || `Remove failed (${res.status})`);
      }
      onPhotoChange?.();
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="profile-menu" ref={box} style={{ position: 'relative' }}>
      <button
        className="profile-btn"
        onClick={() => setOpen(!open)}
        title="Your profile"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={uploading}
        style={{
          background: 'none',
          border: 'none',
          cursor: 'pointer',
          padding: '4px',
          borderRadius: '12px',
          display: 'flex',
          alignItems: 'center',
        }}
      >
        <Avatar label={me.name || me.email} accountId={me.id} />
      </button>

      {open && (
        <div
          className="profile-dropdown"
          style={{
            position: 'absolute',
            top: '100%',
            right: 0,
            marginTop: '8px',
            background: 'var(--panel)',
            border: '1px solid var(--line)',
            borderRadius: '12px',
            padding: '12px',
            minWidth: '220px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
            zIndex: 100,
          }}
        >
          <div style={{ marginBottom: '12px', textAlign: 'center' }}>
            <Avatar label={me.name || me.email} accountId={me.id} />
            <div style={{ marginTop: '8px', fontSize: '13px' }}>
              <b>{me.name || me.email.split('@')[0]}</b>
              <div style={{ color: 'var(--muted)', fontSize: '12px' }}>{me.email}</div>
            </div>
          </div>

          <div style={{ marginBottom: '12px', borderTop: '1px solid var(--line)', paddingTop: '12px' }}>
            <label style={{ display: 'block', marginBottom: '8px', cursor: 'pointer', fontSize: '13px' }}>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileSelect}
                disabled={uploading}
                style={{ display: 'none' }}
              />
              <span style={{ color: uploading ? 'var(--muted)' : 'var(--accent)' }}>
                {uploading ? 'Uploading...' : '📸 Change photo'}
              </span>
            </label>
            <button
              onClick={handleRemove}
              disabled={uploading}
              style={{
                display: 'block',
                width: '100%',
                textAlign: 'left',
                fontSize: '13px',
                color: 'var(--red)',
                background: 'none',
                border: 'none',
                cursor: uploading ? 'default' : 'pointer',
                padding: '4px 0',
              }}
            >
              🗑️ Remove photo
            </button>
          </div>

          {error && (
            <div style={{ fontSize: '12px', color: 'var(--red)', marginTop: '8px', borderTop: '1px solid var(--line)', paddingTop: '8px' }}>
              {error}
            </div>
          )}

          <small style={{ display: 'block', color: 'var(--muted)', fontSize: '11px', marginTop: '8px' }}>
            JPG or PNG, under 150 KB
          </small>

          <div style={{ marginTop: '12px', borderTop: '1px solid var(--line)', paddingTop: '8px' }}>
            <button type="button" style={menuItem} onClick={() => { setOpen(false); onPassword?.(); }}>
              <Icon name="key" size={16} />Change password
            </button>
            <button type="button" style={{ ...menuItem, color: 'var(--red)' }} onClick={() => { setOpen(false); onLogout?.(); }}>
              <Icon name="logout" size={16} />Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export { PhotoUpload };

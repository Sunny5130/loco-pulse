import { useRef, useState } from 'react';
import { api, setToken } from '../api';
import Avatar from './Avatar';
import {
  Camera,
  Loader2,
  Trash2,
  BadgeCheck,
  Building2,
  Eye,
  EyeOff,
  IdCard,
  KeyRound,
  Mail,
  MapPin,
  ShieldCheck,
  Train,
  User as UserIcon,
  Wrench,
} from 'lucide-react';

export default function ProfilePanel({ user, config, fleetCount = 0, onOpenFleet, onUserUpdated }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState(null); // { type, text }

  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoMsg, setPhotoMsg] = useState(null);
  const photoInputRef = useRef(null);

  const AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
  const AVATAR_MAX = 4 * 1024 * 1024;

  async function handlePhotoPick(e) {
    const file = e.target.files?.[0];
    if (photoInputRef.current) photoInputRef.current.value = '';
    if (!file) return;

    setPhotoMsg(null);
    if (!AVATAR_TYPES.includes(file.type)) {
      setPhotoMsg({ type: 'error', text: 'Please choose a PNG, JPEG or WebP image.' });
      return;
    }
    if (file.size > AVATAR_MAX) {
      setPhotoMsg({ type: 'error', text: 'Image must be 4 MB or smaller.' });
      return;
    }

    setPhotoBusy(true);
    try {
      const dataBase64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const r = String(reader.result || '');
          const comma = r.indexOf(',');
          resolve(comma >= 0 ? r.slice(comma + 1) : r);
        };
        reader.onerror = () => reject(new Error('Could not read the image.'));
        reader.readAsDataURL(file);
      });

      const data = await api.uploadAvatar({
        filename: file.name,
        mimeType: file.type,
        dataBase64,
      });
      onUserUpdated?.(data.user);
      setPhotoMsg({ type: 'success', text: 'Profile photo updated.' });
    } catch (err) {
      setPhotoMsg({ type: 'error', text: err.message });
    } finally {
      setPhotoBusy(false);
    }
  }

  async function handlePhotoRemove() {
    setPhotoMsg(null);
    setPhotoBusy(true);
    try {
      const data = await api.removeAvatar();
      onUserUpdated?.(data.user);
      setPhotoMsg({ type: 'success', text: 'Profile photo removed.' });
    } catch (err) {
      setPhotoMsg({ type: 'error', text: err.message });
    } finally {
      setPhotoBusy(false);
    }
  }

  const roleLabel = config?.roleLabels?.[user.role] || user.role;
  const specialtyLabel = user.specialty
    ? config?.specialtyLabels?.[user.specialty] || user.specialty
    : null;

  async function handleChangePassword(e) {
    e.preventDefault();
    setPasswordMsg(null);

    if (!currentPassword || !newPassword) {
      setPasswordMsg({ type: 'error', text: 'Please fill in all password fields.' });
      return;
    }
    if (newPassword.length < 6) {
      setPasswordMsg({ type: 'error', text: 'New password must be at least 6 characters.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMsg({ type: 'error', text: 'New password and confirmation do not match.' });
      return;
    }
    if (currentPassword === newPassword) {
      setPasswordMsg({
        type: 'error',
        text: 'New password must be different from your current password.',
      });
      return;
    }

    setSavingPassword(true);
    try {
      const data = await api.changePassword({
        currentPassword,
        newPassword,
        confirmPassword,
      });
      // Backend issues a fresh token so the session survives the password change
      if (data.token) setToken(data.token);
      if (data.user) onUserUpdated?.(data.user);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMsg({
        type: 'success',
        text: 'Password changed successfully. Use your new password at next login.',
      });
    } catch (err) {
      setPasswordMsg({ type: 'error', text: err.message });
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Hero */}
      <div className={`role-hero role-${user.role} animate-in`}>
        <div className="profile-hero-main">
          <div className="profile-photo-block">
            <Avatar
              userId={user.id}
              name={user.name}
              hasAvatar={user.hasAvatar}
              version={user.avatarVersion}
              size={92}
              className="profile-photo-avatar"
            />
            <button
              type="button"
              className="profile-photo-edit"
              onClick={() => photoInputRef.current?.click()}
              disabled={photoBusy}
              title={user.hasAvatar ? 'Change profile photo' : 'Upload profile photo'}
              aria-label={user.hasAvatar ? 'Change profile photo' : 'Upload profile photo'}
            >
              {photoBusy ? <Loader2 size={15} className="spin" /> : <Camera size={15} />}
            </button>
            <input
              ref={photoInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handlePhotoPick}
              style={{ display: 'none' }}
            />
          </div>

          <div>
            <div
              style={{
                fontSize: '0.74rem',
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                opacity: 0.85,
              }}
            >
              {roleLabel}
            </div>
            <h2 style={{ margin: '4px 0 4px', fontSize: '1.45rem' }}>{user.name}</h2>

            <div className="profile-photo-actions">
              <button
                type="button"
                className="role-hero-link"
                onClick={() => photoInputRef.current?.click()}
                disabled={photoBusy}
              >
                <Camera size={13} /> {user.hasAvatar ? 'Change Photo' : 'Upload Photo'}
              </button>
              {user.hasAvatar && (
                <button
                  type="button"
                  className="role-hero-link"
                  onClick={handlePhotoRemove}
                  disabled={photoBusy}
                >
                  <Trash2 size={13} /> Remove
                </button>
              )}
            </div>

            {photoMsg && (
              <div className={`profile-photo-msg ${photoMsg.type}`}>{photoMsg.text}</div>
            )}
          </div>
        </div>
      </div>

      {/* Read-only identity & posting card */}
      <div className="card animate-in stagger-1">
        <div className="profile-fact-grid">
          <div className="profile-fact">
            <div className="profile-fact-label">
              <UserIcon size={13} /> Full Name
            </div>
            <div className="profile-fact-value">{user.name}</div>
          </div>

          <div className="profile-fact">
            <div className="profile-fact-label">
              <IdCard size={13} /> Employee ID
            </div>
            <div className="profile-fact-value mono">{user.employeeId || '— Not assigned —'}</div>
          </div>

          <div className="profile-fact">
            <div className="profile-fact-label">
              <Mail size={13} /> Email / Login ID
            </div>
            <div className="profile-fact-value mono">{user.email}</div>
          </div>

          <div className="profile-fact">
            <div className="profile-fact-label">
              <BadgeCheck size={13} /> Role
            </div>
            <div className="profile-fact-value">{roleLabel}</div>
          </div>

          {user.state && (
            <div className="profile-fact">
              <div className="profile-fact-label">
                <MapPin size={13} /> Zone / State
              </div>
              <div className="profile-fact-value">
                {user.state} {user.zoneCode ? `(${user.zoneCode})` : ''}
              </div>
            </div>
          )}

          {user.depot && (
            <div className="profile-fact">
              <div className="profile-fact-label">
                <Building2 size={13} /> Workshop Depot
              </div>
              <div className="profile-fact-value">{user.depot}</div>
            </div>
          )}

          {specialtyLabel && (
            <div className="profile-fact">
              <div className="profile-fact-label">
                <Wrench size={13} /> Subsystem Specialty
              </div>
              <div className="profile-fact-value">{specialtyLabel}</div>
            </div>
          )}

          {user.createdAt && (
            <div className="profile-fact">
              <div className="profile-fact-label">
                <ShieldCheck size={13} /> Account Created
              </div>
              <div className="profile-fact-value">
                {new Date(user.createdAt).toLocaleDateString()}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Fleet console shortcut — the Board reaches it from here, not the nav bar */}
      {onOpenFleet && (
        <div className="card animate-in stagger-2">
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <div>
              <h3
                style={{
                  margin: '0 0 4px',
                  fontSize: '1.02rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  color: 'var(--navy)',
                }}
              >
                <Train size={19} /> All Fleet
              </h3>
              <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
                Open the All-India live train health check console with every monitored locomotive.
              </div>
            </div>

            <button type="button" className="btn btn-primary" onClick={onOpenFleet}>
              <Train size={15} /> All Fleet ({fleetCount})
            </button>
          </div>
        </div>
      )}

      {/* Change password — the only self-service action */}
      <form className="card animate-in stagger-3 profile-password-card" onSubmit={handleChangePassword}>
        <h3
          style={{
            margin: '0 0 4px',
            fontSize: '1.02rem',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <KeyRound size={19} /> Change Password
        </h3>
        <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginBottom: 14 }}>
          Confirm your current password, then set a new one of at least 6 characters.
        </div>

        {passwordMsg && (
          <div className={`alert-banner alert-${passwordMsg.type === 'error' ? 'error' : 'success'}`}>
            {passwordMsg.text}
          </div>
        )}

        <div className="form-group">
          <label htmlFor="pw-current">Current Password</label>
          <input
            id="pw-current"
            className="form-control"
            type={showPasswords ? 'text' : 'password'}
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Enter current password"
            autoComplete="current-password"
          />
        </div>

        <div className="form-group">
          <label htmlFor="pw-new">New Password</label>
          <input
            id="pw-new"
            className="form-control"
            type={showPasswords ? 'text' : 'password'}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="At least 6 characters"
            autoComplete="new-password"
          />
        </div>

        <div className="form-group">
          <label htmlFor="pw-confirm">Confirm New Password</label>
          <input
            id="pw-confirm"
            className="form-control"
            type={showPasswords ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter new password"
            autoComplete="new-password"
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button type="submit" className="btn btn-primary" disabled={savingPassword}>
            <KeyRound size={15} /> {savingPassword ? 'Updating...' : 'Update Password'}
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => setShowPasswords((v) => !v)}
          >
            {showPasswords ? <EyeOff size={14} /> : <Eye size={14} />}
            {showPasswords ? 'Hide' : 'Show'}
          </button>
        </div>
      </form>
    </div>
  );
}

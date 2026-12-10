import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { Camera, Trash2, Upload, X } from "lucide-react";
import type { Me } from "@/lib/types";
import { AvatarBadge } from "@/components/matchqa/AvatarBadge";
import {
  AVATAR_ACCEPT_STRING,
  clearMyProfileAvatar,
  prepareAvatarDataUrl,
  saveMyProfileAvatarDataUrl,
  useUserAvatar,
} from "@/lib/avatars";

export function ProfileAvatarModal({
  me,
  onClose,
  onSaved,
}: {
  me: Me;
  onClose: () => void;
  onSaved?: (message: string) => void;
}) {
  const savedAvatar = useUserAvatar(me.id);
  const [previewUrl, setPreviewUrl] = useState<string | null>(savedAvatar);
  const [dirty, setDirty] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [loadingFile, setLoadingFile] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = loadingFile || saving;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const selectFile = async (file: File | undefined) => {
    if (!file || busy) return;
    setError(null);
    setLoadingFile(true);
    try {
      const prepared = await prepareAvatarDataUrl(file);
      setPreviewUrl(prepared);
      setDirty(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load that image.");
    } finally {
      setLoadingFile(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    void selectFile(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    void selectFile(file);
  };

  const handleSave = async () => {
    if (busy || !dirty || !previewUrl) return;
    setError(null);
    setSaving(true);
    try {
      await saveMyProfileAvatarDataUrl(previewUrl);
      onSaved?.("Profile picture updated.");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save profile picture.");
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async () => {
    if (busy) return;
    setError(null);
    if (!savedAvatar) {
      setPreviewUrl(null);
      setDirty(false);
      return;
    }
    setSaving(true);
    try {
      await clearMyProfileAvatar();
      onSaved?.("Profile picture removed.");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove profile picture.");
    } finally {
      setSaving(false);
    }
  };

  const displayName = me.name || me.username;

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="modal profile-avatar-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-avatar-title"
      >
        <div className="profile-avatar-head">
          <h2 id="profile-avatar-title">Profile picture</h2>
          <button
            type="button"
            className="profile-avatar-close"
            onClick={onClose}
            disabled={busy}
            aria-label="Close profile picture dialog"
          >
            <X size={16} />
          </button>
        </div>

        <div className="profile-avatar-preview-row">
          <div className="profile-avatar-large-wrap">
            <AvatarBadge
              userId={me.id}
              name={displayName}
              srcOverride={previewUrl}
              className="profile-avatar-large"
              decorative={false}
            />
            <span className="profile-avatar-cam-badge" aria-hidden="true">
              <Camera size={14} />
            </span>
          </div>
          <div className="profile-avatar-user-meta">
            <div className="profile-avatar-user-name">{displayName}</div>
            <div className="profile-avatar-user-sub">@{me.username}</div>
          </div>
        </div>

        <div
          className={`profile-avatar-dropzone ${dragActive ? "is-drag" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
        >
          <input
            ref={inputRef}
            id="profile-avatar-file"
            type="file"
            accept={AVATAR_ACCEPT_STRING}
            className="sr-only"
            onChange={handleFileChange}
            disabled={busy}
          />
          <Upload size={20} className="profile-avatar-drop-ic" aria-hidden="true" />
          <div className="profile-avatar-drop-title">
            Drop an image here or{" "}
            <button
              type="button"
              className="profile-avatar-browse-btn"
              onClick={() => inputRef.current?.click()}
              disabled={busy}
            >
              choose a file
            </button>
          </div>
          <div className="profile-avatar-drop-hint">PNG, JPG, WebP, or GIF · up to 1 MB</div>
        </div>

        {error && (
          <div className="error-box" role="alert" style={{ marginTop: 12, marginBottom: 0 }}>
            {error}
          </div>
        )}

        <div className="modal-actions profile-avatar-actions">
          {(savedAvatar || previewUrl) && (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => void handleRemove()}
              disabled={busy}
              style={{ marginRight: "auto" }}
            >
              <Trash2 size={14} /> Remove picture
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleSave()}
            disabled={busy || !dirty || !previewUrl}
          >
            {saving ? (
              <>
                <span className="spin" /> Saving…
              </>
            ) : (
              "Save picture"
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

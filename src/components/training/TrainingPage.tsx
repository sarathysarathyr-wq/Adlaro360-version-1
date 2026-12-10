import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  File,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Music,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Video,
  X,
  AlertCircle,
} from "lucide-react";
import { useShell } from "@/components/matchqa/shell-context";
import { TrainingPreviewModal } from "@/components/training/TrainingPreviewModal";
import {
  canManageTraining,
  collectTrainingCategories,
  filterAndSortTrainingMaterials,
  formatTrainingFileSize,
  TRAINING_FILE_ACCEPT,
  trainingKindLabel,
  validateTrainingFileMeta,
  type TrainingFileKind,
  type TrainingMaterial,
  type TrainingSortOption,
} from "@/lib/training-rules";
import {
  fetchTrainingAccessUrl,
  removeTrainingMaterial,
  replaceTrainingMaterialFile,
  trainingMaterialsQuery,
  triggerTrainingDownload,
  updateTrainingMaterialDetails,
  uploadNewTrainingMaterial,
  useLiveTrainingMaterials,
  type TrainingUploadProgress,
} from "@/lib/training";
import type { Me } from "@/lib/types";

function formatUploadDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

function KindIcon({ kind }: { kind: TrainingFileKind }) {
  switch (kind) {
    case "video":
      return <Video size={20} />;
    case "audio":
      return <Music size={20} />;
    case "pdf":
      return <FileText size={20} />;
    case "excel":
      return <FileSpreadsheet size={20} />;
    case "document":
      return <File size={20} />;
  }
}

interface NoticeState {
  type: "success" | "error";
  text: string;
}

export function TrainingPage({ me }: { me: Me }) {
  const isAdmin = canManageTraining(me.role);
  const queryClient = useQueryClient();
  const { showToast } = useShell();

  useLiveTrainingMaterials();
  const { data: materials = [], isLoading, error: loadError } = useQuery(trainingMaterialsQuery());

  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [selectedKind, setSelectedKind] = useState<"all" | TrainingFileKind>("all");
  const [sortBy, setSortBy] = useState<TrainingSortOption>("newest");
  const [notice, setNotice] = useState<NoticeState | null>(null);

  // Preview & download states
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<{
    material: TrainingMaterial;
    url: string;
  } | null>(null);

  // Upload / Replace modal state
  const [uploadTarget, setUploadTarget] = useState<
    { mode: "create" } | { mode: "replace"; material: TrainingMaterial } | null
  >(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [formTitle, setFormTitle] = useState("");
  const [formCategory, setFormCategory] = useState("General");
  const [customCategory, setCustomCategory] = useState("");
  const [useCustomCategory, setUseCustomCategory] = useState(false);
  const [formDescription, setFormDescription] = useState("");
  const [uploadProgress, setUploadProgress] = useState<TrainingUploadProgress | null>(null);
  const [uploading, setUploading] = useState(false);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Rename / Edit modal state
  const [editingMaterial, setEditingMaterial] = useState<TrainingMaterial | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editFileName, setEditFileName] = useState("");
  const [editCategory, setEditCategory] = useState("General");
  const [editCustomCategory, setEditCustomCategory] = useState("");
  const [editUseCustomCategory, setEditUseCustomCategory] = useState(false);
  const [editDescription, setEditDescription] = useState("");
  const [editBusy, setEditBusy] = useState(false);

  // Delete confirmation modal state
  const [deletingMaterial, setDeletingMaterial] = useState<TrainingMaterial | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const categories = useMemo(() => collectTrainingCategories(materials), [materials]);

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of materials) {
      map.set(item.category, (map.get(item.category) ?? 0) + 1);
    }
    return map;
  }, [materials]);

  const filteredMaterials = useMemo(
    () =>
      filterAndSortTrainingMaterials(materials, {
        search,
        category: selectedCategory,
        kind: selectedKind,
        sort: sortBy,
      }),
    [materials, search, selectedCategory, selectedKind, sortBy],
  );

  const reportSuccess = (text: string) => {
    setNotice({ type: "success", text });
    showToast(text);
  };

  const reportError = (text: string) => {
    setNotice({ type: "error", text });
    showToast(text);
  };

  const openCreateModal = () => {
    setUploadTarget({ mode: "create" });
    setSelectedFile(null);
    setFileError(null);
    setFormTitle("");
    setFormCategory(selectedCategory !== "all" ? selectedCategory : "General");
    setCustomCategory("");
    setUseCustomCategory(false);
    setFormDescription("");
    setUploadProgress(null);
  };

  const openReplaceModal = (material: TrainingMaterial) => {
    setUploadTarget({ mode: "replace", material });
    setSelectedFile(null);
    setFileError(null);
    setFormTitle(material.title);
    if (categories.includes(material.category)) {
      setFormCategory(material.category);
      setUseCustomCategory(false);
      setCustomCategory("");
    } else {
      setUseCustomCategory(true);
      setCustomCategory(material.category);
    }
    setFormDescription(material.description);
    setUploadProgress(null);
  };

  const closeUploadModal = () => {
    if (uploading) {
      uploadAbortRef.current?.abort();
    }
    setUploadTarget(null);
    setSelectedFile(null);
    setFileError(null);
    setUploadProgress(null);
    setUploading(false);
  };

  const handleChooseFile = (file: File | null) => {
    if (!file) return;
    const valid = validateTrainingFileMeta({
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type,
    });
    if (!valid.ok) {
      setSelectedFile(null);
      setFileError(valid.error);
      return;
    }
    setFileError(null);
    setSelectedFile(file);
    if (!formTitle.trim()) {
      const stripped = file.name
        .replace(/\.[^.]+$/, "")
        .replace(/[_-]+/g, " ")
        .trim();
      setFormTitle(stripped);
    }
  };

  const submitUpload = async () => {
    if (!uploadTarget || !selectedFile) {
      setFileError("Choose a training file first.");
      return;
    }

    const resolvedCategory = useCustomCategory ? customCategory.trim() || "General" : formCategory;

    const abortController = new AbortController();
    uploadAbortRef.current = abortController;
    setUploading(true);
    setFileError(null);
    setUploadProgress({ loaded: 0, total: selectedFile.size, percent: 0 });

    try {
      if (uploadTarget.mode === "create") {
        await uploadNewTrainingMaterial({
          file: selectedFile,
          title: formTitle.trim(),
          category: resolvedCategory,
          description: formDescription.trim(),
          onProgress: setUploadProgress,
          signal: abortController.signal,
        });
        await queryClient.invalidateQueries({ queryKey: ["training-materials"] });
        reportSuccess(
          `Uploaded "${formTitle.trim() || selectedFile.name}" to ${resolvedCategory}.`,
        );
      } else {
        await replaceTrainingMaterialFile({
          id: uploadTarget.material.id,
          file: selectedFile,
          title: formTitle.trim(),
          category: resolvedCategory,
          description: formDescription.trim(),
          onProgress: setUploadProgress,
          signal: abortController.signal,
        });
        await queryClient.invalidateQueries({ queryKey: ["training-materials"] });
        reportSuccess(
          `Replaced training file for "${formTitle.trim() || uploadTarget.material.title}".`,
        );
      }
      setUploadTarget(null);
      setSelectedFile(null);
      setUploadProgress(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not upload training file.";
      setFileError(msg);
      if (msg !== "Upload cancelled.") {
        reportError(msg);
      }
    } finally {
      uploadAbortRef.current = null;
      setUploading(false);
    }
  };

  const openEditModal = (material: TrainingMaterial) => {
    setEditingMaterial(material);
    setEditTitle(material.title);
    setEditFileName(material.fileName);
    if (categories.includes(material.category)) {
      setEditCategory(material.category);
      setEditUseCustomCategory(false);
      setEditCustomCategory("");
    } else {
      setEditUseCustomCategory(true);
      setEditCustomCategory(material.category);
    }
    setEditDescription(material.description);
  };

  const submitEdit = async () => {
    if (!editingMaterial) return;
    if (!editTitle.trim()) {
      reportError("Enter a title for this training material.");
      return;
    }
    setEditBusy(true);
    try {
      const resolvedCategory = editUseCustomCategory
        ? editCustomCategory.trim() || "General"
        : editCategory;
      await updateTrainingMaterialDetails({
        id: editingMaterial.id,
        title: editTitle.trim(),
        fileName: editFileName.trim(),
        category: resolvedCategory,
        description: editDescription.trim(),
      });
      await queryClient.invalidateQueries({ queryKey: ["training-materials"] });
      setEditingMaterial(null);
      reportSuccess(`Updated "${editTitle.trim()}".`);
    } catch (err) {
      reportError(err instanceof Error ? err.message : "Could not save changes.");
    } finally {
      setEditBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deletingMaterial) return;
    setDeleteBusy(true);
    try {
      const removedTitle = deletingMaterial.title;
      await removeTrainingMaterial(deletingMaterial.id);
      if (previewState?.material.id === deletingMaterial.id) {
        setPreviewState(null);
      }
      await queryClient.invalidateQueries({ queryKey: ["training-materials"] });
      setDeletingMaterial(null);
      reportSuccess(`Deleted "${removedTitle}".`);
    } catch (err) {
      reportError(err instanceof Error ? err.message : "Could not delete training material.");
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleOpenPreview = async (material: TrainingMaterial) => {
    setOpeningId(material.id);
    try {
      const { url } = await fetchTrainingAccessUrl(material.id, false);
      setPreviewState({ material, url });
    } catch (err) {
      reportError(err instanceof Error ? err.message : "Could not open training material.");
    } finally {
      setOpeningId(null);
    }
  };

  const handleDownload = async (material: TrainingMaterial) => {
    setDownloadingId(material.id);
    try {
      await triggerTrainingDownload(material);
      showToast(`Downloading ${material.fileName}…`);
    } catch (err) {
      reportError(err instanceof Error ? err.message : "Could not download file.");
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <div className="training-page">
      <header className="page-head training-page-head">
        <div className="training-head-copy">
          <h1>Training</h1>
          <p className="subtitle">
            Videos, audio briefings, PDFs, spreadsheets, and guides for the ADLARO 365 team.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            className="btn btn-primary training-upload-cta"
            onClick={openCreateModal}
          >
            <Upload size={16} /> Upload material
          </button>
        )}
      </header>

      {notice && (
        <div
          className={`training-notice ${notice.type === "error" ? "is-error" : "is-success"}`}
          role={notice.type === "error" ? "alert" : "status"}
        >
          {notice.type === "error" ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
          <span className="training-notice-text">{notice.text}</span>
          <button
            type="button"
            className="training-notice-dismiss"
            onClick={() => setNotice(null)}
            aria-label="Dismiss notification"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {loadError && (
        <div className="training-notice is-error" role="alert">
          <AlertCircle size={16} />
          <span className="training-notice-text">
            {loadError instanceof Error ? loadError.message : "Could not load training library."}
          </span>
        </div>
      )}

      <section
        className="training-controls-panel"
        aria-label="Search and filter training materials"
      >
        <div className="training-toolbar-row">
          <div className="training-search-wrap">
            <Search size={15} className="training-search-icon" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search title, file name, folder, or uploader…"
              aria-label="Search training materials"
            />
            {search && (
              <button
                type="button"
                className="training-search-clear"
                onClick={() => setSearch("")}
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="training-select-group">
            <select
              className="training-select"
              aria-label="Filter by file type"
              value={selectedKind}
              onChange={(e) => setSelectedKind(e.target.value as "all" | TrainingFileKind)}
            >
              <option value="all">All file types</option>
              <option value="video">Videos (MP4, MOV, AVI, MKV)</option>
              <option value="audio">Audio (MP3, WAV, M4A)</option>
              <option value="pdf">PDF Documents</option>
              <option value="excel">Excel &amp; CSV</option>
              <option value="document">Word, PPT &amp; TXT</option>
            </select>

            <select
              className="training-select"
              aria-label="Sort training materials"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as TrainingSortOption)}
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="name">Title A–Z</option>
              <option value="largest">Largest size</option>
            </select>
          </div>
        </div>

        <div className="training-folder-strip" role="tablist" aria-label="Training folders">
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategory === "all"}
            className={`training-folder-tab ${selectedCategory === "all" ? "active" : ""}`}
            onClick={() => setSelectedCategory("all")}
          >
            <FolderOpen size={14} />
            <span>All folders</span>
            <span className="training-folder-count">{materials.length}</span>
          </button>

          {categories.map((cat) => {
            const count = categoryCounts.get(cat) ?? 0;
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                className={`training-folder-tab ${active ? "active" : ""}`}
                onClick={() => setSelectedCategory(cat)}
              >
                <span>{cat}</span>
                <span className="training-folder-count">{count}</span>
              </button>
            );
          })}
        </div>
      </section>

      {isLoading ? (
        <div className="empty-state training-empty">Loading training library…</div>
      ) : filteredMaterials.length === 0 ? (
        <div className="empty-state training-empty">
          {materials.length === 0 ? (
            <>
              <h3>No training materials uploaded yet</h3>
              <p>
                {isAdmin
                  ? "Upload videos, audio guides, PDFs, Excel sheets, or training documents for your team."
                  : "No training materials are available right now. Check back after an administrator adds files."}
              </p>
              {isAdmin && (
                <button type="button" className="btn btn-primary" onClick={openCreateModal}>
                  <Upload size={15} /> Upload first material
                </button>
              )}
            </>
          ) : (
            <>
              <h3>No matching materials</h3>
              <p>Try clearing your search or choosing a different folder or file type filter.</p>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setSearch("");
                  setSelectedCategory("all");
                  setSelectedKind("all");
                }}
              >
                Reset filters
              </button>
            </>
          )}
        </div>
      ) : (
        <div className="training-grid" role="list">
          {filteredMaterials.map((item) => {
            const isMedia = item.fileKind === "video" || item.fileKind === "audio";
            const busyOpen = openingId === item.id;
            const busyDownload = downloadingId === item.id;
            return (
              <article key={item.id} className="training-card" role="listitem">
                <div className="training-card-head">
                  <div className={`training-kind-icon kind-${item.fileKind}`} aria-hidden="true">
                    <KindIcon kind={item.fileKind} />
                  </div>
                  <div className="training-card-title-group">
                    <div className="training-card-title-row">
                      <h2 className="training-card-title">{item.title}</h2>
                      <span className="training-ext-code">{item.fileExt.toUpperCase()}</span>
                    </div>
                    <div className="training-card-filename" title={item.fileName}>
                      {item.fileName}
                    </div>
                  </div>
                </div>

                {item.description && <p className="training-card-desc">{item.description}</p>}

                <div className="training-card-meta">
                  <span>{item.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>{trainingKindLabel(item.fileKind)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatTrainingFileSize(item.fileSize)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatUploadDate(item.createdAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{item.uploadedByName || "Admin"}</span>
                </div>

                <div className="training-card-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busyOpen}
                    onClick={() => void handleOpenPreview(item)}
                  >
                    {isMedia ? <Play size={14} /> : <Eye size={14} />}
                    {busyOpen ? "Opening…" : isMedia ? "Play" : "Preview"}
                  </button>

                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busyDownload}
                    onClick={() => void handleDownload(item)}
                  >
                    <Download size={14} />
                    {busyDownload ? "Saving…" : "Download"}
                  </button>

                  {isAdmin && (
                    <div className="training-admin-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => openEditModal(item)}
                        title="Rename or update folder & notes"
                      >
                        <Edit3 size={13} /> Rename
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => openReplaceModal(item)}
                        title="Upload a replacement file"
                      >
                        <RefreshCw size={13} /> Replace
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => setDeletingMaterial(item)}
                        title="Delete training material"
                        aria-label={`Delete ${item.title}`}
                      >
                        <Trash2 size={13} /> Delete
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {previewState && (
        <TrainingPreviewModal
          material={previewState.material}
          url={previewState.url}
          onClose={() => setPreviewState(null)}
          onDownload={(m) => void handleDownload(m)}
        />
      )}

      {uploadTarget && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={
            uploadTarget.mode === "create" ? "Upload training material" : "Replace training file"
          }
          onClick={(e) => {
            if (e.target === e.currentTarget && !uploading) closeUploadModal();
          }}
        >
          <div className="modal training-modal">
            <div className="training-modal-head">
              <h2>
                {uploadTarget.mode === "create"
                  ? "Upload training material"
                  : `Replace "${uploadTarget.material.title}"`}
              </h2>
              <button
                type="button"
                className="training-close-btn"
                onClick={closeUploadModal}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <div
              className={`training-dropzone ${isDragging ? "is-dragging" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const dropped = e.dataTransfer.files?.[0] ?? null;
                handleChooseFile(dropped);
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept={TRAINING_FILE_ACCEPT}
                className="sr-only"
                aria-label="Choose training file"
                disabled={uploading}
                onChange={(e) => handleChooseFile(e.target.files?.[0] ?? null)}
              />
              <Upload size={22} className="training-dropzone-icon" aria-hidden="true" />
              {selectedFile ? (
                <div className="training-selected-file">
                  <strong>{selectedFile.name}</strong>
                  <span className="tabular-nums">{formatTrainingFileSize(selectedFile.size)}</span>
                </div>
              ) : (
                <div className="training-dropzone-copy">
                  Drop a training file here or{" "}
                  <button
                    type="button"
                    className="training-browse-link"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    browse from device
                  </button>
                </div>
              )}
              <div className="training-dropzone-hint">
                MP4, MOV, AVI, MKV · MP3, WAV, M4A · PDF · XLS, XLSX, CSV · DOC, DOCX, PPT, PPTX,
                TXT
              </div>
            </div>

            {fileError && (
              <div className="training-field-error" role="alert">
                {fileError}
              </div>
            )}

            <div className="field">
              <label htmlFor="training-upload-title">Title</label>
              <input
                id="training-upload-title"
                type="text"
                value={formTitle}
                disabled={uploading}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder="e.g. Footwear Matching Walkthrough"
              />
            </div>

            <div className="field">
              <label htmlFor="training-upload-category">Folder / Category</label>
              <select
                id="training-upload-category"
                value={useCustomCategory ? "__custom__" : formCategory}
                disabled={uploading}
                onChange={(e) => {
                  if (e.target.value === "__custom__") {
                    setUseCustomCategory(true);
                  } else {
                    setUseCustomCategory(false);
                    setFormCategory(e.target.value);
                  }
                }}
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
                <option value="__custom__">+ New custom folder…</option>
              </select>
              {useCustomCategory && (
                <input
                  type="text"
                  className="training-custom-cat-input"
                  value={customCategory}
                  disabled={uploading}
                  onChange={(e) => setCustomCategory(e.target.value)}
                  placeholder="Enter folder name (e.g. Q3 Training)"
                  aria-label="Custom folder name"
                />
              )}
            </div>

            <div className="field">
              <label htmlFor="training-upload-desc">Notes / Summary (optional)</label>
              <textarea
                id="training-upload-desc"
                rows={3}
                value={formDescription}
                disabled={uploading}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder="Short overview of what this training file covers…"
              />
            </div>

            {uploading && uploadProgress && (
              <div className="training-upload-progress" aria-live="polite">
                <div className="training-upload-progress-head">
                  <span>Uploading to library…</span>
                  <span className="tabular-nums">
                    {uploadProgress.percent}% ({formatTrainingFileSize(uploadProgress.loaded)} /{" "}
                    {formatTrainingFileSize(uploadProgress.total)})
                  </span>
                </div>
                <div
                  className="training-upload-bar-track"
                  role="progressbar"
                  aria-valuenow={uploadProgress.percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="training-upload-bar-fill"
                    style={{ width: `${uploadProgress.percent}%` }}
                  />
                </div>
              </div>
            )}

            <div className="modal-actions">
              <button type="button" className="btn btn-ghost" onClick={closeUploadModal}>
                {uploading ? "Cancel upload" : "Cancel"}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={uploading || !selectedFile}
                onClick={() => void submitUpload()}
              >
                {uploading
                  ? "Uploading…"
                  : uploadTarget.mode === "create"
                    ? "Upload material"
                    : "Save replacement"}
              </button>
            </div>
          </div>
        </div>
      )}

      {editingMaterial && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Rename ${editingMaterial.title}`}
          onClick={(e) => {
            if (e.target === e.currentTarget && !editBusy) setEditingMaterial(null);
          }}
        >
          <div className="modal training-modal">
            <div className="training-modal-head">
              <h2>Rename &amp; edit details</h2>
              <button
                type="button"
                className="training-close-btn"
                onClick={() => setEditingMaterial(null)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <div className="field">
              <label htmlFor="training-edit-title">Title</label>
              <input
                id="training-edit-title"
                type="text"
                value={editTitle}
                disabled={editBusy}
                onChange={(e) => setEditTitle(e.target.value)}
                autoFocus
              />
            </div>

            <div className="field">
              <label htmlFor="training-edit-filename">File name</label>
              <input
                id="training-edit-filename"
                type="text"
                value={editFileName}
                disabled={editBusy}
                onChange={(e) => setEditFileName(e.target.value)}
              />
              <div className="field-hint">
                File extension (.{editingMaterial.fileExt}) is preserved automatically.
              </div>
            </div>

            <div className="field">
              <label htmlFor="training-edit-category">Folder / Category</label>
              <select
                id="training-edit-category"
                value={editUseCustomCategory ? "__custom__" : editCategory}
                disabled={editBusy}
                onChange={(e) => {
                  if (e.target.value === "__custom__") {
                    setEditUseCustomCategory(true);
                  } else {
                    setEditUseCustomCategory(false);
                    setEditCategory(e.target.value);
                  }
                }}
              >
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
                <option value="__custom__">+ New custom folder…</option>
              </select>
              {editUseCustomCategory && (
                <input
                  type="text"
                  className="training-custom-cat-input"
                  value={editCustomCategory}
                  disabled={editBusy}
                  onChange={(e) => setEditCustomCategory(e.target.value)}
                  placeholder="Enter folder name"
                  aria-label="Custom folder name"
                />
              )}
            </div>

            <div className="field">
              <label htmlFor="training-edit-desc">Notes / Summary</label>
              <textarea
                id="training-edit-desc"
                rows={3}
                value={editDescription}
                disabled={editBusy}
                onChange={(e) => setEditDescription(e.target.value)}
              />
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={editBusy}
                onClick={() => setEditingMaterial(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={editBusy}
                onClick={() => void submitEdit()}
              >
                {editBusy ? "Saving…" : "Save changes"}
              </button>
            </div>
          </div>
        </div>
      )}

      {deletingMaterial && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm delete training material"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleteBusy) setDeletingMaterial(null);
          }}
        >
          <div className="modal training-modal">
            <h2>Delete training material?</h2>
            <p className="muted">
              This permanently removes <strong>{deletingMaterial.title}</strong> (
              <code>{deletingMaterial.fileName}</code>) from the Training library and storage.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={deleteBusy}
                onClick={() => setDeletingMaterial(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={deleteBusy}
                onClick={() => void confirmDelete()}
              >
                {deleteBusy ? "Deleting…" : "Delete permanently"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

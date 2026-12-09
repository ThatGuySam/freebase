import { Button } from '@ds/components/primitives/Button';
import { Chip } from '@ds/components/primitives/Chip';
import { ConfirmDialog } from '@ds/components/primitives/ConfirmDialog';
import { DropZone } from '@ds/components/primitives/DropZone';
import { Icon } from '@ds/components/primitives/Icon';
import { IconButton } from '@ds/components/primitives/IconButton';
import { Input } from '@ds/components/primitives/Input';
import { Select, type SelectOption } from '@ds/components/primitives/Select';
import { Text } from '@ds/components/primitives/Text';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type DragEvent, useMemo, useRef, useState } from 'react';
import { deleteFile, fetchFileContentBlob, uploadFile } from '../../api/files';
import { queryKeys } from '../../api/query-keys';
import type { SystemFileRecord } from '../../api/types';
import { useNotificationsStore } from '../../state/notifications-store';
import {
  FileThumbnail,
  formatHumanBytes,
  getFileExtension,
} from '../displays/FileQuickPreview';
import styles from './FilesWorkspaceWidget.module.css';

export type FilesSortOption = 'newest' | 'oldest' | 'name-asc' | 'largest';
export type FilesViewMode = 'grid' | 'list';

export interface FilesWorkspaceWidgetProps {
  files: SystemFileRecord[];
  totalFilesCount: number;
  categoryLabel: string;
  activeFileId?: string;
  isLoading: boolean;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onClearFilters: () => void;
  hasActiveFilters: boolean;
  onSelectFile: (fileId: string) => void;
  onOpenPreview: (fileId: string) => void;
  onDeletedFile: (deletedId: string) => void;
}

const VIEW_MODE_STORAGE_KEY = 'freebase:files:view-mode';

const SORT_OPTIONS: SelectOption[] = [
  { label: 'Newest', value: 'newest' },
  { label: 'Oldest', value: 'oldest' },
  { label: 'Name A–Z', value: 'name-asc' },
  { label: 'Largest', value: 'largest' },
];

function loadViewMode(): FilesViewMode {
  try {
    const stored = localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    if (stored === 'grid' || stored === 'list') {
      return stored;
    }
  } catch {
    /* ignore storage errors */
  }
  return 'grid';
}

function saveViewMode(mode: FilesViewMode): void {
  try {
    localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    /* ignore storage errors */
  }
}

function getDisplayName(file: SystemFileRecord): string {
  return file.title && file.title.trim().length > 0
    ? file.title
    : file.original_filename;
}

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year:
      date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
}

export function FilesWorkspaceWidget({
  files,
  totalFilesCount,
  categoryLabel,
  activeFileId,
  isLoading,
  searchQuery,
  onSearchChange,
  onClearFilters,
  hasActiveFilters,
  onSelectFile,
  onOpenPreview,
  onDeletedFile,
}: FilesWorkspaceWidgetProps) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  const [sortBy, setSortBy] = useState<FilesSortOption>('newest');
  const [viewMode, setViewMode] = useState<FilesViewMode>(loadViewMode);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SystemFileRecord | null>(null);

  const handleViewModeChange = (nextMode: FilesViewMode) => {
    setViewMode(nextMode);
    saveViewMode(nextMode);
  };

  const uploadMutation = useMutation({
    mutationFn: async (incomingFiles: File[]) => {
      const uploaded: SystemFileRecord[] = [];
      for (const item of incomingFiles) {
        uploaded.push(await uploadFile({ file: item }));
      }
      return uploaded;
    },
    onSuccess: async (uploaded) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.files() });
      const latest = uploaded.at(-1);
      if (latest) {
        onSelectFile(latest.id);
      }
      useNotificationsStore.getState().pushNotification({
        id: 'files-upload',
        variant: 'info',
        message:
          uploaded.length === 1 && latest
            ? `Uploaded ${latest.original_filename}.`
            : `Uploaded ${uploaded.length} files.`,
      });
    },
    onError: (err: unknown) => {
      useNotificationsStore.getState().pushNotification({
        id: 'files-upload',
        variant: 'warning',
        message:
          err instanceof Error
            ? `Upload failed: ${err.message}`
            : 'File upload failed.',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (target: SystemFileRecord) => deleteFile(target.id),
    onSuccess: async (_data, target) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.files() });
      onDeletedFile(target.id);
      setDeleteTarget(null);
      useNotificationsStore.getState().pushNotification({
        id: 'file-delete',
        variant: 'info',
        message: `Deleted ${target.original_filename}.`,
      });
    },
    onError: (err: unknown) => {
      useNotificationsStore.getState().pushNotification({
        id: 'file-delete',
        variant: 'warning',
        message:
          err instanceof Error
            ? `Failed to delete file: ${err.message}`
            : 'Failed to delete file.',
      });
    },
  });

  const handleDownload = async (file: SystemFileRecord) => {
    try {
      const blob = await fetchFileContentBlob(file.id, true);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = file.original_filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err: unknown) {
      useNotificationsStore.getState().pushNotification({
        id: 'file-download-error',
        variant: 'warning',
        message:
          err instanceof Error
            ? `Download failed: ${err.message}`
            : 'Download failed.',
      });
    }
  };

  const sortedFiles = useMemo(() => {
    const list = [...files];
    list.sort((a, b) => {
      if (sortBy === 'newest') {
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      }
      if (sortBy === 'oldest') {
        return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      }
      if (sortBy === 'name-asc') {
        return getDisplayName(a).localeCompare(getDisplayName(b), undefined, {
          sensitivity: 'base',
        });
      }
      return Number(b.size_bytes) - Number(a.size_bytes);
    });
    return list;
  }, [files, sortBy]);

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) {
      return;
    }
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) {
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) {
      return;
    }
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);
    const dropped = Array.from(e.dataTransfer.files);
    if (dropped.length > 0 && !uploadMutation.isPending) {
      uploadMutation.mutate(dropped);
    }
  };

  return (
    <div
      className={styles.workspace}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className={styles.hiddenFileInput}
        onChange={(e) => {
          const picked = e.target.files ? Array.from(e.target.files) : [];
          if (picked.length > 0) {
            uploadMutation.mutate(picked);
          }
          e.target.value = '';
        }}
      />

      <header className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <div className={styles.headingGroup}>
            <Text preset="heading-lg">{categoryLabel}</Text>
            <span className={styles.countBadge}>
              {sortedFiles.length} {sortedFiles.length === 1 ? 'file' : 'files'}
            </span>
          </div>

          <div className={styles.searchWrap}>
            <Input
              small
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search files…"
              aria-label="Search files"
              prefix={<Icon name="search" size={14} color="var(--fg-muted)" />}
              suffix={
                searchQuery.length > 0 ? (
                  <button
                    type="button"
                    className={styles.clearSearchBtn}
                    aria-label="Clear search"
                    onClick={() => onSearchChange('')}
                  >
                    <Icon name="x" size={12} />
                  </button>
                ) : undefined
              }
            />
          </div>
        </div>

        <div className={styles.toolbarRight}>
          <div className={styles.sortWrap}>
            <Select
              small
              value={sortBy}
              options={SORT_OPTIONS}
              ariaLabel="Sort files"
              onChange={(next) => {
                if (
                  next === 'newest' ||
                  next === 'oldest' ||
                  next === 'name-asc' ||
                  next === 'largest'
                ) {
                  setSortBy(next);
                }
              }}
            />
          </div>

          <div className={styles.viewToggle} role="group" aria-label="View mode">
            <button
              type="button"
              className={
                viewMode === 'grid' ? styles.viewBtnActive : styles.viewBtn
              }
              aria-label="Grid view"
              aria-pressed={viewMode === 'grid'}
              onClick={() => handleViewModeChange('grid')}
            >
              <Icon name="layout-dashboard" size={14} />
            </button>
            <button
              type="button"
              className={
                viewMode === 'list' ? styles.viewBtnActive : styles.viewBtn
              }
              aria-label="List view"
              aria-pressed={viewMode === 'list'}
              onClick={() => handleViewModeChange('list')}
            >
              <Icon name="list" size={14} />
            </button>
          </div>

          <Button
            type="button"
            small
            disabled={uploadMutation.isPending}
            onClick={() => fileInputRef.current?.click()}
          >
            <span className={styles.buttonInner}>
              <Icon
                name={uploadMutation.isPending ? 'loader' : 'plus'}
                size={14}
              />
              <span>{uploadMutation.isPending ? 'Adding…' : 'New file'}</span>
            </span>
          </Button>
        </div>
      </header>

      <div className={styles.contentArea}>
        {isLoading ? (
          <div className={styles.emptyState}>
            <Icon name="loader" size={22} color="var(--fg-muted)" />
            <Text preset="body-sm" color="muted">
              Loading files…
            </Text>
          </div>
        ) : totalFilesCount === 0 ? (
          <div className={styles.emptyDropWrap}>
            <DropZone
              multiple
              disabled={uploadMutation.isPending}
              label={
                uploadMutation.isPending
                  ? 'Adding to storage…'
                  : 'Drop files here or click to add'
              }
              hint="Images, audio, video, PDFs, or any document"
              onFiles={(selected) => {
                uploadMutation.mutate(selected);
              }}
            />
          </div>
        ) : sortedFiles.length === 0 ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyIconCircle} aria-hidden>
              <Icon name="folder-open" size={22} color="var(--fg-muted)" />
            </span>
            <Text preset="label-base">No files match the current filter</Text>
            <Text preset="body-sm" color="muted">
              Try a different search term or switch categories.
            </Text>
            {hasActiveFilters ? (
              <Button type="button" outlined small onClick={onClearFilters}>
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : viewMode === 'grid' ? (
          <div className={styles.grid}>
            {sortedFiles.map((file) => {
              const isSelected = file.id === activeFileId;
              const displayName = getDisplayName(file);
              const extension = getFileExtension(
                file.original_filename,
                file.mime_type,
              );

              return (
                <div
                  key={file.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  className={
                    isSelected ? styles.gridCardSelected : styles.gridCard
                  }
                  onClick={() => onSelectFile(file.id)}
                  onDoubleClick={() => onOpenPreview(file.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectFile(file.id);
                    }
                  }}
                >
                  <div className={styles.cardThumbBox}>
                    <FileThumbnail file={file} size="md" fit="cover" />
                    <div
                      className={styles.cardQuickActions}
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className={styles.quickActionBtn}
                        aria-label={`Preview ${displayName}`}
                        title="Preview"
                        onClick={() => onOpenPreview(file.id)}
                      >
                        <Icon name="eye" size={13} />
                      </button>
                      <button
                        type="button"
                        className={styles.quickActionBtn}
                        aria-label={`Download ${displayName}`}
                        title="Download"
                        onClick={() => {
                          void handleDownload(file);
                        }}
                      >
                        <Icon name="download" size={13} />
                      </button>
                      <button
                        type="button"
                        className={styles.quickActionBtn}
                        aria-label={`Delete ${displayName}`}
                        title="Delete"
                        onClick={() => setDeleteTarget(file)}
                      >
                        <Icon name="trash-2" size={13} />
                      </button>
                    </div>
                  </div>

                  <div className={styles.cardBody}>
                    <span className={styles.cardTitle} title={displayName}>
                      {displayName}
                    </span>
                    <span className={styles.cardSubtitle}>
                      {formatHumanBytes(file.size_bytes)} · {extension} ·{' '}
                      {formatShortDate(file.created_at)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th className={styles.th}>Name</th>
                  <th className={styles.th}>Type</th>
                  <th className={styles.th}>Size</th>
                  <th className={styles.th}>Storage</th>
                  <th className={styles.th}>Created</th>
                  <th className={styles.thActions}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {sortedFiles.map((file) => {
                  const isSelected = file.id === activeFileId;
                  const displayName = getDisplayName(file);
                  const hasDistinctTitle =
                    file.title !== null &&
                    file.title.trim().length > 0 &&
                    file.title.trim() !== file.original_filename;

                  return (
                    <tr
                      key={file.id}
                      className={
                        isSelected ? styles.tableRowSelected : styles.tableRow
                      }
                      onClick={() => onSelectFile(file.id)}
                      onDoubleClick={() => onOpenPreview(file.id)}
                    >
                      <td className={styles.tdName}>
                        <div className={styles.nameCell}>
                          <FileThumbnail file={file} size="sm" fit="cover" />
                          <div className={styles.nameStack}>
                            <span className={styles.rowTitle} title={displayName}>
                              {displayName}
                            </span>
                            {hasDistinctTitle ? (
                              <span
                                className={styles.rowSubname}
                                title={file.original_filename}
                              >
                                {file.original_filename}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className={styles.tdMono}>{file.mime_type}</td>
                      <td className={styles.tdMuted}>
                        {formatHumanBytes(file.size_bytes)}
                      </td>
                      <td className={styles.td}>
                        <Chip
                          label={file.storage === 'local' ? 'LOCAL' : 'S3'}
                          tone={file.storage === 'local' ? 'info' : 'neutral'}
                          small
                          outlined
                        />
                      </td>
                      <td className={styles.tdMuted}>
                        {formatShortDate(file.created_at)}
                      </td>
                      <td
                        className={styles.tdActions}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        <div className={styles.rowActionGroup}>
                          <IconButton
                            icon="eye"
                            size="sm"
                            variant="ghost"
                            label={`Preview ${displayName}`}
                            onClick={() => onOpenPreview(file.id)}
                          />
                          <IconButton
                            icon="download"
                            size="sm"
                            variant="ghost"
                            label={`Download ${displayName}`}
                            onClick={() => {
                              void handleDownload(file);
                            }}
                          />
                          <IconButton
                            icon="trash-2"
                            size="sm"
                            variant="ghost"
                            label={`Delete ${displayName}`}
                            onClick={() => setDeleteTarget(file)}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {isDraggingFiles ? (
        <div className={styles.dragOverlay} aria-live="polite">
          <div className={styles.dragOverlayCard}>
            <span className={styles.dragOverlayIcon} aria-hidden>
              <Icon name="upload-cloud" size={28} />
            </span>
            <Text preset="heading-lg">Drop files to add</Text>
            <Text preset="body-sm" color="muted">
              Release to add to Freebase storage
            </Text>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null);
          }
        }}
        title="Delete file?"
        description={
          deleteTarget
            ? `Permanently delete "${deleteTarget.original_filename}" from ${deleteTarget.storage === 'local' ? 'local ./storage' : 'S3'} and system_files? This cannot be undone.`
            : ''
        }
        confirmLabel="Delete file"
        variant="destructive"
        onConfirm={async () => {
          if (deleteTarget) {
            await deleteMutation.mutateAsync(deleteTarget);
          }
        }}
      />
    </div>
  );
}

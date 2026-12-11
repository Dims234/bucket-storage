import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dropzone } from './components/Dropzone';
import { FileTable } from './components/FileTable';
import { HeaderBar } from './components/HeaderBar';
import { ConfirmModal, FilePreviewModal, NamePromptModal } from './components/Modals';
import { Sidebar } from './components/Sidebar';
import { ToastContainer } from './components/ToastContainer';
import {
  createBucketInDb,
  createFolderInDb,
  deleteBucketInDb,
  deleteItemInDb,
  getFileBlobFromDb,
  initAndLoadStorage,
  resetDefaultStorageInDb,
  uploadFilesInDb,
  type FileUploadEntry,
} from './services/indexedDb';
import type { Bucket, SearchScope, StorageItem, ToastMessage } from './types/storage';
import {
  ALLOWED_EXTENSIONS,
  buildBreadcrumbs,
  buildCurrentPathString,
  computeBucketStats,
  getFileExtension,
  getFolderChildren,
  isAllowedFile,
  resolveUniqueFileName,
  searchStorageItems,
  validateBucketName,
  validateFolderName,
} from './utils/storageLogic';

type ConfirmAction =
  | { type: 'delete-bucket'; bucket: Bucket }
  | { type: 'delete-item'; item: StorageItem }
  | { type: 'reset-default' }
  | null;

export default function App() {
  const [buckets, setBuckets] = useState<Bucket[]>([]);
  const [items, setItems] = useState<StorageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeBucketId, setActiveBucketId] = useState<string | null>(null);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScope, setSearchScope] = useState<SearchScope>('current');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Modals
  const [createBucketOpen, setCreateBucketOpen] = useState(false);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);

  // File Preview
  const [previewItem, setPreviewItem] = useState<StorageItem | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    let active = true;
    initAndLoadStorage()
      .then(({ buckets: loadedBuckets, items: loadedItems }) => {
        if (!active) return;
        setBuckets(loadedBuckets);
        setItems(loadedItems);
        setActiveBucketId((prev) =>
          prev && loadedBuckets.some((b) => b.id === prev) ? prev : loadedBuckets[0]?.id ?? null
        );
      })
      .catch((err) => {
        if (!active) return;
        pushToast({
          type: 'error',
          title: 'Gagal memuat penyimpanan lokal',
          description: err instanceof Error ? err.message : 'IndexedDB tidak dapat diakses.',
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [pushToast]);

  // Clean up object URL when preview closes or changes
  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  // Escape key closes active modal/drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (previewItem) {
        setPreviewItem(null);
        setPreviewUrl(null);
      } else if (confirmAction) {
        setConfirmAction(null);
      } else if (createFolderOpen) {
        setCreateFolderOpen(false);
      } else if (createBucketOpen) {
        setCreateBucketOpen(false);
      } else if (mobileSidebarOpen) {
        setMobileSidebarOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewItem, confirmAction, createFolderOpen, createBucketOpen, mobileSidebarOpen]);

  const activeBucket = useMemo(
    () => buckets.find((b) => b.id === activeBucketId),
    [buckets, activeBucketId]
  );

  const stats = useMemo(() => computeBucketStats(buckets, items), [buckets, items]);

  const breadcrumbs = useMemo(
    () => buildBreadcrumbs(activeBucket, currentFolderId, items),
    [activeBucket, currentFolderId, items]
  );

  const currentPath = useMemo(() => buildCurrentPathString(breadcrumbs), [breadcrumbs]);

  const currentFolderItems = useMemo(() => {
    if (!activeBucketId) return [];
    return getFolderChildren(activeBucketId, currentFolderId, items);
  }, [activeBucketId, currentFolderId, items]);

  const searchResults = useMemo(
    () => searchStorageItems(searchQuery, searchScope, activeBucketId, items, buckets),
    [searchQuery, searchScope, activeBucketId, items, buckets]
  );

  const handleSelectBucket = (bucketId: string) => {
    setActiveBucketId(bucketId);
    setCurrentFolderId(null);
    setSearchQuery('');
  };

  const handleNavigateBreadcrumb = (folderId: string | null) => {
    setCurrentFolderId(folderId);
    setSearchQuery('');
  };

  const handleOpenFolder = (folderId: string) => {
    setCurrentFolderId(folderId);
    setSearchQuery('');
  };

  const handleNavigateSearchResult = (item: StorageItem) => {
    setActiveBucketId(item.bucketId);
    setCurrentFolderId(item.type === 'folder' ? item.id : item.parentId);
    setSearchQuery('');
  };

  const handleCreateBucket = async (name: string) => {
    const newBucket = await createBucketInDb(name);
    setBuckets((prev) => [...prev, newBucket]);
    setActiveBucketId(newBucket.id);
    setCurrentFolderId(null);
    setSearchQuery('');
    pushToast({
      type: 'success',
      title: 'Bucket dibuat',
      description: `Bucket "${newBucket.name}" siap digunakan.`,
    });
  };

  const handleCreateFolder = async (name: string) => {
    if (!activeBucketId) return;
    const newFolder = await createFolderInDb(activeBucketId, currentFolderId, name);
    setItems((prev) => [...prev, newFolder]);
    pushToast({
      type: 'success',
      title: 'Folder dibuat',
      description: `Folder "${newFolder.name}" berhasil ditambahkan.`,
    });
  };

  const handleFilesUpload = async (fileList: FileList | File[]) => {
    if (!activeBucketId) {
      pushToast({
        type: 'error',
        title: 'Pilih bucket terlebih dahulu',
        description: 'Buat atau pilih bucket sebelum mengunggah file.',
      });
      return;
    }

    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const existingSiblingNames = items
      .filter((i) => i.bucketId === activeBucketId && i.parentId === currentFolderId)
      .map((i) => i.name);

    const validEntries: FileUploadEntry[] = [];
    const rejectedNames: string[] = [];

    for (const file of incoming) {
      if (!isAllowedFile(file.name)) {
        rejectedNames.push(file.name);
        continue;
      }
      const resolvedName = resolveUniqueFileName(file.name, existingSiblingNames);
      existingSiblingNames.push(resolvedName);
      validEntries.push({
        file,
        resolvedName,
        extension: getFileExtension(file.name),
      });
    }

    if (rejectedNames.length > 0) {
      pushToast({
        type: 'error',
        title: 'Format file tidak didukung',
        description: `File ditolak (${rejectedNames.join(', ')}). Format yang diizinkan: ${ALLOWED_EXTENSIONS.join(', ')}.`,
      });
    }

    if (validEntries.length === 0) return;

    try {
      const created = await uploadFilesInDb(activeBucketId, currentFolderId, validEntries);
      setItems((prev) => [...prev, ...created]);
      pushToast({
        type: 'success',
        title: `${created.length} file berhasil diunggah`,
        description: `Disimpan ke ${currentPath || activeBucket?.name}/`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Gagal mengunggah file',
        description: err instanceof Error ? err.message : 'Terjadi kesalahan saat menulis ke IndexedDB.',
      });
    }
  };

  const handlePreviewFile = async (item: StorageItem) => {
    setPreviewItem(item);
    setPreviewLoading(true);
    setPreviewUrl(null);
    try {
      const blob = await getFileBlobFromDb(item.id);
      if (blob) {
        const url = URL.createObjectURL(blob);
        setPreviewUrl(url);
      }
    } catch {
      pushToast({
        type: 'error',
        title: 'Gagal memuat preview',
        description: `Tidak dapat membaca file "${item.name}" dari IndexedDB.`,
      });
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleDownloadFile = async (item: StorageItem) => {
    try {
      const blob = await getFileBlobFromDb(item.id);
      if (!blob) {
        pushToast({
          type: 'error',
          title: 'File tidak ditemukan',
          description: `Data blob untuk "${item.name}" tidak tersedia di IndexedDB.`,
        });
        return;
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = item.name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      pushToast({
        type: 'error',
        title: 'Gagal mengunduh file',
        description: `Terjadi kesalahan saat mengunduh "${item.name}".`,
      });
    }
  };

  const handleExecuteConfirm = async () => {
    if (!confirmAction) return;

    if (confirmAction.type === 'delete-bucket') {
      const target = confirmAction.bucket;
      await deleteBucketInDb(target.id, items);
      const remainingBuckets = buckets.filter((b) => b.id !== target.id);
      setBuckets(remainingBuckets);
      setItems((prev) => prev.filter((i) => i.bucketId !== target.id));
      if (activeBucketId === target.id) {
        setActiveBucketId(remainingBuckets[0]?.id ?? null);
        setCurrentFolderId(null);
      }
      pushToast({
        type: 'info',
        title: 'Bucket dihapus',
        description: `Bucket "${target.name}" beserta seluruh isinya telah dihapus.`,
      });
      return;
    }

    if (confirmAction.type === 'delete-item') {
      const target = confirmAction.item;
      const deletedIds = await deleteItemInDb(target.id, items);
      const deletedSet = new Set(deletedIds);
      setItems((prev) => prev.filter((i) => !deletedSet.has(i.id)));
      if (currentFolderId && deletedSet.has(currentFolderId)) {
        setCurrentFolderId(target.parentId);
      }
      pushToast({
        type: 'info',
        title: target.type === 'folder' ? 'Folder dihapus' : 'File dihapus',
        description: `"${target.name}" telah dihapus dari penyimpanan.`,
      });
      return;
    }

    if (confirmAction.type === 'reset-default') {
      const { buckets: seededBuckets, items: seededItems } = await resetDefaultStorageInDb();
      setBuckets(seededBuckets);
      setItems(seededItems);
      setActiveBucketId(seededBuckets[0]?.id ?? null);
      setCurrentFolderId(null);
      setSearchQuery('');
      pushToast({
        type: 'success',
        title: 'Data dikembalikan ke default',
        description: '5 bucket universitas dan struktur folder awal telah dipulihkan.',
      });
    }
  };

  const existingSiblingFolderNames = useMemo(() => {
    if (!activeBucketId) return [];
    return items
      .filter((i) => i.bucketId === activeBucketId && i.parentId === currentFolderId)
      .map((i) => i.name);
  }, [items, activeBucketId, currentFolderId]);

  const confirmModalCopy = useMemo(() => {
    if (!confirmAction) return null;
    if (confirmAction.type === 'delete-bucket') {
      const itemCount = stats.itemCounts[confirmAction.bucket.id] ?? 0;
      return {
        title: `Hapus bucket "${confirmAction.bucket.name}"?`,
        description:
          itemCount > 0
            ? `Bucket ini berisi ${itemCount} item (folder/file). Seluruh isi bucket akan dihapus permanen dari browser.`
            : 'Bucket kosong ini akan dihapus permanen dari browser.',
        confirmLabel: 'Ya, Hapus Bucket',
        danger: true,
      };
    }
    if (confirmAction.type === 'delete-item') {
      const isFolder = confirmAction.item.type === 'folder';
      return {
        title: `Hapus ${isFolder ? 'folder' : 'file'} "${confirmAction.item.name}"?`,
        description: isFolder
          ? 'Seluruh sub-folder dan file di dalam folder ini juga akan ikut dihapus permanen.'
          : 'File ini akan dihapus permanen dari penyimpanan lokal IndexedDB.',
        confirmLabel: isFolder ? 'Ya, Hapus Folder' : 'Ya, Hapus File',
        danger: true,
      };
    }
    return {
      title: 'Kembalikan ke Struktur Default?',
      description:
        'Semua bucket, folder, dan file yang Anda tambahkan akan dihapus dan digantikan oleh 5 bucket awal institusi universitas.',
      confirmLabel: 'Reset Default',
      danger: true,
    };
  }, [confirmAction, stats.itemCounts]);

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-slate-900 overflow-x-hidden">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ALLOWED_EXTENSIONS.join(',')}
        className="hidden"
        aria-hidden="true"
        onChange={(e) => {
          if (e.target.files) {
            void handleFilesUpload(e.target.files);
          }
          e.target.value = '';
        }}
      />

      <Sidebar
        buckets={buckets}
        activeBucketId={activeBucketId}
        stats={stats}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onSelectBucket={handleSelectBucket}
        onOpenCreateBucket={() => setCreateBucketOpen(true)}
        onRequestResetDefault={() => setConfirmAction({ type: 'reset-default' })}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <HeaderBar
          activeBucket={activeBucket}
          breadcrumbs={breadcrumbs}
          searchQuery={searchQuery}
          searchScope={searchScope}
          onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
          onNavigateBreadcrumb={handleNavigateBreadcrumb}
          onSearchChange={setSearchQuery}
          onSearchScopeChange={setSearchScope}
          onOpenNewFolder={() => setCreateFolderOpen(true)}
          onTriggerUpload={() => fileInputRef.current?.click()}
          onRequestDeleteBucket={() => {
            if (activeBucket) {
              setConfirmAction({ type: 'delete-bucket', bucket: activeBucket });
            }
          }}
        />

        <main className="flex-1 min-w-0 p-4 sm:p-6 space-y-5 max-w-[1400px] w-full mx-auto">
          {loading ? (
            <div className="space-y-4">
              <div className="h-20 rounded-xl border border-slate-200 bg-white animate-pulse" />
              <div className="h-64 rounded-xl border border-slate-200 bg-white animate-pulse" />
            </div>
          ) : (
            <>
              <Dropzone
                currentPath={currentPath}
                disabled={!activeBucket}
                onFilesDropped={handleFilesUpload}
                onClickUpload={() => fileInputRef.current?.click()}
              />

              <FileTable
                hasBucket={Boolean(activeBucket)}
                items={currentFolderItems}
                searchQuery={searchQuery}
                searchScope={searchScope}
                searchResults={searchResults}
                onOpenFolder={handleOpenFolder}
                onNavigateSearchResult={handleNavigateSearchResult}
                onPreviewFile={handlePreviewFile}
                onDownloadFile={handleDownloadFile}
                onRequestDeleteItem={(item) => setConfirmAction({ type: 'delete-item', item })}
                onCreateFirstBucket={() => setCreateBucketOpen(true)}
              />
            </>
          )}
        </main>
      </div>

      <NamePromptModal
        open={createBucketOpen}
        title="Buat Bucket Baru"
        label="Nama Bucket"
        placeholder="contoh: bucket-penelitian"
        helperText="Gunakan huruf kecil (a-z), angka (0-9), dan tanda hubung (-), minimal 3 karakter."
        submitLabel="Buat Bucket"
        validate={(name) => validateBucketName(name, buckets.map((b) => b.name)).error}
        onClose={() => setCreateBucketOpen(false)}
        onSubmit={handleCreateBucket}
      />

      <NamePromptModal
        open={createFolderOpen}
        title="Buat Folder Baru"
        label="Nama Folder"
        placeholder="contoh: Semester_Ganjil_2026"
        helperText={`Folder akan dibuat di dalam ${currentPath || activeBucket?.name || 'bucket'}/`}
        submitLabel="Buat Folder"
        validate={(name) => validateFolderName(name, existingSiblingFolderNames).error}
        onClose={() => setCreateFolderOpen(false)}
        onSubmit={handleCreateFolder}
      />

      <ConfirmModal
        open={Boolean(confirmAction && confirmModalCopy)}
        title={confirmModalCopy?.title ?? ''}
        description={confirmModalCopy?.description ?? ''}
        confirmLabel={confirmModalCopy?.confirmLabel ?? 'Konfirmasi'}
        danger={confirmModalCopy?.danger ?? true}
        onClose={() => setConfirmAction(null)}
        onConfirm={handleExecuteConfirm}
      />

      <FilePreviewModal
        item={previewItem}
        blobUrl={previewUrl}
        loading={previewLoading}
        onClose={() => {
          setPreviewItem(null);
          setPreviewUrl(null);
        }}
        onDownload={handleDownloadFile}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

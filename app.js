(() => {
  'use strict';

  const STORAGE_KEY = 'linkDiaryEntries_v1';
  const THEME_KEY = 'linkDiaryTheme';
  const BUDDY_KEY = 'linkDiaryBuddy';
  const SORT_KEY = 'linkDiarySort';
  const BUDDY_HIDDEN_KEY = 'linkDiaryBuddyHidden';
  const CATEGORIES = ['Repositories', 'Work Tools', 'Learning', 'Resources', 'Other'];
  const ENTRY_TYPES = ['link', 'contact', 'note', 'photo', 'file'];
  const ICONS = ['🔗', '📁', '💻', '🧰', '📚', '📊', '⭐', '👤', '📞', '📧', '📝', '🖼️', '📄', '📦'];
  const DEFAULT_ICON = '🔗';
  const DEFAULT_CATEGORY = 'Other';
  const TYPE_DEFAULTS = {
    link: { icon: '🔗', label: 'Link', titlePlaceholder: 'e.g. HR Dashboard on GitHub' },
    contact: { icon: '👤', label: 'Contact', titlePlaceholder: 'e.g. Rahul Sharma — CA' },
    note: { icon: '📝', label: 'Note', titlePlaceholder: 'e.g. Monthly TDS Checklist' },
    photo: { icon: '🖼️', label: 'Photo', titlePlaceholder: 'e.g. Office ID Card' },
    file: { icon: '📄', label: 'File', titlePlaceholder: 'e.g. Tax Return FY 2025-26' }
  };

  /* IndexedDB binary store for user-uploaded files (keeps localStorage lean) */
  const FILE_DB_NAME = 'linkDiaryFiles_v1';
  const FILE_STORE_NAME = 'files';
  const MAX_EXPORT_FILE_BYTES = Math.round(1.5 * 1024 * 1024);
  const MAX_INLINE_FALLBACK_BYTES = 750 * 1024;
  const MAX_BUFFER_COPY_BYTES = 40 * 1024 * 1024;
  const SAFE_IMAGE_MIMES = new Set([
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/webp',
    'image/gif',
    'image/bmp',
    'image/avif'
  ]);
  const PREVIEW_TEXT_EXTS = new Set([
    'TXT', 'MD', 'CSV', 'JSON', 'LOG', 'JS', 'TS', 'CSS', 'XML', 'PY', 'YML', 'YAML', 'INI', 'SQL'
  ]);
  const BROWSER_INLINE_EXT_MIME = {
    HTML: 'text/html',
    HTM: 'text/html',
    XHTML: 'text/html',
    PDF: 'application/pdf',
    SVG: 'image/svg+xml',
    PNG: 'image/png',
    JPG: 'image/jpeg',
    JPEG: 'image/jpeg',
    WEBP: 'image/webp',
    GIF: 'image/gif',
    BMP: 'image/bmp',
    AVIF: 'image/avif',
    ICO: 'image/x-icon',
    MP4: 'video/mp4',
    WEBM: 'video/webm',
    OGV: 'video/ogg',
    MOV: 'video/mp4',
    MP3: 'audio/mpeg',
    WAV: 'audio/wav',
    OGG: 'audio/ogg',
    M4A: 'audio/mp4',
    TXT: 'text/plain',
    LOG: 'text/plain',
    MD: 'text/plain',
    JSON: 'application/json',
    XML: 'application/xml',
    CSS: 'text/plain',
    JS: 'text/plain'
  };
  let fileDbPromise = null;

  const resolveBrowserTabMime = (fileName, fileMime = '') => {
    const ext = getFileExt(fileName, fileMime);
    if (BROWSER_INLINE_EXT_MIME[ext]) return BROWSER_INLINE_EXT_MIME[ext];
    const mime = String(fileMime || '').toLowerCase().split(';')[0].trim();
    if (!mime) return null;
    if (
      mime === 'text/html' ||
      mime === 'application/pdf' ||
      mime === 'text/plain' ||
      mime === 'application/json' ||
      mime === 'application/xml' ||
      mime.startsWith('image/') ||
      mime.startsWith('video/') ||
      mime.startsWith('audio/')
    ) {
      return mime;
    }
    return null;
  };

  const formatFileSize = (bytes) => {
    const b = Math.max(0, Number(bytes) || 0);
    if (b < 1024) return `${b} B`;
    const kb = b / 1024;
    if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
    const mb = kb / 1024;
    if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
    const gb = mb / 1024;
    return `${gb.toFixed(2)} GB`;
  };

  const getFileExt = (fileName, fileMime = '') => {
    const base = String(fileName || '').trim();
    const dot = base.lastIndexOf('.');
    if (dot > 0 && dot < base.length - 1) {
      return base.slice(dot + 1).replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 5) || 'FILE';
    }
    const sub = String(fileMime || '').split('/')[1] || '';
    const cleanSub = sub.split('+')[0].replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 5);
    return cleanSub || 'FILE';
  };

  const suggestFileIcon = (fileName, fileMime = '') => {
    const mime = String(fileMime || '').toLowerCase();
    const ext = getFileExt(fileName, fileMime);
    if (mime.startsWith('image/') || ['PNG', 'JPG', 'JPEG', 'WEBP', 'GIF', 'SVG'].includes(ext)) return '🖼️';
    if (['ZIP', 'RAR', '7Z', 'TAR', 'GZ', 'MP4', 'MOV', 'MKV', 'MP3', 'WAV', 'EXE', 'APK'].includes(ext) || mime.startsWith('audio/') || mime.startsWith('video/')) {
      return '📦';
    }
    if (['PDF', 'DOC', 'DOCX', 'XLS', 'XLSX', 'PPT', 'PPTX', 'CSV', 'TXT', 'MD', 'JSON'].includes(ext) || mime.startsWith('text/')) {
      return '📄';
    }
    return '📁';
  };

  const openFileDb = () => {
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(new Error('IndexedDB unavailable'));
    }
    if (fileDbPromise) return fileDbPromise;
    fileDbPromise = new Promise((resolve, reject) => {
      try {
        const req = indexedDB.open(FILE_DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(FILE_STORE_NAME)) {
            db.createObjectStore(FILE_STORE_NAME, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => {
            db.close();
            fileDbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          fileDbPromise = null;
          reject(req.error || new Error('Could not open file storage'));
        };
      } catch (err) {
        fileDbPromise = null;
        reject(err);
      }
    });
    return fileDbPromise;
  };

  const putFileBlob = async (id, blob, meta = {}) => {
    const db = await openFileDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(FILE_STORE_NAME, 'readwrite');
      tx.objectStore(FILE_STORE_NAME).put({
        id,
        blob,
        name: String(meta.name || ''),
        type: String(meta.type || blob.type || ''),
        size: Number(meta.size) || blob.size || 0,
        savedAt: Date.now()
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('Failed to store file'));
      tx.onabort = () => reject(tx.error || new Error('File store aborted'));
    });
  };

  const getFileBlob = async (id) => {
    if (!id) return null;
    try {
      const db = await openFileDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(FILE_STORE_NAME, 'readonly');
        const req = tx.objectStore(FILE_STORE_NAME).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error || new Error('Failed to read file'));
      });
    } catch {
      return null;
    }
  };

  const deleteFileBlob = async (id) => {
    if (!id) return;
    try {
      const db = await openFileDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(FILE_STORE_NAME, 'readwrite');
        tx.objectStore(FILE_STORE_NAME).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      /* ignore cleanup failures */
    }
  };

  const fileToStandaloneBlob = async (file, fallbackMime = '') => {
    if (!file) return null;
    const mime = String(file.type || fallbackMime || 'application/octet-stream').trim();
    if (typeof file.arrayBuffer === 'function' && (Number(file.size) || 0) <= MAX_BUFFER_COPY_BYTES) {
      try {
        const buf = await file.arrayBuffer();
        return new Blob([buf], { type: mime });
      } catch {
        // Fall back to direct Blob slice/file reference
      }
    }
    return file;
  };

  const getStoredBlobForEntry = async (entry) => {
    if (!entry || entry.type !== 'file') return null;
    const rec = await getFileBlob(entry.fileId || entry.id);
    if (rec && rec.blob) return rec.blob;
    if (entry.fileData) return dataUrlToBlob(entry.fileData, entry.fileMime);
    return null;
  };

  const fileUrlCache = new Map();
  const fileUrlPending = new Map();

  const fileEntrySig = (entry) =>
    `${entry.fileId || entry.id}|${entry.fileName || ''}|${entry.fileSize || 0}|${entry.fileMime || ''}`;

  const revokeFileCacheEntry = (entryId) => {
    const cached = fileUrlCache.get(entryId);
    if (cached && cached.url) {
      URL.revokeObjectURL(cached.url);
    }
    fileUrlCache.delete(entryId);
  };

  window.addEventListener('pagehide', () => {
    fileUrlCache.forEach((item) => {
      if (item && item.url) URL.revokeObjectURL(item.url);
    });
    fileUrlCache.clear();
  });

  const syncCardFileLinks = (entryId, url) => {
    const gridEl = $('grid');
    if (!gridEl || !url) return;
    gridEl.querySelectorAll(`[data-file-link="${CSS.escape(entryId)}"]`).forEach((el) => {
      if (el.tagName === 'A') {
        el.href = url;
        return;
      }
      const a = document.createElement('a');
      a.className = el.className;
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.setAttribute('data-file-link', entryId);
      a.textContent = el.textContent;
      el.replaceWith(a);
    });
  };

  const ensureFileObjectUrl = async (entry) => {
    if (!entry || entry.type !== 'file') return null;
    const sig = fileEntrySig(entry);
    const cached = fileUrlCache.get(entry.id);
    if (cached && cached.sig === sig) return cached;
    if (fileUrlPending.has(entry.id)) return fileUrlPending.get(entry.id);

    const task = (async () => {
      const storedBlob = await getStoredBlobForEntry(entry);
      if (!storedBlob) return null;

      let tabMime = resolveBrowserTabMime(entry.fileName, entry.fileMime);
      if (
        !tabMime &&
        storedBlob.size > 0 &&
        storedBlob.size <= 512 * 1024 &&
        !/\.(xlsx?|docx?|pptx?|csv|zip|rar|7z|exe|apk|pdf|png|jpe?g|webp|gif|mp3|mp4|wav|txt|json|js|css|md|xml|log)$/i.test(
          entry.fileName || ''
        )
      ) {
        try {
          const head = await storedBlob.slice(0, 300).text();
          if (/^\s*(<!doctype\s+html|<html[\s>])/i.test(head)) {
            tabMime = 'text/html';
          }
        } catch {
          /* ignore slice read error */
        }
      }

      if (!tabMime) {
        revokeFileCacheEntry(entry.id);
        const result = { url: '', sig, isBrowserTab: false, mime: '', fileName: entry.fileName };
        fileUrlCache.set(entry.id, result);
        return result;
      }

      const finalMime =
        tabMime === 'text/html'
          ? 'text/html;charset=utf-8'
          : tabMime || storedBlob.type || entry.fileMime || 'application/octet-stream';
      const typedBlob = new Blob([storedBlob], { type: finalMime });
      const url = URL.createObjectURL(typedBlob);

      revokeFileCacheEntry(entry.id);
      const result = { url, sig, isBrowserTab: true, mime: finalMime, fileName: entry.fileName };
      fileUrlCache.set(entry.id, result);
      syncCardFileLinks(entry.id, url);
      return result;
    })().finally(() => {
      fileUrlPending.delete(entry.id);
    });

    fileUrlPending.set(entry.id, task);
    return task;
  };

  const warmFileUrls = () => {
    entries.forEach((e) => {
      if (e.type === 'file' && resolveBrowserTabMime(e.fileName, e.fileMime)) {
        ensureFileObjectUrl(e);
      }
    });
  };

  const blobToDataUrl = (blob) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('Read failed'));
      reader.readAsDataURL(blob);
    });

  const dataUrlToBlob = (dataUrl, fallbackMime = '') => {
    const match = /^data:([^;,]+)?(?:;base64)?,(.*)$/i.exec(String(dataUrl || ''));
    if (!match) return null;
    try {
      const mime = match[1] || fallbackMime || 'application/octet-stream';
      const binary = atob(match[2]);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    } catch {
      return null;
    }
  };

  const $ = (id) => document.getElementById(id);

  const escapeHtml = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));

  const safeHttpUrl = (raw) => {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return parsed.href;
    } catch {
      return null;
    }
  };

  const normalizeInputUrl = (raw) => {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return null;
    const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
    if (!hasScheme && (/^localhost(:\d+)?(\/|$)/i.test(trimmed) || /^[^\s/]+\.[^\s]+/.test(trimmed))) {
      return safeHttpUrl(`https://${trimmed}`);
    }
    return safeHttpUrl(trimmed);
  };

  const normalizeUrlForCompare = (raw) => {
    const valid = safeHttpUrl(raw);
    if (!valid) return String(raw ?? '').trim().toLowerCase();
    const u = new URL(valid);
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '');
    return `${u.protocol}//${u.hostname.toLowerCase()}${u.port ? `:${u.port}` : ''}${path}${u.search}${u.hash}`;
  };

  const formatHost = (raw) => {
    try {
      return new URL(raw).hostname.replace(/^www\./i, '');
    } catch {
      return String(raw ?? '');
    }
  };

  const formatDisplayUrl = (raw) => {
    try {
      const u = new URL(raw);
      const host = u.hostname.replace(/^www\./i, '');
      const rest = `${u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, '')}${u.search}`;
      return `${host}${rest}`;
    } catch {
      return String(raw ?? '');
    }
  };

  const safePhotoSrc = (raw) => {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
      return trimmed;
    }
    return safeHttpUrl(trimmed);
  };

  const buildTelHref = (phone) => {
    const cleaned = String(phone ?? '').replace(/[^+\d]/g, '');
    const digits = cleaned.replace(/\D/g, '');
    return digits.length >= 3 ? `tel:${cleaned}` : null;
  };

  const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email ?? '').trim());

  const makeId = () => {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  };

  const sanitizeEntry = (raw, fallbackOffset = 0) => {
    if (!raw || typeof raw !== 'object') return null;
    const type = ENTRY_TYPES.includes(raw.type) ? raw.type : 'link';

    const rawId = raw.id != null && String(raw.id).trim() ? String(raw.id).trim() : makeId();
    const numericId = Number(raw.createdAt ?? raw.id);
    const createdAt = Number.isFinite(numericId) && numericId > 0 ? numericId : Date.now() + fallbackOffset;

    const category = CATEGORIES.includes(raw.category) ? raw.category : DEFAULT_CATEGORY;
    const defaultIcon = TYPE_DEFAULTS[type]?.icon || DEFAULT_ICON;
    const icon = ICONS.includes(raw.icon) ? raw.icon : defaultIcon;
    const note = String(raw.note ?? '').trim().slice(0, 2000);

    let url = '';
    let phone = '';
    let email = '';
    let photo = '';
    let fileId = '';
    let fileName = '';
    let fileSize = 0;
    let fileMime = '';
    let fileData = '';
    let name = String(raw.name ?? '').trim().slice(0, 70);

    if (type === 'link') {
      url = safeHttpUrl(String(raw.url ?? ''));
      if (!url) return null;
      if (!name) name = formatHost(url);
    } else if (type === 'contact') {
      phone = String(raw.phone ?? '').trim().slice(0, 30);
      email = String(raw.email ?? '').trim().slice(0, 100);
      if (!name && !phone && !email && !note) return null;
      if (!name) name = phone || email || 'Contact';
    } else if (type === 'note') {
      if (!name && !note) return null;
      if (!name) name = note.split('\n')[0].slice(0, 70);
    } else if (type === 'photo') {
      photo = safePhotoSrc(String(raw.photo ?? raw.url ?? ''));
      if (!photo) return null;
      if (!name) name = 'Saved photo';
    } else if (type === 'file') {
      fileName = String(raw.fileName ?? '').trim().slice(0, 160);
      fileSize = Math.max(0, Math.floor(Number(raw.fileSize) || 0));
      fileMime = String(raw.fileMime ?? '').trim().slice(0, 120);
      fileId = String(raw.fileId ?? rawId).trim().slice(0, 80) || rawId;
      if (
        typeof raw.fileData === 'string' &&
        raw.fileData.length <= 1.1 * 1024 * 1024 &&
        /^data:[^;,]+;base64,[A-Za-z0-9+/=]+$/i.test(raw.fileData)
      ) {
        fileData = raw.fileData;
      }
      if (!fileName) return null;
      if (!name) name = fileName.slice(0, 70);
    }

    return {
      id: rawId,
      type,
      url,
      phone,
      email,
      photo,
      fileId,
      fileName,
      fileSize,
      fileMime,
      ...(fileData ? { fileData } : {}),
      name,
      category,
      icon,
      note,
      pinned: Boolean(raw.pinned),
      createdAt
    };
  };

  const loadEntries = () => {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      if (!Array.isArray(parsed)) return [];
      const seenIds = new Set();
      return parsed
        .map((item, idx) => sanitizeEntry(item, idx))
        .filter(Boolean)
        .map((item) => {
          let id = item.id;
          while (seenIds.has(id)) id = makeId();
          seenIds.add(id);
          return id === item.id ? item : { ...item, id };
        });
    } catch {
      return [];
    }
  };

  let entries = loadEntries();
  let activeCategory = '';
  let specialFilter = null; // null | 'duplicates' | 'no-notes'
  let pendingDeleteId = null;
  let viewingEntryId = null;
  let pendingPhotoData = '';
  let pendingFile = null;
  let pendingFileMeta = null;
  let activePreviewUrl = '';
  let toastTimer = null;
  let draggedCardId = null;
  let pointerDownBlocked = false;

  const VALID_SORTS = ['new', 'custom', 'az', 'old'];
  try {
    const savedSort = localStorage.getItem(SORT_KEY);
    if (VALID_SORTS.includes(savedSort)) {
      $('sort').value = savedSort;
    }
  } catch {
    // Ignore storage restrictions
  }

  const saveSortMode = (mode) => {
    $('sort').value = mode;
    try {
      localStorage.setItem(SORT_KEY, mode);
    } catch {
      // Ignore storage restrictions
    }
  };

  const toast = (message) => {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  };

  let onEntriesChanged = null;

  const saveEntries = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
    } catch {
      toast('Could not save in this browser');
    }
    render();
  warmFileUrls();
    if (onEntriesChanged) onEntriesChanged();
  };

  /* ===== Theme ===== */
  const applyTheme = (theme) => {
    const nextTheme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = nextTheme;
    const btn = $('themeBtn');
    const label = nextTheme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    btn.title = label;
    btn.setAttribute('aria-label', label);
    try {
      localStorage.setItem(THEME_KEY, nextTheme);
    } catch {
      // Ignore storage restrictions
    }
  };

  let savedTheme = null;
  try {
    savedTheme = localStorage.getItem(THEME_KEY);
  } catch {
    savedTheme = null;
  }
  const prefersDark =
    typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(savedTheme || (prefersDark ? 'dark' : 'light'));

  $('themeBtn').addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });

  /* ===== Collections & Grid Rendering ===== */
  $('cat').innerHTML = CATEGORIES.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');

  const updateSearchChrome = () => {
    const hasQuery = $('search').value.length > 0;
    $('clearSearch').hidden = !hasQuery;
    $('searchKbd').hidden = hasQuery;
  };

  const renderChips = () => {
    const chipsEl = $('chips');
    const activeCatAttr =
      document.activeElement && chipsEl.contains(document.activeElement)
        ? document.activeElement.getAttribute('data-cat')
        : null;

    const countFor = (c) => entries.filter((e) => !c || e.category === c).length;
    chipsEl.innerHTML = ['', ...CATEGORIES]
      .map((c) => {
        const isSelected = activeCategory === c;
        return `<button type="button" class="b sm ${isSelected ? 'on' : ''}" data-cat="${escapeHtml(c)}" aria-pressed="${isSelected}">${escapeHtml(c || 'All')} ${countFor(c)}</button>`;
      })
      .join('');

    if (activeCatAttr !== null) {
      const target = chipsEl.querySelector(`[data-cat="${CSS.escape(activeCatAttr)}"]`);
      if (target) target.focus();
    }
  };

  const getDuplicateIdSet = () => {
    const counts = new Map();
    entries.forEach((e) => {
      if (e.type !== 'link' || !e.url) return;
      const key = normalizeUrlForCompare(e.url);
      counts.set(key, (counts.get(key) || 0) + 1);
    });
    return new Set(
      entries
        .filter((e) => e.type === 'link' && e.url && (counts.get(normalizeUrlForCompare(e.url)) || 0) > 1)
        .map((e) => e.id)
    );
  };

  const sortEntriesList = (list, sortMode) =>
    [...list].sort((a, b) => {
      const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
      if (pinDiff !== 0) return pinDiff;
      if (sortMode === 'custom') return 0;
      if (sortMode === 'az') return a.name.localeCompare(b.name);
      if (sortMode === 'old') return a.createdAt - b.createdAt;
      return b.createdAt - a.createdAt;
    });

  const getFilteredSortedEntries = () => {
    const query = $('search').value.trim().toLowerCase();
    const typeFilter = $('typeFilter') ? $('typeFilter').value : '';
    const sortMode = $('sort').value;
    const dupIds = specialFilter === 'duplicates' ? getDuplicateIdSet() : null;

    const filtered = entries.filter((e) => {
      if (activeCategory && e.category !== activeCategory) return false;
      if (typeFilter && e.type !== typeFilter) return false;
      if (specialFilter === 'duplicates' && !dupIds.has(e.id)) return false;
      if (specialFilter === 'no-notes' && e.note) return false;
      return [e.name, e.url, e.phone, e.email, e.note, e.category, e.type, e.fileName, e.fileMime]
        .join(' ')
        .toLowerCase()
        .includes(query);
    });

    return sortEntriesList(filtered, sortMode);
  };

  const getCardSpanClass = (name) => {
    const len = String(name ?? '').trim().length;
    if (len <= 18) return 'sz-3';
    if (len <= 36) return 'sz-2';
    return 'sz-1';
  };

  const getCopyPayload = (entry) => {
    if (entry.type === 'link') return entry.url;
    if (entry.type === 'contact') {
      return [entry.name, entry.phone, entry.email, entry.note].filter(Boolean).join(' · ');
    }
    if (entry.type === 'note') return entry.note || entry.name;
    if (entry.type === 'photo') {
      return safeHttpUrl(entry.photo) || [entry.name, entry.note].filter(Boolean).join(' — ');
    }
    if (entry.type === 'file') {
      return [entry.name, entry.fileName, formatFileSize(entry.fileSize), entry.note].filter(Boolean).join(' · ');
    }
    return entry.name;
  };

  const renderCardContent = (e, safeId, safeName) => {
    if (e.type === 'contact') {
      const telHref = buildTelHref(e.phone);
      const emailOk = isValidEmail(e.email);
      const contactLines = [];
      if (e.phone) {
        contactLines.push(
          telHref
            ? `<a class="contact-link" href="${escapeHtml(telHref)}">📞 ${escapeHtml(e.phone)}</a>`
            : `<span>📞 ${escapeHtml(e.phone)}</span>`
        );
      }
      if (e.email) {
        contactLines.push(
          emailOk
            ? `<a class="contact-link" href="mailto:${escapeHtml(e.email.trim())}">📧 ${escapeHtml(e.email)}</a>`
            : `<span>📧 ${escapeHtml(e.email)}</span>`
        );
      }
      const bodyHtml = `${contactLines.length ? `<div class="contact-list">${contactLines.join('')}</div>` : ''}${
        e.note ? `<p class="note">${escapeHtml(e.note)}</p>` : ''
      }`;
      const primaryControl = telHref
        ? `<a class="b sm pri" href="${escapeHtml(telHref)}">Call</a>`
        : emailOk
          ? `<a class="b sm pri" href="mailto:${escapeHtml(e.email.trim())}">Email</a>`
          : `<button type="button" class="b sm pri" data-view="${safeId}">View</button>`;
      return { bodyHtml, primaryControl };
    }

    if (e.type === 'note') {
      return {
        bodyHtml: e.note ? `<p class="note">${escapeHtml(e.note)}</p>` : '',
        primaryControl: `<button type="button" class="b sm pri" data-view="${safeId}">View</button>`
      };
    }

    if (e.type === 'photo') {
      const validPhoto = safePhotoSrc(e.photo);
      const imgHtml = validPhoto
        ? `<img class="win-photo" src="${escapeHtml(validPhoto)}" alt="${safeName}" loading="lazy" data-view="${safeId}">`
        : `<p class="note">Photo unavailable</p>`;
      return {
        bodyHtml: `${imgHtml}${e.note ? `<p class="note">${escapeHtml(e.note)}</p>` : ''}`,
        primaryControl: `<button type="button" class="b sm pri" data-view="${safeId}">View</button>`
      };
    }

    if (e.type === 'file') {
      const ext = getFileExt(e.fileName, e.fileMime);
      const sizeStr = formatFileSize(e.fileSize);
      const tabMime = resolveBrowserTabMime(e.fileName, e.fileMime);
      const cached = fileUrlCache.get(e.id);
      const openControl = tabMime
        ? cached && cached.url
          ? `<a class="b sm pri" href="${escapeHtml(cached.url)}" target="_blank" rel="noopener noreferrer" data-file-link="${safeId}">Open</a>`
          : `<button type="button" class="b sm pri" data-open-file="${safeId}" data-file-link="${safeId}">Open</button>`
        : `<button type="button" class="b sm pri" data-open-file="${safeId}">Open</button>`;
      return {
        bodyHtml: `<div class="file-card-row" data-open-file="${safeId}" title="Open ${escapeHtml(e.fileName)}">
            <span class="file-ext">${escapeHtml(ext)}</span>
            <div class="file-meta">
              <div class="file-name">${escapeHtml(e.fileName)}</div>
              <div class="file-size">${escapeHtml(sizeStr)}${e.fileMime ? ` · ${escapeHtml(e.fileMime)}` : ''}</div>
            </div>
          </div>${e.note ? `<p class="note">${escapeHtml(e.note)}</p>` : ''}`,
        primaryControl: `<div class="ia">${openControl}<button type="button" class="b sm" data-download="${safeId}">Download</button>${
          e.note ? `<button type="button" class="b sm" data-view="${safeId}">Note</button>` : ''
        }</div>`
      };
    }

    const verifiedHref = safeHttpUrl(e.url);
    return {
      bodyHtml: `<div class="url" title="${escapeHtml(e.url)}">${escapeHtml(formatDisplayUrl(e.url))}</div>${
        e.note ? `<p class="note">${escapeHtml(e.note)}</p>` : ''
      }`,
      primaryControl: verifiedHref
        ? `<a class="b sm pri" href="${escapeHtml(verifiedHref)}" target="_blank" rel="noopener noreferrer">Open</a>`
        : `<button type="button" class="b sm" disabled title="Invalid link">Invalid</button>`
    };
  };

  const render = () => {
    updateSearchChrome();

    const gridEl = $('grid');
    let focusRestore = null;
    if (document.activeElement && gridEl.contains(document.activeElement)) {
      const pinId = document.activeElement.getAttribute('data-pin');
      const dragId = document.activeElement.getAttribute('data-drag');
      if (pinId) focusRestore = `[data-pin="${CSS.escape(pinId)}"]`;
      else if (dragId) focusRestore = `[data-drag="${CSS.escape(dragId)}"]`;
    }

    const filtered = getFilteredSortedEntries();

    $('count').textContent = `${entries.length} saved item${entries.length === 1 ? '' : 's'}`;
    const shownEl = $('shown');
    if (specialFilter) {
      const label = specialFilter === 'duplicates' ? 'duplicates' : 'missing notes';
      shownEl.innerHTML = `Showing ${filtered.length} (${escapeHtml(label)})<button type="button" class="filter-reset" id="resetSpecialFilter">Clear ✕</button>`;
    } else {
      shownEl.textContent = filtered.length !== entries.length ? `Showing ${filtered.length}` : '';
    }

    renderChips();

    if (!filtered.length) {
      gridEl.innerHTML = `<div class="empty"><b>${
        entries.length ? 'No matching items' : 'Your diary is empty'
      }</b>${
        entries.length
          ? 'Try another search, type, collection, or clear active filter.'
          : 'Select Add item to save a link, contact, note, photo, or file.'
      }</div>`;
      return;
    }

    gridEl.innerHTML = filtered
      .map((e) => {
        const safeId = escapeHtml(e.id);
        const safeName = escapeHtml(e.name);
        const spanClass = getCardSpanClass(e.name);
        const { bodyHtml, primaryControl } = renderCardContent(e, safeId, safeName);

        return `<article class="card ${spanClass}" draggable="true" data-card-id="${safeId}" data-type="${escapeHtml(e.type)}">
          <div class="win-bar">
            <div class="win-title-wrap">
              <span class="win-dots" aria-hidden="true"><i></i><i></i><i></i></span>
              <div class="ico" aria-hidden="true">${escapeHtml(e.icon || DEFAULT_ICON)}</div>
              <h2 class="card-title">${safeName}</h2>
            </div>
            <div class="top-meta">
              <span class="cat">${escapeHtml(e.category)}</span>
              <button type="button" class="drag-handle" title="Drag to reorder (or use Arrow keys)" aria-label="Reorder ${safeName}" data-drag="${safeId}">⋮⋮</button>
            </div>
          </div>
          ${bodyHtml ? `<div class="win-body">${bodyHtml}</div>` : ''}
          <div class="foot">
            ${primaryControl}
            <div class="ia">
              <button type="button" class="b sm pin ${e.pinned ? 'on' : ''}" title="${e.pinned ? 'Unpin' : 'Pin to top'}" aria-label="${e.pinned ? `Unpin ${safeName}` : `Pin ${safeName} to top`}" aria-pressed="${e.pinned}" data-pin="${safeId}"><span aria-hidden="true">★</span></button>
              <button type="button" class="b sm" title="Copy" aria-label="Copy ${safeName}" data-copy="${safeId}"><span aria-hidden="true">⧉</span></button>
              <button type="button" class="b sm" title="Edit" aria-label="Edit ${safeName}" data-edit="${safeId}"><span aria-hidden="true">✎</span></button>
              <button type="button" class="b sm dng" title="Delete" aria-label="Delete ${safeName}" data-del="${safeId}"><span aria-hidden="true">✕</span></button>
            </div>
          </div>
        </article>`;
      })
      .join('');

    if (focusRestore) {
      const btn = gridEl.querySelector(focusRestore);
      if (btn) btn.focus();
    }
  };

  $('chips').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-cat]');
    if (!btn) return;
    activeCategory = btn.dataset.cat;
    specialFilter = null;
    render();
  warmFileUrls();
  });

  $('shown').addEventListener('click', (ev) => {
    if (ev.target.closest('#resetSpecialFilter')) {
      specialFilter = null;
      render();
  warmFileUrls();
    }
  });

  /* ===== Add / Edit Dialog ===== */
  const clearFormErrors = () => {
    ['urlErr', 'nameErr', 'contactErr', 'photoErr', 'fileErr', 'noteErr'].forEach((id) => {
      $(id).hidden = true;
      $(id).textContent = '';
    });
  };

  const setPhotoPreview = (src) => {
    const valid = safePhotoSrc(src);
    if (valid) {
      $('photoPreview').src = valid;
      $('photoPreview').hidden = false;
      $('clearPhotoBtn').hidden = false;
    } else {
      $('photoPreview').removeAttribute('src');
      $('photoPreview').hidden = true;
      $('clearPhotoBtn').hidden = true;
    }
  };

  const compressImageFile = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read image'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file'));
        img.onload = () => {
          const maxDim = 640;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, width);
          canvas.height = Math.max(1, height);
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.78));
        };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    });

  const applyFormType = (type, syncIcon = false) => {
    const nextType = ENTRY_TYPES.includes(type) ? type : 'link';
    $('etype').value = nextType;

    $('typeTabs')
      .querySelectorAll('[data-entry-type]')
      .forEach((btn) => {
        const isCurrent = btn.dataset.entryType === nextType;
        btn.classList.toggle('on', isCurrent);
        btn.setAttribute('aria-pressed', String(isCurrent));
      });

    $('linkFields').hidden = nextType !== 'link';
    $('contactFields').hidden = nextType !== 'contact';
    $('photoFields').hidden = nextType !== 'photo';
    $('fileFields').hidden = nextType !== 'file';

    const meta = TYPE_DEFAULTS[nextType];
    $('name').placeholder = meta.titlePlaceholder;
    $('noteLabel').textContent = nextType === 'note' ? 'Note text *' : 'Short note (optional)';
    $('note').placeholder =
      nextType === 'note'
        ? 'Write your note, checklist, or details...'
        : nextType === 'photo'
          ? 'Caption or context (optional)'
          : nextType === 'file'
            ? 'Notes, summary, or password hint (optional)'
            : 'What is this for?';

    const isEditing = Boolean($('eid').value);
    $('dTitle').textContent = isEditing ? `Edit ${meta.label.toLowerCase()}` : `Add ${meta.label.toLowerCase()}`;
    if (syncIcon) {
      $('icon').value = meta.icon;
    }
    clearFormErrors();
  };

  const checkDuplicateWarning = () => {
    if ($('etype').value !== 'link') {
      $('dup').hidden = true;
      return;
    }
    const normalized = normalizeInputUrl($('url').value);
    const editingId = $('eid').value;
    if (!normalized) {
      $('dup').hidden = true;
      return;
    }
    const compareTarget = normalizeUrlForCompare(normalized);
    const isDuplicate = entries.some(
      (e) => e.type === 'link' && e.id !== editingId && normalizeUrlForCompare(e.url) === compareTarget
    );
    $('dup').hidden = !isDuplicate;
  };

  const setFilePreview = (meta = null) => {
    const box = $('fileInfo');
    const clearBtn = $('clearAnyFileBtn');
    if (!meta || !meta.name) {
      box.hidden = true;
      box.innerHTML = '';
      clearBtn.hidden = true;
      return;
    }
    const ext = getFileExt(meta.name, meta.mime);
    box.innerHTML = `<span class="file-ext">${escapeHtml(ext)}</span>
      <div class="file-meta">
        <div class="file-name">${escapeHtml(meta.name)}</div>
        <div class="file-size">${escapeHtml(formatFileSize(meta.size))}${meta.mime ? ` · ${escapeHtml(meta.mime)}` : ''}</div>
      </div>`;
    box.hidden = false;
    clearBtn.hidden = false;
  };

  const openForm = (entry = null) => {
    $('form').reset();
    clearFormErrors();
    $('dup').hidden = true;
    pendingPhotoData = '';
    setPhotoPreview('');
    pendingFile = null;
    pendingFileMeta = null;
    setFilePreview(null);
    $('anyFile').value = '';
    $('eid').value = entry ? entry.id : '';

    const type = entry ? entry.type : 'link';
    applyFormType(type, !entry);

    if (entry) {
      $('name').value = entry.name;
      $('url').value = entry.url || '';
      $('phone').value = entry.phone || '';
      $('email').value = entry.email || '';
      $('cat').value = CATEGORIES.includes(entry.category) ? entry.category : DEFAULT_CATEGORY;
      $('icon').value = ICONS.includes(entry.icon) ? entry.icon : TYPE_DEFAULTS[type].icon;
      $('note').value = entry.note || '';
      if (type === 'photo') {
        if (/^data:image\//i.test(entry.photo || '')) {
          pendingPhotoData = entry.photo;
          setPhotoPreview(entry.photo);
        } else {
          $('photoUrl').value = entry.photo || '';
          setPhotoPreview(entry.photo || '');
        }
      } else if (type === 'file') {
        pendingFileMeta = {
          fileId: entry.fileId || entry.id,
          name: entry.fileName,
          size: entry.fileSize,
          mime: entry.fileMime
        };
        setFilePreview(pendingFileMeta);
      }
    } else {
      $('cat').value = CATEGORIES[0];
      $('icon').value = TYPE_DEFAULTS[type].icon;
    }

    $('dlg').showModal();
    setTimeout(() => {
      const target = type === 'link' ? $('url') : $('name');
      target.focus();
    }, 40);
  };

  $('typeTabs').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-entry-type]');
    if (!btn) return;
    applyFormType(btn.dataset.entryType, !$('eid').value);
    const focusEl = btn.dataset.entryType === 'link' ? $('url') : $('name');
    focusEl.focus();
  });

  $('addBtn').addEventListener('click', () => openForm());
  $('closeBtn').addEventListener('click', () => $('dlg').close());
  $('cancelBtn').addEventListener('click', () => $('dlg').close());
  $('dlg').addEventListener('click', (ev) => {
    if (ev.target === $('dlg')) $('dlg').close();
  });

  $('url').addEventListener('input', () => {
    $('urlErr').hidden = true;
    checkDuplicateWarning();
    const normalized = normalizeInputUrl($('url').value);
    if (!$('name').value.trim() && normalized) {
      $('name').placeholder = formatHost(normalized);
    }
  });

  $('name').addEventListener('input', () => {
    $('nameErr').hidden = true;
  });

  $('phone').addEventListener('input', () => {
    $('contactErr').hidden = true;
  });
  $('email').addEventListener('input', () => {
    $('contactErr').hidden = true;
  });
  $('note').addEventListener('input', () => {
    $('noteErr').hidden = true;
    $('contactErr').hidden = true;
  });

  $('photoFile').addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    $('photoErr').hidden = true;
    try {
      pendingPhotoData = await compressImageFile(file);
      $('photoUrl').value = '';
      setPhotoPreview(pendingPhotoData);
      if (!$('name').value.trim()) {
        $('name').value = file.name.replace(/\.[^.]+$/, '').slice(0, 70);
      }
    } catch {
      $('photoErr').textContent = 'Could not read this image file.';
      $('photoErr').hidden = false;
    }
  });

  $('photoUrl').addEventListener('input', () => {
    $('photoErr').hidden = true;
    const valid = normalizeInputUrl($('photoUrl').value);
    if (valid) {
      pendingPhotoData = '';
      setPhotoPreview(valid);
    } else if (!pendingPhotoData) {
      setPhotoPreview('');
    }
  });

  $('clearPhotoBtn').addEventListener('click', () => {
    pendingPhotoData = '';
    $('photoFile').value = '';
    $('photoUrl').value = '';
    setPhotoPreview('');
  });

  const attachPendingFile = (file) => {
    if (!file) return;
    $('fileErr').hidden = true;
    pendingFile = file;
    const fileName = String(file.name || 'file').trim().slice(0, 160) || 'file';
    const fileMime = String(file.type || '').trim().slice(0, 120);
    pendingFileMeta = {
      fileId: pendingFileMeta?.fileId || '',
      name: fileName,
      size: Math.max(0, Number(file.size) || 0),
      mime: fileMime
    };
    setFilePreview(pendingFileMeta);
    if (!$('name').value.trim()) {
      const cleanTitle = fileName.replace(/\.[^.]+$/, '').trim() || fileName;
      $('name').value = cleanTitle.slice(0, 70);
    }
    if (!$('eid').value) {
      $('icon').value = suggestFileIcon(fileName, fileMime);
    }
  };

  $('anyFile').addEventListener('change', (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (file) attachPendingFile(file);
  });

  $('fileFields').addEventListener('dragover', (ev) => {
    ev.preventDefault();
  });

  $('fileFields').addEventListener('drop', (ev) => {
    const file = ev.dataTransfer?.files?.[0];
    if (!file) return;
    ev.preventDefault();
    attachPendingFile(file);
  });

  $('clearAnyFileBtn').addEventListener('click', () => {
    pendingFile = null;
    pendingFileMeta = null;
    $('anyFile').value = '';
    setFilePreview(null);
    $('fileErr').hidden = true;
  });

  $('dlg').addEventListener('paste', async (ev) => {
    if ($('etype').value !== 'photo') return;
    const items = ev.clipboardData?.items;
    if (!items) return;
    const imgItem = Array.from(items).find((it) => it.type.startsWith('image/'));
    if (!imgItem) return;
    const file = imgItem.getAsFile();
    if (!file) return;
    ev.preventDefault();
    try {
      pendingPhotoData = await compressImageFile(file);
      $('photoUrl').value = '';
      setPhotoPreview(pendingPhotoData);
      toast('Pasted image attached');
    } catch {
      toast('Could not process pasted image');
    }
  });

  let isSubmittingForm = false;
  $('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (isSubmittingForm) return;
    clearFormErrors();

    const type = ENTRY_TYPES.includes($('etype').value) ? $('etype').value : 'link';
    const nameVal = $('name').value.trim();
    const noteVal = $('note').value.trim().slice(0, 2000);
    let hasError = false;
    let firstBadEl = null;

    if (!nameVal) {
      $('nameErr').textContent = 'Please enter a display name.';
      $('nameErr').hidden = false;
      hasError = true;
      firstBadEl = $('name');
    }

    const existingId = $('eid').value;
    const existingIndex = existingId ? entries.findIndex((x) => x.id === existingId) : -1;
    const existing = existingIndex >= 0 ? entries[existingIndex] : null;

    let validUrl = '';
    let phoneVal = '';
    let emailVal = '';
    let photoVal = '';
    let fileIdVal = '';
    let fileNameVal = '';
    let fileSizeVal = 0;
    let fileMimeVal = '';
    let fileDataVal = '';

    if (type === 'link') {
      validUrl = normalizeInputUrl($('url').value) || '';
      if (!validUrl) {
        $('urlErr').textContent = 'Enter a valid link starting with https:// or http://';
        $('urlErr').hidden = false;
        hasError = true;
        firstBadEl = firstBadEl || $('url');
      }
    } else if (type === 'contact') {
      phoneVal = $('phone').value.trim().slice(0, 30);
      emailVal = $('email').value.trim().slice(0, 100);
      if (!phoneVal && !emailVal && !noteVal) {
        $('contactErr').textContent = 'Enter at least a phone number, email address, or note.';
        $('contactErr').hidden = false;
        hasError = true;
        firstBadEl = firstBadEl || $('phone');
      }
    } else if (type === 'note') {
      if (!noteVal) {
        $('noteErr').textContent = 'Please enter your note text.';
        $('noteErr').hidden = false;
        hasError = true;
        firstBadEl = firstBadEl || $('note');
      }
    } else if (type === 'photo') {
      photoVal = pendingPhotoData || normalizeInputUrl($('photoUrl').value) || '';
      if (!photoVal) {
        $('photoErr').textContent = 'Upload/paste a photo or enter a valid image URL.';
        $('photoErr').hidden = false;
        hasError = true;
        firstBadEl = firstBadEl || $('photoFile');
      }
    } else if (type === 'file') {
      const keepExistingFile = Boolean(existing && existing.type === 'file' && pendingFileMeta && !pendingFile);
      if (!pendingFile && !keepExistingFile) {
        $('fileErr').textContent = 'Please choose any file to store.';
        $('fileErr').hidden = false;
        hasError = true;
        firstBadEl = firstBadEl || $('anyFile');
      } else if (pendingFile && pendingFileMeta) {
        fileIdVal = (existing && existing.fileId) || existing?.id || makeId();
        fileNameVal = pendingFileMeta.name;
        fileSizeVal = pendingFileMeta.size;
        fileMimeVal = pendingFileMeta.mime;
      } else if (keepExistingFile) {
        fileIdVal = existing.fileId || existing.id;
        fileNameVal = existing.fileName;
        fileSizeVal = existing.fileSize;
        fileMimeVal = existing.fileMime;
        fileDataVal = existing.fileData || '';
      }
    }

    if (hasError) {
      if (firstBadEl) firstBadEl.focus();
      return;
    }

    const itemId = type === 'file' && !existing && fileIdVal ? fileIdVal : existing ? existing.id : makeId();
    if (type === 'file' && pendingFile) {
      isSubmittingForm = true;
      const saveBtn = $('form').querySelector('button[type="submit"]');
      const prevBtnText = saveBtn ? saveBtn.textContent : '';
      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving…';
      }
      try {
        const blobToSave = await fileToStandaloneBlob(pendingFile, fileMimeVal);
        fileIdVal = fileIdVal || itemId;
        try {
          await putFileBlob(fileIdVal, blobToSave, pendingFileMeta);
          fileDataVal = '';
        } catch (idbErr) {
          if (blobToSave && blobToSave.size <= MAX_INLINE_FALLBACK_BYTES) {
            fileDataVal = await blobToDataUrl(blobToSave);
          } else {
            throw idbErr;
          }
        }
      } catch (err) {
        $('fileErr').textContent =
          err && err.name === 'QuotaExceededError'
            ? 'Not enough browser storage space for this file.'
            : 'Could not save this file in browser storage (try Chrome/Edge or a smaller file).';
        $('fileErr').hidden = false;
        $('anyFile').focus();
        return;
      } finally {
        isSubmittingForm = false;
        if (saveBtn) {
          saveBtn.disabled = false;
          saveBtn.textContent = prevBtnText;
        }
      }
    }

    const item = {
      id: itemId,
      type,
      url: validUrl,
      phone: phoneVal,
      email: emailVal,
      photo: photoVal,
      fileId: type === 'file' ? fileIdVal : '',
      fileName: type === 'file' ? fileNameVal : '',
      fileSize: type === 'file' ? fileSizeVal : 0,
      fileMime: type === 'file' ? fileMimeVal : '',
      ...(type === 'file' && fileDataVal ? { fileData: fileDataVal } : {}),
      name: nameVal.slice(0, 70),
      category: CATEGORIES.includes($('cat').value) ? $('cat').value : DEFAULT_CATEGORY,
      icon: ICONS.includes($('icon').value) ? $('icon').value : TYPE_DEFAULTS[type].icon,
      note: noteVal,
      pinned: existing ? existing.pinned : false,
      createdAt: existing ? existing.createdAt : Date.now()
    };

    const orphanedFileId =
      existing && existing.type === 'file' && type !== 'file' && existing.fileId ? existing.fileId : '';

    if (existing) {
      entries[existingIndex] = item;
    } else {
      entries.unshift(item);
    }

    pendingFile = null;
    pendingFileMeta = null;
    revokeFileCacheEntry(item.id);
    if (item.type === 'file') {
      await ensureFileObjectUrl(item);
    }
    saveEntries();
    if (orphanedFileId) deleteFileBlob(orphanedFileId);
    $('dlg').close();
    const label = TYPE_DEFAULTS[type].label;
    toast(existing ? `${label} updated` : `${label} saved`);
  });

  /* ===== View Note / Photo / File Dialog ===== */
  const revokeActivePreviewUrl = () => {
    if (activePreviewUrl) {
      URL.revokeObjectURL(activePreviewUrl);
      activePreviewUrl = '';
    }
  };

  const downloadFileEntry = async (entry) => {
    if (!entry || entry.type !== 'file') return false;
    const blob = await getStoredBlobForEntry(entry);
    if (!blob) {
      toast('File content is not available in this browser');
      return false;
    }
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = entry.fileName || 'download';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
    return true;
  };

  const launchUrlInNewTab = (url) => {
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const openFileEntry = (entry) => {
    if (!entry || entry.type !== 'file') return;
    const cached = fileUrlCache.get(entry.id);
    if (cached && cached.sig === fileEntrySig(entry)) {
      if (cached.isBrowserTab) {
        launchUrlInNewTab(cached.url);
      } else {
        toast('Downloading file to open…');
        downloadFileEntry(entry);
      }
      return;
    }

    const tabMime = resolveBrowserTabMime(entry.fileName, entry.fileMime);
    if (!tabMime) {
      toast('Downloading file to open…');
      downloadFileEntry(entry);
      return;
    }

    // Open synchronously in the click gesture while IndexedDB finishes loading
    const tab = window.open('', '_blank');
    ensureFileObjectUrl(entry).then((res) => {
      if (!res || !res.url) {
        if (tab && !tab.closed) tab.close();
        toast('File content is not available in this browser');
        return;
      }
      if (!res.isBrowserTab) {
        if (tab && !tab.closed) tab.close();
        toast('Downloading file to open…');
        downloadFileEntry(entry);
        return;
      }
      if (tab && !tab.closed) {
        try {
          tab.location.replace(res.url);
          try {
            tab.opener = null;
          } catch {
            /* ignore */
          }
          return;
        } catch {
          try {
            tab.close();
          } catch {
            /* ignore */
          }
        }
      }
      openViewDialog(entry);
      toast('Pop-up blocked — previewed here instead');
    });
  };

  const openViewDialog = async (entry) => {
    revokeActivePreviewUrl();
    viewingEntryId = entry.id;
    $('viewTitle').textContent = entry.name;
    $('viewOpenBtn').hidden = entry.type !== 'file';
    $('viewDownloadBtn').hidden = entry.type !== 'file';
    const body = $('viewBody');
    if (entry.type === 'photo') {
      const validPhoto = safePhotoSrc(entry.photo);
      body.innerHTML = `${
        validPhoto
          ? `<img class="view-photo" src="${escapeHtml(validPhoto)}" alt="${escapeHtml(entry.name)}">`
          : '<p class="view-note">Photo unavailable</p>'
      }${entry.note ? `<p class="view-note">${escapeHtml(entry.note)}</p>` : ''}`;
      $('viewDlg').showModal();
      return;
    }
    if (entry.type === 'contact') {
      const lines = [
        entry.phone ? `Phone: ${entry.phone}` : '',
        entry.email ? `Email: ${entry.email}` : '',
        entry.note || ''
      ]
        .filter(Boolean)
        .join('\n');
      body.innerHTML = `<p class="view-note">${escapeHtml(lines || entry.name)}</p>`;
      $('viewDlg').showModal();
      return;
    }
    if (entry.type === 'file') {
      const ext = getFileExt(entry.fileName, entry.fileMime);
      const headerHtml = `<div class="file-card-row">
        <span class="file-ext">${escapeHtml(ext)}</span>
        <div class="file-meta">
          <div class="file-name">${escapeHtml(entry.fileName)}</div>
          <div class="file-size">${escapeHtml(formatFileSize(entry.fileSize))}${entry.fileMime ? ` · ${escapeHtml(entry.fileMime)}` : ''}</div>
        </div>
      </div>`;
      body.innerHTML = `${headerHtml}<p class="view-note" id="fileViewStatus">Loading preview…</p>${
        entry.note ? `<p class="view-note">${escapeHtml(entry.note)}</p>` : ''
      }`;
      $('viewDlg').showModal();

      const storedBlob = await getStoredBlobForEntry(entry);
      if (viewingEntryId !== entry.id || !$('viewDlg').open) return;

      const statusEl = $('fileViewStatus');
      if (!storedBlob) {
        if (statusEl) statusEl.textContent = 'File content not found in this browser. Re-attach the file via Edit.';
        return;
      }

      const mime = String(entry.fileMime || storedBlob.type || '').toLowerCase();
      if (mime === 'text/html' || ext === 'HTML' || ext === 'HTM') {
        const htmlBlob = new Blob([storedBlob], { type: 'text/html;charset=utf-8' });
        activePreviewUrl = URL.createObjectURL(htmlBlob);
        const frame = document.createElement('iframe');
        frame.className = 'view-pdf';
        frame.setAttribute('sandbox', 'allow-scripts allow-forms');
        frame.src = activePreviewUrl;
        frame.title = entry.fileName;
        if (statusEl) statusEl.replaceWith(frame);
      } else if (SAFE_IMAGE_MIMES.has(mime)) {
        activePreviewUrl = URL.createObjectURL(storedBlob);
        const img = document.createElement('img');
        img.className = 'view-photo';
        img.src = activePreviewUrl;
        img.alt = entry.name;
        if (statusEl) statusEl.replaceWith(img);
      } else if (mime === 'application/pdf' || ext === 'PDF') {
        const pdfBlob = mime === 'application/pdf' ? storedBlob : new Blob([storedBlob], { type: 'application/pdf' });
        activePreviewUrl = URL.createObjectURL(pdfBlob);
        const frame = document.createElement('iframe');
        frame.className = 'view-pdf';
        frame.src = activePreviewUrl;
        frame.title = entry.fileName;
        if (statusEl) statusEl.replaceWith(frame);
      } else if (mime.startsWith('video/')) {
        activePreviewUrl = URL.createObjectURL(storedBlob);
        const video = document.createElement('video');
        video.className = 'view-media';
        video.controls = true;
        video.src = activePreviewUrl;
        if (statusEl) statusEl.replaceWith(video);
      } else if (mime.startsWith('audio/')) {
        activePreviewUrl = URL.createObjectURL(storedBlob);
        const audio = document.createElement('audio');
        audio.className = 'view-media';
        audio.controls = true;
        audio.src = activePreviewUrl;
        if (statusEl) statusEl.replaceWith(audio);
      } else if ((mime.startsWith('text/') && mime !== 'text/html') || mime === 'application/json' || PREVIEW_TEXT_EXTS.has(ext)) {
        if (storedBlob.size <= 250 * 1024) {
          const textContent = await storedBlob.text();
          if (viewingEntryId !== entry.id || !$('viewDlg').open) return;
          const pre = document.createElement('pre');
          pre.className = 'view-note';
          pre.textContent = textContent;
          if (statusEl) statusEl.replaceWith(pre);
        } else if (statusEl) {
          statusEl.textContent = 'Large text file — select Download to view full contents.';
        }
      } else if (statusEl) {
        statusEl.textContent = 'Ready to download. Select Download below to open or save this file.';
      }
      return;
    }
    body.innerHTML = `<p class="view-note">${escapeHtml(entry.note || entry.url || entry.name)}</p>`;
    $('viewDlg').showModal();
  };

  $('viewCloseBtn').addEventListener('click', () => $('viewDlg').close());
  $('viewDoneBtn').addEventListener('click', () => $('viewDlg').close());
  $('viewDlg').addEventListener('close', revokeActivePreviewUrl);
  $('viewDlg').addEventListener('click', (ev) => {
    if (ev.target === $('viewDlg')) $('viewDlg').close();
  });
  $('viewOpenBtn').addEventListener('click', () => {
    const entry = entries.find((x) => x.id === viewingEntryId);
    if (entry) openFileEntry(entry);
  });
  $('viewDownloadBtn').addEventListener('click', async () => {
    const entry = entries.find((x) => x.id === viewingEntryId);
    if (entry) await downloadFileEntry(entry);
  });
  $('viewCopyBtn').addEventListener('click', async () => {
    const entry = entries.find((x) => x.id === viewingEntryId);
    if (!entry) return;
    const ok = await copyText(getCopyPayload(entry));
    toast(ok ? 'Copied' : 'Copy not available here');
  });

  /* ===== Delete Confirmation Dialog ===== */
  const openDeleteConfirm = (entry) => {
    pendingDeleteId = entry.id;
    $('confirmText').textContent = `Delete "${entry.name}" from your diary?`;
    $('confirmDlg').showModal();
    setTimeout(() => $('confirmCancelBtn').focus(), 40);
  };

  const closeDeleteConfirm = () => {
    pendingDeleteId = null;
    $('confirmDlg').close();
  };

  $('confirmCloseBtn').addEventListener('click', closeDeleteConfirm);
  $('confirmCancelBtn').addEventListener('click', closeDeleteConfirm);
  $('confirmDlg').addEventListener('click', (ev) => {
    if (ev.target === $('confirmDlg')) closeDeleteConfirm();
  });
  $('confirmOkBtn').addEventListener('click', () => {
    if (!pendingDeleteId) return;
    const victim = entries.find((x) => x.id === pendingDeleteId);
    entries = entries.filter((x) => x.id !== pendingDeleteId);
    closeDeleteConfirm();
    saveEntries();
    if (victim) {
      revokeFileCacheEntry(victim.id);
      if (victim.type === 'file' && victim.fileId) {
        deleteFileBlob(victim.fileId);
      }
    }
    toast('Item deleted');
  });

  /* ===== Clipboard Copy with file:// Fallback ===== */
  const copyText = async (text) => {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall through to execCommand fallback
      }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    document.body.removeChild(ta);
    return copied;
  };

  /* ===== Card Drag & Drop / Keyboard Reordering ===== */
  const reorderEntries = (draggedId, targetId) => {
    if (!draggedId || !targetId || draggedId === targetId) return false;

    if ($('sort').value !== 'custom') {
      entries = sortEntriesList(entries, $('sort').value);
      saveSortMode('custom');
    }

    const fromIndex = entries.findIndex((e) => e.id === draggedId);
    const toIndex = entries.findIndex((e) => e.id === targetId);
    if (fromIndex < 0 || toIndex < 0) return false;

    const moving = entries[fromIndex];
    const target = entries[toIndex];

    // Keep pinned cards grouped at the top; clamp cross-group drops to group boundary
    if (moving.pinned !== target.pinned) {
      const [removed] = entries.splice(fromIndex, 1);
      if (removed.pinned) {
        let lastPinned = -1;
        entries.forEach((e, idx) => {
          if (e.pinned) lastPinned = idx;
        });
        entries.splice(lastPinned + 1, 0, removed);
      } else {
        const firstUnpinned = entries.findIndex((e) => !e.pinned);
        entries.splice(firstUnpinned === -1 ? entries.length : firstUnpinned, 0, removed);
      }
      saveEntries();
      toast('Pinned items stay at the top');
      return true;
    }

    const [removed] = entries.splice(fromIndex, 1);
    const updatedTargetIndex = entries.findIndex((e) => e.id === targetId);
    const insertIndex = fromIndex < toIndex ? updatedTargetIndex + 1 : updatedTargetIndex;
    entries.splice(insertIndex, 0, removed);
    saveEntries();
    toast('Order saved');
    return true;
  };

  const clearDragVisuals = () => {
    $('grid')
      .querySelectorAll('.card.dragging, .card.drag-over')
      .forEach((el) => el.classList.remove('dragging', 'drag-over'));
  };

  $('grid').addEventListener('pointerdown', (ev) => {
    pointerDownBlocked = Boolean(ev.target.closest('a, button:not(.drag-handle), input, textarea, select'));
  });

  $('grid').addEventListener('dragstart', (ev) => {
    const card = ev.target.closest('.card[data-card-id]');
    if (!card || pointerDownBlocked) {
      ev.preventDefault();
      return;
    }
    draggedCardId = card.dataset.cardId;
    if (ev.dataTransfer) {
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', draggedCardId);
    }
    requestAnimationFrame(() => card.classList.add('dragging'));
  });

  $('grid').addEventListener('dragover', (ev) => {
    if (!draggedCardId) return;
    const targetCard = ev.target.closest('.card[data-card-id]');
    if (!targetCard || targetCard.dataset.cardId === draggedCardId) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
    $('grid')
      .querySelectorAll('.card.drag-over')
      .forEach((el) => {
        if (el !== targetCard) el.classList.remove('drag-over');
      });
    targetCard.classList.add('drag-over');
  });

  $('grid').addEventListener('drop', (ev) => {
    if (!draggedCardId) return;
    const targetCard = ev.target.closest('.card[data-card-id]');
    ev.preventDefault();
    const sourceId = draggedCardId;
    draggedCardId = null;
    clearDragVisuals();
    if (targetCard && targetCard.dataset.cardId !== sourceId) {
      reorderEntries(sourceId, targetCard.dataset.cardId);
    }
  });

  $('grid').addEventListener('dragend', () => {
    draggedCardId = null;
    pointerDownBlocked = false;
    clearDragVisuals();
  });

  // Touch drag fallback via the grip handle
  let touchDragSourceId = null;
  let touchDropTargetId = null;

  $('grid').addEventListener('pointerdown', (ev) => {
    if (ev.pointerType !== 'touch') return;
    const handle = ev.target.closest('.drag-handle[data-drag]');
    if (!handle) return;
    ev.preventDefault();
    touchDragSourceId = handle.dataset.drag;
    touchDropTargetId = null;
    const card = handle.closest('.card');
    if (card) card.classList.add('dragging');
    handle.setPointerCapture(ev.pointerId);
  });

  $('grid').addEventListener('pointermove', (ev) => {
    if (!touchDragSourceId) return;
    const hovered = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.card[data-card-id]');
    $('grid')
      .querySelectorAll('.card.drag-over')
      .forEach((el) => el.classList.remove('drag-over'));
    if (hovered && hovered.dataset.cardId !== touchDragSourceId) {
      touchDropTargetId = hovered.dataset.cardId;
      hovered.classList.add('drag-over');
    } else {
      touchDropTargetId = null;
    }
  });

  const finishTouchDrag = () => {
    if (!touchDragSourceId) return;
    const src = touchDragSourceId;
    const dst = touchDropTargetId;
    touchDragSourceId = null;
    touchDropTargetId = null;
    clearDragVisuals();
    if (dst) reorderEntries(src, dst);
  };

  $('grid').addEventListener('pointerup', finishTouchDrag);
  $('grid').addEventListener('pointercancel', finishTouchDrag);

  // Keyboard reordering when focused on a card's drag handle
  $('grid').addEventListener('keydown', (ev) => {
    const handle = ev.target.closest('.drag-handle[data-drag]');
    if (!handle) return;
    const delta =
      ev.key === 'ArrowLeft' || ev.key === 'ArrowUp'
        ? -1
        : ev.key === 'ArrowRight' || ev.key === 'ArrowDown'
          ? 1
          : 0;
    if (!delta) return;

    ev.preventDefault();
    const id = handle.dataset.drag;
    const visible = getFilteredSortedEntries();
    const pos = visible.findIndex((e) => e.id === id);
    const neighbor = visible[pos + delta];
    if (!neighbor) return;
    if (neighbor.pinned !== visible[pos].pinned) {
      toast('Pinned links stay at the top');
      return;
    }
    reorderEntries(id, neighbor.id);
  });

  $('grid').addEventListener('click', async (ev) => {
    const findByAttr = (attr) => {
      const btn = ev.target.closest(`[data-${attr}]`);
      return btn ? entries.find((x) => x.id === btn.dataset[attr]) : null;
    };

    let entry;
    if ((entry = findByAttr('open-file'))) {
      openFileEntry(entry);
    } else if ((entry = findByAttr('view'))) {
      openViewDialog(entry);
    } else if ((entry = findByAttr('download'))) {
      await downloadFileEntry(entry);
    } else if ((entry = findByAttr('pin'))) {
      entry.pinned = !entry.pinned;
      saveEntries();
      toast(entry.pinned ? 'Pinned to top' : 'Unpinned');
    } else if ((entry = findByAttr('copy'))) {
      const ok = await copyText(getCopyPayload(entry));
      toast(ok ? 'Copied to clipboard' : 'Copy not available here');
    } else if ((entry = findByAttr('edit'))) {
      openForm(entry);
    } else if ((entry = findByAttr('del'))) {
      openDeleteConfirm(entry);
    }
  });

  /* ===== Search, Sort, Keyboard Shortcut ===== */
  $('search').addEventListener('input', render);
  $('search').addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && $('search').value) {
      ev.stopPropagation();
      $('search').value = '';
      render();
  warmFileUrls();
    }
  });
  $('clearSearch').addEventListener('click', () => {
    $('search').value = '';
    render();
  warmFileUrls();
    $('search').focus();
  });
  if ($('typeFilter')) {
    $('typeFilter').addEventListener('change', render);
  }
  $('sort').addEventListener('change', () => {
    saveSortMode($('sort').value);
    render();
  warmFileUrls();
  });

  document.addEventListener('keydown', (ev) => {
    if (
      ev.key === '/' &&
      !ev.ctrlKey &&
      !ev.metaKey &&
      !ev.altKey &&
      !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '') &&
      !$('dlg').open &&
      !$('viewDlg').open &&
      !$('confirmDlg').open
    ) {
      ev.preventDefault();
      $('search').focus();
    }
  });

  /* ===== Backup Export & Import ===== */
  $('exportBtn').addEventListener('click', async () => {
    const out = [];
    let skippedLargeFiles = 0;
    for (const entry of entries) {
      if (entry.type === 'file') {
        const storedBlob = await getStoredBlobForEntry(entry);
        if (storedBlob && storedBlob.size <= MAX_EXPORT_FILE_BYTES) {
          try {
            const fileData = await blobToDataUrl(storedBlob);
            out.push({ ...entry, fileData });
            continue;
          } catch {
            skippedLargeFiles += 1;
          }
        } else if (storedBlob) {
          skippedLargeFiles += 1;
        }
      }
      out.push({ ...entry });
    }

    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'link-diary-backup.json';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast(
      skippedLargeFiles > 0
        ? `Backup downloaded (${skippedLargeFiles} large file${skippedLargeFiles > 1 ? 's' : ''} kept locally only)`
        : 'Backup downloaded'
    );
  });

  $('importBtn').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', (ev) => {
    const file = ev.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(reader.result);
        const rawList = Array.isArray(parsed)
          ? parsed
          : parsed && Array.isArray(parsed.entries)
            ? parsed.entries
            : null;
        if (!rawList) throw new Error('Invalid backup structure');

        const existingUrls = new Set(
          entries.filter((e) => e.type === 'link' && e.url).map((e) => normalizeUrlForCompare(e.url))
        );
        const existingSignatures = new Set(
          entries.map(
            (e) => `${e.type}|${e.name}|${e.phone}|${e.email}|${e.note}|${e.fileName || ''}|${e.fileSize || 0}`
          )
        );
        const existingIds = new Set(entries.map((e) => e.id));
        const existingFileIds = new Set(entries.filter((e) => e.fileId).map((e) => e.fileId));
        let added = 0;
        let skipped = 0;
        let missingFileBodies = 0;

        for (let idx = 0; idx < rawList.length; idx++) {
          const rawItem = rawList[idx];
          const sanitized = sanitizeEntry(rawItem, idx);
          if (!sanitized) {
            skipped += 1;
            continue;
          }
          if (sanitized.type === 'link') {
            const compareKey = normalizeUrlForCompare(sanitized.url);
            if (existingUrls.has(compareKey)) {
              skipped += 1;
              continue;
            }
            existingUrls.add(compareKey);
          } else {
            const sig = `${sanitized.type}|${sanitized.name}|${sanitized.phone}|${sanitized.email}|${sanitized.note}|${
              sanitized.fileName || ''
            }|${sanitized.fileSize || 0}`;
            if (existingSignatures.has(sig)) {
              skipped += 1;
              continue;
            }
            existingSignatures.add(sig);
          }
          while (existingIds.has(sanitized.id)) sanitized.id = makeId();
          existingIds.add(sanitized.id);

          if (sanitized.type === 'file') {
            let targetFileId = sanitized.fileId || sanitized.id;
            while (existingFileIds.has(targetFileId)) targetFileId = makeId();
            sanitized.fileId = targetFileId;
            existingFileIds.add(targetFileId);

            if (typeof rawItem.fileData === 'string' && rawItem.fileData.startsWith('data:')) {
              const restoredBlob = dataUrlToBlob(rawItem.fileData, sanitized.fileMime);
              if (restoredBlob) {
                try {
                  await putFileBlob(targetFileId, restoredBlob, {
                    name: sanitized.fileName,
                    type: sanitized.fileMime,
                    size: restoredBlob.size || sanitized.fileSize
                  });
                  delete sanitized.fileData;
                } catch {
                  if (!sanitized.fileData) missingFileBodies += 1;
                }
              } else {
                missingFileBodies += 1;
              }
            } else {
              missingFileBodies += 1;
            }
          }

          entries.push(sanitized);
          added += 1;
        }

        saveEntries();
        warmFileUrls();
        if (added > 0 && missingFileBodies > 0) {
          toast(`${added} imported (${missingFileBodies} file${missingFileBodies > 1 ? 's' : ''} need re-attach)`);
        } else if (added > 0 && skipped > 0) {
          toast(`${added} item${added > 1 ? 's' : ''} imported (${skipped} skipped)`);
        } else if (added > 0) {
          toast(`${added} item${added > 1 ? 's' : ''} imported`);
        } else {
          toast('Nothing new to import');
        }
      } catch {
        toast('Not a valid backup file');
      }
    };
    reader.readAsText(file);
    ev.target.value = '';
  });

  render();
  warmFileUrls();

  /* ===== WALL-E Bot: Reactive Moods, Care, Priority Persistent Reminders, Quiz ===== */
  const WATER_GOAL_ML = 2500;
  const GLASS_ML = 250;
  const REPEAT_MODES = ['none', 'daily', 'weekly', 'monthly'];
  const PRIORITY_LEVELS = ['normal', 'high', 'urgent'];
  const PRIORITY_RANK = { urgent: 3, high: 2, normal: 1 };
  const RE_REMIND_MS = {
    urgent: 2 * 60000,
    high: 5 * 60000,
    normal: 10 * 60000
  };

  const buddyRoot = $('bd');
  const buddyBox = $('bb');
  const buddyAvatar = $('av');
  const buddyBadge = $('avBadge');
  let audioCtx = null;

  const dayKey = () => new Date().toLocaleDateString('en-CA');

  const sanitizeTask = (raw) => {
    if (!raw || typeof raw !== 'object' || typeof raw.t !== 'string') return null;
    const text = raw.t.trim().slice(0, 120);
    if (!text) return null;
    const repeat = REPEAT_MODES.includes(raw.repeat) ? raw.repeat : 'none';
    const priority = PRIORITY_LEVELS.includes(raw.priority) ? raw.priority : 'normal';
    const dueAt = Number.isFinite(raw.dueAt) && raw.dueAt > 0 ? raw.dueAt : null;
    const snoozedUntil = Number.isFinite(raw.snoozedUntil) && raw.snoozedUntil > 0 ? raw.snoozedUntil : null;
    const dayOfMonth = Number.isInteger(raw.dayOfMonth) && raw.dayOfMonth >= 1 && raw.dayOfMonth <= 31 ? raw.dayOfMonth : null;
    const remindedAt = Number.isFinite(raw.remindedAt) && raw.remindedAt > 0 ? raw.remindedAt : null;
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : makeId(),
      t: text,
      done: Boolean(raw.done),
      dueAt,
      repeat,
      priority,
      snoozedUntil,
      dayOfMonth,
      remindedAt
    };
  };

  const loadBuddyState = () => {
    const fallback = { date: dayKey(), water: 0, meals: {}, tasks: [], notifyEnabled: true, soundEnabled: true };
    try {
      const parsed = JSON.parse(localStorage.getItem(BUDDY_KEY) || '{}');
      if (!parsed || typeof parsed !== 'object') return fallback;
      return {
        date: typeof parsed.date === 'string' ? parsed.date : dayKey(),
        water: Number.isFinite(parsed.water) && parsed.water >= 0 ? parsed.water : 0,
        meals: parsed.meals && typeof parsed.meals === 'object' && !Array.isArray(parsed.meals) ? parsed.meals : {},
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks.map(sanitizeTask).filter(Boolean) : [],
        notifyEnabled: parsed.notifyEnabled !== false,
        soundEnabled: parsed.soundEnabled !== false
      };
    } catch {
      return fallback;
    }
  };

  const B = loadBuddyState();

  const getDueTasks = (nowMs = Date.now()) =>
    B.tasks
      .filter((t) => !t.done && t.dueAt && t.dueAt <= nowMs)
      .sort((a, b) => (PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority]) || (a.dueAt - b.dueAt));

  const getWalleStatus = (nowMs = Date.now()) => {
    const h = new Date(nowMs).getHours();
    const dueTasks = getDueTasks(nowMs);
    const urgentDue = dueTasks.filter((t) => t.priority === 'urgent');
    const openCount = B.tasks.filter((t) => !t.done).length;
    const waterDone = B.water >= WATER_GOAL_ML;

    if (dueTasks.length > 0) {
      return {
        mood: 'alert',
        label: urgentDue.length ? `🔥 ${urgentDue.length} Urgent Due` : `⏰ ${dueTasks.length} Reminder${dueTasks.length > 1 ? 's' : ''} Due`
      };
    }
    if (h >= 22 || h < 5) {
      return { mood: 'sleepy', label: '🌙 Night Shift' };
    }
    if (waterDone || (B.tasks.length > 0 && openCount === 0)) {
      return { mood: 'proud', label: '✨ All Caught Up' };
    }
    if (h < 12) return { mood: 'happy', label: '☀️ Morning Ready' };
    if (h < 17) return { mood: 'happy', label: '🌤️ Focus Mode' };
    return { mood: 'happy', label: '🌆 Evening Check' };
  };

  const updateWalleMood = () => {
    const nowMs = Date.now();
    const dueTasks = getDueTasks(nowMs);
    const dueCount = dueTasks.length;
    const { mood } = getWalleStatus(nowMs);

    if (buddyRoot) {
      buddyRoot.dataset.mood = mood;
    }

    const waterRatio = Math.min(1, B.water / WATER_GOAL_ML);
    const doneRatio = B.tasks.length ? B.tasks.filter((t) => t.done).length / B.tasks.length : 0.5;
    const charge = Math.round(((waterRatio + doneRatio) / 2) * 3);
    const barColor = mood === 'alert' ? '#fb7185' : mood === 'sleepy' ? '#f2b84b' : '#2dd4bf';
    ['walleBar1', 'walleBar2', 'walleBar3'].forEach((barId, idx) => {
      const bar = $(barId);
      if (bar) bar.setAttribute('fill', idx < Math.max(1, charge) ? barColor : '#475569');
    });

    buddyBadge.hidden = dueCount === 0;
    buddyBadge.textContent = dueCount > 9 ? '9+' : String(dueCount);
    buddyAvatar.setAttribute(
      'aria-label',
      dueCount > 0 ? `Talk to Wticky (${dueCount} reminder${dueCount > 1 ? 's' : ''} due)` : 'Talk to Wticky'
    );

    if (dueCount > 0) {
      const hasUrgent = dueTasks.some((t) => t.priority === 'urgent');
      document.title = `⏰ (${dueCount}) ${hasUrgent ? 'URGENT ' : ''}Reminder — Link Diary`;
    } else {
      document.title = 'Link Diary';
    }
  };

  const saveBuddy = () => {
    try {
      localStorage.setItem(BUDDY_KEY, JSON.stringify(B));
    } catch {
      // Ignore storage restrictions
    }
    updateWalleMood();
  };

  const ensureToday = () => {
    const today = dayKey();
    if (B.date !== today) {
      B.date = today;
      B.water = 0;
      B.meals = {};
      saveBuddy();
    }
  };
  ensureToday();
  updateWalleMood();
  onEntriesChanged = updateWalleMood;

  const currentDecimalHour = () => {
    const now = new Date();
    return now.getHours() + now.getMinutes() / 60;
  };

  const greetText = () => {
    const h = new Date().getHours();
    if (h >= 5 && h < 12) return `Hi ${activeAddress}, Good morning!`;
    if (h >= 12 && h < 17) return `Hi ${activeAddress}, Good afternoon!`;
    if (h >= 17 && h <= 23) return `Hi ${activeAddress}, Good evening!`;
    return `Hello ${activeAddress}, working late tonight?`;
  };

  const MEALS = [
    ['breakfast', 'breakfast', '🍳', 7, 11],
    ['lunch', 'lunch', '🍛', 12, 16],
    ['snacks', 'evening snacks', '☕', 16, 18.5],
    ['dinner', 'dinner', '🍽️', 19, 23]
  ];

  const dueMeals = () => {
    const hourNow = currentDecimalHour();
    return MEALS.filter((m) => hourNow >= m[3] && hourNow < m[4] && !B.meals[m[0]]);
  };

  const daysUntilDayOfMonth = (dayNum) => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let target = new Date(now.getFullYear(), now.getMonth(), dayNum);
    if (target < todayStart) {
      target = new Date(now.getFullYear(), now.getMonth() + 1, dayNum);
    }
    return Math.round((target - todayStart) / 86400000);
  };

  const formatDueIn = (days) => (days === 0 ? 'due today' : `in ${days} day${days === 1 ? '' : 's'}`);

  /* ===== Natural-Language & Custom Task Reminder Helpers ===== */
  const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

  const buildMonthlyDate = (year, month, dayOfMonth, hour, minute) => {
    const lastDay = new Date(year, month + 1, 0).getDate();
    return new Date(year, month, Math.min(dayOfMonth, lastDay), hour, minute, 0, 0);
  };

  const formatDateTimeLocalValue = (ts) => {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const formatDueAt = (ts) => {
    const target = new Date(ts);
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate());
    const diffDays = Math.round((startOfTarget - startOfToday) / 86400000);
    const timeStr = target.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

    if (diffDays === 0) return `Today, ${timeStr}`;
    if (diffDays === 1) return `Tomorrow, ${timeStr}`;
    if (diffDays === -1) return `Yesterday, ${timeStr}`;
    const dateStr = target.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    return `${dateStr}, ${timeStr}`;
  };

  const formatRepeatLabel = (repeat) => {
    if (repeat === 'daily') return 'Daily';
    if (repeat === 'weekly') return 'Weekly';
    if (repeat === 'monthly') return 'Monthly';
    return '';
  };

  const formatTaskMeta = (task, nowMs = Date.now()) => {
    if (!task.dueAt) return '';
    const repeatTag = formatRepeatLabel(task.repeat);
    const repeatSuffix = repeatTag ? ` · 🔁 ${repeatTag}` : '';
    if (!task.done && task.dueAt <= nowMs) {
      const overdueMin = Math.floor((nowMs - task.dueAt) / 60000);
      const status =
        overdueMin < 1
          ? 'Due now!'
          : overdueMin < 60
            ? `Overdue by ${overdueMin}m`
            : overdueMin < 1440
              ? `Overdue by ${Math.floor(overdueMin / 60)}h`
              : `Overdue (${formatDueAt(task.dueAt)})`;
      return `⏰ ${status}${repeatSuffix}`;
    }
    return `⏰ ${formatDueAt(task.dueAt)}${repeatSuffix}`;
  };

  const computeNextOccurrence = (task, nowMs = Date.now()) => {
    const base = new Date(task.dueAt || nowMs);
    const hour = base.getHours();
    const minute = base.getMinutes();

    if (task.repeat === 'daily') {
      const next = new Date(base.getTime());
      do {
        next.setDate(next.getDate() + 1);
      } while (next.getTime() <= nowMs);
      return next.getTime();
    }

    if (task.repeat === 'weekly') {
      const next = new Date(base.getTime());
      do {
        next.setDate(next.getDate() + 7);
      } while (next.getTime() <= nowMs);
      return next.getTime();
    }

    if (task.repeat === 'monthly') {
      const targetDay = task.dayOfMonth || base.getDate();
      let monthOffset = 1;
      let next = buildMonthlyDate(base.getFullYear(), base.getMonth() + monthOffset, targetDay, hour, minute);
      while (next.getTime() <= nowMs) {
        monthOffset += 1;
        next = buildMonthlyDate(base.getFullYear(), base.getMonth() + monthOffset, targetDay, hour, minute);
      }
      return next.getTime();
    }

    return null;
  };

  const cleanInstructionTitle = (text, fallback) => {
    const cleaned = text
      .replace(/\s+/g, ' ')
      .replace(/^[\s,:-]+|[\s,:-]+$/g, '')
      .replace(/\b(?:remind\s+me(?:\s+to)?|set\s+(?:a\s+)?reminder(?:\s+to|\s+for)?)\s*/i, '')
      .replace(/\s+(?:at|on|for|by)$/i, '')
      .trim();
    return (cleaned.length >= 2 ? cleaned : fallback).slice(0, 120);
  };

  const parseInstruction = (rawText, nowMs = Date.now()) => {
    const trimmed = String(rawText ?? '').trim();
    if (!trimmed) {
      return { title: '', dueAt: null, repeat: 'none', priority: 'normal', dayOfMonth: null, matchedText: false };
    }

    let working = trimmed;
    let repeat = 'none';
    let priority = 'normal';
    let dayOfMonth = null;
    let hasSignal = false;
    let dayOffset = 0;
    let explicitDay = false;
    let weekdayIndex = null;
    let forceNextWeek = false;
    let clockHour = null;
    let clockMinute = null;

    const consume = (regex, handler) => {
      const m = working.match(regex);
      if (!m) return false;
      handler(m);
      working = working.replace(m[0], ' ');
      return true;
    };

    // 0. Priority keywords & immediate trigger
    if (consume(/\b(?:urgent|asap|critical|p1)\b|!!+/i, () => {})) {
      priority = 'urgent';
    } else if (consume(/\b(?:high(?:\s+priority)?|important|priority|p2)\b|!/i, () => {})) {
      priority = 'high';
    }

    if (consume(/\b(?:right\s+now|immediately|now)\b/i, () => {})) {
      return {
        title: cleanInstructionTitle(working, trimmed),
        dueAt: nowMs + 5000,
        repeat: 'none',
        priority,
        dayOfMonth: null,
        matchedText: true
      };
    }

    // 1. Compound relative offset: "in 1h 30m"
    if (
      consume(
        /\b(?:in|after)\s+(\d+)\s*h(?:ours?|rs?)?\s*(?:and\s*)?(\d+)\s*m(?:in(?:ute)?s?)?\b/i,
        (m) => {
          const mins = Number(m[1]) * 60 + Number(m[2]);
          if (mins > 0) {
            hasSignal = true;
            dayOffset = mins;
          }
        }
      )
    ) {
      const relativeDue = nowMs + dayOffset * 60000;
      return {
        title: cleanInstructionTitle(working, trimmed),
        dueAt: relativeDue,
        repeat: 'none',
        priority,
        dayOfMonth: null,
        matchedText: true
      };
    }

    // 2. Simple relative offset: "in 20 mins", "after 2 hours", "in 15m", "in 2 days"
    let relativeMs = 0;
    if (
      consume(
        /\b(?:in|after)\s+(\d+(?:\.\d+)?)\s*(min(?:ute)?s?|m|hours?|hrs?|h|days?|d)\b/i,
        (m) => {
          const amount = Number(m[1]);
          const unit = m[2].toLowerCase();
          if (amount > 0) {
            if (unit.startsWith('d')) relativeMs = amount * 86400000;
            else if (unit.startsWith('h')) relativeMs = amount * 3600000;
            else relativeMs = amount * 60000;
          }
        }
      ) &&
      relativeMs > 0
    ) {
      return {
        title: cleanInstructionTitle(working, trimmed),
        dueAt: nowMs + Math.round(relativeMs),
        repeat: 'none',
        priority,
        dayOfMonth: null,
        matchedText: true
      };
    }

    // 3. Recurrence keywords
    consume(/\b(?:every\s*day|everyday|daily)\b/i, () => {
      repeat = 'daily';
      hasSignal = true;
    });
    consume(/\b(?:every\s*week|weekly)\b/i, () => {
      repeat = 'weekly';
      hasSignal = true;
    });
    consume(/\b(?:every\s*month|monthly)\b/i, () => {
      repeat = 'monthly';
      hasSignal = true;
    });

    // 4. Day of month: "on 7th", "every 15th"
    consume(/\b(?:(every)|on)\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\b/i, (m) => {
      const dayNum = Number(m[2]);
      if (dayNum >= 1 && dayNum <= 31) {
        dayOfMonth = dayNum;
        if (m[1]) repeat = 'monthly';
        hasSignal = true;
      }
    });

    // 5. Day words & weekdays
    if (consume(/\b(?:tomorrow|tmrw)\b/i, () => {})) {
      dayOffset = 1;
      explicitDay = true;
      hasSignal = true;
    } else if (consume(/\btoday\b/i, () => {})) {
      dayOffset = 0;
      explicitDay = true;
      hasSignal = true;
    } else {
      consume(
        /\b(?:(every|next)\s+|on\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i,
        (m) => {
          const mod = (m[1] || '').toLowerCase();
          weekdayIndex = WEEKDAYS.indexOf(m[2].toLowerCase());
          if (mod === 'every') repeat = 'weekly';
          if (mod === 'next') forceNextWeek = true;
          hasSignal = true;
        }
      );
    }

    // 6. Clock times: 12-hour ("5 pm", "5:30pm"), 24-hour ("16:30"), or "at 5"
    const consumed12h = consume(
      /\b(?:at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/i,
      (m) => {
        let hr = Number(m[1]);
        const mn = m[2] ? Number(m[2]) : 0;
        if (hr >= 1 && hr <= 12 && mn >= 0 && mn <= 59) {
          const isPm = m[3].toLowerCase().startsWith('p');
          if (isPm && hr < 12) hr += 12;
          if (!isPm && hr === 12) hr = 0;
          clockHour = hr;
          clockMinute = mn;
          hasSignal = true;
        }
      }
    );

    if (!consumed12h) {
      const consumed24h = consume(/\b(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)\b/i, (m) => {
        clockHour = Number(m[1]);
        clockMinute = Number(m[2]);
        hasSignal = true;
      });

      if (!consumed24h) {
        consume(/\bat\s+(\d{1,2})\b/i, (m) => {
          const hr = Number(m[1]);
          if (hr >= 0 && hr <= 23) {
            const now = new Date(nowMs);
            if (!explicitDay && hr >= 1 && hr <= 11) {
              const amCandidate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hr, 0, 0, 0).getTime();
              const pmCandidate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hr + 12, 0, 0, 0).getTime();
              clockHour = amCandidate <= nowMs && pmCandidate > nowMs ? hr + 12 : hr;
            } else {
              clockHour = hr;
            }
            clockMinute = 0;
            hasSignal = true;
          }
        });
      }
    }

    if (!hasSignal) {
      return {
        title: cleanInstructionTitle(working, trimmed),
        dueAt: null,
        repeat: 'none',
        priority,
        dayOfMonth: null,
        matchedText: false
      };
    }

    const now = new Date(nowMs);
    const hour = clockHour !== null ? clockHour : 9;
    const minute = clockMinute !== null ? clockMinute : clockHour !== null ? 0 : 30;
    let target;

    if (dayOfMonth !== null) {
      let monthShift = 0;
      target = buildMonthlyDate(now.getFullYear(), now.getMonth(), dayOfMonth, hour, minute);
      while (target.getTime() <= nowMs) {
        monthShift += 1;
        target = buildMonthlyDate(now.getFullYear(), now.getMonth() + monthShift, dayOfMonth, hour, minute);
      }
    } else if (weekdayIndex !== null) {
      let delta = (weekdayIndex - now.getDay() + 7) % 7;
      if (forceNextWeek && delta === 0) delta = 7;
      target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + delta, hour, minute, 0, 0);
      if (target.getTime() <= nowMs) {
        target.setDate(target.getDate() + 7);
      }
    } else {
      target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, hour, minute, 0, 0);
      if (target.getTime() <= nowMs) {
        if (explicitDay && dayOffset === 0 && clockHour === null) {
          target = new Date(nowMs + 3600000);
        } else if (!explicitDay) {
          if (repeat === 'weekly') target.setDate(target.getDate() + 7);
          else if (repeat === 'monthly') target = buildMonthlyDate(now.getFullYear(), now.getMonth() + 1, now.getDate(), hour, minute);
          else target.setDate(target.getDate() + 1);
        }
      }
    }

    return {
      title: cleanInstructionTitle(working, trimmed),
      dueAt: target.getTime(),
      repeat,
      priority,
      dayOfMonth,
      matchedText: true
    };
  };

  const resolveTaskInput = () => {
    const input = $('tin');
    const presetEl = $('trem');
    const prioEl = $('tprio');
    const repeatEl = $('trepeat');
    const customEl = $('tcustom');
    const nowMs = Date.now();
    const rawText = input ? input.value.trim() : '';
    const parsed = parseInstruction(rawText, nowMs);

    const preset = presetEl ? presetEl.value : '';
    const prioChoice = prioEl ? prioEl.value : 'normal';
    const repeatChoice = repeatEl ? repeatEl.value : 'none';

    let dueAt = parsed.dueAt;
    let fromControl = false;

    if (preset === '5m') {
      dueAt = nowMs + 5 * 60000;
      fromControl = true;
    } else if (preset === '15m') {
      dueAt = nowMs + 15 * 60000;
      fromControl = true;
    } else if (preset === '30m') {
      dueAt = nowMs + 30 * 60000;
      fromControl = true;
    } else if (preset === '1h') {
      dueAt = nowMs + 60 * 60000;
      fromControl = true;
    } else if (preset === '2h') {
      dueAt = nowMs + 120 * 60000;
      fromControl = true;
    } else if (preset === 'today17') {
      const d = new Date(nowMs);
      d.setHours(17, 0, 0, 0);
      if (d.getTime() <= nowMs) d.setDate(d.getDate() + 1);
      dueAt = d.getTime();
      fromControl = true;
    } else if (preset === 'tom9') {
      const d = new Date(nowMs);
      d.setDate(d.getDate() + 1);
      d.setHours(9, 30, 0, 0);
      dueAt = d.getTime();
      fromControl = true;
    } else if (preset === 'custom' && customEl && customEl.value) {
      const ts = new Date(customEl.value).getTime();
      if (Number.isFinite(ts) && ts > 0) {
        dueAt = ts;
        fromControl = true;
      }
    }

    const repeat = repeatChoice !== 'none' ? repeatChoice : parsed.repeat;
    const priority = prioChoice !== 'normal' ? prioChoice : parsed.priority;
    if (!dueAt && repeat !== 'none') {
      const d = new Date(nowMs);
      d.setHours(9, 30, 0, 0);
      if (d.getTime() <= nowMs) d.setDate(d.getDate() + 1);
      dueAt = d.getTime();
    }

    return {
      title: parsed.title || rawText.slice(0, 120),
      dueAt,
      repeat,
      priority,
      dayOfMonth: parsed.dayOfMonth || (repeat === 'monthly' && dueAt ? new Date(dueAt).getDate() : null),
      fromText: !fromControl && parsed.matchedText
    };
  };

  const updateTaskPreview = () => {
    const presetEl = $('trem');
    const customEl = $('tcustom');
    const previewEl = $('tprev');
    if (!presetEl || !previewEl) return;

    if (customEl) {
      const showCustom = presetEl.value === 'custom';
      customEl.hidden = !showCustom;
      if (showCustom && !customEl.value) {
        customEl.value = formatDateTimeLocalValue(Date.now() + 3600000);
      }
    }

    const resolved = resolveTaskInput();
    const prioLabel =
      resolved.priority === 'urgent' ? '🔥 Urgent · ' : resolved.priority === 'high' ? '⚡ High · ' : '';
    if (resolved.dueAt) {
      const repeatTag = formatRepeatLabel(resolved.repeat);
      const sourceNote = resolved.fromText ? ' (from your text)' : '';
      previewEl.textContent = `⏰ ${prioLabel}Will remind: ${formatDueAt(resolved.dueAt)}${repeatTag ? ` · 🔁 ${repeatTag}` : ''}${sourceNote}`;
      previewEl.classList.add('active');
    } else if (prioLabel) {
      previewEl.textContent = `${prioLabel}Pick a timer or write "in 5m" / "now" / "at 5 pm" to repeat until Over & Done.`;
      previewEl.classList.add('active');
    } else {
      previewEl.textContent = 'Tip: write "urgent in 15m", "at 5 pm", "now", "daily 9 am", or pick a timer.';
      previewEl.classList.remove('active');
    }
  };

  const QUIZ = [
    ['Which Excel function returns a list of unique values without a pivot table?', 'UNIQUE. Combine it with SORT and FILTER for dynamic reports.'],
    ["Which shortcut inserts today's date in an Excel cell?", 'Ctrl + ; (semicolon).'],
    ['If one glass is 250 ml, how many glasses make 2.5 litres?', '10 glasses.'],
    ['Which shortcut turns a data range into an Excel Table?', 'Ctrl + T.'],
    ['What has keys but cannot open a single lock?', 'A keyboard.'],
    ['Which lookup keeps working when someone inserts a column in the source data?', 'XLOOKUP (or INDEX/MATCH). They do not depend on a column number like VLOOKUP does.'],
    ['Which Power Query option combines many monthly attendance files saved in one folder?', 'Get Data > From Folder > Combine & Transform.'],
    ['What is the usual employee PF contribution rate on PF wages?', '12% (verify current rules and wage ceiling before applying).'],
    ['Which Excel function sums values matching multiple conditions?', 'SUMIFS(sum_range, criteria_range1, criteria1, ...).'],
    ['Which shortcut opens the Format Cells dialog in Excel?', 'Ctrl + 1.'],
    ['In EPFO compliance, what does ECR stand for?', 'Electronic Challan cum Return.'],
    ['Which Power Query step removes unwanted header rows from the top of an imported sheet?', 'Home > Remove Rows > Remove Top Rows.'],
    ['Which shortcut selects the entire current data block in Excel?', 'Ctrl + A (or Ctrl + Shift + *).'],
    ['Quick focus check: What is the ONE task that will make today a win if you finish it?', 'Type that task under 📋 Work & Reminders with a time (e.g. "at 4 pm") so I can remind you!']
  ];

  const ROTATION = ['meal', 'water', 'work', 'analysis', 'stat', 'quiz'];
  let lastQuizIndex = -1;
  let rotationIndex = 0;
  let activeAddress = Math.random() < 0.5 ? 'Jack' : 'Boss';

  const nextAddress = () => {
    activeAddress = activeAddress === 'Jack' ? 'Boss' : 'Jack';
    return activeAddress;
  };

  const setBuddyHiddenInSession = (hidden) => {
    try {
      if (hidden) sessionStorage.setItem(BUDDY_HIDDEN_KEY, '1');
      else sessionStorage.removeItem(BUDDY_HIDDEN_KEY);
    } catch {
      // Ignore sessionStorage restrictions
    }
  };

  const isBuddyHiddenInSession = () => {
    try {
      return sessionStorage.getItem(BUDDY_HIDDEN_KEY) === '1';
    } catch {
      return false;
    }
  };

  const isNotifyActive = () =>
    typeof Notification !== 'undefined' && Notification.permission === 'granted' && B.notifyEnabled;

  const playWalleChirp = (priority = 'normal') => {
    if (!B.soundEnabled) return;
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    try {
      if (!audioCtx) audioCtx = new AudioCtor();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      const notes = priority === 'urgent' ? [660, 880, 990] : priority === 'high' ? [580, 820] : [520, 740];
      notes.forEach((freq, idx) => {
        const start = audioCtx.currentTime + idx * 0.11;
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.07, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.1);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(start);
        osc.stop(start + 0.11);
      });
    } catch {
      // Ignore autoplay restrictions before user gesture
    }
  };

  const sendDesktopAlert = (task) => {
    if (!isNotifyActive()) return;
    const titlePrefix =
      task.priority === 'urgent'
        ? '🔥 URGENT Reminder — Wticky'
        : task.priority === 'high'
          ? '⚡ High Priority — Wticky'
          : '🤖 Wticky Reminder — Link Diary';
    try {
      new Notification(titlePrefix, {
        body: task.t,
        icon: './icons/icon-192.png',
        tag: `link-diary-task-${task.id}`,
        requireInteraction: task.priority === 'urgent'
      });
    } catch {
      // Ignore environments where Notification constructor is restricted
    }
  };

  const setBuddyOpen = (isOpen) => {
    buddyBox.classList.toggle('open', isOpen);
    buddyAvatar.setAttribute('aria-expanded', String(isOpen));
  };

  const drawBuddy = (card) => {
    ensureToday();
    const actionButtons = (card.acts || [])
      .map(
        (act, idx) =>
          `<button type="button" class="b sm ${act[1] || ''}" data-a="${idx}">${escapeHtml(act[0])}</button>`
      )
      .join('');

    const notifActive = isNotifyActive();
    const notifTitle = notifActive ? 'Desktop alerts on (click to mute)' : 'Enable desktop reminder alerts';
    const soundTitle = B.soundEnabled ? 'Chime on (click to mute)' : 'Chime muted (click to enable)';
    const { label: statusLabel } = getWalleStatus();

    buddyBox.innerHTML = `<div class="walle-head-pill">🤖 Wticky · ${escapeHtml(statusLabel)}</div>
      <p class="bt">${card.msg}</p>${card.extra || ''}<div class="ba">${actionButtons}</div>
      <div class="bm">
        <button type="button" class="b sm" data-m="water" title="Water" aria-label="Water tracker"><span aria-hidden="true">💧</span></button>
        <button type="button" class="b sm" data-m="work" title="Work & Reminders" aria-label="Work and reminders"><span aria-hidden="true">📋</span></button>
        <button type="button" class="b sm" data-m="analysis" title="Deep analysis" aria-label="Workspace and task analysis"><span aria-hidden="true">📊</span></button>
        <button type="button" class="b sm" data-m="quiz" title="Ask me a question" aria-label="Ask me a question"><span aria-hidden="true">🎲</span></button>
        <button type="button" class="b sm ${notifActive ? 'notif-on' : ''}" data-m="notif" title="${notifTitle}" aria-label="${notifTitle}" aria-pressed="${notifActive}"><span aria-hidden="true">🔔</span></button>
        <button type="button" class="b sm ${B.soundEnabled ? 'notif-on' : ''}" data-m="sound" title="${soundTitle}" aria-label="${soundTitle}" aria-pressed="${B.soundEnabled}"><span aria-hidden="true">${B.soundEnabled ? '🔊' : '🔇'}</span></button>
        <button type="button" class="b sm" data-m="next">Next ▶</button>
        <button type="button" class="b sm" data-m="x" title="Hide" aria-label="Hide Wticky"><span aria-hidden="true">✕</span></button>
      </div>`;
    buddyBox.cur = card;
    setBuddyHiddenInSession(false);
    setBuddyOpen(true);
    updateWalleMood();
  };

  const sayBuddy = (message) => drawBuddy({ msg: message, acts: [['Next ▶', 'pri', nextCard]] });

  const addBuddyTask = () => {
    const input = $('tin');
    if (!input || !input.value.trim()) return;
    const resolved = resolveTaskInput();
    if (!resolved.title) return;

    B.tasks.push({
      id: makeId(),
      t: resolved.title,
      done: false,
      dueAt: resolved.dueAt,
      repeat: resolved.repeat,
      priority: resolved.priority,
      snoozedUntil: null,
      dayOfMonth: resolved.dayOfMonth,
      remindedAt: null
    });
    saveBuddy();
    if (resolved.dueAt) {
      toast(`Reminder set: ${formatDueAt(resolved.dueAt)}`);
    }
    drawBuddy(cards.work());
    const refreshed = $('tin');
    if (refreshed) refreshed.focus();
  };

  const getNextDueReminder = (nowMs = Date.now()) => {
    const due = B.tasks
      .filter((t) => {
        if (t.done || !t.dueAt || t.dueAt > nowMs) return false;
        if (t.snoozedUntil && t.snoozedUntil > nowMs) return false;
        if (!t.remindedAt) return true;
        const cooldown = RE_REMIND_MS[t.priority] || RE_REMIND_MS.normal;
        return nowMs - t.remindedAt >= cooldown;
      })
      .sort((a, b) => (PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority]) || (a.dueAt - b.dueAt));
    return due[0] || null;
  };

  const completeReminderTask = (task) => {
    const nowMs = Date.now();
    task.snoozedUntil = null;
    if (task.repeat !== 'none') {
      task.dueAt = computeNextOccurrence(task, nowMs);
      task.remindedAt = null;
      saveBuddy();
      sayBuddy(`✅ Over & Done, ${nextAddress()}! Next ${task.repeat} reminder: ${formatDueAt(task.dueAt)}`);
    } else {
      task.done = true;
      saveBuddy();
      sayBuddy(`✅ Over & Done, ${nextAddress()}! "${escapeHtml(task.t)}" completed.`);
    }
  };

  const snoozeReminderTask = (task, minutes) => {
    const until = Date.now() + minutes * 60000;
    task.dueAt = until;
    task.snoozedUntil = until;
    task.remindedAt = null;
    saveBuddy();
    sayBuddy(`⏰ Got it, ${nextAddress()}. Snoozed until ${formatDueAt(until)}.`);
  };

  const triggerReminder = (task) => {
    task.remindedAt = Date.now();
    task.snoozedUntil = null;
    saveBuddy();
    nextAddress();
    playWalleChirp(task.priority);
    sendDesktopAlert(task);
    drawBuddy(cards.reminder(task));
  };

  const isUserBusy = () => {
    const activeId = document.activeElement?.id || '';
    return (
      $('dlg').open ||
      $('viewDlg').open ||
      $('confirmDlg').open ||
      ['search', 'tin', 'trem', 'tprio', 'trepeat', 'tcustom'].includes(activeId)
    );
  };

  const checkDueReminders = () => {
    ensureToday();
    updateWalleMood();
    if (isUserBusy()) {
      return false;
    }
    const dueTask = getNextDueReminder(Date.now());
    if (!dueTask) return false;
    triggerReminder(dueTask);
    return true;
  };

  const getReactiveNote = (nowMs = Date.now()) => {
    const h = new Date(nowMs).getHours();
    const dueTasks = getDueTasks(nowMs);
    const dupCount = getDuplicateIdSet().size;
    if (dueTasks.length > 0) {
      const top = dueTasks[0];
      return `⚡ ${dueTasks.length} reminder${dueTasks.length > 1 ? 's' : ''} waiting — top priority: "${top.t}"`;
    }
    if (B.water >= WATER_GOAL_ML) {
      return '💧 Hydration goal crushed today! Keep up the great momentum.';
    }
    if (dupCount > 0) {
      return `📊 Spotted ${dupCount} duplicate URLs in your diary—check Analysis when free.`;
    }
    if (h >= 22 || h < 5) {
      return '🌙 Late shift mode—keep tasks light and wrap up cleanly.';
    }
    if (h < 12) {
      return '☀️ Fresh start—pin or schedule your #1 priority task for today.';
    }
    if (h < 17) {
      return '🌤️ Midday check—stay hydrated and clear any due follow-ups.';
    }
    return '🌆 Evening wrap-up—review today’s progress and set tomorrow’s reminders.';
  };

  const formatPriorityPill = (priority) => {
    if (priority === 'urgent') return '<span class="prio-tag prio-urgent">🔥 URGENT</span>';
    if (priority === 'high') return '<span class="prio-tag prio-high">⚡ HIGH</span>';
    return '';
  };

  const cards = {
    greet: () => {
      ensureToday();
      nextAddress();
      const nowMs = Date.now();
      const pendingCount = B.tasks.filter((t) => !t.done).length;
      const dueTasks = getDueTasks(nowMs);
      const dueNote = dueTasks.length ? ` · ⏰ ${dueTasks.length} due` : '';
      return {
        msg: `${escapeHtml(greetText())} 👋<br>I'm Wticky, your assistant.`,
        extra: `<p class="hint b-summary">${escapeHtml(getReactiveNote(nowMs))}</p>
          <p class="hint b-summary">💧 ${B.water} ml · 🍽️ ${Object.keys(B.meals).length}/4 meals · 📋 ${pendingCount} pending${dueNote}</p>`,
        acts: dueTasks.length
          ? [
              [
                'Show reminder',
                'pri',
                () => triggerReminder(dueTasks[0])
              ],
              ["Let's start", '', nextCard]
            ]
          : [["Let's start", 'pri', nextCard]]
      };
    },

    reminder: (task) => ({
      msg: `⏰ ${formatPriorityPill(task.priority)}Reminder, ${activeAddress}:<br><strong>${escapeHtml(task.t)}</strong>`,
      extra: `<p class="hint reminder-time">${escapeHtml(formatTaskMeta(task))} · Repeats until marked Over &amp; Done</p>`,
      acts: [
        ['Over & Done ✓', 'pri', () => completeReminderTask(task)],
        ['Snooze 15m', '', () => snoozeReminderTask(task, 15)],
        ['Snooze 1h', '', () => snoozeReminderTask(task, 60)],
        ['All tasks', '', () => drawBuddy(cards.work())]
      ]
    }),

    meal: (meal) => ({
      msg: `${meal[2]} ${activeAddress}, did you have your ${escapeHtml(meal[1])}?`,
      acts: [
        [
          'Yes',
          'pri',
          () => {
            ensureToday();
            B.meals[meal[0]] = 1;
            saveBuddy();
            sayBuddy(`Good, ${nextAddress()}. Proper food keeps you sharp for the work ahead 👍`);
          }
        ],
        [
          'Not yet',
          '',
          () => sayBuddy(`Please have your ${escapeHtml(meal[1])} soon, ${nextAddress()}. Pending work can wait 15 minutes.`)
        ]
      ]
    }),

    water: () => {
      ensureToday();
      const pct = Math.min(100, Math.round((B.water / WATER_GOAL_ML) * 100));
      const glasses = Math.round((B.water / GLASS_ML) * 10) / 10;
      const nowHour = new Date().getHours();
      const isLate = nowHour >= 21 || nowHour < 5;
      const acts = [
        [
          'Yes, +1 glass',
          'pri',
          () => {
            ensureToday();
            B.water += GLASS_ML;
            saveBuddy();
            const remaining = WATER_GOAL_ML - B.water;
            if (remaining <= 0) {
              sayBuddy(`🎉 Goal reached, ${nextAddress()}! Well done. Keep sipping comfortably.`);
            } else if (isLate) {
              sayBuddy(
                `Nice, ${nextAddress()}! ${B.water} ml logged today (${remaining} ml below ${WATER_GOAL_ML} ml—sip lightly since it's late).`
              );
            } else {
              sayBuddy(
                `Nice, ${nextAddress()}! ${B.water} ml done. ${remaining} ml left, about ${Math.ceil(remaining / GLASS_ML)} more glass${Math.ceil(remaining / GLASS_ML) === 1 ? '' : 'es'}.`
              );
            }
          }
        ],
        [
          'Not yet',
          '',
          () =>
            sayBuddy(
              isLate
                ? `Take a small sip if you're thirsty, ${nextAddress()}. Your daily hydration target is 2,500 ml.`
                : `Please drink a glass now, ${nextAddress()} (250 ml). Most adults need roughly 2 to 3 litres of fluids a day, more in hot weather.`
            )
        ]
      ];
      if (B.water >= GLASS_ML) {
        acts.push([
          '-1 glass',
          '',
          () => {
            ensureToday();
            B.water = Math.max(0, B.water - GLASS_ML);
            saveBuddy();
            drawBuddy(cards.water());
          }
        ]);
      }
      return {
        msg: `💧 Did you drink water, ${activeAddress}?`,
        extra: `<div class="meter"><i style="width:${pct}%"></i></div>
          <p class="hint b-water-meta">${B.water} ml of ${WATER_GOAL_ML} ml today · ${glasses} glass${glasses === 1 ? '' : 'es'} (1 glass = ${GLASS_ML} ml)</p>`,
        acts
      };
    },

    work: () => {
      const nowMs = Date.now();
      const openCount = B.tasks.filter((t) => !t.done).length;
      const todayFive = new Date(nowMs);
      todayFive.setHours(17, 0, 0, 0);
      const fiveLabel = todayFive.getTime() > nowMs ? 'Today 5:00 PM' : 'Tomorrow 5:00 PM';

      const listHtml = B.tasks.length
        ? `<div class="tl">${B.tasks
            .map((task, idx) => {
              const meta = formatTaskMeta(task, nowMs);
              const isOverdue = !task.done && task.dueAt && task.dueAt <= nowMs;
              const prioTag = formatPriorityPill(task.priority);
              return `<div class="tk ${task.done ? 'd' : ''}">
                <button type="button" class="b sm ${task.done ? 'pri' : ''}" data-t="${idx}" aria-label="Toggle task ${escapeHtml(task.t)}" aria-pressed="${task.done}">✓</button>
                <div class="tk-body">
                  <span class="tk-text">${prioTag}${escapeHtml(task.t)}</span>
                  ${meta ? `<span class="tk-meta ${isOverdue ? 'overdue' : ''}">${escapeHtml(meta)}</span>` : ''}
                </div>
                <button type="button" class="b sm" data-tdel="${idx}" aria-label="Remove task ${escapeHtml(task.t)}" title="Remove">✕</button>
              </div>`;
            })
            .join('')}</div>`
        : '';

      return {
        msg: openCount
          ? `📋 ${openCount} task${openCount > 1 ? 's' : ''} & reminder${openCount > 1 ? 's' : ''}, ${activeAddress}. Need me to track another?`
          : `📋 ${activeAddress}, give me a task, priority & time.`,
        extra: `${listHtml}
          <div class="tk-add-row">
            <input class="in tk-input" id="tin" maxlength="120" placeholder="e.g. Urgent call CA in 15m" aria-label="Task and reminder instruction">
            <button type="button" class="b sm pri" data-add>Add</button>
          </div>
          <div class="tk-opts">
            <select class="in tk-select" id="trem" aria-label="Reminder time">
              <option value="">Auto / No timer</option>
              <option value="5m">In 5 mins</option>
              <option value="15m">In 15 mins</option>
              <option value="30m">In 30 mins</option>
              <option value="1h">In 1 hour</option>
              <option value="2h">In 2 hours</option>
              <option value="today17">${fiveLabel}</option>
              <option value="tom9">Tomorrow 9:30 AM</option>
              <option value="custom">Custom date/time…</option>
            </select>
            <select class="in tk-select" id="tprio" aria-label="Priority">
              <option value="normal">Normal</option>
              <option value="high">⚡ High</option>
              <option value="urgent">🔥 Urgent</option>
            </select>
            <select class="in tk-select" id="trepeat" aria-label="Repeat frequency">
              <option value="none">Once</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </div>
          <input class="in tk-custom" id="tcustom" type="datetime-local" aria-label="Custom reminder date and time" hidden>
          <p class="tk-preview" id="tprev">Tip: write "urgent in 15m", "at 5 pm", "now", "daily 9 am", or pick a timer.</p>`,
        acts: B.tasks.some((t) => t.done)
          ? [
              [
                'Clear completed',
                '',
                () => {
                  B.tasks = B.tasks.filter((t) => !t.done);
                  saveBuddy();
                  drawBuddy(cards.work());
                }
              ]
            ]
          : []
      };
    },

    analysis: () => {
      ensureToday();
      const nowMs = Date.now();
      const dupIds = getDuplicateIdSet();
      const pinnedCount = entries.filter((e) => e.pinned).length;
      const missingNotesCount = entries.filter((e) => !e.note).length;

      const typeCounts = ENTRY_TYPES.map((t) => [TYPE_DEFAULTS[t].label, entries.filter((e) => e.type === t).length])
        .filter(([, count]) => count > 0)
        .map(([label, count]) => `${count} ${label.toLowerCase()}${count === 1 ? '' : 's'}`);

      const catCounts = CATEGORIES.map((c) => [c, entries.filter((e) => e.category === c).length]);
      const topCat = catCounts.slice().sort((a, b) => b[1] - a[1])[0];
      const emptyCats = catCounts.filter(([, count]) => count === 0).map(([c]) => c);

      const openTasks = B.tasks.filter((t) => !t.done);
      const dueTasks = openTasks.filter((t) => t.dueAt && t.dueAt <= nowMs);
      const scheduledTasks = openTasks.filter((t) => t.dueAt && t.dueAt > nowMs);
      const repeatingTasks = openTasks.filter((t) => t.repeat !== 'none');
      const fileEntries = entries.filter((e) => e.type === 'file');
      const totalFileBytes = fileEntries.reduce((sum, e) => sum + (Number(e.fileSize) || 0), 0);

      const items = [
        `<li><strong>Items:</strong> ${entries.length} total (${pinnedCount} pinned)${typeCounts.length ? ` · ${escapeHtml(typeCounts.join(', '))}` : ''}${topCat && topCat[1] ? ` · Top: ${escapeHtml(topCat[0])}` : ''}</li>`,
        fileEntries.length
          ? `<li><strong>Stored files:</strong> ${fileEntries.length} file${fileEntries.length === 1 ? '' : 's'} (${escapeHtml(formatFileSize(totalFileBytes))} total)</li>`
          : '',
        dupIds.size
          ? `<li class="analysis-warn">⚠ ${dupIds.size} duplicate link entries share the same URL</li>`
          : `<li><strong>Duplicates:</strong> None detected</li>`,
        missingNotesCount
          ? `<li><strong>Notes:</strong> ${missingNotesCount} item${missingNotesCount === 1 ? '' : 's'} missing a short note</li>`
          : `<li><strong>Notes:</strong> All items documented</li>`,
        emptyCats.length
          ? `<li><strong>Unused collections:</strong> ${escapeHtml(emptyCats.join(', '))}</li>`
          : '',
        `<li><strong>Tasks:</strong> ${openTasks.length} open (${dueTasks.length} due now, ${scheduledTasks.length} scheduled, ${repeatingTasks.length} repeating)</li>`,
        `<li><strong>Today's care:</strong> ${B.water}/${WATER_GOAL_ML} ml water · ${Object.keys(B.meals).length}/4 meals</li>`
      ]
        .filter(Boolean)
        .join('');

      const acts = [];
      if (dupIds.size) {
        acts.push([
          'Review duplicates',
          'pri',
          () => {
            specialFilter = 'duplicates';
            activeCategory = '';
            render();
  warmFileUrls();
            toast(`Showing ${dupIds.size} duplicate links`);
          }
        ]);
      }
      if (missingNotesCount) {
        acts.push([
          'Items without notes',
          dupIds.size ? '' : 'pri',
          () => {
            specialFilter = 'no-notes';
            activeCategory = '';
            render();
  warmFileUrls();
            toast(`Showing ${missingNotesCount} items without notes`);
          }
        ]);
      }
      if (dueTasks.length) {
        acts.push(['Handle due reminder', '', () => triggerReminder(dueTasks[0])]);
      }
      acts.push(['Open tasks', '', () => drawBuddy(cards.work())]);

      return {
        msg: `📊 Workspace analysis, ${activeAddress}:`,
        extra: `<ul class="analysis-list">${items}</ul>`,
        acts
      };
    },

    stat: () => {
      const tdsDays = daysUntilDayOfMonth(7);
      const pfDays = daysUntilDayOfMonth(15);
      return {
        msg: `📅 Compliance check, ${activeAddress}: TDS deposit (usually 7th) ${formatDueIn(tdsDays)}, PF and ESIC (usually 15th) ${formatDueIn(pfDays)}. Is payroll data ready? Please verify this month's exact due dates.`,
        acts: [
          ['Ready', 'pri', () => sayBuddy(`Good, ${nextAddress()}. Keep the challan and ECR proofs filed.`)],
          [
            'Not yet',
            '',
            () => {
              B.tasks.push({
                id: makeId(),
                t: 'Get payroll and statutory data ready',
                done: false,
                dueAt: Date.now() + 2 * 3600000,
                repeat: 'none',
                priority: 'high',
                snoozedUntil: null,
                dayOfMonth: null,
                remindedAt: null
              });
              saveBuddy();
              sayBuddy(`Added to your follow-ups, ${nextAddress()} 📋 I'll remind you in 2 hours.`);
            }
          ]
        ]
      };
    },

    quiz: () => {
      let nextIdx = 0;
      if (QUIZ.length > 1) {
        do {
          nextIdx = Math.floor(Math.random() * QUIZ.length);
        } while (nextIdx === lastQuizIndex);
      }
      lastQuizIndex = nextIdx;
      const [question, answer] = QUIZ[nextIdx];
      return {
        msg: `🎲 Quick question, ${activeAddress}: ${escapeHtml(question)}`,
        acts: [
          [
            'Show answer',
            'pri',
            () =>
              drawBuddy({
                msg: `💡 ${escapeHtml(answer)}`,
                acts: [
                  [
                    'Another question',
                    '',
                    () => {
                      nextAddress();
                      drawBuddy(cards.quiz());
                    }
                  ],
                  ['Next ▶', 'pri', nextCard]
                ]
              })
          ],
          ['Skip', '', nextCard]
        ]
      };
    }
  };

  function nextCard() {
    ensureToday();
    const dueTask = getNextDueReminder(Date.now());
    if (dueTask) {
      triggerReminder(dueTask);
      return;
    }

    nextAddress();
    for (let attempts = 0; attempts < ROTATION.length; attempts += 1) {
      const slot = ROTATION[rotationIndex % ROTATION.length];
      rotationIndex += 1;
      if (slot === 'meal') {
        const mealsDue = dueMeals();
        if (mealsDue.length > 0) {
          drawBuddy(cards.meal(mealsDue[0]));
          return;
        }
        continue;
      }
      drawBuddy(cards[slot]());
      return;
    }
  }

  const toggleDesktopNotifications = async () => {
    if (typeof Notification === 'undefined') {
      toast('Desktop alerts require http://localhost or https://');
      return;
    }
    if (Notification.permission === 'granted') {
      B.notifyEnabled = !B.notifyEnabled;
      saveBuddy();
      toast(B.notifyEnabled ? 'Desktop reminder alerts enabled' : 'Desktop reminder alerts muted');
      drawBuddy(buddyBox.cur || cards.work());
      return;
    }
    if (Notification.permission === 'denied') {
      toast('Notifications are blocked in browser site settings');
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        B.notifyEnabled = true;
        saveBuddy();
        toast('Desktop reminder alerts enabled');
        drawBuddy(buddyBox.cur || cards.work());
      } else {
        toast('Desktop alerts not enabled');
      }
    } catch {
      toast('Could not enable desktop alerts here');
    }
  };

  buddyBox.addEventListener('click', (ev) => {
    const actionBtn = ev.target.closest('[data-a]');
    const menuBtn = ev.target.closest('[data-m]');
    const toggleTaskBtn = ev.target.closest('[data-t]');
    const removeTaskBtn = ev.target.closest('[data-tdel]');

    if (actionBtn && buddyBox.cur?.acts?.[Number(actionBtn.dataset.a)]) {
      buddyBox.cur.acts[Number(actionBtn.dataset.a)][2]();
    } else if (toggleTaskBtn) {
      const idx = Number(toggleTaskBtn.dataset.t);
      if (B.tasks[idx]) {
        const task = B.tasks[idx];
        task.done = !task.done;
        if (task.done) {
          task.snoozedUntil = null;
          task.remindedAt = null;
        }
        saveBuddy();
        drawBuddy(cards.work());
      }
    } else if (removeTaskBtn) {
      const idx = Number(removeTaskBtn.dataset.tdel);
      if (B.tasks[idx]) {
        B.tasks.splice(idx, 1);
        saveBuddy();
        drawBuddy(cards.work());
      }
    } else if (ev.target.closest('[data-add]')) {
      addBuddyTask();
    } else if (menuBtn) {
      const mode = menuBtn.dataset.m;
      if (mode === 'x') {
        setBuddyHiddenInSession(true);
        setBuddyOpen(false);
      } else if (mode === 'next') {
        nextCard();
      } else if (mode === 'notif') {
        toggleDesktopNotifications();
      } else if (mode === 'sound') {
        B.soundEnabled = !B.soundEnabled;
        saveBuddy();
        toast(B.soundEnabled ? 'Wticky chime enabled' : 'Wticky chime muted');
        if (B.soundEnabled) playWalleChirp('normal');
        drawBuddy(buddyBox.cur || cards.work());
      } else if (cards[mode]) {
        nextAddress();
        drawBuddy(cards[mode]());
      }
    }
  });

  buddyBox.addEventListener('input', (ev) => {
    if (ev.target.id === 'tin' || ev.target.id === 'tcustom') {
      updateTaskPreview();
    }
  });

  buddyBox.addEventListener('change', (ev) => {
    if (ev.target.id === 'trem' || ev.target.id === 'tprio' || ev.target.id === 'trepeat' || ev.target.id === 'tcustom') {
      updateTaskPreview();
    }
  });

  buddyBox.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && (ev.target.id === 'tin' || ev.target.id === 'tcustom')) {
      ev.preventDefault();
      addBuddyTask();
    } else if (ev.key === 'Escape') {
      setBuddyHiddenInSession(true);
      setBuddyOpen(false);
      buddyAvatar.focus();
    }
  });

  buddyAvatar.addEventListener('click', () => {
    if (buddyBox.classList.contains('open')) {
      setBuddyHiddenInSession(true);
      setBuddyOpen(false);
    } else {
      setBuddyHiddenInSession(false);
      const dueTask = getNextDueReminder(Date.now());
      if (dueTask) triggerReminder(dueTask);
      else drawBuddy(cards.greet());
    }
  });

  setTimeout(() => {
    if (!isUserBusy() && !checkDueReminders() && !isBuddyHiddenInSession()) {
      drawBuddy(cards.greet());
    }
  }, 700);

  setInterval(checkDueReminders, 15 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkDueReminders();
  });

  setInterval(() => {
    if (!isUserBusy()) {
      nextCard();
    }
  }, 40 * 60 * 1000);

  /* ===== Service Worker Registration (HTTPS / localhost only) ===== */
  if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.protocol === 'http:')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./service-worker.js').catch(() => {
        // Optional progressive enhancement; ignore when unsupported
      });
    });
  }
})();

import { MotionConfig } from 'motion/react';
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Header, type ActiveSection } from './components/Header';
import { HeroInput } from './components/HeroInput';
import { LegalModal } from './components/LegalModal';
import { MediaPreview } from './components/MediaPreview';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PreviewSkeleton } from './components/PreviewSkeleton';
import { QualitySelector } from './components/QualitySelector';
import {
  ApiError,
  controlDownloadApi,
  fetchMediaInfoApi,
  getDirectStreamUrl,
  getFileDownloadUrl,
  getProgressStreamUrl,
  startDownloadApi,
  triggerBrowserDownload,
} from './lib/api';
import { formatBytes, formatDuration, looksLikeUrl } from './lib/format';
import {
  appendHistoryItem,
  clearHistoryStorage,
  hasAcceptedLegalNotice,
  loadHistory,
  loadTheme,
  markLegalNoticeAccepted,
  removeHistoryItem,
  saveTheme,
  type ThemeMode,
} from './lib/storage';
import type { DownloadRequest, HistoryItem, JobProgress, MediaInfo, QueueItem } from './types/media';

const DownloadQueue = lazy(() => import('./components/DownloadQueue'));
const HistoryPanel = lazy(() => import('./components/HistoryPanel'));

const LOGO_SRC = '/src/assets/images/yoyo_downloader_logo_1796119217594.jpg';

interface PendingDownload {
  request: DownloadRequest;
  qualitySummary: string;
  meta: {
    title: string;
    uploader: string;
    thumbnail: string | null;
  };
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => loadTheme());
  const [activeSection, setActiveSection] = useState<ActiveSection>('downloader');

  const [urlInput, setUrlInput] = useState('');
  const [isFetchingInfo, setIsFetchingInfo] = useState(false);
  const [infoError, setInfoError] = useState<{ message: string; code?: string } | null>(null);
  const [mediaInfo, setMediaInfo] = useState<MediaInfo | null>(null);

  const [selectedPlaylistItems, setSelectedPlaylistItems] = useState<number[]>([]);
  const [downloadAsZip, setDownloadAsZip] = useState(true);

  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>(() => loadHistory());
  const [isSubmittingDownload, setIsSubmittingDownload] = useState(false);

  const [pendingDownload, setPendingDownload] = useState<PendingDownload | null>(null);

  const infoAbortRef = useRef<AbortController | null>(null);
  const lastFetchedUrlRef = useRef<string>('');
  const eventSourcesRef = useRef<Map<string, EventSource>>(new Map());
  const directAbortsRef = useRef<Map<string, AbortController>>(new Map());

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#0B1020' : '#F6F8FC');
    }
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    const sources = eventSourcesRef.current;
    const directAborts = directAbortsRef.current;
    return () => {
      for (const es of sources.values()) {
        es.close();
      }
      sources.clear();
      for (const ctrl of directAborts.values()) {
        ctrl.abort();
      }
      directAborts.clear();
      infoAbortRef.current?.abort();
    };
  }, []);

  const fetchInfo = useCallback(async (rawUrl?: string) => {
    const target = (rawUrl ?? urlInput).trim();
    if (!target) return;

    if (!looksLikeUrl(target)) {
      setInfoError({
        message: 'Please paste a complete link starting with https:// or http://.',
        code: 'INVALID_URL',
      });
      return;
    }

    infoAbortRef.current?.abort();
    const controller = new AbortController();
    infoAbortRef.current = controller;
    lastFetchedUrlRef.current = target;

    setIsFetchingInfo(true);
    setInfoError(null);

    try {
      const data = await fetchMediaInfoApi(target, controller.signal);
      setMediaInfo(data);
      if (data.isPlaylist) {
        setSelectedPlaylistItems(data.playlistEntries.map((e) => e.index));
        setDownloadAsZip(true);
      } else {
        setSelectedPlaylistItems([]);
        setDownloadAsZip(false);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const apiErr = err instanceof ApiError ? err : null;
      setMediaInfo(null);
      setInfoError({
        message: apiErr?.message || 'Could not fetch media details for that URL.',
        code: apiErr?.code,
      });
    } finally {
      if (infoAbortRef.current === controller) {
        setIsFetchingInfo(false);
      }
    }
  }, [urlInput]);

  useEffect(() => {
    const trimmed = urlInput.trim();
    if (!trimmed || !looksLikeUrl(trimmed) || trimmed === lastFetchedUrlRef.current) {
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchInfo(trimmed);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [urlInput, fetchInfo]);

  const subscribeToJob = useCallback(
    (
      jobId: string,
      itemMeta: {
        title: string;
        uploader: string;
        thumbnail: string | null;
        qualitySummary: string;
        request: DownloadRequest;
      },
    ) => {
      const existing = eventSourcesRef.current.get(jobId);
      if (existing) existing.close();

      const es = new EventSource(getProgressStreamUrl(jobId));
      eventSourcesRef.current.set(jobId, es);

      es.onmessage = (event) => {
        try {
          const snapshot = JSON.parse(event.data) as JobProgress;
          let shouldAutoSave = false;

          setQueue((prev) =>
            prev.map((q) => {
              if (q.jobId !== jobId) return q;
              const becameCompleted = snapshot.status === 'completed' && !q.autoSaved;
              if (becameCompleted) {
                shouldAutoSave = true;
              }
              return {
                ...q,
                progress: snapshot,
                autoSaved: q.autoSaved || becameCompleted,
              };
            }),
          );

          if (shouldAutoSave) {
            triggerBrowserDownload(getFileDownloadUrl(jobId), snapshot.filename || undefined);
            const nextHistory = appendHistoryItem({
              id: `${jobId}-${Date.now()}`,
              url: itemMeta.request.url,
              title: itemMeta.title,
              uploader: itemMeta.uploader,
              thumbnail: itemMeta.thumbnail,
              mode: itemMeta.request.mode,
              qualitySummary: itemMeta.qualitySummary,
              fileSize: snapshot.fileSize,
              completedAt: Date.now(),
              request: itemMeta.request,
            });
            setHistory(nextHistory);
          }

          if (
            snapshot.status === 'completed' ||
            snapshot.status === 'error' ||
            snapshot.status === 'cancelled'
          ) {
            es.close();
            eventSourcesRef.current.delete(jobId);
          }
        } catch {
          // Ignore malformed SSE packets
        }
      };

      es.onerror = () => {
        if (es.readyState === EventSource.CLOSED) {
          eventSourcesRef.current.delete(jobId);
        }
      };
    },
    [],
  );

  const runDirectStreamDownload = useCallback(async (pending: PendingDownload) => {
    const directUrl = pending.request.directUrl;
    if (!directUrl) return;

    const jobId = `direct-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const ext =
      pending.request.mode === 'audio'
        ? pending.request.audioFormat || 'mp3'
        : pending.request.container || 'mp4';
    const cleanTitle = (pending.meta.title || 'yoyo-download')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .slice(0, 120);
    const filename = `${cleanTitle}.${ext}`;
    const streamUrl = getDirectStreamUrl(directUrl, cleanTitle, ext);
    const controller = new AbortController();
    directAbortsRef.current.set(jobId, controller);

    const initialItem: QueueItem = {
      jobId,
      title: pending.meta.title,
      uploader: pending.meta.uploader,
      thumbnail: pending.meta.thumbnail,
      url: pending.request.url,
      qualitySummary: pending.qualitySummary,
      mode: pending.request.mode,
      request: pending.request,
      progress: {
        jobId,
        status: 'downloading',
        percent: 0,
        speed: 'Starting...',
        eta: '—',
        downloadedBytes: 0,
        totalBytes: null,
        stage: 'Streaming from source',
        filename,
        fileSize: null,
        error: null,
        errorCode: null,
      },
      autoSaved: false,
      createdAt: Date.now(),
    };

    setQueue((prev) => [initialItem, ...prev]);

    try {
      const response = await fetch(streamUrl, { signal: controller.signal });
      const rawContentType = (response.headers.get('content-type') || '').toLowerCase();

      if (!response.ok || rawContentType.includes('application/json') || rawContentType.includes('text/html')) {
        const bodyText = await response.text().catch(() => '');
        if (rawContentType.includes('application/json') && bodyText.trim()) {
          try {
            const errJson = JSON.parse(bodyText) as { error?: string };
            throw new Error(errJson.error || `Stream failed with status ${response.status}.`);
          } catch (parseErr) {
            if (parseErr instanceof Error && !parseErr.message.includes('JSON')) {
              throw parseErr;
            }
          }
        }
        const cleaned = bodyText
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 200);
        throw new Error(
          cleaned || `Source did not return a downloadable media stream (HTTP ${response.status}).`,
        );
      }

      const contentLengthHeader = response.headers.get('content-length');
      const totalBytes = contentLengthHeader ? Number(contentLengthHeader) || null : null;
      const contentType = rawContentType || 'application/octet-stream';

      const chunks: BlobPart[] = [];
      let downloaded = 0;
      const startedAt = performance.now();
      let lastUiUpdate = 0;

      if (response.body) {
        const reader = response.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            downloaded += value.byteLength;
            const now = performance.now();
            if (now - lastUiUpdate >= 120) {
              lastUiUpdate = now;
              const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
              const bytesPerSec = downloaded / elapsedSec;
              const speedStr = `${formatBytes(bytesPerSec)}/s`;
              const percent = totalBytes
                ? Math.min(99, Math.round((downloaded / totalBytes) * 1000) / 10)
                : Math.min(95, Math.round((1 - Math.exp(-downloaded / (4 * 1024 * 1024))) * 95));
              const etaStr =
                totalBytes && bytesPerSec > 0
                  ? formatDuration(Math.max(0, (totalBytes - downloaded) / bytesPerSec))
                  : '—';

              setQueue((prev) =>
                prev.map((q) =>
                  q.jobId === jobId
                    ? {
                        ...q,
                        progress: {
                          ...q.progress,
                          status: 'downloading',
                          percent,
                          speed: speedStr,
                          eta: etaStr,
                          downloadedBytes: downloaded,
                          totalBytes,
                          stage: 'Streaming file',
                        },
                      }
                    : q,
                ),
              );
            }
          }
        }
      } else {
        const blobFallback = await response.blob();
        chunks.push(blobFallback);
        downloaded = blobFallback.size;
      }

      const finalBlob = new Blob(chunks, { type: contentType });
      const blobUrl = URL.createObjectURL(finalBlob);

      setQueue((prev) =>
        prev.map((q) =>
          q.jobId === jobId
            ? {
                ...q,
                blobUrl,
                autoSaved: true,
                progress: {
                  ...q.progress,
                  status: 'completed',
                  percent: 100,
                  speed: '—',
                  eta: 'Done',
                  downloadedBytes: finalBlob.size,
                  totalBytes: finalBlob.size,
                  fileSize: finalBlob.size,
                  filename,
                  stage: 'Ready to save',
                },
              }
            : q,
        ),
      );

      triggerBrowserDownload(blobUrl, filename);
      const nextHistory = appendHistoryItem({
        id: `${jobId}-${Date.now()}`,
        url: pending.request.url,
        title: pending.meta.title,
        uploader: pending.meta.uploader,
        thumbnail: pending.meta.thumbnail,
        mode: pending.request.mode,
        qualitySummary: pending.qualitySummary,
        fileSize: finalBlob.size,
        completedAt: Date.now(),
        request: pending.request,
      });
      setHistory(nextHistory);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setQueue((prev) =>
          prev.map((q) =>
            q.jobId === jobId
              ? {
                  ...q,
                  progress: { ...q.progress, status: 'cancelled', speed: '—', eta: '—', stage: 'Cancelled' },
                }
              : q,
          ),
        );
      } else {
        const message = err instanceof Error ? err.message : 'Download stream failed.';
        setQueue((prev) =>
          prev.map((q) =>
            q.jobId === jobId
              ? {
                  ...q,
                  progress: {
                    ...q.progress,
                    status: 'error',
                    speed: '—',
                    eta: '—',
                    stage: 'Failed',
                    error: message,
                  },
                }
              : q,
          ),
        );
      }
    } finally {
      directAbortsRef.current.delete(jobId);
    }
  }, []);

  const launchDownload = useCallback(
    async (pending: PendingDownload) => {
      if (pending.request.directUrl) {
        void runDirectStreamDownload(pending);
        return;
      }

      setIsSubmittingDownload(true);
      setInfoError(null);
      try {
        const snapshot = await startDownloadApi(pending.request);
        const newItem: QueueItem = {
          jobId: snapshot.jobId,
          title: pending.meta.title,
          uploader: pending.meta.uploader,
          thumbnail: pending.meta.thumbnail,
          url: pending.request.url,
          qualitySummary: pending.qualitySummary,
          mode: pending.request.mode,
          request: pending.request,
          progress: snapshot,
          autoSaved: false,
          createdAt: Date.now(),
        };

        setQueue((prev) => [newItem, ...prev]);
        subscribeToJob(snapshot.jobId, {
          title: pending.meta.title,
          uploader: pending.meta.uploader,
          thumbnail: pending.meta.thumbnail,
          qualitySummary: pending.qualitySummary,
          request: pending.request,
        });
      } catch (err) {
        const apiErr = err instanceof ApiError ? err : null;
        setInfoError({
          message: apiErr?.message || 'Could not start download.',
          code: apiErr?.code,
        });
      } finally {
        setIsSubmittingDownload(false);
      }
    },
    [runDirectStreamDownload, subscribeToJob],
  );

  const requestDownloadWithConsent = useCallback(
    (pending: PendingDownload) => {
      if (!hasAcceptedLegalNotice()) {
        setPendingDownload(pending);
        return;
      }
      void launchDownload(pending);
    },
    [launchDownload],
  );

  const handleStartFromSelector = useCallback(
    (request: DownloadRequest, qualitySummary: string) => {
      if (!mediaInfo) return;
      requestDownloadWithConsent({
        request,
        qualitySummary,
        meta: {
          title: mediaInfo.title,
          uploader: mediaInfo.uploader,
          thumbnail: mediaInfo.thumbnail,
        },
      });
    },
    [mediaInfo, requestDownloadWithConsent],
  );

  const handleAcceptLegal = useCallback(() => {
    markLegalNoticeAccepted();
    const toRun = pendingDownload;
    setPendingDownload(null);
    if (toRun) {
      void launchDownload(toRun);
    }
  }, [launchDownload, pendingDownload]);

  const handlePause = useCallback(async (jobId: string) => {
    try {
      const snapshot = await controlDownloadApi(jobId, 'pause');
      setQueue((prev) => prev.map((q) => (q.jobId === jobId ? { ...q, progress: snapshot } : q)));
    } catch {
      // Ignore
    }
  }, []);

  const handleResume = useCallback(async (jobId: string) => {
    try {
      const snapshot = await controlDownloadApi(jobId, 'resume');
      setQueue((prev) => prev.map((q) => (q.jobId === jobId ? { ...q, progress: snapshot } : q)));
    } catch {
      // Ignore
    }
  }, []);

  const handleCancel = useCallback(async (jobId: string) => {
    const directCtrl = directAbortsRef.current.get(jobId);
    if (directCtrl) {
      directCtrl.abort();
      directAbortsRef.current.delete(jobId);
      return;
    }

    const es = eventSourcesRef.current.get(jobId);
    if (es) {
      es.close();
      eventSourcesRef.current.delete(jobId);
    }
    try {
      const snapshot = await controlDownloadApi(jobId, 'cancel');
      setQueue((prev) => prev.map((q) => (q.jobId === jobId ? { ...q, progress: snapshot } : q)));
    } catch {
      setQueue((prev) =>
        prev.map((q) =>
          q.jobId === jobId
            ? { ...q, progress: { ...q.progress, status: 'cancelled', stage: 'Cancelled' } }
            : q,
        ),
      );
    }
  }, []);

  const handleRetry = useCallback(
    (item: QueueItem) => {
      if (item.blobUrl) URL.revokeObjectURL(item.blobUrl);
      setQueue((prev) => prev.filter((q) => q.jobId !== item.jobId));
      void launchDownload({
        request: item.request,
        qualitySummary: item.qualitySummary,
        meta: {
          title: item.title,
          uploader: item.uploader,
          thumbnail: item.thumbnail,
        },
      });
    },
    [launchDownload],
  );

  const handleRemoveQueueItem = useCallback((jobId: string) => {
    const directCtrl = directAbortsRef.current.get(jobId);
    if (directCtrl) {
      directCtrl.abort();
      directAbortsRef.current.delete(jobId);
    }
    const es = eventSourcesRef.current.get(jobId);
    if (es) {
      es.close();
      eventSourcesRef.current.delete(jobId);
    }
    setQueue((prev) => {
      const target = prev.find((q) => q.jobId === jobId);
      if (target?.blobUrl) URL.revokeObjectURL(target.blobUrl);
      return prev.filter((q) => q.jobId !== jobId);
    });
  }, []);

  const handleClearFinished = useCallback(() => {
    setQueue((prev) =>
      prev.filter(
        (q) =>
          q.progress.status === 'queued' ||
          q.progress.status === 'downloading' ||
          q.progress.status === 'processing' ||
          q.progress.status === 'paused',
      ),
    );
  }, []);

  const handleDownloadAgain = useCallback(
    (item: HistoryItem) => {
      setActiveSection('queue');
      requestDownloadWithConsent({
        request: item.request,
        qualitySummary: item.qualitySummary,
        meta: {
          title: item.title,
          uploader: item.uploader,
          thumbnail: item.thumbnail,
        },
      });
    },
    [requestDownloadWithConsent],
  );

  const handleRemoveHistory = useCallback((id: string) => {
    setHistory(removeHistoryItem(id));
  }, []);

  const handleClearHistory = useCallback(() => {
    clearHistoryStorage();
    setHistory([]);
  }, []);

  const activeQueueCount = useMemo(
    () =>
      queue.filter(
        (q) =>
          q.progress.status === 'queued' ||
          q.progress.status === 'downloading' ||
          q.progress.status === 'processing' ||
          q.progress.status === 'paused',
      ).length,
    [queue],
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-[#F6F8FC] dark:bg-[#0B1020] text-slate-900 dark:text-slate-100 transition-colors duration-200 overflow-x-hidden">
        <Header
          activeSection={activeSection}
          onSelectSection={setActiveSection}
          activeQueueCount={activeQueueCount}
          historyCount={history.length}
          theme={theme}
          onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        />

        <main className="flex-1 pb-12 sm:pb-16">
          {activeSection === 'downloader' && (
            <>
              <HeroInput
                url={urlInput}
                onUrlChange={setUrlInput}
                onSubmit={(explicit) => void fetchInfo(explicit)}
                isLoading={isFetchingInfo}
                error={infoError}
                onDismissError={() => setInfoError(null)}
              />

              {isFetchingInfo && <PreviewSkeleton />}

              {!isFetchingInfo && mediaInfo && (
                <div className="mx-auto max-w-5xl px-4 sm:px-6 space-y-5 sm:space-y-6">
                  <MediaPreview
                    key={mediaInfo.id}
                    media={mediaInfo}
                    selectedPlaylistItems={selectedPlaylistItems}
                    onChangePlaylistItems={setSelectedPlaylistItems}
                    downloadAsZip={downloadAsZip}
                    onChangeDownloadAsZip={setDownloadAsZip}
                  />

                  <QualitySelector
                    key={`${mediaInfo.id}-formats`}
                    media={mediaInfo}
                    selectedPlaylistItems={selectedPlaylistItems}
                    downloadAsZip={downloadAsZip}
                    onStartDownload={handleStartFromSelector}
                    isSubmitting={isSubmittingDownload}
                  />
                </div>
              )}

              {queue.length > 0 && (
                <div className="mx-auto max-w-5xl px-4 sm:px-6 mt-8 sm:mt-10">
                  <Suspense fallback={null}>
                    <DownloadQueue
                      items={queue}
                      onPause={handlePause}
                      onResume={handleResume}
                      onCancel={handleCancel}
                      onRetry={handleRetry}
                      onRemove={handleRemoveQueueItem}
                      onClearFinished={handleClearFinished}
                    />
                  </Suspense>
                </div>
              )}

              {!isFetchingInfo && !mediaInfo && queue.length === 0 && (
                <section
                  aria-label="Key capabilities"
                  className="mx-auto max-w-5xl px-4 sm:px-6 mt-2 sm:mt-4"
                >
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6 border-t border-slate-200/80 dark:border-white/[0.07] pt-8 sm:pt-10">
                    <div className="space-y-1.5">
                      <h2 className="text-sm font-semibold text-slate-950 dark:text-white">
                        Every Real Resolution
                      </h2>
                      <p className="text-xs sm:text-sm leading-relaxed text-slate-600 dark:text-slate-400 text-justify [text-align-last:left]">
                        Inspects actual streams from 144p up to 8K at 60 fps alongside MP3, M4A, OPUS, WAV, and lossless FLAC audio with accurate file sizes.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <h2 className="text-sm font-semibold text-slate-950 dark:text-white">
                        Trim, Subtitles &amp; Playlists
                      </h2>
                      <p className="text-xs sm:text-sm leading-relaxed text-slate-600 dark:text-slate-400 text-justify [text-align-last:left]">
                        Cut exact start and end timestamps, embed multi-language subtitles and artwork metadata, or package selected playlist items into a single ZIP.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <h2 className="text-sm font-semibold text-slate-950 dark:text-white">
                        Concurrent High-Speed Queue
                      </h2>
                      <p className="text-xs sm:text-sm leading-relaxed text-slate-600 dark:text-slate-400 text-justify [text-align-last:left]">
                        Multi-threaded fragment streaming delivers real-time progress, transfer speed, ETA, Pause, Cancel, Retry, and automatic 30-minute cleanup.
                      </p>
                    </div>
                  </div>
                </section>
              )}
            </>
          )}

          {activeSection === 'queue' && (
            <div className="mx-auto max-w-5xl px-4 sm:px-6 pt-6 sm:pt-10">
              <Suspense
                fallback={
                  <div className="h-40 rounded-2xl bg-slate-200/60 dark:bg-white/[0.05] animate-pulse" />
                }
              >
                <DownloadQueue
                  items={queue}
                  onPause={handlePause}
                  onResume={handleResume}
                  onCancel={handleCancel}
                  onRetry={handleRetry}
                  onRemove={handleRemoveQueueItem}
                  onClearFinished={handleClearFinished}
                />
              </Suspense>
            </div>
          )}

          {activeSection === 'history' && (
            <div className="mx-auto max-w-5xl px-4 sm:px-6 pt-6 sm:pt-10">
              <Suspense
                fallback={
                  <div className="h-40 rounded-2xl bg-slate-200/60 dark:bg-white/[0.05] animate-pulse" />
                }
              >
                <HistoryPanel
                  items={history}
                  onDownloadAgain={handleDownloadAgain}
                  onRemoveItem={handleRemoveHistory}
                  onClearAll={handleClearHistory}
                />
              </Suspense>
            </div>
          )}
        </main>

        {/* Quiet Legal Footer with extra mobile bottom-bar clearance */}
        <footer className="border-t border-slate-200/80 dark:border-white/[0.07] bg-white/50 dark:bg-[#0B1020]/90 pt-6 pb-24 md:pb-6">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400 max-w-2xl text-justify [text-align-last:left]">
              Download only content you own, that is free to use, or that you have permission to download. Respect each platform&apos;s Terms of Service and copyright law.
            </p>
            <div className="inline-flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
              <img
                src={LOGO_SRC}
                alt="YO YO Downloader"
                referrerPolicy="no-referrer"
                className="h-5 w-5 rounded-md object-cover"
              />
              <span>YO YO Downloader</span>
            </div>
          </div>
        </footer>

        <OfflineIndicator />

        <LegalModal
          open={Boolean(pendingDownload)}
          onAccept={handleAcceptLegal}
          onCancel={() => setPendingDownload(null)}
        />
      </div>
    </MotionConfig>
  );
}

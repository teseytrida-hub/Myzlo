import React, {useRef, useState} from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  FolderPlus,
  Globe,
  Link2,
  Loader2,
  Music,
  Play,
  Plus,
  Repeat,
  Repeat1,
  Search,
  Trash2,
} from 'lucide-react';
import {searchOnlineTracks} from '../audio/demoTracks';
import {formatTime} from '../audio/dspMath';
import type {
  MasterChannelState,
  OnlineTrackResult,
  OnlineTrackSource,
  RepeatMode,
  TrackItem,
} from '../types/audio';
import {PrecisionKnob} from './PrecisionKnob';

interface QueuePanelProps {
  tracks: TrackItem[];
  activeTrackId: string;
  isPlaying: boolean;
  master: MasterChannelState;
  currentTime: number;
  onSelectTrack: (id: string, autoPlay?: boolean) => void;
  onAddFiles: (files: FileList | File[]) => void;
  onAddOnlineTrack: (item: OnlineTrackResult, autoPlay?: boolean) => Promise<TrackItem>;
  onRemoveTrack: (id: string) => void;
  onMoveTrack: (idx: number, dir: -1 | 1) => void;
  onUpdateMaster: (patch: Partial<MasterChannelState>) => void;
}

const SOURCE_LABELS: Record<OnlineTrackSource, string> = {
  soundcloud: 'SoundCloud',
  hearthis: 'Hearthis.at',
  audius: 'Audius',
  openverse: 'Openverse',
  archive: 'Archive.org',
  url: 'Прямая ссылка',
};

function isSafeArtworkUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export const QueuePanel: React.FC<QueuePanelProps> = ({
  tracks,
  activeTrackId,
  isPlaying,
  master,
  currentTime,
  onSelectTrack,
  onAddFiles,
  onAddOnlineTrack,
  onRemoveTrack,
  onMoveTrack,
  onUpdateMaster,
}) => {
  const [queueMode, setQueueMode] = useState<'queue' | 'internet'>('queue');
  const [search, setSearch] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Internet search state
  const [onlineQuery, setOnlineQuery] = useState('');
  const [onlineSource, setOnlineSource] = useState<'all' | OnlineTrackSource>('all');
  const [onlineResults, setOnlineResults] = useState<OnlineTrackResult[]>([]);
  const [searchingOnline, setSearchingOnline] = useState(false);
  const [onlineError, setOnlineError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [loadingTrackId, setLoadingTrackId] = useState<string | null>(null);
  const [addedTrackIds, setAddedTrackIds] = useState<Record<string, boolean>>({});

  // Direct URL state
  const [directUrl, setDirectUrl] = useState('');
  const [loadingDirectUrl, setLoadingDirectUrl] = useState(false);

  const filtered = tracks.filter((t) =>
    t.name.toLowerCase().includes(search.trim().toLowerCase())
  );

  const activeTrack = tracks.find((t) => t.id === activeTrackId);

  const cycleRepeat = () => {
    const order: RepeatMode[] = ['off', 'track', 'queue'];
    const next = order[(order.indexOf(master.repeatMode) + 1) % order.length];
    onUpdateMaster({repeatMode: next});
  };

  const handleSearchInternet = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = onlineQuery.trim();
    if (!q) return;
    setSearchingOnline(true);
    setOnlineError(null);
    setHasSearched(true);
    try {
      const results = await searchOnlineTracks(q, onlineSource);
      setOnlineResults(results);
    } catch (err) {
      setOnlineError(
        err instanceof Error ? err.message : 'Не удалось выполнить поиск треков'
      );
      setOnlineResults([]);
    } finally {
      setSearchingOnline(false);
    }
  };

  const handleQueueOnlineItem = async (item: OnlineTrackResult, autoPlay: boolean) => {
    setLoadingTrackId(item.id);
    setOnlineError(null);
    try {
      await onAddOnlineTrack(item, autoPlay);
      setAddedTrackIds((prev) => ({...prev, [item.id]: true}));
    } catch (err) {
      setOnlineError(
        err instanceof Error ? err.message : 'Не удалось загрузить и декодировать трек'
      );
    } finally {
      setLoadingTrackId(null);
    }
  };

  const handleImportDirectUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = directUrl.trim();
    if (!trimmed) return;
    setLoadingDirectUrl(true);
    setOnlineError(null);
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Поддерживаются только http:// и https:// ссылки');
      }
      const rawName = decodeURIComponent(
        parsed.pathname.split('/').pop() || 'Сетевой трек'
      ).replace(/\.[^/.]+$/, '');
      await onAddOnlineTrack(
        {
          id: `url_${Date.now()}`,
          source: 'url',
          title: rawName || 'Сетевой трек',
          artist: parsed.hostname,
          durationSec: 0,
          isPreview: false,
          streamParam: trimmed,
          formatLabel: 'Прямая ссылка',
        },
        true
      );
      setDirectUrl('');
    } catch (err) {
      setOnlineError(
        err instanceof Error ? err.message : 'Ошибка загрузки аудио по ссылке'
      );
    } finally {
      setLoadingDirectUrl(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 h-auto lg:h-full lg:min-h-0">
      {/* Left 7 cols: Track Queue OR Internet Search */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files?.length) {
            onAddFiles(e.dataTransfer.files);
          }
        }}
        className={`xl:col-span-7 flex flex-col min-h-[340px] lg:min-h-0 bg-[var(--bg-panel)] border rounded-md overflow-hidden transition-colors ${
          dragOver
            ? 'border-[var(--accent)] bg-[var(--accent-muted)]'
            : 'border-[var(--border-hairline)]'
        }`}
      >
        {/* Header Bar with Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 sm:px-3 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="flex items-center gap-1.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setQueueMode('queue')}
              className={`flex-1 sm:flex-initial px-2.5 py-1.5 sm:py-1 text-xs font-semibold rounded border transition-colors text-center ${
                queueMode === 'queue'
                  ? 'bg-[var(--accent-muted)] border-[var(--accent)] text-[var(--text-primary)]'
                  : 'bg-[var(--bg-panel)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Очередь ({tracks.length})
            </button>
            <button
              type="button"
              onClick={() => setQueueMode('internet')}
              className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-2.5 py-1.5 sm:py-1 text-xs font-semibold rounded border transition-colors ${
                queueMode === 'internet'
                  ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-contrast)]'
                  : 'bg-[var(--bg-panel)] border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Найти треки</span>
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
            {queueMode === 'queue' && (
              <div className="relative flex-1 sm:flex-initial min-w-[120px]">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Фильтр очереди..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-7 pr-2 py-1.5 sm:py-1 text-xs bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded text-[var(--text-primary)] w-full sm:w-32 focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
            )}

            <button
              type="button"
              onClick={cycleRepeat}
              className={`flex items-center gap-1 px-2.5 py-1.5 sm:py-1 text-xs rounded border transition-colors ${
                master.repeatMode !== 'off'
                  ? 'bg-[var(--accent-muted)] border-[var(--accent)] text-[var(--text-primary)]'
                  : 'bg-[var(--bg-panel)] border-[var(--border-hairline)] text-[var(--text-secondary)]'
              }`}
            >
              {master.repeatMode === 'track' ? (
                <Repeat1 className="w-3.5 h-3.5" />
              ) : (
                <Repeat className="w-3.5 h-3.5" />
              )}
              <span>
                {master.repeatMode === 'off'
                  ? 'Повтор: Выкл'
                  : master.repeatMode === 'track'
                  ? 'Повтор: Трек'
                  : 'Повтор: Очередь'}
              </span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="audio/*,.wav,.flac,.mp3,.ogg,.m4a,.aiff"
              onChange={(e) => {
                if (e.target.files?.length) onAddFiles(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 px-2.5 py-1.5 sm:py-1 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors whitespace-nowrap"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>Файлы</span>
            </button>
          </div>
        </div>

        {queueMode === 'queue' ? (
          <>
            {/* Local / Queued Track Rows */}
            <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
              {filtered.map((trk) => {
                const realIdx = tracks.findIndex((x) => x.id === trk.id);
                const isActive = trk.id === activeTrackId;
                return (
                  <div
                    key={trk.id}
                    className={`flex items-center justify-between gap-3 px-3 py-2.5 transition-colors ${
                      isActive
                        ? 'bg-[var(--accent-muted)]'
                        : 'hover:bg-[var(--bg-surface)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectTrack(trk.id, true)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <span className="font-mono text-xs text-[var(--text-muted)] w-5 text-right shrink-0">
                        {realIdx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          {isActive && isPlaying && (
                            <Play className="w-3 h-3 text-[var(--accent)] shrink-0 fill-current" />
                          )}
                          <span
                            className={`text-xs font-medium truncate ${
                              isActive
                                ? 'text-[var(--accent)] font-semibold'
                                : 'text-[var(--text-primary)]'
                            }`}
                          >
                            {trk.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] font-mono tabular-nums mt-0.5">
                          <span>{trk.artist || 'Аудиофайл'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{(trk.sampleRate / 1000).toFixed(1)} kHz</span>
                          <span aria-hidden="true">·</span>
                          <span>{trk.channels} ch</span>
                          <span aria-hidden="true">·</span>
                          <span>{trk.bitDepthLabel}</span>
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="font-mono tabular-nums text-xs text-[var(--text-secondary)] mr-2">
                        {formatTime(trk.duration)}
                      </span>
                      <button
                        type="button"
                        disabled={realIdx <= 0}
                        onClick={() => onMoveTrack(realIdx, -1)}
                        className="p-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] disabled:opacity-30 hover:text-[var(--text-primary)]"
                        title="Выше в очереди"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={realIdx >= tracks.length - 1}
                        onClick={() => onMoveTrack(realIdx, 1)}
                        className="p-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] disabled:opacity-30 hover:text-[var(--text-primary)]"
                        title="Ниже в очереди"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={tracks.length <= 1}
                        onClick={() => onRemoveTrack(trk.id)}
                        className="p-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] disabled:opacity-30 hover:text-[var(--danger)]"
                        title="Удалить из очереди"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="px-3 py-2 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[11px] text-[var(--text-muted)] flex items-center justify-between gap-2">
              <span>
                Перетащите файлы WAV, FLAC, MP3, OGG или AIFF сюда — или найдите трек во вкладке «Найти треки в интернете»
              </span>
            </div>
          </>
        ) : (
          /* Internet Music Search + Direct Audio URL View */
          <div className="flex-1 flex flex-col min-h-0">
            <div className="p-2.5 sm:p-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-2">
              <form onSubmit={handleSearchInternet} className="flex flex-col sm:flex-row flex-wrap gap-2">
                <div className="relative flex-1 min-w-0 sm:min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={onlineQuery}
                    onChange={(e) => setOnlineQuery(e.target.value)}
                    placeholder="Трек, артист или ссылка SoundCloud..."
                    className="w-full min-h-[38px] sm:min-h-0 pl-8 pr-3 py-1.5 text-xs bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div className="flex gap-2 w-full sm:w-auto">
                  <select
                    value={onlineSource}
                    onChange={(e) =>
                      setOnlineSource(e.target.value as 'all' | OnlineTrackSource)
                    }
                    className="flex-1 sm:flex-initial min-h-[38px] sm:min-h-0 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="all">Все полные каталоги</option>
                    <option value="soundcloud">SoundCloud (Полные треки)</option>
                    <option value="hearthis">Hearthis.at (Музыка и ремиксы)</option>
                    <option value="audius">Audius (Полные треки)</option>
                    <option value="openverse">Openverse (Jamendo и открытые)</option>
                    <option value="archive">Archive.org (Альбомы и концерты)</option>
                  </select>
                  <button
                    type="submit"
                    disabled={searchingOnline || !onlineQuery.trim()}
                    className="flex items-center justify-center gap-1.5 min-h-[38px] sm:min-h-0 px-4 sm:px-3.5 py-1.5 text-xs font-semibold rounded bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    {searchingOnline ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    <span>Найти</span>
                  </button>
                </div>
              </form>

              <form onSubmit={handleImportDirectUrl} className="flex flex-col sm:flex-row gap-2 sm:items-center">
                <div className="relative flex-1 min-w-0">
                  <Link2 className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="url"
                    value={directUrl}
                    onChange={(e) => setDirectUrl(e.target.value)}
                    placeholder="Ссылка на MP3/WAV/FLAC или трек SoundCloud (https://...)"
                    className="w-full min-h-[36px] sm:min-h-0 pl-8 pr-3 py-1 text-[11px] bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loadingDirectUrl || !directUrl.trim()}
                  className="flex items-center justify-center gap-1 min-h-[36px] sm:min-h-0 px-3 py-1 text-[11px] font-medium rounded border border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-40 whitespace-nowrap w-full sm:w-auto"
                >
                  {loadingDirectUrl ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Plus className="w-3 h-3" />
                  )}
                  <span>Загрузить по URL</span>
                </button>
              </form>

              {onlineError && (
                <div className="px-2.5 py-1.5 rounded border border-[var(--danger)] bg-red-950/30 text-[11px] text-red-300">
                  {onlineError}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-hairline)]">
              {searchingOnline && (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--text-secondary)]">
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
                  <span>Поиск полных треков в открытых каталогах...</span>
                </div>
              )}

              {!searchingOnline && !hasSearched && (
                <div className="p-5 sm:p-6 text-center space-y-2 text-xs text-[var(--text-secondary)] max-w-md mx-auto">
                  <Globe className="w-8 h-8 text-[var(--accent)] mx-auto opacity-80" />
                  <div className="font-semibold text-[var(--text-primary)]">
                    Поиск полных треков прямо в редактор
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                    Только полные версии без 30-секундных обрезков: <strong className="text-[var(--text-secondary)]">SoundCloud</strong> (миллионы треков, миксы, ремиксы),{' '}
                    <strong className="text-[var(--text-secondary)]">Hearthis.at</strong>,{' '}
                    <strong className="text-[var(--text-secondary)]">Audius</strong>,{' '}
                    <strong className="text-[var(--text-secondary)]">Openverse / Jamendo</strong> и{' '}
                    <strong className="text-[var(--text-secondary)]">Archive.org</strong>, а также прямые ссылки на треки SoundCloud или MP3/WAV/FLAC.
                  </p>
                </div>
              )}

              {!searchingOnline && hasSearched && onlineResults.length === 0 && !onlineError && (
                <div className="p-8 text-center text-xs text-[var(--text-muted)]">
                  По запросу «{onlineQuery}» ничего не найдено. Попробуйте изменить написание или выбрать другой каталог.
                </div>
              )}

              {!searchingOnline &&
                onlineResults.map((item) => {
                  const isBusy = loadingTrackId === item.id;
                  const isAdded = Boolean(addedTrackIds[item.id]);
                  return (
                    <div
                      key={item.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-3 px-2.5 sm:px-3 py-2.5 sm:py-2 hover:bg-[var(--bg-surface)] transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {isSafeArtworkUrl(item.artworkUrl) ? (
                          <img
                            src={item.artworkUrl}
                            alt=""
                            loading="lazy"
                            className="w-10 h-10 sm:w-9 sm:h-9 rounded object-cover border border-[var(--border-hairline)] shrink-0 bg-[var(--bg-surface)]"
                          />
                        ) : (
                          <div className="w-10 h-10 sm:w-9 sm:h-9 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] flex items-center justify-center shrink-0">
                            <Music className="w-4 h-4 text-[var(--text-muted)]" />
                          </div>
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                            {item.title}
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] mt-0.5 flex-wrap">
                            <span className="truncate max-w-[140px] sm:max-w-[160px] text-[var(--text-secondary)]">
                              {item.artist}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[10px]">
                              {SOURCE_LABELS[item.source]}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="text-[10px] font-medium text-[var(--accent)]">
                              {item.formatLabel}
                            </span>
                            {item.durationSec > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums text-[10px]">
                                  {formatTime(item.durationSec).slice(0, 5)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 justify-end">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleQueueOnlineItem(item, false)}
                          className={`flex-1 sm:flex-initial flex items-center justify-center gap-1 px-2.5 py-1.5 sm:py-1 text-[11px] rounded border transition-colors whitespace-nowrap ${
                            isAdded
                              ? 'border-[var(--accent)] bg-[var(--accent-muted)] text-[var(--accent)]'
                              : 'border-[var(--border-hairline)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)]'
                          }`}
                          title="Загрузить и добавить в очередь"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : isAdded ? (
                            <Check className="w-3 h-3" />
                          ) : (
                            <Plus className="w-3 h-3" />
                          )}
                          <span>{isAdded ? 'В очереди' : 'В очередь'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleQueueOnlineItem(item, true)}
                          className="flex-1 sm:flex-initial flex items-center justify-center gap-1 px-3 py-1.5 sm:py-1 text-[11px] font-semibold rounded bg-[var(--accent)] text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] disabled:opacity-50 transition-colors whitespace-nowrap"
                          title="Загрузить, добавить в очередь и сразу включить"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          <span>Играть</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )}
      </div>

      {/* Right 5 cols: Master Channel Conditioning, Varispeed & Loop A-B */}
      <div className="xl:col-span-5 flex flex-col gap-3 bg-[var(--bg-panel)] border border-[var(--border-hairline)] rounded-md p-2.5 sm:p-3 lg:overflow-y-auto">
        <div className="text-xs font-semibold text-[var(--text-primary)] border-b border-[var(--border-hairline)] pb-2">
          Тонкая настройка канала, скорости и петли A–B
        </div>

        {/* Rotary Knobs Bank */}
        <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-center justify-items-center sm:justify-around gap-3 py-2.5 px-2 bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded">
          <PrecisionKnob
            label="Pre-Gain"
            value={master.preGainDb}
            min={-24}
            max={24}
            step={0.1}
            defaultValue={0}
            bipolar
            unit="dB"
            decimals={1}
            onChange={(v) => onUpdateMaster({preGainDb: v})}
          />
          <PrecisionKnob
            label="Громкость"
            value={master.masterVolumeDb}
            min={-60}
            max={12}
            step={0.1}
            defaultValue={0}
            bipolar
            unit="dB"
            decimals={1}
            onChange={(v) => onUpdateMaster({masterVolumeDb: v})}
          />
          <PrecisionKnob
            label="Баланс L/R"
            value={master.pan}
            min={-1}
            max={1}
            step={0.02}
            defaultValue={0}
            bipolar
            decimals={2}
            formatValue={(v) =>
              Math.abs(v) < 0.02
                ? 'Center'
                : v < 0
                ? `${Math.round(Math.abs(v) * 100)}L`
                : `${Math.round(v * 100)}R`
            }
            onChange={(v) => onUpdateMaster({pan: v})}
          />
          <PrecisionKnob
            label="Стерео-база"
            value={master.stereoWidth}
            min={0}
            max={200}
            step={1}
            defaultValue={100}
            unit="%"
            decimals={0}
            onChange={(v) => onUpdateMaster({stereoWidth: v})}
          />
          <PrecisionKnob
            label="Скорость"
            value={master.playbackRate}
            min={0.25}
            max={2.0}
            step={0.01}
            defaultValue={1.0}
            unit="x"
            decimals={2}
            onChange={(v) => onUpdateMaster({playbackRate: v})}
          />
        </div>

        {/* Phase, Mono, Pitch Lock */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
          <button
            type="button"
            onClick={() => onUpdateMaster({mono: !master.mono})}
            className={`px-2.5 py-2 rounded border text-center transition-colors ${
              master.mono
                ? 'bg-[var(--accent)] text-[var(--accent-contrast)] border-[var(--accent)] font-semibold'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)]'
            }`}
          >
            Моно сумма (L+R)
          </button>

          <button
            type="button"
            onClick={() => onUpdateMaster({swapLR: !master.swapLR})}
            className={`px-2.5 py-2 rounded border text-center transition-colors ${
              master.swapLR
                ? 'bg-[var(--accent)] text-[var(--accent-contrast)] border-[var(--accent)] font-semibold'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)]'
            }`}
          >
            Поменять L ↔ R
          </button>

          <button
            type="button"
            onClick={() => onUpdateMaster({preservePitch: !master.preservePitch})}
            className={`px-2.5 py-2 rounded border text-center transition-colors ${
              master.preservePitch
                ? 'bg-[var(--accent-muted)] text-[var(--text-primary)] border-[var(--accent)]'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)]'
            }`}
          >
            Сохранять тон (Pitch)
          </button>

          <button
            type="button"
            onClick={() => onUpdateMaster({phaseInvertL: !master.phaseInvertL})}
            className={`px-2.5 py-2 rounded border text-center transition-colors ${
              master.phaseInvertL
                ? 'bg-[var(--warn)] text-black border-[var(--warn)] font-semibold'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)]'
            }`}
          >
            Инверсия фазы L (Ø)
          </button>

          <button
            type="button"
            onClick={() => onUpdateMaster({phaseInvertR: !master.phaseInvertR})}
            className={`px-2.5 py-2 rounded border text-center transition-colors ${
              master.phaseInvertR
                ? 'bg-[var(--warn)] text-black border-[var(--warn)] font-semibold'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)]'
            }`}
          >
            Инверсия фазы R (Ø)
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdateMaster({
                preGainDb: 0,
                masterVolumeDb: 0,
                pan: 0,
                stereoWidth: 100,
                playbackRate: 1,
                mono: false,
                swapLR: false,
                phaseInvertL: false,
                phaseInvertR: false,
              })
            }
            className="px-2.5 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Сброс канала
          </button>
        </div>

        {/* Loop A-B Region Controls */}
        <div className="border-t border-[var(--border-hairline)] pt-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              Регион зацикливания (Петля A–B)
            </span>
            <button
              type="button"
              onClick={() =>
                onUpdateMaster({loopRegionEnabled: !master.loopRegionEnabled})
              }
              className={`px-2.5 py-1 text-xs rounded border font-medium ${
                master.loopRegionEnabled
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)] border-[var(--accent)]'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)]'
              }`}
            >
              {master.loopRegionEnabled ? 'Петля A–B Вкл' : 'Петля A–B Выкл'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <button
              type="button"
              onClick={() =>
                onUpdateMaster({
                  loopStart: currentTime,
                  loopEnd:
                    master.loopEnd > currentTime
                      ? master.loopEnd
                      : Math.min(activeTrack?.duration || 10, currentTime + 4),
                  loopRegionEnabled: true,
                })
              }
              className="px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--accent)] text-[var(--text-primary)] font-mono tabular-nums"
            >
              Точка A: {formatTime(master.loopStart)}
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateMaster({
                  loopEnd: Math.max(master.loopStart + 0.1, currentTime),
                  loopRegionEnabled: true,
                })
              }
              className="px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--accent)] text-[var(--text-primary)] font-mono tabular-nums"
            >
              Точка B: {formatTime(master.loopEnd)}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

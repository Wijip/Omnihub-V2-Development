import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import useSWR from 'swr';
import { io } from 'socket.io-client';
import api from '../lib/api';
import { 
  BarChart2, Users, Play, Eye, TrendingUp, TrendingDown, 
  Loader2, ChevronRight, Settings, Save, PieChart, 
  Cpu, HardDrive, Activity, Clock, AlertCircle, CheckCircle2,
  MessageSquare, EyeOff, Trash2, X, Lock, Database, Calendar, RotateCcw,
  Power, ShieldCheck, Sparkles, Radio, RefreshCw
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { TableRowSkeleton } from '../components/Skeleton';
import { cn, formatStorageSize } from '../lib/utils';
import { 
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, 
  ResponsiveContainer, BarChart, Bar, Cell
} from 'recharts';

const fetcher = (url: string) => api.get(url).then(res => res.data);

export default function AdminPage() {
  const { data: stats, error: statsError, mutate: mutateStats } = useSWR('/admin/stats', fetcher, {
    refreshInterval: 5000, // Faster refresh for real-time feel
    revalidateOnFocus: true
  });

  const { data: queueData, mutate: mutateQueue } = useSWR('/admin/queue', fetcher, {
    refreshInterval: 2000 // Very fast refresh for queue
  });

  const { data: settingsData, mutate: mutateSettings } = useSWR('/admin/settings', fetcher);
  const { data: usersData, mutate: mutateUsers } = useSWR('/admin/users', fetcher);
  const { data: reportsData, mutate: mutateReports } = useSWR('/admin/reports', fetcher);
  const { data: commentsData, mutate: mutateComments } = useSWR('/admin/comments', fetcher);

  const [settings, setSettings] = useState<any[]>([]);
  const [encodingResolutions, setEncodingResolutions] = useState<Record<string, boolean>>({
    '144p': false,
    '240p': false,
    '360p': true,
    '480p': true,
    '720p': true,
    '1080p': true,
    '1440p': false,
  });
  const [resolutionWarning, setResolutionWarning] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'stats' | 'settings' | 'users' | 'reports' | 'comments' | 'programs'>('stats');
  const { data: dbHealth, mutate: mutateDbHealth } = useSWR(
    activeTab === 'stats' ? '/admin/database-health' : null,
    fetcher,
    {
      refreshInterval: 45000, // Auto-refresh setiap 45 detik (Fase 7)
      revalidateOnFocus: true
    }
  );
  const [isRefreshingDb, setIsRefreshingDb] = useState(false);

  const { data: storageHealth, mutate: mutateStorageHealth } = useSWR(
    activeTab === 'stats' || activeTab === 'settings' ? '/admin/storage-health' : null,
    fetcher,
    {
      refreshInterval: 45000,
      revalidateOnFocus: true
    }
  );
  const [isRefreshingStorage, setIsRefreshingStorage] = useState(false);
  const [storageQuotaMode, setStorageQuotaMode] = useState<'unlimited' | 'custom'>('unlimited');
  const [storageQuotaInputGB, setStorageQuotaInputGB] = useState<string>('');

  const handleRefreshStorageHealth = async () => {
    setIsRefreshingStorage(true);
    try {
      const res = await api.get('/admin/storage-health?refresh=1');
      mutateStorageHealth(res.data, false);
    } catch (err) {
      console.error('Failed to refresh storage health:', err);
    } finally {
      setIsRefreshingStorage(false);
    }
  };

  const handleRefreshDbHealth = async () => {
    setIsRefreshingDb(true);
    try {
      const res = await api.get('/admin/database-health?refresh=1');
      mutateDbHealth(res.data, false);
    } catch (err) {
      console.error('Failed to refresh database health:', err);
    } finally {
      setIsRefreshingDb(false);
    }
  };

  const formatDbBytesUI = (bytes: number = 0) => {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    const kb = bytes / 1024;
    if (kb < 1024) return `${kb.toFixed(1)} KB`;
    const mb = kb / 1024;
    if (mb < 1024) return `${mb.toFixed(2)} MB`;
    return `${(mb / 1024).toFixed(2)} GB`;
  };
  const [saveStatus, setSaveStatus] = useState<string | null>(null);

  // System Control Center States (Fase 3 & 5)
  const [lifecycleModal, setLifecycleModal] = useState<'restart' | 'shutdown' | null>(null);
  const [lifecycleState, setLifecycleState] = useState<'idle' | 'restarting' | 'shutting_down' | 'offline' | 'done' | 'error'>('idle');
  const [lifecycleMessage, setLifecycleMessage] = useState<string | null>(null);

  const [isCheckingSystem, setIsCheckingSystem] = useState(false);
  const [showCheckModal, setShowCheckModal] = useState(false);
  const [systemCheckResult, setSystemCheckResult] = useState<any | null>(null);

  const [isCleaningSystem, setIsCleaningSystem] = useState(false);
  const [showCleanupModal, setShowCleanupModal] = useState(false);
  const [cleanupResult, setCleanupResult] = useState<any | null>(null);

  const [isReconcilingQueue, setIsReconcilingQueue] = useState(false);

  const restartTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (restartTimerRef.current !== null) {
        window.clearTimeout(restartTimerRef.current);
      }
    };
  }, []);

  // Real-time Socket.IO Lifecycle Listener
  useEffect(() => {
    let socket: any;
    try {
      socket = io();
      socket.on('system-lifecycle', (payload: any) => {
        if (!isMountedRef.current) return;
        if (payload?.action === 'restart') {
          setLifecycleState('restarting');
          setLifecycleMessage(payload.message || 'Server sedang merestart...');
        } else if (payload?.action === 'shutdown') {
          setLifecycleState('offline');
          setLifecycleMessage(payload.message || 'Server telah dimatikan secara aman.');
        }
      });
      socket.on('queue-reconciled', () => {
        if (!isMountedRef.current) return;
        mutateQueue();
        mutateStats();
      });
    } catch {
      // Ignore if socket client fails
    }
    return () => {
      if (socket) socket.disconnect();
    };
  }, []);

  // System Control Actions [1] - [4] & Queue Reconcile (Fase 5)
  const handleReconcileQueue = async () => {
    if (isReconcilingQueue) return;
    setIsReconcilingQueue(true);
    try {
      const res = await api.post('/admin/queue/reconcile');
      if (!isMountedRef.current) return;
      await mutateQueue();
      await mutateStats();
      const count = res.data?.reconciledCount || 0;
      setLifecycleMessage(count > 0 
        ? `Berhasil membersihkan ${count} task zombie antrean.` 
        : 'Antrean encoding sudah bersih dan sinkron.');
      setLifecycleState('done');
      setTimeout(() => {
        if (isMountedRef.current) {
          setLifecycleMessage(null);
          setLifecycleState('idle');
        }
      }, 4000);
    } catch (err: any) {
      if (!isMountedRef.current) return;
      setLifecycleMessage(err?.response?.data?.error || 'Gagal merekonsiliasi antrean.');
      setLifecycleState('error');
    } finally {
      if (isMountedRef.current) {
        setIsReconcilingQueue(false);
      }
    }
  };

  const handleSystemCheck = async () => {
    if (isCheckingSystem) return;
    setIsCheckingSystem(true);
    try {
      const res = await api.get('/admin/system-check');
      if (!isMountedRef.current) return;
      setSystemCheckResult(res.data);
      setShowCheckModal(true);
    } catch (err: any) {
      if (!isMountedRef.current) return;
      setLifecycleState('error');
      setLifecycleMessage(err?.response?.data?.error || 'Gagal memuat diagnosa Cek Sistem.');
    } finally {
      if (isMountedRef.current) {
        setIsCheckingSystem(false);
      }
    }
  };

  const handleSystemCleanup = async (dryRun = false) => {
    if (isCleaningSystem) return;
    setIsCleaningSystem(true);
    try {
      const res = await api.post('/admin/system-cleanup', { dryRun });
      if (!isMountedRef.current) return;
      setCleanupResult(res.data);
      setShowCleanupModal(true);
      await mutateStats();
      await mutateQueue();
    } catch (err: any) {
      if (!isMountedRef.current) return;
      setLifecycleState('error');
      setLifecycleMessage(err?.response?.data?.error || 'Gagal menjalankan pembersihan sistem.');
    } finally {
      if (isMountedRef.current) {
        setIsCleaningSystem(false);
      }
    }
  };

  const handleConfirmRestart = async () => {
    const previousStartedAt = stats?.serverStartedAt || null;
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
    }
    setLifecycleModal(null);
    setLifecycleState('restarting');
    setLifecycleMessage('Mengirim sinyal restart ke server...');

    try {
      await api.post('/admin/restart');
      if (!isMountedRef.current) return;
      setLifecycleMessage('Server sedang drain & memuat ulang proses backend...');

      const pollServerBackOnline = async (attempt: number) => {
        if (!isMountedRef.current) return;
        if (attempt > 30) {
          setLifecycleState('error');
          setLifecycleMessage('Server belum merespons ulang. Jika tidak berjalan via run_dev.bat, jalankan npm run dev secara manual.');
          return;
        }
        try {
          const res = await api.get('/admin/stats');
          if (!isMountedRef.current) return;
          const nextStartedAt = res.data?.serverStartedAt || null;
          if (!previousStartedAt || nextStartedAt !== previousStartedAt) {
            await mutateStats(res.data, false);
            setLifecycleState('done');
            setLifecycleMessage('Server berhasil restart dan sudah aktif kembali.');
            restartTimerRef.current = window.setTimeout(() => {
              if (isMountedRef.current) {
                setLifecycleState('idle');
                setLifecycleMessage(null);
              }
            }, 5000);
            return;
          }
        } catch {
          // Server masih proses restart
        }
        restartTimerRef.current = window.setTimeout(() => pollServerBackOnline(attempt + 1), 1500);
      };

      restartTimerRef.current = window.setTimeout(() => pollServerBackOnline(1), 1500);
    } catch (err: any) {
      if (!isMountedRef.current) return;
      setLifecycleState('error');
      setLifecycleMessage(err?.response?.data?.error || 'Gagal mengirim sinyal restart server.');
    }
  };

  const handleConfirmShutdown = async () => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
    }
    setLifecycleModal(null);
    setLifecycleState('shutting_down');
    setLifecycleMessage('Mengirim sinyal shutdown aman ke server...');

    try {
      await api.post('/admin/shutdown');
      if (!isMountedRef.current) return;
      setLifecycleState('offline');
      setLifecycleMessage('Server telah dimatikan secara aman (Exit Code 0). Silakan nyalakan kembali melalui terminal jika ingin melanjutkan.');
    } catch (err: any) {
      if (!isMountedRef.current) return;
      setLifecycleState('error');
      setLifecycleMessage(err?.response?.data?.error || 'Gagal mengirim sinyal shutdown server.');
    }
  };

  // Keyboard Shortcuts [1] - [4] & Escape dengan Focus Guard Ketat (Task 3.2)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Abaikan jika tombol modifier aktif (Ctrl, Alt, Meta)
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      // Escape menutup modal yang terbuka
      if (e.key === 'Escape') {
        if (showCheckModal || showCleanupModal || lifecycleModal) {
          e.preventDefault();
          setShowCheckModal(false);
          setShowCleanupModal(false);
          setLifecycleModal(null);
          return;
        }
      }

      // Focus Guard Ketat: Abaikan jika target input, textarea, select, contenteditable
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable) {
          return;
        }
      }

      if (e.key === '1') {
        e.preventDefault();
        handleSystemCheck();
      } else if (e.key === '2') {
        e.preventDefault();
        handleSystemCleanup(false);
      } else if (e.key === '3') {
        e.preventDefault();
        setLifecycleModal('restart');
      } else if (e.key === '4') {
        e.preventDefault();
        setLifecycleModal('shutdown');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showCheckModal, showCleanupModal, lifecycleModal, isCheckingSystem, isCleaningSystem, lifecycleState]);
  
  const [programsList, setProgramsList] = useState<any[]>([]);
  const [studentProgressList, setStudentProgressList] = useState<any[]>([]);
  const [newProgName, setNewProgName] = useState('');
  const [newProgType, setNewProgType] = useState<'reset_monthly' | 'continuous'>('reset_monthly');
  const [newProgQuota, setNewProgQuota] = useState<number | ''>(10);

  const fetchProgramsAndProgress = () => {
    api.get('/programs').then(res => setProgramsList(res.data)).catch(console.error);
    api.get('/admin/student-progress').then(res => setStudentProgressList(res.data)).catch(console.error);
  };

  useEffect(() => {
    if (activeTab === 'programs') {
      fetchProgramsAndProgress();
    }
  }, [activeTab]);

  const handleAddProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProgName) return;
    try {
      await api.post('/admin/programs', {
        program_name: newProgName,
        type: newProgType,
        max_quota: newProgQuota
      });
      setNewProgName('');
      fetchProgramsAndProgress();
    } catch (err) {
      alert('Gagal menambah program.');
    }
  };

  const handleDeleteProgram = async (id: number) => {
    if (!confirm('Yakin ingin menghapus program ini?')) return;
    try {
      await api.delete(`/admin/programs/${id}`);
      fetchProgramsAndProgress();
    } catch (err) {
      alert('Gagal menghapus program.');
    }
  };

  const [passwordModalUser, setPasswordModalUser] = useState<any>(null);
  const [drawerUser, setDrawerUser] = useState<any>(null);

  useEffect(() => {
    if (settingsData) {
      if (Array.isArray(settingsData)) {
        setSettings(settingsData);
        const resItem = settingsData.find((s: any) => s.setting_key === 'encoding_resolutions');
        if (resItem?.setting_value) {
          try {
            const parsed = typeof resItem.setting_value === 'string'
              ? JSON.parse(resItem.setting_value)
              : resItem.setting_value;
            if (parsed && typeof parsed === 'object') {
              setEncodingResolutions(prev => ({ ...prev, ...parsed }));
            }
          } catch {
            /* ignore invalid JSON */
          }
        }
        const quotaItem = settingsData.find((s: any) => s.setting_key === 'storage_quota_gb');
        if (quotaItem && quotaItem.setting_value && Number(quotaItem.setting_value) > 0) {
          setStorageQuotaMode('custom');
          setStorageQuotaInputGB(String(quotaItem.setting_value));
        } else {
          setStorageQuotaMode('unlimited');
          setStorageQuotaInputGB('');
        }
      } else if (typeof settingsData === 'object') {
        const arr = [
          { setting_key: 'max_upload_size_mb', setting_value: String((settingsData.maxUploadSizeGB || 5) * 1024) },
          { setting_key: 'encoding_engine', setting_value: settingsData.engine || 'gpu' }
        ];
        setSettings(arr);
      }
    }
  }, [settingsData]);

  const handleUpdateUser = async (userId: number, data: any) => {
    try {
      await api.put(`/admin/users/${userId}`, {
        ...data,
        is_blocked: data.isBlocked !== undefined ? data.isBlocked : data.is_blocked
      });
      mutateUsers();
    } catch (err) {
      console.error('Failed to update user', err);
    }
  };

  const handleUpdateReport = async (reportId: number, status: string) => {
    try {
      await api.post(`/admin/reports/${reportId}/status`, { status });
      mutateReports();
    } catch (err) {
      console.error('Failed to update report');
    }
  };

  const handleDeleteVideo = async (videoId: number) => {
    if (!confirm('Are you sure you want to delete this video? This action cannot be undone.')) return;
    try {
      await api.delete(`/videos/${videoId}`);
      mutateStats();
    } catch (err) {
      console.error('Failed to delete video');
      alert('Failed to delete video');
    }
  };

  const handleDeleteComment = async (commentId: number) => {
    if (!confirm('Are you sure you want to delete this comment?')) return;
    try {
      await api.delete(`/admin/comments/${commentId}`);
      mutateComments();
    } catch (err) {
      console.error('Failed to delete comment');
      alert('Failed to delete comment');
    }
  };

  const activeResolutionCount = Object.values(encodingResolutions).filter(Boolean).length;

  const toggleResolution = (resKey: string) => {
    const nextValue = !encodingResolutions[resKey];
    if (!nextValue && activeResolutionCount <= 1) {
      setResolutionWarning('Minimal 1 resolusi encoding harus tetap aktif.');
      setTimeout(() => setResolutionWarning(null), 3500);
      return;
    }
    setResolutionWarning(null);
    setEncodingResolutions(prev => ({ ...prev, [resKey]: nextValue }));
  };

  const applyResolutionPreset = (preset: 'hemat' | 'hd' | 'full2k') => {
    setResolutionWarning(null);
    if (preset === 'hemat') {
      setEncodingResolutions({ '144p': false, '240p': false, '360p': true, '480p': true, '720p': false, '1080p': false, '1440p': false });
    } else if (preset === 'hd') {
      setEncodingResolutions({ '144p': false, '240p': false, '360p': true, '480p': true, '720p': true, '1080p': true, '1440p': false });
    } else {
      setEncodingResolutions({ '144p': true, '240p': true, '360p': true, '480p': true, '720p': true, '1080p': true, '1440p': true });
    }
  };

  const handleSaveSettings = async () => {
    if (activeResolutionCount === 0) {
      setResolutionWarning('Minimal 1 resolusi encoding harus aktif sebelum menyimpan.');
      return;
    }
    if (storageQuotaMode === 'custom') {
      const parsedQuota = Number(storageQuotaInputGB);
      if (!Number.isFinite(parsedQuota) || parsedQuota <= 0) {
        setResolutionWarning('Batas kuota storage (GB) harus berupa angka lebih dari 0.');
        return;
      }
    }
    setSaveStatus('saving');
    setResolutionWarning(null);
    try {
      const payload = [
        ...settings
          .filter(s => s.setting_key !== 'encoding_resolutions' && s.setting_key !== 'storage_quota_gb')
          .map(s => ({ key: s.setting_key, value: s.setting_value })),
        { key: 'encoding_resolutions', value: JSON.stringify(encodingResolutions) },
        { key: 'storage_quota_gb', value: storageQuotaMode === 'custom' ? storageQuotaInputGB : '' }
      ];
      await api.post('/admin/settings', { settings: payload });
      setSaveStatus('success');
      mutateSettings();
      mutateStorageHealth();
      setTimeout(() => setSaveStatus(null), 3000);
    } catch (err: any) {
      setSaveStatus('error');
      if (err?.response?.data?.error) {
        setResolutionWarning(err.response.data.error);
      }
    }
  };

  const updateSetting = (key: string, value: string) => {
    setSettings(settings.map(s => s.setting_key === key ? { ...s, setting_value: value } : s));
  };

  if (statsError) return (
    <div className="flex flex-col items-center justify-center py-32 glass rounded-[2.5rem] border border-red-100 dark:border-red-900/30">
      <div className="p-6 bg-red-50 dark:bg-red-500/10 text-red-600 rounded-3xl mb-6">
        <AlertCircle size={48} />
      </div>
      <h2 className="text-2xl font-black mb-2 font-display">Access Denied</h2>
      <p className="text-neutral-500 dark:text-neutral-400 max-w-xs text-center font-medium">
        {statsError.response?.data?.error || 'You do not have permission to view this page.'}
      </p>
      <Link to="/" className="mt-8 bg-brand-600 text-white px-8 py-3 rounded-2xl font-black shadow-xl shadow-brand-500/20 hover:bg-brand-700 transition-all active:scale-95">
        Return to Home
      </Link>
    </div>
  );

  const loading = !stats || !settingsData;

  return (
    <div className="space-y-8 md:space-y-12 pb-24">
      {/* Header Section */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-8">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-brand-50 dark:bg-brand-500/10 text-brand-600 dark:text-brand-400 text-[10px] font-black uppercase tracking-widest">
              <Activity size={12} /> System Overview
            </div>
            {stats?.serverStartedAt && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800/80 text-neutral-600 dark:text-neutral-300 text-[10px] font-bold border border-neutral-200 dark:border-neutral-700/80">
                <Clock size={11} />
                <span>
                  Server aktif sejak{' '}
                  {new Date(stats.serverStartedAt).toLocaleTimeString('id-ID', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
                {stats?.watchTimeEngine && (
                  <span className="text-brand-600 dark:text-brand-400 font-black">
                    • {stats.watchTimeEngine}
                  </span>
                )}
              </div>
            )}
          </div>
          <h1 className="text-3xl md:text-5xl font-black font-display tracking-tight text-neutral-900 dark:text-white">
            Admin Dashboard
          </h1>
          <p className="text-neutral-500 dark:text-neutral-400 font-medium max-w-md">
            Monitor infrastructure health, manage users, and track platform growth in real-time.
          </p>
        </div>

        {/* System Control Bar & Actions */}
        <div className="flex flex-col items-stretch lg:items-end gap-3">
          {/* Action Bar [1]-[4] */}
          <div className="flex flex-wrap items-center lg:justify-end gap-2 p-1.5 rounded-2xl bg-neutral-100/90 dark:bg-neutral-900/90 border border-neutral-200 dark:border-neutral-800 glass shadow-sm">
            {/* [1] Cek Sistem */}
            <button
              type="button"
              disabled={isCheckingSystem || lifecycleState === 'restarting' || lifecycleState === 'shutting_down'}
              onClick={handleSystemCheck}
              title="Shortcut: Tekan angka 1 pada keyboard"
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition-all bg-white dark:bg-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-700/80 text-neutral-700 dark:text-neutral-200 border border-neutral-200/80 dark:border-neutral-700/60 shadow-sm disabled:opacity-50 active:scale-95"
            >
              <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-700 text-[10px] font-black text-neutral-600 dark:text-neutral-300">
                1
              </span>
              {isCheckingSystem ? (
                <Loader2 size={13} className="animate-spin text-emerald-500" />
              ) : (
                <Activity size={13} className="text-emerald-500" />
              )}
              <span>Cek Sistem</span>
            </button>

            {/* [2] Bersihkan Cache */}
            <button
              type="button"
              disabled={isCleaningSystem || lifecycleState === 'restarting' || lifecycleState === 'shutting_down'}
              onClick={() => handleSystemCleanup(false)}
              title="Shortcut: Tekan angka 2 pada keyboard"
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition-all bg-white dark:bg-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-700/80 text-neutral-700 dark:text-neutral-200 border border-neutral-200/80 dark:border-neutral-700/60 shadow-sm disabled:opacity-50 active:scale-95"
            >
              <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-700 text-[10px] font-black text-neutral-600 dark:text-neutral-300">
                2
              </span>
              {isCleaningSystem ? (
                <Loader2 size={13} className="animate-spin text-amber-500" />
              ) : (
                <Trash2 size={13} className="text-amber-500" />
              )}
              <span>Bersihkan Cache</span>
            </button>

            {/* [3] Restart Server */}
            <button
              type="button"
              disabled={lifecycleState === 'restarting' || lifecycleState === 'shutting_down'}
              onClick={() => setLifecycleModal('restart')}
              title="Shortcut: Tekan angka 3 pada keyboard"
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition-all bg-white dark:bg-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-700/80 text-neutral-700 dark:text-neutral-200 border border-neutral-200/80 dark:border-neutral-700/60 shadow-sm disabled:opacity-50 active:scale-95"
            >
              <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-700 text-[10px] font-black text-neutral-600 dark:text-neutral-300">
                3
              </span>
              {lifecycleState === 'restarting' ? (
                <Loader2 size={13} className="animate-spin text-cyan-500" />
              ) : (
                <RotateCcw size={13} className="text-cyan-500" />
              )}
              <span>{lifecycleState === 'restarting' ? 'Merestart...' : 'Restart Server'}</span>
            </button>

            {/* [4] Shutdown */}
            <button
              type="button"
              disabled={lifecycleState === 'restarting' || lifecycleState === 'shutting_down' || lifecycleState === 'offline'}
              onClick={() => setLifecycleModal('shutdown')}
              title="Shortcut: Tekan angka 4 pada keyboard"
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition-all bg-white dark:bg-neutral-800 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-200/80 dark:border-rose-500/30 shadow-sm disabled:opacity-50 active:scale-95"
            >
              <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-[10px] font-black text-rose-600 dark:text-rose-300">
                4
              </span>
              {lifecycleState === 'shutting_down' ? (
                <Loader2 size={13} className="animate-spin text-rose-500" />
              ) : (
                <Power size={13} className="text-rose-500" />
              )}
              <span>{lifecycleState === 'shutting_down' ? 'Mematikan...' : 'Shutdown'}</span>
            </button>
          </div>

          {/* Feedback & Lifecycle Status Banners */}
          {lifecycleMessage && (
            <div
              className={cn(
                'inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-all',
                lifecycleState === 'done'
                  ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
                  : lifecycleState === 'error'
                  ? 'bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-500/30'
                  : lifecycleState === 'offline'
                  ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'
                  : 'bg-brand-50 dark:bg-brand-500/10 text-brand-700 dark:text-brand-300 border-brand-200 dark:border-brand-500/30'
              )}
            >
              {lifecycleState === 'done' ? (
                <CheckCircle2 size={13} />
              ) : lifecycleState === 'error' ? (
                <AlertCircle size={13} />
              ) : lifecycleState === 'offline' ? (
                <Power size={13} />
              ) : (
                <Loader2 size={13} className="animate-spin" />
              )}
              <span>{lifecycleMessage}</span>
            </div>
          )}

          <div className="flex bg-neutral-100 dark:bg-neutral-900 p-1.5 rounded-2xl overflow-x-auto no-scrollbar glass shadow-inner border border-neutral-200 dark:border-neutral-800">
          {(['stats', 'settings', 'users', 'comments', 'reports', 'programs'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-6 md:px-8 py-3 rounded-xl text-xs md:text-sm font-black transition-all capitalize whitespace-nowrap relative ${
                activeTab === tab 
                  ? 'bg-white dark:bg-neutral-800 text-brand-600 dark:text-brand-400 shadow-xl shadow-black/5 scale-[1.02] z-10' 
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-200 dark:hover:bg-neutral-700/50'
              }`}
            >
              {tab}
              {activeTab === tab && (
                <motion.div 
                  layoutId="activeTab"
                  className="absolute inset-0 bg-white dark:bg-neutral-800 rounded-xl -z-10 shadow-lg"
                  transition={{ type: "spring", bounce: 0.2, duration: 0.6 }}
                />
              )}
            </button>
          ))}
          </div>
        </div>
      </div>

      {activeTab === 'stats' && (
        <div className="space-y-8 md:space-y-12">
          {/* Resource Usage & Queue Section */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 md:gap-8">
            {/* Resource Stats */}
            <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-6 min-w-0">
              <ResourceCard 
                icon={<Cpu size={24} />} 
                label="CPU Load" 
                value={stats?.resources?.cpu || 0} 
                unit="%" 
                color="blue"
              />
              <ResourceCard 
                icon={<HardDrive size={24} />} 
                label="Memory Usage" 
                value={stats?.resources?.memory || 0} 
                unit="%" 
                color="purple"
              />
              <div className="sm:col-span-2 glass rounded-[2.5rem] p-8 border border-neutral-100 dark:border-neutral-800 min-w-0">
                <div className="flex items-center justify-between mb-8">
                  <h3 className="font-black text-lg font-display">Traffic Analytics</h3>
                  <div className="flex items-center gap-4">
                    <div className="flex items-center gap-2 text-[10px] font-black text-neutral-400 uppercase tracking-widest">
                      <div className="w-2 h-2 rounded-full bg-brand-500" /> Views
                    </div>
                  </div>
                </div>
                <div className="h-[240px] w-full min-w-0 relative">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={240}>
                    <AreaChart data={[...(stats?.viewsByDay || [])].reverse()}>
                      <defs>
                        <linearGradient id="colorViews" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3}/>
                          <stop offset="95%" stopColor="#3b82f6" stopOpacity={0}/>
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#88888822" />
                      <XAxis 
                        dataKey="date" 
                        axisLine={false} 
                        tickLine={false} 
                        tick={{ fontSize: 10, fontWeight: 700, fill: '#888' }}
                        dy={10}
                      />
                      <YAxis hide />
                      <Tooltip 
                        contentStyle={{ 
                          backgroundColor: '#000', 
                          border: 'none', 
                          borderRadius: '12px',
                          color: '#fff',
                          fontSize: '12px',
                          fontWeight: 'bold'
                        }}
                      />
                      <Area 
                        type="monotone" 
                        dataKey="count" 
                        stroke="#3b82f6" 
                        strokeWidth={4}
                        fillOpacity={1} 
                        fill="url(#colorViews)" 
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            {/* Encoding Queue (Fase 5.5) */}
            <div className="glass rounded-[2.5rem] p-8 border border-neutral-100 dark:border-neutral-800 flex flex-col min-w-0">
              <div className="flex items-center justify-between mb-6">
                <h3 className="font-black text-lg font-display flex items-center gap-2">
                  <Clock size={20} className="text-brand-500" /> Encoding Queue
                </h3>
                <div className="flex items-center gap-2">
                  {queueData?.totalStalled > 0 && (
                    <button
                      type="button"
                      disabled={isReconcilingQueue}
                      onClick={handleReconcileQueue}
                      className="px-2.5 py-1 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30 text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all disabled:opacity-50 active:scale-95"
                      title="Bersihkan task yang tidak memiliki worker aktif di memori"
                    >
                      {isReconcilingQueue ? <Loader2 size={11} className="animate-spin" /> : <Trash2 size={11} />}
                      <span>Bersihkan Macet ({queueData.totalStalled})</span>
                    </button>
                  )}
                  <span className="px-3 py-1 rounded-full bg-brand-50 dark:bg-brand-500/10 text-brand-600 dark:text-brand-400 text-[10px] font-black uppercase tracking-widest">
                    {queueData?.pending ?? 0} Active
                  </span>
                </div>
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto no-scrollbar max-h-[400px]">
                {queueData?.processing?.map((video: any) => (
                  <QueueItem key={video.id} video={video} status="processing" />
                ))}
                {queueData?.waiting?.map((video: any) => (
                  <QueueItem key={video.id} video={video} status="waiting" />
                ))}
                {queueData?.stalled?.map((video: any) => (
                  <QueueItem key={video.id} video={video} status="stalled" onClear={handleReconcileQueue} />
                ))}
                {(!queueData?.processing?.length && !queueData?.waiting?.length && (!queueData?.stalled || queueData.stalled.length === 0)) && (
                  <div className="flex flex-col items-center justify-center py-12 text-neutral-400">
                    <CheckCircle2 size={32} className="mb-2 opacity-20 text-emerald-500" />
                    <p className="text-xs font-bold uppercase tracking-widest">Queue is empty & healthy</p>
                  </div>
                )}
              </div>

              <div className="mt-6 pt-6 border-t border-neutral-100 dark:border-neutral-800">
                <div className="flex items-center justify-between text-[10px] font-black text-neutral-400 uppercase tracking-widest">
                  <span>Hardware Acceleration</span>
                  <span className={stats?.resources?.hasNVENC ? 'text-green-500' : 'text-red-500'}>
                    {stats?.resources?.hasNVENC ? 'NVENC ACTIVE' : 'CPU ONLY'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Core Stats Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 md:gap-8">
            <StatCard 
              icon={<Users size={24} />} 
              label="Total Users" 
              value={typeof stats?.totalUsers === 'object' ? (stats?.totalUsers?.count ?? 0) : (stats?.totalUsers || 0)} 
              trend={stats?.totalUsers?.trend || 0}
              color="blue"
            />
            <StatCard 
              icon={<Play size={24} />} 
              label="Total Videos" 
              value={typeof stats?.totalVideos === 'object' ? (stats?.totalVideos?.count ?? 0) : (stats?.totalVideos || 0)} 
              trend={stats?.totalVideos?.trend || 0}
              color="red"
            />
            <StatCard 
              icon={<Eye size={24} />} 
              label="Total Views" 
              value={typeof stats?.totalViews === 'object' ? (stats?.totalViews?.count ?? 0) : (stats?.totalViews || 0)} 
              trend={stats?.totalViews?.trend || 0}
              color="orange"
            />
          </div>

          {/* Database Health & Storage Card (Fase 7) */}
          <div className="glass border border-neutral-100 dark:border-neutral-800 rounded-[2.5rem] p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className={cn(
                  "p-3.5 rounded-2xl",
                  dbHealth?.connected === false
                    ? "bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400"
                    : "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                )}>
                  <Database size={24} />
                </div>
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="text-xl font-black text-neutral-900 dark:text-white font-display">
                      Database Health & Storage
                    </h2>
                    <span className={cn(
                      "px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border",
                      !dbHealth
                        ? "bg-neutral-100 dark:bg-neutral-800 text-neutral-500 border-neutral-200 dark:border-neutral-700"
                        : dbHealth.connected
                          ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                          : "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30"
                    )}>
                      {!dbHealth ? 'Checking...' : dbHealth.connected ? 'Connected' : 'Disconnected'}
                    </span>
                    {dbHealth?.cached && (
                      <span className="text-[10px] font-bold text-neutral-400 bg-neutral-100 dark:bg-neutral-800 px-2 py-0.5 rounded-md">
                        Cached ({dbHealth.cacheTtlSeconds || 45}s)
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-neutral-400 font-semibold mt-0.5">
                    {dbHealth?.schemaName || 'omnihub_reporting'}
                    {dbHealth?.engineVersion ? ` • MySQL ${dbHealth.engineVersion}` : ''}
                    {dbHealth?.checkedAt ? ` • Last checked: ${new Date(dbHealth.checkedAt).toLocaleTimeString('id-ID')}` : ''}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleRefreshDbHealth}
                disabled={isRefreshingDb}
                className="flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-900 hover:bg-neutral-200 dark:hover:bg-neutral-800 text-neutral-800 dark:text-neutral-200 font-black text-xs uppercase tracking-wider transition-all active:scale-95 disabled:opacity-50 self-start sm:self-center"
              >
                <RefreshCw size={14} className={isRefreshingDb ? 'animate-spin' : ''} />
                <span>{isRefreshingDb ? 'Refreshing...' : 'Refresh'}</span>
              </button>
            </div>

            {dbHealth?.connected === false ? (
              <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2.5">
                <AlertCircle size={16} className="shrink-0" />
                <span>Koneksi database terputus: {dbHealth.error || 'Tidak dapat menjangkau MySQL server.'}</span>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <div className="lg:col-span-5 grid grid-cols-2 gap-4">
                  <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
                    <div className="text-[10px] font-black uppercase tracking-widest text-neutral-400">Latency</div>
                    <div className="text-xl font-black text-neutral-900 dark:text-white mt-1">
                      {dbHealth?.latencyMs !== null && dbHealth?.latencyMs !== undefined ? `${dbHealth.latencyMs} ms` : '—'}
                    </div>
                    <div className="text-[11px] font-semibold text-neutral-400 mt-0.5">
                      Pool max {dbHealth?.pool?.connectionLimit ?? 50}
                    </div>
                  </div>
                  <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
                    <div className="text-[10px] font-black uppercase tracking-widest text-neutral-400">Total Size</div>
                    <div className="text-xl font-black text-neutral-900 dark:text-white mt-1">
                      {formatDbBytesUI(dbHealth?.size?.totalBytes || 0)}
                    </div>
                    <div className="text-[11px] font-semibold text-neutral-400 mt-0.5">
                      {dbHealth?.size?.tableCount ?? 0} Tabel
                    </div>
                  </div>
                  <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
                    <div className="text-[10px] font-black uppercase tracking-widest text-neutral-400">Data Size</div>
                    <div className="text-lg font-black text-brand-600 dark:text-brand-400 mt-1">
                      {formatDbBytesUI(dbHealth?.size?.dataBytes || 0)}
                    </div>
                  </div>
                  <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
                    <div className="text-[10px] font-black uppercase tracking-widest text-neutral-400">Index Size</div>
                    <div className="text-lg font-black text-purple-600 dark:text-purple-400 mt-1">
                      {formatDbBytesUI(dbHealth?.size?.indexBytes || 0)}
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-7 p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
                  <div className="text-[10px] font-black uppercase tracking-widest text-neutral-400 mb-3">
                    Top 5 Tabel Terbesar
                  </div>
                  {!dbHealth?.topTables?.length ? (
                    <div className="text-xs text-neutral-400 py-4 text-center font-semibold">
                      Belum ada metadata tabel tersedia.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {dbHealth.topTables.map((tbl: any) => (
                        <div key={tbl.name} className="flex items-center justify-between text-xs py-1.5 border-b border-neutral-100 dark:border-neutral-800/70 last:border-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-mono font-bold text-neutral-800 dark:text-neutral-200 truncate">{tbl.name}</span>
                            <span className="text-[10px] text-neutral-400 shrink-0">~{Number(tbl.estimatedRows || 0).toLocaleString()} rows</span>
                          </div>
                          <span className="font-black text-neutral-700 dark:text-neutral-300 shrink-0 ml-3">
                            {formatDbBytesUI(tbl.totalBytes)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* OmniHub Storage & Free Space Card (Fase 8) */}
          <div className="glass border border-neutral-100 dark:border-neutral-800 rounded-[2.5rem] p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className={cn(
                  "p-3.5 rounded-2xl",
                  storageHealth?.status === 'over_quota'
                    ? "bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400"
                    : storageHealth?.status === 'warning_low_space'
                      ? "bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400"
                      : "bg-brand-50 dark:bg-brand-500/10 text-brand-600 dark:text-brand-400"
                )}>
                  <HardDrive size={24} />
                </div>
                <div>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="text-xl font-black text-neutral-900 dark:text-white font-display">
                      OmniHub Storage & Free Space
                    </h2>
                    <span className={cn(
                      "px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border",
                      !storageHealth
                        ? "bg-neutral-100 dark:bg-neutral-800 text-neutral-500 border-neutral-200 dark:border-neutral-700"
                        : storageHealth.status === 'over_quota'
                          ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30"
                          : storageHealth.status === 'warning_low_space'
                            ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30"
                            : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                    )}>
                      {!storageHealth
                        ? 'Checking...'
                        : storageHealth.status === 'over_quota'
                          ? 'Over Quota'
                          : storageHealth.status === 'warning_low_space'
                            ? 'Low Space (≤ 5%)'
                            : 'Healthy'}
                    </span>
                  </div>
                  <p className="text-xs text-neutral-400 font-semibold mt-0.5">
                    Mode: {storageHealth?.storageQuotaGB ? `Kuota Khusus ${storageHealth.storageQuotaGB} GB` : 'Ikuti Free Disk (Unlimited)'}
                    {storageHealth?.checkedAt ? ` • Last checked: ${new Date(storageHealth.checkedAt).toLocaleTimeString('id-ID')}` : ''}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleRefreshStorageHealth}
                disabled={isRefreshingStorage}
                className="flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-900 hover:bg-neutral-200 dark:hover:bg-neutral-800 text-neutral-800 dark:text-neutral-200 font-black text-xs uppercase tracking-wider transition-all active:scale-95 disabled:opacity-50 self-start sm:self-center"
              >
                <RefreshCw size={14} className={isRefreshingStorage ? 'animate-spin' : ''} />
                <span>{isRefreshingStorage ? 'Refreshing...' : 'Refresh'}</span>
              </button>
            </div>

            {(storageHealth?.status === 'warning_low_space' || storageHealth?.status === 'over_quota') && (
              <div className={cn(
                "p-4 rounded-2xl border text-xs font-bold flex flex-col sm:flex-row sm:items-center justify-between gap-3",
                storageHealth.status === 'over_quota'
                  ? "bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300"
                  : "bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-700 dark:text-amber-300"
              )}>
                <div className="flex items-center gap-2.5">
                  <AlertCircle size={18} className="shrink-0" />
                  <span>
                    Peringatan Ruang Penyimpanan: Sisa ruang efektif tinggal {storageHealth.freePercent}% ({formatStorageSize(storageHealth.effectiveFreeBytes)}). Segera bersihkan file temp/arsip atau sesuaikan batas kuota.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('settings')}
                  className="px-3.5 py-1.5 rounded-xl bg-white/80 dark:bg-black/40 text-neutral-900 dark:text-white font-black text-[11px] shrink-0 hover:opacity-90"
                >
                  Atur Kuota
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 space-y-4">
                <div className="grid grid-cols-3 gap-3">
                  <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
                    <div className="text-[10px] font-black uppercase tracking-widest text-neutral-400">Used Size</div>
                    <div className="text-lg font-black text-neutral-900 dark:text-white mt-1">
                      {formatStorageSize(storageHealth?.appUsedBytes || 0)}
                    </div>
                  </div>
                  <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
                    <div className="text-[10px] font-black uppercase tracking-widest text-neutral-400">Free Size</div>
                    <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-1">
                      {formatStorageSize(storageHealth?.effectiveFreeBytes || 0)}
                    </div>
                  </div>
                  <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
                    <div className="text-[10px] font-black uppercase tracking-widest text-neutral-400">
                      {storageHealth?.quotaBytes ? 'Kuota' : 'Disk Total'}
                    </div>
                    <div className="text-lg font-black text-brand-600 dark:text-brand-400 mt-1">
                      {formatStorageSize(storageHealth?.effectiveCapacityBytes || 0)}
                    </div>
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold">
                    <span className="text-neutral-500">Pemakaian Efektif</span>
                    <span className="text-neutral-900 dark:text-white">{storageHealth?.usagePercent ?? 0}% (Sisa {storageHealth?.freePercent ?? 100}%)</span>
                  </div>
                  <div className="w-full h-3 rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                    <div
                      className={cn(
                        "h-full rounded-full transition-all duration-500",
                        storageHealth?.status === 'over_quota'
                          ? "bg-rose-500"
                          : storageHealth?.status === 'warning_low_space'
                            ? "bg-amber-500"
                            : "bg-brand-600"
                      )}
                      style={{ width: `${Math.min(100, Math.max(2, storageHealth?.usagePercent || 0))}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-neutral-400 font-semibold">
                    Disk Fisik Free: {formatStorageSize(storageHealth?.diskFreeBytes || 0)} dari {formatStorageSize(storageHealth?.diskTotalBytes || 0)}
                  </div>
                </div>
              </div>

              <div className="lg:col-span-7 p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
                <div className="text-[10px] font-black uppercase tracking-widest text-neutral-400 mb-3">
                  Rincian Pemakaian Folder Media OmniHub
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {(storageHealth?.folders || []).map((folder: any) => (
                    <div key={folder.name} className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-100 dark:border-neutral-800 text-xs">
                      <span className="font-mono font-bold text-neutral-700 dark:text-neutral-300">/{folder.name}</span>
                      <span className="font-black text-neutral-900 dark:text-white">{formatStorageSize(folder.bytes || 0)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Top Videos Table */}
          <div className="glass border border-neutral-100 dark:border-neutral-800 rounded-[2.5rem] overflow-hidden">
            <div className="p-8 border-b border-neutral-50 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
              <div className="space-y-1">
                <h2 className="text-2xl font-black text-neutral-900 dark:text-white font-display">Top Performing Videos</h2>
                <p className="text-xs text-neutral-400 font-bold uppercase tracking-widest">Most viewed content this month</p>
              </div>
              <button className="bg-neutral-100 dark:bg-neutral-900 text-neutral-900 dark:text-white font-black text-xs px-6 py-3 rounded-xl transition-all flex items-center gap-2 hover:bg-neutral-200 dark:hover:bg-neutral-800 active:scale-95">
                Full Report <ChevronRight size={16} />
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-neutral-50/50 dark:bg-neutral-900/50 text-neutral-400 text-[10px] font-black uppercase tracking-[0.2em]">
                  <tr>
                    <th className="px-8 py-6">Video Details</th>
                    <th className="px-8 py-6">Views</th>
                    <th className="px-8 py-6 hidden md:table-cell">Engine</th>
                    <th className="px-8 py-6">Status</th>
                    <th className="px-8 py-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-50 dark:divide-neutral-800">
                  {loading ? (
                    [...Array(5)].map((_, i) => <TableRowSkeleton key={i} />)
                  ) : (
                    (stats?.topVideos || []).map((video: any) => (
                      <tr key={video.id} className="group hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30 transition-all duration-300">
                        <td className="px-8 py-6">
                          <div className="flex items-center gap-4 min-w-[240px]">
                            <div className="w-24 aspect-video bg-neutral-100 dark:bg-neutral-800 rounded-xl overflow-hidden flex-shrink-0 shadow-sm group-hover:scale-105 transition-transform duration-500">
                              {video.thumbnail_url && <img src={video.thumbnail_url} className="w-full h-full object-cover" referrerPolicy="no-referrer" />}
                            </div>
                            <div className="min-w-0">
                              <span className="block font-black text-sm text-neutral-800 dark:text-neutral-200 truncate group-hover:text-brand-600 transition-colors">{video.title}</span>
                              <span className="text-[10px] text-neutral-400 font-bold uppercase tracking-widest">{(video.size / (1024 * 1024)).toFixed(1)} MB</span>
                            </div>
                          </div>
                        </td>
                        <td className="px-8 py-6">
                          <span className="font-black text-sm text-neutral-900 dark:text-white">{video.views.toLocaleString()}</span>
                        </td>
                        <td className="px-8 py-6 hidden md:table-cell">
                          <span className={`px-3 py-1 rounded-lg text-[9px] font-black uppercase tracking-widest ${
                            video.encoding_engine === 'gpu' ? 'bg-purple-100 dark:bg-purple-500/10 text-purple-600 dark:text-purple-400' : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500'
                          }`}>
                            {video.encoding_engine || 'CPU'}
                          </span>
                        </td>
                        <td className="px-8 py-6">
                          <span className={`px-3 py-1 rounded-lg text-[9px] font-black uppercase tracking-widest ${
                            video.status === 'ready' ? 'bg-green-100 dark:bg-green-500/10 text-green-600 dark:text-green-400' : 'bg-orange-100 dark:bg-orange-500/10 text-orange-600 dark:text-orange-400'
                          }`}>
                            {video.status}
                          </span>
                        </td>
                        <td className="px-8 py-6 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <Link 
                              to={`/analytics/${video.id}`}
                              className="inline-flex items-center gap-2 text-brand-600 dark:text-brand-400 font-black text-[10px] uppercase tracking-widest hover:bg-brand-600 hover:text-white px-5 py-2.5 rounded-xl transition-all active:scale-95"
                            >
                              <PieChart size={14} /> Analytics
                            </Link>
                            <button
                              onClick={() => handleDeleteVideo(video.id)}
                              className="inline-flex items-center gap-2 text-red-600 dark:text-red-400 font-black text-[10px] uppercase tracking-widest hover:bg-red-600 hover:text-white px-5 py-2.5 rounded-xl transition-all active:scale-95"
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Other tabs remain similar but with updated styling */}
      {activeTab === 'settings' && (
        <div className="glass border border-neutral-100 dark:border-neutral-800 rounded-[2.5rem] overflow-hidden">
          <div className="p-8 border-b border-neutral-50 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-8">
            <div className="space-y-1">
              <h2 className="text-2xl font-black text-neutral-900 dark:text-white font-display flex items-center gap-3">
                <Settings size={28} className="text-brand-600" /> System Settings
              </h2>
              <p className="text-xs text-neutral-400 font-bold uppercase tracking-widest">Global platform configuration</p>
            </div>
            <button 
              onClick={handleSaveSettings}
              disabled={saveStatus === 'saving' || activeResolutionCount === 0}
              className="flex items-center justify-center gap-3 bg-brand-600 text-white px-10 py-4 rounded-2xl font-black hover:bg-brand-700 transition-all shadow-xl shadow-brand-500/20 disabled:opacity-50 active:scale-95"
            >
              {saveStatus === 'saving' ? <Loader2 className="animate-spin" size={22} /> : <Save size={22} />}
              {saveStatus === 'success' ? 'Settings Saved!' : 'Save Changes'}
            </button>
          </div>
          <div className="p-8 md:p-12 space-y-12">
            <div className="max-w-md">
              <label className="block text-[10px] font-black text-neutral-400 mb-3 uppercase tracking-[0.2em]">Max Upload Size (MB)</label>
              <div className="relative">
                <input 
                  type="number" 
                  value={settings.find(s => s.setting_key === 'max_upload_size_mb')?.setting_value || '2048'}
                  onChange={(e) => updateSetting('max_upload_size_mb', e.target.value)}
                  className="w-full bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-2xl py-4 px-6 font-black text-xl focus:outline-none focus:ring-4 focus:ring-brand-500/10 focus:bg-white dark:focus:bg-black focus:border-brand-500 transition-all"
                />
                <div className="absolute right-6 top-1/2 -translate-y-1/2 text-neutral-400 font-black text-sm">MB</div>
              </div>
            </div>

            <div className="space-y-6">
              <label className="block text-[10px] font-black text-neutral-400 mb-2 uppercase tracking-[0.2em]">Encoding Engine</label>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <EngineOption 
                  title="CPU (libx264)"
                  description="Standard software encoding. High compatibility, slower speed. Best for systems without NVIDIA GPUs."
                  isActive={settings.find(s => s.setting_key === 'encoding_engine')?.setting_value === 'cpu'}
                  onClick={() => updateSetting('encoding_engine', 'cpu')}
                  color="blue"
                />
                <EngineOption 
                  title="GPU (NVIDIA NVENC)"
                  description="Hardware acceleration for RTX 3050. Ultra fast, low CPU usage. Recommended for production."
                  isActive={settings.find(s => s.setting_key === 'encoding_engine')?.setting_value === 'gpu'}
                  onClick={() => updateSetting('encoding_engine', 'gpu')}
                  color="purple"
                  badge={stats?.resources?.hasNVENC ? 'DETECTED' : 'NOT FOUND'}
                />
              </div>
            </div>

            {/* Encoding Resolutions (144p – 2K) */}
            <div className="space-y-6 pt-4 border-t border-neutral-100 dark:border-neutral-800">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <label className="block text-[10px] font-black text-neutral-400 uppercase tracking-[0.2em]">
                    Encoding Resolutions (144p – 2K)
                  </label>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                    Pilih resolusi output untuk antrean encoding berikutnya. Anti-upscale aktif otomatis untuk sumber beresolusi lebih rendah.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => applyResolutionPreset('hemat')}
                    className="px-3.5 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200 transition-all"
                  >
                    Hemat (360p–480p)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyResolutionPreset('hd')}
                    className="px-3.5 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider bg-brand-50 dark:bg-brand-500/10 hover:bg-brand-100 dark:hover:bg-brand-500/20 text-brand-600 dark:text-brand-400 transition-all"
                  >
                    Standar HD (360p–1080p)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyResolutionPreset('full2k')}
                    className="px-3.5 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider bg-purple-50 dark:bg-purple-500/10 hover:bg-purple-100 dark:hover:bg-purple-500/20 text-purple-600 dark:text-purple-400 transition-all"
                  >
                    Penuh s.d. 2K
                  </button>
                </div>
              </div>

              {resolutionWarning && (
                <div className="flex items-center gap-2.5 p-4 rounded-2xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-bold">
                  <AlertCircle size={16} className="shrink-0" />
                  <span>{resolutionWarning}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { key: '144p', label: '144p', dims: '256×144', bitrate: '100k', badge: 'Ultra Hemat' },
                  { key: '240p', label: '240p', dims: '426×240', bitrate: '200k', badge: 'Hemat Data' },
                  { key: '360p', label: '360p', dims: '640×360', bitrate: '350k', badge: 'Mobile' },
                  { key: '480p', label: '480p', dims: '854×480', bitrate: '600k', badge: 'SD' },
                  { key: '720p', label: '720p (HD)', dims: '1280×720', bitrate: '1200k', badge: 'HD' },
                  { key: '1080p', label: '1080p (Full HD)', dims: '1920×1080', bitrate: '2500k', badge: 'FHD' },
                  { key: '1440p', label: '1440p (2K QHD)', dims: '2560×1440', bitrate: '6000k', badge: '2K' },
                ].map((tier) => {
                  const isActive = Boolean(encodingResolutions[tier.key]);
                  return (
                    <button
                      key={tier.key}
                      type="button"
                      onClick={() => toggleResolution(tier.key)}
                      className={`text-left p-5 rounded-2xl border-2 transition-all flex flex-col justify-between gap-3 ${
                        isActive
                          ? tier.key === '1440p'
                            ? 'border-purple-500 bg-purple-50/70 dark:bg-purple-500/10 shadow-lg shadow-purple-500/10'
                            : 'border-brand-600 bg-brand-50/60 dark:bg-brand-500/10 shadow-lg shadow-brand-500/10'
                          : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-900/40 opacity-70 hover:opacity-100'
                      }`}
                    >
                      <div className="flex items-center justify-between w-full">
                        <span className="font-black text-sm text-neutral-900 dark:text-white">{tier.label}</span>
                        <span className={`px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider ${
                          isActive
                            ? tier.key === '1440p'
                              ? 'bg-purple-600 text-white'
                              : 'bg-brand-600 text-white'
                            : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500'
                        }`}>
                          {isActive ? 'AKTIF' : 'OFF'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-bold text-neutral-500 dark:text-neutral-400">
                        <span>{tier.dims}</span>
                        <span>~{tier.bitrate}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] font-semibold text-neutral-400">
                Resolusi aktif terpilih: <span className="text-neutral-700 dark:text-neutral-200 font-black">{activeResolutionCount}</span> dari 7 tier. Minimal 1 resolusi harus selalu aktif.
              </p>
            </div>

            {/* OmniHub Storage Quota (Fase 8.4) */}
            <div className="space-y-6 pt-4 border-t border-neutral-100 dark:border-neutral-800">
              <div>
                <label className="block text-[10px] font-black text-neutral-400 uppercase tracking-[0.2em]">
                  OmniHub Storage Quota
                </label>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                  Tentukan batas maksimal penyimpanan media OmniHub atau biarkan mengikuti sisa disk fisik secara otomatis.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setStorageQuotaMode('unlimited')}
                  className={`text-left p-5 rounded-2xl border-2 transition-all ${
                    storageQuotaMode === 'unlimited'
                      ? 'border-brand-600 bg-brand-50/60 dark:bg-brand-500/10'
                      : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-900/40 opacity-75 hover:opacity-100'
                  }`}
                >
                  <div className="font-black text-sm text-neutral-900 dark:text-white">Ikuti Free Disk (Unlimited)</div>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                    Menggunakan ruang disk fisik yang tersedia ({formatStorageSize(storageHealth?.diskFreeBytes || 0)} free dari {formatStorageSize(storageHealth?.diskTotalBytes || 0)}).
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setStorageQuotaMode('custom');
                    if (!storageQuotaInputGB) setStorageQuotaInputGB('50');
                  }}
                  className={`text-left p-5 rounded-2xl border-2 transition-all ${
                    storageQuotaMode === 'custom'
                      ? 'border-purple-500 bg-purple-50/60 dark:bg-purple-500/10'
                      : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-900/40 opacity-75 hover:opacity-100'
                  }`}
                >
                  <div className="font-black text-sm text-neutral-900 dark:text-white">Batas Kuota Khusus (GB)</div>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                    Tetapkan batas kuota aplikasi dalam GB. Peringatan muncul saat sisa kuota ≤ 5%.
                  </p>
                </button>
              </div>

              {storageQuotaMode === 'custom' && (
                <div className="max-w-md space-y-3">
                  <div className="relative">
                    <input
                      type="number"
                      min="0.1"
                      step="0.5"
                      value={storageQuotaInputGB}
                      onChange={(e) => setStorageQuotaInputGB(e.target.value)}
                      placeholder="Contoh: 50"
                      className="w-full bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-2xl py-4 px-6 font-black text-xl focus:outline-none focus:ring-4 focus:ring-purple-500/10 focus:bg-white dark:focus:bg-black focus:border-purple-500 transition-all"
                    />
                    <div className="absolute right-6 top-1/2 -translate-y-1/2 text-neutral-400 font-black text-sm">GB</div>
                  </div>

                  {(() => {
                    const quotaNum = Number(storageQuotaInputGB);
                    const quotaBytes = quotaNum > 0 ? quotaNum * 1024 * 1024 * 1024 : 0;
                    const diskTotal = storageHealth?.diskTotalBytes || 0;
                    const appUsed = storageHealth?.appUsedBytes || 0;
                    if (quotaNum > 0 && diskTotal > 0 && quotaBytes > diskTotal) {
                      return (
                        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-bold flex items-center gap-2">
                          <AlertCircle size={15} className="shrink-0" />
                          <span>Kuota ({quotaNum} GB) melebihi kapasitas disk fisik ({formatStorageSize(diskTotal)}).</span>
                        </div>
                      );
                    }
                    if (quotaNum > 0 && appUsed > 0 && quotaBytes < appUsed) {
                      return (
                        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs font-bold flex items-center gap-2">
                          <AlertCircle size={15} className="shrink-0" />
                          <span>Kuota ({quotaNum} GB) lebih kecil dari pemakaian saat ini ({formatStorageSize(appUsed)}). Data tidak akan dihapus, namun status akan Over Quota.</span>
                        </div>
                      );
                    }
                    return null;
                  })()}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'users' && (
        <div className="glass border border-neutral-100 dark:border-neutral-800 rounded-[2.5rem] overflow-hidden">
          <div className="p-8 border-b border-neutral-50 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="space-y-1">
              <h2 className="text-2xl font-black text-neutral-900 dark:text-white font-display flex items-center gap-3">
                <Users size={28} className="text-brand-600" /> User Management
              </h2>
              <p className="text-xs text-neutral-400 font-bold uppercase tracking-widest">Manage platform users and permissions</p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-neutral-50/50 dark:bg-neutral-900/50 text-neutral-400 text-[10px] font-black uppercase tracking-[0.2em]">
                <tr>
                  <th className="px-8 py-6">User Details</th>
                  <th className="px-8 py-6">Role</th>
                  <th className="px-8 py-6">Status</th>
                  <th className="px-8 py-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-50 dark:divide-neutral-800">
                {!usersData ? (
                  [...Array(5)].map((_, i) => <TableRowSkeleton key={i} />)
                ) : (
                  usersData.map((user: any) => (
                    <tr key={user.id} className="group hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30 transition-all duration-300">
                      <td className="px-8 py-6">
                        <div className="flex items-center gap-4">
                          <div className="w-10 h-10 rounded-full bg-brand-100 dark:bg-brand-900/30 flex items-center justify-center text-brand-600 font-black">
                            {(user.first_name || user.firstName)?.[0] || 'U'}{(user.last_name || user.lastName)?.[0] || ''}
                          </div>
                          <div>
                            <div className="font-black text-sm text-neutral-900 dark:text-white">
                              {user.first_name || user.firstName} {user.last_name || user.lastName}
                            </div>
                            <div className="text-[10px] text-neutral-400 font-bold">{user.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-8 py-6">
                        <select
                          value={user.role}
                          onChange={(e) => handleUpdateUser(user.id, { role: e.target.value })}
                          className="bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl px-4 py-2 text-xs font-black uppercase tracking-widest focus:outline-none focus:border-brand-600"
                        >
                          <option value="user">User</option>
                          <option value="admin">Admin</option>
                        </select>
                      </td>
                      <td className="px-8 py-6">
                        <button
                          onClick={() => handleUpdateUser(user.id, { isBlocked: !user.is_blocked })}
                          className={`px-3 py-1 rounded-lg text-[9px] font-black uppercase tracking-widest ${
                            user.is_blocked ? 'bg-red-100 dark:bg-red-500/10 text-red-600 dark:text-red-400' : 'bg-green-100 dark:bg-green-500/10 text-green-600 dark:text-green-400'
                          }`}
                        >
                          {user.is_blocked ? 'Blocked' : 'Active'}
                        </button>
                      </td>
                      <td className="px-8 py-6 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={async () => {
                              try {
                                const res = await api.get(`/admin/users/${user.id}/details`);
                                setDrawerUser(res.data);
                              } catch (err) {
                                alert('Failed to fetch user details');
                              }
                            }}
                            className="inline-flex items-center gap-2 text-neutral-600 dark:text-neutral-400 font-black text-[10px] uppercase tracking-widest hover:bg-neutral-200 dark:hover:bg-neutral-800 px-5 py-2.5 rounded-xl transition-all active:scale-95"
                          >
                            <Eye size={14} /> Details
                          </button>
                          <button
                            onClick={() => setPasswordModalUser(user)}
                            className="inline-flex items-center gap-2 text-brand-600 dark:text-brand-400 font-black text-[10px] uppercase tracking-widest hover:bg-brand-600 hover:text-white px-5 py-2.5 rounded-xl transition-all active:scale-95"
                          >
                            <Lock size={14} /> Password
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'comments' && (
        <div className="glass border border-neutral-100 dark:border-neutral-800 rounded-[2.5rem] overflow-hidden">
          <div className="p-8 border-b border-neutral-50 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="space-y-1">
              <h2 className="text-2xl font-black text-neutral-900 dark:text-white font-display flex items-center gap-3">
                <MessageSquare size={28} className="text-brand-600" /> Comment Moderation
              </h2>
              <p className="text-xs text-neutral-400 font-bold uppercase tracking-widest">Review and manage user comments</p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-neutral-50/50 dark:bg-neutral-900/50 text-neutral-400 text-[10px] font-black uppercase tracking-[0.2em]">
                <tr>
                  <th className="px-8 py-6">Commenter</th>
                  <th className="px-8 py-6">Content</th>
                  <th className="px-8 py-6">Video</th>
                  <th className="px-8 py-6">Date</th>
                  <th className="px-8 py-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-50 dark:divide-neutral-800">
                {!commentsData ? (
                  [...Array(5)].map((_, i) => <TableRowSkeleton key={i} />)
                ) : (
                  commentsData.map((comment: any) => (
                    <tr key={comment.id} className="group hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30 transition-all duration-300">
                      <td className="px-8 py-6 whitespace-nowrap">
                        <div className="font-black text-sm text-neutral-900 dark:text-white">{comment.first_name} {comment.last_name}</div>
                      </td>
                      <td className="px-8 py-6">
                        <p className="text-sm text-neutral-600 dark:text-neutral-400 line-clamp-2">{comment.content}</p>
                      </td>
                      <td className="px-8 py-6">
                        <Link to={`/video/${comment.video_id}`} className="text-sm font-bold text-brand-600 hover:underline line-clamp-1">
                          {comment.video_title}
                        </Link>
                      </td>
                      <td className="px-8 py-6 whitespace-nowrap">
                        <span className="text-xs text-neutral-500 font-medium">
                          {new Date(comment.created_at).toLocaleDateString()}
                        </span>
                      </td>
                      <td className="px-8 py-6 text-right whitespace-nowrap">
                        <button
                          onClick={() => handleDeleteComment(comment.id)}
                          className="inline-flex items-center gap-2 text-red-600 dark:text-red-400 font-black text-[10px] uppercase tracking-widest hover:bg-red-600 hover:text-white px-5 py-2.5 rounded-xl transition-all active:scale-95"
                        >
                          <Trash2 size={14} /> Delete
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'reports' && (
        <div className="space-y-8">
          <div className="glass border border-neutral-100 dark:border-neutral-800 rounded-[2.5rem] p-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6 mb-8">
              <div className="space-y-1">
                <h2 className="text-2xl font-black text-neutral-900 dark:text-white font-display flex items-center gap-3">
                  <Activity size={28} className="text-brand-600" /> Platform Diagnostic Report
                </h2>
                <p className="text-xs text-neutral-400 font-bold uppercase tracking-widest">Live system health & infrastructure audit</p>
              </div>
              <button 
                onClick={() => mutateReports()}
                className="bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-900 dark:text-white px-6 py-3 rounded-xl text-xs font-black uppercase tracking-wider transition-all"
              >
                Refresh Audit
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              <div className="bg-neutral-50 dark:bg-neutral-900/50 p-6 rounded-3xl border border-neutral-100 dark:border-neutral-800">
                <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-1">System Health</p>
                <div className="flex items-center gap-2">
                  <div className="w-2.5 h-2.5 rounded-full bg-green-500 animate-pulse" />
                  <p className="text-xl font-black text-green-500 font-display">{reportsData?.health || 'Optimal'}</p>
                </div>
              </div>

              <div className="bg-neutral-50 dark:bg-neutral-900/50 p-6 rounded-3xl border border-neutral-100 dark:border-neutral-800">
                <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-1">Server Engine</p>
                <p className="text-xl font-black text-neutral-900 dark:text-white font-display">{reportsData?.gpu || (stats?.resources?.hasNVENC ? 'RTX 3050 NVENC Active' : 'CPU Software Mode')}</p>
              </div>

              <div className="bg-neutral-50 dark:bg-neutral-900/50 p-6 rounded-3xl border border-neutral-100 dark:border-neutral-800">
                <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-1">Server Uptime</p>
                <p className="text-xl font-black text-brand-600 font-display">
                  {Math.floor((reportsData?.uptime || 0) / 3600)}h {Math.floor(((reportsData?.uptime || 0) % 3600) / 60)}m
                </p>
              </div>

              <div className="bg-neutral-50 dark:bg-neutral-900/50 p-6 rounded-3xl border border-neutral-100 dark:border-neutral-800">
                <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-1">Storage Status</p>
                <p className="text-xl font-black text-neutral-900 dark:text-white font-display">{stats?.storageUsedGB || '12.4 GB'}</p>
              </div>
            </div>

            <div className="mt-8 pt-8 border-t border-neutral-100 dark:border-neutral-800 grid grid-cols-1 md:grid-cols-3 gap-6 text-center">
              <div className="p-4 rounded-2xl bg-neutral-100/50 dark:bg-neutral-900/30">
                <span className="text-[10px] font-black text-neutral-400 uppercase tracking-widest block mb-1">Active Database Videos</span>
                <span className="text-2xl font-black text-neutral-900 dark:text-white font-display">{reportsData?.totals?.totalVideos ?? (typeof stats?.totalVideos === 'object' ? stats?.totalVideos?.count : stats?.totalVideos) ?? 0}</span>
              </div>
              <div className="p-4 rounded-2xl bg-neutral-100/50 dark:bg-neutral-900/30">
                <span className="text-[10px] font-black text-neutral-400 uppercase tracking-widest block mb-1">Active Users</span>
                <span className="text-2xl font-black text-neutral-900 dark:text-white font-display">{reportsData?.totals?.totalUsers ?? (typeof stats?.totalUsers === 'object' ? stats?.totalUsers?.count : stats?.totalUsers) ?? 0}</span>
              </div>
              <div className="p-4 rounded-2xl bg-neutral-100/50 dark:bg-neutral-900/30">
                <span className="text-[10px] font-black text-neutral-400 uppercase tracking-widest block mb-1">Recorded Views</span>
                <span className="text-2xl font-black text-neutral-900 dark:text-white font-display">{reportsData?.totals?.totalViews ?? (typeof stats?.totalViews === 'object' ? stats?.totalViews?.count : stats?.totalViews) ?? 0}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'programs' && (
          <div className="space-y-8 mt-6">
            {/* Form Tambah Program */}
            <div className="bg-neutral-900/80 rounded-3xl p-6 border border-neutral-800 space-y-4">
              <h3 className="text-sm font-black uppercase tracking-wider text-white">Tambah Program Pembelajaran</h3>
              <form onSubmit={handleAddProgram} className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <input
                  type="text"
                  placeholder="Nama Program (mis: Basic Python 1)"
                  value={newProgName}
                  onChange={(e) => setNewProgName(e.target.value)}
                  className="bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-xs font-bold text-white focus:outline-none focus:border-brand-500"
                  required
                />
                <select
                  value={newProgType}
                  onChange={(e: any) => setNewProgType(e.target.value)}
                  className="bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-xs font-bold text-white focus:outline-none focus:border-brand-500"
                >
                  <option value="reset_monthly">Reset Bulanan (4x / bln)</option>
                  <option value="continuous">Kontinu (Berkelanjutan)</option>
                </select>
                {newProgType === 'continuous' && (
                  <input
                    type="number"
                    placeholder="Kuota Maksimal"
                    value={newProgQuota}
                    onChange={(e) => setNewProgQuota(parseInt(e.target.value, 10) || '')}
                    className="bg-neutral-950 border border-neutral-800 rounded-xl p-3 text-xs font-bold text-white focus:outline-none focus:border-brand-500"
                  />
                )}
                <button
                  type="submit"
                  className="bg-brand-600 hover:bg-brand-500 text-white font-black text-xs uppercase tracking-widest rounded-xl p-3 transition-all"
                >
                  + Tambah Program
                </button>
              </form>
            </div>

            {/* Tabel Daftar Program */}
            <div className="bg-neutral-900/80 rounded-3xl p-6 border border-neutral-800 space-y-4">
              <h3 className="text-sm font-black uppercase tracking-wider text-white">Daftar Master Program</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-medium">
                  <thead>
                    <tr className="border-b border-neutral-800 text-[10px] font-black uppercase tracking-widest text-neutral-500">
                      <th className="pb-3">Nama Program</th>
                      <th className="pb-3">Siklus</th>
                      <th className="pb-3">Kuota Pertemuan</th>
                      <th className="pb-3 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-800/50">
                    {programsList.map((prog) => (
                      <tr key={prog.id} className="hover:bg-neutral-800/30">
                        <td className="py-3 font-bold text-white">{prog.program_name}</td>
                        <td className="py-3">
                          <span className={`px-2.5 py-1 rounded-md text-[9px] font-black uppercase tracking-wider ${prog.type === 'reset_monthly' ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20' : 'bg-purple-500/10 text-purple-400 border border-purple-500/20'}`}>
                            {prog.type === 'reset_monthly' ? 'Reset Bulanan' : 'Kontinu'}
                          </span>
                        </td>
                        <td className="py-3 text-neutral-300 font-bold">{prog.max_quota ? `${prog.max_quota} Pertemuan` : 'Tanpa Batas (4/bln)'}</td>
                        <td className="py-3 text-right">
                          <button
                            onClick={() => handleDeleteProgram(prog.id)}
                            className="text-red-400 hover:text-red-300 font-bold text-xs"
                          >
                            Hapus
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

      {/* Modals and Drawers */}
      <AnimatePresence>
        {passwordModalUser && (
          <PasswordModal 
            user={passwordModalUser} 
            onClose={() => setPasswordModalUser(null)} 
          />
        )}
        {drawerUser && (
          <UserDrawer 
            user={drawerUser} 
            onClose={() => setDrawerUser(null)} 
          />
        )}
        {showCheckModal && systemCheckResult && (
          <SystemCheckModal
            data={systemCheckResult}
            onClose={() => setShowCheckModal(false)}
            onRunCleanup={() => handleSystemCleanup(false)}
          />
        )}
        {showCleanupModal && cleanupResult && (
          <SystemCleanupModal
            data={cleanupResult}
            onClose={() => setShowCleanupModal(false)}
          />
        )}
        {lifecycleModal && (
          <LifecycleConfirmModal
            mode={lifecycleModal}
            isBusy={lifecycleState === 'restarting' || lifecycleState === 'shutting_down'}
            onConfirm={lifecycleModal === 'restart' ? handleConfirmRestart : handleConfirmShutdown}
            onClose={() => setLifecycleModal(null)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function PasswordModal({ user, onClose }: { user: any, onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 6) {
      setError('Password must be at least 6 characters');
      return;
    }
    setLoading(true);
    try {
      await api.post(`/admin/users/${user.id}/password`, { newPassword: password });
      alert('Password updated successfully');
      onClose();
    } catch (err) {
      setError('Failed to update password');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <motion.div 
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className="relative w-full max-w-md glass border border-neutral-200 dark:border-neutral-800 rounded-[2.5rem] p-8 shadow-2xl"
      >
        <button onClick={onClose} className="absolute top-6 right-6 p-2 text-neutral-400 hover:text-neutral-900 dark:hover:text-white bg-neutral-100 dark:bg-neutral-800 rounded-full transition-colors">
          <X size={20} />
        </button>
        <div className="mb-8">
          <div className="w-16 h-16 bg-brand-100 dark:bg-brand-900/30 text-brand-600 rounded-2xl flex items-center justify-center mb-6">
            <Lock size={32} />
          </div>
          <h2 className="text-2xl font-black text-neutral-900 dark:text-white font-display mb-2">Change Password</h2>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 font-medium">
            Set a new password for <span className="font-bold text-neutral-900 dark:text-white">{user.first_name || user.firstName} {user.last_name || user.lastName}</span>.
          </p>
        </div>
        
        <form onSubmit={handleSubmit} className="space-y-6">
          <div>
            <label className="block text-[10px] font-black text-neutral-400 mb-2 uppercase tracking-[0.2em]">New Password</label>
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => { setPassword(e.target.value); setError(''); }}
                className="w-full bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-2xl py-4 px-6 font-medium focus:outline-none focus:border-brand-500 transition-colors pr-12"
                placeholder="Enter new password"
              />
              <button 
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300"
              >
                {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
              </button>
            </div>
            {error && <p className="text-red-500 text-xs font-bold mt-2">{error}</p>}
          </div>
          
          <div className="flex gap-4 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-4 rounded-2xl font-black text-xs uppercase tracking-widest text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors active:scale-95"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 bg-brand-600 text-white py-4 rounded-2xl font-black text-xs uppercase tracking-widest hover:bg-brand-700 transition-all shadow-xl shadow-brand-500/20 flex items-center justify-center gap-2 disabled:opacity-50 active:scale-95"
            >
              {loading ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
              Confirm
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}

function UserDrawer({ user, onClose }: { user: any, onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <motion.div 
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <motion.div 
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', damping: 25, stiffness: 200 }}
        className="relative w-full max-w-md h-full bg-white dark:bg-neutral-900 border-l border-neutral-200 dark:border-neutral-800 shadow-2xl flex flex-col"
      >
        <div className="p-8 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
          <h2 className="text-xl font-black font-display text-neutral-900 dark:text-white">User Details</h2>
          <button onClick={onClose} className="p-2 text-neutral-400 hover:text-neutral-900 dark:hover:text-white bg-neutral-100 dark:bg-neutral-800 rounded-full transition-colors">
            <X size={20} />
          </button>
        </div>
        
        <div className="flex-1 overflow-y-auto p-8 space-y-8 no-scrollbar">
          <div className="flex flex-col items-center text-center">
            <div className="w-24 h-24 rounded-full bg-brand-100 dark:bg-brand-900/30 flex items-center justify-center text-brand-600 font-black text-3xl mb-4 shadow-xl shadow-brand-500/10">
              {(user.first_name || user.firstName)?.[0] || 'U'}{(user.last_name || user.lastName)?.[0] || ''}
            </div>
            <h3 className="text-2xl font-black text-neutral-900 dark:text-white font-display">
              {user.first_name || user.firstName} {user.last_name || user.lastName}
            </h3>
            <p className="text-neutral-500 dark:text-neutral-400 font-medium mt-1">{user.email}</p>
            <div className="mt-4 flex gap-2">
              <span className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-widest ${user.role === 'admin' ? 'bg-purple-100 dark:bg-purple-500/10 text-purple-600' : 'bg-blue-100 dark:bg-blue-500/10 text-blue-600'}`}>
                {user.role}
              </span>
              <span className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase tracking-widest ${user.is_blocked ? 'bg-red-100 dark:bg-red-500/10 text-red-600' : 'bg-green-100 dark:bg-green-500/10 text-green-600'}`}>
                {user.is_blocked ? 'Blocked' : 'Active'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="bg-neutral-50 dark:bg-neutral-800/50 p-6 rounded-3xl border border-neutral-100 dark:border-neutral-800">
              <div className="text-brand-500 mb-3"><Play size={24} /></div>
              <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-1">Total Videos</p>
              <p className="text-2xl font-black text-neutral-900 dark:text-white font-display">{user.total_videos}</p>
            </div>
            <div className="bg-neutral-50 dark:bg-neutral-800/50 p-6 rounded-3xl border border-neutral-100 dark:border-neutral-800">
              <div className="text-orange-500 mb-3"><Database size={24} /></div>
              <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest mb-1">Storage Used</p>
              <p className="text-2xl font-black text-neutral-900 dark:text-white font-display">{(user.total_storage / (1024 * 1024)).toFixed(1)} <span className="text-sm">MB</span></p>
            </div>
          </div>

          <div className="space-y-4">
            <h4 className="text-[10px] font-black text-neutral-400 uppercase tracking-widest border-b border-neutral-100 dark:border-neutral-800 pb-2">Account Info</h4>
            <div className="flex items-center justify-between py-2">
              <div className="flex items-center gap-3 text-neutral-600 dark:text-neutral-400">
                <Calendar size={18} />
                <span className="text-sm font-bold">Joined Date</span>
              </div>
              <span className="text-sm font-black text-neutral-900 dark:text-white">
                {new Date(user.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}
              </span>
            </div>
            <div className="flex items-center justify-between py-2">
              <div className="flex items-center gap-3 text-neutral-600 dark:text-neutral-400">
                <Activity size={18} />
                <span className="text-sm font-bold">User ID</span>
              </div>
              <span className="text-sm font-black text-neutral-900 dark:text-white">#{user.id}</span>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}

function ResourceCard({ icon, label, value, unit, color }: { icon: React.ReactNode, label: string, value: number, unit: string, color: 'blue' | 'purple' }) {
  return (
    <div className="glass rounded-[2rem] p-6 border border-neutral-100 dark:border-neutral-800 hover:border-brand-500/30 transition-all group/resource">
      <div className="flex items-center gap-4 mb-4">
        <div className={cn(
          "p-3 rounded-2xl transition-transform group-hover/resource:scale-110",
          color === 'blue' ? 'bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400' : 'bg-purple-50 dark:bg-purple-500/10 text-purple-600 dark:text-purple-400'
        )}>
          {icon}
        </div>
        <div>
          <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest">{label}</p>
          <p className="text-2xl font-black font-display group-hover/resource:text-brand-600 transition-colors">{value}{unit}</p>
        </div>
      </div>
      <div className="w-full h-2.5 bg-neutral-100 dark:bg-neutral-800 rounded-full overflow-hidden shadow-inner">
        <motion.div 
          initial={{ width: 0 }}
          animate={{ width: `${value}%` }}
          className={cn(
            "h-full rounded-full relative",
            color === 'blue' ? 'bg-blue-500' : 'bg-purple-500',
            value > 80 && "animate-pulse"
          )}
        >
          {value > 80 && (
            <div className="absolute inset-0 bg-white/20 animate-[shimmer_2s_infinite]" />
          )}
        </motion.div>
      </div>
    </div>
  );
}

function QueueItem({ video, status, onClear }: { video: any, status: 'processing' | 'waiting' | 'stalled', onClear?: () => void }) {
  const isProcessing = status === 'processing';
  const isStalled = status === 'stalled';

  return (
    <div className={cn(
      "flex items-center gap-4 p-4 rounded-2xl border transition-all group",
      isStalled 
        ? "bg-amber-500/5 dark:bg-amber-500/10 border-amber-500/20" 
        : "bg-neutral-50 dark:bg-neutral-900/50 border-neutral-100 dark:border-neutral-800"
    )}>
      <div className={cn(
        "w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0",
        isStalled 
          ? "bg-amber-100 dark:bg-amber-500/20 text-amber-600 dark:text-amber-400"
          : "bg-neutral-200 dark:bg-neutral-800"
      )}>
        {isProcessing ? (
          <Loader2 size={20} className="text-brand-500 animate-spin" />
        ) : isStalled ? (
          <AlertCircle size={20} className="text-amber-500" />
        ) : (
          <Clock size={20} className="text-neutral-400" />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-black truncate text-neutral-900 dark:text-white">{video.title}</p>
        <div className="flex items-center gap-2 mt-1">
          <span className={cn(
            "text-[9px] font-black uppercase tracking-widest",
            isProcessing ? "text-brand-500" : isStalled ? "text-amber-600 dark:text-amber-400 font-bold" : "text-neutral-400"
          )}>
            {isProcessing ? `Encoding ${video.progress || 0}%` : isStalled ? 'Task Macet / Zombie' : 'Waiting in Queue'}
          </span>
          {isStalled && onClear && (
            <button
              type="button"
              onClick={onClear}
              className="text-[9px] font-black uppercase text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
            >
              • Bersihkan
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function StatCard({ icon, label, value, trend, color }: { icon: React.ReactNode, label: string, value: number, trend: number, color: 'blue' | 'red' | 'orange' }) {
  const colorClasses = {
    blue: 'bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400',
    red: 'bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400',
    orange: 'bg-orange-50 dark:bg-orange-500/10 text-orange-600 dark:text-orange-400'
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="glass p-8 rounded-[2.5rem] border border-neutral-100 dark:border-neutral-800 modern-shadow"
    >
      <div className="flex items-center justify-between mb-6">
        <div className={`p-4 rounded-2xl ${colorClasses[color]}`}>
          {icon}
        </div>
        <div className={`flex items-center gap-1 px-3 py-1 rounded-full text-[10px] font-black ${trend >= 0 ? 'bg-green-50 dark:bg-green-500/10 text-green-600' : 'bg-red-50 dark:bg-red-500/10 text-red-600'}`}>
          {trend >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
          {Math.abs(trend)}%
        </div>
      </div>
      <h3 className="text-neutral-400 font-bold text-[10px] uppercase tracking-[0.2em] mb-1">{label}</h3>
      <p className="text-4xl font-black font-display text-neutral-900 dark:text-white">{value.toLocaleString()}</p>
    </motion.div>
  );
}

function EngineOption({ title, description, isActive, onClick, color, badge }: any) {
  return (
    <button
      onClick={onClick}
      className={`group p-8 rounded-[2rem] border-2 transition-all text-left relative overflow-hidden ${
        isActive 
          ? color === 'blue' ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-500/5' : 'border-purple-600 bg-purple-50/50 dark:bg-purple-500/5'
          : 'border-neutral-100 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:border-neutral-200 dark:hover:border-neutral-700'
      }`}
    >
      <div className="flex items-center justify-between mb-4">
        <div className="font-black text-xl font-display text-neutral-900 dark:text-white">{title}</div>
        {badge && (
          <span className={`text-[9px] px-3 py-1 rounded-lg font-black tracking-widest ${badge === 'DETECTED' ? 'bg-green-100 dark:bg-green-500/10 text-green-700 dark:text-green-400' : 'bg-red-100 dark:bg-red-500/10 text-red-700 dark:text-red-400'}`}>
            {badge}
          </span>
        )}
      </div>
      <div className="text-sm text-neutral-500 dark:text-neutral-400 font-medium leading-relaxed">{description}</div>
      {isActive && (
        <div className={`absolute top-0 right-0 w-12 h-12 rounded-bl-3xl flex items-center justify-center text-white ${color === 'blue' ? 'bg-blue-600' : 'bg-purple-600'}`}>
          <Save size={18} />
        </div>
      )}
    </button>
  );
}

function SystemCheckModal({ data, onClose, onRunCleanup }: { data: any; onClose: () => void; onRunCleanup: () => void }) {
  const isHealthy = data?.status === 'healthy';
  const isWarning = data?.status === 'warning';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <motion.div 
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className="relative w-full max-w-2xl glass border border-neutral-200 dark:border-neutral-800 rounded-[2.5rem] p-6 md:p-8 shadow-2xl max-h-[90vh] overflow-y-auto no-scrollbar"
      >
        <button onClick={onClose} className="absolute top-6 right-6 p-2 text-neutral-400 hover:text-neutral-900 dark:hover:text-white bg-neutral-100 dark:bg-neutral-800 rounded-full transition-colors">
          <X size={20} />
        </button>

        <div className="flex items-center gap-4 mb-6">
          <div className="w-14 h-14 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-2xl flex items-center justify-center flex-shrink-0">
            <Activity size={28} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl md:text-2xl font-black text-neutral-900 dark:text-white font-display">
                Diagnosa Sistem OmniHub
              </h2>
              <span className={cn(
                "px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider",
                isHealthy 
                  ? "bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-400"
                  : isWarning
                  ? "bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-400"
                  : "bg-rose-100 dark:bg-rose-500/20 text-rose-700 dark:text-rose-400"
              )}>
                {data?.status || 'Unknown'}
              </span>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 font-medium">
              Hasil inspeksi langsung subsistem database, memori, penyimpanan berkas, dan antrean.
            </p>
          </div>
        </div>

        {/* Subsystem Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 mb-6">
          {/* Database */}
          <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-neutral-400 flex items-center gap-1.5">
                <Database size={12} className="text-brand-500" /> Database MySQL
              </span>
              <span className={cn(
                "text-[10px] font-bold px-2 py-0.5 rounded-full",
                data?.database?.connected 
                  ? "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" 
                  : "bg-rose-50 dark:bg-rose-500/10 text-rose-600"
              )}>
                {data?.database?.connected ? 'Terkoneksi' : 'Terputus'}
              </span>
            </div>
            <div className="text-lg font-black text-neutral-900 dark:text-white">
              {data?.database?.latencyMs ?? 0} ms
            </div>
            <p className="text-[11px] text-neutral-500 truncate mt-1">
              {data?.database?.message || 'Pool aktif'}
            </p>
          </div>

          {/* Server Runtime */}
          <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-neutral-400 flex items-center gap-1.5">
                <Clock size={12} className="text-cyan-500" /> Uptime Server
              </span>
              <span className="text-[10px] font-mono text-neutral-500">
                Socket: {data?.server?.socketClients || 0} klien
              </span>
            </div>
            <div className="text-lg font-black text-neutral-900 dark:text-white">
              {data?.server?.uptimeSeconds != null
                ? `${Math.floor(data.server.uptimeSeconds / 3600)}j ${Math.floor((data.server.uptimeSeconds % 3600) / 60)}m ${Math.floor(data.server.uptimeSeconds % 60)}d`
                : '0d'}
            </div>
            <p className="text-[11px] text-neutral-500 mt-1">
              App: {data?.server?.ports?.app || 3000} | RTMP: {data?.server?.ports?.rtmp || 1935} | HTTP: {data?.server?.ports?.nmsHttp || 8000}
            </p>
          </div>

          {/* Memory */}
          <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-neutral-400 flex items-center gap-1.5">
                <Cpu size={12} className="text-purple-500" /> RAM & Heap
              </span>
              <span className="text-[10px] font-bold text-neutral-600 dark:text-neutral-300">
                RSS: {data?.memoryAndCaches?.rssMb || 0} MB
              </span>
            </div>
            <div className="text-lg font-black text-neutral-900 dark:text-white">
              Heap: {data?.memoryAndCaches?.heapUsedMb || 0} MB
            </div>
            <p className="text-[11px] text-neutral-500 mt-1">
              Watch Budgets: {data?.memoryAndCaches?.watchSessionBudgetsCount || 0} | Progress: {data?.memoryAndCaches?.encodingProgressMapCount || 0}
            </p>
          </div>

          {/* Storage & Chunks */}
          <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-neutral-400 flex items-center gap-1.5">
                <HardDrive size={12} className="text-amber-500" /> Cache & Temp
              </span>
              <span className="text-[10px] font-bold text-neutral-600 dark:text-neutral-300">
                {data?.temporaryStorage?.totalTempMb || '0.00 MB'}
              </span>
            </div>
            <div className="text-lg font-black text-neutral-900 dark:text-white">
              {data?.temporaryStorage?.chunksCount || 0} Chunks
            </div>
            <p className="text-[11px] text-neutral-500 mt-1">
              Log FFmpeg: {data?.temporaryStorage?.logFilesCount || 0} berkas ({((data?.temporaryStorage?.logFilesBytes || 0) / (1024 * 1024)).toFixed(1)} MB)
            </p>
          </div>
        </div>

        {/* Hardware & Queue Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-neutral-100/80 dark:bg-neutral-900/80 border border-neutral-200 dark:border-neutral-800 text-xs mb-6">
          <div className="flex items-center gap-2">
            <span className="font-bold text-neutral-600 dark:text-neutral-300">Hardware Accel:</span>
            <span className={cn(
              "px-2 py-0.5 rounded font-black text-[10px]",
              data?.media?.gpu?.hasNVENC ? "bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300" : "bg-neutral-200 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400"
            )}>
              {data?.media?.gpu?.hasNVENC ? 'NVIDIA NVENC ACTIVE' : (data?.media?.gpu?.detected ? data?.media?.gpu?.name : 'CPU SOFTWARE')}
            </span>
          </div>
          <div className="flex items-center gap-3 text-neutral-600 dark:text-neutral-300 font-medium">
            <span>Antrean: <strong>{data?.media?.queuedTranscodes || 0}</strong></span>
            <span>Encoding Aktif: <strong>{data?.media?.activeTranscodes || 0}</strong></span>
            <span>Live: <strong>{data?.media?.isStreamActive ? 'Aktif' : 'Off'}</strong></span>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-3 px-4 rounded-xl font-bold text-xs bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
          >
            Tutup (Esc)
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onRunCleanup();
            }}
            className="flex-1 py-3 px-4 rounded-xl font-bold text-xs bg-brand-600 hover:bg-brand-500 text-white transition-colors flex items-center justify-center gap-2"
          >
            <Trash2 size={14} /> Bersihkan Cache Sekarang (2)
          </button>
        </div>
      </motion.div>
    </div>
  );
}

function SystemCleanupModal({ data, onClose }: { data: any; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <motion.div 
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className="relative w-full max-w-lg glass border border-neutral-200 dark:border-neutral-800 rounded-[2.5rem] p-6 md:p-8 shadow-2xl max-h-[90vh] overflow-y-auto no-scrollbar"
      >
        <button onClick={onClose} className="absolute top-6 right-6 p-2 text-neutral-400 hover:text-neutral-900 dark:hover:text-white bg-neutral-100 dark:bg-neutral-800 rounded-full transition-colors">
          <X size={20} />
        </button>

        <div className="flex items-center gap-4 mb-6">
          <div className="w-14 h-14 bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 rounded-2xl flex items-center justify-center flex-shrink-0">
            <Trash2 size={28} />
          </div>
          <div>
            <h2 className="text-xl md:text-2xl font-black text-neutral-900 dark:text-white font-display">
              Pembersihan Sistem Selesai
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 font-medium">
              Berkas sementara, log usang, dan cache memori telah dibersihkan aman.
            </p>
          </div>
        </div>

        {/* Space freed badge */}
        <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-center mb-6">
          <div className="text-2xl md:text-3xl font-black text-emerald-700 dark:text-emerald-400 font-display">
            {data?.disk?.totalMegabytesFreed || '0.00 MB'}
          </div>
          <div className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400/80 uppercase tracking-wider mt-0.5">
            Total Ruang Penyimpanan Dibebaskan
          </div>
        </div>

        {/* Item Stats */}
        <div className="grid grid-cols-2 gap-3 mb-6 text-left">
          <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
            <div className="text-[10px] font-black uppercase tracking-wider text-neutral-400">Temp Chunks</div>
            <div className="text-base font-black text-neutral-900 dark:text-white mt-0.5">
              {data?.disk?.chunksRemoved || 0} berkas
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
            <div className="text-[10px] font-black uppercase tracking-wider text-neutral-400">Log FFmpeg</div>
            <div className="text-base font-black text-neutral-900 dark:text-white mt-0.5">
              {data?.disk?.logFilesRemoved || 0} berkas
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
            <div className="text-[10px] font-black uppercase tracking-wider text-neutral-400">Watch Budgets</div>
            <div className="text-base font-black text-neutral-900 dark:text-white mt-0.5">
              {data?.memory?.watchSessionsPruned || 0} sesi
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-900/50 border border-neutral-100 dark:border-neutral-800">
            <div className="text-[10px] font-black uppercase tracking-wider text-neutral-400">Stale Progress</div>
            <div className="text-base font-black text-neutral-900 dark:text-white mt-0.5">
              {data?.memory?.staleProgressEntriesRemoved || 0} entri
            </div>
          </div>
        </div>

        {/* Action Details */}
        {Array.isArray(data?.details) && data.details.length > 0 && (
          <div className="mb-6">
            <div className="text-[10px] font-black uppercase tracking-wider text-neutral-400 mb-2">Rincian Operasi:</div>
            <div className="p-3 rounded-xl bg-neutral-100 dark:bg-neutral-900 text-[11px] font-mono text-neutral-600 dark:text-neutral-400 space-y-1 max-h-32 overflow-y-auto no-scrollbar">
              {data.details.map((item: string, idx: number) => (
                <div key={idx} className="truncate">• {item}</div>
              ))}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full py-3.5 px-4 rounded-xl font-bold text-xs bg-brand-600 hover:bg-brand-500 text-white transition-colors"
        >
          Selesai (Esc)
        </button>
      </motion.div>
    </div>
  );
}

function LifecycleConfirmModal({
  mode,
  onConfirm,
  onClose,
  isBusy,
}: {
  mode: 'restart' | 'shutdown';
  onConfirm: () => void;
  onClose: () => void;
  isBusy: boolean;
}) {
  const isRestart = mode === 'restart';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <motion.div 
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <motion.div 
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        className="relative w-full max-w-md glass border border-neutral-200 dark:border-neutral-800 rounded-[2.5rem] p-6 md:p-8 shadow-2xl"
      >
        <button onClick={onClose} className="absolute top-6 right-6 p-2 text-neutral-400 hover:text-neutral-900 dark:hover:text-white bg-neutral-100 dark:bg-neutral-800 rounded-full transition-colors">
          <X size={20} />
        </button>

        <div className="mb-6">
          <div className={cn(
            "w-14 h-14 rounded-2xl flex items-center justify-center mb-4",
            isRestart ? "bg-cyan-50 dark:bg-cyan-500/10 text-cyan-600 dark:text-cyan-400" : "bg-rose-50 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400"
          )}>
            {isRestart ? <RotateCcw size={28} /> : <Power size={28} />}
          </div>
          <h2 className="text-xl md:text-2xl font-black text-neutral-900 dark:text-white font-display mb-2">
            {isRestart ? 'Konfirmasi Restart Server' : 'Konfirmasi Shutdown Aman'}
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 font-medium leading-relaxed">
            {isRestart
              ? 'Server akan menutup koneksi aktif secara bertahap, melepas port, dan menyala kembali secara otomatis via script runner (Exit Code 42). Diperlukan waktu ~3–5 detik.'
              : 'PERINGATAN: Layanan server akan dimatikan secara permanen (Exit Code 0). Seluruh koneksi RTMP, Socket.IO, dan antrean akan ditutup. Anda harus menyalakan ulang server secara manual dari terminal.'}
          </p>
        </div>

        <div className="flex gap-3 pt-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="flex-1 py-3 px-4 rounded-xl font-bold text-xs bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors disabled:opacity-50"
          >
            Batal (Esc)
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={onConfirm}
            className={cn(
              "flex-1 py-3 px-4 rounded-xl font-bold text-xs text-white transition-colors flex items-center justify-center gap-2 disabled:opacity-50",
              isRestart ? "bg-cyan-600 hover:bg-cyan-500" : "bg-rose-600 hover:bg-rose-500"
            )}
          >
            {isBusy ? <Loader2 size={14} className="animate-spin" /> : isRestart ? <RotateCcw size={14} /> : <Power size={14} />}
            <span>{isRestart ? 'Ya, Restart' : 'Ya, Matikan'}</span>
          </button>
        </div>
      </motion.div>
    </div>
  );
}

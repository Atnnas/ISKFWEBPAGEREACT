"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import Link from 'next/link';
import {
  FileText,
  Award,
  ArrowRight,
  ArrowLeft,
  Plus,
  Trash2,
  Copy,
  Check,
  CheckCircle2,
  Clock,
  Layers,
  Construction,
  User,
  MapPin,
  Filter,
  Search,
  ExternalLink,
  ChevronRight,
  Eye,
  Loader2,
  X,
  Sparkles,
  Table as TableIcon,
  Shield,
  ShieldAlert,
  AlertTriangle,
  Radio,
  RefreshCw,
  Play,
  Pause,
  Unlock,
  Shuffle,
  UserX,
  Save,
  Maximize2,
  HelpCircle,
  AlertCircle,
  Share2,
  ChevronDown,
  ChevronUp,
  ArrowUpDown,
  Archive,
  Calendar,
  Database,
  Download,
  WifiOff
} from 'lucide-react';
import {
  createExaminationSession,
  deleteExaminationSession,
  toggleExaminationSessionStatus,
  deleteExamSubmission,
  getLiveProctoringData,
  resetStudentDeviceLock,
  removeExamDeviceSession
} from '../../lib/actions/examinations';
import {
  saveSessionsSnapshotToDexie,
  getSessionsSnapshotFromDexie,
  saveSubmissionsSnapshotToDexie,
  getSubmissionsSnapshotFromDexie,
  saveSubmissionDetailToDexie,
  getSubmissionDetailFromDexie,
  enqueueWrittenGradeUpdate,
  getGradingDraftFromDexie,
  getWrittenOutboxSummary,
  flushWrittenGradingOutbox,
  removeGradingDraftFromDexie,
  saveWrittenUiStateToDexie,
  getWrittenUiStateFromDexie,
  downloadWrittenExamsBackupJson,
  exportSessionResultsCsv
} from '../../lib/offline/writtenExamsDb';
import ConfirmModal from '../ui/ConfirmModal';
import AlertModal from '../ui/AlertModal';
import { formatDateTimeDDMMAAAA, parseCustomDate } from '../../lib/utils/dateFormatter';
import fondoInicioNuevo from '../../assets/images/Fondo-inicio-nuevo.jpg';
import { handleBulletInputChange, handleBulletKeyDown } from '../../lib/utils/bulletNotes';

// Normaliza texto eliminando tildes/diacríticos para búsqueda tolerante y rápida
function normalizeSearchText(str = '') {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export default function ExaminationsManagement({
  initialSessions = [],
  initialWrittenExams = [],
  initialDojos = []
}) {
  const [sessions, setSessions] = useState(initialSessions);
  const [writtenExams, setWrittenExams] = useState(initialWrittenExams);
  const [dojos, setDojos] = useState(initialDojos);
  const [isLoading, setIsLoading] = useState(false);

  // Navegación interna: 'sessions' | 'inbox' | 'grading'
  const [activeView, setActiveView] = useState('sessions');
  const [selectedSession, setSelectedSession] = useState(null);
  const [submissions, setSubmissions] = useState([]);
  const [selectedSubmission, setSelectedSubmission] = useState(null);

  // Estado de red, Dexie Outbox y errores recuperables
  const [isOnline, setIsOnline] = useState(true);
  const [outboxSummary, setOutboxSummary] = useState({ pendingCount: 0, errorCount: 0, pendingItems: [], lastError: '', lastSyncedAt: null });
  const [isFlushingOutbox, setIsFlushingOutbox] = useState(false);
  const [inboxError, setInboxError] = useState('');
  const [sessionsError, setSessionsError] = useState('');
  const [isLoadingGradingDetail, setIsLoadingGradingDetail] = useState(false);
  const [gradingDetailError, setGradingDetailError] = useState('');
  const [restoredDraftNotice, setRestoredDraftNotice] = useState('');
  const [lastCacheUpdateAt, setLastCacheUpdateAt] = useState(null);

  // Control de concurrencia y protección contra stale responses
  const inboxRequestIdRef = useRef(0);
  const gradingRequestIdRef = useRef(0);
  const autoSyncTimerRef = useRef(null);
  const hasHydratedUiRef = useRef(false);
  const hasManualVerdictOverrideRef = useRef(false);

  // Filtros, búsqueda y ordenación de convocatorias
  const [sessionSearchQuery, setSessionSearchQuery] = useState('');
  const [sessionSortOrder, setSessionSortOrder] = useState('date-desc'); // 'date-desc' | 'date-asc' | 'alpha-asc' | 'alpha-desc'
  const [sessionScope, setSessionScope] = useState('all'); // 'all' | 'cycle' | 'latest'
  const [isCurrentSessionsExpanded, setIsCurrentSessionsExpanded] = useState(true);
  const [isPastSessionsExpanded, setIsPastSessionsExpanded] = useState(false);

  // Filtros, búsqueda y ordenación dentro de la Bandeja de Entregas (Resultados)
  const [inboxSearchQuery, setInboxSearchQuery] = useState('');
  const [inboxStatusFilter, setInboxStatusFilter] = useState('all'); // 'all' | 'pending' | 'partially_graded' | 'graded' | 'passed' | 'failed' | 'security'
  const [inboxDojoFilter, setInboxDojoFilter] = useState('all');
  const [inboxSortOrder, setInboxSortOrder] = useState('date-desc'); // 'date-desc' | 'score-desc' | 'score-asc' | 'name-asc'

  const { activeSessions, pastSessions } = useMemo(() => {
    const q = normalizeSearchText(sessionSearchQuery);
    const tokens = q ? q.split(' ').filter(Boolean) : [];

    const matchesSearch = (s) => {
      if (tokens.length === 0) return true;
      const haystack = normalizeSearchText([
        s.title,
        s.writtenExamName,
        s.accessCode,
        s.notes,
        ...(s.assignedDojos || []).map(d => d?.name || ''),
        ...(s.studentNames || [])
      ].join(' '));
      return tokens.every(tok => haystack.includes(tok));
    };

    const getTimestamp = (s) => {
      if (s.createdAt) {
        const t = new Date(s.createdAt).getTime();
        if (!isNaN(t) && t > 0) return t;
      }
      if (s.updatedAt) {
        const t = new Date(s.updatedAt).getTime();
        if (!isNaN(t) && t > 0) return t;
      }
      const idStr = String(s.id || s._id || '');
      if (idStr.length === 24) {
        try {
          const t = parseInt(idStr.substring(0, 8), 16) * 1000;
          if (!isNaN(t) && t > 0) return t;
        } catch {
          // Si el ID no es hexadecimal válido, continuar con fallback
        }
      }
      return Date.now();
    };

    const sortFn = (a, b) => {
      if (sessionSortOrder === 'date-desc') return getTimestamp(b) - getTimestamp(a);
      if (sessionSortOrder === 'date-asc') return getTimestamp(a) - getTimestamp(b);
      if (sessionSortOrder === 'alpha-asc') return (a.title || '').localeCompare(b.title || '', 'es');
      if (sessionSortOrder === 'alpha-desc') return (b.title || '').localeCompare(a.title || '', 'es');
      return 0;
    };

    let latestTime = 0;
    sessions.forEach(s => {
      const t = getTimestamp(s);
      if (t > latestTime) latestTime = t;
    });

    const isPastSession = (s) => {
      if (s.status === 'closed') return true;
      if (s.examDate) {
        const d = parseCustomDate(s.examDate);
        if (d) {
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          if (d < today) return true;
        }
      }
      // Toda sesión creada en las últimas 48 horas SIEMPRE se muestra arriba en activas
      const t = getTimestamp(s);
      if (t > 0 && (Date.now() - t) < 48 * 60 * 60 * 1000) return false;

      if (sessionScope === 'all') return false;
      if (sessionScope === 'latest') {
        return t < latestTime;
      }
      // 'cycle': vigentes las creadas dentro de la ventana de 14 días del ciclo más reciente
      if (latestTime > 0 && t > 0) {
        const diffDays = (latestTime - t) / (1000 * 60 * 60 * 24);
        if (diffDays > 14) return true;
      }
      return false;
    };

    const filtered = sessions.filter(matchesSearch);
    const active = filtered.filter(s => !isPastSession(s)).sort(sortFn);
    const past = filtered.filter(s => isPastSession(s)).sort(sortFn);

    return { activeSessions: active, pastSessions: past };
  }, [sessions, sessionSearchQuery, sessionSortOrder, sessionScope]);

  // Refrescar resumen del Outbox de Dexie
  const refreshOutboxSummary = useCallback(async () => {
    const summary = await getWrittenOutboxSummary();
    setOutboxSummary(summary);
    return summary;
  }, []);

  // Sincronización REST directa (evita bloqueos y crashes de serialización de Server Actions)
  const [isRefreshing, setIsRefreshing] = useState(false);
  const fetchFreshSessionsFromApi = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setIsRefreshing(true);
    setSessionsError('');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch('/api/examinations/written/sessions', {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal
      });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.success) {
        if (Array.isArray(data.sessions)) setSessions(data.sessions);
        if (Array.isArray(data.writtenExams) && data.writtenExams.length > 0) setWrittenExams(data.writtenExams);
        if (Array.isArray(data.dojos) && data.dojos.length > 0) setDojos(data.dojos);
        setLastCacheUpdateAt(Date.now());
        await saveSessionsSnapshotToDexie({
          sessions: data.sessions,
          writtenExams: data.writtenExams,
          dojos: data.dojos
        });
        return data;
      } else {
        setSessionsError(data?.error || `No se pudieron cargar las convocatorias (HTTP ${response.status}).`);
        return null;
      }
    } catch (err) {
      const msg = err?.name === 'AbortError'
        ? 'Tiempo de espera agotado al consultar MongoDB. Mostrando respaldo local en Dexie.'
        : 'Sin conexión con el servidor. Mostrando respaldo local en Dexie.';
      setSessionsError(msg);
      return null;
    } finally {
      clearTimeout(timer);
      if (!silent) setIsRefreshing(false);
    }
  }, []);

  const handleRefreshSessions = useCallback(async () => {
    await flushWrittenGradingOutbox({ timeoutMs: 20000 }).catch(() => null);
    await refreshOutboxSummary();
    await fetchFreshSessionsFromApi({ silent: false });
  }, [fetchFreshSessionsFromApi, refreshOutboxSummary]);

  // Guardar snapshot inicial del servidor en Dexie y restaurar caché local si vino vacío
  useEffect(() => {
    let active = true;
    async function hydrateFromDexieAndSync() {
      // 1. Si el SSR ya trajo datos, persistirlos inmediatamente en Dexie
      if (initialSessions.length > 0 || initialWrittenExams.length > 0 || initialDojos.length > 0) {
        await saveSessionsSnapshotToDexie({
          sessions: initialSessions.length > 0 ? initialSessions : undefined,
          writtenExams: initialWrittenExams.length > 0 ? initialWrittenExams : undefined,
          dojos: initialDojos.length > 0 ? initialDojos : undefined
        });
        if (active) setLastCacheUpdateAt(Date.now());
      } else {
        // 2. Si SSR vino vacío (ej. error transitorio de BD), restaurar de Dexie al instante
        const cached = await getSessionsSnapshotFromDexie();
        if (active && cached) {
          if (Array.isArray(cached.sessions) && cached.sessions.length > 0) setSessions(cached.sessions);
          if (Array.isArray(cached.writtenExams) && cached.writtenExams.length > 0) setWrittenExams(cached.writtenExams);
          if (Array.isArray(cached.dojos) && cached.dojos.length > 0) setDojos(cached.dojos);
          if (cached.updatedAt) setLastCacheUpdateAt(cached.updatedAt);
        }
        // Y luego intentar refresco silencioso por REST
        if (active) await fetchFreshSessionsFromApi({ silent: true });
      }

      // 3. Revisar si quedaron calificaciones pendientes en Dexie Outbox y vaciarlas automáticamente
      const summary = await refreshOutboxSummary();
      if (active && summary.pendingCount > 0 && typeof navigator !== 'undefined' && navigator.onLine) {
        await flushWrittenGradingOutbox({ timeoutMs: 20000 });
        if (active) await refreshOutboxSummary();
      }
    }
    hydrateFromDexieAndSync();
    return () => { active = false; };
    // Solo al montar para evitar sobrescribir estado activo del usuario en revalidaciones
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Monitoreo online/offline + reintento automático de Dexie Outbox al recuperar internet
  useEffect(() => {
    if (typeof window === 'undefined') return;
    setIsOnline(navigator.onLine);

    const handleOnline = async () => {
      setIsOnline(true);
      const res = await flushWrittenGradingOutbox({ timeoutMs: 20000 });
      await refreshOutboxSummary();
      if (res?.syncedCount > 0) {
        fetchFreshSessionsFromApi({ silent: true });
      }
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [fetchFreshSessionsFromApi, refreshOutboxSummary]);

  // Advertencia si el usuario intenta cerrar la pestaña con cambios en Dexie aún sin subir
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleBeforeUnload = (e) => {
      if (outboxSummary.pendingCount > 0) {
        e.preventDefault();
        e.returnValue = 'Hay calificaciones guardadas localmente en Dexie pendientes de sincronizar.';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [outboxSummary.pendingCount]);

  // Forzar sincronización manual de la cola Dexie
  const handleForceFlushOutbox = useCallback(async () => {
    if (isFlushingOutbox) return;
    setIsFlushingOutbox(true);
    try {
      const res = await flushWrittenGradingOutbox({ timeoutMs: 20000 });
      await refreshOutboxSummary();
      if (res?.syncedCount > 0) {
        await fetchFreshSessionsFromApi({ silent: true });
      }
    } finally {
      setIsFlushingOutbox(false);
    }
  }, [isFlushingOutbox, fetchFreshSessionsFromApi, refreshOutboxSummary]);

  // Modal: Crear Convocatoria
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newWrittenExamId, setNewWrittenExamId] = useState('');
  const [selectedDojoIds, setSelectedDojoIds] = useState([]);
  const [newTimeLimitMinutes, setNewTimeLimitMinutes] = useState(0);
  const [newSecurityMode, setNewSecurityMode] = useState('audit');
  const [newNotes, setNewNotes] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  // Copiado de link
  const [copiedSessionId, setCopiedSessionId] = useState(null);

  // Escalamiento accesible de tamaño de letra en Admin: 'normal' (100%) | 'large' (112%) | 'xlarge' (124%)
  const [adminFontScale, setAdminFontScale] = useState('normal');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('iskf_admin_exam_font_scale');
      if (saved && ['normal', 'large', 'xlarge'].includes(saved)) {
        setAdminFontScale(saved);
      }
    }
  }, []);

  const handleAdminFontScaleChange = (scale) => {
    setAdminFontScale(scale);
    if (typeof window !== 'undefined') {
      localStorage.setItem('iskf_admin_exam_font_scale', scale);
    }
  };

  // Modales en página
  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    title: '¿Confirmar acción?',
    message: '',
    confirmText: 'Confirmar',
    isDanger: true,
    onConfirm: () => { }
  });

  const [alertModal, setAlertModal] = useState({
    isOpen: false,
    title: 'Atención',
    message: '',
    isError: false
  });

  const showAlert = (message, title = 'Atención', isError = false) => {
    setAlertModal({ isOpen: true, title, message, isError });
  };

  const showConfirm = ({ title, message, onConfirm, confirmText = 'Confirmar', isDanger = true }) => {
    setConfirmModal({ isOpen: true, title, message, onConfirm, confirmText, isDanger });
  };

  // --- ESTADO Y ACCIONES: SALA EN VIVO (LIVE PROCTORING) ---
  const [isLiveModalOpen, setIsLiveModalOpen] = useState(false);
  const [liveSession, setLiveSession] = useState(null);
  const [liveData, setLiveData] = useState(null);
  const [isLiveLoading, setIsLiveLoading] = useState(false);
  const [isAutoRefreshLive, setIsAutoRefreshLive] = useState(true);

  // Auto-refresco en vivo cada 5 segundos
  useEffect(() => {
    if (!isLiveModalOpen || !liveSession || !isAutoRefreshLive) return;

    const intervalId = setInterval(async () => {
      try {
        const res = await getLiveProctoringData(liveSession.id || liveSession._id);
        if (res?.success) {
          setLiveData(res);
        }
      } catch (err) {
        console.error("Error auto-refreshing live proctoring:", err);
      }
    }, 5000);

    return () => clearInterval(intervalId);
  }, [isLiveModalOpen, liveSession, isAutoRefreshLive]);

  const handleOpenLiveModal = async (sessionToWatch) => {
    setLiveSession(sessionToWatch);
    setIsLiveModalOpen(true);
    setIsLiveLoading(true);
    try {
      const res = await getLiveProctoringData(sessionToWatch.id || sessionToWatch._id);
      if (res.success) {
        setLiveData(res);
      } else {
        showAlert("No se pudo cargar la sala en vivo: " + (res.error || ""), "Error", true);
      }
    } catch (err) {
      console.error(err);
      showAlert("Error al conectar con la sala en vivo.", "Error", true);
    } finally {
      setIsLiveLoading(false);
    }
  };

  const handleManualRefreshLive = async () => {
    if (!liveSession) return;
    setIsLiveLoading(true);
    try {
      const res = await getLiveProctoringData(liveSession.id || liveSession._id);
      if (res.success) {
        setLiveData(res);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLiveLoading(false);
    }
  };

  const handleUnlockCandidate = (candidate) => {
    if (!liveSession || !candidate) return;
    showConfirm({
      title: "Desbloquear Aspirante",
      message: `¿Deseas desbloquear a "${candidate.studentName}" y reiniciar su contador de infracciones para que pueda continuar su examen?`,
      confirmText: "Desbloquear",
      isDanger: false,
      onConfirm: async () => {
        try {
          const res = await resetStudentDeviceLock(liveSession.id || liveSession._id, candidate.deviceToken, "Autorizado por mesa examinadora");
          if (res.success) {
            showAlert(`Aspirante "${candidate.studentName}" desbloqueado con éxito. Su prueba se reanudará en su dispositivo.`, "Aspirante Desbloqueado", false);
            handleManualRefreshLive();
          } else {
            showAlert("No se pudo desbloquear: " + (res.error || ""), "Error", true);
          }
        } catch (err) {
          console.error(err);
          showAlert("Error al comunicar el desbloqueo.", "Error", true);
        }
      }
    });
  };

  const handleRemoveCandidate = (candidate) => {
    if (!liveSession || !candidate) return;
    showConfirm({
      title: "Retirar de la Sala",
      message: `¿Deseas retirar la sesión de "${candidate.studentName}" de la sala en vivo? Esta acción purgará el registro activo de su dispositivo en la sala de espera.`,
      confirmText: "Retirar Sesión",
      isDanger: true,
      onConfirm: async () => {
        try {
          const res = await removeExamDeviceSession(liveSession.id || liveSession._id, candidate.deviceToken);
          if (res?.success) {
            showAlert(`La sesión de "${candidate.studentName}" ha sido retirada de la sala.`, "Sesión Retirada", false);
            handleManualRefreshLive();
          } else {
            showAlert("No se pudo retirar la sesión: " + (res?.error || ""), "Error", true);
          }
        } catch (err) {
          console.error(err);
          showAlert("Error al retirar la sesión de la sala.", "Error", true);
        }
      }
    });
  };


  // --- ACCIONES DE CONVOCATORIAS ---

  const handleOpenCreateModal = () => {
    setNewTitle('');
    setNewWrittenExamId(writtenExams.length > 0 ? (writtenExams[0].id || writtenExams[0]._id) : '');
    setSelectedDojoIds(dojos.map(d => d.id || d._id)); // Por defecto todos seleccionados
    setNewTimeLimitMinutes(0);
    setNewSecurityMode('audit');
    setNewNotes('');
    setIsCreateModalOpen(true);
  };

  const handleToggleSelectAllDojos = () => {
    if (selectedDojoIds.length === dojos.length) {
      setSelectedDojoIds([]);
    } else {
      setSelectedDojoIds(dojos.map(d => d.id || d._id));
    }
  };

  const handleCreateSession = async (e) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      showAlert("Por favor ingresa el nombre de la examinación.", "Campo requerido", true);
      return;
    }
    if (!newWrittenExamId) {
      showAlert("Por favor selecciona el examen escrito base.", "Campo requerido", true);
      return;
    }
    if (selectedDojoIds.length === 0) {
      showAlert("Debes seleccionar al menos un Dojo para calificar.", "Dojo requerido", true);
      return;
    }

    const assignedDojos = dojos
      .filter(d => selectedDojoIds.includes(d.id || d._id))
      .map(d => ({
        id: d.id || d._id,
        name: d.name,
        logo: d.logo || '/images/dojos/escudo.jpg'
      }));

    setIsCreating(true);
    try {
      const res = await createExaminationSession({
        title: newTitle.trim(),
        writtenExamId: newWrittenExamId,
        assignedDojos,
        timeLimitMinutes: newTimeLimitMinutes,
        securityMode: newSecurityMode,
        notes: newNotes.trim()
      });

      if (res.success && res.session) {
        const enriched = {
          ...res.session,
          createdAt: res.session.createdAt || new Date().toISOString(),
          assignedDojos
        };
        setSessions(prev => {
          const next = [enriched, ...prev.filter(s => (s.id || s._id) !== (enriched.id || enriched._id))];
          saveSessionsSnapshotToDexie({ sessions: next });
          return next;
        });
        setIsCreateModalOpen(false);
        setNewTitle('');
        setNewWrittenExamId('');
        setSelectedDojoIds([]);
        setNewNotes('');
        showAlert("La examinación ha sido creada con éxito. Ya puedes copiar el link y enviarlo a los estudiantes.", "¡Examinación Creada!", false);
      } else {
        showAlert("Error al crear examinación: " + (res.error || ""), "Error", true);
      }
    } catch (err) {
      console.error(err);
      showAlert("Ocurrió un error inesperado.", "Error", true);
    } finally {
      setIsCreating(false);
    }
  };

  const handleDeleteSubmission = (submissionId, studentName, e) => {
    e?.stopPropagation();
    showConfirm({
      title: "Eliminar Entrega de Examen",
      message: `¿Estás seguro de que deseas eliminar la entrega del aspirante "${studentName}"? Esta acción borrará permanentemente sus respuestas y notas de la base de datos.`,
      confirmText: "Eliminar Entrega",
      isDanger: true,
      onConfirm: async () => {
        setIsLoading(true);
        try {
          const res = await deleteExamSubmission(submissionId);
          if (res.success) {
            const deleted = submissions.find(s => s.id === submissionId || s._id === submissionId);
            const wasPending = deleted?.status !== 'graded';

            await removeGradingDraftFromDexie(submissionId);
            await refreshOutboxSummary();

            setSubmissions(prev => {
              const next = prev.filter(s => s.id !== submissionId && s._id !== submissionId);
              const sessId = String(selectedSession?.id || selectedSession?._id || '');
              if (sessId) saveSubmissionsSnapshotToDexie(sessId, next);
              return next;
            });

            // Actualizar conteos en la sesión seleccionada
            setSessions(prev => prev.map(sess => {
              if (sess.id === selectedSession?.id || sess._id === selectedSession?._id) {
                return {
                  ...sess,
                  totalSubmissions: Math.max(0, (sess.totalSubmissions || 1) - 1),
                  pendingSubmissions: wasPending ? Math.max(0, (sess.pendingSubmissions || 1) - 1) : sess.pendingSubmissions,
                  gradedSubmissions: !wasPending ? Math.max(0, (sess.gradedSubmissions || 1) - 1) : sess.gradedSubmissions
                };
              }
              return sess;
            }));

            if (activeView === 'grading' && (selectedSubmission?.id === submissionId || selectedSubmission?._id === submissionId)) {
              setActiveView('inbox');
              setSelectedSubmission(null);
            }

            showAlert(`La entrega de ${studentName} ha sido eliminada con éxito.`, "Entrega Eliminada", false);
          } else {
            showAlert("Error al eliminar la entrega: " + (res.error || ""), "Error", true);
          }
        } catch (err) {
          console.error(err);
          showAlert("Error al conectar con la base de datos.", "Error", true);
        } finally {
          setIsLoading(false);
        }
      }
    });
  };


  const handleDeleteSession = (sessionId, e) => {
    e?.stopPropagation();
    showConfirm({
      title: "Eliminar Examinación",
      message: "¿Estás seguro de que deseas eliminar esta convocatoria? Se borrarán también todas las entregas de los alumnos asociadas a ella.",
      confirmText: "Eliminar",
      isDanger: true,
      onConfirm: async () => {
        setIsLoading(true);
        try {
          const res = await deleteExaminationSession(sessionId);
          if (res.success) {
            setSessions(prev => {
              const next = prev.filter(s => s.id !== sessionId && s._id !== sessionId);
              saveSessionsSnapshotToDexie({ sessions: next });
              return next;
            });
            showAlert("Examinación eliminada correctamente.", "Eliminada", false);
          } else {
            showAlert("Error al eliminar: " + (res.error || ""), "Error", true);
          }
        } catch (err) {
          console.error(err);
          showAlert("Error al conectar con la base de datos.", "Error", true);
        } finally {
          setIsLoading(false);
        }
      }
    });
  };

  const [togglingSessionId, setTogglingSessionId] = useState(null);

  const handleToggleStatus = async (sessionId, e) => {
    e?.stopPropagation();
    setTogglingSessionId(sessionId);
    try {
      const res = await toggleExaminationSessionStatus(sessionId);
      if (res.success) {
        setSessions(prev => {
          const next = prev.map(s => {
            if (s.id === sessionId || s._id === sessionId) {
              return { ...s, status: res.status };
            }
            return s;
          });
          saveSessionsSnapshotToDexie({ sessions: next });
          return next;
        });
      }
    } catch (err) {
      console.error(err);
    } finally {
      setTogglingSessionId(null);
    }
  };

  const handleCopyLink = async (session, e) => {
    e?.stopPropagation();
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const link = `${origin}/examinations/take/${session.accessCode}`;

    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
      } else {
        const textArea = document.createElement('textarea');
        textArea.value = link;
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
      }
      setCopiedSessionId(session.id || session._id);
      setTimeout(() => setCopiedSessionId(null), 2500);
    } catch (err) {
      console.warn("Clipboard write failed, using fallback:", err);
      try {
        const textArea = document.createElement('textarea');
        textArea.value = link;
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
        setCopiedSessionId(session.id || session._id);
        setTimeout(() => setCopiedSessionId(null), 2500);
      } catch (e2) {
        console.error("Copy failed:", e2);
      }
    }
  };

  const handleShareWhatsApp = (session, e) => {
    e?.stopPropagation();
    if (!session?.accessCode) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const link = `${origin}/examinations/take/${session.accessCode}`;
    const text =
      `🥋 *CONVOCATORIA OFICIAL DE EVALUACIÓN ISKF*\n\n` +
      `Estimado(a) aspirante, aquí tienes el enlace directo para rendir tu examen de pase de grado:\n\n` +
      `📋 *Convocatoria:* ${session.title}\n` +
      `📝 *Evaluación:* ${session.writtenExamName || 'Examen Teórico'}\n` +
      `🔗 *Enlace:* ${link}\n\n` +
      `📱 *Indicaciones Importantes para Celulares (iPhone / Android):*\n` +
      `• Mantén tu teléfono en *posición vertical (Portrait)* durante todo el examen.\n` +
      `• Abre el enlace en una pestaña estándar (Safari / Chrome, no modo incógnito).\n` +
      `• No salgas de la pantalla ni cambies de app durante la prueba.\n\n` +
      `¡Mucho éxito en tu examen! OSS!`;

    const whatsappUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
    if (typeof window !== 'undefined') {
      window.open(whatsappUrl, '_blank', 'noopener,noreferrer');
    }
  };

  // --- BANDEJA DE ENTREGAS (REST + CACHE DEXIE + ANTI-RACE-CONDITION) ---

  const mergeOutboxDraftsIntoSubmissions = useCallback((subsList, pendingItems = []) => {
    if (!Array.isArray(subsList) || subsList.length === 0 || !Array.isArray(pendingItems) || pendingItems.length === 0) {
      return subsList || [];
    }
    const draftMap = new Map(pendingItems.map(item => [String(item.submissionId), item]));
    return subsList.map(sub => {
      const subId = String(sub.id || sub._id || '');
      const draft = draftMap.get(subId);
      if (!draft) return sub;

      const hasLoadedAnswers = Array.isArray(sub.answers) && sub.answers.length > 0;
      const updatedAnswers = hasLoadedAnswers
        ? sub.answers.map(ans => {
            const g = (draft.answersGrading || []).find(item => String(item.questionId) === String(ans.questionId));
            return g
              ? {
                  ...ans,
                  earnedPoints: typeof g.earnedPoints === 'number' ? g.earnedPoints : ans.earnedPoints,
                  senseiComments: g.senseiComments ?? ans.senseiComments,
                  isGraded: Boolean(g.isGraded)
                }
              : ans;
          })
        : [];
      const draftPointsTotal = Array.isArray(draft.answersGrading) && draft.answersGrading.length > 0
        ? Math.round(draft.answersGrading.reduce((acc, g) => acc + (Number(g.earnedPoints) || 0), 0) * 100) / 100
        : (Number(sub.totalScore) || 0);
      const totalScore = hasLoadedAnswers
        ? Math.round(updatedAnswers.reduce((acc, a) => acc + (Number(a.earnedPoints) || 0), 0) * 100) / 100
        : draftPointsTotal;
      const maxPossible = Number(sub.maxPossibleScore) || (hasLoadedAnswers ? updatedAnswers.reduce((acc, a) => acc + (Number(a.maxPoints) || 1), 0) : 100) || 1;
      const pct = Math.min(100, Math.max(0, Math.round((totalScore / maxPossible) * 100)));
      const weight = Number(sub.weightPercentage) || 15;
      const weighted = Math.round((pct / 100) * weight * 100) / 100;

      return {
        ...sub,
        answers: updatedAnswers,
        totalScore,
        percentage: pct,
        weightedScore: weighted,
        senseiFeedback: draft.senseiFeedback ?? sub.senseiFeedback,
        status: draft.isPartialProgress ? 'partially_graded' : 'graded',
        passed: draft.isPartialProgress ? sub.passed : (draft.passed ?? sub.passed),
        _hasPendingDexieDraft: true
      };
    });
  }, []);

  const handleOpenInbox = useCallback(async (session, { keepFilters = false } = {}) => {
    const sessId = String(session?.id || session?._id || '').trim();
    if (!sessId) return;

    const reqId = ++inboxRequestIdRef.current;
    const isDifferentSession = String(selectedSession?.id || selectedSession?._id || '') !== sessId;

    setSelectedSession(session);
    setActiveView('inbox');
    setInboxError('');
    if (isDifferentSession && !keepFilters) {
      setSubmissions([]);
      setInboxSearchQuery('');
      setInboxStatusFilter('all');
      setInboxDojoFilter('all');
    }

    saveWrittenUiStateToDexie({ activeView: 'inbox', sessionId: sessId, submissionId: null });

    // 1. Hidratación instantánea desde Dexie (0ms)
    const [cached, summary] = await Promise.all([
      getSubmissionsSnapshotFromDexie(sessId),
      refreshOutboxSummary()
    ]);

    if (reqId !== inboxRequestIdRef.current) return;

    if (cached?.submissions && cached.submissions.length > 0) {
      setSubmissions(mergeOutboxDraftsIntoSubmissions(cached.submissions, summary.pendingItems));
    }

    // 2. Consulta fresca por REST API (inmune a errores de serialización y cola FIFO de Server Actions)
    setIsLoading(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(`/api/examinations/written/submissions?sessionId=${encodeURIComponent(sessId)}`, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal
      });
      const data = await response.json().catch(() => null);
      if (reqId !== inboxRequestIdRef.current) return;

      if (response.ok && data?.success) {
        const freshList = Array.isArray(data.submissions) ? data.submissions : [];
        const latestSummary = await refreshOutboxSummary();
        const merged = mergeOutboxDraftsIntoSubmissions(freshList, latestSummary.pendingItems);
        setSubmissions(merged);
        setInboxError('');
        await saveSubmissionsSnapshotToDexie(sessId, freshList);

        // Sincronizar conteo real de la convocatoria en la tabla principal
        const gradedCount = freshList.filter(s => s.status === 'graded').length;
        const pendingCount = freshList.length - gradedCount;
        const approvedCount = freshList.filter(s => s.status === 'graded' && s.passed === true).length;
        const failedCount = freshList.filter(s => s.status === 'graded' && s.passed === false).length;
        const avgPct = freshList.length > 0
          ? Math.round(freshList.reduce((acc, s) => acc + (Number(s.percentage) || 0), 0) / freshList.length)
          : null;

        setSessions(prev => prev.map(s =>
          String(s.id || s._id) === sessId
            ? {
                ...s,
                totalSubmissions: freshList.length,
                gradedSubmissions: gradedCount,
                pendingSubmissions: pendingCount,
                approvedSubmissions: approvedCount,
                failedSubmissions: failedCount,
                averagePercentage: avgPct,
                studentNames: [...new Set(freshList.map(x => x.studentName).filter(Boolean))]
              }
            : s
        ));
      } else {
        const errMsg = data?.error || `No se pudieron cargar los resultados (HTTP ${response.status}).`;
        setInboxError(errMsg);
      }
    } catch (err) {
      if (reqId !== inboxRequestIdRef.current) return;
      console.error('Error cargando entregas por REST:', err);
      setInboxError(
        err?.name === 'AbortError'
          ? 'El servidor tardó demasiado en responder. Mostrando datos guardados en Dexie si existen.'
          : 'No hubo conexión con el servidor. Mostrando respaldo local en Dexie si existe.'
      );
    } finally {
      clearTimeout(timer);
      if (reqId === inboxRequestIdRef.current) {
        setIsLoading(false);
      }
    }
  }, [mergeOutboxDraftsIntoSubmissions, refreshOutboxSummary, selectedSession]);

  // Restaurar la última vista abierta desde Dexie si el usuario recargó la página dentro de una convocatoria
  useEffect(() => {
    if (hasHydratedUiRef.current || sessions.length === 0) return;
    hasHydratedUiRef.current = true;
    getWrittenUiStateFromDexie().then(uiState => {
      if (uiState?.activeView === 'inbox' && uiState?.sessionId) {
        const found = sessions.find(s => String(s.id || s._id) === String(uiState.sessionId));
        if (found) {
          handleOpenInbox(found, { keepFilters: true });
        }
      }
    });
  }, [sessions, handleOpenInbox]);

  // Lista filtrada, ordenada y estadísticas de resultados en la Bandeja de Entregas
  const inboxDojoOptions = useMemo(() => {
    return [...new Set((submissions || []).map(s => s.studentDojo).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  }, [submissions]);

  const inboxStats = useMemo(() => {
    const list = submissions || [];
    const total = list.length;
    const graded = list.filter(s => s.status === 'graded').length;
    const partial = list.filter(s => s.status === 'partially_graded').length;
    const pending = list.filter(s => s.status !== 'graded' && s.status !== 'partially_graded').length;
    const passed = list.filter(s => s.status === 'graded' && s.passed === true).length;
    const failed = list.filter(s => s.status === 'graded' && s.passed === false).length;
    const avgPercentage = total > 0
      ? Math.round(list.reduce((acc, s) => acc + (Number(s.percentage) || 0), 0) / total)
      : 0;
    const securityAlerts = list.filter(s => s.closedBySecurity || (s.securityViolationsCount || 0) > 0).length;
    return { total, graded, partial, pending, passed, failed, avgPercentage, securityAlerts };
  }, [submissions]);

  const filteredInboxSubmissions = useMemo(() => {
    const q = normalizeSearchText(inboxSearchQuery);
    const tokens = q ? q.split(' ').filter(Boolean) : [];

    const list = (submissions || []).filter(sub => {
      if (inboxDojoFilter !== 'all' && sub.studentDojo !== inboxDojoFilter) return false;
      if (inboxStatusFilter === 'pending' && sub.status !== 'submitted') return false;
      if (inboxStatusFilter === 'partially_graded' && sub.status !== 'partially_graded') return false;
      if (inboxStatusFilter === 'graded' && sub.status !== 'graded') return false;
      if (inboxStatusFilter === 'passed' && !(sub.status === 'graded' && sub.passed === true)) return false;
      if (inboxStatusFilter === 'failed' && !(sub.status === 'graded' && sub.passed === false)) return false;
      if (inboxStatusFilter === 'security' && !(sub.closedBySecurity || (sub.securityViolationsCount || 0) > 0)) return false;

      if (tokens.length > 0) {
        const hay = normalizeSearchText([
          sub.studentName,
          sub.studentDojo,
          sub.studentRank,
          sub.senseiFeedback
        ].join(' '));
        if (!tokens.every(tok => hay.includes(tok))) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (inboxSortOrder === 'score-desc') return (Number(b.percentage) || 0) - (Number(a.percentage) || 0);
      if (inboxSortOrder === 'score-asc') return (Number(a.percentage) || 0) - (Number(b.percentage) || 0);
      if (inboxSortOrder === 'name-asc') return (a.studentName || '').localeCompare(b.studentName || '', 'es');
      const ta = a.submittedAt ? new Date(a.submittedAt).getTime() : 0;
      const tb = b.submittedAt ? new Date(b.submittedAt).getTime() : 0;
      return tb - ta;
    });
  }, [submissions, inboxSearchQuery, inboxStatusFilter, inboxDojoFilter, inboxSortOrder]);

  // --- CALIFICADOR DE ENTREGA INDIVIDUAL (AUTOGUARDADO CONTINUO EN DEXIE) ---

  const [answersGrading, setAnswersGrading] = useState([]);
  const [senseiFeedback, setSenseiFeedback] = useState('');
  const [passedStatus, setPassedStatus] = useState(true);
  const [isSavingGrade, setIsSavingGrade] = useState(false);
  const [isSavingProgress, setIsSavingProgress] = useState(false);
  const [saveSuccessMessage, setSaveSuccessMessage] = useState('');
  const [lightboxImage, setLightboxImage] = useState(null);

  // Referencia siempre actualizada del estado del calificador para autoguardado sin closures obsoletos
  const gradingSnapshotRef = useRef({
    submission: null,
    session: null,
    answersGrading: [],
    senseiFeedback: '',
    passedStatus: true
  });
  gradingSnapshotRef.current = {
    submission: selectedSubmission,
    session: selectedSession,
    answersGrading,
    senseiFeedback,
    passedStatus
  };

  // Encola inmediatamente en Dexie y programa sincronización silenciosa a MongoDB (2.5s debounce)
  const queueGradingDraftToDexie = useCallback((nextAnswers, nextFeedback, nextPassed) => {
    const sub = gradingSnapshotRef.current.submission;
    const sess = gradingSnapshotRef.current.session;
    const subId = String(sub?.id || sub?._id || '').trim();
    if (!subId) return;

    const answersToSave = Array.isArray(nextAnswers) ? nextAnswers : gradingSnapshotRef.current.answersGrading;
    const feedbackToSave = typeof nextFeedback === 'string' ? nextFeedback : gradingSnapshotRef.current.senseiFeedback;
    const passedToSave = typeof nextPassed === 'boolean' ? nextPassed : gradingSnapshotRef.current.passedStatus;

    enqueueWrittenGradeUpdate({
      submissionId: subId,
      sessionId: String(sess?.id || sess?._id || sub?.sessionId || ''),
      studentName: sub?.studentName || '',
      answersGrading: answersToSave,
      senseiFeedback: feedbackToSave,
      passed: passedToSave,
      isPartialProgress: sub?.status !== 'graded',
      gradedBy: 'Sensei ISKF'
    }).then(() => {
      refreshOutboxSummary();
    });

    // Sincronización automática en segundo plano tras pausa de 2.5s (sin bloquear edición)
    if (autoSyncTimerRef.current) clearTimeout(autoSyncTimerRef.current);
    autoSyncTimerRef.current = setTimeout(async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const res = await flushWrittenGradingOutbox({ submissionId: subId, timeoutMs: 20000 });
      await refreshOutboxSummary();
      const first = res?.results?.find(r => r.submissionId === subId && r.success);
      if (first?.submission) {
        setSubmissions(prev => prev.map(s =>
          String(s.id || s._id) === subId
            ? {
                ...s,
                status: first.submission.status,
                totalScore: first.submission.totalScore,
                percentage: first.submission.percentage,
                weightedScore: first.submission.weightedScore,
                passed: first.submission.passed,
                senseiFeedback: first.submission.senseiFeedback,
                _hasPendingDexieDraft: false
              }
            : s
        ));
      }
    }, 2500);
  }, [refreshOutboxSummary]);

  useEffect(() => {
    return () => {
      if (autoSyncTimerRef.current) clearTimeout(autoSyncTimerRef.current);
    };
  }, []);

  const hydrateGradingStateFromSubmission = useCallback(async (fullSub) => {
    const subId = String(fullSub?.id || fullSub?._id || '').trim();
    const minPass = Number(fullSub.passingPercentage) > 0 ? Number(fullSub.passingPercentage) : 70;

    const baseGrading = (fullSub.answers || []).map(ans => {
      const isAutoComputed = ans.questionType === 'single_choice' || ans.questionType === 'matching';
      const isAlreadyGraded = Boolean(ans.isGraded) || (typeof ans.earnedPoints === 'number' && ans.earnedPoints > 0) || Boolean(ans.senseiComments);
      const isPreGraded = isAutoComputed || isAlreadyGraded;
      return {
        questionId: ans.questionId,
        earnedPoints: typeof ans.earnedPoints === 'number' ? ans.earnedPoints : (ans.isCorrect ? (ans.maxPoints || 1) : 0),
        senseiComments: ans.senseiComments || '',
        isGraded: Boolean(isPreGraded)
      };
    });

    const dexieDraft = await getGradingDraftFromDexie(subId);
    const hasUnsyncedDraft = Boolean(dexieDraft && dexieDraft.localVersion > (dexieDraft.syncedVersion || 0));

    if (hasUnsyncedDraft && Array.isArray(dexieDraft.answersGrading) && dexieDraft.answersGrading.length > 0) {
      const mergedGrading = baseGrading.map(item => {
        const d = dexieDraft.answersGrading.find(x => String(x.questionId) === String(item.questionId));
        return d ? { ...item, ...d } : item;
      });
      setAnswersGrading(mergedGrading);
      setSenseiFeedback(dexieDraft.senseiFeedback ?? fullSub.senseiFeedback ?? '');
      hasManualVerdictOverrideRef.current = fullSub.status === 'graded';
      const restoredTotal = mergedGrading.reduce((acc, g) => acc + (Number(g.earnedPoints) || 0), 0);
      const maxP = Number(fullSub.maxPossibleScore) || (fullSub.answers || []).reduce((acc, a) => acc + (Number(a.maxPoints) || 1), 0) || 1;
      const restoredPct = Math.min(100, Math.round((restoredTotal / maxP) * 100));
      setPassedStatus(typeof dexieDraft.passed === 'boolean' ? dexieDraft.passed : restoredPct >= minPass);
      setRestoredDraftNotice('Se restauró automáticamente tu borrador local guardado en Dexie para evitar pérdida de datos.');
    } else {
      setAnswersGrading(baseGrading);
      setSenseiFeedback(fullSub.senseiFeedback || '');
      hasManualVerdictOverrideRef.current = fullSub.status === 'graded';
      setPassedStatus(fullSub.passed !== null && fullSub.passed !== undefined ? Boolean(fullSub.passed) : (fullSub.percentage >= minPass));
    }
  }, []);

  const handleOpenGrading = async (submission) => {
    const subId = String(submission?.id || submission?._id || '').trim();
    if (!subId) return;
    const reqId = ++gradingRequestIdRef.current;

    setSelectedSubmission(submission);
    setSaveSuccessMessage('');
    setRestoredDraftNotice('');
    setGradingDetailError('');
    setActiveView('grading');

    // 1. Si ya trae respuestas completas o existe en caché de Dexie, pintar de inmediato (0ms)
    let hasImmediateAnswers = Array.isArray(submission.answers) && submission.answers.length > 0;
    if (hasImmediateAnswers) {
      await hydrateGradingStateFromSubmission(submission);
    } else {
      const cachedDetail = await getSubmissionDetailFromDexie(subId);
      if (reqId !== gradingRequestIdRef.current) return;
      if (cachedDetail && Array.isArray(cachedDetail.answers) && cachedDetail.answers.length > 0) {
        hasImmediateAnswers = true;
        setSelectedSubmission(cachedDetail);
        await hydrateGradingStateFromSubmission(cachedDetail);
      } else {
        setAnswersGrading([]);
      }
    }

    // 2. Cargar el detalle fresco de UNA sola entrega por clave primaria (_id) desde MongoDB (~150ms)
    setIsLoadingGradingDetail(!hasImmediateAnswers);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(`/api/examinations/written/submission?submissionId=${encodeURIComponent(subId)}`, {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal
      });
      const data = await response.json().catch(() => null);
      if (reqId !== gradingRequestIdRef.current) return;

      if (response.ok && data?.success && data.submission) {
        setSelectedSubmission(data.submission);
        setGradingDetailError('');
        await saveSubmissionDetailToDexie(data.submission);
        await hydrateGradingStateFromSubmission(data.submission);
      } else if (!hasImmediateAnswers) {
        setGradingDetailError(data?.error || `No se pudieron cargar las respuestas del alumno (HTTP ${response.status}).`);
      }
    } catch (err) {
      if (reqId !== gradingRequestIdRef.current) return;
      console.error('Error cargando detalle de entrega:', err);
      if (!hasImmediateAnswers) {
        setGradingDetailError(
          err?.name === 'AbortError'
            ? 'El servidor tardó demasiado en entregar el detalle del examen.'
            : 'Error de conexión al cargar las respuestas del alumno.'
        );
      }
    } finally {
      clearTimeout(timer);
      if (reqId === gradingRequestIdRef.current) {
        setIsLoadingGradingDetail(false);
      }
    }
  };

  // Mantener passedStatus sincronizado automáticamente con el porcentaje calculado salvo que el Sensei lo cambie manualmente
  const syncAutoPassedStatus = useCallback((nextAnswers) => {
    if (hasManualVerdictOverrideRef.current) return gradingSnapshotRef.current.passedStatus;
    const sub = gradingSnapshotRef.current.submission;
    if (!sub) return gradingSnapshotRef.current.passedStatus;
    const totalAccum = (nextAnswers || []).reduce((acc, curr) => acc + (Number(curr.earnedPoints) || 0), 0);
    const maxP = Number(sub.maxPossibleScore) || (sub.answers || []).reduce((acc, a) => acc + (Number(a.maxPoints) || 1), 0) || 1;
    const pct = Math.min(100, Math.round((totalAccum / maxP) * 100));
    const minPass = Number(sub.passingPercentage) > 0 ? Number(sub.passingPercentage) : 70;
    const autoPassed = pct >= minPass;
    setPassedStatus(autoPassed);
    return autoPassed;
  }, []);

  const handlePointsChange = (qId, points) => {
    const numericPoints = Math.max(0, parseFloat(points) || 0);
    setAnswersGrading(prev => {
      const next = prev.map(item =>
        item.questionId === qId ? { ...item, earnedPoints: numericPoints, isGraded: true } : item
      );
      const nextPassed = syncAutoPassedStatus(next);
      queueGradingDraftToDexie(next, undefined, nextPassed);
      return next;
    });
  };

  const handleQuickPoints = (qId, points) => {
    setAnswersGrading(prev => {
      const next = prev.map(item =>
        item.questionId === qId ? { ...item, earnedPoints: points, isGraded: true } : item
      );
      const nextPassed = syncAutoPassedStatus(next);
      queueGradingDraftToDexie(next, undefined, nextPassed);
      return next;
    });
  };

  const handleCommentsChange = (qId, comments) => {
    setAnswersGrading(prev => {
      const next = prev.map(item =>
        item.questionId === qId ? { ...item, senseiComments: comments, isGraded: true } : item
      );
      queueGradingDraftToDexie(next, undefined, undefined);
      return next;
    });
  };

  const handleFeedbackChange = (nextVal) => {
    setSenseiFeedback(nextVal);
    queueGradingDraftToDexie(undefined, nextVal, undefined);
  };

  const handlePassedStatusChange = (val) => {
    hasManualVerdictOverrideRef.current = true;
    setPassedStatus(val);
    queueGradingDraftToDexie(undefined, undefined, val);
  };

  // Guardar Progreso Parcial (Dexie primero + sincronización REST inmediata)
  const handleSaveProgress = async () => {
    if (!selectedSubmission || isSavingProgress || isSavingGrade) return;
    if (autoSyncTimerRef.current) clearTimeout(autoSyncTimerRef.current);
    setIsSavingProgress(true);
    setSaveSuccessMessage('');
    const subId = String(selectedSubmission.id || selectedSubmission._id);
    const sessId = String(selectedSession?.id || selectedSession?._id || selectedSubmission.sessionId || '');

    try {
      await enqueueWrittenGradeUpdate({
        submissionId: subId,
        sessionId: sessId,
        studentName: selectedSubmission.studentName,
        answersGrading,
        senseiFeedback,
        passed: passedStatus,
        isPartialProgress: true,
        gradedBy: 'Sensei ISKF'
      });

      const flushRes = await flushWrittenGradingOutbox({ submissionId: subId, timeoutMs: 20000 });
      await refreshOutboxSummary();
      const itemRes = flushRes?.results?.find(r => r.submissionId === subId);

      if (itemRes?.success && itemRes.submission) {
        const updatedSubmissions = submissions.map(s => {
          if (String(s.id || s._id) === subId) {
            return {
              ...s,
              status: 'partially_graded',
              totalScore: itemRes.submission.totalScore,
              percentage: itemRes.submission.percentage,
              weightedScore: itemRes.submission.weightedScore,
              senseiFeedback,
              _hasPendingDexieDraft: false,
              answers: s.answers.map(ans => {
                const updated = answersGrading.find(g => g.questionId === ans.questionId);
                return updated ? { ...ans, earnedPoints: updated.earnedPoints, senseiComments: updated.senseiComments, isGraded: true } : ans;
              })
            };
          }
          return s;
        });
        setSubmissions(updatedSubmissions);
        if (sessId) await saveSubmissionsSnapshotToDexie(sessId, updatedSubmissions);

        const updatedFullSelected = {
          ...selectedSubmission,
          status: 'partially_graded',
          totalScore: itemRes.submission.totalScore,
          percentage: itemRes.submission.percentage,
          weightedScore: itemRes.submission.weightedScore,
          senseiFeedback,
          answers: (selectedSubmission.answers || []).map(ans => {
            const updated = answersGrading.find(g => g.questionId === ans.questionId);
            return updated ? { ...ans, earnedPoints: updated.earnedPoints, senseiComments: updated.senseiComments, isGraded: true } : ans;
          })
        };
        setSelectedSubmission(updatedFullSelected);
        await saveSubmissionDetailToDexie(updatedFullSelected);

        setRestoredDraftNotice('');
        setSaveSuccessMessage('¡Progreso guardado en Dexie y MongoDB! Puedes salir o continuar cuando desees.');
        setTimeout(() => setSaveSuccessMessage(''), 5000);
      } else {
        setSaveSuccessMessage('Sin conexión con MongoDB: tu progreso quedó protegido localmente en Dexie y se sincronizará automáticamente al volver internet.');
      }
    } catch (err) {
      console.error(err);
      setSaveSuccessMessage('Error de red: tu progreso quedó a salvo en Dexie y se subirá automáticamente.');
    } finally {
      setIsSavingProgress(false);
    }
  };

  // Finalizar y Asentar Calificación Oficial (Dexie primero + REST inmediato)
  const handleFinalizeGrade = async (e) => {
    if (e) e.preventDefault();
    if (!selectedSubmission || isSavingGrade || isSavingProgress) return;
    if (autoSyncTimerRef.current) clearTimeout(autoSyncTimerRef.current);

    const totalQ = selectedSubmission.answers?.length || 0;
    const gradedCount = answersGrading.filter(g => g.isGraded).length;

    const proceedWithFinalize = async () => {
      setIsSavingGrade(true);
      const subId = String(selectedSubmission.id || selectedSubmission._id);
      const sessId = String(selectedSession?.id || selectedSession?._id || selectedSubmission.sessionId || '');

      try {
        await enqueueWrittenGradeUpdate({
          submissionId: subId,
          sessionId: sessId,
          studentName: selectedSubmission.studentName,
          answersGrading,
          senseiFeedback,
          passed: passedStatus,
          isPartialProgress: false,
          gradedBy: 'Sensei ISKF'
        });

        const flushRes = await flushWrittenGradingOutbox({ submissionId: subId, timeoutMs: 20000 });
        await refreshOutboxSummary();
        const itemRes = flushRes?.results?.find(r => r.submissionId === subId);

        if (itemRes?.success && itemRes.submission) {
          const updatedSubmissions = submissions.map(s => {
            if (String(s.id || s._id) === subId) {
              return {
                ...s,
                status: 'graded',
                totalScore: itemRes.submission.totalScore,
                percentage: itemRes.submission.percentage,
                passingPercentage: itemRes.submission.passingPercentage,
                weightPercentage: itemRes.submission.weightPercentage,
                weightedScore: itemRes.submission.weightedScore,
                passed: itemRes.submission.passed,
                senseiFeedback,
                _hasPendingDexieDraft: false,
                answers: s.answers.map(ans => {
                  const updated = answersGrading.find(g => g.questionId === ans.questionId);
                  return updated ? { ...ans, earnedPoints: updated.earnedPoints, senseiComments: updated.senseiComments, isGraded: true } : ans;
                })
              };
            }
            return s;
          });
          setSubmissions(updatedSubmissions);
          if (sessId) await saveSubmissionsSnapshotToDexie(sessId, updatedSubmissions);
          await saveSubmissionDetailToDexie({
            ...selectedSubmission,
            status: 'graded',
            totalScore: itemRes.submission.totalScore,
            percentage: itemRes.submission.percentage,
            passingPercentage: itemRes.submission.passingPercentage,
            weightPercentage: itemRes.submission.weightPercentage,
            weightedScore: itemRes.submission.weightedScore,
            passed: itemRes.submission.passed,
            senseiFeedback,
            answers: (selectedSubmission.answers || []).map(ans => {
              const updated = answersGrading.find(g => g.questionId === ans.questionId);
              return updated ? { ...ans, earnedPoints: updated.earnedPoints, senseiComments: updated.senseiComments, isGraded: true } : ans;
            })
          });

          // Actualizar conteos en la lista de convocatorias
          setSessions(prev => prev.map(sess => {
            if (String(sess.id || sess._id) === sessId) {
              const gradedCountNow = updatedSubmissions.filter(u => u.status === 'graded').length;
              const approvedNow = updatedSubmissions.filter(u => u.status === 'graded' && u.passed === true).length;
              const failedNow = updatedSubmissions.filter(u => u.status === 'graded' && u.passed === false).length;
              const avgNow = updatedSubmissions.length > 0
                ? Math.round(updatedSubmissions.reduce((acc, u) => acc + (Number(u.percentage) || 0), 0) / updatedSubmissions.length)
                : null;
              return {
                ...sess,
                pendingSubmissions: Math.max(0, updatedSubmissions.length - gradedCountNow),
                gradedSubmissions: gradedCountNow,
                approvedSubmissions: approvedNow,
                failedSubmissions: failedNow,
                averagePercentage: avgNow
              };
            }
            return sess;
          }));

          showAlert(
            `Calificación oficial asentada con éxito para ${selectedSubmission.studentName}. Nota: ${itemRes.submission.percentage}% • Aporte a nota final: +${itemRes.submission.weightedScore}% de ${itemRes.submission.weightPercentage}% (${itemRes.submission.passed ? 'Aprobado' : 'Reprobado'}).`,
            "Calificación Asentada",
            false
          );
          setActiveView('inbox');
          setSelectedSubmission(null);
          setRestoredDraftNotice('');
        } else {
          showAlert(
            `No se pudo confirmar con el servidor (${itemRes?.error || 'sin conexión'}), pero tu calificación oficial quedó guardada en Dexie y se sincronizará automáticamente al reconectar.`,
            "Resguardado en Dexie",
            false
          );
        }
      } catch (err) {
        console.error(err);
        showAlert(
          "Sin conexión con MongoDB, pero la calificación quedó guardada de forma segura en Dexie para sincronizar al reconectar.",
          "Resguardado en Dexie",
          false
        );
      } finally {
        setIsSavingGrade(false);
      }
    };

    if (gradedCount < totalQ) {
      showConfirm({
        title: "Preguntas sin calificar",
        message: `Hay ${totalQ - gradedCount} pregunta(s) que aún no han sido calificadas. ¿Deseas asentar la calificación final ahora o prefieres usar "Guardar Progreso" para continuar después?`,
        confirmText: "Asentar Calificación Oficial",
        isDanger: false,
        onConfirm: proceedWithFinalize
      });
    } else {
      proceedWithFinalize();
    }
  };

  const renderSessionRow = (sess, isPast = false) => {
    const displayPath = `/examinations/take/${sess.accessCode}`;
    const isCopied = copiedSessionId === (sess.id || sess._id);

    return (
      <tr
        key={sess.id || sess._id}
        className={`transition-colors group ${isPast ? 'hover:bg-slate-100/70 bg-slate-50/40 text-slate-700' : 'hover:bg-blue-50/40'}`}
      >
        <td className="py-4 px-5 align-middle">
          <div
            onClick={() => handleOpenInbox(sess)}
            className="space-y-1.5 max-w-xs sm:max-w-sm cursor-pointer group/title"
            title="Clic para abrir la bandeja y ver todas las calificaciones de esta convocatoria"
          >
            <div className="font-black text-sm sm:text-base text-gray-900 group-hover/title:text-[#2D2E83] group-hover/title:underline transition-colors flex items-center gap-1.5">
              <span>{sess.title}</span>
              <FileText className="w-3.5 h-3.5 text-blue-600 opacity-0 group-hover/title:opacity-100 transition-opacity shrink-0" />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-bold text-[11px] text-[#2D2E83] bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-md truncate max-w-[220px]" title={sess.writtenExamName}>
                {sess.writtenExamName}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-mono text-gray-500 select-all pt-0.5" onClick={(e) => e.stopPropagation()}>
              <ExternalLink className="w-3 h-3 text-gray-400 shrink-0" />
              <span className="truncate max-w-[200px]" title={displayPath}>{displayPath}</span>
            </div>
          </div>
        </td>

        {/* Col 2: Dojos Convocados */}
        <td className="py-4 px-4 align-middle">
          <div className="flex flex-wrap gap-1.5 items-center max-w-[220px]">
            {(sess.assignedDojos || []).length > 0 ? (
              (sess.assignedDojos || []).map((d, dIdx) => (
                <span
                  key={dIdx}
                  className="inline-flex items-center gap-1.5 px-2 py-1 bg-gray-100/90 text-gray-800 rounded-lg border border-gray-200 text-[11px]"
                  title={d.name}
                >
                  <img
                    src={d.logo || '/images/dojos/escudo.jpg'}
                    alt={`Escudo ${d.name}`}
                    className="w-3.5 h-3.5 rounded-full object-contain bg-white shrink-0 shadow-xs"
                    onError={(e) => { e.currentTarget.src = '/images/dojos/escudo.jpg'; }}
                  />
                  <span className="font-semibold truncate max-w-[120px]">{d.name}</span>
                </span>
              ))
            ) : (
              <span className="text-gray-400 text-[11px] italic">Sin dojos asignados</span>
            )}
          </div>
        </td>

        {/* Col 3: Configuración & Seguridad */}
        <td className="py-4 px-4 align-middle">
          <div className="flex flex-col gap-1.5 max-w-[210px]">
            {/* Seguridad */}
            {sess.securityMode === 'strict' && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#BE1622] bg-red-50 border border-red-200 px-2 py-0.5 rounded-md w-fit">
                <ShieldAlert className="w-3 h-3 text-[#BE1622] shrink-0" />
                Seguridad Estricta
              </span>
            )}
            {sess.securityMode === 'warnings' && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md w-fit">
                <Shield className="w-3 h-3 text-amber-700 shrink-0" />
                Seguridad: 3 Intentos
              </span>
            )}
            {(!sess.securityMode || sess.securityMode === 'audit') && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-gray-700 bg-gray-100 border border-gray-200 px-2 py-0.5 rounded-md w-fit">
                <Shield className="w-3 h-3 text-gray-500 shrink-0" />
                Seguridad: Auditoría
              </span>
            )}

            {/* Anti-Colusión */}
            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-purple-700 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded-md w-fit" title="Barajado individual de preguntas y opciones activo">
              <Shuffle className="w-3 h-3 text-purple-600 shrink-0" />
              Anti-Colusión Activo
            </span>

            {/* Límite de Tiempo */}
            {sess.timeLimitMinutes > 0 ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md w-fit">
                <Clock className="w-3 h-3 text-amber-600 shrink-0" />
                {sess.timeLimitMinutes} min límite
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] text-gray-600 bg-gray-100 border border-gray-200 px-2 py-0.5 rounded-md w-fit">
                <Clock className="w-3 h-3 text-gray-500 shrink-0" />
                Sin límite
              </span>
            )}
          </div>
        </td>

        {/* Col 4: Estado (Toggle Switch Abierta / Cerrada) */}
        <td className="py-4 px-4 align-middle text-center">
          <div className="inline-flex flex-col items-center justify-center gap-1.5">
            <button
              type="button"
              role="switch"
              aria-checked={sess.status === 'active'}
              onClick={(e) => handleToggleStatus(sess.id || sess._id, e)}
              disabled={togglingSessionId === (sess.id || sess._id)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-[#2D2E83] focus:ring-offset-1 select-none disabled:opacity-60 ${sess.status === 'active' ? 'bg-emerald-600' : 'bg-gray-300'
                }`}
              title={`Convocatoria ${sess.status === 'active' ? 'Abierta (Clic para cerrar)' : 'Cerrada (Clic para abrir)'}`}
            >
              <span
                className={`pointer-events-none flex items-center justify-center h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${sess.status === 'active' ? 'translate-x-5' : 'translate-x-0'
                  }`}
              >
                {togglingSessionId === (sess.id || sess._id) ? (
                  <Loader2 className="w-3 h-3 text-[#2D2E83] animate-spin" />
                ) : (
                  <span className={`w-1.5 h-1.5 rounded-full ${sess.status === 'active' ? 'bg-emerald-600' : 'bg-gray-400'}`} />
                )}
              </span>
            </button>

            <span className={`text-[10px] font-black uppercase tracking-wider font-mono px-2 py-0.5 rounded-md border shadow-2xs ${sess.status === 'active'
                ? 'text-emerald-800 bg-emerald-50 border-emerald-300'
                : 'text-gray-600 bg-gray-100 border-gray-200'
              }`}>
              {sess.status === 'active' ? 'Abierta' : 'Cerrada'}
            </span>
          </div>
        </td>

        {/* Col 5: Entregas y Resultados */}
        <td className="py-4 px-4 align-middle text-center">
          <button
            type="button"
            onClick={() => handleOpenInbox(sess)}
            className="inline-flex flex-col items-center gap-1 p-1.5 rounded-xl hover:bg-blue-50 transition-colors cursor-pointer group/inbox"
            title="Ver entregas y resultados completos de esta convocatoria"
          >
            <span className="px-2.5 py-1 rounded-lg bg-gray-100 group-hover/inbox:bg-blue-100 group-hover/inbox:text-[#2D2E83] border border-gray-200 group-hover/inbox:border-blue-300 text-gray-900 font-mono font-bold text-xs transition-colors">
              {sess.totalSubmissions || 0} entregas
            </span>
            {sess.pendingSubmissions > 0 ? (
              <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-700 text-[10px] font-bold">
                {sess.pendingSubmissions} por revisar
              </span>
            ) : (sess.gradedSubmissions || 0) > 0 ? (
              <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold font-mono">
                {sess.averagePercentage !== null && sess.averagePercentage !== undefined ? `Prom: ${sess.averagePercentage}%` : `${sess.gradedSubmissions} calif.`}
              </span>
            ) : (
              <span className="text-[10px] text-gray-400 font-mono group-hover/inbox:text-blue-600">
                Ver notas
              </span>
            )}
          </button>
        </td>

        {/* Col 6: Acciones */}
        <td className="py-4 px-5 align-middle text-right">
          <div className="flex items-center justify-end gap-1.5">
            {/* Ver Calificaciones / Bandeja */}
            <button
              onClick={() => handleOpenInbox(sess)}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-[#2D2E83] hover:bg-[#232468] text-white rounded-xl text-xs font-bold transition-all shadow-sm cursor-pointer shrink-0 active:scale-95"
              title="Abrir y revisar las calificaciones de este examen escrito"
            >
              <FileText className="w-3.5 h-3.5 text-amber-300" />
              <span>Ver Calificaciones</span>
            </button>

            {/* Copiar Link */}
            <button
              onClick={(e) => handleCopyLink(sess, e)}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${isCopied
                  ? 'bg-emerald-600 text-white shadow-md'
                  : 'bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-200'
                }`}
              title="Copiar enlace para los estudiantes"
            >
              {isCopied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-white" />
                  <span className="hidden lg:inline text-[11px]">¡Copiado!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-[#2D2E83]" />
                  <span className="hidden lg:inline text-[11px]">Link</span>
                </>
              )}
            </button>

            {/* Compartir WhatsApp */}
            <button
              onClick={(e) => handleShareWhatsApp(sess, e)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 active:scale-95 shadow-2xs"
              title="Compartir enlace oficial e instrucciones por WhatsApp"
            >
              <Share2 className="w-3.5 h-3.5 text-emerald-600" />
              <span className="hidden lg:inline text-[11px]">WhatsApp</span>
            </button>

            {/* Sala en Vivo */}
            <button
              onClick={() => handleOpenLiveModal(sess)}
              className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 rounded-xl text-xs font-bold transition-all shadow-sm cursor-pointer active:scale-95 shrink-0"
              title="Monitorear aspirantes rindiendo examen en tiempo real"
            >
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
              </span>
              <Radio className="w-3.5 h-3.5" />
              <span className="hidden xl:inline text-[11px]">En Vivo</span>
            </button>

            {/* Eliminar */}
            <button
              onClick={(e) => handleDeleteSession(sess.id || sess._id, e)}
              className="p-1.5 text-gray-400 hover:text-[#BE1622] hover:bg-red-50 rounded-xl transition-colors border border-transparent hover:border-red-200 cursor-pointer shrink-0"
              title="Eliminar convocatoria"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div className={`max-w-6xl mx-auto space-y-10 pt-2 pb-16 exam-text-scale-${adminFontScale}`}>

      {/* Barra Persistente de Resguardo Dexie / Estado de Red */}
      <div className={`rounded-2xl border px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs shadow-2xs ${
        !isOnline
          ? 'bg-rose-50 border-rose-200 text-rose-900'
          : outboxSummary.pendingCount > 0
          ? 'bg-amber-50 border-amber-200 text-amber-900'
          : 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
      }`}>
        <div className="flex items-center gap-2 flex-wrap">
          {!isOnline ? (
            <WifiOff className="w-4 h-4 text-rose-600 shrink-0" />
          ) : (
            <Database className="w-4 h-4 text-emerald-700 shrink-0" />
          )}
          <span className="font-bold">
            {!isOnline
              ? 'Modo Offline Activo (Dexie IndexedDB)'
              : outboxSummary.pendingCount > 0
              ? `${outboxSummary.pendingCount} calificación(es) guardada(s) en Dexie pendientes de subir`
              : 'Respaldo Dexie + MongoDB al día'}
          </span>
          {lastCacheUpdateAt && (
            <span className="text-[11px] opacity-75 font-mono hidden sm:inline">
              • Caché local activa
            </span>
          )}
          {outboxSummary.lastError && outboxSummary.pendingCount > 0 && (
            <span className="text-[11px] font-medium text-rose-700">
              ({outboxSummary.lastError})
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {outboxSummary.pendingCount > 0 && (
            <button
              type="button"
              onClick={handleForceFlushOutbox}
              disabled={isFlushingOutbox || !isOnline}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] transition-all cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${isFlushingOutbox ? 'animate-spin' : ''}`} />
              <span>{isFlushingOutbox ? 'Sincronizando...' : 'Sincronizar Ahora'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => downloadWrittenExamsBackupJson({ session: selectedSession, submissions })}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white hover:bg-gray-50 border border-gray-200 text-gray-700 font-bold text-[11px] transition-all cursor-pointer"
            title="Descargar copia de respaldo local en JSON"
          >
            <Download className="w-3 h-3" />
            <span className="hidden sm:inline">Respaldo JSON</span>
          </button>
        </div>
      </div>

      {/* Indicador de carga sutil */}
      {isLoading && (
        <div className="fixed bottom-6 right-6 z-50 bg-white/95 text-gray-900 text-xs font-semibold px-4 py-2.5 rounded-xl border border-gray-200 shadow-xl flex items-center gap-2 backdrop-blur-md">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2D2E83]" />
          <span>Sincronizando con base de datos...</span>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VISTA 1: LISTADO DE CONVOCATORIAS / SESIONES DE EXAMINACIÓN */}
      {/* ========================================================================= */}


      {activeView === 'sessions' && (
        <div className="space-y-6">
          {/* Breadcrumb Principal Estándar */}
          <div className="flex items-center justify-between gap-4 border-b border-gray-200/80 pb-3">
            <div className="flex items-center gap-2 text-xs font-bold text-gray-500">
              <Link href="/admin" className="text-[#2D2E83] hover:underline flex items-center gap-1.5 transition-colors">
                <ArrowLeft className="w-3.5 h-3.5" />
                Dashboard
              </Link>
              <span className="text-gray-400">/</span>
              <span className="text-[#BE1622] font-mono uppercase tracking-wider">Examinaciones</span>
            </div>
          </div>

          {/* Header Principal */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-6">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-red-50 border border-red-200 text-[#be1322] text-xs font-bold uppercase tracking-widest font-mono">
                <Layers className="w-3.5 h-3.5" />
                Panel de Examinaciones ISKF
              </div>
              <h1 className="text-2xl sm:text-3xl md:text-4xl font-black text-[#2D2E83] tracking-tight">
                Convocatorias de Examen
              </h1>
              <p className="text-gray-700 text-sm sm:text-base font-medium max-w-2xl leading-relaxed">
                Crea sesiones oficiales vinculando los Dojos convocados. Comparte el enlace directo con los alumnos y recibe sus respuestas en la bandeja para calificarlas.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {/* Control de Accesibilidad: Tamaño de Letra (A / A+ / A++) */}
              <div className="flex items-center bg-gray-100/90 border border-gray-300/80 rounded-xl p-0.5 text-xs font-bold shadow-2xs">
                <button
                  type="button"
                  onClick={() => handleAdminFontScaleChange('normal')}
                  className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer ${adminFontScale === 'normal'
                      ? 'bg-white text-[#2D2E83] shadow-xs font-black'
                      : 'text-gray-500 hover:text-gray-900'
                    }`}
                  title="Tamaño de letra Estándar (100%)"
                >
                  A
                </button>
                <button
                  type="button"
                  onClick={() => handleAdminFontScaleChange('large')}
                  className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer ${adminFontScale === 'large'
                      ? 'bg-white text-[#2D2E83] shadow-xs font-black'
                      : 'text-gray-500 hover:text-gray-900'
                    }`}
                  title="Tamaño de letra Grande (+12%)"
                >
                  A+
                </button>
                <button
                  type="button"
                  onClick={() => handleAdminFontScaleChange('xlarge')}
                  className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer ${adminFontScale === 'xlarge'
                      ? 'bg-white text-[#2D2E83] shadow-xs font-black'
                      : 'text-gray-500 hover:text-gray-900'
                    }`}
                  title="Tamaño de letra Extra Grande (+24%)"
                >
                  A++
                </button>
              </div>

              <button
                type="button"
                onClick={handleRefreshSessions}
                disabled={isRefreshing}
                className="flex items-center gap-1.5 px-3.5 py-3 rounded-2xl border border-gray-200 bg-white hover:bg-gray-50 text-[#2D2E83] text-xs font-bold transition-all shadow-xs cursor-pointer active:scale-95 disabled:opacity-50 shrink-0"
                title="Sincronizar convocatorias con la base de datos"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Refrescar</span>
              </button>

              <button
                onClick={handleOpenCreateModal}
                className="flex items-center justify-center gap-2 px-5 py-3 bg-gradient-to-r from-[#2D2E83] to-[#be1322] hover:from-[#232468] hover:to-[#9c0f1b] text-white rounded-2xl text-sm sm:text-base font-bold transition-all shadow-lg shadow-[#2D2E83]/20 active:scale-95 shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Nueva Convocatoria
              </button>
            </div>
          </div>

          {/* Banner de error recuperable al cargar convocatorias */}
          {sessionsError && (
            <div className="bg-amber-50 border border-amber-300 text-amber-950 px-4 py-3 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>{sessionsError}</span>
              </div>
              <button
                type="button"
                onClick={handleRefreshSessions}
                className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
              >
                Reintentar
              </button>
            </div>
          )}

          {/* Barra de Búsqueda, Ordenación y Filtros */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white/90 p-3 sm:p-4 rounded-2xl border border-gray-200 shadow-2xs">
            {/* Buscador reactivo (sin tildes, busca convocatoria, examen, dojo, código y nombre de estudiante) */}
            <div className="relative flex-1 min-w-[240px]">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={sessionSearchQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setSessionSearchQuery(val);
                  if (val.trim()) {
                    setIsCurrentSessionsExpanded(true);
                    setIsPastSessionsExpanded(true);
                  }
                }}
                placeholder="Buscar por convocatoria, examen, dojo, código o nombre de alumno..."
                className="w-full pl-9 pr-8 py-2 bg-gray-50 hover:bg-white focus:bg-white border border-gray-200 focus:border-[#2D2E83] rounded-xl text-xs font-medium text-gray-900 transition-all outline-hidden shadow-2xs"
              />
              {sessionSearchQuery && (
                <button
                  type="button"
                  onClick={() => setSessionSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 p-0.5 rounded-full cursor-pointer"
                  title="Limpiar búsqueda"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {/* Selector de Alcance / Encapsulado Histórico */}
              <div className="flex items-center gap-1.5 bg-gray-50 border border-gray-200 rounded-xl px-2.5 py-1.5 text-xs text-gray-700 shadow-2xs">
                <Filter className="w-3.5 h-3.5 text-[#2D2E83] shrink-0" />
                <span className="text-[11px] font-bold text-gray-500 hidden sm:inline">Mostrar:</span>
                <select
                  value={sessionScope}
                  onChange={(e) => setSessionScope(e.target.value)}
                  className="bg-transparent border-none text-xs font-bold text-gray-800 focus:outline-hidden cursor-pointer"
                >
                  <option value="all">Todas las creadas (Defecto)</option>
                  <option value="cycle">Ciclo actual (últimos 14 días)</option>
                  <option value="latest">Solo la más reciente</option>
                </select>
              </div>

              {/* Selector de Orden */}
              <div className="flex items-center gap-1.5 bg-gray-50 border border-gray-200 rounded-xl px-2.5 py-1.5 text-xs text-gray-700 shadow-2xs">
                <ArrowUpDown className="w-3.5 h-3.5 text-[#2D2E83] shrink-0" />
                <span className="text-[11px] font-bold text-gray-500 hidden sm:inline">Orden:</span>
                <select
                  value={sessionSortOrder}
                  onChange={(e) => setSessionSortOrder(e.target.value)}
                  className="bg-transparent border-none text-xs font-bold text-gray-800 focus:outline-hidden cursor-pointer"
                >
                  <option value="date-desc">Más recientes primero (Defecto)</option>
                  <option value="date-asc">Más antiguas primero</option>
                  <option value="alpha-asc">Nombre (A - Z)</option>
                  <option value="alpha-desc">Nombre (Z - A)</option>
                </select>
              </div>

              {/* Resumen de Conteo */}
              <div className="flex items-center gap-1.5 text-xs font-mono">
                <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold" title="Convocatorias activas">
                  🟢 {activeSessions.length} Activas
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 border border-slate-200 font-bold" title="Convocatorias cerradas">
                  ⚪ {pastSessions.length} Pasadas
                </span>
              </div>
            </div>
          </div>

          {/* Listado de Convocatorias Actuales (Nivel 1) */}
          {sessions.length === 0 ? (
            <div className="p-12 text-center border border-dashed border-gray-300 rounded-3xl bg-white/80 space-y-4 shadow-sm">
              <Award className="w-12 h-12 text-gray-400 mx-auto" />
              <div className="space-y-1">
                <h3 className="text-base font-bold text-gray-900">No hay convocatorias registradas</h3>
                <p className="text-gray-500 text-xs max-w-sm mx-auto">
                  Crea una examinación seleccionando qué Dojos calificarás y qué examen escrito deberán resolver los alumnos.
                </p>
              </div>
              <button
                onClick={handleOpenCreateModal}
                className="px-5 py-2.5 bg-gradient-to-r from-[#2D2E83] to-[#be1322] hover:from-[#232468] hover:to-[#9c0f1b] text-white rounded-xl text-xs font-bold transition-all shadow-md active:scale-95 cursor-pointer"
              >
                + Crear Primera Convocatoria
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Bloque 1: Convocatorias Actuales */}
              <div className="bg-white/95 border border-gray-200/90 rounded-3xl overflow-hidden shadow-sm backdrop-blur-md">
                <div
                  onClick={() => setIsCurrentSessionsExpanded(prev => !prev)}
                  className="px-5 py-3.5 border-b border-gray-100 bg-gradient-to-r from-blue-50/40 via-white to-gray-50/50 flex items-center justify-between gap-3 cursor-pointer select-none hover:bg-blue-50/60 transition-colors group"
                  title={isCurrentSessionsExpanded ? "Clic para colapsar esta sección" : "Clic para expandir esta sección"}
                >
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
                    <h3 className="text-sm font-black text-gray-900 uppercase tracking-wide group-hover:text-[#2D2E83] transition-colors">
                      Convocatorias Actuales en Curso ({activeSessions.length})
                    </h3>
                  </div>
                  <div className="flex items-center gap-3">
                    {sessionSearchQuery && (
                      <span className="text-xs text-gray-500 font-medium hidden sm:inline">
                        Filtrando por: &ldquo;{sessionSearchQuery}&rdquo;
                      </span>
                    )}
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold text-[#2D2E83] bg-white border border-blue-200 shadow-2xs hover:bg-blue-50 transition-colors cursor-pointer"
                    >
                      <span>{isCurrentSessionsExpanded ? 'Colapsar' : `Expandir (${activeSessions.length})`}</span>
                      <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${isCurrentSessionsExpanded ? 'rotate-180' : ''}`} />
                    </button>
                  </div>
                </div>

                {isCurrentSessionsExpanded && (
                  <>
                    {activeSessions.length > 0 ? (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-gray-200 bg-gray-50/90 text-[11px] uppercase tracking-wider font-mono text-gray-700">
                              <th className="py-4 px-5 font-bold">Convocatoria & Examen</th>
                              <th className="py-4 px-4 font-bold">Dojos Convocados</th>
                              <th className="py-4 px-4 font-bold">Configuración & Seguridad</th>
                              <th className="py-4 px-4 font-bold text-center">Estado</th>
                              <th className="py-4 px-4 font-bold text-center">Entregas</th>
                              <th className="py-4 px-5 font-bold text-right">Acciones</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100 text-xs text-gray-800">
                            {activeSessions.map((sess) => renderSessionRow(sess, false))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="p-8 text-center space-y-2">
                        <p className="text-sm font-bold text-gray-700">
                          {sessionSearchQuery
                            ? 'No se encontraron convocatorias actuales que coincidan con la búsqueda.'
                            : 'No hay convocatorias activas en este momento.'}
                        </p>
                        <p className="text-xs text-gray-500">
                          {pastSessions.length > 0
                            ? 'Las convocatorias cerradas están organizadas en el agrupador histórico inferior para no estorbar.'
                            : 'Puedes convocar a un nuevo examen con el botón superior.'}
                        </p>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Bloque 2: Agrupador / Wrap de Convocatorias Pasadas / Cerradas */}
              {pastSessions.length > 0 && (
                <div className="border border-slate-200/90 rounded-3xl bg-slate-50/70 overflow-hidden shadow-2xs transition-all">
                  <button
                    type="button"
                    onClick={() => setIsPastSessionsExpanded(prev => !prev)}
                    className="w-full px-5 py-4 flex items-center justify-between gap-4 bg-gradient-to-r from-slate-100/90 via-white to-slate-100/80 hover:bg-slate-100 text-left transition-all cursor-pointer group"
                    title={isPastSessionsExpanded ? 'Clic para contraer' : 'Clic para desplegar convocatorias pasadas'}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-2xl bg-slate-200/90 text-slate-700 flex items-center justify-center shrink-0 group-hover:bg-[#2D2E83] group-hover:text-white transition-colors shadow-2xs">
                        <Archive className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm sm:text-base font-bold text-slate-900 group-hover:text-[#2D2E83] transition-colors">
                            Convocatorias Pasadas / Cerradas
                          </h3>
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-slate-200 text-slate-700">
                            {pastSessions.length}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500">
                          {isPastSessionsExpanded
                            ? 'Clic para contraer y ocultar del flujo principal'
                            : 'Historial archivado de exámenes ya finalizados (agrupado para no estorbar)'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-bold text-[#2D2E83] group-hover:underline hidden sm:inline">
                        {isPastSessionsExpanded ? 'Ocultar pasadas' : `Ver pasadas (${pastSessions.length})`}
                      </span>
                      <div className={`p-1.5 rounded-xl text-slate-400 group-hover:text-[#2D2E83] transition-transform duration-200 ${isPastSessionsExpanded ? 'rotate-180' : ''}`}>
                        <ChevronDown className="w-5 h-5" />
                      </div>
                    </div>
                  </button>

                  {(isPastSessionsExpanded || Boolean(sessionSearchQuery.trim())) && (
                    <div className="border-t border-slate-200 bg-white animate-in fade-in duration-200">
                      <div className="overflow-x-auto opacity-95 hover:opacity-100 transition-opacity">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-gray-200 bg-gray-50/90 text-[11px] uppercase tracking-wider font-mono text-gray-600">
                              <th className="py-3.5 px-5 font-bold">Convocatoria & Examen</th>
                              <th className="py-3.5 px-4 font-bold">Dojos Convocados</th>
                              <th className="py-3.5 px-4 font-bold">Configuración & Seguridad</th>
                              <th className="py-3.5 px-4 font-bold text-center">Estado</th>
                              <th className="py-3.5 px-4 font-bold text-center">Entregas</th>
                              <th className="py-3.5 px-5 font-bold text-right">Acciones</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100 text-xs text-gray-800">
                            {pastSessions.map((sess) => renderSessionRow(sess, true))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Accesos a Módulos Base (Constructor y Técnico) */}
          <div className="pt-6 border-t border-gray-200/80 space-y-4">
            <h2 className="text-xs uppercase font-bold text-gray-500 tracking-wider">
              Módulos y Configuración de Evaluaciones
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <Link
                href="/admin/examinations/written"
                className="group bg-white/95 hover:bg-blue-50/40 border border-gray-200/90 hover:border-[#2D2E83]/40 rounded-2xl p-6 transition-all flex items-center justify-between shadow-sm"
              >
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-200 text-[#2D2E83] flex items-center justify-center group-hover:scale-105 transition-transform">
                    <FileText className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-gray-900 group-hover:text-[#2D2E83] transition-colors">
                      Banco de Exámenes Escritos
                    </h3>
                    <p className="text-xs text-gray-500 font-medium">
                      Confeccionar y editar preguntas teóricas, matrices de asociar e imágenes.
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-gray-400 group-hover:text-[#2D2E83] group-hover:translate-x-1 transition-all shrink-0" />
              </Link>

              <Link
                href="/admin/examinations/technical"
                className="group bg-white/95 hover:bg-amber-50/40 border border-gray-200/90 hover:border-amber-400/40 rounded-2xl p-6 transition-all flex items-center justify-between shadow-sm"
              >
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center group-hover:scale-105 transition-transform">
                    <Construction className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-gray-900 group-hover:text-amber-600 transition-colors">
                      Exámenes Técnicos en Tatami
                    </h3>
                    <p className="text-xs text-gray-500 font-medium">
                      Rúbricas de Kihon, Kata y Kumite ante el Tribunal Oficial (En Construcción).
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-gray-400 group-hover:text-amber-600 group-hover:translate-x-1 transition-all shrink-0" />
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VISTA 2: BANDEJA DE ENTREGAS Y RESULTADOS (POOL DE ALUMNOS) */}
      {/* ========================================================================= */}
      {activeView === 'inbox' && selectedSession && (
        <div className="space-y-6">
          {/* Header de la Bandeja */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
            <div className="space-y-1">
              <button
                onClick={() => {
                  setActiveView('sessions');
                  saveWrittenUiStateToDexie({ activeView: 'sessions', sessionId: null, submissionId: null });
                }}
                className="inline-flex items-center gap-1.5 text-xs text-gray-500 hover:text-[#2D2E83] font-bold transition-colors mb-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Volver a Convocatorias
              </button>
              <div className="flex items-center gap-3 flex-wrap">
                <h1 className="text-2xl font-black text-[#2D2E83] tracking-tight">
                  Resultados y Entregas: {selectedSession.title}
                </h1>
                <span className="px-3 py-0.5 rounded-full text-xs font-mono font-bold bg-blue-50 text-[#2D2E83] border border-blue-200">
                  {submissions.length} recibidas
                </span>
              </div>
              <p className="text-xs text-gray-600 font-medium">
                Examen base: <strong className="text-gray-900 font-bold">{selectedSession.writtenExamName}</strong>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {/* Control de Accesibilidad: Tamaño de Letra (A / A+ / A++) */}
              <div className="flex items-center bg-gray-100/90 border border-gray-300/80 rounded-xl p-0.5 text-xs font-bold shadow-2xs">
                <button
                  type="button"
                  onClick={() => handleAdminFontScaleChange('normal')}
                  className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer ${adminFontScale === 'normal'
                      ? 'bg-white text-[#2D2E83] shadow-xs font-black'
                      : 'text-gray-500 hover:text-gray-900'
                    }`}
                  title="Tamaño de letra Estándar (100%)"
                >
                  A
                </button>
                <button
                  type="button"
                  onClick={() => handleAdminFontScaleChange('large')}
                  className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer ${adminFontScale === 'large'
                      ? 'bg-white text-[#2D2E83] shadow-xs font-black'
                      : 'text-gray-500 hover:text-gray-900'
                    }`}
                  title="Tamaño de letra Grande (+12%)"
                >
                  A+
                </button>
                <button
                  type="button"
                  onClick={() => handleAdminFontScaleChange('xlarge')}
                  className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer ${adminFontScale === 'xlarge'
                      ? 'bg-white text-[#2D2E83] shadow-xs font-black'
                      : 'text-gray-500 hover:text-gray-900'
                    }`}
                  title="Tamaño de letra Extra Grande (+24%)"
                >
                  A++
                </button>
              </div>

              {submissions.length > 0 && (
                <button
                  type="button"
                  onClick={() => exportSessionResultsCsv({ session: selectedSession, submissions: filteredInboxSubmissions })}
                  className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-blue-50 text-[#2D2E83] border border-blue-200 rounded-xl text-xs sm:text-sm font-bold transition-colors cursor-pointer shadow-2xs"
                  title="Exportar resultados visibles a Excel / CSV"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Exportar CSV</span>
                </button>
              )}

              <button
                onClick={() => handleOpenLiveModal(selectedSession)}
                className="flex items-center gap-2 px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 rounded-xl text-xs sm:text-sm font-bold transition-colors cursor-pointer shadow-sm"
                title="Abrir sala de monitoreo en tiempo real"
              >
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                </span>
                <Radio className="w-3.5 h-3.5" />
                <span>Sala en Vivo</span>
              </button>

              <button
                onClick={() => handleOpenInbox(selectedSession, { keepFilters: true })}
                disabled={isLoading}
                className="flex items-center gap-1.5 px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-200 rounded-xl text-xs sm:text-sm font-bold transition-colors cursor-pointer shadow-sm disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                <span>Refrescar</span>
              </button>
            </div>
          </div>

          {/* Banner de error recuperable al cargar entregas */}
          {inboxError && (
            <div className="bg-amber-50 border border-amber-300 text-amber-950 px-4 py-3 rounded-2xl flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>{inboxError}</span>
              </div>
              <button
                type="button"
                onClick={() => handleOpenInbox(selectedSession, { keepFilters: true })}
                className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
              >
                Reintentar carga
              </button>
            </div>
          )}

          {/* Resumen Rápido de Resultados (KPIs) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="bg-white border border-gray-200 rounded-2xl p-3.5 shadow-2xs">
              <span className="text-[10px] font-black uppercase tracking-wider text-gray-500 block">Recibidas</span>
              <span className="text-2xl font-black text-gray-900 font-mono">{inboxStats.total}</span>
            </div>
            <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-3.5">
              <span className="text-[10px] font-black uppercase tracking-wider text-amber-800 block">Por Calificar</span>
              <span className="text-2xl font-black text-amber-800 font-mono">{inboxStats.pending + inboxStats.partial}</span>
            </div>
            <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-3.5">
              <span className="text-[10px] font-black uppercase tracking-wider text-[#2D2E83] block">Calificadas</span>
              <span className="text-2xl font-black text-[#2D2E83] font-mono">{inboxStats.graded}</span>
            </div>
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-3.5">
              <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 block">Aprobados</span>
              <span className="text-2xl font-black text-emerald-700 font-mono">{inboxStats.passed}</span>
            </div>
            <div className="bg-rose-50/70 border border-rose-200 rounded-2xl p-3.5">
              <span className="text-[10px] font-black uppercase tracking-wider text-rose-700 block">Reprobados</span>
              <span className="text-2xl font-black text-rose-700 font-mono">{inboxStats.failed}</span>
            </div>
            <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-3.5">
              <span className="text-[10px] font-black uppercase tracking-wider text-indigo-800 block">Promedio</span>
              <span className="text-2xl font-black text-indigo-900 font-mono">{inboxStats.avgPercentage}%</span>
            </div>
          </div>

          {/* Buscador y Filtros dentro de la Bandeja de Resultados */}
          <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 bg-white/95 p-3.5 rounded-2xl border border-gray-200 shadow-2xs">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={inboxSearchQuery}
                onChange={(e) => setInboxSearchQuery(e.target.value)}
                placeholder="Buscar aspirante por nombre, dojo, grado o comentario..."
                className="w-full pl-9 pr-8 py-2 bg-gray-50 hover:bg-white focus:bg-white border border-gray-200 focus:border-[#2D2E83] rounded-xl text-xs font-medium text-gray-900 transition-all outline-hidden"
              />
              {inboxSearchQuery && (
                <button
                  type="button"
                  onClick={() => setInboxSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 p-0.5 rounded-full cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={inboxStatusFilter}
                onChange={(e) => setInboxStatusFilter(e.target.value)}
                className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold text-gray-800 cursor-pointer"
              >
                <option value="all">Estado: Todos ({submissions.length})</option>
                <option value="pending">Por Calificar ({inboxStats.pending})</option>
                <option value="partially_graded">En Revisión ({inboxStats.partial})</option>
                <option value="graded">Calificados ({inboxStats.graded})</option>
                <option value="passed">Aprobados ({inboxStats.passed})</option>
                <option value="failed">Reprobados ({inboxStats.failed})</option>
                <option value="security">Con Alertas Seguridad ({inboxStats.securityAlerts})</option>
              </select>

              {inboxDojoOptions.length > 1 && (
                <select
                  value={inboxDojoFilter}
                  onChange={(e) => setInboxDojoFilter(e.target.value)}
                  className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold text-gray-800 cursor-pointer"
                >
                  <option value="all">Dojo: Todos</option>
                  {inboxDojoOptions.map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              )}

              <select
                value={inboxSortOrder}
                onChange={(e) => setInboxSortOrder(e.target.value)}
                className="px-3 py-2 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold text-gray-800 cursor-pointer"
              >
                <option value="date-desc">Orden: Más recientes</option>
                <option value="score-desc">Orden: Mayor nota (%)</option>
                <option value="score-asc">Orden: Menor nota (%)</option>
                <option value="name-asc">Orden: Nombre (A - Z)</option>
              </select>
            </div>
          </div>

          {/* Tabla de Entregas */}
          <div className="bg-white/95 border border-gray-200/90 rounded-3xl overflow-hidden shadow-sm backdrop-blur-md">
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="bg-gray-50/90 border-b border-gray-200 text-gray-800 font-extrabold uppercase tracking-wider text-xs sm:text-sm">
                    <th className="p-4">Aspirante</th>
                    <th className="p-4">Dojo</th>
                    <th className="p-4">Kyu / Grado</th>
                    <th className="p-4">Fecha de Envío</th>
                    <th className="p-4">Seguridad</th>
                    <th className="p-4">Estado / Calificación</th>
                    <th className="p-4 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-gray-800">
                  {filteredInboxSubmissions.map((sub) => {
                    const isGraded = sub.status === 'graded';

                    return (
                      <tr
                        key={sub.id || sub._id}
                        onClick={() => handleOpenGrading(sub)}
                        className="hover:bg-blue-50/60 transition-colors cursor-pointer group/row"
                        title="Clic para ver o calificar el examen de este aspirante"
                      >
                        <td className="p-4 font-black text-gray-900">
                          <div className="flex items-center gap-2 group-hover/row:text-[#2D2E83] group-hover/row:underline transition-colors">
                            <User className="w-3.5 h-3.5 text-[#2D2E83] shrink-0" />
                            <span>{sub.studentName}</span>
                          </div>
                          <div className="flex flex-wrap gap-1 mt-1">
                            {sub.isAutoSubmitted && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                <Clock className="w-2.5 h-2.5" />
                                Límite de tiempo
                              </span>
                            )}
                            {sub._hasPendingDexieDraft && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded">
                                <Database className="w-2.5 h-2.5" />
                                Pendiente en Dexie
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-4 text-gray-700 font-semibold">
                          {sub.studentDojo}
                        </td>
                        <td className="p-4 text-gray-500 font-medium">
                          {sub.studentRank || '—'}
                        </td>
                        <td className="p-4 text-gray-500 font-mono">
                          {sub.submittedAt ? formatDateTimeDDMMAAAA(sub.submittedAt) : '—'}
                        </td>
                        <td className="p-4">
                          {sub.closedBySecurity ? (
                            <span
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-red-50 text-[#BE1622] border border-red-200"
                              title={sub.securityReport || "Examen cerrado por seguridad"}
                            >
                              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                              <span>Anulado ({sub.securityViolationsCount || 1} salidas)</span>
                            </span>
                          ) : sub.securityViolationsCount > 0 ? (
                            <span
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200"
                              title={sub.securityReport || `${sub.securityViolationsCount} salidas registradas`}
                            >
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              <span>{sub.securityViolationsCount} {sub.securityViolationsCount === 1 ? 'salida' : 'salidas'}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-semibold">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              <span>Sin incidencias</span>
                            </span>
                          )}
                        </td>
                        <td className="p-4">
                          {isGraded ? (
                            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${
                              sub.passed
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-rose-50 text-rose-700 border-rose-200'
                            }`}>
                              <Check className="w-3 h-3" />
                              Nota: {sub.percentage}% ({sub.passed ? 'Aprobado' : 'Reprobado'})
                            </span>
                          ) : sub.status === 'partially_graded' ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                              <Save className="w-3 h-3" />
                              En Revisión ({sub.percentage}% • {sub.totalScore || 0}/{sub.maxPossibleScore || '?'} pts)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
                              <Clock className="w-3 h-3" />
                              Por Calificar (Auto: {sub.autoScore || 0} pt{sub.autoScore === 1 ? '' : 's'} • {sub.percentage || 0}%)
                            </span>
                          )}
                        </td>
                        <td className="p-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenGrading(sub);
                              }}
                              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all shadow-sm active:scale-95 cursor-pointer ${isGraded
                                  ? 'bg-gray-100 hover:bg-gray-200 text-gray-800 border border-gray-200'
                                  : sub.status === 'partially_graded'
                                    ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                                    : 'bg-[#2D2E83] hover:bg-[#232468] text-white'
                                }`}
                            >
                              {isGraded ? (
                                <>
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>Ver Calificación</span>
                                </>
                              ) : sub.status === 'partially_graded' ? (
                                <>
                                  <Save className="w-3.5 h-3.5" />
                                  <span>Continuar Calificando</span>
                                </>
                              ) : (
                                <>
                                  <FileText className="w-3.5 h-3.5" />
                                  <span>Revisar y Calificar</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => handleDeleteSubmission(sub.id || sub._id, sub.studentName, e)}
                              title="Eliminar entrega de examen"
                              className="p-1.5 text-gray-400 hover:text-[#BE1622] hover:bg-red-50 rounded-lg transition-colors border border-transparent hover:border-red-200 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {submissions.length === 0 && !isLoading && (
              <div className="p-12 text-center text-gray-500 space-y-2">
                <FileText className="w-8 h-8 mx-auto text-gray-400" />
                <p className="text-sm font-bold text-gray-700">Aún no se han recibido exámenes en esta bandeja.</p>
                <p className="text-xs text-gray-500">
                  Comparte el link con los estudiantes para que puedan resolver el cuestionario.
                </p>
              </div>
            )}

            {submissions.length > 0 && filteredInboxSubmissions.length === 0 && (
              <div className="p-10 text-center text-gray-500 space-y-2">
                <Search className="w-7 h-7 mx-auto text-gray-400" />
                <p className="text-sm font-bold text-gray-700">No hay resultados que coincidan con el filtro aplicado.</p>
                <button
                  type="button"
                  onClick={() => {
                    setInboxSearchQuery('');
                    setInboxStatusFilter('all');
                    setInboxDojoFilter('all');
                  }}
                  className="px-3.5 py-1.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-bold cursor-pointer"
                >
                  Limpiar filtros
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* VISTA 3: PANEL ENRIQUECIDO DE REVISIÓN Y CALIFICACIÓN DE EXAMEN */}
      {/* ========================================================================= */}
      {activeView === 'grading' && selectedSubmission && (() => {
        const totalQuestions = selectedSubmission.answers?.length || 0;
        const gradedQuestionsCount = answersGrading.filter(g => g.isGraded).length;
        const gradingProgressPct = totalQuestions > 0 ? Math.round((gradedQuestionsCount / totalQuestions) * 100) : 0;
        const totalAccumulatedScore = Math.round(answersGrading.reduce((acc, curr) => acc + (curr.earnedPoints || 0), 0) * 100) / 100;
        const maxPossibleScore = selectedSubmission.maxPossibleScore || selectedSubmission.answers?.reduce((acc, a) => acc + (a.maxPoints || 1), 0) || totalQuestions || 1;
        const calculatedPercentage = maxPossibleScore > 0 ? Math.min(100, Math.round((totalAccumulatedScore / maxPossibleScore) * 100)) : 0;

        const minPassingPercentage = Number(selectedSubmission.passingPercentage) > 0 ? Number(selectedSubmission.passingPercentage) : 70;
        const examWeightPercentage = Number(selectedSubmission.weightPercentage) > 0 ? Number(selectedSubmission.weightPercentage) : 15;
        const weightedScoreCalculated = Math.round((calculatedPercentage / 100) * examWeightPercentage * 100) / 100;
        const isExamApproved = calculatedPercentage >= minPassingPercentage;

        return (
          <form onSubmit={handleFinalizeGrade} className="space-y-6">
            {/* Header del Panel de Calificación con Métricas en Vivo y Acciones */}
            <div className="bg-white/95 border border-gray-200/90 rounded-3xl p-6 sm:p-7 shadow-sm space-y-5 backdrop-blur-md text-gray-900">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => setActiveView('inbox')}
                    className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-gray-500 hover:text-[#2D2E83] transition-colors mb-1 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Volver a Bandeja de Entregas
                  </button>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h1 className="text-2xl sm:text-3xl font-black text-[#2D2E83] tracking-tight">
                      Revisión de Examen: {selectedSubmission.studentName}
                    </h1>
                    {selectedSubmission.status === 'graded' ? (
                      <span className="inline-flex items-center gap-1 text-xs sm:text-sm font-bold bg-emerald-50 text-emerald-700 border border-emerald-300 px-3 py-1 rounded-full">
                        <Check className="w-3.5 h-3.5" /> Oficial Asentado
                      </span>
                    ) : selectedSubmission.status === 'partially_graded' ? (
                      <span className="inline-flex items-center gap-1 text-xs sm:text-sm font-bold bg-indigo-50 text-indigo-700 border border-indigo-300 px-3 py-1 rounded-full">
                        <Save className="w-3.5 h-3.5" /> Progreso Guardado (Borrador)
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-xs sm:text-sm font-bold bg-amber-50 text-amber-800 border border-amber-300 px-3 py-1 rounded-full">
                        <Clock className="w-3.5 h-3.5" /> Pendiente de Evaluación
                      </span>
                    )}
                  </div>
                  <p className="text-xs sm:text-sm text-gray-700 font-medium">
                    Dojo: <strong className="text-gray-900 font-bold">{selectedSubmission.studentDojo}</strong> • Grado/Kyu: <strong className="text-gray-900 font-bold">{selectedSubmission.studentRank || 'Aspirante'}</strong> • Entregado: {selectedSubmission.submittedAt ? formatDateTimeDDMMAAAA(selectedSubmission.submittedAt) : '—'}
                  </p>
                </div>

                {/* Botones Principales de Acción en la Cabecera */}
                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  {/* Control de Accesibilidad: Tamaño de Letra (A / A+ / A++) */}
                  <div className="flex items-center bg-gray-100/90 border border-gray-300/80 rounded-xl p-0.5 text-xs font-bold shadow-2xs">
                    <button
                      type="button"
                      onClick={() => handleAdminFontScaleChange('normal')}
                      className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer ${adminFontScale === 'normal'
                          ? 'bg-white text-[#2D2E83] shadow-xs font-black'
                          : 'text-gray-500 hover:text-gray-900'
                        }`}
                      title="Tamaño de letra Estándar (100%)"
                    >
                      A
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAdminFontScaleChange('large')}
                      className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer ${adminFontScale === 'large'
                          ? 'bg-white text-[#2D2E83] shadow-xs font-black'
                          : 'text-gray-500 hover:text-gray-900'
                        }`}
                      title="Tamaño de letra Grande (+12%)"
                    >
                      A+
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAdminFontScaleChange('xlarge')}
                      className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer ${adminFontScale === 'xlarge'
                          ? 'bg-white text-[#2D2E83] shadow-xs font-black'
                          : 'text-gray-500 hover:text-gray-900'
                        }`}
                      title="Tamaño de letra Extra Grande (+24%)"
                    >
                      A++
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveProgress}
                    disabled={isSavingProgress || isSavingGrade}
                    className="flex items-center gap-2 px-4 py-2.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-xs sm:text-sm font-bold transition-all shadow-sm active:scale-95 cursor-pointer disabled:opacity-50"
                    title="Guardar las notas asignadas hasta ahora para no perder tu trabajo y continuar después"
                  >
                    {isSavingProgress ? (
                      <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                    ) : (
                      <Save className="w-4 h-4 text-amber-600" />
                    )}
                    <span>{isSavingProgress ? 'Guardando...' : 'Guardar Progreso'}</span>
                  </button>

                  <button
                    type="submit"
                    disabled={isSavingGrade || isSavingProgress}
                    className="flex items-center gap-2 px-5 py-2.5 bg-[#2D2E83] hover:bg-[#232468] text-white rounded-xl text-xs sm:text-sm font-bold transition-all shadow-md shadow-[#2D2E83]/20 active:scale-95 cursor-pointer disabled:opacity-50"
                  >
                    {isSavingGrade ? (
                      <Loader2 className="w-4 h-4 animate-spin text-white" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    <span>{isSavingGrade ? 'Asentando...' : 'Asentar Calificación'}</span>
                  </button>
                </div>
              </div>

              {/* Barra de Progreso y Puntaje en Vivo con Ponderación */}
              <div className="bg-gray-50/90 border border-gray-200/80 rounded-2xl p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-center">
                {/* 1. Métricas de Preguntas Evaluadas */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs sm:text-sm font-bold">
                    <span className="text-gray-700">Progreso:</span>
                    <span className="font-black text-gray-900">{gradedQuestionsCount}/{totalQuestions} ({gradingProgressPct}%)</span>
                  </div>
                  <div className="w-full bg-gray-200 border border-gray-300 rounded-full h-3 overflow-hidden">
                    <div
                      className="bg-gradient-to-r from-[#2D2E83] via-indigo-600 to-emerald-600 h-full rounded-full transition-all duration-300"
                      style={{ width: `${gradingProgressPct}%` }}
                    />
                  </div>
                </div>

                {/* 2. Puntaje Bruto del Examen */}
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-white border border-gray-200 text-[#2D2E83] shadow-2xs shrink-0">
                    <Award className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="text-xs uppercase font-extrabold text-gray-600 block">Examen (100%)</span>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-2xl font-black text-[#2D2E83]">
                        {calculatedPercentage}%
                      </span>
                      <span className="text-xs sm:text-sm font-bold text-gray-700 font-mono">
                        ({totalAccumulatedScore}/{maxPossibleScore} pts)
                      </span>
                    </div>
                  </div>
                </div>

                {/* 3. Aporte Ponderado a la Nota Final */}
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-purple-50 border border-purple-200 text-purple-700 shadow-2xs shrink-0">
                    <span className="text-sm font-black font-mono">%</span>
                  </div>
                  <div>
                    <span className="text-xs uppercase font-extrabold text-purple-900 block">Aporte a Nota Final</span>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-2xl font-black text-purple-900">
                        +{weightedScoreCalculated}%
                      </span>
                      <span className="text-xs sm:text-sm font-bold text-purple-700 font-mono">
                        de {examWeightPercentage}%
                      </span>
                    </div>
                  </div>
                </div>

                {/* 4. Veredicto Calculado */}
                <div className="flex items-center justify-between sm:justify-end gap-3 border-t sm:border-t-0 pt-2 sm:pt-0">
                  <div className="text-left sm:text-right">
                    <span className="text-xs uppercase font-extrabold text-gray-600 block">Veredicto (Mín: {minPassingPercentage}%)</span>
                    <span className={`text-sm sm:text-base font-black ${isExamApproved ? 'text-emerald-700' : 'text-[#BE1622]'}`}>
                      {isExamApproved ? `Aprobado (≥ ${minPassingPercentage}%)` : `No Aprobado (< ${minPassingPercentage}%)`}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Banner de borrador restaurado desde Dexie */}
            {restoredDraftNotice && (
              <div className="bg-indigo-50 border border-indigo-300 text-indigo-950 px-5 py-3.5 rounded-2xl flex items-center justify-between gap-3 shadow-sm">
                <div className="flex items-center gap-3 text-xs sm:text-sm font-bold">
                  <Database className="w-5 h-5 text-indigo-600 shrink-0" />
                  <span>{restoredDraftNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setRestoredDraftNotice('')}
                  className="text-indigo-700 hover:text-indigo-900 p-1 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Banner de Confirmación al Guardar Progreso */}
            {saveSuccessMessage && (
              <div className="bg-emerald-50 border border-emerald-300 text-emerald-900 px-5 py-3.5 rounded-2xl flex items-center justify-between shadow-sm animate-in fade-in slide-in-from-top-2 duration-200">
                <div className="flex items-center gap-3 text-xs sm:text-sm font-bold">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  <span>{saveSuccessMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSaveSuccessMessage('')}
                  className="text-emerald-700 hover:text-emerald-900 p-1 rounded-lg transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Tarjeta de Auditoría de Seguridad e Integridad */}
            {(selectedSubmission.securityViolationsCount > 0 || selectedSubmission.closedBySecurity) ? (
              <div className={`border rounded-3xl p-5 shadow-sm space-y-2 ${selectedSubmission.closedBySecurity
                  ? 'bg-red-50 border-red-200 text-red-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}>
                <div className="flex items-center gap-2.5 font-black text-sm">
                  {selectedSubmission.closedBySecurity ? (
                    <ShieldAlert className="w-5 h-5 text-[#BE1622] shrink-0" />
                  ) : (
                    <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                  )}
                  <span>
                    {selectedSubmission.closedBySecurity
                      ? `Atención: Examen anulado y cerrado por infracción de seguridad (${selectedSubmission.securityViolationsCount} salidas registradas)`
                      : `Registro de Incidencias de Navegación: ${selectedSubmission.securityViolationsCount} ${selectedSubmission.securityViolationsCount === 1 ? 'salida detectada' : 'salidas detectadas'}`}
                  </span>
                </div>
                {selectedSubmission.securityReport && (
                  <p className="text-xs opacity-90 pl-7 font-mono font-medium">
                    {selectedSubmission.securityReport}
                  </p>
                )}
                <p className="text-[11px] text-gray-600 pl-7 font-medium">
                  {selectedSubmission.closedBySecurity
                    ? 'El examen fue concluido de manera forzada por el protocolo anti-trampa y el enlace del dispositivo quedó inhabilitado.'
                    : 'El estudiante alternó de ventana o pestaña durante la resolución del cuestionario oficial.'}
                </p>
              </div>
            ) : (
              <div className="bg-white/95 border border-gray-200/90 rounded-2xl px-5 py-3 text-xs text-gray-700 flex items-center justify-between shadow-xs">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span><strong className="font-bold text-gray-900">Auditoría de Integridad:</strong> Sin incidencias de cambio de ventana reportadas durante la prueba.</span>
                </div>
                <span className="text-[11px] font-mono font-bold text-gray-500">0 salidas de foco</span>
              </div>
            )}

            {/* Lista de Preguntas y Respuestas del Estudiante */}
            {isLoadingGradingDetail && (selectedSubmission.answers || []).length === 0 && (
              <div className="bg-white/95 border border-gray-200 rounded-3xl p-12 text-center space-y-3 shadow-sm">
                <Loader2 className="w-8 h-8 animate-spin text-[#2D2E83] mx-auto" />
                <p className="text-sm font-bold text-gray-800">Cargando respuestas completas del examen...</p>
                <p className="text-xs text-gray-500">Consultando entrega individual y guardando copia en Dexie.</p>
              </div>
            )}

            {gradingDetailError && (selectedSubmission.answers || []).length === 0 && (
              <div className="bg-amber-50 border border-amber-300 rounded-3xl p-8 text-center space-y-3">
                <AlertTriangle className="w-8 h-8 text-amber-600 mx-auto" />
                <p className="text-sm font-bold text-amber-950">{gradingDetailError}</p>
                <button
                  type="button"
                  onClick={() => handleOpenGrading(selectedSubmission)}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
                >
                  Reintentar carga del examen
                </button>
              </div>
            )}

            <div className="space-y-5">
              {(selectedSubmission.answers || []).map((ans, idx) => {
                const currentGrade = answersGrading.find(g => g.questionId === ans.questionId) || {};
                const isItemGraded = Boolean(currentGrade.isGraded);

                return (
                  <div
                    key={ans.questionId || idx}
                    className={`bg-white/95 border rounded-3xl p-6 space-y-4 shadow-sm transition-all text-gray-900 ${isItemGraded
                        ? 'border-gray-200/90'
                        : 'border-amber-400 ring-1 ring-amber-300'
                      }`}
                  >
                    {/* Encabezado de la Pregunta y Controles de Calificación */}
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-gray-200/80 pb-4">
                      <div className="flex items-start gap-3">
                        <span className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 text-[#2D2E83] text-sm sm:text-base font-black flex items-center justify-center shrink-0 mt-0.5 shadow-xs">
                          #{idx + 1}
                        </span>
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs sm:text-sm uppercase font-bold text-gray-800 font-mono tracking-wider px-2.5 py-1 rounded-md bg-gray-100 border border-gray-200">
                              {ans.questionType === 'single_choice' && 'Selección Única'}
                              {ans.questionType === 'short_answer' && 'Respuesta Breve'}
                              {ans.questionType === 'long_answer' && 'Desarrollo Escrito'}
                              {ans.questionType === 'matching' && 'Asociación de Términos'}
                            </span>

                            {isItemGraded ? (
                              <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
                                <Check className="w-3.5 h-3.5" /> Evaluada ({currentGrade.earnedPoints ?? 0} / {ans.maxPoints || 1} pts)
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1 rounded-full">
                                <Clock className="w-3.5 h-3.5" /> Pendiente de revisión ({ans.maxPoints || 1} pts)
                              </span>
                            )}
                          </div>
                          <p className="text-base sm:text-lg md:text-xl font-black text-gray-900 leading-snug pt-1">
                            {ans.questionText || `Pregunta #${idx + 1}`}
                          </p>
                        </div>
                      </div>

                      {/* Controles de Puntuación: Autocalificado para selección única; cajita de puntos para las demás */}
                      {ans.questionType === 'single_choice' ? (
                        <div className="flex items-center gap-2.5 self-end sm:self-auto shrink-0 bg-blue-50/90 border border-blue-200 px-4 py-2.5 rounded-2xl shadow-2xs">
                          <span className={`text-sm sm:text-base font-black ${currentGrade.earnedPoints === (ans.maxPoints || 1) ? 'text-emerald-700' : 'text-[#BE1622]'}`}>
                            {currentGrade.earnedPoints ?? (ans.isCorrect ? (ans.maxPoints || 1) : 0)} / {ans.maxPoints || 1} pts
                          </span>
                          <span className="text-xs uppercase font-bold text-[#2D2E83] bg-white border border-blue-200 px-2.5 py-1 rounded-md">
                            Autocalificado ({ans.maxPoints || 1} pt{(ans.maxPoints || 1) === 1 ? '' : 's'})
                          </span>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row items-end sm:items-center gap-2.5 self-end sm:self-auto shrink-0 bg-gray-50 border border-gray-200/90 p-2.5 rounded-2xl shadow-xs">
                          {/* Botones de puntaje rápido que suman exactamente lo definido en la creación */}
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleQuickPoints(ans.questionId, ans.maxPoints || 1)}
                              className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-black transition-all cursor-pointer flex items-center gap-1 ${currentGrade.earnedPoints === (ans.maxPoints || 1) && isItemGraded
                                  ? 'bg-emerald-600 text-white shadow-md ring-2 ring-emerald-400'
                                  : 'bg-white text-emerald-800 hover:bg-emerald-50 border border-emerald-300'
                                }`}
                              title={`Asignar puntaje completo de ${ans.maxPoints || 1} pt(s) definido en la creación`}
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Correcto (+{ans.maxPoints || 1} pts)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleQuickPoints(ans.questionId, Math.round(((ans.maxPoints || 1) / 2) * 10) / 10)}
                              className={`px-3 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${currentGrade.earnedPoints === Math.round(((ans.maxPoints || 1) / 2) * 10) / 10 && isItemGraded
                                  ? 'bg-amber-600 text-white shadow-md'
                                  : 'bg-white text-amber-800 hover:bg-amber-50 border border-amber-300'
                                }`}
                              title={`Asignar mitad de puntos (${Math.round(((ans.maxPoints || 1) / 2) * 10) / 10} pts)`}
                            >
                              <span>Medio (+{Math.round(((ans.maxPoints || 1) / 2) * 10) / 10})</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleQuickPoints(ans.questionId, 0)}
                              className={`px-3 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${currentGrade.earnedPoints === 0 && isItemGraded
                                  ? 'bg-[#BE1622] text-white shadow-md'
                                  : 'bg-white text-[#BE1622] hover:bg-red-50 border border-red-200'
                                }`}
                              title="Asignar 0 puntos (Incorrecto)"
                            >
                              <span>0 pts</span>
                            </button>
                          </div>

                          <div className="hidden sm:block h-6 w-[1px] bg-gray-300" />

                          {/* Cajita con los puntos obtenidos */}
                          <div className="flex items-center gap-1.5 bg-white border-2 border-[#2D2E83] px-3 py-1.5 rounded-xl shadow-xs ring-2 ring-[#2D2E83]/10">
                            <span className="text-xs font-bold text-gray-600 uppercase tracking-wider">
                              Puntos:
                            </span>
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              max={ans.maxPoints || 100}
                              value={currentGrade.earnedPoints ?? 0}
                              onChange={(e) => handlePointsChange(ans.questionId, e.target.value)}
                              className="w-14 text-center font-black text-gray-900 text-sm sm:text-base focus:outline-none"
                            />
                            <span className="text-xs sm:text-sm font-bold text-[#2D2E83] font-mono">/ {ans.maxPoints || 1}</span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Imagen de la Pregunta si está adjunta */}
                    {ans.imageUrl && (
                      <div className="relative inline-block group rounded-2xl overflow-hidden border border-gray-200 bg-gray-50 max-w-sm">
                        <img
                          src={ans.imageUrl}
                          alt={`Referencia gráfica pregunta ${idx + 1}`}
                          className="max-h-56 w-auto object-cover rounded-2xl cursor-pointer transition-transform group-hover:scale-105"
                          onClick={() => setLightboxImage(ans.imageUrl)}
                        />
                        <button
                          type="button"
                          onClick={() => setLightboxImage(ans.imageUrl)}
                          className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center gap-1.5 text-white text-xs sm:text-sm font-bold transition-opacity cursor-pointer backdrop-blur-[2px]"
                        >
                          <Maximize2 className="w-4 h-4" />
                          <span>Ampliar Imagen</span>
                        </button>
                      </div>
                    )}

                    {/* Detalle de Respuestas del Estudiante según Tipo */}

                    {/* TIPO 1: SELECCIÓN ÚNICA */}
                    {ans.questionType === 'single_choice' && (
                      <div className="space-y-3">
                        <span className="text-xs sm:text-sm font-bold text-gray-700 uppercase tracking-wider block">
                          Opciones de la pregunta y selección del alumno:
                        </span>

                        {ans.options && ans.options.length > 0 ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {ans.options.map((optText, optIdx) => {
                              const isStudentChoice = ans.selectedOptionIndex === optIdx;
                              const isOfficialCorrect = ans.correctOptionIndex === optIdx;
                              const letter = String.fromCharCode(65 + optIdx);

                              let cardClass = "bg-gray-50/80 border-gray-200 text-gray-900 font-medium";
                              let badge = null;

                              if (isStudentChoice) {
                                if (ans.isCorrect) {
                                  cardClass = "bg-emerald-50 border-emerald-500 text-emerald-950 font-bold ring-1 ring-emerald-400";
                                  badge = (
                                    <span className="inline-flex items-center gap-1 text-xs font-black text-emerald-800 bg-emerald-100 px-2.5 py-1 rounded-md">
                                      <Check className="w-3.5 h-3.5" /> Selección del Alumno (Correcta)
                                    </span>
                                  );
                                } else {
                                  cardClass = "bg-red-50 border-red-500 text-red-950 font-bold ring-1 ring-red-400";
                                  badge = (
                                    <span className="inline-flex items-center gap-1 text-xs font-black text-[#BE1622] bg-red-100 px-2.5 py-1 rounded-md">
                                      <X className="w-3.5 h-3.5" /> Selección del Alumno (Incorrecta)
                                    </span>
                                  );
                                }
                              } else if (isOfficialCorrect) {
                                cardClass = "bg-emerald-50/50 border-emerald-400 text-emerald-900 border-dashed font-semibold";
                                badge = (
                                  <span className="inline-flex items-center gap-1 text-xs font-black text-emerald-800 bg-emerald-100 px-2.5 py-1 rounded-md">
                                    <Check className="w-3.5 h-3.5" /> Opción Correcta Oficial
                                  </span>
                                );
                              }

                              return (
                                <div key={optIdx} className={`p-4 rounded-2xl border flex flex-col justify-between gap-3 transition-all ${cardClass}`}>
                                  <div className="flex items-start gap-3">
                                    <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-white text-xs sm:text-sm font-mono font-bold flex items-center justify-center shrink-0 border border-gray-200 text-gray-800 shadow-xs">
                                      {letter}
                                    </span>
                                    <span className="text-sm sm:text-base font-bold leading-relaxed">
                                      {optText}
                                    </span>
                                  </div>
                                  {badge && <div className="pt-0.5">{badge}</div>}
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="bg-gray-50 border border-gray-200 rounded-2xl p-4 text-sm space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-gray-700 font-medium">Opción elegida por el alumno:</span>
                              <span className="font-bold text-gray-900">
                                {ans.selectedOptionIndex !== null && ans.selectedOptionIndex !== undefined ? `Opción ${String.fromCharCode(65 + ans.selectedOptionIndex)}` : 'Sin responder'}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              {ans.isCorrect ? (
                                <span className="text-emerald-700 flex items-center gap-1 font-bold">
                                  <Check className="w-4 h-4" />
                                  Respuesta acertada (+1 pt autocalificado)
                                </span>
                              ) : (
                                <span className="text-[#BE1622] flex items-center gap-1 font-bold">
                                  <X className="w-4 h-4" />
                                  Respuesta errónea (0 pts)
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* TIPO 2 Y 3: RESPUESTA ESCRITA (BREVE O DESARROLLO) */}
                    {(ans.questionType === 'short_answer' || ans.questionType === 'long_answer') && (
                      <div className="space-y-3.5">
                        <div className="bg-gray-50/90 border border-gray-200 rounded-2xl p-4 sm:p-5 shadow-inner">
                          <div className="flex items-center justify-between pb-2 border-b border-gray-200 mb-2.5">
                            <span className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-gray-800">
                              Respuesta redactada por el alumno:
                            </span>
                            <span className="text-xs text-gray-600 font-mono font-medium">
                              {ans.writtenAnswer ? `${ans.writtenAnswer.length} caracteres` : 'Sin respuesta'}
                            </span>
                          </div>
                          {ans.writtenAnswer ? (
                            <p className="text-gray-900 text-base sm:text-lg whitespace-pre-wrap leading-relaxed font-sans font-semibold selection:bg-blue-100">
                              {ans.writtenAnswer}
                            </p>
                          ) : (
                            <p className="text-gray-500 italic text-sm">
                              (El estudiante dejó esta respuesta en blanco)
                            </p>
                          )}
                        </div>

                        {/* Campo de Observaciones del Sensei para esta respuesta */}
                        <div className="space-y-1.5">
                          <label className="text-xs sm:text-sm font-extrabold text-gray-800 uppercase tracking-wider block">
                            Observación técnica del Sensei para esta respuesta (opcional):
                          </label>
                          <input
                            type="text"
                            placeholder="• Comentario sobre terminología, kata, concepto filosófico..."
                            value={currentGrade.senseiComments || ''}
                            onChange={(e) => {
                              handleBulletInputChange(e, currentGrade.senseiComments || '', (val) => {
                                handleCommentsChange(ans.questionId, val);
                              });
                            }}
                            className="w-full px-4 py-3 bg-white border border-gray-300 rounded-xl text-sm sm:text-base text-gray-900 placeholder-gray-400 font-medium focus:outline-none focus:border-[#2D2E83] focus:ring-2 focus:ring-[#2D2E83]/20 transition-colors"
                          />
                        </div>
                      </div>
                    )}

                    {/* TIPO 4: ASOCIACIÓN DE TÉRMINOS */}
                    {ans.questionType === 'matching' && (
                      <div className="bg-gray-50/80 border border-gray-200 rounded-2xl p-4 sm:p-5 space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-2 border-b border-gray-200 gap-2">
                          <div>
                            <span className="text-sm sm:text-base font-black text-gray-900 block">
                              Matriz de Relación / Asociación de Términos
                            </span>
                            <span className="text-xs sm:text-sm text-gray-600 font-medium">
                              Revisa las elecciones del estudiante frente a la clave oficial para asignar la nota correspondiente.
                            </span>
                          </div>
                          <span className="text-xs sm:text-sm font-bold text-[#2D2E83] bg-white border border-blue-200 px-3.5 py-1.5 rounded-xl shadow-2xs self-start sm:self-auto">
                            Valor: {ans.maxPoints || 1} pt{(ans.maxPoints || 1) === 1 ? '' : 's'}
                          </span>
                        </div>

                        {ans.leftTerms && ans.leftTerms.length > 0 ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                            {ans.leftTerms.map((lt, lIdx) => {
                              const studentMatch = (ans.matchingMatches || []).find(m => m.leftIndex === lIdx);
                              const studentMatchIdx = studentMatch ? studentMatch.rightIndex : (ans.selectedMatches ? ans.selectedMatches[lIdx] : null);
                              const correctMatch = (ans.correctMatches || []).find(m => m.leftIndex === lIdx);
                              const correctMatchIdx = correctMatch ? correctMatch.rightIndex : (ans.correctMatches && typeof ans.correctMatches[lIdx] === 'number' ? ans.correctMatches[lIdx] : null);
                              const studentMatchText = studentMatchIdx !== null && studentMatchIdx !== undefined && ans.topTerms ? ans.topTerms[studentMatchIdx] : 'Sin asociar';
                              const correctMatchText = correctMatchIdx !== null && correctMatchIdx !== undefined && ans.topTerms ? ans.topTerms[correctMatchIdx] : '—';
                              const isMatchCorrect = studentMatchIdx !== null && correctMatchIdx !== null && studentMatchIdx === correctMatchIdx;

                              return (
                                <div key={lIdx} className={`border p-3.5 rounded-xl space-y-2 shadow-2xs ${isMatchCorrect ? 'bg-emerald-50/70 border-emerald-300 ring-1 ring-emerald-400/20' : 'bg-white border-gray-200'}`}>
                                  <div className="font-bold text-gray-900 text-sm sm:text-base">{lt}</div>
                                  <div className="text-xs sm:text-sm flex items-center justify-between gap-2">
                                    <span className="text-gray-800 font-medium truncate">
                                      Alumno: <strong className={isMatchCorrect ? 'text-emerald-700 font-bold' : 'text-[#BE1622] font-bold'}>{studentMatchText}</strong>
                                    </span>
                                    {!isMatchCorrect && (
                                      <span className="text-gray-600 text-xs shrink-0 font-medium">Clave: {correctMatchText}</span>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="text-gray-500 text-xs sm:text-sm">
                            Sin términos configurados en esta pregunta.
                          </p>
                        )}

                        {/* Campo de Observaciones del Sensei para esta respuesta */}
                        <div className="space-y-1.5 pt-2 border-t border-gray-200/80">
                          <label className="text-xs sm:text-sm font-extrabold text-gray-800 uppercase tracking-wider block">
                            Observación técnica del Sensei para esta respuesta (opcional):
                          </label>
                          <input
                            type="text"
                            placeholder="• Comentario sobre la asociación o términos del alumno..."
                            value={currentGrade.senseiComments || ''}
                            onChange={(e) => {
                              handleBulletInputChange(e, currentGrade.senseiComments || '', (val) => {
                                handleCommentsChange(ans.questionId, val);
                              });
                            }}
                            className="w-full px-4 py-3 bg-white border border-gray-300 rounded-xl text-sm sm:text-base text-gray-900 placeholder-gray-400 font-medium focus:outline-none focus:border-[#2D2E83] focus:ring-2 focus:ring-[#2D2E83]/20 transition-colors"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Veredicto y Feedback General del Tribunal Examinador */}
            <div className="bg-white/95 border border-gray-200/90 rounded-3xl p-6 sm:p-8 space-y-6 shadow-sm text-gray-900">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-gray-200/80 pb-4">
                <div className="space-y-1">
                  <h3 className="text-lg sm:text-xl font-black text-gray-900">
                    Veredicto del Tribunal Examinador
                  </h3>
                  <p className="text-xs sm:text-sm text-gray-600 font-medium">
                    Define la resolución oficial del examen y agrega devoluciones para el expediente del alumno.
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs sm:text-sm text-gray-700 font-black">Calificación Oficial:</span>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl sm:text-3xl font-black text-[#2D2E83]">
                      {calculatedPercentage}%
                    </span>
                    <span className="text-xs sm:text-sm font-bold text-gray-600 font-mono">
                      ({totalAccumulatedScore} de {maxPossibleScore} pts)
                    </span>
                  </div>
                </div>
              </div>

              {/* DESGLOSE OFICIAL DE RENDIMIENTO Y APORTE A LA NOTA FINAL (15%) */}
              <div className="bg-gradient-to-br from-gray-50 via-white to-blue-50/30 border-2 border-[#2D2E83]/30 rounded-2xl p-5 sm:p-6 space-y-5 shadow-sm">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-200/80 pb-3">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-[#2D2E83] text-white flex items-center justify-center font-black shadow-xs text-sm">
                      %
                    </div>
                    <div>
                      <h4 className="text-sm sm:text-base font-black text-gray-900 uppercase tracking-wide">
                        Desglose Oficial de Calificación y Aporte a la Nota Final
                      </h4>
                      <p className="text-xs sm:text-sm text-gray-600 font-medium">
                        Cálculo del rendimiento teórico y aporte neto al 100% de la nota de graduación del aspirante.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs sm:text-sm font-bold text-gray-700">Ponderación Examen:</span>
                    <span className="text-xs sm:text-sm font-black px-3 py-1.5 rounded-xl bg-purple-100 text-purple-900 font-mono border border-purple-200">
                      {examWeightPercentage}% de la Nota Total
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Tarjeta 1: Puntos Brutos */}
                  <div className="bg-white border border-gray-200 rounded-2xl p-4 space-y-1.5 shadow-2xs">
                    <span className="text-xs sm:text-sm font-black text-gray-700 uppercase tracking-wider block">
                      1. Puntos Brutos Obtenidos
                    </span>
                    <div className="flex items-baseline gap-2">
                      <span className="text-2xl sm:text-3xl font-black text-gray-900">
                        {totalAccumulatedScore}
                      </span>
                      <span className="text-xs sm:text-sm font-bold text-gray-600 font-mono">
                        de {maxPossibleScore} pts posibles
                      </span>
                    </div>
                    <p className="text-xs text-gray-600 font-medium leading-relaxed">
                      Suma de respuestas de selección, asocies y desarrollo.
                    </p>
                  </div>

                  {/* Tarjeta 2: Porcentaje de Aciertos vs Mínimo de Aprobación */}
                  <div className={`border rounded-2xl p-4 space-y-1.5 shadow-2xs ${isExamApproved ? 'bg-emerald-50/50 border-emerald-200' : 'bg-red-50/50 border-red-200'}`}>
                    <div className="flex items-center justify-between">
                      <span className="text-xs sm:text-sm font-black text-gray-800 uppercase tracking-wider block">
                        2. Nota de la Prueba Teórica
                      </span>
                      <span className={`text-xs font-black px-2.5 py-1 rounded-full border ${isExamApproved ? 'bg-emerald-100 text-emerald-800 border-emerald-300' : 'bg-red-100 text-red-800 border-red-300'}`}>
                        {isExamApproved ? 'Aprobado' : 'Reprobado'}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className={`text-2xl sm:text-3xl font-black ${isExamApproved ? 'text-emerald-700' : 'text-[#BE1622]'}`}>
                        {calculatedPercentage}%
                      </span>
                      <span className="text-xs sm:text-sm font-bold text-gray-700 font-mono">
                        (Mínimo: {minPassingPercentage}%)
                      </span>
                    </div>
                    <p className="text-xs text-gray-700 font-medium leading-relaxed">
                      {isExamApproved
                        ? `Supera el mínimo requerido del ${minPassingPercentage}% para aprobar.`
                        : `Por debajo del porcentaje mínimo del ${minPassingPercentage}%.`}
                    </p>
                  </div>

                  {/* Tarjeta 3: Aporte Ponderado a la Nota Final */}
                  <div className="bg-purple-50/50 border border-purple-200 rounded-2xl p-4 space-y-1.5 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <span className="text-xs sm:text-sm font-black text-purple-950 uppercase tracking-wider block">
                        3. Aporte a la Nota del Alumno
                      </span>
                      <span className="text-xs font-black px-2.5 py-1 rounded-full bg-purple-100 text-purple-800 border border-purple-300">
                        {examWeightPercentage}% Máx
                      </span>
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-2xl sm:text-3xl font-black text-purple-900">
                        +{weightedScoreCalculated}%
                      </span>
                      <span className="text-xs sm:text-sm font-bold text-purple-800 font-mono">
                        de {examWeightPercentage}%
                      </span>
                    </div>
                    <p className="text-xs text-purple-900 font-medium leading-relaxed">
                      {calculatedPercentage === 100
                        ? `Al tener el 100% de la prueba, obtiene los ${examWeightPercentage}% completos.`
                        : `Equivale a ${calculatedPercentage}% de los ${examWeightPercentage}% asignados a este examen.`}
                    </p>
                  </div>
                </div>

                {/* Barra visual de aporte ponderado */}
                <div className="bg-white p-4 rounded-2xl border border-gray-200/90 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs sm:text-sm font-black text-gray-800">
                    <span className="flex items-center gap-1.5">
                      <span>Progreso de puntos ganados para la nota global de pase de grado:</span>
                    </span>
                    <span className="text-purple-900 font-black font-mono">
                      +{weightedScoreCalculated}% de {examWeightPercentage}.00% ({Math.round((weightedScoreCalculated / (examWeightPercentage || 15)) * 100)}% de efectividad)
                    </span>
                  </div>
                  <div className="w-full bg-gray-100 rounded-full h-3.5 border border-gray-200 overflow-hidden flex">
                    <div
                      className="bg-gradient-to-r from-[#2D2E83] to-purple-600 h-full rounded-full transition-all duration-300 shadow-sm"
                      style={{ width: `${Math.min(100, Math.max(0, (weightedScoreCalculated / (examWeightPercentage || 15)) * 100))}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <span className="text-xs sm:text-sm font-black text-gray-800 uppercase tracking-wider">Resolución Oficial:</span>
                <button
                  type="button"
                  onClick={() => handlePassedStatusChange(true)}
                  className={`px-6 py-3 rounded-2xl text-xs sm:text-sm font-black transition-all cursor-pointer ${passedStatus
                      ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/20 ring-2 ring-emerald-400'
                      : 'bg-gray-100 text-gray-700 border border-gray-200 hover:bg-gray-200'
                    }`}
                >
                  ✓ Aprobado (Pase de Grado)
                </button>
                <button
                  type="button"
                  onClick={() => handlePassedStatusChange(false)}
                  className={`px-6 py-3 rounded-2xl text-xs sm:text-sm font-black transition-all cursor-pointer ${!passedStatus
                      ? 'bg-[#BE1622] text-white shadow-lg shadow-red-600/20 ring-2 ring-red-400'
                      : 'bg-gray-100 text-gray-700 border border-gray-200 hover:bg-gray-200'
                    }`}
                >
                  ✗ No Aprobado (Reprobado)
                </button>
              </div>

              <div className="space-y-2">
                <label className="block text-xs sm:text-sm uppercase font-extrabold text-gray-800 tracking-wider">
                  Devolución General del Tribunal para el Aspirante
                </label>
                <textarea
                  rows={4}
                  placeholder="• Escribe comentarios generales sobre solidez técnica, terminología, disciplina o recomendaciones para su siguiente grado..."
                  value={senseiFeedback || ''}
                  onChange={(e) => handleBulletInputChange(e, senseiFeedback || '', handleFeedbackChange)}
                  onKeyDown={(e) => handleBulletKeyDown(e, senseiFeedback || '', handleFeedbackChange)}
                  className="w-full px-4 py-3 bg-white border border-gray-300 rounded-2xl text-sm sm:text-base text-gray-900 placeholder:text-gray-400 font-medium leading-relaxed focus:outline-none focus:border-[#2D2E83] focus:ring-2 focus:ring-[#2D2E83]/20 resize-none transition-colors"
                />
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 border-t border-gray-200/80">
                <button
                  type="button"
                  onClick={(e) => handleDeleteSubmission(selectedSubmission.id || selectedSubmission._id, selectedSubmission.studentName, e)}
                  className="flex items-center gap-2 px-4 py-3 text-gray-600 hover:text-[#BE1622] hover:bg-red-50 rounded-2xl text-xs sm:text-sm font-bold transition-colors border border-transparent hover:border-red-200 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Eliminar esta Entrega</span>
                </button>

                <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
                  <button
                    type="button"
                    onClick={() => setActiveView('inbox')}
                    className="px-5 py-3 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-2xl text-xs sm:text-sm font-bold transition-colors cursor-pointer"
                  >
                    Cancelar
                  </button>

                  <button
                    type="button"
                    onClick={handleSaveProgress}
                    disabled={isSavingProgress || isSavingGrade}
                    className="flex items-center gap-2 px-5 py-3 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-2xl text-xs sm:text-sm font-black transition-all shadow-sm active:scale-95 cursor-pointer disabled:opacity-50"
                    title="Guarda las notas en la base de datos sin cerrar el panel"
                  >
                    {isSavingProgress ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    <span>{isSavingProgress ? 'Guardando...' : 'Guardar Progreso'}</span>
                  </button>

                  <button
                    type="submit"
                    disabled={isSavingGrade || isSavingProgress}
                    className="flex items-center gap-2 px-7 py-3 bg-gradient-to-r from-[#2D2E83] to-[#be1322] hover:from-[#232468] hover:to-[#9c0f1b] text-white rounded-2xl text-sm sm:text-base font-black transition-all shadow-md active:scale-95 cursor-pointer disabled:opacity-50"
                  >
                    {isSavingGrade ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                    <span>{isSavingGrade ? 'Asentando...' : 'Finalizar y Asentar Calificación'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Modal Lightbox para Ampliar Imágenes de Preguntas */}
            {lightboxImage && (
              <div
                className="fixed inset-0 z-[600] bg-black/90 backdrop-blur-md flex items-center justify-center p-4 cursor-pointer animate-in fade-in duration-200"
                onClick={() => setLightboxImage(null)}
              >
                <div className="relative max-w-4xl max-h-[90vh] flex flex-col items-center" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => setLightboxImage(null)}
                    className="absolute -top-12 right-0 p-2 text-white/80 hover:text-white bg-neutral-800/80 hover:bg-neutral-700 rounded-full transition-colors cursor-pointer"
                  >
                    <X className="w-6 h-6" />
                  </button>
                  <img
                    src={lightboxImage}
                    alt="Ampliación de imagen de examen"
                    className="max-w-full max-h-[85vh] object-contain rounded-2xl shadow-2xl border border-neutral-700"
                  />
                </div>
              </div>
            )}
          </form>
        );
      })()}

      {/* ========================================================================= */}
      {/* MODAL: CREAR NUEVA CONVOCATORIA (EXAMINACIÓN) */}
      {/* ========================================================================= */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-[500] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6 md:p-8 overflow-y-auto">
          <div className="relative overflow-hidden bg-white/95 backdrop-blur-2xl border border-gray-200/90 rounded-3xl max-w-xl w-full max-h-[85vh] flex flex-col shadow-[0_25px_70px_rgba(0,0,0,0.3)] my-auto animate-in fade-in zoom-in-95 duration-200 text-gray-900">
            {/* Marca de agua / fondo sutil ISKF con el fondo oficial */}
            <div className="absolute inset-0 z-0 pointer-events-none select-none opacity-[0.08] overflow-hidden">
              <img
                src={fondoInicioNuevo?.src || fondoInicioNuevo}
                alt="ISKF Background"
                className="w-full h-full object-cover object-center"
              />
            </div>

            {/* Cabecera Fija del Modal (Nunca se corta arriba) */}
            <div className="relative z-10 flex justify-between items-center border-b border-gray-200/80 px-6 sm:px-8 py-4 shrink-0 bg-white/85 backdrop-blur-md">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-white border border-gray-200 p-1 flex items-center justify-center shrink-0 shadow-sm overflow-hidden">
                  <img
                    src="/images/dojos/escudo.jpg"
                    alt="ISKF"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] uppercase font-mono tracking-widest text-[#be1322] font-bold">
                      ISKF Karate Do • Gestión Oficial
                    </span>
                  </div>
                  <h3 className="text-lg sm:text-xl font-black text-[#2D2E83] tracking-tight truncate">
                    Nueva Convocatoria de Examinación
                  </h3>
                  <p className="text-xs text-gray-500 font-medium truncate">
                    Configura el examen teórico y selecciona los Dojos convocados.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsCreateModalOpen(false)}
                className="p-2 text-gray-400 hover:text-gray-700 rounded-xl hover:bg-gray-100 transition-colors cursor-pointer shrink-0 ml-2"
                title="Cerrar ventana"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSession} className="relative z-10 flex flex-col flex-1 min-h-0">
              {/* Cuerpo del Formulario con scroll independiente y espaciado perfecto */}
              <div className="overflow-y-auto px-6 sm:px-8 py-5 space-y-5 flex-1">
                {/* Título */}
                <div className="space-y-1.5">
                  <label className="block text-xs uppercase font-bold text-gray-700 tracking-wider">
                    Nombre de la Convocatoria *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ej: I Convocatoria Nacional de Pases de Grado 2026"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-xl text-sm text-gray-900 focus:outline-none focus:border-[#2D2E83] focus:ring-2 focus:ring-[#2D2E83]/20 shadow-sm transition-all placeholder:text-gray-400 font-medium"
                  />
                </div>

                {/* Examen Escrito Base */}
                <div className="space-y-1.5">
                  <label className="block text-xs uppercase font-bold text-gray-700 tracking-wider">
                    Examen Escrito Base (Cuestionario a aplicar) *
                  </label>
                  <select
                    required
                    value={newWrittenExamId}
                    onChange={(e) => setNewWrittenExamId(e.target.value)}
                    className="w-full px-4 py-2.5 bg-white border border-gray-300 rounded-xl text-sm text-gray-900 focus:outline-none focus:border-[#2D2E83] focus:ring-2 focus:ring-[#2D2E83]/20 shadow-sm transition-all cursor-pointer font-medium"
                  >
                    {writtenExams.map((ex) => (
                      <option key={ex.id || ex._id} value={ex.id || ex._id}>
                        {ex.name}{ex.targetRanks ? ` • ${ex.targetRanks}` : ''} ({ex.questions ? ex.questions.length : 0} preguntas)
                      </option>
                    ))}
                  </select>
                </div>

                {/* Dojos a Calificar (Desde Base de Datos) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs uppercase font-bold text-gray-700 tracking-wider">
                      Dojos Convocados a Calificar * ({selectedDojoIds.length} seleccionados)
                    </label>
                    <button
                      type="button"
                      onClick={handleToggleSelectAllDojos}
                      className="text-xs text-[#2D2E83] hover:text-[#be1322] font-bold transition-colors cursor-pointer"
                    >
                      {selectedDojoIds.length === dojos.length ? 'Desmarcar todos' : 'Seleccionar todos'}
                    </button>
                  </div>

                  <div className="max-h-60 overflow-y-auto border border-gray-200/90 rounded-2xl p-2.5 bg-gray-50/80 space-y-1.5 shadow-inner">
                    {dojos.map((dojo) => {
                      const dojoId = dojo.id || dojo._id;
                      const isChecked = selectedDojoIds.includes(dojoId);

                      return (
                        <label
                          key={dojoId}
                          className={`flex items-center gap-3 p-2.5 rounded-xl cursor-pointer transition-all ${isChecked
                              ? 'bg-blue-50/90 border border-[#2D2E83]/40 shadow-sm'
                              : 'bg-white/80 hover:bg-blue-50/40 border border-gray-200/70 hover:border-blue-200'
                            }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {
                              if (isChecked) {
                                setSelectedDojoIds(selectedDojoIds.filter(id => id !== dojoId));
                              } else {
                                setSelectedDojoIds([...selectedDojoIds, dojoId]);
                              }
                            }}
                            className="w-4 h-4 rounded border-gray-300 text-[#2D2E83] focus:ring-[#2D2E83]/20 bg-white shrink-0 cursor-pointer accent-[#2D2E83]"
                          />
                          {/* Escudo del Dojo */}
                          <div className="w-9 h-9 rounded-xl bg-white border border-gray-200 p-0.5 shrink-0 flex items-center justify-center overflow-hidden shadow-sm">
                            <img
                              src={dojo.logo || '/images/dojos/escudo.jpg'}
                              alt={`Escudo ${dojo.name}`}
                              className="w-full h-full object-contain"
                              onError={(e) => { e.currentTarget.src = '/images/dojos/escudo.jpg'; }}
                            />
                          </div>
                          <div className="flex-1 min-w-0">
                            <span className={`font-bold block text-xs truncate ${isChecked ? 'text-[#2D2E83]' : 'text-gray-900'}`}>
                              {dojo.name}
                            </span>
                            <span className="text-[11px] text-gray-500 block truncate">
                              {dojo.province || 'Costa Rica'} • Sensei: {dojo.sensei || 'ISKF'}
                            </span>
                          </div>
                          {isChecked && (
                            <Check className="w-4 h-4 text-[#2D2E83] shrink-0" />
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Tiempo Límite para Resolver */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs uppercase font-bold text-gray-700 tracking-wider">
                      Tiempo Límite para Resolver
                    </label>
                    <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
                      {newTimeLimitMinutes > 0 ? `${newTimeLimitMinutes} min configurados` : 'Sin límite de tiempo'}
                    </span>
                  </div>

                  <div className="grid grid-cols-5 gap-2">
                    {[
                      { label: 'Sin Límite', val: 0 },
                      { label: '30 min', val: 30 },
                      { label: '45 min', val: 45 },
                      { label: '60 min', val: 60 },
                      { label: '90 min', val: 90 },
                    ].map((p) => (
                      <button
                        key={p.val}
                        type="button"
                        onClick={() => setNewTimeLimitMinutes(p.val)}
                        className={`py-2 px-1 text-xs rounded-xl font-medium border text-center transition-all cursor-pointer ${newTimeLimitMinutes === p.val
                            ? 'bg-blue-50 border-[#2D2E83] text-[#2D2E83] font-bold shadow-sm ring-1 ring-[#2D2E83]/30'
                            : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50 hover:border-gray-300'
                          }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 pt-1 text-xs text-gray-600">
                    <span className="text-[11px] text-gray-600 font-medium">O personalizar minutos:</span>
                    <input
                      type="number"
                      min="0"
                      max="300"
                      placeholder="Minutos"
                      value={newTimeLimitMinutes || ''}
                      onChange={(e) => setNewTimeLimitMinutes(Math.max(0, parseInt(e.target.value, 10) || 0))}
                      className="w-24 px-3 py-1.5 bg-white border border-gray-300 rounded-lg text-xs text-gray-900 focus:outline-none focus:border-[#2D2E83] focus:ring-2 focus:ring-[#2D2E83]/20 shadow-sm"
                    />
                    <span className="text-[11px] text-gray-500 font-medium">minutos (0 = libre)</span>
                  </div>

                  <p className="text-[11px] text-gray-500 leading-relaxed">
                    El cronómetro iniciará de manera individual cuando cada alumno abra su enlace. Al finalizar el tiempo, las respuestas se enviarán automáticamente y el enlace quedará bloqueado.
                  </p>
                </div>

                {/* Modo de Seguridad Anti-Trampa */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs uppercase font-bold text-gray-700 tracking-wider">
                      Protocolo de Seguridad Anti-Trampa *
                    </label>
                    <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md bg-gray-100 text-gray-700 border border-gray-200">
                      {newSecurityMode === 'audit' && 'Modo Auditoría'}
                      {newSecurityMode === 'warnings' && 'Modo 3 Intentos'}
                      {newSecurityMode === 'strict' && 'Modo Estricto'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {/* Opción 1: Auditoría */}
                    <button
                      type="button"
                      onClick={() => setNewSecurityMode('audit')}
                      className={`p-3 rounded-2xl border text-left transition-all flex flex-col justify-between cursor-pointer ${newSecurityMode === 'audit'
                          ? 'bg-blue-50/90 border-[#2D2E83] ring-1 ring-[#2D2E83]/50 shadow-sm text-gray-900'
                          : 'bg-white border-gray-200 hover:border-gray-300 text-gray-600'
                        }`}
                    >
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-xs font-bold text-gray-900 flex items-center gap-1.5">
                            <Shield className="w-3.5 h-3.5 text-[#2D2E83]" />
                            Auditoría
                          </span>
                          {newSecurityMode === 'audit' && (
                            <Check className="w-3.5 h-3.5 text-[#2D2E83]" />
                          )}
                        </div>
                        <p className="text-[11px] text-gray-500 leading-tight">
                          Permite salir de la ventana. Registra silenciosamente cada salida y avisa al evaluador para llamar la atención.
                        </p>
                      </div>
                    </button>

                    {/* Opción 2: 3 Intentos */}
                    <button
                      type="button"
                      onClick={() => setNewSecurityMode('warnings')}
                      className={`p-3 rounded-2xl border text-left transition-all flex flex-col justify-between cursor-pointer ${newSecurityMode === 'warnings'
                          ? 'bg-amber-50/90 border-amber-500 ring-1 ring-amber-500/50 shadow-sm text-gray-900'
                          : 'bg-white border-gray-200 hover:border-gray-300 text-gray-600'
                        }`}
                    >
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-xs font-bold text-gray-900 flex items-center gap-1.5">
                            <Shield className="w-3.5 h-3.5 text-amber-600" />
                            3 Intentos
                          </span>
                          {newSecurityMode === 'warnings' && (
                            <Check className="w-3.5 h-3.5 text-amber-600" />
                          )}
                        </div>
                        <p className="text-[11px] text-gray-500 leading-tight">
                          Alerta en pantalla en salidas 1 y 2. A la 3ª salida detectada, cierra y anula el examen bloqueando el link.
                        </p>
                      </div>
                    </button>

                    {/* Opción 3: Estricto */}
                    <button
                      type="button"
                      onClick={() => setNewSecurityMode('strict')}
                      className={`p-3 rounded-2xl border text-left transition-all flex flex-col justify-between cursor-pointer ${newSecurityMode === 'strict'
                          ? 'bg-red-50/90 border-[#be1322] ring-1 ring-[#be1322]/50 shadow-sm text-gray-900'
                          : 'bg-white border-gray-200 hover:border-gray-300 text-gray-600'
                        }`}
                    >
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-xs font-bold text-gray-900 flex items-center gap-1.5">
                            <ShieldAlert className="w-3.5 h-3.5 text-[#be1322]" />
                            Estricto
                          </span>
                          {newSecurityMode === 'strict' && (
                            <Check className="w-3.5 h-3.5 text-[#be1322]" />
                          )}
                        </div>
                        <p className="text-[11px] text-gray-500 leading-tight">
                          Pantalla completa obligatoria y anti-copia activo. Cualquier intento de minimizar o salir cancela y bloquea la prueba.
                        </p>
                      </div>
                    </button>
                  </div>
                </div>

                {/* Observaciones */}
                <div className="space-y-1.5">
                  <label className="block text-xs uppercase font-bold text-gray-700 tracking-wider">
                    Notas Internas (Opcional)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="• Instrucciones o recordatorios para el tribunal examinador..."
                    value={newNotes || ''}
                    onChange={(e) => handleBulletInputChange(e, newNotes || '', setNewNotes)}
                    onKeyDown={(e) => handleBulletKeyDown(e, newNotes || '', setNewNotes)}
                    className="w-full px-4 py-2 bg-white border border-gray-300 rounded-xl text-xs text-gray-900 focus:outline-none focus:border-[#2D2E83] focus:ring-2 focus:ring-[#2D2E83]/20 shadow-sm resize-none placeholder:text-gray-400"
                  />
                </div>
              </div>

              {/* Pie de Acciones Fijo (Siempre accesible y visible) */}
              <div className="flex justify-end gap-3 border-t border-gray-200/80 px-6 sm:px-8 py-4 shrink-0 bg-white/85 backdrop-blur-md">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-5 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition-all cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isCreating}
                  className="px-7 py-2.5 bg-gradient-to-r from-[#2D2E83] to-[#be1322] hover:from-[#232468] hover:to-[#9c0f1b] text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-[#2D2E83]/20 hover:shadow-lg active:scale-95 disabled:opacity-50 flex items-center gap-2 cursor-pointer"
                >
                  {isCreating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{isCreating ? 'Creando Convocatoria...' : 'Crear y Generar Link'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: SALA DE EXAMEN EN VIVO (LIVE PROCTORING) */}
      {/* ========================================================================= */}
      {isLiveModalOpen && liveSession && (
        <div className="fixed inset-0 z-[500] bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 md:p-6 overflow-y-auto">
          <div className="relative overflow-hidden bg-white/95 backdrop-blur-xl border border-gray-200/90 rounded-3xl max-w-4xl w-full max-h-[85vh] flex flex-col shadow-2xl my-auto animate-in fade-in zoom-in-95 duration-200 text-gray-900">

            {/* Header de la Sala en Vivo */}
            <div className="flex items-center justify-between border-b border-gray-200/80 px-6 py-4 shrink-0 bg-white/90">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600 shrink-0">
                  <Radio className="w-5 h-5 animate-pulse" />
                </div>
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-300 uppercase tracking-widest font-mono flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping"></span>
                      Mesa Examinadora en Vivo
                    </span>
                    <span className="text-xs text-gray-500 truncate font-medium">
                      {liveSession.title}
                    </span>
                  </div>
                  <h3 className="text-lg font-black text-[#2D2E83] tracking-tight truncate">
                    Monitoreo y Control de Aspirantes
                  </h3>
                </div>
              </div>

              {/* Controles de Refresco y Enlaces */}
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={(e) => handleCopyLink(liveSession, e)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all border cursor-pointer ${copiedSessionId === (liveSession.id || liveSession._id)
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                      : 'bg-white hover:bg-gray-50 border-gray-200 text-gray-700'
                    }`}
                  title="Copiar enlace oficial de esta convocatoria"
                >
                  {copiedSessionId === (liveSession.id || liveSession._id) ? (
                    <Check className="w-3.5 h-3.5 text-white" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-[#2D2E83]" />
                  )}
                  <span className="hidden sm:inline">
                    {copiedSessionId === (liveSession.id || liveSession._id) ? 'Copiado' : 'Copiar Link'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={(e) => handleShareWhatsApp(liveSession, e)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 cursor-pointer shadow-2xs active:scale-95"
                  title="Compartir por WhatsApp con indicaciones de vertical para móviles"
                >
                  <Share2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="hidden sm:inline">WhatsApp</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsAutoRefreshLive(!isAutoRefreshLive)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all border cursor-pointer ${isAutoRefreshLive
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                      : 'bg-gray-100 border-gray-200 text-gray-600 hover:text-gray-900'
                    }`}
                  title={isAutoRefreshLive ? "Pausar auto-actualización" : "Activar auto-actualización cada 5s"}
                >
                  {isAutoRefreshLive ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  <span>{isAutoRefreshLive ? 'En vivo (5s)' : 'Pausado'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleManualRefreshLive}
                  disabled={isLiveLoading}
                  className="p-2 text-gray-600 hover:text-gray-900 bg-gray-100 hover:bg-gray-200 rounded-xl transition-all border border-gray-200 cursor-pointer disabled:opacity-50"
                  title="Refrescar datos ahora"
                >
                  <RefreshCw className={`w-4 h-4 ${isLiveLoading ? 'animate-spin text-[#2D2E83]' : ''}`} />
                </button>

                <button
                  type="button"
                  onClick={() => { setIsLiveModalOpen(false); setLiveData(null); }}
                  className="p-2 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded-xl transition-colors cursor-pointer ml-1"
                  title="Cerrar sala en vivo"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Contenido con scroll independiente */}
            <div className="overflow-y-auto p-6 space-y-6 flex-1">

              {/* Tarjetas de Métricas en Vivo */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div className="bg-white border border-gray-200/90 rounded-2xl p-3.5 space-y-1 shadow-2xs">
                  <span className="text-[11px] font-bold text-gray-500 block uppercase tracking-wider">
                    Total Conectados
                  </span>
                  <div className="text-2xl font-black text-gray-900">
                    {liveData?.metrics?.totalConnected ?? (isLiveLoading ? '...' : 0)}
                  </div>
                </div>

                <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-3.5 space-y-1">
                  <span className="text-[11px] font-bold text-emerald-700 block uppercase tracking-wider flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                    Rindiendo Ahora
                  </span>
                  <div className="text-2xl font-black text-emerald-700">
                    {liveData?.metrics?.inProgress ?? (isLiveLoading ? '...' : 0)}
                  </div>
                </div>

                <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-3.5 space-y-1">
                  <span className="text-[11px] font-bold text-[#2D2E83] block uppercase tracking-wider flex items-center gap-1.5">
                    <Check className="w-3 h-3" />
                    Entregados
                  </span>
                  <div className="text-2xl font-black text-[#2D2E83]">
                    {liveData?.metrics?.submitted ?? (isLiveLoading ? '...' : 0)}
                  </div>
                </div>

                <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-3.5 space-y-1">
                  <span className="text-[11px] font-bold text-amber-800 block uppercase tracking-wider flex items-center gap-1.5">
                    <AlertTriangle className="w-3 h-3" />
                    Alertas Pantalla
                  </span>
                  <div className="text-2xl font-black text-amber-800">
                    {liveData?.metrics?.securityAlerts ?? (isLiveLoading ? '...' : 0)}
                  </div>
                </div>

                <div className="bg-red-50/70 border border-red-200 rounded-2xl p-3.5 space-y-1 col-span-2 sm:col-span-1">
                  <span className="text-[11px] font-bold text-[#BE1622] block uppercase tracking-wider flex items-center gap-1.5">
                    <ShieldAlert className="w-3 h-3" />
                    Bloqueados
                  </span>
                  <div className="text-2xl font-black text-[#BE1622]">
                    {liveData?.metrics?.lockedBySecurity ?? (isLiveLoading ? '...' : 0)}
                  </div>
                </div>
              </div>

              {/* Lista de Aspirantes en Vivo */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs uppercase font-bold text-gray-700 tracking-wider">
                    Aspirantes Activos en la Sala ({liveData?.candidates?.length || 0})
                  </h4>
                  <span className="text-[11px] text-gray-500 font-medium">
                    Límite: {liveSession.timeLimitMinutes > 0 ? `${liveSession.timeLimitMinutes} min` : 'Sin límite'} • Protocolo: {liveSession.securityMode || 'Auditoría'}
                  </span>
                </div>

                {isLiveLoading && !liveData && (
                  <div className="p-12 text-center text-gray-500 space-y-3">
                    <Loader2 className="w-8 h-8 animate-spin mx-auto text-[#2D2E83]" />
                    <p className="text-xs font-medium">Sincronizando con los dispositivos de los aspirantes...</p>
                  </div>
                )}

                {liveData?.candidates && liveData.candidates.length === 0 && (
                  <div className="p-10 text-center border border-dashed border-gray-300 rounded-2xl bg-gray-50/60 space-y-2">
                    <Radio className="w-8 h-8 mx-auto text-gray-400" />
                    <p className="text-sm font-bold text-gray-800">No hay aspirantes rindiendo examen en este momento.</p>
                    <p className="text-xs text-gray-500 max-w-sm mx-auto">
                      Los aspirantes conectados se visualizan aquí en tiempo real. Al concluir su examen, las sesiones se retiran automáticamente de esta sala y se trasladan a la Bandeja de Entregas.
                    </p>
                  </div>
                )}

                {liveData?.candidates && liveData.candidates.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {liveData.candidates.map((cand) => {
                      const isCandidateSubmitted = cand.status === 'submitted';
                      const isLocked = cand.status === 'locked_by_security';
                      const isInProgress = cand.status === 'in_progress';
                      const isIdle = cand.status === 'idle';
                      const isExpired = cand.status === 'time_expired';

                      // Porcentaje de avance de preguntas
                      const totalQ = cand.totalQuestionsCount || 0;
                      const answeredQ = cand.answeredQuestionsCount || 0;
                      const progressPct = totalQ > 0 ? Math.min(100, Math.round((answeredQ / totalQ) * 100)) : 0;

                      // Formateo de tiempo restante
                      let timeString = 'Libre';
                      if (typeof cand.remainingSec === 'number') {
                        const m = Math.floor(cand.remainingSec / 60);
                        const s = cand.remainingSec % 60;
                        timeString = `${m}:${s < 10 ? '0' : ''}${s}`;
                      }

                      return (
                        <div
                          key={cand.id || cand.deviceToken}
                          className={`p-4 rounded-2xl border transition-all space-y-3 ${isLocked
                              ? 'bg-red-50/60 border-red-300 shadow-sm'
                              : cand.securityViolationsCount > 0
                                ? 'bg-amber-50/60 border-amber-300'
                                : isCandidateSubmitted
                                  ? 'bg-blue-50/60 border-blue-300'
                                  : 'bg-white border-gray-200/90 shadow-2xs'
                            }`}
                        >
                          {/* Fila Superior: Nombre y Estado */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-sm text-gray-900 truncate">
                                  {cand.studentName}
                                </span>
                              </div>
                              <p className="text-xs text-gray-600 truncate font-medium">
                                Dojo: <strong className="text-gray-900 font-bold">{cand.studentDojo}</strong> {cand.studentRank ? `• ${cand.studentRank}` : ''}
                              </p>
                            </div>

                            {/* Badge de Estatus */}
                            <div className="shrink-0">
                              {isInProgress && (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-300">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping"></span>
                                  En examen
                                </span>
                              )}
                              {isCandidateSubmitted && (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-50 text-[#2D2E83] border border-blue-200">
                                  <Check className="w-3 h-3" />
                                  {cand.submissionScore !== null ? `Nota: ${cand.submissionScore}%` : 'Entregado'}
                                </span>
                              )}
                              {isLocked && (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-red-50 text-[#BE1622] border border-red-200">
                                  <ShieldAlert className="w-3 h-3" />
                                  Bloqueado
                                </span>
                              )}
                              {isExpired && !isCandidateSubmitted && (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                  <Clock className="w-3 h-3" />
                                  Tiempo vencido
                                </span>
                              )}
                              {isIdle && !isCandidateSubmitted && !isLocked && !isExpired && (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-gray-100 text-gray-600 border border-gray-200">
                                  ○ Segundo plano
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Avance de preguntas y tiempo */}
                          {!isCandidateSubmitted && (
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between text-xs">
                                <span className="text-gray-600 font-medium">
                                  Progreso: <strong className="text-gray-900 font-bold">{answeredQ}</strong> de {totalQ > 0 ? totalQ : '?'} preguntas
                                </span>
                                {typeof cand.remainingSec === 'number' && (
                                  <span className={`font-mono font-bold flex items-center gap-1 ${cand.remainingSec <= 300 ? 'text-[#BE1622] animate-pulse' : 'text-amber-700'
                                    }`}>
                                    <Clock className="w-3 h-3" />
                                    {timeString}
                                  </span>
                                )}
                              </div>
                              <div className="w-full h-1.5 bg-gray-200 rounded-full overflow-hidden">
                                <div
                                  className={`h-full transition-all duration-300 ${isLocked ? 'bg-[#BE1622]' : progressPct === 100 ? 'bg-[#2D2E83]' : 'bg-emerald-500'
                                    }`}
                                  style={{ width: `${progressPct}%` }}
                                />
                              </div>
                            </div>
                          )}

                          {/* Indicador de Seguridad e Incidencias */}
                          <div className="flex items-center justify-between pt-1 border-t border-gray-200/80 text-xs">
                            <div className="flex items-center gap-1.5">
                              {cand.securityViolationsCount > 0 ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800">
                                  <AlertTriangle className="w-3 h-3 text-amber-600" />
                                  <span>{cand.securityViolationsCount} {cand.securityViolationsCount === 1 ? 'salida detectada' : 'salidas detectadas'}</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-semibold">
                                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                  <span>Sin salidas detectadas</span>
                                </span>
                              )}
                            </div>

                            {/* Acciones para el Sensei: Desbloqueo y Retirar de Sala */}
                            <div className="flex items-center gap-1.5 shrink-0">
                              {(isLocked || cand.securityViolationsCount > 0) && !isCandidateSubmitted && (
                                <button
                                  type="button"
                                  onClick={() => handleUnlockCandidate(cand)}
                                  className="flex items-center gap-1 text-[11px] font-bold text-amber-800 hover:text-amber-900 bg-amber-50 hover:bg-amber-100 px-2.5 py-1 rounded-lg border border-amber-300 transition-colors cursor-pointer"
                                  title="Desbloquear o perdonar salidas para que el alumno pueda continuar"
                                >
                                  <Unlock className="w-3 h-3" />
                                  <span>Desbloquear Alumno</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => handleRemoveCandidate(cand)}
                                className="flex items-center gap-1 text-[11px] font-bold text-gray-500 hover:text-[#BE1622] bg-gray-100 hover:bg-red-50 px-2 py-1 rounded-lg border border-gray-200 hover:border-red-200 transition-colors cursor-pointer"
                                title="Retirar o purgar sesión de la sala de espera"
                              >
                                <UserX className="w-3 h-3" />
                                <span className="hidden sm:inline">Retirar</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Footer de la Sala */}
            <div className="flex items-center justify-between border-t border-gray-200/80 px-6 py-3.5 shrink-0 bg-gray-50 text-xs text-gray-600 font-medium">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                <span>Actualización en tiempo real activa. Los cambios en los dispositivos se sincronizan al instante.</span>
              </div>
              <button
                type="button"
                onClick={() => { setIsLiveModalOpen(false); setLiveData(null); }}
                className="px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-800 rounded-xl font-bold transition-colors cursor-pointer"
              >
                Cerrar Sala
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modales de Confirmación y Alerta integrados en la página (cero recurrencia a Chrome) */}
      <ConfirmModal
        isOpen={confirmModal.isOpen}
        onClose={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
        onConfirm={confirmModal.onConfirm}
        title={confirmModal.title}
        message={confirmModal.message}
        confirmText={confirmModal.confirmText}
        isDanger={confirmModal.isDanger}
      />

      <AlertModal
        isOpen={alertModal.isOpen}
        onClose={() => setAlertModal(prev => ({ ...prev, isOpen: false }))}
        title={alertModal.title}
        message={alertModal.message}
        isError={alertModal.isError}
      />

    </div>
  );
}

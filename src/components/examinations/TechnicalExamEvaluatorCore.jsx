'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Star,
  StarHalf,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Clock,
  Wifi,
  WifiOff,
  User,
  Check,
  RotateCcw,
  Users,
  MessageSquare,
  X,
  Edit3,
  Info,
  BookOpen,
  AlertTriangle,
  Lock,
  Calendar,
  Camera,
  Save,
  Loader2,
  Sparkles,
  ChevronDown,
  RefreshCw,
  Maximize2,
  Minimize2,
  Zap,
  Filter,
  Download,
  Database,
  ArrowRightLeft
} from 'lucide-react';
import { getCallSchedulesLatest, getEvaluatorGradesForCall } from '../../lib/actions/technicalExams';
import {
  enqueueGradeUpdate,
  enqueueBatchGradeUpdates,
  getOutboxRecordsForCall,
  getOutboxSummary,
  flushTatamiOutbox,
  downloadOutboxBackupJson
} from '../../lib/offline/tatamiOutboxDb';
import { getExamGradeConfig } from '../../lib/actions/gradeConfig';
import { getMinPassingScore } from '../../lib/utils/gradeConfigHelper';
import { updateStudent } from '../../lib/actions/students';
import { DEFAULT_TECHNICAL_ASPECTS, DEFAULT_KATA_WKF_POINTS, DEFAULT_KUMITE_POINTS } from '../../lib/constants/technicalAspects';
import { KYU_OPTIONS, getBeltBadgeClass, compareStudentsForExam, getRankSortOrder, findSyllabusForStudent } from '../../lib/constants/kyuRanks';
import TribunalProgressMonitor from '../admin/TribunalProgressMonitor';
import { handleBulletInputChange, handleBulletKeyDown } from '../../lib/utils/bulletNotes';
import {
  parseCustomDate,
  calculateAge,
  formatDateDDMMAAAA,
  toIsoDate,
  getBeltBadge,
  getBloquesRosterSignature,
  parseAspectPoint,
  KIHON_CANON_ORDER,
  KATA_CANON_ORDER,
  getCanonicalTechKey,
  DEFAULT_TECHNIQUES,
  getMartialCriterionIcon
} from '../../lib/utils/evaluatorHelpers';

const DEFAULT_KIHON_PILLARS_POINTS = {
  piernas: [
    'Demuestra y ejecuta bien las posiciones básicas',
    'Distribuye el peso y coloca los pies correctamente según la posición',
    'Evita mover los pies innecesariamente al desplazarse',
    'Mantiene balance y equilibrio; se desplaza con rapidez adecuada',
    'Aplica la técnica de pateo (preparación y ejecución) con extensión y contracción',
    'Coloca bien el pie base y el pie de impacto'
  ],
  tronco: [
    'Mueve las caderas según la técnica y las mantiene al mismo nivel',
    'Mantiene la postura erguida',
    'Sostiene la mirada y dirige la cabeza hacia el objetivo (real o imaginario)'
  ],
  brazos: [
    'Define dirección y nivel de la técnica',
    'Realiza correctamente la preparación y la acción',
    'Mantiene hombros y muñecas en posición adecuada',
    'Demuestra tensión y relajación correctas'
  ],
  estado_fisico_mental: [
    'Fuerza, rapidez de reacción, potencia, agilidad y equilibrio',
    'Carácter marcial, concentración, kime, kiai y control'
  ]
};

export default function TechnicalExamEvaluatorCore({
  call,
  evaluator,
  students = [],
  syllabi = [],
  initialEvaluations = [],
  isAdmin = false,
  gradeConfig: propGradeConfig = null,
  initialDay = 1,
  onChangeEvaluator = null,
  onPinRequired = null
}) {
  const [gradeConfig, setGradeConfig] = useState(() => propGradeConfig || null);

  useEffect(() => {
    if (!gradeConfig) {
      getExamGradeConfig().then(res => {
        if (res?.success && res.config) setGradeConfig(res.config);
      });
    }
  }, [gradeConfig]);

  const callId = call?._id || call?.id || '';
  const evaluatorEmail = evaluator?.email || '';
  const safeKeyId = String(callId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeKeyEmail = String(evaluatorEmail || '').replace(/[^a-zA-Z0-9_@-]/g, '');
  const localStorageKey = `iskf_eval_${safeKeyId}_${safeKeyEmail}`;
  const localEvaluationsKey = `iskf_eval_grades_${safeKeyId}_${safeKeyEmail}`;

  // Bloques y estudiantes con sincronización en tiempo real desde el servidor
  const [liveSchedules, setLiveSchedules] = useState(() => Array.isArray(call?.schedules) ? call.schedules : []);
  const [liveStudents, setLiveStudents] = useState(() => Array.isArray(students) ? [...students].sort(compareStudentsForExam) : []);
  const [isSyncingRoster, setIsSyncingRoster] = useState(false);
  const [rosterAlert, setRosterAlert] = useState(null);
  const [isCallClosed, setIsCallClosed] = useState(() => call?.status === 'cerrado');
  const prevSignatureRef = useRef(getBloquesRosterSignature(call?.schedules || []));
  const starClickTrackerRef = useRef({});

  // Sincronizar estudiantes en vivo si la prop se actualiza desde el exterior
  useEffect(() => {
    if (Array.isArray(students) && students.length > 0) {
      setLiveStudents([...students].sort(compareStudentsForExam));
    }
  }, [students]);

  // Sincronizar bloques y orden en vivo si la prop call.schedules se actualiza desde el exterior (ej: reacomodo en panel)
  useEffect(() => {
    if (Array.isArray(call?.schedules)) {
      setLiveSchedules(call.schedules);
      prevSignatureRef.current = getBloquesRosterSignature(call.schedules);
    }
  }, [call?.schedules]);

  // Auto-ocultar alerta de actualización de bloques
  useEffect(() => {
    if (rosterAlert) {
      const timer = setTimeout(() => setRosterAlert(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [rosterAlert]);

  // Reloj digital en vivo para mesa de jueces
  const [tatamiClock, setTatamiClock] = useState('');
  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setTatamiClock(now.toLocaleTimeString('es-CR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }));
    };
    updateClock();
    const interval = setInterval(updateClock, 1000);
    return () => clearInterval(interval);
  }, []);

  const isPollingRosterRef = useRef(false);
  const isBusySyncingRef = useRef(false);

  // Sondeo en tiempo real de bloques y karatecas (respetando la cola FIFO de Server Actions)
  const pollCallRoster = useCallback(async (isManual = false) => {
    if (!call?.accessToken && !callId) return;
    if (isPollingRosterRef.current) return;
    // No competir con guardados activos ni con la confirmación de fase en la cola de Next.js
    if (!isManual && isBusySyncingRef.current) return;
    isPollingRosterRef.current = true;
    if (isManual) setIsSyncingRoster(true);

    try {
      const res = await getCallSchedulesLatest({ callId, accessToken: call?.accessToken });
      if (res.status === 'cerrado') {
        setIsCallClosed(true);
      }
      if (res.success && Array.isArray(res.schedules)) {
        const newSig = getBloquesRosterSignature(res.schedules);
        const oldSig = prevSignatureRef.current;

        // Detectar si hubo un cambio real en los bloques o en la distribución de karatecas
        if (newSig !== oldSig) {
          prevSignatureRef.current = newSig;
          setLiveSchedules(res.schedules);
          if (Array.isArray(res.students) && res.students.length > 0) {
            setLiveStudents([...res.students].sort(compareStudentsForExam));
          }
          if (oldSig) {
            setRosterAlert('¡Bloques y orden de karatecas actualizados en vivo por la administración!');

            // Feedback de audio marcial suave (campanilla de tatami)
            try {
              const AudioCtx = window.AudioContext || window.webkitAudioContext;
              if (AudioCtx) {
                const ctx = new AudioCtx();
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'triangle';
                osc.frequency.setValueAtTime(523.25, ctx.currentTime); // C5
                osc.frequency.exponentialRampToValueAtTime(659.25, ctx.currentTime + 0.15); // E5
                gain.gain.setValueAtTime(0.08, ctx.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start();
                osc.stop(ctx.currentTime + 0.35);
              }
            } catch {
              // Silencioso si el navegador bloquea audio
            }
          }
        } else {
          // Mantener sincronía de datos
          prevSignatureRef.current = newSig;
          setLiveSchedules(res.schedules);
          if (Array.isArray(res.students) && res.students.length > 0) {
            setLiveStudents([...res.students].sort(compareStudentsForExam));
          }
        }
      }
    } catch (err) {
      console.debug('Error al sincronizar bloques en vivo:', err);
    } finally {
      isPollingRosterRef.current = false;
      if (isManual) {
        setTimeout(() => setIsSyncingRoster(false), 350);
      }
    }
  }, [callId, call?.accessToken]);

  // Intervalo de sincronización en vivo cada 20s (evita saturar la cola de Server Actions de Next.js)
  useEffect(() => {
    if (!call?.accessToken && !callId) return;

    // Sondeo periódico inteligente: no realiza peticiones si la pestaña está oculta o si se está guardando
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (isBusySyncingRef.current) return;
      pollCallRoster(false);
    }, 20000);

    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible' && !isBusySyncingRef.current) {
        pollCallRoster(false);
      }
    };

    window.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(interval);
      window.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [callId, call?.accessToken, pollCallRoster]);

  const bloques = liveSchedules;

  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement || document.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && !document.webkitFullscreenElement) {
        if (document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        } else if (document.documentElement.webkitRequestFullscreen) {
          await document.documentElement.webkitRequestFullscreen();
        }
      } else {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (document.webkitExitFullscreen) {
          await document.webkitExitFullscreen();
        }
      }
    } catch (err) {
      console.warn("Fullscreen toggle error:", err);
    }
  };

  // Helper para resolver el temario aplicable de cada estudiante según su grado/cinturón desde MongoDB
  const getStudentSyllabus = useCallback((st) => {
    if (!st) return syllabi[0] || null;
    return findSyllabusForStudent(syllabi, st) || syllabi[0] || null;
  }, [syllabi]);

  // Evaluaciones en memoria indexadas por studentId (inicialización determinista SSR-safe; la caché local se hidrata en useEffect)
  const [evaluationsByStudent, setEvaluationsByStudent] = useState(() => {
    const map = {};
    (initialEvaluations || []).forEach(ev => {
      const sId = String(ev.studentId);
      const existingPhaseNotes = ev.phaseNotes || {};
      if (ev.notes && !existingPhaseNotes.kihon && !existingPhaseNotes.kata && !existingPhaseNotes.kumite) {
        existingPhaseNotes.kihon = ev.notes;
      }
      map[sId] = {
        ...ev,
        phaseNotes: existingPhaseNotes
      };
    });
    return map;
  });

  // Sincronizar evaluaciones existentes desde la base de datos para este evaluador y convocatoria
  useEffect(() => {
    if (!callId || !evaluatorEmail) return;

    let isMounted = true;
    const fetchExistingGrades = async () => {
      try {
        const res = await getEvaluatorGradesForCall({ callId, evaluatorEmail });
        if (res.success && Array.isArray(res.evaluations) && res.evaluations.length > 0 && isMounted) {
          setEvaluationsByStudent(prev => {
            const merged = { ...prev };
            res.evaluations.forEach(ev => {
              const sId = String(ev.studentId);
              merged[sId] = {
                ...(merged[sId] || {}),
                ...ev,
                scores: {
                  ...(merged[sId]?.scores || {}),
                  ...(ev.scores || {})
                },
                techniqueAverages: {
                  ...(merged[sId]?.techniqueAverages || {}),
                  ...(ev.techniqueAverages || {})
                },
                phaseAverages: {
                  ...(merged[sId]?.phaseAverages || {}),
                  ...(ev.phaseAverages || {})
                },
                phaseScores: {
                  ...(merged[sId]?.phaseScores || {}),
                  ...(ev.phaseScores || {})
                },
                phaseAdjustments: {
                  ...(merged[sId]?.phaseAdjustments || {}),
                  ...(ev.phaseAdjustments || {})
                },
                phaseNotes: {
                  ...(merged[sId]?.phaseNotes || {}),
                  ...(ev.phaseNotes || {})
                }
              };
            });

            if (typeof window !== 'undefined') {
              try {
                localStorage.setItem(localEvaluationsKey, JSON.stringify(merged));
              } catch (e) {
                console.debug('Error al actualizar localStorage con notas de BD:', e);
              }
            }

            return merged;
          });
        }
      } catch (err) {
        console.debug('Error al consultar evaluaciones del evaluador:', err);
      }
    };

    fetchExistingGrades();
    return () => { isMounted = false; };
  }, [callId, evaluatorEmail, localEvaluationsKey]);

  // Fase seleccionada en el modal de observaciones (Kihon, Kata, Kumite)
  const [obsModalPhase, setObsModalPhase] = useState('kihon');

  // Filtro de día para convocatorias multi-día
  const [dayFilter, setDayFilter] = useState(() => {
    return initialDay === 2 ? 2 : 'all';
  });

  // Bloque, fase y técnica activas con valores deterministas en SSR (se restauran tras hidratar en cliente)
  const hasHydratedNavRef = useRef(false);
  const [selectedBloqueIndex, setSelectedBloqueIndex] = useState(() => {
    if (initialDay === 2 && Array.isArray(bloques) && bloques.length > 0) {
      const firstD2 = bloques.findIndex(t => Number(t.day) === 2);
      if (firstD2 >= 0) return firstD2;
    }
    return 0;
  });

  // Si cambia el día externamente, ajustar el filtro y la primer bloque del día
  useEffect(() => {
    if (initialDay === 2 && Array.isArray(bloques) && bloques.length > 0) {
      setDayFilter(2);
      const firstD2 = bloques.findIndex(t => Number(t.day) === 2);
      if (firstD2 >= 0) {
        setSelectedBloqueIndex(firstD2);
      }
    }
  }, [initialDay, bloques]);

  // Bloques filtradas según selección de día
  const visibleBloques = useMemo(() => {
    if (dayFilter === 'all' || !call?.isMultiDay) return bloques;
    return bloques.filter(t => (Number(t.day) === 2 ? 2 : 1) === Number(dayFilter));
  }, [bloques, dayFilter, call?.isMultiDay]);

  // Ajuste automático de índice de bloque si el admin eliminó o reorganizó bloques
  useEffect(() => {
    if (liveSchedules.length > 0 && selectedBloqueIndex >= liveSchedules.length) {
      setSelectedBloqueIndex(Math.max(0, liveSchedules.length - 1));
    }
  }, [liveSchedules, selectedBloqueIndex]);

  const [selectedPhase, setSelectedPhase] = useState('kihon');

  const [selectedTechniqueIndex, setSelectedTechniqueIndex] = useState(0);

  // Control manual independiente de técnica por karateca en caso de desajuste en tatami
  const [studentTechOverrides, setStudentTechOverrides] = useState({});

  // Filtro de categoría de aspectos en Kihon (para enfocar o ver todos)
  const [selectedAspectCategory, setSelectedAspectCategory] = useState('all');

  // Modal rápido de observaciones por estudiante
  const [activeObsStudent, setActiveObsStudent] = useState(null);

  // Validación estricta: bloqueo si faltan estrellas en algún aspecto de algún karateca
  const [_unratedStarKeys, setUnratedStarKeys] = useState(new Set());
  const [validationWarning, setValidationWarning] = useState(null);

  // Modal para ver el monitor del tribunal (supervisar a los demás senseis)
  const [showTribunalMonitorModal, setShowTribunalMonitorModal] = useState(false);

  // Modal intersticial de verificación y ajuste de fin de bloque por fase (Kihon, Kata 1, Kata 2, Kumite)
  const [showPhaseReviewModal, setShowPhaseReviewModal] = useState(false);
  const [phaseToReview, setPhaseToReview] = useState('kihon');
  const [kataIndexToReview, setKataIndexToReview] = useState(null);
  const [tribunalProgress, setTribunalProgress] = useState(null);
  const [isLoadingTribunal, setIsLoadingTribunal] = useState(false);
  const [isConfirmingPhase, setIsConfirmingPhase] = useState(false);

  // Detección de Sensei Roy (Director de Evaluación ISKF / Admin)
  const isDirectorRoy = useMemo(() => {
    return Boolean(
      isAdmin ||
      evaluator?.role === 'director' ||
      evaluator?.role === 'admin' ||
      evaluator?.role === 'administrador' ||
      evaluator?.isDirector ||
      (evaluator?.name && /roy/i.test(evaluator.name) && !/lee/i.test(evaluator.name)) ||
      (evaluator?.email && /roygatjens/i.test(evaluator.email))
    );
  }, [isAdmin, evaluator]);

  const isUserAdmin = Boolean(
    isAdmin ||
    evaluator?.role === 'admin' ||
    evaluator?.role === 'administrador' ||
    isDirectorRoy
  );

  // Modo Auditor Admin: SIEMPRE inicializar en false (inactivo) para que la validación de estrellas esté activa por defecto para todos
  const [adminAuditMode, setAdminAuditMode] = useState(false);

  // Helper para normalizar el nombre del bloque evitando términos legados como "Bloque"
  const formatBlockTitle = (name, fallback) => (name ? String(name).replace(/\bbloques?\b/gi, 'Bloque') : fallback);

  // Función para refrescar el progreso del tribunal directo desde MongoDB (endpoint REST sin caché)
  const fetchTribunalProgress = useCallback(async (isSilent = false) => {
    if (!callId) return;
    if (!isSilent) setIsLoadingTribunal(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(
        `/api/examinations/technical/tribunal-progress?callId=${encodeURIComponent(callId)}&t=${Date.now()}`,
        {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal
        }
      );
      const res = await response.json().catch(() => null);
      if (res?.success) {
        setTribunalProgress(res);
      }
    } catch (err) {
      console.debug('Error al sincronizar progreso del tribunal:', err);
    } finally {
      clearTimeout(timer);
      if (!isSilent) setIsLoadingTribunal(false);
    }
  }, [callId]);

  // Cargar progreso del tribunal al abrir la revisión de fase (sin saturar la cola de guardado)
  useEffect(() => {
    if (!showPhaseReviewModal || !callId) return;
    if (!isBusySyncingRef.current) {
      fetchTribunalProgress(false);
    }

    // Sondeo suave cada 25 segundos solo cuando no haya un guardado activo
    const interval = setInterval(() => {
      if (isBusySyncingRef.current) return;
      fetchTribunalProgress(true);
    }, 25000);

    return () => clearInterval(interval);
  }, [showPhaseReviewModal, callId, fetchTribunalProgress]);

  // Modal para consultar "Aspectos a Considerar"
  const [selectedStudentForAspects, setSelectedStudentForAspects] = useState(null);

  // Modal para que Sensei Roy edite datos del atleta
  const [editingStudentModal, setEditingStudentModal] = useState(null);
  const [isSavingStudentData, setIsSavingStudentData] = useState(false);
  const photoInputRef = useRef(null);
  const birthDatePickerRef = useRef(null);

  const handleOpenDatePicker = () => {
    if (birthDatePickerRef.current) {
      if (typeof birthDatePickerRef.current.showPicker === 'function') {
        try {
          birthDatePickerRef.current.showPicker();
        } catch {
          birthDatePickerRef.current.focus();
        }
      } else {
        birthDatePickerRef.current.focus();
      }
    }
  };
  const [editStudentForm, setEditStudentForm] = useState({
    name: '',
    birthDate: '',
    currentRank: '10° Kyu (Cinta Blanca)',
    photo: '',
    notes: '',
    positiveAspects: '',
    hasSpecialCondition: false,
    specialCondition: ''
  });

  const handleOpenEditStudentModal = (student) => {
    const sId = String(student._id || student.id);
    const freshStudent = liveStudents.find(s => String(s._id || s.id) === sId) || student;
    setEditingStudentModal(freshStudent);
    const hasSpecial = Boolean(freshStudent.hasSpecialCondition || (freshStudent.specialCondition && freshStudent.specialCondition.trim().length > 0));
    setEditStudentForm({
      name: freshStudent.name || '',
      birthDate: formatDateDDMMAAAA(freshStudent.birthDate),
      currentRank: freshStudent.currentRank || '10° Kyu (Cinta Blanca)',
      photo: freshStudent.photo || '',
      notes: freshStudent.notes || '',
      positiveAspects: freshStudent.positiveAspects || '',
      hasSpecialCondition: hasSpecial,
      specialCondition: freshStudent.specialCondition || ''
    });
  };

  const handlePhotoUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      alert('La imagen no debe superar los 2MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = (uploadEvent) => {
      setEditStudentForm(prev => ({ ...prev, photo: uploadEvent.target.result }));
    };
    reader.readAsDataURL(file);
  };

  const handleSaveStudentFromEvaluator = async (e) => {
    e.preventDefault();
    if (!editingStudentModal) return;
    if (!editStudentForm.name.trim()) {
      alert('Por favor ingresa el nombre del karateca.');
      return;
    }

    const cleanBirth = (editStudentForm.birthDate || '').trim();
    if (cleanBirth && cleanBirth !== 'No indicada' && cleanBirth !== 'No registrada') {
      const parsedBirth = parseCustomDate(cleanBirth);
      if (!parsedBirth) {
        alert('Fecha de nacimiento inválida. Use DD/MM/AAAA.');
        return;
      }
    }

    const finalPositive = (editStudentForm.positiveAspects || '').trim();
    const finalNotes = (editStudentForm.notes || '').trim();
    const isSpecial = Boolean(editStudentForm.hasSpecialCondition);
    const finalSpecial = isSpecial
      ? (editStudentForm.specialCondition.trim() || '• Condición especial')
      : '';

    setIsSavingStudentData(true);
    try {
      const sId = editingStudentModal._id || editingStudentModal.id;
      const res = await updateStudent(sId, {
        name: editStudentForm.name.trim(),
        birthDate: cleanBirth,
        currentRank: editStudentForm.currentRank,
        photo: editStudentForm.photo,
        notes: finalNotes,
        positiveAspects: finalPositive,
        hasSpecialCondition: isSpecial,
        specialCondition: finalSpecial,
        callId: call?._id || call?.id,
        accessToken: call?.accessToken,
        evaluatorToken: evaluator?.token || evaluator?.email
      });

      if (res.success && res.student) {
        setLiveStudents(prev => prev.map(s => (String(s._id || s.id) === String(sId) ? res.student : s)));
        setSelectedStudentForAspects(prev => (prev && String(prev._id || prev.id) === String(sId)) ? res.student : prev);
        setEditingStudentModal(null);
      } else {
        alert(res.error || 'No se pudo actualizar el estudiante.');
      }
    } catch (err) {
      console.error('Error al actualizar datos del estudiante:', err);
      alert('Error de conexión al actualizar el estudiante.');
    } finally {
      setIsSavingStudentData(false);
    }
  };

  const modalCalculatedAge = useMemo(() => {
    return calculateAge(editStudentForm.birthDate);
  }, [editStudentForm.birthDate]);

  // Estados de conexión, autoguardado y Cola Outbox Dexie (IndexedDB)
  const [saveStatus, setSaveStatus] = useState('saved'); // 'saved' | 'saving' | 'offline' | 'error'
  const [outboxPendingCount, setOutboxPendingCount] = useState(0);
  const [outboxLastError, setOutboxLastError] = useState('');
  const [isFlushingOutbox, setIsFlushingOutbox] = useState(false);
  const outboxFlushTimerRef = useRef(null);
  const [restoredToast, setRestoredToast] = useState(false);
  const [bloqueToast, setBloqueToast] = useState(null);
  const [syncConfirmedToast, setSyncConfirmedToast] = useState(null);
  const [isOnline, setIsOnline] = useState(true);
  const [lastConfirmedSyncTime, setLastConfirmedSyncTime] = useState(null);
  const [phaseSyncError, setPhaseSyncError] = useState(null);
  const [phaseSyncSuccess, setPhaseSyncSuccess] = useState(false);

  // Hidratación post-montaje en cliente (evita 100% errores de hydration mismatch en Next.js)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    setIsOnline(navigator.onLine);

    try {
      const rawNav = localStorage.getItem(localStorageKey);
      if (rawNav) {
        const parsed = JSON.parse(rawNav);
        if (parsed && typeof parsed === 'object') {
          if (initialDay !== 2 && typeof parsed.selectedBloqueIndex === 'number' && Number.isInteger(parsed.selectedBloqueIndex) && parsed.selectedBloqueIndex >= 0) {
            setSelectedBloqueIndex(parsed.selectedBloqueIndex);
          }
          if (['kihon', 'kumite', 'kata'].includes(parsed.selectedPhase)) {
            setSelectedPhase(parsed.selectedPhase);
          }
          if (typeof parsed.selectedTechniqueIndex === 'number' && Number.isInteger(parsed.selectedTechniqueIndex) && parsed.selectedTechniqueIndex >= 0) {
            setSelectedTechniqueIndex(parsed.selectedTechniqueIndex);
          }
          if (typeof parsed.lastUpdated === 'number') {
            setRestoredToast(true);
          }
        }
      }
    } catch {
      // Silencioso si localStorage no está disponible
    }

    try {
      const rawEvals = localStorage.getItem(localEvaluationsKey);
      if (rawEvals) {
        const parsedEvals = JSON.parse(rawEvals);
        if (parsedEvals && typeof parsedEvals === 'object') {
          setEvaluationsByStudent(prev => {
            const merged = { ...prev };
            Object.entries(parsedEvals).forEach(([sId, cEv]) => {
              merged[sId] = {
                ...(merged[sId] || {}),
                ...cEv,
                scores: { ...(merged[sId]?.scores || {}), ...(cEv.scores || {}) },
                techniqueAverages: { ...(merged[sId]?.techniqueAverages || {}), ...(cEv.techniqueAverages || {}) },
                phaseNotes: { ...(merged[sId]?.phaseNotes || {}), ...(cEv.phaseNotes || {}) }
              };
            });
            latestEvaluationsRef.current = merged;
            return merged;
          });
        }
      }
    } catch {
      // Silencioso
    }

    hasHydratedNavRef.current = true;
  }, [localStorageKey, localEvaluationsKey, initialDay]);

  const effectiveCallIdForOutbox = useMemo(
    () => String(callId || call?._id || call?.id || 'default').trim(),
    [callId, call?._id, call?.id]
  );

  // Motor central de vaciado de cola Dexie -> MongoDB en un único lote atómico vía REST
  const runOutboxSync = useCallback(async ({ timeoutMs = 20000, phaseCompleted = false, completedPhase = null } = {}) => {
    if (typeof window !== 'undefined' && !navigator.onLine) {
      setIsOnline(false);
      setSaveStatus('offline');
      const summary = await getOutboxSummary({
        callId: effectiveCallIdForOutbox,
        evaluatorEmail
      });
      setOutboxPendingCount(summary.pendingCount);
      return {
        success: false,
        offline: true,
        pendingCount: summary.pendingCount,
        error: 'Sin conexión a internet en el dispositivo.'
      };
    }

    isBusySyncingRef.current = true;
    setIsFlushingOutbox(true);
    setSaveStatus('saving');

    try {
      const res = await flushTatamiOutbox({
        callId: effectiveCallIdForOutbox,
        evaluatorEmail,
        evaluatorName: evaluator?.name || 'Sensei Sinodal',
        timeoutMs,
        phaseCompleted,
        completedPhase
      });

      setOutboxPendingCount(res.pendingCount || 0);

      if (res.authRequired) {
        setSaveStatus('error');
        setOutboxLastError(res.error || 'Sesión o PIN expirado.');
        if (res.code === 'PIN_REQUIRED' && typeof onPinRequired === 'function') {
          onPinRequired(res.error);
        } else if (res.code === 'EVALUATOR_NOT_CONVOKED' && typeof onChangeEvaluator === 'function') {
          onChangeEvaluator();
        } else if (typeof window !== 'undefined') {
          window.location.reload();
        }
        return res;
      }

      if (res.success) {
        setIsOnline(true);
        setOutboxLastError('');
        if (res.lastSyncedAt || res.syncedCount > 0) {
          setLastConfirmedSyncTime(res.lastSyncedAt || new Date());
        }

        // Notificar instantáneamente al Monitor del Tribunal (BroadcastChannel + storage) para lectura fresca desde MongoDB
        if (typeof window !== 'undefined' && ((res.syncedCount || 0) > 0 || phaseCompleted)) {
          const syncNotice = {
            callId: effectiveCallIdForOutbox,
            evaluatorEmail,
            evaluatorName: evaluator?.name || 'Sensei Sinodal',
            phaseCompleted: Boolean(phaseCompleted),
            completedPhase: completedPhase || null,
            syncedAt: Date.now()
          };
          try {
            if (typeof BroadcastChannel !== 'undefined') {
              const ch = new BroadcastChannel('iskf-tribunal-sync');
              ch.postMessage(syncNotice);
              ch.close();
            }
          } catch {
            // Ignorar si BroadcastChannel no está disponible
          }
          try {
            localStorage.setItem(`iskf_tribunal_last_sync_${effectiveCallIdForOutbox}`, JSON.stringify(syncNotice));
          } catch {
            // Ignorar
          }
        }

        if ((res.pendingCount || 0) > 0) {
          // El Sensei tocó otra estrella mientras viajaba el lote -> programar nueva pasada inmediata
          setSaveStatus('saving');
          if (outboxFlushTimerRef.current) clearTimeout(outboxFlushTimerRef.current);
          outboxFlushTimerRef.current = setTimeout(() => {
            runOutboxSync({ timeoutMs, phaseCompleted, completedPhase });
          }, 500);
        } else {
          setSaveStatus('saved');
          if ((res.syncedCount || 0) > 0 || phaseCompleted) {
            const syncNow = res.lastSyncedAt || new Date();
            const phaseLabel = completedPhase ? `FASE ${String(completedPhase).toUpperCase()} ` : '';
            setSyncConfirmedToast({
              title: `${phaseLabel}100% Sincronizado con Base de Datos (${syncNow.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })})`,
              desc: phaseCompleted
                ? 'Calificaciones y promedios actualizados en MongoDB y reflejados de inmediato en el Monitor del Tribunal.'
                : `${res.syncedCount} calificación${res.syncedCount > 1 ? 'es confirmadas' : ' confirmada'} en MongoDB y reflejada${res.syncedCount > 1 ? 's' : ''} en vivo en el Monitor del Tribunal.`
            });
          }
        }
      } else {
        const isOff = typeof window !== 'undefined' && !navigator.onLine;
        setIsOnline(!isOff);
        setSaveStatus(isOff ? 'offline' : 'error');
        setOutboxLastError(res.error || 'Error al sincronizar con MongoDB.');
      }

      return res;
    } catch (err) {
      const isOff = typeof window !== 'undefined' && !navigator.onLine;
      setIsOnline(!isOff);
      setSaveStatus(isOff ? 'offline' : 'error');
      const msg = err?.message || 'Error inesperado sincronizando cola IndexedDB.';
      setOutboxLastError(msg);
      const summary = await getOutboxSummary({ callId: effectiveCallIdForOutbox, evaluatorEmail }).catch(() => ({ pendingCount: 1 }));
      setOutboxPendingCount(summary.pendingCount);
      return { success: false, pendingCount: summary.pendingCount, error: msg };
    } finally {
      isBusySyncingRef.current = false;
      setIsFlushingOutbox(false);
    }
  }, [effectiveCallIdForOutbox, evaluatorEmail, evaluator?.name, onPinRequired, onChangeEvaluator]);

  // Hidratación inicial desde Dexie IndexedDB (recupera notas locales tras recarga/corte de red) y auto-flush si hay pendientes
  useEffect(() => {
    let isMounted = true;
    const hydrateFromDexie = async () => {
      try {
        const records = await getOutboxRecordsForCall({
          callId: effectiveCallIdForOutbox,
          evaluatorEmail
        });
        if (!isMounted || !Array.isArray(records) || records.length === 0) return;

        const pending = records.filter(r => r.localVersion > (r.syncedVersion || 0));
        setOutboxPendingCount(pending.length);

        setEvaluationsByStudent(prev => {
          const merged = { ...prev };
          records.forEach(rec => {
            const sId = String(rec.studentId || '').trim();
            if (!sId || !rec.payload) return;
            const prevEv = merged[sId] || {};
            // Si el registro local tiene cambios no sincronizados, prevalece sobre la versión de BD
            const localWins = rec.localVersion > (rec.syncedVersion || 0);
            merged[sId] = localWins
              ? {
                  ...prevEv,
                  ...rec.payload,
                  scores: { ...(prevEv.scores || {}), ...(rec.payload.scores || {}) },
                  techniqueAverages: { ...(prevEv.techniqueAverages || {}), ...(rec.payload.techniqueAverages || {}) },
                  observations: { ...(prevEv.observations || {}), ...(rec.payload.observations || {}) },
                  phaseNotes: { ...(prevEv.phaseNotes || {}), ...(rec.payload.phaseNotes || {}) },
                  phaseAverages: { ...(prevEv.phaseAverages || {}), ...(rec.payload.phaseAverages || {}) },
                  phaseAdjustments: { ...(prevEv.phaseAdjustments || {}), ...(rec.payload.phaseAdjustments || {}) },
                  phaseScores: { ...(prevEv.phaseScores || {}), ...(rec.payload.phaseScores || {}) }
                }
              : {
                  ...rec.payload,
                  ...prevEv,
                  scores: { ...(rec.payload.scores || {}), ...(prevEv.scores || {}) },
                  techniqueAverages: { ...(rec.payload.techniqueAverages || {}), ...(prevEv.techniqueAverages || {}) },
                  observations: { ...(rec.payload.observations || {}), ...(prevEv.observations || {}) },
                  phaseNotes: { ...(rec.payload.phaseNotes || {}), ...(prevEv.phaseNotes || {}) }
                };
          });
          latestEvaluationsRef.current = merged;
          return merged;
        });

        if (pending.length > 0 && (typeof navigator === 'undefined' || navigator.onLine)) {
          runOutboxSync();
        }
      } catch (err) {
        console.debug('Error hidratando cola Dexie:', err);
      }
    };

    hydrateFromDexie();
    return () => {
      isMounted = false;
      if (outboxFlushTimerRef.current) {
        clearTimeout(outboxFlushTimerRef.current);
      }
    };
  }, [effectiveCallIdForOutbox, evaluatorEmail, runOutboxSync]);

  // Auto-ocultar notificación de restauración
  useEffect(() => {
    if (restoredToast) {
      const t = setTimeout(() => setRestoredToast(false), 4000);
      return () => clearTimeout(t);
    }
  }, [restoredToast]);

  // Auto-ocultar notificación de cambio de bloque
  useEffect(() => {
    if (bloqueToast) {
      const t = setTimeout(() => setBloqueToast(null), 3800);
      return () => clearTimeout(t);
    }
  }, [bloqueToast]);

  // Auto-ocultar alerta de confirmación de sincronización con MongoDB
  useEffect(() => {
    if (syncConfirmedToast) {
      const t = setTimeout(() => setSyncConfirmedToast(null), 4200);
      return () => clearTimeout(t);
    }
  }, [syncConfirmedToast]);

  // Detector de conectividad + motor de reintento automático anti "lie-fi" (solo si hay pendientes en Dexie)
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      runOutboxSync();
    };
    const handleOffline = () => {
      setIsOnline(false);
      setSaveStatus('offline');
    };
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible' && outboxPendingCount > 0) {
        runOutboxSync();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);

    // Si hay notas pendientes en Dexie, reintentar automáticamente cada 8 segundos si no hay otro guardado activo
    let retryInterval = null;
    if (outboxPendingCount > 0) {
      retryInterval = setInterval(() => {
        if (isBusySyncingRef.current) return;
        if (typeof navigator === 'undefined' || navigator.onLine) {
          runOutboxSync();
        }
      }, 8000);
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (retryInterval) clearInterval(retryInterval);
    };
  }, [outboxPendingCount, runOutboxSync]);

  // Advertencia de salida si hay calificaciones pendientes en Dexie sin subir a MongoDB
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (saveStatus === 'saving' || outboxPendingCount > 0) {
        e.preventDefault();
        e.returnValue = 'Tienes notas pendientes de sincronizar con el servidor.';
        return e.returnValue;
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [saveStatus, outboxPendingCount]);

  // Estudiantes de el bloque activa respetando fielmente el orden específico fijado por el admin
  const activeBloque = bloques[selectedBloqueIndex] || bloques[0] || null;
  const bloqueStudents = useMemo(() => {
    // Si no se han definido bloques (examen sin bloques), se muestran todos los alumnos convocados
    if (!bloques || bloques.length === 0) {
      return [...liveStudents].sort(compareStudentsForExam);
    }
    if (!activeBloque) return [];
    if (!Array.isArray(activeBloque.studentIds) || activeBloque.studentIds.length === 0) {
      return [];
    }

    const studentMap = new Map();
    (liveStudents || []).forEach(s => {
      studentMap.set(String(s._id || s.id), s);
    });

    // Mapear respetando estrictamente el orden configurado por el admin en el bloque
    const orderedList = activeBloque.studentIds
      .map(id => studentMap.get(String(id)))
      .filter(Boolean);

    return orderedList;
  }, [activeBloque, liveStudents, bloques]);

  // Fase oficial de evaluación ISKF (estrictamente Kihon, Kumite y Kata)
  const effectivePhase = ['kihon', 'kumite', 'kata'].includes(selectedPhase) ? selectedPhase : 'kihon';

  // Obtener la secuencia exacta de técnicas oficiales para cada estudiante según su propio temario
  const getStudentTechniques = useCallback((student, phase = effectivePhase) => {
    if (!student) return DEFAULT_TECHNIQUES[phase] || [];
    const syl = getStudentSyllabus(student);
    if (!syl) return DEFAULT_TECHNIQUES[phase] || [];

    if (phase === 'aspectos') {
      const list = [];
      (syl.technicalAspects || []).forEach((asp, aIdx) => {
        const cat = (asp.category || '').toLowerCase();
        if (['tsuki', 'uke', 'dachi', 'geri', 'kata', 'kumite'].includes(cat)) return;
        const isSec2 = ['physical', 'mental', 'do'].includes(cat);
        const validPoints = (asp.points || []).filter(p => {
          if (!p) return false;
          if (!isSec2) return true;
          if (typeof p === 'object') return Boolean(p.isEvaluable || p.evaluableInExam || p.evaluable);
          return false;
        });
        if (isSec2 && validPoints.length === 0) return;
        list.push({
          id: asp.id || asp.category || `asp_${aIdx}`,
          name: asp.title || `Aspecto ${aIdx + 1}`,
          stance: asp.subtitle || asp.categoryLabel || 'Aspecto Normativo Oficial',
          direction: `${validPoints.length} parámetros evaluables`,
          repetitions: validPoints.length,
          notes: asp.subtitle || '',
          aspectObj: asp
        });
      });
      return list;
    }

    const list = [];
    (syl.techniques || []).forEach((t, tIdx) => {
      const group = (t.group || t.phase || 'kihon').toLowerCase();
      if (group === phase.toLowerCase()) {
        list.push({
          id: t.id || `tech_${student._id || student.id}_${tIdx}`,
          canonKey: getCanonicalTechKey(t.name || t.id),
          name: t.name,
          stance: t.stance || '',
          direction: t.direction || '',
          repetitions: t.repetitions || 3,
          notes: t.notes || '',
          embusen: t.embusen || '',
          order: t.order !== undefined ? t.order : tIdx
        });
      }
    });

    list.sort((a, b) => (a.order || 0) - (b.order || 0));

    return list.length > 0 ? list : (DEFAULT_TECHNIQUES[phase] || []);
  }, [effectivePhase, getStudentSyllabus]);

  // Máximo número de pasos/técnicas en la fase actual entre todos los karatecas en tatami
  const maxTechniquesInPhase = useMemo(() => {
    if (!bloqueStudents || bloqueStudents.length === 0) return 1;
    return Math.max(...bloqueStudents.map(st => getStudentTechniques(st, effectivePhase).length), 1);
  }, [bloqueStudents, getStudentTechniques, effectivePhase]);

  // Técnicas consolidadas de referencia
  const bloqueTechniques = useMemo(() => {
    if (bloqueStudents.length > 0) {
      return getStudentTechniques(bloqueStudents[0], effectivePhase);
    }
    return DEFAULT_TECHNIQUES[effectivePhase] || DEFAULT_TECHNIQUES.kihon;
  }, [bloqueStudents, getStudentTechniques, effectivePhase]);

  // Técnica activa de referencia
  const activeTechnique = useMemo(() => {
    return bloqueTechniques[selectedTechniqueIndex] || bloqueTechniques[0] || { id: 't1', name: 'Técnica de Evaluación' };
  }, [bloqueTechniques, selectedTechniqueIndex]);
  const activeTechKey = activeTechnique.id || activeTechnique.name || `tech_${selectedTechniqueIndex}`;

  // Helper para resolver los criterios o aspectos técnicos configurados en el temario según cinturón
  const getStudentCriteriaForPhase = useCallback((student, phase, technique) => {
    const syl = getStudentSyllabus(student);
    const sylAspects = Array.isArray(syl?.technicalAspects) ? syl.technicalAspects : [];

    const estadoFisicoMentalAspect = sylAspects.find(a => (a.category || a.id || '').toLowerCase() === 'estado_fisico_mental' || (a.category || a.id || '').toLowerCase().includes('estado_fisico_mental'));
    const physicalAspect = sylAspects.find(a => (a.category || a.id || '').toLowerCase().includes('physical'));
    const mentalAspect = sylAspects.find(a => (a.category || a.id || '').toLowerCase().includes('mental'));
    const doAspect = sylAspects.find(a => (a.category || a.id || '').toLowerCase().includes('do'));

    // 1. Fase de Aspectos Generales (Parámetros Normativos Oficiales)
    if (phase === 'aspectos') {
      const activeAspId = (technique?.id || '').toLowerCase();
      const matchedAsp = sylAspects.find(a =>
        (a.id || '').toLowerCase() === activeAspId ||
        (a.category || '').toLowerCase() === activeAspId ||
        (a.title || '').toLowerCase() === (technique?.name || '').toLowerCase()
      );

      if (matchedAsp && Array.isArray(matchedAsp.points) && matchedAsp.points.length > 0) {
        const isSec2 = ['physical', 'mental', 'do', 'estado_fisico_mental'].includes((matchedAsp.category || '').toLowerCase());
        const points = matchedAsp.points.map((p, pIdx) => parseAspectPoint(p, pIdx, matchedAsp.category || 'asp', isSec2)).filter(Boolean);
        if (points.length > 0) return points;
      }

      // Fallback combinando físico, mental y do si no hay bloque exacto (sólo evaluables)
      const fallbackPoints = [];
      [estadoFisicoMentalAspect, physicalAspect, mentalAspect, doAspect].filter(Boolean).forEach(asp => {
        (asp.points || []).forEach((p, pIdx) => {
          const parsed = parseAspectPoint(p, pIdx, asp.category || 'asp', true);
          if (parsed) fallbackPoints.push(parsed);
        });
      });
      if (fallbackPoints.length > 0) return fallbackPoints.slice(0, 5);

      return [
        { key: 'rei', label: 'Protocolo y Etiqueta (Rei)', short: 'Etiqueta / Rei', desc: 'Saludo marcial, respeto y actitud en el tatami', rawText: 'Protocolo y Etiqueta' },
        { key: 'zanshin', label: 'Zanshin y Atención Alerta', short: 'Zanshin', desc: 'Espíritu alerta permanente antes y después de cada técnica', rawText: 'Zanshin' },
        { key: 'kiai', label: 'Kiai y Determinación', short: 'Kiai / Valor', desc: 'Grito marcial potente sincronizado con el Kime', rawText: 'Kiai' }
      ];
    }

    // 2. Fase de Kata (10 Criterios Oficiales WKF de la Federación Mundial de Karate)
    if (phase === 'kata') {
      const kataAspect = sylAspects.find(a => (a.category || a.id || '').toLowerCase().includes('kata'));
      const rawPoints = (kataAspect && Array.isArray(kataAspect.points) && kataAspect.points.length > 0)
        ? kataAspect.points
        : DEFAULT_KATA_WKF_POINTS;

      const KATA_ICONS = ['🦵', '🥋', '🔄', '⏱️', '🫁', '🎯', '📜', '💪', '⚡', '⚖️'];

      return rawPoints.map((p, pIdx) => {
        const rawText = typeof p === 'object' && p !== null ? (p.text || p.point || p.rawText || '') : String(p || '');
        if (!rawText.trim()) return null;

        let short = rawText;
        if (rawText.includes('(')) {
          short = rawText.split('(')[0].trim();
        } else if (rawText.includes(':')) {
          short = rawText.split(':')[0].trim();
        }

        const icon = KATA_ICONS[pIdx % KATA_ICONS.length] || '📜';

        return {
          key: `kata_${pIdx}`,
          category: 'kata',
          categoryTitle: 'Kata WKF',
          categoryIcon: icon,
          categoryBadge: 'bg-purple-500/20 text-purple-300 border-purple-500/40',
          pointIndex: pIdx,
          label: rawText,
          short: `${icon} ${short}`,
          desc: rawText,
          rawText
        };
      }).filter(Boolean);
    }

    // 3. Fase de Kumite (Criterios Oficiales de Combate Tradicional ISKF)
    if (phase === 'kumite') {
      const kumiteAspect = sylAspects.find(a => (a.category || a.id || '').toLowerCase().includes('kumite'));
      const rawPoints = (kumiteAspect && Array.isArray(kumiteAspect.points) && kumiteAspect.points.length > 0)
        ? kumiteAspect.points
        : DEFAULT_KUMITE_POINTS;

      const KUMITE_ICONS = ['📏', '🛡️', '⏱️', '🛑', '🎯', '⚔️', '💥', '👁️'];

      return rawPoints.map((p, pIdx) => {
        const rawText = typeof p === 'object' && p !== null ? (p.text || p.point || p.rawText || '') : String(p || '');
        if (!rawText.trim()) return null;

        let short = rawText;
        if (rawText.includes('(')) {
          short = rawText.split('(')[0].trim();
        } else if (rawText.includes(':')) {
          short = rawText.split(':')[0].trim();
        }

        const icon = KUMITE_ICONS[pIdx % KUMITE_ICONS.length] || '⚔️';

        return {
          key: `kumite_${pIdx}`,
          category: 'kumite',
          categoryTitle: 'Kumite',
          categoryIcon: icon,
          categoryBadge: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
          pointIndex: pIdx,
          label: rawText,
          short: `${icon} ${short}`,
          desc: rawText,
          rawText
        };
      }).filter(Boolean);
    }

    // 4. Fase de Kihon: Cada aspecto registrado en la base de datos ordenado por Piernas, Tronco, Brazos y Físico/Mental
    const CANONICAL_ORDER = ['piernas', 'tronco', 'brazos', 'estado_fisico_mental'];
    const allKihonCriteria = [];

    CANONICAL_ORDER.forEach(catKey => {
      const matchedAspect = sylAspects.find(a => {
        const cat = (a.category || a.id || '').toLowerCase();
        return cat === catKey || cat.includes(catKey);
      });

      const pointsList = Array.isArray(matchedAspect?.points) && matchedAspect.points.length > 0
        ? matchedAspect.points
        : (DEFAULT_KIHON_PILLARS_POINTS[catKey] || []);

      const catMeta = {
        piernas: { title: 'Piernas', icon: '🦵', badge: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
        tronco: { title: 'Tronco', icon: '🥋', badge: 'bg-blue-500/20 text-blue-300 border-blue-500/40' },
        brazos: { title: 'Brazos', icon: '🥊', badge: 'bg-purple-500/20 text-purple-300 border-purple-500/40' },
        estado_fisico_mental: { title: 'Físico / Mental', icon: '⚡', badge: 'bg-amber-500/20 text-amber-300 border-amber-500/40' }
      }[catKey] || { title: catKey, icon: '🥋', badge: 'bg-slate-800 text-slate-300 border-slate-700' };

      pointsList.forEach((p, pIdx) => {
        const rawText = typeof p === 'object' && p !== null ? (p.text || p.point || p.rawText || '') : String(p || '');
        if (!rawText.trim()) return;

        allKihonCriteria.push({
          key: `${catKey}_${pIdx}`,
          category: catKey,
          categoryTitle: catMeta.title,
          categoryIcon: catMeta.icon,
          categoryBadge: catMeta.badge,
          pointIndex: pIdx,
          label: rawText,
          short: `${catMeta.icon} ${catMeta.title} #${pIdx + 1}`,
          desc: rawText,
          rawText
        });
      });
    });

    if (allKihonCriteria.length > 0) {
      return allKihonCriteria;
    }

    return [];
  }, [getStudentSyllabus]);

  // Agrupar los estudiantes de el bloque activa por su respectivo cinturón / temario oficial
  const beltGroups = useMemo(() => {
    if (!bloqueStudents || bloqueStudents.length === 0) return [];
    const groupsMap = new Map();

    bloqueStudents.forEach(student => {
      const syl = getStudentSyllabus(student);
      const key = String(syl?._id || syl?.id || student.currentRank || 'general');
      if (!groupsMap.has(key)) {
        const studentTechs = getStudentTechniques(student, effectivePhase);
        groupsMap.set(key, {
          key,
          syllabus: syl,
          rankLabel: student.currentRank || syl?.currentRank || syl?.name || 'Cinturón Oficial',
          targetRankLabel: syl?.targetRank || student.targetRank || '',
          techniques: studentTechs,
          students: []
        });
      }
      groupsMap.get(key).students.push(student);
    });

    const groups = Array.from(groupsMap.values());
    // Ordenar grupos de cinturón: 10° Kyu (Blanca) -> 9° Kyu (Amarilla) -> 8° Kyu (Naranja)... -> Dan (Negra)
    groups.sort((a, b) => {
      const orderA = getRankSortOrder(a.rankLabel || a.syllabus?.currentRank || '');
      const orderB = getRankSortOrder(b.rankLabel || b.syllabus?.currentRank || '');
      return orderA - orderB;
    });

    // Los estudiantes dentro de cada grupo conservan el orden exacto de el bloque
    return groups;
  }, [bloqueStudents, getStudentSyllabus, getStudentTechniques, effectivePhase]);

  // Número máximo de pasos/técnicas entre todos los grupos de cinturones en tatami
  const totalPhaseSteps = useMemo(() => {
    if (beltGroups.length === 0) return 1;
    const maxTechs = Math.max(...beltGroups.map(g => g.techniques.length), 1);
    // En Kata cada paso corresponde exactamente a 1 Kata (Kata 1, Kata 2, ...) sin paso fantasma extra
    if (effectivePhase === 'kata') return maxTechs;
    return maxTechs + 1;
  }, [beltGroups, effectivePhase]);

  // Desglose independiente de cada Kata del estudiante (Kata 1 usa 'kata_*', Kata 2 usa 'kata2_*', etc.)
  const getStudentKataBreakdown = useCallback((student, scoresOverride = null) => {
    const sId = String(student?._id || student?.id || '');
    const ev = latestEvaluationsRef.current[sId] || evaluationsByStudent[sId] || {};
    const scores = scoresOverride || ev.scores || {};
    const studentKatas = getStudentTechniques(student, 'kata');
    const kataCriteria = getStudentCriteriaForPhase(student, 'kata');

    const effectiveKatas = Array.isArray(studentKatas) && studentKatas.length > 0
      ? studentKatas
      : [{ id: 'kata-1', name: 'Kata Oficial' }];

    const katas = effectiveKatas.map((kt, kIdx) => {
      const prefix = kIdx === 0 ? 'kata' : `kata${kIdx + 1}`;
      let totalStars = 0;
      let isEvaluated = false;

      if (Array.isArray(kataCriteria) && kataCriteria.length > 0) {
        kataCriteria.forEach((c) => {
          const ck = `${prefix}_${c.key}`;
          if (scores[ck] !== undefined) {
            totalStars += Number(scores[ck]);
            isEvaluated = true;
          } else if (kIdx === 0 && scores[`kata_rubric_${c.key}`] !== undefined) {
            totalStars += Number(scores[`kata_rubric_${c.key}`]);
            isEvaluated = true;
          } else if (kIdx === 0 && scores[c.key] !== undefined) {
            totalStars += Number(scores[c.key]);
            isEvaluated = true;
          } else {
            totalStars += 10;
          }
        });
        const starAvg = totalStars / kataCriteria.length;
        return {
          index: kIdx,
          prefix,
          id: kt.id || `kata-${kIdx + 1}`,
          name: kt.name || `Kata ${kIdx + 1}`,
          starAvg,
          score: Math.round(starAvg * 10),
          isEvaluated
        };
      }

      return {
        index: kIdx,
        prefix,
        id: kt.id || `kata-${kIdx + 1}`,
        name: kt.name || `Kata ${kIdx + 1}`,
        starAvg: 10,
        score: 100,
        isEvaluated: false
      };
    });

    // Si solo algunos Katas fueron evaluados todavía (ej. Kata 1 = 86%, Kata 2 aún sin iniciar),
    // promediar únicamente los Katas ya evaluados para no inflar Kata 1 con un 100% sin calificar de Kata 2.
    const evaluatedKatas = katas.filter((k) => k.isEvaluated);
    const poolForAverage = evaluatedKatas.length > 0 ? evaluatedKatas : katas;

    const averageScore = poolForAverage.length > 0
      ? Math.round(poolForAverage.reduce((acc, k) => acc + k.score, 0) / poolForAverage.length)
      : 100;

    return {
      katas,
      averageScore,
      allKatasAverage: katas.length > 0 ? Math.round(katas.reduce((acc, k) => acc + k.score, 0) / katas.length) : 100,
      isEvaluated: evaluatedKatas.length > 0,
      count: kataCriteria?.length || 0
    };
  }, [evaluationsByStudent, getStudentTechniques, getStudentCriteriaForPhase]);

  const isFinalCriteriaStep = useMemo(() => {
    if (beltGroups.length === 0) return false;
    const maxTechs = Math.max(...beltGroups.map(g => g.techniques.length), 1);
    return selectedTechniqueIndex >= maxTechs;
  }, [beltGroups, selectedTechniqueIndex]);

  // Guardar estado de navegación en localStorage (solo después de hidratar el estado previo del cliente)
  useEffect(() => {
    if (!hasHydratedNavRef.current) return;
    try {
      localStorage.setItem(localStorageKey, JSON.stringify({
        selectedBloqueIndex,
        selectedPhase,
        selectedTechniqueIndex,
        lastUpdated: Date.now()
      }));
    } catch (err) {
      console.debug('Error en localStorage:', err);
    }
  }, [localStorageKey, selectedBloqueIndex, selectedPhase, selectedTechniqueIndex]);

  // Debounce refs y caché acumulada por estudiante para autoguardado atómico con reintento automático
  const saveTimeoutRefs = useRef({});
  const latestEvaluationsRef = useRef({});

  // Mantener ref sincronizada con las evaluaciones completas en memoria
  useEffect(() => {
    latestEvaluationsRef.current = evaluationsByStudent;
  }, [evaluationsByStudent]);

  // Guardado atómico de calificación por estudiante con fusión acumulada y retry automático
  const persistStudentGrade = useCallback((studentId, newEvalData, studentObj) => {
    if (!studentId || !evaluatorEmail) return;

    setEvaluationsByStudent(prev => {
      const prevStudentEval = prev[studentId] || {};
      const updatedStudentEval = {
        ...prevStudentEval,
        ...newEvalData,
        scores: {
          ...(prevStudentEval.scores || {}),
          ...(newEvalData.scores || {})
        },
        techniqueAverages: {
          ...(prevStudentEval.techniqueAverages || {}),
          ...(newEvalData.techniqueAverages || {})
        },
        observations: {
          ...(prevStudentEval.observations || {}),
          ...(newEvalData.observations || {})
        },
        phaseNotes: {
          ...(prevStudentEval.phaseNotes || {}),
          ...(newEvalData.phaseNotes || {})
        },
        phaseAverages: {
          ...(prevStudentEval.phaseAverages || {}),
          ...(newEvalData.phaseAverages || {})
        },
        phaseAdjustments: {
          ...(prevStudentEval.phaseAdjustments || {}),
          ...(newEvalData.phaseAdjustments || {})
        },
        phaseScores: {
          ...(prevStudentEval.phaseScores || {}),
          ...(newEvalData.phaseScores || {})
        }
      };

      const updatedMap = {
        ...prev,
        [studentId]: updatedStudentEval
      };

      latestEvaluationsRef.current = updatedMap;

      // Respaldo sincrónico inmediato en localStorage para evitar pérdida de datos si se cambia de viñeta
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(localEvaluationsKey, JSON.stringify(updatedMap));
        } catch (e) {
          console.debug('Error en localStorage evals:', e);
        }
      }

      return updatedMap;
    });

    setSaveStatus('saving');

    if (saveTimeoutRefs.current[studentId]) {
      clearTimeout(saveTimeoutRefs.current[studentId]);
      delete saveTimeoutRefs.current[studentId];
    }

    const targetStudentObj = studentObj || liveStudents.find(s => String(s._id || s.id) === String(studentId));
    const stSyllabus = getStudentSyllabus(targetStudentObj);
    const latestStudentEval = latestEvaluationsRef.current[studentId] || newEvalData;

    // 1. Persistencia transaccional inmediata en Dexie IndexedDB (0 bloqueo de UI, versión monotónica)
    enqueueGradeUpdate({
      callId: effectiveCallIdForOutbox,
      evaluatorEmail,
      evaluatorName: evaluator?.name || 'Sensei Sinodal',
      studentId: String(studentId).trim(),
      studentName: targetStudentObj?.name || '',
      syllabusId: String(stSyllabus?._id || stSyllabus?.id || 'general').trim(),
      syllabusName: String(stSyllabus?.name || 'Temario Oficial ISKF'),
      evalData: latestStudentEval
    }).then((qRes) => {
      if (qRes?.ok) {
        setOutboxPendingCount(qRes.pendingCount);
      }
      // 2. Vaciar la cola en lote debounced (450ms) para agrupar toques rápidos en una sola petición HTTP
      if (outboxFlushTimerRef.current) {
        clearTimeout(outboxFlushTimerRef.current);
      }
      outboxFlushTimerRef.current = setTimeout(() => {
        runOutboxSync();
      }, 450);
    });
  }, [evaluatorEmail, evaluator, getStudentSyllabus, liveStudents, effectiveCallIdForOutbox, localEvaluationsKey, runOutboxSync]);

  // Calificar un criterio específico para un karateca con estrellas (1 a 5)
  const handleRateStudentCriterion = (student, criterionKey, scoreVal) => {
    // Retroalimentación háptica instantánea en dispositivos táctiles
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      try { 
        navigator.vibrate(25); 
      } catch (err) {
        console.debug('Vibration not supported or denied:', err);
      }
    }
    const sId = String(student._id || student.id);
    const prevEval = evaluationsByStudent[sId] || {
      scores: {},
      techniqueAverages: {},
      phaseAverages: {},
      phaseScores: {},
      phaseAdjustments: {},
      observations: {},
      percentage: 100,
      isPassed: true,
      notes: ''
    };
    const prevScores = { ...(prevEval.scores || {}) };

    prevScores[criterionKey] = Number(scoreVal);

    const scoreValues = Object.values(prevScores).filter(v => typeof v === 'number' && v > 0);
    const sum = scoreValues.reduce((acc, v) => acc + v, 0);

    // Determinar con precisión a qué fase corresponde este criterio (incluyendo Kata 2, Kata 3: kata2_*, kata3_*)
    let currentPhase = (effectivePhase || 'kihon').toLowerCase();
    if (criterionKey.startsWith('kihon_')) currentPhase = 'kihon';
    else if (criterionKey.startsWith('kata_') || /^kata\d+_/.test(criterionKey)) currentPhase = 'kata';
    else if (criterionKey.startsWith('kumite_')) currentPhase = 'kumite';

    // Determinar técnica objetivo
    let targetTechKey = activeTechKey;
    if (criterionKey.startsWith('aspect_')) {
      const parts = criterionKey.split('_');
      if (parts.length >= 3) {
        targetTechKey = parts.slice(1, -1).join('_');
      }
    } else if (criterionKey.includes('_')) {
      const lastUnderscore = criterionKey.lastIndexOf('_');
      targetTechKey = criterionKey.substring(0, lastUnderscore);
    }

    const updatedPhaseAverages = { ...(prevEval.phaseAverages || {}) };
    const updatedPhaseScores = { ...(prevEval.phaseScores || {}) };
    const updatedPhaseAdjustments = {
      ...(prevEval.phaseAdjustments || {}),
      // Al modificar cualquier estrella de la fase, el puntaje vuelve al promedio exacto de estrellas (sin arrastre de ajustes viejos)
      [currentPhase]: 0
    };
    const updatedTechniqueAverages = { ...(prevEval.techniqueAverages || {}) };

    // Calcular la nota base y nota final directamente de las estrellas de la fase actual
    if (currentPhase === 'kata') {
      const kataBreak = getStudentKataBreakdown(student, prevScores);
      const phaseBase = kataBreak.averageScore;
      updatedPhaseAverages.kata = phaseBase;
      updatedPhaseScores.kata = phaseBase;
      updatedTechniqueAverages.kata = Number((phaseBase / 10).toFixed(1));
      kataBreak.katas.forEach((kt) => {
        updatedTechniqueAverages[kt.id] = Number(kt.starAvg.toFixed(1));
        updatedTechniqueAverages[kt.prefix] = Number(kt.starAvg.toFixed(1));
      });
    } else {
      const phaseCriteria = getStudentCriteriaForPhase(student, currentPhase);
      if (Array.isArray(phaseCriteria) && phaseCriteria.length > 0) {
        let totalStars = 0;
        phaseCriteria.forEach(c => {
          const ck = `${currentPhase}_${c.key}`;
          if (prevScores[ck] !== undefined) {
            totalStars += Number(prevScores[ck]);
          } else if (prevScores[`${currentPhase}_rubric_${c.key}`] !== undefined) {
            totalStars += Number(prevScores[`${currentPhase}_rubric_${c.key}`]);
          } else if (prevScores[c.key] !== undefined) {
            totalStars += Number(prevScores[c.key]);
          } else {
            totalStars += 10; // Las estrellas no modificadas inician al 100% (10/10)
          }
        });
        const starAvg = totalStars / phaseCriteria.length;
        const phaseBase = Math.round(starAvg * 10);
        const phaseFinal = Math.min(100, Math.max(0, phaseBase));

        updatedPhaseAverages[currentPhase] = phaseBase;
        updatedPhaseScores[currentPhase] = phaseFinal;
        updatedTechniqueAverages[currentPhase] = Number(starAvg.toFixed(1));
        updatedTechniqueAverages[targetTechKey] = Number(starAvg.toFixed(1));
      }
    }

    // Calcular promedio general equilibrado entre las fases evaluadas
    const phases = ['kihon', 'kata', 'kumite'];
    const activePhasesScores = [];

    phases.forEach(p => {
      if (p === 'kata') {
        const kb = getStudentKataBreakdown(student, prevScores);
        const pAdj = p === currentPhase ? 0 : Number(updatedPhaseAdjustments?.kata || 0);
        const pFinal = Math.min(100, Math.max(0, kb.averageScore + pAdj));
        if (p === currentPhase || kb.isEvaluated || prevEval.phaseScores?.kata !== undefined) {
          activePhasesScores.push(pFinal);
        }
        return;
      }

      const pCriteria = getStudentCriteriaForPhase(student, p);
      if (!Array.isArray(pCriteria) || pCriteria.length === 0) return;

      let hasMod = false;
      let pTotal = 0;
      pCriteria.forEach(c => {
        const ck = `${p}_${c.key}`;
        if (prevScores[ck] !== undefined) {
          hasMod = true;
          pTotal += Number(prevScores[ck]);
        } else if (prevScores[`${p}_rubric_${c.key}`] !== undefined) {
          hasMod = true;
          pTotal += Number(prevScores[`${p}_rubric_${c.key}`]);
        } else if (prevScores[c.key] !== undefined) {
          hasMod = true;
          pTotal += Number(prevScores[c.key]);
        } else {
          pTotal += 10;
        }
      });

      const pStarAvg = pTotal / pCriteria.length;
      const pBase = Math.round(pStarAvg * 10);
      const pAdj = p === currentPhase ? 0 : Number(updatedPhaseAdjustments?.[p] || 0);
      const pFinal = Math.min(100, Math.max(0, pBase + pAdj));

      // Se considera activa si es la fase actual evaluada, si tiene modificación o si ya tenía nota previa guardada
      if (p === currentPhase || hasMod || prevEval.phaseScores?.[p] !== undefined) {
        activePhasesScores.push(pFinal);
      }
    });

    const percentage = activePhasesScores.length > 0
      ? Math.round(activePhasesScores.reduce((acc, v) => acc + v, 0) / activePhasesScores.length)
      : (updatedPhaseScores[currentPhase] || 100);

    const targetKyu = student?.targetRank || student?.currentRank;
    const minPassing = getMinPassingScore(targetKyu, gradeConfig);
    const isPassed = percentage >= minPassing;

    const updatedData = {
      ...prevEval,
      scores: prevScores,
      techniqueAverages: updatedTechniqueAverages,
      phaseAverages: updatedPhaseAverages,
      phaseAdjustments: updatedPhaseAdjustments,
      phaseScores: updatedPhaseScores,
      percentage,
      pointsEarned: sum,
      pointsPossible: scoreValues.length * 10,
      isPassed
    };

    // Si la celda estaba marcada como faltante, removerla de unratedStarKeys
    const cellKey = `${sId}__${criterionKey}`;
    setUnratedStarKeys(prev => {
      if (!prev.has(cellKey)) return prev;
      const next = new Set(prev);
      next.delete(cellKey);
      if (next.size === 0) {
        setValidationWarning(null);
      }
      return next;
    });

    persistStudentGrade(sId, updatedData, student);
  };

  // Manejo de clic simple y doble clic para calificar con estrellas enteras o medias estrellas (1 a 10)
  const handleStarClick = (student, criterionKey, starVal, e) => {
    e?.preventDefault?.();
    const cellKey = `${student._id || student.id}__${criterionKey}`;
    const now = Date.now();
    const tracker = starClickTrackerRef.current[cellKey] || { time: 0, star: null, initialVal: 0 };
    const isQuickSecondClick = tracker.star === starVal && (now - tracker.time < 350);

    const sId = String(student._id || student.id);
    const ev = evaluationsByStudent[sId] || { scores: {} };
    const currentVal = Number(ev.scores?.[criterionKey] ?? 0);

    if (isQuickSecondClick) {
      // Segundo clic rápido en la misma estrellita (doble clic)
      // Alterna entre media estrella (starVal - 0.5) y estrella completa (starVal)
      const baseVal = tracker.initialVal;
      const targetVal = (baseVal === starVal - 0.5 || currentVal === starVal - 0.5)
        ? starVal
        : starVal - 0.5;

      starClickTrackerRef.current[cellKey] = { time: 0, star: null, initialVal: targetVal };
      handleRateStudentCriterion(student, criterionKey, targetVal);
    } else {
      // Clic normal: registrar estado previo y aplicar estrella completa
      starClickTrackerRef.current[cellKey] = { time: now, star: starVal, initialVal: currentVal };
      handleRateStudentCriterion(student, criterionKey, starVal);
    }
  };

  const handleStarDoubleClick = (student, criterionKey, starVal, e) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    const cellKey = `${student._id || student.id}__${criterionKey}`;
    const sId = String(student._id || student.id);
    const ev = evaluationsByStudent[sId] || { scores: {} };
    const currentVal = Number(ev.scores?.[criterionKey] ?? 0);
    // Doble clic explícito: alternar entre estrella completa y media estrella
    const targetVal = currentVal === starVal ? starVal - 0.5 : (currentVal === starVal - 0.5 ? starVal : starVal - 0.5);
    starClickTrackerRef.current[cellKey] = { time: 0, star: null, initialVal: targetVal };
    handleRateStudentCriterion(student, criterionKey, targetVal);
  };

  // Abrir modal de observaciones configurando la fase activa por defecto
  const handleOpenObsModal = (student) => {
    setActiveObsStudent(student);
    const sSyl = getStudentSyllabus(student);
    const studentKatas = (sSyl?.techniques || []).filter(t => (t.group || t.phase || '').toLowerCase() === 'kata');
    if (effectivePhase === 'kata' && studentKatas.length > 1) {
      const sId = String(student._id || student.id);
      const activeIdx = studentTechOverrides[sId] !== undefined ? studentTechOverrides[sId] : selectedTechniqueIndex;
      setObsModalPhase(activeIdx === 1 ? 'kata_2' : 'kata');
    } else {
      setObsModalPhase(effectivePhase);
    }
  };

  // Actualizar notas de texto para un estudiante por fase (Kihon, Kata, Kumite, etc.)
  const handleUpdateStudentNotes = (student, text, phase = obsModalPhase || effectivePhase) => {
    const sId = String(student._id || student.id);
    const prevEval = evaluationsByStudent[sId] || {
      scores: {},
      techniqueAverages: {},
      observations: {},
      percentage: 0,
      isPassed: false,
      notes: '',
      phaseNotes: {}
    };

    const updatedPhaseNotes = {
      ...(prevEval.phaseNotes || {}),
      [phase]: text
    };

    // Sincronizar un resumen combinado para notes general
    const parts = [];
    if (updatedPhaseNotes.kihon?.trim()) parts.push(`• [Kihon]:\n${updatedPhaseNotes.kihon.trim()}`);
    if (updatedPhaseNotes.kata?.trim()) parts.push(`• [Kata 1]:\n${updatedPhaseNotes.kata.trim()}`);
    if (updatedPhaseNotes.kata_2?.trim()) parts.push(`• [Kata 2]:\n${updatedPhaseNotes.kata_2.trim()}`);
    if (updatedPhaseNotes.kumite?.trim()) parts.push(`• [Kumite]:\n${updatedPhaseNotes.kumite.trim()}`);
    if (updatedPhaseNotes.aspectos?.trim()) parts.push(`• [Aspectos]:\n${updatedPhaseNotes.aspectos.trim()}`);
    const combinedNotes = parts.join('\n\n');

    const updatedEval = {
      ...prevEval,
      phaseNotes: updatedPhaseNotes,
      finalComments: updatedPhaseNotes.promedio_final !== undefined ? updatedPhaseNotes.promedio_final : (prevEval.finalComments || ''),
      notes: combinedNotes
    };

    persistStudentGrade(sId, updatedEval, student);
  };

  // Helper para insertar automáticamente viñetas (•) al presionar Enter en el área de notas
  const handleNotesKeyDown = (e, student, currentNotes, phase = obsModalPhase || effectivePhase) => {
    handleBulletKeyDown(e, currentNotes, (newValue) => {
      handleUpdateStudentNotes(student, newValue, phase);
    });
  };

  // Botón para agregar una nueva viñeta en el textarea
  const handleAddBullet = (student, currentNotes, phase = obsModalPhase || effectivePhase) => {
    let newText = currentNotes || '';
    if (!newText.trim()) {
      newText = '• ';
    } else if (newText.endsWith('\n')) {
      newText += '• ';
    } else {
      newText += '\n• ';
    }
    handleUpdateStudentNotes(student, newText, phase);
    setTimeout(() => {
      const el = document.getElementById('sensei-bullet-notes');
      if (el) {
        el.focus();
        el.selectionStart = el.selectionEnd = newText.length;
      }
    }, 0);
  };

  // Convertir líneas sueltas existentes en viñetas
  const handleFormatAllAsBullets = (student, currentNotes, phase = obsModalPhase || effectivePhase) => {
    if (!currentNotes || !currentNotes.trim()) {
      handleUpdateStudentNotes(student, '• ', phase);
      return;
    }
    const lines = currentNotes.split('\n');
    const formatted = lines.map(line => {
      const trimmed = line.trim();
      if (!trimmed) return '';
      if (trimmed.startsWith('•') || trimmed.startsWith('-') || trimmed.startsWith('*')) {
        return `• ${trimmed.replace(/^[•\-*]\s*/, '')}`;
      }
      return `• ${trimmed}`;
    }).join('\n');
    handleUpdateStudentNotes(student, formatted, phase);
  };

  // Fases oficiales ISKF (1. Kihon, 2. Kumite, 3. Kata)
  const availablePhaseKeys = useMemo(() => {
    return ['kihon', 'kumite', 'kata'];
  }, []);

  // Validar si todos los karatecas en tatami tienen todas sus estrellas asignadas (> 0) en sus técnicas activas
  const validateCurrentTechniqueComplete = useCallback(() => {
    // Si el modo auditor admin está activo, se permite correr y avanzar libremente sin calificar estrellas
    if (adminAuditMode || !isFinalCriteriaStep) {
      return { isValid: true, missing: new Set() };
    }

    const missing = new Set();
    if (!bloqueStudents || bloqueStudents.length === 0) {
      return { isValid: true, missing };
    }

    bloqueStudents.forEach(student => {
      const sId = String(student._id || student.id);
      const studentTechs = getStudentTechniques(student, effectivePhase);
      const activeIdx = studentTechOverrides[sId] !== undefined ? studentTechOverrides[sId] : selectedTechniqueIndex;

      // Si el karateca ya terminó sus técnicas en esta fase, no le falta nada
      if (activeIdx >= studentTechs.length) return;

      const activeTech = studentTechs[activeIdx];
      if (!activeTech) return;

      const ev = evaluationsByStudent[sId] || { scores: {} };
      const scores = ev.scores || {};
      const criteria = getStudentCriteriaForPhase(student, effectivePhase, activeTech);
      const techKey = activeTech.id || activeTech.name || `tech_${activeIdx}`;

      criteria.forEach(criterion => {
        const criterionKey = effectivePhase === 'aspectos'
          ? `aspect_${techKey}_${criterion.key}`
          : `${techKey}_${criterion.key}`;

        const scoreVal = scores[criterionKey] ?? scores[criterion.key];
        if (!scoreVal || Number(scoreVal) <= 0) {
          missing.add(`${sId}__${criterionKey}`);
        }
      });
    });

    return {
      isValid: missing.size === 0,
      missing
    };
  }, [adminAuditMode, isFinalCriteriaStep, bloqueStudents, evaluationsByStudent, effectivePhase, selectedTechniqueIndex, studentTechOverrides, getStudentTechniques, getStudentCriteriaForPhase]);

  // Flags para control de avance entre técnicas, fases y bloques
  const currentPhaseIndex = availablePhaseKeys.indexOf(effectivePhase);
  const isFirstPhaseInBloque = currentPhaseIndex <= 0;
  const isLastPhaseInBloque = currentPhaseIndex >= availablePhaseKeys.length - 1;
  const isFirstTechniqueInPhase = selectedTechniqueIndex === 0;
  const isLastTechniqueInPhase = selectedTechniqueIndex >= totalPhaseSteps - 1;

  // ¿Está en el primer paso absoluto de este bloque?
  const isFirstStepInBloque = isFirstPhaseInBloque && isFirstTechniqueInPhase;
  // ¿Está en el último paso absoluto de este bloque?
  const isLastStepInBloque = isLastPhaseInBloque && isLastTechniqueInPhase;

  // ¿Existe bloque siguiente o anterior?
  const hasNextBloque = selectedBloqueIndex < bloques.length - 1;
  const hasPrevBloque = selectedBloqueIndex > 0;

  // Navegar a técnica anterior / fase anterior / bloque anterior
  const handlePrevTechnique = () => {
    setValidationWarning(null);
    setUnratedStarKeys(new Set());

    // 1. Si no es el primer paso de la fase, retroceder de paso
    if (selectedTechniqueIndex > 0) {
      setSelectedTechniqueIndex(prev => prev - 1);
      setStudentTechOverrides({});
      return;
    }

    // 2. Si es el primer paso pero no la primera fase, retroceder a la fase previa
    if (currentPhaseIndex > 0) {
      setSelectedPhase(availablePhaseKeys[currentPhaseIndex - 1]);
      setSelectedTechniqueIndex(0);
      setStudentTechOverrides({});
      return;
    }

    // 3. Si está en el primer paso de el bloque y existe bloque anterior (Bloque 2 o superior), retroceder de bloque!
    if (hasPrevBloque) {
      const prevTIdx = selectedBloqueIndex - 1;
      setSelectedBloqueIndex(prevTIdx);
      setSelectedPhase(availablePhaseKeys[0] || 'kihon');
      setSelectedTechniqueIndex(0);
      setStudentTechOverrides({});
      setBloqueToast({
        title: `Bloque Anterior: ${formatBlockTitle(bloques[prevTIdx]?.blockName, `Bloque ${prevTIdx + 1}`)}`,
        desc: `Regresando a los karatecas del bloque ${prevTIdx + 1}`
      });
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Resumen numérico de la fase para un karateca (nota base calculada directamente de estrellas, ajuste ▲/▼ y nota final)
  // En Kata con 2 o más Katas oficiales, cada Kata se evalúa por separado y el promedio final de Kata es el promedio de todos sus Katas.
  const getStudentPhaseSummary = useCallback((student, phase = effectivePhase) => {
    if (!student) return { baseScore: 100, adjustment: 0, finalScore: 100, isEvaluated: false, count: 0, kataBreakdown: [] };
    const sId = String(student._id || student.id);
    const ev = evaluationsByStudent[sId] || {};
    const scores = ev.scores || {};

    const p = (phase || effectivePhase || 'kihon').toLowerCase();

    if (p === 'kata') {
      const kataBreak = getStudentKataBreakdown(student, scores);
      const adjustment = Number(ev.phaseAdjustments?.kata || 0);
      const finalScore = Math.min(100, Math.max(0, kataBreak.averageScore + adjustment));
      return {
        baseScore: kataBreak.averageScore,
        adjustment,
        finalScore,
        isEvaluated: kataBreak.isEvaluated,
        count: kataBreak.count,
        kataBreakdown: kataBreak.katas
      };
    }

    const criteria = getStudentCriteriaForPhase(student, p);

    let baseScore = 100;
    let isEvaluated = false;

    if (Array.isArray(criteria) && criteria.length > 0) {
      let totalStars = 0;
      criteria.forEach(c => {
        const ck = `${p}_${c.key}`;
        if (scores[ck] !== undefined) {
          totalStars += Number(scores[ck]);
          isEvaluated = true;
        } else if (scores[`${p}_rubric_${c.key}`] !== undefined) {
          totalStars += Number(scores[`${p}_rubric_${c.key}`]);
          isEvaluated = true;
        } else if (scores[c.key] !== undefined) {
          totalStars += Number(scores[c.key]);
          isEvaluated = true;
        } else {
          totalStars += 10; // Las estrellas no modificadas inician al 100% (10/10)
        }
      });
      const starAvg = totalStars / criteria.length;
      baseScore = Math.round(starAvg * 10);
    } else {
      const savedBase = ev.phaseAverages?.[p] ?? ev.phaseScores?.[p];
      if (typeof savedBase === 'number' && savedBase > 0) {
        baseScore = savedBase;
        isEvaluated = true;
      }
    }

    const adjustment = Number(ev.phaseAdjustments?.[p] || 0);
    const finalScore = Math.min(100, Math.max(0, baseScore + adjustment));

    return { baseScore, adjustment, finalScore, isEvaluated, count: criteria?.length || 0, kataBreakdown: [] };
  }, [evaluationsByStudent, effectivePhase, getStudentCriteriaForPhase, getStudentKataBreakdown]);

  // Al presionar "Revisar <FASE>" / "Revisar KATA 1" / "Revisar KATA 2", tomar SIEMPRE el promedio directo de las estrellas
  const handleOpenPhaseReview = useCallback((targetPhase = effectivePhase, explicitKataIdx = null) => {
    const p = (targetPhase || effectivePhase || 'kihon').toLowerCase();
    const resolvedKataIdx = p === 'kata' && maxTechniquesInPhase > 1
      ? (explicitKataIdx !== null && explicitKataIdx !== undefined
          ? Math.max(0, Math.min(maxTechniquesInPhase - 1, Number(explicitKataIdx)))
          : Math.max(0, Math.min(maxTechniquesInPhase - 1, selectedTechniqueIndex)))
      : null;

    setEvaluationsByStudent(prev => {
      const next = { ...prev };
      let changed = false;

      bloqueStudents.forEach(student => {
        const sId = String(student._id || student.id);
        const ev = prev[sId] || {};
        const scores = ev.scores || {};

        let baseScore = 100;
        let nextTechAvgs = null;

        if (p === 'kata') {
          const kataBreak = getStudentKataBreakdown(student, scores);
          baseScore = kataBreak.averageScore;
          nextTechAvgs = { ...(ev.techniqueAverages || {}), kata: Number((baseScore / 10).toFixed(1)) };
          kataBreak.katas.forEach((kt) => {
            if (kt.isEvaluated || resolvedKataIdx === null || kt.index <= resolvedKataIdx) {
              nextTechAvgs[kt.id] = Number(kt.starAvg.toFixed(1));
              nextTechAvgs[kt.prefix] = Number(kt.starAvg.toFixed(1));
            }
          });
        } else {
          const criteria = getStudentCriteriaForPhase(student, p);
          if (Array.isArray(criteria) && criteria.length > 0) {
            let totalStars = 0;
            criteria.forEach(c => {
              const ck = `${p}_${c.key}`;
              if (scores[ck] !== undefined) totalStars += Number(scores[ck]);
              else if (scores[`${p}_rubric_${c.key}`] !== undefined) totalStars += Number(scores[`${p}_rubric_${c.key}`]);
              else if (scores[c.key] !== undefined) totalStars += Number(scores[c.key]);
              else totalStars += 10;
            });
            baseScore = Math.round((totalStars / criteria.length) * 10);
          } else {
            const savedBase = ev.phaseAverages?.[p] ?? ev.phaseScores?.[p];
            if (typeof savedBase === 'number' && savedBase > 0) baseScore = savedBase;
          }
        }

        const prevAdj = Number(ev.phaseAdjustments?.[p] || 0);
        const prevPhaseScore = ev.phaseScores?.[p];
        const prevPhaseAvg = ev.phaseAverages?.[p];

        if (prevAdj !== 0 || prevPhaseScore !== baseScore || prevPhaseAvg !== baseScore || nextTechAvgs) {
          changed = true;
          next[sId] = {
            ...ev,
            ...(nextTechAvgs ? { techniqueAverages: nextTechAvgs } : {}),
            phaseAverages: {
              ...(ev.phaseAverages || {}),
              [p]: baseScore
            },
            phaseAdjustments: {
              ...(ev.phaseAdjustments || {}),
              [p]: 0
            },
            phaseScores: {
              ...(ev.phaseScores || {}),
              [p]: baseScore
            }
          };
        }
      });

      if (changed) {
        latestEvaluationsRef.current = next;
        return next;
      }
      return prev;
    });

    setKataIndexToReview(resolvedKataIdx);
    setPhaseToReview(p);
    setShowPhaseReviewModal(true);
  }, [bloqueStudents, effectivePhase, maxTechniquesInPhase, selectedTechniqueIndex, getStudentCriteriaForPhase, getStudentKataBreakdown]);

  // Manejador de incremento / decremento con flechas (▲ / ▼) para un karateca en la fase
  // Si se pasa kataIndex (0 = Kata 1, 1 = Kata 2, ...), ajusta únicamente las estrellas de ESE Kata
  // y recalcula el promedio final de Kata a partir de cada Kata individual.
  const handleAdjustStudentPhase = useCallback((student, phase, delta, kataIndex = null) => {
    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(20);
      } catch (err) {
        console.debug('Vibration not supported or denied:', err);
      }
    }
    const sId = String(student._id || student.id);
    const p = (phase || effectivePhase || 'kihon').toLowerCase();
    const prevEval = latestEvaluationsRef.current[sId] || evaluationsByStudent[sId] || {};
    const nextScores = { ...(prevEval.scores || {}) };
    const updatedTechniqueAverages = { ...(prevEval.techniqueAverages || {}) };
    const criteria = getStudentCriteriaForPhase(student, p);

    const redistributeStarsForPrefix = (prefixKey, targetScore, allowLegacyAlias = true) => {
      if (!Array.isArray(criteria) || criteria.length === 0) return targetScore;
      const n = criteria.length;
      const items = criteria.map((c) => {
        const canonicalKey = `${prefixKey}_${c.key}`;
        let val = 10;
        if (nextScores[canonicalKey] !== undefined) {
          val = Number(nextScores[canonicalKey]);
        } else if (allowLegacyAlias && nextScores[`${p}_rubric_${c.key}`] !== undefined) {
          val = Number(nextScores[`${p}_rubric_${c.key}`]);
        } else if (allowLegacyAlias && nextScores[c.key] !== undefined) {
          val = Number(nextScores[c.key]);
        }
        if (!Number.isFinite(val)) val = 10;
        val = Math.min(10, Math.max(0, Math.round(val * 2) / 2));
        return { key: canonicalKey, val };
      });

      let sum = items.reduce((acc, it) => acc + it.val, 0);
      let currentPct = Math.round((sum / n) * 10);
      const maxSteps = n * 25;
      let steps = 0;

      if (targetScore > currentPct) {
        while (currentPct < targetScore && steps < maxSteps) {
          let bestIdx = -1;
          let minVal = 10;
          for (let i = 0; i < n; i++) {
            if (items[i].val < minVal) {
              minVal = items[i].val;
              bestIdx = i;
            }
          }
          if (bestIdx === -1) break;
          items[bestIdx].val = Math.min(10, Math.round((items[bestIdx].val + 0.5) * 10) / 10);
          sum = items.reduce((acc, it) => acc + it.val, 0);
          currentPct = Math.round((sum / n) * 10);
          steps++;
        }
      } else if (targetScore < currentPct) {
        const minFloor = targetScore === 0 ? 0 : 0.5;
        while (currentPct > targetScore && steps < maxSteps) {
          let bestIdx = -1;
          let maxVal = minFloor;
          for (let i = 0; i < n; i++) {
            if (items[i].val > maxVal) {
              maxVal = items[i].val;
              bestIdx = i;
            }
          }
          if (bestIdx === -1) break;
          items[bestIdx].val = Math.max(minFloor, Math.round((items[bestIdx].val - 0.5) * 10) / 10);
          sum = items.reduce((acc, it) => acc + it.val, 0);
          currentPct = Math.round((sum / n) * 10);
          steps++;
        }
      }

      items.forEach((it) => {
        nextScores[it.key] = it.val;
      });
      return Math.round((sum / n) * 10);
    };

    let nextBaseScore = 100;
    let nextTargetScore = 100;
    let nextAdjustment = 0;

    if (p === 'kata' && kataIndex !== null && Number.isInteger(kataIndex) && kataIndex >= 0) {
      const beforeBreak = getStudentKataBreakdown(student, nextScores);
      const targetKataObj = beforeBreak.katas[kataIndex] || beforeBreak.katas[0];
      const prefixKey = targetKataObj?.prefix || (kataIndex === 0 ? 'kata' : `kata${kataIndex + 1}`);
      const desiredKataScore = Math.min(100, Math.max(0, (targetKataObj?.score ?? 100) + delta));

      redistributeStarsForPrefix(prefixKey, desiredKataScore, kataIndex === 0);

      const afterBreak = getStudentKataBreakdown(student, nextScores);
      nextBaseScore = afterBreak.averageScore;
      nextTargetScore = afterBreak.averageScore;
      nextAdjustment = 0;
      updatedTechniqueAverages.kata = Number((afterBreak.averageScore / 10).toFixed(1));
      afterBreak.katas.forEach((kt) => {
        updatedTechniqueAverages[kt.id] = Number(kt.starAvg.toFixed(1));
        updatedTechniqueAverages[kt.prefix] = Number(kt.starAvg.toFixed(1));
      });
    } else {
      const { baseScore, adjustment } = getStudentPhaseSummary(student, p);
      nextTargetScore = Math.min(100, Math.max(0, baseScore + adjustment + delta));
      if (Array.isArray(criteria) && criteria.length > 0) {
        nextBaseScore = redistributeStarsForPrefix(p, nextTargetScore, true);
        nextAdjustment = nextTargetScore - nextBaseScore;
        updatedTechniqueAverages[p] = Number((nextBaseScore / 10).toFixed(1));
        if (p === 'kata') {
          const afterBreak = getStudentKataBreakdown(student, nextScores);
          afterBreak.katas.forEach((kt) => {
            updatedTechniqueAverages[kt.id] = Number(kt.starAvg.toFixed(1));
            updatedTechniqueAverages[kt.prefix] = Number(kt.starAvg.toFixed(1));
          });
        }
      } else {
        nextBaseScore = baseScore;
        nextAdjustment = nextTargetScore - baseScore;
      }
    }

    const updatedPhaseAdjustments = {
      ...(prevEval.phaseAdjustments || {}),
      [p]: nextAdjustment
    };

    const updatedPhaseScores = {
      ...(prevEval.phaseScores || {}),
      [p]: nextTargetScore
    };

    const updatedPhaseAverages = {
      ...(prevEval.phaseAverages || {}),
      [p]: nextBaseScore
    };

    const phases = ['kihon', 'kata', 'kumite'];
    const activeScores = [];
    phases.forEach(ph => {
      if (ph === p) {
        activeScores.push(nextTargetScore);
        return;
      }
      const pSummary = getStudentPhaseSummary(student, ph);
      const adj = Number(prevEval.phaseAdjustments?.[ph] || 0);
      if (pSummary.isEvaluated || prevEval.phaseScores?.[ph] !== undefined) {
        activeScores.push(Math.min(100, Math.max(0, pSummary.baseScore + adj)));
      }
    });

    const newPercentage = activeScores.length > 0
      ? Math.round(activeScores.reduce((a, b) => a + b, 0) / activeScores.length)
      : (nextTargetScore || 100);

    const scoreValues = Object.values(nextScores).filter(v => typeof v === 'number' && v > 0);
    const totalPointsEarned = scoreValues.reduce((acc, v) => acc + v, 0);

    const targetKyu = student?.targetRank || student?.currentRank;
    const minPassing = getMinPassingScore(targetKyu, gradeConfig);

    const updatedData = {
      ...prevEval,
      scores: nextScores,
      techniqueAverages: updatedTechniqueAverages,
      phaseAverages: updatedPhaseAverages,
      phaseAdjustments: updatedPhaseAdjustments,
      phaseScores: updatedPhaseScores,
      percentage: newPercentage,
      pointsEarned: totalPointsEarned,
      pointsPossible: scoreValues.length * 10,
      isPassed: newPercentage >= minPassing
    };

    persistStudentGrade(sId, updatedData, student);
  }, [evaluationsByStudent, effectivePhase, getStudentCriteriaForPhase, getStudentPhaseSummary, getStudentKataBreakdown, persistStudentGrade, gradeConfig]);

  // Comparativa colegiada para alertas de discrepancia en fin de fase (Sensei Roy / Tribunal)
  const collegiatePhaseComparison = useMemo(() => {
    if (!tribunalProgress?.progressByEvaluator || !bloqueStudents.length) return null;

    const progressByEv = tribunalProgress.progressByEvaluator || [];
    const currentEvEmail = (evaluatorEmail || '').trim().toLowerCase();

    // Recopilar evaluadores con notas en este bloque
    const evaluatorsData = progressByEv.map(evItem => {
      const isCurrent = (evItem.evaluator?.email || '').trim().toLowerCase() === currentEvEmail;
      const evName = (isCurrent ? (evaluator?.name || evItem.evaluator?.name) : evItem.evaluator?.name) || 'Sensei Evaluador';

      // Calificaciones por estudiante en este bloque EXCLUSIVAMENTE para phaseToReview (NUNCA promedio final)
      const scoresByStudent = {};
      bloqueStudents.forEach(st => {
        const sId = String(st._id || st.id);
        if (isCurrent) {
          const currentSummary = getStudentPhaseSummary(st, phaseToReview);
          if (currentSummary.isEvaluated || currentSummary.adjustment !== 0) {
            scoresByStudent[sId] = currentSummary.finalScore;
          }
        } else {
          const stRecord = evItem.evaluationsByStudent?.[sId];
          // Tomar ÚNICAMENTE la nota de ESTA fase específica (Kihon, Kata o Kumite), NUNCA stRecord.percentage
          const phaseAdjusted = stRecord?.phaseScores?.[phaseToReview];
          const phaseBase = stRecord?.phaseAverages?.[phaseToReview];
          const val = typeof phaseAdjusted === 'number' && phaseAdjusted > 0
            ? phaseAdjusted
            : (typeof phaseBase === 'number' && phaseBase > 0 ? phaseBase : null);

          if (typeof val === 'number') {
            scoresByStudent[sId] = val <= 10 ? Math.round(val * 10) : val;
          }
        }
      });

      return {
        evaluator: evItem.evaluator,
        name: evName,
        isCurrent,
        scoresByStudent
      };
    });

    // Solo considerar evaluadores que tengan al menos una nota válida en el bloque para esta fase
    const activeEvaluators = evaluatorsData.filter(ev =>
      Object.values(ev.scoresByStudent).some(s => typeof s === 'number' && s > 0)
    );

    // Si hay menos de 2 evaluadores con notas en esta fase, no hay discrepancia entre senseis
    if (activeEvaluators.length < 2) return null;

    const currentPhaseUpper = String(phaseToReview || 'fase').toUpperCase();

    // 1. Alerta por estudiante: ¿Diferencia >= 5% en la nota final de la fase entre evaluadores?
    const studentAlerts = {};
    bloqueStudents.forEach(st => {
      const sId = String(st._id || st.id);
      const studentScores = activeEvaluators
        .map(ev => ({ name: ev.name, score: ev.scoresByStudent[sId] }))
        .filter(item => typeof item.score === 'number' && item.score > 0);

      if (studentScores.length >= 2) {
        const scoreVals = studentScores.map(s => s.score);
        const min = Math.min(...scoreVals);
        const max = Math.max(...scoreVals);
        const gap = max - min;
        studentAlerts[sId] = {
          hasGapAlert: gap >= 5,
          gap,
          scores: studentScores,
          scoresText: studentScores.map(s => `${s.name}: ${s.score}%`).join(' • ')
        };
      } else {
        studentAlerts[sId] = { hasGapAlert: false, gap: 0, scores: studentScores, scoresText: '' };
      }
    });

    // 2. Alerta de Divergencia en Mejor Atleta de el bloque (Top Performer de ESTA FASE)
    const topPerformerByEvaluator = [];
    const topPerformerStudents = new Set();
    const studentTopFor = {};

    activeEvaluators.forEach(ev => {
      let maxScore = -1;
      let topStudents = [];

      bloqueStudents.forEach(st => {
        const sId = String(st._id || st.id);
        const sc = ev.scoresByStudent[sId];
        if (typeof sc === 'number' && sc > 0) {
          if (sc > maxScore) {
            maxScore = sc;
            topStudents = [st];
          } else if (sc === maxScore) {
            topStudents.push(st);
          }
        }
      });

      if (topStudents.length > 0 && maxScore > 0) {
        topStudents.forEach(topStudent => {
          const sId = String(topStudent._id || topStudent.id);
          topPerformerStudents.add(sId);
          topPerformerByEvaluator.push({
            evaluatorName: ev.name,
            studentId: sId,
            studentName: topStudent.name,
            phaseName: currentPhaseUpper,
            score: maxScore
          });

          if (!studentTopFor[sId]) studentTopFor[sId] = [];
          studentTopFor[sId].push(ev.name);
        });
      }
    });

    // Hay división en el mejor de el bloque si hay más de 1 atleta distinto catalogado como el mejor en ESTA FASE
    const hasSplitTop = bloqueStudents.length > 1 && topPerformerStudents.size > 1;

    return {
      activeEvaluatorsCount: activeEvaluators.length,
      currentPhaseUpper,
      studentAlerts,
      hasSplitTop,
      topPerformerByEvaluator,
      studentTopFor
    };
  }, [tribunalProgress, bloqueStudents, phaseToReview, evaluatorEmail, evaluator, getStudentPhaseSummary]);

  const handleNextTechnique = () => {
    // Validar técnica actual antes de avanzar (si no está activo el modo auditor admin)
    if (!adminAuditMode) {
      const { isValid, missing } = validateCurrentTechniqueComplete();
      if (!isValid) {
        setUnratedStarKeys(missing);
        setValidationWarning({
          techName: `Paso ${selectedTechniqueIndex + 1}`,
          count: missing.size,
          message: `Debe completar la calificación de todos los karatecas en sus técnicas activas antes de avanzar. Las estrellas vacías han sido resaltadas en rojo.`
        });
        if (typeof window !== 'undefined') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        return;
      }
    }

    setUnratedStarKeys(new Set());
    setValidationWarning(null);

    // Forzar guardado inmediato de cualquier nota pendiente en la técnica actual
    Object.keys(saveTimeoutRefs.current).forEach(sId => {
      if (saveTimeoutRefs.current[sId]) {
        clearTimeout(saveTimeoutRefs.current[sId]);
        delete saveTimeoutRefs.current[sId];
      }
    });

    // Encolar en Dexie IndexedDB y sincronizar en un solo lote atómico hacia MongoDB
    if (outboxFlushTimerRef.current) {
      clearTimeout(outboxFlushTimerRef.current);
      outboxFlushTimerRef.current = null;
    }

    const stepItems = bloqueStudents
      .map(student => {
        const sId = String(student._id || student.id);
        const evalData = latestEvaluationsRef.current[sId] || evaluationsByStudent[sId];
        if (!evalData) return null;
        const stSyllabus = getStudentSyllabus(student);
        return {
          studentId: sId,
          studentName: student.name || '',
          syllabusId: String(stSyllabus?._id || stSyllabus?.id || 'general').trim(),
          syllabusName: String(stSyllabus?.name || 'Temario Oficial ISKF'),
          evalData
        };
      })
      .filter(Boolean);

    if (stepItems.length > 0) {
      enqueueBatchGradeUpdates({
        callId: effectiveCallIdForOutbox,
        evaluatorEmail,
        evaluatorName: evaluator?.name || 'Sensei Sinodal',
        items: stepItems
      }).then((qRes) => {
        if (qRes?.ok) setOutboxPendingCount(qRes.pendingCount);
        runOutboxSync();
      });
    } else {
      runOutboxSync();
    }

    // En Kata con 2 o más Katas, abrir el revisor independiente al concluir CADA Kata (Kata 1 aparte y Kata 2 aparte)
    if (effectivePhase === 'kata' && maxTechniquesInPhase > 1) {
      handleOpenPhaseReview('kata', Math.min(selectedTechniqueIndex, maxTechniquesInPhase - 1));
      return;
    }

    // 1. Si no es el último paso de la fase actual, avanzar al siguiente paso
    if (selectedTechniqueIndex < totalPhaseSteps - 1) {
      setSelectedTechniqueIndex(prev => prev + 1);
      setStudentTechOverrides({});
      return;
    }

    // 2. Es el último paso de la fase: ABRIR MODAL INTERSTICIAL DE FIN DE FASE tomando directo el promedio de estrellas
    handleOpenPhaseReview(effectivePhase);
  };

  const handleConfirmPhaseReview = async () => {
    if (isConfirmingPhase) return;

    // 1. Validar estrictamente que TODOS los karatecas llamados al bloque tengan nota en la fase
    if (!adminAuditMode) {
      const unrated = bloqueStudents.filter(student => {
        const sum = getStudentPhaseSummary(student, phaseToReview);
        return !sum || typeof sum.finalScore !== 'number' || sum.finalScore <= 0;
      });

      if (unrated.length > 0) {
        const names = unrated.map(s => s.name).join(', ');
        alert(
          `⚠️ Atención: Los siguientes karatecas del bloque no tienen notas registradas en ${phaseToReview.toUpperCase()}:\n\n${names}\n\nPor favor asígneles nota con los botones ▲ / ▼ en este recuadro o regrese a las técnicas para calificarlos con estrellas antes de aprobar la fase.`
        );
        return;
      }
    }

    setIsConfirmingPhase(true);
    setPhaseSyncError(null);
    setPhaseSyncSuccess(false);

    // Verificación preliminar de conectividad en el navegador
    // Limpiar temporizadores locales de guardado diferido
    Object.keys(saveTimeoutRefs.current).forEach(sId => {
      if (saveTimeoutRefs.current[sId]) {
        clearTimeout(saveTimeoutRefs.current[sId]);
        delete saveTimeoutRefs.current[sId];
      }
    });
    if (outboxFlushTimerRef.current) {
      clearTimeout(outboxFlushTimerRef.current);
      outboxFlushTimerRef.current = null;
    }

    setSaveStatus('saving');

    try {
      // 1. Preparar y persistir primero en Dexie IndexedDB (transacción atómica local)
      //    Esto garantiza que todos los ajustes de fase queden blindados aunque el Wi-Fi falle
      const batchItems = bloqueStudents.map((student) => {
        const sId = String(student._id || student.id);
        const evalData = latestEvaluationsRef.current[sId] || evaluationsByStudent[sId] || {};
        const stSyllabus = getStudentSyllabus(student);
        let workingScores = { ...(evalData.scores || {}) };
        let workingTechAvgs = { ...(evalData.techniqueAverages || {}) };

        // Si estamos confirmando un Kata específico (Kata 1 o Kata 2), materializar sus estrellas (10/10 si no se redujeron)
        // para que quede registrado oficialmente como evaluado y promedie con exactitud al cerrar el último Kata.
        if (phaseToReview === 'kata' && kataIndexToReview !== null) {
          const stKatas = getStudentTechniques(student, 'kata');
          const kataCriteria = getStudentCriteriaForPhase(student, 'kata');
          const ktObj = stKatas[kataIndexToReview];
          if (ktObj && Array.isArray(kataCriteria) && kataCriteria.length > 0) {
            const prefix = kataIndexToReview === 0 ? 'kata' : `kata${kataIndexToReview + 1}`;
            kataCriteria.forEach((c) => {
              const ck = `${prefix}_${c.key}`;
              if (workingScores[ck] === undefined) {
                workingScores[ck] = 10;
              }
            });
          }
          const kb = getStudentKataBreakdown(student, workingScores);
          workingTechAvgs.kata = Number((kb.averageScore / 10).toFixed(1));
          kb.katas.forEach((kt) => {
            if (kt.isEvaluated || kt.index <= kataIndexToReview) {
              workingTechAvgs[kt.id] = Number(kt.starAvg.toFixed(1));
              workingTechAvgs[kt.prefix] = Number(kt.starAvg.toFixed(1));
            }
          });
        }

        const phaseSum = phaseToReview === 'kata'
          ? (() => {
              const kb = getStudentKataBreakdown(student, workingScores);
              return { baseScore: kb.averageScore, adjustment: 0, finalScore: kb.averageScore };
            })()
          : getStudentPhaseSummary(student, phaseToReview);

        const mergedPhaseAverages = {
          ...(evalData.phaseAverages || {}),
          [phaseToReview]: phaseSum.baseScore
        };
        const mergedPhaseScores = {
          ...(evalData.phaseScores || {}),
          [phaseToReview]: phaseSum.finalScore
        };
        const mergedPhaseAdjustments = {
          ...(evalData.phaseAdjustments || {}),
          [phaseToReview]: phaseSum.adjustment
        };

        return {
          studentId: sId,
          studentName: student.name || '',
          syllabusId: String(stSyllabus?._id || stSyllabus?.id || 'general').trim(),
          syllabusName: String(stSyllabus?.name || 'Temario Oficial ISKF'),
          evalData: {
            ...evalData,
            scores: workingScores,
            techniqueAverages: workingTechAvgs,
            observations: evalData.observations || {},
            percentage: Number(evalData.percentage) || phaseSum.finalScore,
            pointsEarned: Number(evalData.pointsEarned) || 0,
            pointsPossible: Number(evalData.pointsPossible) || 0,
            isPassed: Boolean(evalData.isPassed !== undefined ? evalData.isPassed : (phaseSum.finalScore >= 70)),
            phaseNotes: evalData.phaseNotes || {},
            phaseAverages: mergedPhaseAverages,
            phaseAdjustments: mergedPhaseAdjustments,
            phaseScores: mergedPhaseScores,
            finalComments: evalData.finalComments || '',
            notes: evalData.notes || ''
          }
        };
      });

      const enqueueRes = await enqueueBatchGradeUpdates({
        callId: effectiveCallIdForOutbox,
        evaluatorEmail,
        evaluatorName: evaluator?.name || 'Sensei Sinodal',
        items: batchItems
      });
      if (enqueueRes?.ok) {
        setOutboxPendingCount(enqueueRes.pendingCount);
      }

      if (typeof window !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
        setSaveStatus('offline');
        setPhaseSyncError('⚠️ SIN CONEXIÓN AL SERVIDOR: Tus notas están 100% protegidas en la base local IndexedDB de esta tablet. Conéctate a Wi-Fi o datos móviles y presiona reintentar para subirlas a MongoDB antes de avanzar.');
        return;
      }

      // 2. Vaciar TODA la cola Dexie hacia MongoDB vía endpoint REST dedicado marcando cierre de fase
      //    para que el Monitor del Tribunal se alimente de inmediato directo de la base de datos
      let res = await runOutboxSync({
        timeoutMs: 20000,
        phaseCompleted: true,
        completedPhase: phaseToReview
      });
      if (res?.success && (res?.pendingCount || 0) > 0) {
        // Drenar una pasada adicional si hubo cambios simultáneos durante el envío
        res = await runOutboxSync({
          timeoutMs: 20000,
          phaseCompleted: true,
          completedPhase: phaseToReview
        });
      }

      if (!res?.success || (res?.pendingCount || 0) > 0) {
        const errDetail = res?.error || `Aún quedan ${res?.pendingCount || 1} registro(s) pendientes de confirmar en MongoDB.`;
        console.error('Fallo de sincronización Dexie -> MongoDB:', errDetail);
        setPhaseSyncError(
          `${errDetail} Tus notas están respaldadas en IndexedDB en esta tablet. Verifica la conexión y reintenta.`
        );
        setSaveStatus(res?.offline ? 'offline' : 'error');
        return;
      }

      // Confirmación total (0 pendientes en Dexie, 100% en MongoDB)
      setLastConfirmedSyncTime(res.lastSyncedAt || new Date());
      setSaveStatus('saved');
      setIsOnline(true);
      setPhaseSyncError(null);
      setPhaseSyncSuccess(true);

      // Cerrar modal de revisión de fase
      setShowPhaseReviewModal(false);

      // 0. Si estamos en Kata con múltiples Katas y faltan Katas por evaluar (ej. terminó Kata 1 -> pasar a Kata 2)
      if (phaseToReview === 'kata' && kataIndexToReview !== null && kataIndexToReview < maxTechniquesInPhase - 1) {
        const nextKataIdx = kataIndexToReview + 1;
        setKataIndexToReview(null);
        setSelectedTechniqueIndex(nextKataIdx);
        setStudentTechOverrides({});
        setBloqueToast({
          title: `¡Kata ${kataIndexToReview + 1} confirmado! Avanzando a Kata ${nextKataIdx + 1}`,
          desc: `Califica ahora el Kata ${nextKataIdx + 1} por separado; al finalizar se promediará con Kata ${kataIndexToReview + 1}.`
        });
        if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      setKataIndexToReview(null);

      // Calcular la fase actual y la siguiente dentro de las fases oficiales ISKF
      const currentPhaseIdx = availablePhaseKeys.indexOf(phaseToReview || effectivePhase);
      const isLastPhase = currentPhaseIdx >= availablePhaseKeys.length - 1;

      // 1. Si faltan fases en este bloque (Kihon -> Kumite -> Kata...)
      if (!isLastPhase && currentPhaseIdx >= 0) {
        setSelectedPhase(availablePhaseKeys[currentPhaseIdx + 1]);
        setSelectedTechniqueIndex(0);
        setStudentTechOverrides({});
        if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      // 2. Concluyó la última fase de este bloque, ¿hay siguiente bloque?
      if (hasNextBloque) {
        const nextTIdx = selectedBloqueIndex + 1;
        setSelectedBloqueIndex(nextTIdx);
        setSelectedPhase(availablePhaseKeys[0] || 'kihon');
        setSelectedTechniqueIndex(0);
        setStudentTechOverrides({});
        setBloqueToast({
          title: `¡Avanzando a ${formatBlockTitle(bloques[nextTIdx]?.blockName, `Bloque ${nextTIdx + 1}`)}!`,
          desc: `Cargando el siguiente grupo de karatecas en el tatami.`
        });
        if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      // 3. Último paso de la última fase del último bloque del examen: abrir el monitor del tribunal
      setShowTribunalMonitorModal(true);
    } catch (err) {
      console.error('Error al forzar guardado de bloque:', err);
      const isOff = typeof window !== 'undefined' && !navigator.onLine;
      setSaveStatus(isOff ? 'offline' : 'error');
      if (isOff) setIsOnline(false);
      setPhaseSyncError('⚠️ SIN CONEXIÓN O TIMEOUT: Falló la comunicación con el servidor. Sus notas están respaldadas localmente en este dispositivo. Verifique la red y reintente.');
    } finally {
      setIsConfirmingPhase(false);
    }
  };

  return (
    <div className="space-y-3 w-full pb-20 select-none">
      {/* ALERTA CRÍTICA: SIN CONEXIÓN AL SERVIDOR / COLA DEXIE PENDIENTE */}
      {(!isOnline || saveStatus === 'offline' || saveStatus === 'error') && (
        <div className="bg-rose-600 border-2 border-rose-400 text-white p-3.5 sm:p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xl shadow-rose-950/60 sticky top-2 z-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
              <WifiOff className="w-6 h-6 text-white" />
            </div>
            <div>
              <h4 className="text-xs sm:text-sm font-black uppercase tracking-wider text-white">
                SIN CONEXIÓN AL SERVIDOR {outboxPendingCount > 0 ? `• ${outboxPendingCount} NOTA${outboxPendingCount > 1 ? 'S' : ''} EN COLA LOCAL` : ''}
              </h4>
              <p className="text-xs text-rose-100 font-semibold mt-0.5 leading-snug">
                Tus calificaciones están resguardadas en IndexedDB (Dexie) en esta tablet y se subirán automáticamente en cuanto regrese la señal. No podrás avanzar de fase hasta confirmar el envío en MongoDB.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => runOutboxSync()}
              disabled={isFlushingOutbox}
              className="px-3 py-2 rounded-xl bg-white text-rose-700 hover:bg-rose-50 text-xs font-black flex items-center gap-1.5 cursor-pointer shadow-sm disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isFlushingOutbox ? 'animate-spin' : ''}`} />
              <span>Reintentar Ahora</span>
            </button>
            <button
              type="button"
              onClick={() => downloadOutboxBackupJson({
                callId: effectiveCallIdForOutbox,
                evaluatorEmail,
                callTitle: call?.title || 'Examen_Tecnico_ISKF'
              })}
              className="px-3 py-2 rounded-xl bg-rose-900/70 hover:bg-rose-900 border border-rose-300/40 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              title="Descargar copia local de seguridad en JSON"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Respaldo JSON</span>
            </button>
          </div>
        </div>
      )}
      {/* ALERTA EN VIVO: SINCRONIZACIÓN 100% CONFIRMADA EN MONGODB */}
      {syncConfirmedToast && isOnline && outboxPendingCount === 0 && (
        <div className="bg-emerald-950/95 border-2 border-emerald-400 text-emerald-100 px-4 py-2.5 rounded-2xl flex items-center justify-between gap-3 text-xs shadow-xl shadow-emerald-950/50 sticky top-2 z-40 animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-300" />
            </div>
            <div>
              <div className="font-black text-white">{syncConfirmedToast.title}</div>
              <div className="text-[11px] text-emerald-200/90 font-medium">{syncConfirmedToast.desc}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSyncConfirmedToast(null)}
            className="p-1 text-emerald-300 hover:text-white rounded-lg hover:bg-emerald-900/60 cursor-pointer shrink-0"
            title="Cerrar aviso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 1. NOTIFICACIÓN DE PROGRESO RESTAURADO */}
      {restoredToast && (
        <div className="bg-emerald-950/80 border border-emerald-500/50 text-emerald-200 px-3.5 py-1.5 rounded-xl flex items-center justify-between text-xs font-bold animate-in fade-in duration-150">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>✓ Sesión restaurada en el punto exacto donde la dejaste.</span>
          </div>
          <button
            type="button"
            onClick={() => setRestoredToast(false)}
            className="text-[11px] text-emerald-400 hover:text-white cursor-pointer underline"
          >
            Listo
          </button>
        </div>
      )}

      {/* NOTIFICACIÓN VISUAL DE CAMBIO DE BLOQUE */}
      {bloqueToast && (
        <div className="bg-linear-to-r from-indigo-950 via-slate-900 to-indigo-950 border-2 border-amber-400 text-white px-4 py-2.5 rounded-2xl flex items-center justify-between text-xs font-black shadow-xl animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex items-center gap-2.5">
            <span className="p-1.5 rounded-xl bg-amber-400/20 text-amber-300 text-sm">
              🥋
            </span>
            <div>
              <div className="text-amber-300 font-black">{bloqueToast.title}</div>
              <div className="text-[10px] text-slate-300 font-normal">{bloqueToast.desc}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setBloqueToast(null)}
            className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer transition-colors shrink-0 ml-2"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}



      {/* ALERTA DE BLOQUES Y KARATECAS ACTUALIZADAS EN TIEMPO REAL */}
      {rosterAlert && (
        <div className="bg-linear-to-r from-cyan-950 via-slate-900 to-cyan-950 border-2 border-cyan-400 text-cyan-100 px-4 py-2.5 rounded-2xl flex items-center justify-between text-xs font-black shadow-xl animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex items-center gap-2.5">
            <span className="p-1.5 rounded-xl bg-cyan-500/20 text-cyan-300 text-sm animate-bounce">
              ⚡
            </span>
            <div>
              <div className="text-white font-black">{rosterAlert}</div>
              <div className="text-[10px] text-cyan-300/90 font-normal">
                El padrón de examinación ha sido actualizado automáticamente en su pantalla sin perder ninguna calificación previa.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setRosterAlert(null)}
            className="p-1.5 text-cyan-300 hover:text-white rounded-lg hover:bg-cyan-900/50 cursor-pointer transition-colors shrink-0 ml-2"
            title="Cerrar aviso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ALERTA DE BLOQUEO POR ESTRELLAS FALTANTES */}
      {validationWarning && (
        <div className="bg-rose-950/90 border-2 border-rose-500 text-rose-100 p-3.5 sm:p-4 rounded-2xl flex items-center justify-between gap-3 shadow-lg shadow-rose-950/50 animate-in fade-in zoom-in-95 duration-150">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/20 text-rose-400 border border-rose-500/40 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5 text-rose-400 animate-bounce" />
            </div>
            <div>
              <h4 className="text-xs sm:text-sm font-black text-white flex items-center gap-2">
                <span>Evaluación Incompleta — {validationWarning.techName}</span>
                <span className="px-2 py-0.2 bg-rose-500 text-white rounded-full text-[10px] font-mono">
                  {validationWarning.count} aspecto{validationWarning.count > 1 ? 's' : ''} pendiente{validationWarning.count > 1 ? 's' : ''}
                </span>
              </h4>
              <p className="text-xs text-rose-200 mt-0.5 leading-snug">
                {validationWarning.message}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setValidationWarning(null)}
            className="p-1 rounded-lg text-rose-300 hover:text-white hover:bg-rose-900/50 cursor-pointer shrink-0"
            title="Cerrar aviso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 5. VISTA DE EVALUACIÓN: CARRILES HORIZONTALES APILADOS POR CINTURÓN (OPCIÓN 1) */}
      {bloqueStudents.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-12 text-center text-slate-400 font-bold shadow-xl">
          <div className="max-w-md mx-auto space-y-2">
            <div className="text-3xl">🥋</div>
            <div className="text-sm font-black text-white">Este bloque no tiene karatecas asignados aún</div>
            <div className="text-xs text-slate-400">
              La administración está organizando el tatami. En cuanto se asigne un karateca, aparecerá automáticamente en pantalla en tiempo real.
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {beltGroups.map((group, groupIdx) => {
            const groupTechs = group.techniques || [];
            const safeTechIdx = Math.min(selectedTechniqueIndex, Math.max(0, groupTechs.length - 1));
            const groupActiveTech = groupTechs[safeTechIdx] || { id: 't_active', name: 'Kihon Oficial ISKF' };
            const groupCriteria = group.students[0]
              ? getStudentCriteriaForPhase(group.students[0], effectivePhase, groupActiveTech)
              : [];

            const displayedCriteria = (selectedAspectCategory === 'all' || effectivePhase !== 'kihon')
              ? groupCriteria
              : groupCriteria.filter(c => c.category === selectedAspectCategory);

            const phaseTitleName = {
              kihon: 'Kihon',
              kumite: 'Kumite',
              kata: 'Kata',
              aspectos: 'Aspectos Generales'
            }[effectivePhase] || effectivePhase.toUpperCase();

            return (
              <div
                key={group.key || groupIdx}
                className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl space-y-0"
              >
                {/* 1. ENCABEZADO DEL CARRIL: CINTURÓN Y TÉCNICA ACTIVA DE GUÍA */}
                <div className="bg-slate-950 border-b border-slate-800/80 px-4 py-2.5 flex flex-col md:flex-row items-center justify-between gap-3">
                  {/* Lado Izquierdo: Cinturón y Aspirantes */}
                  <div className="flex items-center gap-2 flex-wrap shrink-0 self-start md:self-center">
                    <span className={`px-2.5 py-1 rounded-lg text-xs font-black uppercase tracking-wider shadow-xs ${getBeltBadgeClass(group.rankLabel)}`}>
                      {group.rankLabel}
                    </span>
                    {group.targetRankLabel && group.targetRankLabel !== group.rankLabel && (
                      <span className="text-xs text-amber-300 font-mono flex items-center gap-1 font-bold">
                        <span className="text-slate-500">➔</span>
                        <span>Aspira: {group.targetRankLabel}</span>
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 text-[11px] font-mono font-bold">
                      {group.students.length} karateca{group.students.length > 1 ? 's' : ''}
                    </span>
                  </div>

                  {/* CENTRO: TÉCNICA ACTIVA EN EJECUCIÓN (GUÍA EN VIVO PARA TATAMI) */}
                  <div className="flex-1 flex flex-col items-center justify-center text-center px-2 min-w-0">
                    <div className="text-[10px] font-black text-amber-400 uppercase tracking-widest">
                      🥋 Técnica en Ejecución ({safeTechIdx + 1} de {groupTechs.length || 1})
                    </div>
                    <h2 className="text-xl sm:text-2xl md:text-3xl font-black text-white tracking-wide uppercase drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)] text-center leading-tight">
                      {groupActiveTech?.name}
                    </h2>
                    {groupActiveTech?.stance && (
                      <span className="text-xs text-slate-400 font-mono mt-0.5">
                        Postura: <strong className="text-slate-200">{groupActiveTech.stance}</strong>
                      </span>
                    )}
                  </div>

                  {/* Lado Derecho: Fase y Rango */}
                  <div className="hidden md:flex items-center gap-2 shrink-0 self-center justify-end min-w-[120px]">
                    <span className="text-xs text-amber-400/90 font-mono font-bold bg-slate-900 border border-slate-800 px-2.5 py-0.5 rounded-lg shadow-2xs">
                      {phaseTitleName} Oficial
                    </span>
                  </div>
                </div>

                {/* 2. BARRA DE GUÍA DE TÉCNICAS: NAVEGACIÓN PASO A PASO */}
                {groupTechs.length > 0 && (
                  <div className="flex items-center justify-between gap-2 py-2 px-3 bg-slate-950/90 border-b border-slate-800 overflow-x-auto scrollbar-none">
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSelectedTechniqueIndex(prev => Math.max(0, prev - 1))}
                        disabled={safeTechIdx === 0}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-30 disabled:pointer-events-none text-white text-xs font-bold transition-all cursor-pointer flex items-center gap-1 shrink-0"
                        title="Técnica anterior"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Anterior</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none py-0.5 px-1">
                      <span className="text-[10px] font-bold text-slate-400 uppercase mr-1 shrink-0">
                        Temario:
                      </span>
                      {groupTechs.map((t, tIdx) => {
                        const isSelected = safeTechIdx === tIdx;
                        return (
                          <button
                            key={t.id || tIdx}
                            type="button"
                            onClick={() => setSelectedTechniqueIndex(tIdx)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all border shrink-0 cursor-pointer ${
                              isSelected
                                ? 'bg-[#BE1622] text-white border-[#BE1622] shadow-xs scale-102 font-black'
                                : 'bg-slate-900 text-slate-300 hover:bg-slate-800 border-slate-700'
                            }`}
                            title={t.name}
                          >
                            {tIdx + 1}. {t.name.split(' ')[0]}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSelectedTechniqueIndex(prev => Math.min(groupTechs.length - 1, prev + 1))}
                        disabled={safeTechIdx >= groupTechs.length - 1}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-30 disabled:pointer-events-none text-white text-xs font-bold transition-all cursor-pointer flex items-center gap-1 shrink-0"
                        title="Siguiente técnica"
                      >
                        <span className="hidden sm:inline">Siguiente</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {/* 3. ABAJO EN LA PANTALLA (SIEMPRE VISIBLE): TABLA DE ASPECTOS Y ESTRELLAS (10/10 INICIAL) */}
                <div className="p-2 space-y-2 bg-slate-950/40">
                  <div className="p-2.5 rounded-xl bg-amber-950/30 border border-amber-500/30 flex flex-wrap items-center justify-between text-xs text-amber-200 gap-2">
                    <span className="font-bold flex items-center gap-1.5">
                      <Star className="w-4 h-4 text-amber-400 fill-amber-400 shrink-0" />
                      <span>
                        {effectivePhase === 'kata'
                          ? 'Rúbrica Oficial de Kata (WKF - 10 Criterios): Las estrellas inician al 100% (10/10). Reduzca estrellas o medias estrellas al observar detalles técnicos por atleta.'
                          : effectivePhase === 'kumite'
                            ? 'Rúbrica Oficial de Kumite: Las estrellas inician al 100% (10/10). Reduzca estrellas o medias estrellas al observar detalles de combate por atleta.'
                            : 'Rúbrica Oficial ISKF: Las estrellas inician al 100% (10/10). Reduzca estrellas o medias estrellas al observar detalles en cada criterio técnico por atleta.'}
                      </span>
                    </span>
                    <span className="text-[11px] text-amber-300/80 font-mono">
                      {effectivePhase === 'kata'
                        ? `Kata activo: ${groupActiveTech?.name || 'Kata Oficial'}`
                        : effectivePhase === 'kumite'
                          ? `Modalidad activa: ${groupActiveTech?.name || 'Kumite Oficial'}`
                          : `Guía activa: ${groupActiveTech?.name || 'Kihon Oficial'}`}
                    </span>
                  </div>

                  {/* Selector rápido de categorías para enfocar o ver todos los aspectos de Kihon */}
                  {effectivePhase === 'kihon' && (
                    <div className="flex items-center gap-1.5 flex-wrap p-2 bg-slate-900 border border-slate-800 rounded-xl">
                      <span className="text-[11px] font-bold text-slate-400 mr-1 flex items-center gap-1">
                        <Filter className="w-3.5 h-3.5 text-amber-400" />
                        <span>Aspectos Técnicos:</span>
                      </span>
                      {[
                        { key: 'all', label: 'Ver Todos', count: groupCriteria.length, icon: '🌟' },
                        { key: 'piernas', label: 'Piernas', count: groupCriteria.filter(c => c.category === 'piernas').length, icon: '🦵' },
                        { key: 'tronco', label: 'Tronco', count: groupCriteria.filter(c => c.category === 'tronco').length, icon: '🥋' },
                        { key: 'brazos', label: 'Brazos', count: groupCriteria.filter(c => c.category === 'brazos').length, icon: '🥊' },
                        { key: 'estado_fisico_mental', label: 'Físico / Mental', count: groupCriteria.filter(c => c.category === 'estado_fisico_mental').length, icon: '⚡' }
                      ].map(cat => {
                        const isSelected = selectedAspectCategory === cat.key;
                        return (
                          <button
                            key={cat.key}
                            type="button"
                            onClick={() => setSelectedAspectCategory(cat.key)}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                              isSelected
                                ? 'bg-amber-500 text-black border-amber-400 shadow-xs font-black scale-102'
                                : 'bg-slate-950/80 text-slate-300 hover:bg-slate-800 hover:text-white border-slate-800'
                            }`}
                          >
                            <span>{cat.icon}</span>
                            <span>{cat.label}</span>
                            <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full ${
                              isSelected ? 'bg-black/20 text-black' : 'bg-slate-800 text-slate-400'
                            }`}>
                              {cat.count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Barra informativa y selector independiente por Kata (Kata 1, Kata 2...) */}
                  {effectivePhase === 'kata' && (
                    <div className="flex items-center justify-between gap-2 p-2.5 bg-slate-900 border border-purple-500/35 rounded-xl flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2.5 py-1 rounded-md text-[11px] font-black bg-purple-500/20 text-purple-200 border border-purple-500/40 flex items-center gap-1">
                          <span>📜</span>
                          <span>
                            {groupTechs.length > 1
                              ? `Evaluando Kata ${safeTechIdx + 1} de ${groupTechs.length}: ${groupActiveTech?.name || `Kata ${safeTechIdx + 1}`}`
                              : `Rúbrica Oficial WKF: ${groupActiveTech?.name || 'Kata Oficial'}`}
                          </span>
                        </span>
                        {groupTechs.length > 1 && (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {groupTechs.map((kt, kIdx) => {
                              const isCurrentKata = safeTechIdx === kIdx;
                              return (
                                <button
                                  key={kt.id || kIdx}
                                  type="button"
                                  onClick={() => setSelectedTechniqueIndex(kIdx)}
                                  className={`px-3 py-1 rounded-lg text-xs font-black transition-all border cursor-pointer flex items-center gap-1.5 ${
                                    isCurrentKata
                                      ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-sm'
                                      : 'bg-slate-950 text-slate-300 border-slate-700 hover:border-purple-400 hover:text-white'
                                  }`}
                                >
                                  <span>🥋 Kata {kIdx + 1}:</span>
                                  <span>{kt.name}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      <span className="text-[11px] font-mono text-purple-300/90 font-bold bg-slate-950 px-2.5 py-1 rounded border border-purple-500/25">
                        {groupTechs.length > 1
                          ? `Cada Kata se califica por aparte y se promedia`
                          : `${displayedCriteria.length} Criterios WKF`}
                      </span>
                    </div>
                  )}

                  {/* Barra informativa para Kumite */}
                  {effectivePhase === 'kumite' && (
                    <div className="flex items-center justify-between gap-2 p-2 bg-slate-900 border border-rose-500/30 rounded-xl flex-wrap">
                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-md text-[11px] font-black bg-rose-500/20 text-rose-300 border border-rose-500/40 flex items-center gap-1">
                          <span>⚔️</span>
                          <span>Criterios Oficiales de Combate (Kumite Tradicional ISKF)</span>
                        </span>
                        <span className="text-xs text-slate-400 hidden sm:inline">
                          Distancia • Guardia • Timing • Control • Precisión • Bloqueo • Kime/Kiai • Zanshin
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-rose-300/80 font-bold bg-slate-950 px-2 py-0.5 rounded border border-rose-500/20">
                        {displayedCriteria.length} Criterios
                      </span>
                    </div>
                  )}

                  <div className="overflow-x-auto custom-scrollbar pb-2">
                    <table className="w-full text-left border-collapse min-w-[700px]">
                      <thead>
                        <tr className="bg-slate-950/70 border-b border-slate-800 text-[11px] font-black uppercase tracking-wider text-slate-400">
                          <th className="py-2.5 px-3 min-w-[250px] sm:min-w-[280px] align-middle sticky left-0 z-30 bg-slate-950 border-r-2 border-slate-700/80 shadow-[4px_0_12px_rgba(0,0,0,0.6)]">
                            Karateca
                          </th>
                          {displayedCriteria.map((criterion, cIdx) => (
                            <th
                              key={criterion.key}
                              className={`py-2 px-1 text-center align-middle min-w-[120px] sm:min-w-[140px] max-w-[200px] ${
                                cIdx > 0 ? 'border-l border-red-500/35' : 'border-l border-slate-800/60'
                              }`}
                            >
                              <div className="flex flex-col items-center gap-1">
                                <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md whitespace-nowrap flex items-center gap-1 shadow-2xs border ${
                                  criterion.categoryBadge || 'bg-amber-400/10 border-amber-400/25 text-amber-300'
                                }`}>
                                  <span>{criterion.categoryIcon || getMartialCriterionIcon(criterion)}</span>
                                  <span>{criterion.categoryTitle || criterion.short || `Aspecto #${cIdx + 1}`}</span>
                                </span>
                                <span className="text-[11px] font-bold text-slate-200 leading-tight text-center line-clamp-3 hover:line-clamp-none cursor-help px-1" title={criterion.desc || criterion.label}>
                                  {criterion.label}
                                </span>
                              </div>
                            </th>
                          ))}
                          <th className="py-2 px-1 text-center w-14 align-middle border-l border-slate-800">
                            Nota
                          </th>
                          <th className="py-2 px-2 w-28 text-right align-middle">
                            Comentarios
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {group.students.map((student, sIdx) => {
                          const sId = String(student._id || student.id);
                          const ev = evaluationsByStudent[sId] || { scores: {}, observations: {}, notes: '', phaseNotes: {} };
                          const scores = ev.scores || {};
                          const studentPhoto = student.photo || student.photoUrl || student.image || student.avatar;

                          // Prefijo independiente por Kata cuando la fase es 'kata' (Kata 1 = 'kata', Kata 2 = 'kata2', etc.)
                          const activeScorePrefix = effectivePhase === 'kata'
                            ? (safeTechIdx === 0 ? 'kata' : `kata${safeTechIdx + 1}`)
                            : effectivePhase;
                          const activeNotePhaseKey = effectivePhase === 'kata'
                            ? (safeTechIdx === 0 ? 'kata' : `kata_${safeTechIdx + 1}`)
                            : effectivePhase;
                          const allowLegacyAlias = effectivePhase !== 'kata' || safeTechIdx === 0;

                          // Calcular promedio del paso/Kata activo en base a los criterios del estudiante
                          const aspectScores = groupCriteria.map(c => {
                            const ck = `${activeScorePrefix}_${c.key}`;
                            const val = scores[ck] !== undefined
                              ? Number(scores[ck])
                              : (allowLegacyAlias && scores[`${effectivePhase}_rubric_${c.key}`] !== undefined
                                  ? Number(scores[`${effectivePhase}_rubric_${c.key}`])
                                  : (allowLegacyAlias && scores[c.key] !== undefined ? Number(scores[c.key]) : 10));
                            return val;
                          });
                          const techAvg = aspectScores.length > 0
                            ? (aspectScores.reduce((acc, v) => acc + v, 0) / aspectScores.length)
                            : 10;

                          const studentKataBreak = effectivePhase === 'kata' && groupTechs.length > 1
                            ? getStudentKataBreakdown(student, scores)
                            : null;

                          const studentPhaseNotes = ev.phaseNotes?.[activeNotePhaseKey] !== undefined
                            ? ev.phaseNotes[activeNotePhaseKey]
                            : (effectivePhase === 'kihon' ? (ev.notes || '') : '');
                          const hasPhaseNotes = Boolean(studentPhaseNotes && studentPhaseNotes.trim().length > 0);

                          return (
                            <tr
                              key={sId}
                              className="hover:bg-slate-800/40 transition-colors group"
                            >
                              <td className="py-2.5 px-3 min-w-[250px] sm:min-w-[280px] align-middle sticky left-0 z-20 bg-slate-900 group-hover:bg-slate-800 border-r-2 border-slate-700/80 shadow-[4px_0_12px_rgba(0,0,0,0.6)]">
                                <div className="flex items-center gap-2">
                                  {isDirectorRoy && (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenEditStudentModal(student)}
                                      className="p-1 rounded-lg bg-amber-500/15 hover:bg-amber-500 text-amber-300 hover:text-black border border-amber-500/40 transition-all cursor-pointer shrink-0"
                                      title="Sensei Roy: Editar datos o fotografía del atleta"
                                    >
                                      <Edit3 className="w-3 h-3" />
                                    </button>
                                  )}

                                  <span className="text-[10px] font-mono font-bold text-slate-500 w-4 shrink-0 text-center">
                                    #{sIdx + 1}
                                  </span>

                                  <div
                                    onClick={() => isDirectorRoy && handleOpenEditStudentModal(student)}
                                    className={`w-8 h-8 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center font-black text-xs text-slate-300 overflow-hidden shrink-0 ${
                                      isDirectorRoy ? 'cursor-pointer hover:border-amber-400' : ''
                                    }`}
                                    title={isDirectorRoy ? "Clic para subir/cambiar fotografía" : student.name}
                                  >
                                    {studentPhoto ? (
                                      <img
                                        src={studentPhoto}
                                        alt={student.name}
                                        className="w-full h-full object-cover"
                                        onError={(e) => {
                                          e.currentTarget.style.display = 'none';
                                          const parent = e.currentTarget.parentElement;
                                          if (parent && !parent.querySelector('.fallback-initials')) {
                                            const span = document.createElement('span');
                                            span.className = 'fallback-initials font-black text-xs text-slate-300';
                                            span.innerText = student.name ? student.name.substring(0, 2).toUpperCase() : '🥋';
                                            parent.appendChild(span);
                                          }
                                        }}
                                      />
                                    ) : (
                                      student.name ? student.name.substring(0, 2).toUpperCase() : <User className="w-4 h-4 text-slate-400" />
                                    )}
                                  </div>

                                  <div className="leading-snug min-w-0 flex-1">
                                    <div className="text-xs font-black text-white whitespace-normal break-words leading-tight" title={student.name}>
                                      {student.name}
                                    </div>
                                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                      <span className="text-[10px] text-slate-400 font-mono whitespace-nowrap">
                                        {student.currentRank}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => handleOpenObsModal(student)}
                                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9px] font-bold transition-all border ${
                                          hasPhaseNotes
                                            ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 hover:bg-amber-500/30 shadow-[0_0_8px_rgba(245,158,11,0.25)]'
                                            : 'bg-slate-800 text-slate-400 hover:text-white border-slate-700'
                                        }`}
                                        title={`Notas de ${effectivePhase} para ${student.name}`}
                                      >
                                        <MessageSquare className="w-2.5 h-2.5 shrink-0" />
                                        <span>{hasPhaseNotes ? 'Notas' : '+Nota'}</span>
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              </td>

                              {/* Celdas con las 10 estrellas por criterio (10/10 pre-llenadas, independientes por cada Kata) */}
                              {displayedCriteria.map((criterion, cIdx) => {
                                const criterionKey = `${activeScorePrefix}_${criterion.key}`;
                                const currentVal = scores[criterionKey] !== undefined
                                  ? Number(scores[criterionKey])
                                  : (allowLegacyAlias && scores[`${effectivePhase}_rubric_${criterion.key}`] !== undefined
                                      ? Number(scores[`${effectivePhase}_rubric_${criterion.key}`])
                                      : (allowLegacyAlias && scores[criterion.key] !== undefined ? Number(scores[criterion.key]) : 10));

                                return (
                                  <td
                                    key={criterion.key}
                                    className={`py-2 px-1 text-center transition-all ${
                                      cIdx > 0 ? 'border-l border-red-500/30' : 'border-l border-slate-800/40'
                                    }`}
                                  >
                                    <div className="flex flex-col items-center justify-center">
                                      <div className="flex flex-col items-center justify-center gap-0.5 select-none bg-slate-900/60 p-1 rounded-xl border border-slate-800/80">
                                        {/* Fila 1: Estrellas 1 a 5 */}
                                        <div className="flex items-center justify-center gap-1">
                                          {[1, 2, 3, 4, 5].map(starVal => {
                                            const isFilled = starVal <= currentVal;
                                            const isHalf = !isFilled && (starVal - 0.5 <= currentVal);
                                            return (
                                              <button
                                                key={starVal}
                                                type="button"
                                                onClick={(e) => handleStarClick(student, criterionKey, starVal, e)}
                                                onDoubleClick={(e) => handleStarDoubleClick(student, criterionKey, starVal, e)}
                                                className="p-0.5 sm:p-1 rounded-lg transition-transform active:scale-90 cursor-pointer hover:bg-slate-800"
                                                title={`${criterion.label}: ${starVal}/10 estrellas (Doble clic para ${starVal - 0.5} media estrella)`}
                                              >
                                                {isHalf ? (
                                                  <span className="relative inline-flex items-center justify-center">
                                                    <Star className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-700" />
                                                    <StarHalf className="w-3.5 h-3.5 sm:w-4 sm:h-4 absolute inset-0 text-amber-400 fill-amber-400" />
                                                  </span>
                                                ) : (
                                                  <Star
                                                    className={`w-3.5 h-3.5 sm:w-4 sm:h-4 transition-colors ${
                                                      isFilled
                                                        ? 'text-amber-400 fill-amber-400'
                                                        : 'text-slate-700 hover:text-amber-300'
                                                    }`}
                                                  />
                                                )}
                                              </button>
                                            );
                                          })}
                                        </div>

                                        {/* Fila 2: Estrellas 6 a 10 */}
                                        <div className="flex items-center justify-center gap-1">
                                          {[6, 7, 8, 9, 10].map(starVal => {
                                            const isFilled = starVal <= currentVal;
                                            const isHalf = !isFilled && (starVal - 0.5 <= currentVal);
                                            return (
                                              <button
                                                key={starVal}
                                                type="button"
                                                onClick={(e) => handleStarClick(student, criterionKey, starVal, e)}
                                                onDoubleClick={(e) => handleStarDoubleClick(student, criterionKey, starVal, e)}
                                                className="p-0.5 sm:p-1 rounded-lg transition-transform active:scale-90 cursor-pointer hover:bg-slate-800"
                                                title={`${criterion.label}: ${starVal}/10 estrellas (Doble clic para ${starVal - 0.5} media estrella)`}
                                              >
                                                {isHalf ? (
                                                  <span className="relative inline-flex items-center justify-center">
                                                    <Star className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-700" />
                                                    <StarHalf className="w-3.5 h-3.5 sm:w-4 sm:h-4 absolute inset-0 text-amber-400 fill-amber-400" />
                                                  </span>
                                                ) : (
                                                  <Star
                                                    className={`w-3.5 h-3.5 sm:w-4 sm:h-4 transition-colors ${
                                                      isFilled
                                                        ? 'text-amber-400 fill-amber-400'
                                                        : 'text-slate-700 hover:text-amber-300'
                                                    }`}
                                                  />
                                                )}
                                              </button>
                                            );
                                          })}
                                        </div>
                                      </div>
                                      <span className="text-[10px] font-mono text-slate-400 mt-0.5">
                                        {currentVal > 0 ? `${currentVal}/10` : '10/10'}
                                      </span>
                                    </div>
                                  </td>
                                );
                              })}

                              {/* Columna: Nota del Kata activo / promedio de la fase */}
                              <td className="py-2 px-2 text-center align-middle border-l border-slate-800">
                                <div className="flex flex-col items-center justify-center gap-0.5">
                                  <span
                                    className={`text-xs font-black font-mono px-2 py-0.5 rounded-lg border ${
                                      techAvg >= 7
                                        ? 'text-emerald-300 bg-emerald-950/60 border-emerald-500/30'
                                        : 'text-amber-300 bg-amber-950/60 border-amber-500/30'
                                    }`}
                                    title={studentKataBreak ? `Nota de Kata ${safeTechIdx + 1}` : 'Nota promedio de la fase'}
                                  >
                                    {Math.round(techAvg * 10)}%
                                  </span>
                                  {studentKataBreak ? (
                                    <div className="flex flex-col items-center text-[9px] font-mono leading-tight text-slate-300">
                                      <span className="text-purple-300 font-bold">
                                        {studentKataBreak.katas.map((kt, idx) => `K${idx + 1}:${kt.isEvaluated ? `${kt.score}%` : 'Pend.'}`).join(' • ')}
                                      </span>
                                      <span className="text-amber-300 font-black">
                                        Prom: {studentKataBreak.averageScore}%
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-[10px] text-slate-400 font-mono mt-0.5">
                                      {techAvg.toFixed(1)}/10
                                    </span>
                                  )}
                                </div>
                              </td>

                              {/* Columna: Observaciones y Comentarios del Sensei */}
                              <td className="py-2.5 px-3 text-right align-middle">
                                <button
                                  type="button"
                                  onClick={() => handleOpenObsModal(student)}
                                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl font-bold text-xs transition-all cursor-pointer border active:scale-95 ${
                                    hasPhaseNotes
                                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/50 hover:bg-amber-500/30 shadow-[0_0_10px_rgba(245,158,11,0.25)]'
                                      : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white hover:bg-slate-700'
                                  }`}
                                  title={`Notas y observaciones de ${effectivePhase} para ${student.name}`}
                                >
                                  <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                                  <span>{hasPhaseNotes ? 'Ver Notas' : 'Comentar'}</span>
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 6. BARRA FIJA INFERIOR PARA AVANCE RÁPIDO CON CONTROLES OPERATIVOS INTEGRADOS */}
      {/* ========================================================================= */}
      {/* BARRA INFERIOR: SENSEI (IZQ), BLOQUE, FASES ISKF (CENTRO) Y NAVEGACIÓN (DER) */}
      {/* ========================================================================= */}
      <div className="fixed bottom-0 left-0 right-0 z-40 bg-slate-950/95 backdrop-blur-md border-t border-slate-800 p-2 sm:p-2.5 shadow-2xl">
        <div className="w-full px-2 sm:px-4 flex items-center justify-between gap-2 sm:gap-3 flex-wrap">
          {/* LADO IZQUIERDO: SENSEI QUE ESTÁ EVALUANDO + SELECTOR DE BLOQUE A SU LADO DERECHO */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {/* NOMBRE DEL SENSEI EVALUADOR */}
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 border border-amber-400/40 text-xs shadow-xs">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0"></span>
              <span className="text-amber-400 font-bold shrink-0">Sensei:</span>
              <span className="font-black text-white truncate max-w-[150px] sm:max-w-[220px]">
                {evaluator?.name || 'Sinodal'}
              </span>
              {typeof onChangeEvaluator === 'function' && (
                <button
                  type="button"
                  onClick={async () => {
                    if (outboxPendingCount > 0 && isOnline && !isFlushingOutbox) {
                      await runOutboxSync({ timeoutMs: 8000 });
                    }
                    onChangeEvaluator();
                  }}
                  className="ml-1 px-2 py-0.5 rounded-lg bg-amber-400/15 hover:bg-amber-400/30 text-amber-300 border border-amber-400/40 text-[10px] font-black transition-all cursor-pointer flex items-center gap-1 shrink-0"
                  title="Cambiar el Sensei convocado en nombre del cual estás registrando notas"
                >
                  <ArrowRightLeft className="w-3 h-3" />
                  <span className="hidden sm:inline">Cambiar</span>
                </button>
              )}
              {isUserAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setAdminAuditMode(prev => !prev);
                    setValidationWarning(null);
                    setUnratedStarKeys(new Set());
                  }}
                  className={`ml-1 px-1.5 py-0.5 rounded text-[9px] font-bold border transition-all cursor-pointer ${adminAuditMode
                    ? 'bg-amber-400 text-slate-950 border-amber-300 font-black shadow-xs'
                    : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
                    }`}
                  title={adminAuditMode ? 'Modo Auditor Admin ACTIVO (Sin estrellas)' : 'Modo Auditor Admin INACTIVO'}
                >
                  ⚡ Admin: {adminAuditMode ? 'ON' : 'OFF'}
                </button>
              )}
            </div>

            {/* SELECTOR DE BLOQUES (INMEDIATAMENTE AL LADO DERECHO DEL SENSEI) */}
            <div className="flex items-center gap-1 bg-slate-900/90 p-1 rounded-xl border border-slate-800 shrink-0">
              {call?.isMultiDay && (
                <div className="flex items-center gap-0.5 bg-slate-950 p-0.5 rounded-lg border border-slate-800 shrink-0 mr-1">
                  <button
                    type="button"
                    onClick={() => setDayFilter('all')}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                      dayFilter === 'all'
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Todos
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDayFilter(1);
                      const firstD1 = bloques.findIndex(t => Number(t.day) !== 2);
                      if (firstD1 >= 0) {
                        setSelectedBloqueIndex(firstD1);
                        setSelectedTechniqueIndex(0);
                      }
                    }}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer flex items-center gap-1 ${
                      dayFilter === 1
                        ? 'bg-blue-600 text-white shadow-2xs'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <span>🌅 D1</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDayFilter(2);
                      const firstD2 = bloques.findIndex(t => Number(t.day) === 2);
                      if (firstD2 >= 0) {
                        setSelectedBloqueIndex(firstD2);
                        setSelectedTechniqueIndex(0);
                      }
                    }}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer flex items-center gap-1 ${
                      dayFilter === 2
                        ? 'bg-red-600 text-white shadow-2xs'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <span>🔴 D2</span>
                  </button>
                </div>
              )}

              <span className="text-[11px] font-bold text-slate-400 px-1 hidden md:inline">Bloque:</span>
              {visibleBloques.map((bloque) => {
                const tIdx = bloques.findIndex(t => (t.id || t) === (bloque.id || bloque));
                const isSelected = selectedBloqueIndex === tIdx;
                const studentCount = (bloque.studentIds || []).length;
                return (
                  <button
                    key={bloque.id || tIdx}
                    type="button"
                    onClick={() => {
                      setSelectedBloqueIndex(tIdx);
                      setSelectedTechniqueIndex(0);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap flex items-center gap-1 ${isSelected
                      ? 'bg-amber-400 text-slate-950 shadow-xs ring-1 ring-amber-300 font-black scale-102'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
                      }`}
                  >
                    <span>{formatBlockTitle(bloque.blockName, `Bloque ${tIdx + 1}`)}</span>
                    {call?.isMultiDay && (
                      <span className={`text-[9px] px-1 py-0.2 rounded font-mono font-bold ${Number(bloque.day) === 2 ? 'bg-red-500/20 text-rose-300' : 'bg-blue-500/20 text-blue-300'
                        }`}>
                        D{Number(bloque.day) === 2 ? 2 : 1}
                      </span>
                    )}
                    <span className={`text-[10px] px-1 py-0.2 rounded-full font-mono ${isSelected ? 'bg-slate-950/20 text-slate-950 font-black' : 'bg-slate-700 text-slate-300'
                      }`}>
                      {studentCount}
                    </span>
                  </button>
                );
              })}

              {/* Botón de Sincronización en Tiempo Real */}
              <button
                type="button"
                onClick={() => pollCallRoster(true)}
                disabled={isSyncingRoster}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition-all cursor-pointer active:scale-95"
                title="Sincronizar bloques y orden de karatecas en vivo"
              >
                <RefreshCw className={`w-3 h-3 ${isSyncingRoster ? 'animate-spin text-amber-400' : 'text-slate-400'}`} />
              </button>
            </div>
          </div>

          {/* CENTRO: FASES OFICIALES ISKF */}
          <div className="flex items-center gap-1 bg-slate-900/90 p-1 rounded-xl border border-slate-800 shrink-0">
            {[
              { key: 'kihon', label: '1. KIHON' },
              { key: 'kumite', label: '2. KUMITE' },
              { key: 'kata', label: '3. KATA' }
            ].map(phase => {
              const isSelected = effectivePhase === phase.key;
              return (
                <button
                  key={phase.key}
                  type="button"
                  onClick={() => {
                    setSelectedPhase(phase.key);
                    setSelectedTechniqueIndex(0);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-black transition-all cursor-pointer whitespace-nowrap ${isSelected
                    ? 'bg-amber-400 text-slate-950 shadow-xs ring-1 ring-amber-300'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                    }`}
                >
                  {phase.label}
                </button>
              );
            })}
          </div>

          {/* LADO DERECHO: HERRAMIENTAS Y NAVEGACIÓN ANTERIOR / SIGUIENTE */}
          <div className="flex items-center gap-2 shrink-0">
            {/* BOTÓN ANTERIOR */}
            {isFirstStepInBloque && hasPrevBloque ? (
              <button
                type="button"
                onClick={handlePrevTechnique}
                className="h-10 px-3 bg-indigo-950 hover:bg-indigo-900 text-amber-300 border border-amber-400/40 rounded-xl text-xs font-black transition-all flex items-center gap-1 cursor-pointer shadow-md active:scale-95 shrink-0"
                title={`Volver a ${formatBlockTitle(bloques[selectedBloqueIndex - 1]?.blockName, `Bloque ${selectedBloqueIndex}`)}`}
              >
                <ChevronLeft className="w-4 h-4 text-amber-400 stroke-[3]" />
                <span className="hidden sm:inline">Bloque Anterior</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handlePrevTechnique}
                disabled={isFirstStepInBloque && !hasPrevBloque}
                className="h-10 px-3 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-bold transition-all disabled:opacity-30 disabled:pointer-events-none flex items-center gap-1 cursor-pointer shrink-0"
                title="Retroceder al paso anterior"
              >
                <ChevronLeft className="w-4 h-4" />
                <span className="hidden sm:inline">Anterior</span>
              </button>
            )}

            {/* Revisar Fase (si hay 2+ Katas, mostrar revisores independientes: Revisar KATA 1 y Revisar KATA 2) */}
            {effectivePhase === 'kata' && maxTechniquesInPhase > 1 ? (
              <div className="flex items-center gap-1.5 shrink-0">
                {Array.from({ length: maxTechniquesInPhase }).map((_, kIdx) => {
                  const isCurrent = selectedTechniqueIndex === kIdx;
                  return (
                    <button
                      key={`rev-kata-${kIdx}`}
                      type="button"
                      onClick={() => handleOpenPhaseReview('kata', kIdx)}
                      className={`h-10 px-2.5 sm:px-3 rounded-xl text-xs font-bold transition-all flex items-center gap-1 cursor-pointer border shrink-0 ${
                        isCurrent
                          ? 'bg-purple-950 hover:bg-purple-900 text-amber-300 border-amber-400/60 shadow-xs font-black'
                          : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                      }`}
                      title={`Revisar y afinar únicamente las notas de Kata ${kIdx + 1}`}
                    >
                      <span>Revisar <strong>KATA {kIdx + 1}</strong></span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => handleOpenPhaseReview(effectivePhase)}
                className="h-10 px-3 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded-xl text-xs font-bold transition-all flex items-center gap-1 cursor-pointer border border-amber-400/30 shrink-0"
                title="Verificar y afinar notas del bloque para esta fase"
              >
                <span>Revisar <strong>{effectivePhase.toUpperCase()}</strong></span>
              </button>
            )}

            {/* Botón Siguiente / Fin de Fase (o Fin de KATA 1 / Fin de KATA 2) */}
            {effectivePhase === 'kata' && maxTechniquesInPhase > 1 ? (
              <button
                type="button"
                onClick={handleNextTechnique}
                className={`h-10 px-4 sm:px-5 font-black rounded-xl text-xs transition-all flex items-center gap-1.5 cursor-pointer shadow-md active:scale-95 shrink-0 ${
                  selectedTechniqueIndex < maxTechniquesInPhase - 1
                    ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                    : hasNextBloque
                    ? 'bg-emerald-400 hover:bg-emerald-300 text-slate-950 ring-2 ring-emerald-300'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                }`}
                title={`Revisar y confirmar Kata ${selectedTechniqueIndex + 1}`}
              >
                <span>Fin de KATA {selectedTechniqueIndex + 1} ►</span>
              </button>
            ) : isLastStepInBloque && hasNextBloque ? (
              <button
                type="button"
                onClick={handleNextTechnique}
                className="h-10 px-4 sm:px-5 bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-black rounded-xl text-xs transition-all flex items-center gap-1.5 cursor-pointer shadow-lg shadow-emerald-500/25 ring-2 ring-emerald-300 active:scale-95 shrink-0"
                title={`Verificar fin de fase y avanzar a ${formatBlockTitle(bloques[selectedBloqueIndex + 1]?.blockName, `Bloque ${selectedBloqueIndex + 2}`)}`}
              >
                <span>Fin de {effectivePhase.toUpperCase()} ►</span>
              </button>
            ) : isLastStepInBloque && !hasNextBloque ? (
              <button
                type="button"
                onClick={handleNextTechnique}
                className="h-10 px-4 sm:px-5 bg-emerald-600 hover:bg-emerald-500 text-white font-black rounded-xl text-xs transition-all flex items-center gap-1.5 cursor-pointer shadow-md active:scale-95 shrink-0"
                title="Has concluido el último bloque del examen"
              >
                <Check className="w-4 h-4 stroke-[3]" />
                <span>Fin de {effectivePhase.toUpperCase()} ►</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleNextTechnique}
                className="h-10 px-4 sm:px-5 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shadow-md active:scale-95 shrink-0"
              >
                <span>{selectedTechniqueIndex < maxTechniquesInPhase - 1 ? 'Siguiente' : `Fin de ${effectivePhase.toUpperCase()} ►`}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            )}

            {/* Sincronización y Pantalla Completa */}
            <div className="hidden lg:flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => pollCallRoster(true)}
                disabled={isSyncingRoster}
                className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer active:scale-95"
                title="Sincronizar padrón en vivo"
              >
                <RotateCcw className={`w-3.5 h-3.5 text-cyan-400 ${isSyncingRoster ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={toggleFullscreen}
                className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer active:scale-95"
                title={isFullscreen ? "Restaurar pantalla" : "Pantalla completa"}
              >
                {isFullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5 text-amber-400" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5 text-amber-400" />
                )}
              </button>
            </div>

            {/* Reloj y Estado */}
            {tatamiClock && (
              <div className="hidden xl:flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-900 border border-amber-400/30 text-amber-300 font-mono text-xs font-black shadow-2xs shrink-0" title="Hora oficial de tatami">
                <Clock className="w-3.5 h-3.5 text-amber-400 animate-pulse" />
                <span>{tatamiClock}</span>
              </div>
            )}
            <div className="flex items-center gap-1.5 shrink-0">
              {(!isOnline || saveStatus === 'offline') ? (
                <button
                  type="button"
                  onClick={() => runOutboxSync()}
                  className="text-xs font-black text-white flex items-center gap-1.5 px-3 py-1 rounded-xl bg-rose-600 hover:bg-rose-500 shadow-md animate-pulse cursor-pointer"
                  title="Sin conexión al servidor. Notas resguardadas en IndexedDB local. Clic para reintentar."
                >
                  <WifiOff className="w-3.5 h-3.5" />
                  <span>
                    OFFLINE{outboxPendingCount > 0 ? ` (${outboxPendingCount} en tablet)` : ''}
                  </span>
                </button>
              ) : (isFlushingOutbox || saveStatus === 'saving') ? (
                <span className="text-xs font-bold text-amber-300 flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-400/20 border border-amber-400/30">
                  <RotateCcw className="w-3.5 h-3.5 animate-spin text-amber-400" />
                  <span>
                    Sincronizando{outboxPendingCount > 0 ? ` (${outboxPendingCount})` : '...'}
                  </span>
                </span>
              ) : (saveStatus === 'error' || outboxPendingCount > 0) ? (
                <button
                  type="button"
                  onClick={() => runOutboxSync()}
                  className="text-xs font-black text-amber-200 hover:text-white flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-rose-950/90 hover:bg-rose-900 border border-rose-500/50 cursor-pointer transition-colors"
                  title={outboxLastError || 'Hay calificaciones pendientes en IndexedDB local. Clic para subir ahora.'}
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                  <span>
                    {outboxPendingCount > 0 ? `${outboxPendingCount} pendiente${outboxPendingCount > 1 ? 's' : ''} • Reintentar` : 'Reintentar BD'}
                  </span>
                </button>
              ) : (
                <span
                  className="text-xs font-bold text-emerald-300 flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-emerald-500/10 border border-emerald-500/30"
                  title="Cola IndexedDB (Dexie) vacía: 100% de tus calificaciones están confirmadas en MongoDB"
                >
                  <Database className="w-3 h-3 text-emerald-400" />
                  <span>Nube 100%</span>
                  {lastConfirmedSyncTime && (
                    <span className="text-[10px] text-emerald-400/70 font-mono hidden sm:inline">
                      ({lastConfirmedSyncTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })})
                    </span>
                  )}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* MODAL: OBSERVACIONES Y NOTAS EN VIÑETAS POR KARATECA */}
      {/* ========================================================================= */}
      {activeObsStudent && (() => {
        const sId = String(activeObsStudent._id || activeObsStudent.id);
        const studentEval = evaluationsByStudent[sId] || {};
        const phaseNotesMap = studentEval.phaseNotes || {};
        const currentBelt = getBeltBadge(activeObsStudent.currentRank);

        // Fase activa en el modal (por defecto la del tatami actual)
        const currentActivePhase = obsModalPhase || effectivePhase || 'kihon';
        const currentPhaseNotes = phaseNotesMap[currentActivePhase] !== undefined
          ? phaseNotesMap[currentActivePhase]
          : (currentActivePhase === 'kihon' ? (studentEval.notes || '') : '');

        const sSyl = getStudentSyllabus(activeObsStudent);
        const studentKatas = (sSyl?.techniques || []).filter(t => (t.group || t.phase || '').toLowerCase() === 'kata');
        const hasMultipleKatas = studentKatas.length > 1;

        const kataPhaseItems = hasMultipleKatas
          ? studentKatas.map((kt, idx) => ({
            key: idx === 0 ? 'kata' : `kata_${idx + 1}`,
            label: `Kata ${idx + 1}`,
            desc: kt.name
          }))
          : [{ key: 'kata', label: 'Kata', desc: studentKatas[0]?.name || 'Formas' }];

        const phaseList = [
          { key: 'kihon', label: 'Kihon', desc: 'Técnicas Básicas' },
          { key: 'kumite', label: 'Kumite', desc: 'Combate' },
          ...kataPhaseItems,
          { key: 'promedio_final', label: 'Promedio Final', desc: 'Exclusivo Sensei Roy', isRoyOnly: true }
        ];

        const activePhaseObj = phaseList.find(p => p.key === currentActivePhase) || phaseList[0];

        const phasePlaceholder = currentActivePhase === 'kihon'
          ? '• Observaciones técnicas de Kihon (posiciones, kime, postura)...\n• Cada línea comienza con viñeta automáticamente.\n• Ejemplo: Corregir rotación de cadera en Gyaku Zuki.'
          : currentActivePhase.startsWith('kata')
            ? `• Observaciones técnicas de ${activePhaseObj.desc || activePhaseObj.label} (ritmo, embusen, postura, kime)...\n• Cada línea comienza con viñeta automáticamente.\n• Ejemplo: Corregir posturas y vista al frente en ${activePhaseObj.desc || 'Kata'}.`
            : currentActivePhase === 'kumite'
              ? '• Observaciones técnicas de Kumite (distancia maai, reflejos, control)...\n• Cada línea comienza con viñeta automáticamente.\n• Ejemplo: Buena distancia y guardia firme, mantener kime en ataque.'
              : currentActivePhase === 'promedio_final'
                ? '• Dictamen y observaciones sobre el promedio final (exclusivo Shihan Roy Gatjens)...\n• Cada línea comienza con viñeta automáticamente.\n• Enfoque 100% correctivo para pulir técnica hacia el siguiente grado.'
                : '• Observaciones de aspectos técnicos generales...\n• Cada línea comienza con viñeta automáticamente.';

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-xs animate-in fade-in duration-150">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-xl overflow-hidden shadow-2xl text-white animate-in zoom-in-95 duration-150 flex flex-col">
              {/* Cabecera del modal */}
              <div className="p-3.5 sm:p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-400/20 text-amber-300 border border-amber-400/30 flex items-center justify-center font-bold text-sm shadow-xs">
                    🥋
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-black text-white">{activeObsStudent.name}</h3>
                      <span className={`text-[9px] px-1.5 py-0.2 rounded font-bold border ${currentBelt.bg}`}>
                        {currentBelt.label}
                      </span>
                    </div>
                    <p className="text-[11px] text-amber-400/90 font-medium mt-0.5">
                      Observación condensada de {activePhaseObj.label} ({activePhaseObj.desc})
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveObsStudent(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Selector de fase: Kihon, Kata, Kumite */}
              <div className="px-4 pt-3.5 pb-1 bg-slate-950/60 border-b border-slate-800/80">
                <div className="flex items-center gap-1.5 p-1 bg-slate-900 rounded-xl border border-slate-800">
                  {phaseList.map((p) => {
                    const pNotes = (phaseNotesMap[p.key] !== undefined
                      ? phaseNotesMap[p.key]
                      : (p.key === 'kihon' ? (studentEval.notes || '') : '')).trim();
                    const isSelected = currentActivePhase === p.key;

                    return (
                      <button
                        key={p.key}
                        type="button"
                        onClick={() => setObsModalPhase(p.key)}
                        className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${isSelected
                          ? 'bg-amber-400 text-slate-950 shadow-xs'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800/70'
                          }`}
                      >
                        <span>{p.label}</span>
                        {pNotes && (
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-slate-950' : 'bg-amber-400'}`}
                            title={`Tiene notas en ${p.label}`}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Contenido: Área de Texto Grande con soporte de Viñetas */}
              <div className="p-4 sm:p-5 space-y-3">
                {currentActivePhase === 'promedio_final' && !isDirectorRoy ? (
                  <div className="py-8 px-5 bg-slate-950/70 border border-slate-800 rounded-xl text-center space-y-3">
                    <div className="w-12 h-12 rounded-2xl bg-amber-400/10 border border-amber-400/30 flex items-center justify-center mx-auto text-amber-400 text-xl shadow-xs">
                      🔒
                    </div>
                    <div>
                      <h4 className="text-sm font-black text-amber-400">
                        Exclusivo Dirección Técnica Nacional
                      </h4>
                      <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto leading-relaxed">
                        El dictamen y comentarios sobre el promedio final están reservados únicamente para el <strong>Shihan Roy Gatjens</strong>. Los demás miembros del tribunal evaluador no pueden editar este apartado.
                      </p>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Barra superior de herramientas de viñetas */}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                        <span>Notas para {activePhaseObj.label}:</span>
                      </label>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleAddBullet(activeObsStudent, currentPhaseNotes, currentActivePhase)}
                          className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 hover:border-amber-400/50 rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                          title="Agregar un nuevo punto de viñeta"
                        >
                          <span>+ Nueva Viñeta (•)</span>
                        </button>
                        {currentPhaseNotes && !currentPhaseNotes.includes('•') && (
                          <button
                            type="button"
                            onClick={() => handleFormatAllAsBullets(activeObsStudent, currentPhaseNotes, currentActivePhase)}
                            className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-lg text-xs font-medium transition-all cursor-pointer"
                            title="Convertir todas las líneas en viñetas"
                          >
                            Formatear con •
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Campo de texto independiente por fase */}
                    <textarea
                      id="sensei-bullet-notes"
                      key={currentActivePhase}
                      rows={7}
                      value={currentPhaseNotes}
                      onChange={(e) => handleBulletInputChange(e, currentPhaseNotes, (val) => handleUpdateStudentNotes(activeObsStudent, val, currentActivePhase))}
                      onKeyDown={(e) => handleNotesKeyDown(e, activeObsStudent, currentPhaseNotes, currentActivePhase)}
                      placeholder={phasePlaceholder}
                      className="w-full bg-slate-950 border border-slate-800 focus:border-amber-400 rounded-xl p-3.5 text-xs sm:text-sm text-slate-100 placeholder-slate-500 focus:outline-hidden transition-colors font-sans leading-relaxed resize-y min-h-[170px]"
                    />

                    <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                      <Info className="w-3.5 h-3.5 text-amber-400/80 shrink-0" />
                      <span>Presiona <strong>Enter</strong> para agregar una nueva viñeta automática en {activePhaseObj.label}.</span>
                    </p>
                  </>
                )}
              </div>

              {/* Pie del modal */}
              <div className="p-3.5 sm:p-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between">
                <span className="text-xs text-slate-400 font-mono">
                  Campo de: <strong className="text-amber-400">{activePhaseObj.label}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setActiveObsStudent(null)}
                  className="px-5 py-2 bg-amber-400 hover:bg-amber-500 text-slate-950 rounded-xl text-xs font-black cursor-pointer shadow-md transition-all active:scale-95"
                >
                  Listo
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ========================================================================= */}
      {/* MODAL INTERSTICIAL DE FIN DE FASE (REVISIÓN Y AJUSTE DE BLOQUE) */}
      {/* ========================================================================= */}
      {showPhaseReviewModal && (
        <div className="fixed inset-0 z-[1100] flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-xs animate-in fade-in duration-150 overflow-y-auto">
          <div className="bg-white rounded-3xl w-full max-w-3xl sm:max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl animate-in zoom-in-95 duration-150 border border-slate-200 my-auto text-slate-900">
            {/* Cabecera Vistosa y Grande con la Fase Activa y Botón de Refrescar Tribunal */}
            <div className="px-5 sm:px-6 py-4 bg-slate-950 text-white border-b border-slate-800 shrink-0">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-13 h-13 sm:w-15 sm:h-15 rounded-2xl bg-[#2D2E83] text-white flex items-center justify-center text-2xl sm:text-3xl shadow-lg border border-indigo-400/40 shrink-0">
                    {phaseToReview === 'kihon' ? '👊' : phaseToReview === 'kata' ? '🥋' : phaseToReview === 'kumite' ? '⚔️' : '📋'}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-bold uppercase tracking-wider text-slate-400">
                      Revisión de Fin de Bloque • {formatBlockTitle(bloques[selectedBloqueIndex]?.blockName, `Bloque ${selectedBloqueIndex + 1}`)}
                    </div>
                    <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                      <span className="text-xs sm:text-sm font-black text-slate-300 uppercase tracking-wider">
                        Evaluando:
                      </span>
                      <span className="text-xl sm:text-2xl lg:text-3xl font-black text-amber-400 tracking-wide uppercase drop-shadow-xs">
                        {phaseToReview === 'kihon'
                          ? '👊 FASE DE KIHON'
                          : phaseToReview === 'kata'
                          ? (kataIndexToReview !== null ? `🥋 REVISIÓN DE KATA ${kataIndexToReview + 1}` : '🥋 FASE DE KATA')
                          : phaseToReview === 'kumite'
                          ? '⚔️ FASE DE KUMITE'
                          : `📋 FASE DE ${phaseToReview.toUpperCase()}`}
                      </span>
                    </div>
                    {phaseToReview === 'kata' && kataIndexToReview !== null && maxTechniquesInPhase > 1 && (
                      <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                        {Array.from({ length: maxTechniquesInPhase }).map((_, kIdx) => (
                          <button
                            key={`modal-kata-tab-${kIdx}`}
                            type="button"
                            onClick={() => handleOpenPhaseReview('kata', kIdx)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-black transition-all cursor-pointer border ${
                              kataIndexToReview === kIdx
                                ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-xs'
                                : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700 hover:text-white'
                            }`}
                          >
                            🥋 Revisor Kata {kIdx + 1}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                  {/* Botón Táctil de Refresco del Tribunal en Tiempo Real */}
                  <button
                    type="button"
                    onClick={() => fetchTribunalProgress(false)}
                    disabled={isLoadingTribunal}
                    className="h-11 sm:h-12 px-3.5 sm:px-4 rounded-xl bg-slate-800 hover:bg-slate-700 active:bg-slate-600 text-white border border-slate-700 flex items-center gap-2 text-xs sm:text-sm font-black transition-all cursor-pointer shadow-xs disabled:opacity-50 select-none"
                    title="Consultar y actualizar calificaciones de los demás Senseis en tiempo real"
                  >
                    <RefreshCw className={`w-4 h-4 sm:w-5 sm:h-5 text-amber-400 ${isLoadingTribunal ? 'animate-spin' : ''}`} />
                    <span className="hidden sm:inline">
                      {isLoadingTribunal ? 'Actualizando...' : 'Refrescar Tribunal'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowPhaseReviewModal(false)}
                    className="w-11 h-11 sm:w-12 sm:h-12 flex items-center justify-center rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer transition-colors shrink-0"
                    title="Volver a la evaluación"
                  >
                    <X className="w-6 h-6" />
                  </button>
                </div>
              </div>
            </div>

            {/* Banner de Mejor Atleta Dividido EXCLUSIVO DE ESTA FASE con Fuentes Grandes */}
            {collegiatePhaseComparison?.hasSplitTop && (
              <div className="px-5 sm:px-6 py-3 bg-amber-500/10 border-b border-amber-400/30 flex items-center justify-between gap-3 text-xs sm:text-sm">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="px-2.5 py-1 rounded-md bg-amber-400 text-slate-950 font-black text-xs uppercase shadow-2xs">
                    ⚡ Criterio Dividido en {phaseToReview.toUpperCase()}
                  </span>
                  <span className="text-slate-700 font-bold text-xs sm:text-sm">
                    Mejor nota de {phaseToReview.toUpperCase()}:
                  </span>
                  <span className="font-semibold text-slate-900 text-xs sm:text-sm">
                    {collegiatePhaseComparison.topPerformerByEvaluator.map((item, i) => (
                      <span key={i}>
                        {i > 0 && <span className="text-slate-400 mx-2">•</span>}
                        <strong className="text-[#2D2E83]">{item.evaluatorName}:</strong> {item.studentName} ({item.score}% en {phaseToReview.toUpperCase()})
                      </span>
                    ))}
                  </span>
                </div>
              </div>
            )}

            {/* Lista de Atletas de el bloque con fuentes ampliadas y controles táctiles para Tablet */}
            <div className="p-4 sm:p-6 overflow-y-auto space-y-4 custom-scrollbar">
              {bloqueStudents.map(student => {
                const sId = String(student._id || student.id);
                const summary = getStudentPhaseSummary(student, phaseToReview);
                const beltBadge = getBeltBadge(student.currentRank);
                const alertInfo = collegiatePhaseComparison?.studentAlerts?.[sId];
                const hasGap = Boolean(alertInfo?.hasGapAlert);
                const topForSenseis = collegiatePhaseComparison?.studentTopFor?.[sId] || [];

                const stTarget = student?.targetRank || student?.currentRank;
                const minPassingGrade = getMinPassingScore(stTarget, gradeConfig);

                // Si estamos en el revisor dedicado de Kata 1 o Kata 2, mostrar EXCLUSIVAMENTE la nota de ESE Kata (sin mezclar con el otro Kata)
                const isSingleKataReviewer = phaseToReview === 'kata' && kataIndexToReview !== null;
                const activeReviewKata = isSingleKataReviewer ? (summary.kataBreakdown?.[kataIndexToReview] || null) : null;
                const displayScore = isSingleKataReviewer
                  ? (activeReviewKata ? activeReviewKata.score : summary.finalScore)
                  : summary.finalScore;
                const isPassedPhase = displayScore >= minPassingGrade;

                const peersScores = (tribunalProgress?.progressByEvaluator || [])
                  .map(evItem => {
                    const isCurrent = (evItem.evaluator?.email || '').trim().toLowerCase() === (evaluatorEmail || '').trim().toLowerCase();
                    const stRecord = evItem.evaluationsByStudent?.[sId];
                    const phaseVal = isSingleKataReviewer && activeReviewKata
                      ? (stRecord?.techniqueAverages?.[activeReviewKata.id] ?? stRecord?.techniqueAverages?.[activeReviewKata.prefix] ?? stRecord?.phaseScores?.kata)
                      : (stRecord?.phaseScores?.[phaseToReview] ?? stRecord?.phaseAverages?.[phaseToReview]);
                    return {
                      name: isCurrent ? 'Tú' : (evItem.evaluator?.name || 'Sensei'),
                      isCurrent,
                      score: typeof phaseVal === 'number' && phaseVal > 0 ? (phaseVal <= 10 ? Math.round(phaseVal * 10) : phaseVal) : null
                    };
                  })
                  .filter(p => !p.isCurrent && p.score !== null);

                return (
                  <div
                    key={sId}
                    className={`p-4 sm:p-5 rounded-2xl transition-all flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm ${!isPassedPhase
                      ? 'bg-rose-50/70 border-2 border-rose-400 shadow-md shadow-rose-500/10'
                      : hasGap
                        ? 'bg-amber-50/90 border-2 border-amber-400 shadow-md shadow-amber-500/20 ring-2 ring-amber-300/60'
                        : 'bg-slate-50 border border-slate-200/90 hover:border-slate-300'
                      }`}
                  >
                    {/* Atleta y Alertas */}
                    <div className="flex items-start sm:items-center gap-3.5 sm:gap-4 min-w-0 flex-1">
                      <div className="w-13 h-13 sm:w-15 sm:h-15 rounded-full bg-slate-200 border-2 border-slate-300 flex items-center justify-center text-slate-800 font-black text-xl sm:text-2xl shrink-0 overflow-hidden shadow-xs">
                        {student.photoUrl ? (
                          <img src={student.photoUrl} alt="" className="w-full h-full object-cover" />
                        ) : (
                          student.name?.charAt(0) || 'K'
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <h4 className="text-base sm:text-lg font-black text-slate-900 tracking-tight">
                            {student.name}
                          </h4>
                          <span className={`text-xs font-bold px-2.5 py-0.5 rounded-md ${beltBadge.className}`}>
                            {student.currentRank || 'Cinta Blanca'}
                          </span>
                          {isSingleKataReviewer && activeReviewKata && (
                            <span className="text-xs font-black px-2.5 py-0.5 rounded-md bg-purple-100 text-purple-900 border border-purple-300">
                              🥋 Kata {kataIndexToReview + 1}: {activeReviewKata.name}
                            </span>
                          )}
                        </div>

                        {/* Píldora de Alerta Discrepancia >= 5% en esta fase específica (Fuente Grande) */}
                        {hasGap && (
                          <div className="mt-2 text-xs sm:text-sm font-black p-2.5 rounded-xl bg-amber-100 text-amber-950 border border-amber-300 shadow-2xs flex items-center gap-2 flex-wrap">
                            <span className="px-2 py-0.5 bg-amber-400 text-slate-950 rounded-md text-xs font-black uppercase shadow-2xs">
                              ⚠️ Dif. {alertInfo.gap}% en {phaseToReview.toUpperCase()}
                            </span>
                            <span className="text-amber-950 font-bold text-xs sm:text-sm">
                              {alertInfo.scoresText}
                            </span>
                          </div>
                        )}

                        {/* Píldora de Mejor Atleta #1 en esta fase específica (Fuente Grande) */}
                        {topForSenseis.length > 0 && (
                          <div className="mt-2 flex items-center gap-2 flex-wrap">
                            <span className="text-xs sm:text-sm font-black px-2.5 py-1 rounded-lg bg-indigo-100 text-[#2D2E83] border border-indigo-200 shadow-2xs flex items-center gap-1.5">
                              <span>👑</span>
                              <span>#1 en {phaseToReview.toUpperCase()} para {topForSenseis.join(', ')}</span>
                            </span>
                          </div>
                        )}

                        <div className="mt-2 text-xs sm:text-sm text-slate-600 font-semibold font-mono">
                          {isSingleKataReviewer && activeReviewKata ? (
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-purple-900 font-bold">
                                Estrellas Kata {kataIndexToReview + 1} ({activeReviewKata.name}): {activeReviewKata.score}%
                              </span>
                              {kataIndexToReview > 0 && summary.kataBreakdown.length > 1 && (
                                <span className="px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-800 text-xs font-black">
                                  {summary.kataBreakdown.map((kt, idx) => `K${idx + 1}: ${kt.score}%`).join(' • ')} → Prom. Final Kata: {Math.round(summary.kataBreakdown.reduce((a, b) => a + b.score, 0) / summary.kataBreakdown.length)}%
                                </span>
                              )}
                            </div>
                          ) : isSingleKataReviewer && !activeReviewKata ? (
                            <span className="text-slate-500 font-medium">
                              Este grado solo evalúa 1 Kata (Kata 1: {summary.kataBreakdown?.[0]?.score ?? summary.baseScore}%).
                            </span>
                          ) : summary.adjustment !== 0 ? (
                            <span className="text-indigo-700 font-black">
                              Promedio estrellas {phaseToReview.toUpperCase()}: {summary.baseScore}% • Ajuste residual: {summary.adjustment > 0 ? `+${summary.adjustment}%` : `${summary.adjustment}%`}
                            </span>
                          ) : (
                            <span className="text-slate-500 font-medium">
                              Promedio estrellas {phaseToReview.toUpperCase()}: {summary.baseScore}% (sincronizado con estrellas)
                            </span>
                          )}
                        </div>

                        {/* Calificaciones en Vivo de los Colegas del Tribunal */}
                        {peersScores.length > 0 && (
                          <div className="mt-2.5 text-xs p-2 rounded-xl bg-blue-50/90 border border-blue-200/90 flex items-center gap-2 flex-wrap shadow-2xs">
                            <span className="px-2 py-0.5 bg-[#2D2E83] text-white rounded-md text-[10px] font-black uppercase tracking-wider">
                              🥋 Tribunal en Tatami
                            </span>
                            {peersScores.map((p, idx) => (
                              <span key={idx} className="font-bold text-xs text-slate-800">
                                {p.name}: <strong className="text-indigo-700 font-mono text-xs sm:text-sm">{p.score}%</strong>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Stepper Táctil: En revisor de Kata 1 o Kata 2 controla EXCLUSIVAMENTE ese Kata */}
                    {isSingleKataReviewer && !activeReviewKata ? (
                      <div className="px-4 py-2.5 rounded-2xl bg-slate-100 border border-slate-200 text-xs font-bold text-slate-600 text-center shrink-0">
                        Solo 1 Kata ({summary.kataBreakdown?.[0]?.score ?? summary.finalScore}%)
                      </div>
                    ) : (
                      <div className="flex items-center justify-end gap-2.5 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-slate-200">
                        <button
                          type="button"
                          onClick={() => handleAdjustStudentPhase(student, phaseToReview, -1, isSingleKataReviewer ? kataIndexToReview : null)}
                          disabled={displayScore <= 0}
                          className="w-13 h-13 sm:w-14 sm:h-14 rounded-2xl bg-white border-2 border-slate-300 hover:bg-slate-100 active:bg-slate-200 text-slate-800 text-2xl font-black flex items-center justify-center cursor-pointer shadow-sm disabled:opacity-30 transition-all select-none"
                          title="Disminuir calificación (-1%)"
                        >
                          ▼
                        </button>

                        <div className="flex flex-col items-center justify-center gap-0.5 min-w-[90px] sm:min-w-[125px]">
                          <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 text-center">
                            {isSingleKataReviewer
                              ? `Kata ${kataIndexToReview + 1} (${evaluator?.name?.split(' ')[0] || 'Sensei'}):`
                              : `Tu Nota (${evaluator?.name?.split(' ')[0] || 'Evaluador'}):`}
                          </span>
                          <div className={`w-20 sm:w-22 text-center font-mono text-2xl sm:text-3xl font-black select-none tracking-tight ${isPassedPhase ? 'text-[#2D2E83]' : 'text-rose-600'
                            }`}>
                            {displayScore}%
                          </div>
                          <span className={`px-2 py-0.5 rounded-md text-[10px] sm:text-[11px] font-black uppercase tracking-wider border shadow-2xs ${isPassedPhase
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                            : 'bg-rose-100 text-rose-800 border-rose-300 animate-pulse'
                            }`}>
                            {isPassedPhase ? 'Aprobado' : `Reprobado (< ${minPassingGrade}%)`}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleAdjustStudentPhase(student, phaseToReview, 1, isSingleKataReviewer ? kataIndexToReview : null)}
                          disabled={displayScore >= 100}
                          className="w-13 h-13 sm:w-14 sm:h-14 rounded-2xl bg-white border-2 border-slate-300 hover:bg-slate-100 active:bg-slate-200 text-slate-800 text-2xl font-black flex items-center justify-center cursor-pointer shadow-sm disabled:opacity-30 transition-all select-none"
                          title="Aumentar calificación (+1%)"
                        >
                          ▲
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* AVISOS DE CONFIRMACIÓN O BLOQUEO POR RED */}
            {phaseSyncError && (
              <div className="mx-5 sm:mx-6 my-3 p-4 rounded-2xl bg-rose-50 border-2 border-rose-500 text-rose-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
                <div className="flex items-start gap-3">
                  <WifiOff className="w-6 h-6 text-rose-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-black text-sm text-rose-800">
                      BLOQUEO PREVENTIVO: SIN CONFIRMACIÓN EN MONGODB
                    </p>
                    <p className="text-xs text-rose-700 leading-relaxed font-semibold">
                      {phaseSyncError}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => downloadOutboxBackupJson({
                    callId: effectiveCallIdForOutbox,
                    evaluatorEmail,
                    callTitle: call?.title || 'Examen_Tecnico_ISKF'
                  })}
                  className="px-3.5 py-2 rounded-xl bg-white hover:bg-rose-100 text-rose-800 border border-rose-300 text-xs font-black flex items-center gap-1.5 cursor-pointer shrink-0 shadow-2xs"
                  title="Descargar respaldo JSON de contingencia desde IndexedDB local"
                >
                  <Download className="w-4 h-4" />
                  <span>Respaldo JSON</span>
                </button>
              </div>
            )}

            {phaseSyncSuccess && (
              <div className="mx-5 sm:mx-6 my-3 p-4 rounded-2xl bg-emerald-50 border-2 border-emerald-500 text-emerald-900 flex items-center gap-3 shadow-lg animate-in fade-in">
                <Check className="w-6 h-6 text-emerald-600 shrink-0" />
                <div>
                  <p className="font-black text-sm text-emerald-800">
                    ✅ ¡CALIFICACIONES CONFIRMADAS EN BASE DE DATOS!
                  </p>
                  <p className="text-xs text-emerald-700 font-semibold">
                    Las notas de todos los alumnos de este bloque se guardaron con éxito en el servidor. Avanzando...
                  </p>
                </div>
              </div>
            )}

            {/* Pie del Modal con Botones Grandes Cómodos para Tablet */}
            <div className="px-5 sm:px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setShowPhaseReviewModal(false)}
                className="h-13 sm:h-14 px-5 sm:px-6 rounded-xl font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 text-xs sm:text-sm cursor-pointer transition-colors"
              >
                ◄ Volver a Técnicas
              </button>

              <button
                type="button"
                onClick={handleConfirmPhaseReview}
                disabled={isConfirmingPhase}
                className={`h-13 sm:h-14 px-6 sm:px-7 rounded-xl font-bold text-white text-xs sm:text-sm shadow-md transition-all flex items-center gap-2 cursor-pointer active:scale-95 disabled:opacity-50 ${
                  phaseSyncError
                    ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-600/30 animate-pulse'
                    : 'bg-[#2D2E83] hover:bg-[#232468]'
                }`}
              >
                {isConfirmingPhase && <RefreshCw className="w-4 h-4 animate-spin text-amber-300" />}
                <span>
                  {isConfirmingPhase ? (
                    'Verificando y Guardando en Base de Datos...'
                  ) : phaseSyncError ? (
                    '🔄 Reintentar Guardado en Servidor Ahora'
                  ) : phaseToReview === 'kata' && kataIndexToReview !== null && kataIndexToReview < maxTechniquesInPhase - 1 ? (
                    <>Aprobar KATA {kataIndexToReview + 1} y Pasar a <span className="text-amber-300 font-black uppercase text-sm sm:text-base ml-1 px-2 py-0.5 rounded-lg bg-amber-400/20 border border-amber-400/40">KATA {kataIndexToReview + 2}</span> ►</>
                  ) : !isLastPhaseInBloque ? (
                    <>Aprobar {phaseToReview === 'kata' && kataIndexToReview !== null ? `KATA ${kataIndexToReview + 1}` : phaseToReview.toUpperCase()} y Pasar a <span className="text-amber-300 font-black uppercase text-sm sm:text-base ml-1 px-2 py-0.5 rounded-lg bg-amber-400/20 border border-amber-400/40">{availablePhaseKeys[currentPhaseIndex + 1]?.toUpperCase()}</span> ►</>
                  ) : hasNextBloque ? (
                    <>Aprobar {phaseToReview === 'kata' && kataIndexToReview !== null ? `KATA ${kataIndexToReview + 1}` : phaseToReview.toUpperCase()} y Pasar a <span className="text-amber-300 font-black ml-1">Siguiente Bloque</span> ►</>
                  ) : (
                    <>Concluir Examen y Ver <span className="text-amber-300 font-black ml-1">Dictamen Final</span> ►</>
                  )}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: MONITOR DEL TRIBUNAL (SUPERVISIÓN BLOQUE POR BLOQUE DE COLEGAS) */}
      {/* ========================================================================= */}
      {showTribunalMonitorModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-xs animate-in fade-in duration-150 overflow-y-auto">
          <div className="bg-slate-100 rounded-3xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl animate-in zoom-in-95 duration-150 border border-slate-700 my-auto text-slate-900">
            {/* Cabecera del modal */}
            <div className="px-5 py-3.5 bg-slate-950 text-white flex items-center justify-between border-b border-slate-800 shrink-0">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-black text-sm">
                  <Users className="w-4 h-4" />
                </span>
                <div>
                  <h3 className="text-sm font-black text-white">Monitor del Tribunal Examinador</h3>
                  <p className="text-[11px] text-slate-400">
                    Supervisión en tiempo real bloque por bloque de los demás Senseis
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowTribunalMonitorModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Contenido con Scroll */}
            <div className="p-4 sm:p-6 overflow-y-auto flex-1 custom-scrollbar">
              <TribunalProgressMonitor
                call={call}
                students={liveStudents}
                isAdmin={Boolean(isAdmin)}
                currentEvaluatorEmail={evaluatorEmail}
                currentEvaluatorToken={evaluator?.token}
              />
            </div>

            {/* Pie del modal */}
            <div className="px-5 py-3 bg-white border-t border-slate-200 flex items-center justify-between shrink-0">
              <span className="text-xs text-slate-500 font-medium">
                ISKF Costa Rica • Tribunal Oficial
              </span>
              <button
                type="button"
                onClick={() => setShowTribunalMonitorModal(false)}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-black transition-all cursor-pointer"
              >
                Cerrar Monitor
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ========================================================================= */}
      {/* MODAL: ASPECTOS A CONSIDERAR DEL KARATECA (EMITE SOMBRA RADIANTE) */}
      {/* ========================================================================= */}
      {selectedStudentForAspects && (
        <div className="fixed inset-0 z-[1250] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-slate-900 text-white rounded-3xl border border-amber-500/50 shadow-2xl max-w-md w-full p-5 space-y-4 animate-in zoom-in-95 duration-200 shadow-[0_0_30px_rgba(245,158,11,0.25)]">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-500/50 text-amber-300 flex items-center justify-center shadow-[0_0_12px_rgba(245,158,11,0.4)]">
                  <AlertTriangle className="w-5 h-5 animate-pulse" />
                </div>
                <div>
                  <h4 className="text-sm font-black text-white">Aspectos a Considerar</h4>
                  <p className="text-xs text-amber-300 font-bold">{selectedStudentForAspects.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudentForAspects(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-2 custom-scrollbar">
              {/* Condición Especial */}
              {(selectedStudentForAspects.hasSpecialCondition || selectedStudentForAspects.specialCondition) && (
                <div className="p-3.5 rounded-2xl bg-amber-950/50 border border-amber-500/50 space-y-1.5 shadow-inner">
                  <div className="text-[11px] font-black uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                    <span>Condición Especial / Adaptación</span>
                  </div>
                  <div className="text-xs text-amber-100 whitespace-pre-line leading-relaxed font-medium">
                    {selectedStudentForAspects.specialCondition || '• Condición especial en observación.'}
                  </div>
                </div>
              )}

              {/* Aspectos Positivos */}
              {selectedStudentForAspects.positiveAspects && (
                <div className="p-3.5 rounded-2xl bg-emerald-950/40 border border-emerald-500/40 space-y-1.5">
                  <div className="text-[11px] font-black uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                    <span>Aspectos Positivos / Fortalezas</span>
                  </div>
                  <div className="text-xs text-emerald-100 whitespace-pre-line leading-relaxed font-medium">
                    {selectedStudentForAspects.positiveAspects}
                  </div>
                </div>
              )}

              {/* Notas del Dojo */}
              {selectedStudentForAspects.notes && (
                <div className="p-3.5 rounded-2xl bg-slate-800/60 border border-slate-700 space-y-1.5">
                  <div className="text-[11px] font-black uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                    <span>Observaciones del Dojo</span>
                  </div>
                  <div className="text-xs text-slate-200 whitespace-pre-line leading-relaxed font-medium">
                    {selectedStudentForAspects.notes}
                  </div>
                </div>
              )}

              {!selectedStudentForAspects.specialCondition && !selectedStudentForAspects.positiveAspects && !selectedStudentForAspects.notes && (
                <div className="py-6 text-center text-xs text-slate-400">
                  No hay aspectos especiales registrados para este atleta.
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedStudentForAspects(null)}
                className="px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white transition-colors cursor-pointer"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: EDITAR DATOS DEL ATLETA (EXCLUSIVO SENSEI ROY - DIRECTOR EVALUACIÓN) */}
      {/* ========================================================================= */}
      {editingStudentModal && (
        <div className="fixed inset-0 z-[1200] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-xs animate-in fade-in duration-150 overflow-y-auto">
          <div className="bg-white rounded-3xl shadow-2xl border border-gray-200/90 w-full max-w-lg max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2.5rem)] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 my-auto text-gray-900">
            {/* Cabecera */}
            <div className="shrink-0 px-5 sm:px-6 py-3.5 sm:py-4 bg-gradient-to-r from-amber-50 via-white to-gray-50 border-b border-gray-200 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500 text-black flex items-center justify-center shadow-sm shrink-0 font-black">
                  <Edit3 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-black text-gray-900 tracking-tight">
                    Editar Datos del Atleta
                  </h3>
                  <p className="text-xs text-amber-900 font-bold">
                    Sensei Roy Gatjens • Director de Evaluación
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingStudentModal(null)}
                className="p-1.5 sm:p-2 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Formulario */}
            <form onSubmit={handleSaveStudentFromEvaluator} className="p-5 sm:p-6 space-y-4 flex-1 overflow-y-auto min-h-0">
              {/* Foto */}
              <div className="flex flex-col sm:flex-row items-center gap-4 p-4 rounded-2xl bg-gray-50 border border-gray-200">
                <div className="relative group shrink-0">
                  <div className="w-20 h-20 rounded-2xl overflow-hidden border-2 border-amber-500/40 bg-white shadow-inner flex items-center justify-center">
                    {editStudentForm.photo ? (
                      <img src={editStudentForm.photo} alt="Foto" className="w-full h-full object-cover" />
                    ) : (
                      <div className="flex flex-col items-center justify-center text-gray-400">
                        <Users className="w-7 h-7 opacity-40" />
                        <span className="text-[10px] font-bold mt-1 text-gray-400">Sin foto</span>
                      </div>
                    )}
                  </div>
                  {editStudentForm.photo && (
                    <button
                      type="button"
                      onClick={() => setEditStudentForm(prev => ({ ...prev, photo: '' }))}
                      className="absolute -top-1.5 -right-1.5 p-1 rounded-full bg-red-500 text-white hover:bg-red-600 transition-colors shadow-xs cursor-pointer"
                      title="Eliminar foto"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <div className="space-y-1.5 text-center sm:text-left flex-1">
                  <label className="text-xs font-black uppercase tracking-wider text-gray-700 block">
                    Fotografía del Atleta
                  </label>
                  <p className="text-[11px] text-gray-500 font-medium">
                    Visible en padrones y actas oficiales. Máx. 2MB.
                  </p>
                  <div>
                    <input
                      ref={photoInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoUpload}
                      className="hidden"
                      id="roy-eval-photo-upload"
                    />
                    <label
                      htmlFor="roy-eval-photo-upload"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-white text-indigo-900 border border-indigo-200 hover:bg-indigo-50 transition-all cursor-pointer shadow-2xs"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      {editStudentForm.photo ? 'Cambiar Fotografía' : 'Subir Fotografía'}
                    </label>
                  </div>
                </div>
              </div>

              {/* Nombre Completo */}
              <div className="space-y-1.5">
                <label className="text-xs font-black uppercase tracking-wider text-gray-700">
                  Nombre Completo del Atleta *
                </label>
                <input
                  type="text"
                  required
                  value={editStudentForm.name}
                  onChange={(e) => setEditStudentForm(prev => ({ ...prev, name: e.target.value }))}
                  className="w-full px-4 py-2.5 bg-gray-50 border border-gray-300 focus:border-indigo-600 focus:bg-white rounded-xl text-sm font-semibold text-gray-900 transition-all"
                />
              </div>

              {/* Fecha de Nacimiento & Edad en Vivo */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-black uppercase tracking-wider text-gray-700 flex items-center justify-between">
                    <span
                      onClick={handleOpenDatePicker}
                      className="flex items-center gap-1.5 cursor-pointer hover:text-indigo-600 transition-colors"
                      title="Haga clic para abrir el selector de fecha"
                    >
                      <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                      Nacimiento (Date Picker)
                    </span>
                  </label>
                  <div className="relative flex items-center">
                    <input
                      ref={birthDatePickerRef}
                      type="date"
                      value={toIsoDate(editStudentForm.birthDate)}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) {
                          setEditStudentForm(prev => ({ ...prev, birthDate: '' }));
                          return;
                        }
                        const parts = val.split('-');
                        if (parts.length === 3) {
                          setEditStudentForm(prev => ({ ...prev, birthDate: `${parts[2]}/${parts[1]}/${parts[0]}` }));
                        }
                      }}
                      onClick={(e) => {
                        if (typeof e.target.showPicker === 'function') {
                          try { e.target.showPicker(); } catch { /* ignore */ }
                        }
                      }}
                      className="w-full px-4 py-2.5 bg-gray-50 border border-gray-300 focus:border-indigo-600 focus:bg-white rounded-xl text-xs sm:text-sm font-semibold text-gray-900 transition-all cursor-pointer shadow-2xs"
                    />
                  </div>
                  <p className="text-[10px] text-gray-500 font-medium">
                    Haga clic en el campo para desplegar el selector de fecha (calendario).
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-black uppercase tracking-wider text-gray-700">
                    Edad Verificada
                  </label>
                  <div className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between border transition-all ${modalCalculatedAge !== null
                    ? 'bg-blue-50/80 border-blue-200 text-indigo-900'
                    : 'bg-gray-100/90 border-gray-200 text-gray-500'
                    }`}>
                    <span>Años cumplidos:</span>
                    <span className="font-mono text-sm font-black">
                      {modalCalculatedAge !== null ? `${modalCalculatedAge} años` : '—'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Cinturón / Grado Actual */}
              <div className="space-y-1.5">
                <label className="text-xs font-black uppercase tracking-wider text-gray-700">
                  Cinturón / Grado Actual (Kyu) *
                </label>
                <div className="relative">
                  <select
                    value={editStudentForm.currentRank}
                    onChange={(e) => setEditStudentForm(prev => ({ ...prev, currentRank: e.target.value }))}
                    className="w-full pl-4 pr-10 py-2.5 bg-gray-50 border border-gray-300 focus:border-indigo-600 focus:bg-white rounded-xl text-xs md:text-sm font-bold text-gray-900 transition-all cursor-pointer appearance-none"
                  >
                    {KYU_OPTIONS.map((kyu) => (
                      <option key={kyu} value={kyu}>{kyu}</option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 pointer-events-none" />
                </div>
              </div>

              {/* Aspectos Positivos */}
              <div className="space-y-1.5">
                <label className="text-xs font-black uppercase tracking-wider text-gray-700 flex items-center justify-between">
                  <span>Aspectos Positivos</span>
                  <span className="text-[10px] text-gray-400 font-normal lowercase">
                    (viñeta automática al escribir y enter)
                  </span>
                </label>
                <textarea
                  rows={3}
                  value={editStudentForm.positiveAspects}
                  onChange={(e) => handleBulletInputChange(e, editStudentForm.positiveAspects, (val) => setEditStudentForm(prev => ({ ...prev, positiveAspects: val })))}
                  onKeyDown={(e) => handleBulletKeyDown(e, editStudentForm.positiveAspects, (val) => setEditStudentForm(prev => ({ ...prev, positiveAspects: val })))}
                  placeholder="• Escriba las fortalezas o aspectos positivos del karateca..."
                  className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-300 focus:border-indigo-600 focus:bg-white rounded-xl text-xs font-medium text-gray-900 transition-all placeholder:text-gray-400 outline-hidden leading-relaxed resize-y"
                />
              </div>

              {/* Notas / Observaciones Generales */}
              <div className="space-y-1.5">
                <label className="text-xs font-black uppercase tracking-wider text-gray-700">
                  Notas / Observaciones Internas
                </label>
                <textarea
                  rows={2}
                  value={editStudentForm.notes}
                  onChange={(e) => setEditStudentForm(prev => ({ ...prev, notes: e.target.value }))}
                  placeholder="Observaciones de seguimiento interno del karateca..."
                  className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-300 focus:border-indigo-600 focus:bg-white rounded-xl text-xs font-medium text-gray-900 transition-all placeholder:text-gray-400 outline-hidden leading-relaxed resize-y"
                />
              </div>

              {/* Toggle Condición Especial */}
              <div className="space-y-2 pt-1 border-t border-gray-100">
                <div className="flex items-center justify-between">
                  <label htmlFor="toggleSpecialEvaluator" className="text-xs font-black uppercase tracking-wider text-gray-700 cursor-pointer">
                    ¿Tiene Condición Especial?
                  </label>
                  <button
                    type="button"
                    id="toggleSpecialEvaluator"
                    role="switch"
                    aria-checked={editStudentForm.hasSpecialCondition}
                    onClick={() => {
                      setEditStudentForm(prev => ({
                        ...prev,
                        hasSpecialCondition: !prev.hasSpecialCondition,
                        specialCondition: !prev.hasSpecialCondition ? (prev.specialCondition || '') : ''
                      }));
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${editStudentForm.hasSpecialCondition ? 'bg-amber-600' : 'bg-gray-300'
                      }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${editStudentForm.hasSpecialCondition ? 'translate-x-5' : 'translate-x-0'
                        }`}
                    />
                  </button>
                </div>

                {editStudentForm.hasSpecialCondition && (
                  <div className="space-y-1.5 animate-in fade-in duration-150">
                    <label className="text-[11px] font-bold text-amber-900 block">
                      Detalle de Condición Especial (viñetas automáticas)
                    </label>
                    <textarea
                      rows={2}
                      value={editStudentForm.specialCondition}
                      onChange={(e) => handleBulletInputChange(e, editStudentForm.specialCondition, (val) => setEditStudentForm(prev => ({ ...prev, specialCondition: val })))}
                      onKeyDown={(e) => handleBulletKeyDown(e, editStudentForm.specialCondition, (val) => setEditStudentForm(prev => ({ ...prev, specialCondition: val })))}
                      placeholder="• Indique la condición física, médica o adaptación especial..."
                      className="w-full px-4 py-2 bg-amber-50/50 border border-amber-300 focus:border-amber-500 focus:bg-white rounded-xl text-xs font-medium text-gray-900 outline-hidden leading-relaxed resize-y"
                    />
                  </div>
                )}
              </div>

              {/* Botones */}
              <div className="pt-3 border-t border-gray-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setEditingStudentModal(null)}
                  disabled={isSavingStudentData}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-gray-700 bg-gray-100 hover:bg-gray-200 transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingStudentData}
                  className="px-6 py-2.5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black rounded-xl text-xs shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSavingStudentData ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>Guardar Cambios Permanentes</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pantalla de bloqueo si la convocatoria fue cerrada */}
      {isCallClosed && (
        <div className="fixed inset-0 z-[2000] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="max-w-md w-full bg-white rounded-3xl p-6 sm:p-8 text-center space-y-4 shadow-2xl border border-amber-300 animate-in zoom-in-95 duration-200">
            <div className="w-16 h-16 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto border border-amber-200 shadow-inner">
              <Lock className="w-8 h-8" />
            </div>
            <div className="space-y-1.5">
              <span className="text-[10px] font-black uppercase tracking-wider text-amber-700 bg-amber-100 px-3 py-1 rounded-full border border-amber-200">
                Tribunal Examinador ISKF
              </span>
              <h2 className="text-xl font-black text-gray-900">
                Se cerró la evaluación
              </h2>
              <p className="text-xs sm:text-sm text-gray-600 leading-relaxed">
                Las votaciones y calificaciones para esta convocatoria han finalizado oficialmente. Por favor espere sus notas y actas finales emitidas por el Sensei Administrador.
              </p>
            </div>
            <div className="pt-2 flex items-center justify-center gap-2 flex-wrap">
              <a
                href="/admin/examinations/technical"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#2D2E83] hover:bg-[#202161] text-white text-xs font-bold transition-all shadow-md"
              >
                <span>Volver a Convocatorias</span>
              </a>
              {call?.accessToken && (
                <a
                  href={`/convocatoria/${call.accessToken}`}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-bold transition-all border border-gray-300"
                >
                  <span>Ver Acta del Dojo</span>
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Users,
  RefreshCw,
  Copy,
  Check,
  Award,
  ExternalLink,
  Loader2,
  Layers,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  UserCheck,
  Edit3,
  Trash2,
  Plus,
  RotateCcw,
  EyeOff,
  KeyRound,
  CheckCircle2,
  Database,
  AlertTriangle,
  Clock,
  Save,
  X,
  Sparkles,
  Download,
  FileSpreadsheet
} from 'lucide-react';
import {
  saveConsolidatedVerdict,
  regenerateExamCallPin,
  batchConsolidateAndSaveAverages,
  synthesizeStudentPhaseBulletsWithAI,
  batchSynthesizeCallCommentsWithAI
} from '../../lib/actions/technicalExams';
import {
  saveTribunalSnapshotToDexie,
  getTribunalSnapshotFromDexie,
  flushAllPendingOutboxForCall
} from '../../lib/offline/tatamiOutboxDb';
import { executeResilientWrite } from '../../lib/offline/iskfUniversalDb';
import {
  synthesizePhaseBulletsWithAI,
  extractAspectScoresFromEvaluations
} from '../../lib/utils/martialAiSynthesizer';
import { findSyllabusForStudent, getKatasFromSyllabus } from '../../lib/constants/kyuRanks';
import { formatDateDDMMAAAA } from '../../lib/utils/dateFormatter';
import { getMinPassingScore, evaluateTechnicalExamVerdict, extractBulletText } from '../../lib/utils/gradeConfigHelper';

// Caché en memoria del cliente para renderizado instantáneo (0ms)
const TRIBUNAL_CLIENT_CACHE = new Map();

// Formateador determinista SSR/Cliente para horas en Costa Rica (evita hydration mismatch por locale)
function formatCostaRicaTime(dateInput) {
  if (!dateInput) return null;
  try {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (Number.isNaN(d.getTime())) return null;
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: 'America/Costa_Rica'
    }).format(d);
  } catch {
    return null;
  }
}

// Helper inteligente para sintetizar viñetas correctivas por fase entre todos los evaluadores
function getPhaseImprovementBullets(phase, notesList, techniqueScores = [], phaseAverage = 75, targetRank = '9° Kyu (Cinta Amarilla)', specificKataName = '', aspectScores = []) {
  return synthesizePhaseBulletsWithAI({
    phase,
    notesList,
    techniqueScores,
    phaseAverage,
    targetRank,
    specificKataName,
    aspectScores
  });
}

// Helper robusto para extraer la nota de una técnica desde techniqueAverages
function getTechScoreFromEvalRecord(evalRecord, techId) {
  if (!evalRecord?.techniqueAverages || !techId) return null;
  const avgs = evalRecord.techniqueAverages;
  if (typeof avgs[techId] === 'number') {
    const v = avgs[techId];
    return v <= 10 ? v * 10 : v;
  }
  const matchingKeys = Object.keys(avgs).filter(k => k === techId || k.startsWith(`${techId}_`));
  if (matchingKeys.length > 0) {
    const vals = matchingKeys.map(k => {
      const v = avgs[k];
      return typeof v === 'number' ? (v <= 10 ? v * 10 : v) : null;
    }).filter(v => v !== null);
    if (vals.length > 0) {
      return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
    }
  }
  return null;
}

// Helper para extraer la nota individual de cada Kata (Kata 1, Kata 2, ...) desde una evaluación de Sensei
function getIndividualKataScoresFromEvalRecord(evalRecord, studentKatas = []) {
  if (!evalRecord || !Array.isArray(studentKatas) || studentKatas.length === 0) return [];
  const scores = evalRecord.scores || {};

  return studentKatas.map((kt, idx) => {
    const prefix = idx === 0 ? 'kata' : `kata${idx + 1}`;
    // 1. Buscar promedio guardado por ID de técnica o prefijo exacto (kata2, kata3)
    const byTechId = getTechScoreFromEvalRecord(evalRecord, kt.id);
    if (typeof byTechId === 'number' && byTechId > 0) {
      return { index: idx, id: kt.id, name: kt.name, score: byTechId };
    }
    if (idx >= 1) {
      const byPrefix = getTechScoreFromEvalRecord(evalRecord, prefix);
      if (typeof byPrefix === 'number' && byPrefix > 0) {
        return { index: idx, id: kt.id, name: kt.name, score: byPrefix };
      }
    }
    // 2. Calcular directo desde las estrellas guardadas para ese Kata específico
    const starEntries = Object.entries(scores).filter(([k, v]) => {
      if (typeof v !== 'number' || v <= 0) return false;
      const lk = k.toLowerCase();
      if (idx === 0) return lk.startsWith('kata_kata_') || lk.startsWith('kata_rubric_');
      return lk.startsWith(`${prefix}_kata_`) || lk.startsWith(`${prefix}_`);
    });
    if (starEntries.length > 0) {
      const avgStars = starEntries.reduce((acc, [, v]) => acc + v, 0) / starEntries.length;
      return { index: idx, id: kt.id, name: kt.name, score: Math.round(avgStars * 10) };
    }
    // 3. Fallback solo para Kata 1 si es una evaluación de un solo Kata
    if (idx === 0 && studentKatas.length === 1) {
      const phaseVal = getPhaseAvgFromEvalRecord(evalRecord, 'kata');
      if (typeof phaseVal === 'number' && phaseVal > 0) {
        return { index: idx, id: kt.id, name: kt.name, score: phaseVal };
      }
    }
    return { index: idx, id: kt.id, name: kt.name, score: null };
  });
}

// Helper robusto para extraer la nota de una fase
function getPhaseAvgFromEvalRecord(evalRecord, phaseKey) {
  if (!evalRecord) return null;
  const pKey = (phaseKey || '').toLowerCase();

  // 1. Prioridad: nota ajustada oficial (phaseScores) o promedio base de la fase (phaseAverages)
  const direct = evalRecord.phaseScores?.[pKey] ?? evalRecord.phaseAverages?.[pKey];
  if (typeof direct === 'number' && direct > 0) {
    return direct <= 10 ? direct * 10 : direct;
  }

  // 2. Extraer de los criterios específicos de estrellas (scores: e.g. kihon_piernas_0, kata_forma_1)
  if (evalRecord.scores && typeof evalRecord.scores === 'object') {
    const entries = Object.entries(evalRecord.scores);
    const phaseEntries = entries.filter(([k, v]) => {
      if (typeof v !== 'number' || v <= 0) return false;
      const lk = k.toLowerCase();
      if (pKey === 'kihon') return lk.startsWith('kihon_');
      if (pKey === 'kata') return lk.startsWith('kata_') || lk.includes('kata');
      if (pKey === 'kumite') return lk.startsWith('kumite_') || lk.includes('kumite');
      if (pKey === 'aspectos') return lk.startsWith('aspect');
      return false;
    });
    if (phaseEntries.length > 0) {
      const sum = phaseEntries.reduce((acc, [, v]) => acc + (v <= 10 ? v * 10 : v), 0);
      return Math.round(sum / phaseEntries.length);
    }
  }

  // 3. Extraer de los promedios por técnica en la fase
  if (evalRecord.techniqueAverages && typeof evalRecord.techniqueAverages === 'object') {
    const entries = Object.entries(evalRecord.techniqueAverages);
    const phaseEntries = entries.filter(([k, v]) => {
      if (typeof v !== 'number' || v <= 0) return false;
      const lk = k.toLowerCase();
      if (pKey === 'kihon') return !lk.includes('-ka') && !lk.includes('-ku') && !lk.includes('kata') && !lk.includes('kumite') && !lk.startsWith('aspect');
      if (pKey === 'kata') return lk.includes('-ka') || lk.includes('kata') || lk.includes('heian') || lk.includes('tekki') || lk.includes('bassai');
      if (pKey === 'kumite') return lk.includes('-ku') || lk.includes('kumite') || lk.includes('sambon') || lk.includes('gohon');
      if (pKey === 'aspectos') return lk.startsWith('aspect');
      return false;
    });
    if (phaseEntries.length > 0) {
      const sum = phaseEntries.reduce((acc, [, v]) => acc + (v <= 10 ? v * 10 : v), 0);
      return Math.round(sum / phaseEntries.length);
    }
  }

  // 4. Si se consulta 'total', recurrir a percentage
  if (!pKey || pKey === 'total') {
    if (typeof evalRecord.percentage === 'number' && evalRecord.percentage > 0) {
      return evalRecord.percentage;
    }
  }

  // 5. Fallback para Kihon si sólo existe porcentaje asentado sin desglose de otras fases
  if (pKey === 'kihon' && typeof evalRecord.percentage === 'number' && evalRecord.percentage > 0) {
    if (!evalRecord.phaseScores?.kata && !evalRecord.phaseScores?.kumite) {
      return evalRecord.percentage;
    }
  }

  return null;
}

// =========================================================================
// DRAWER / PANEL MINIMALISTA DE EVALUACIONES DEL ASPIRANTE
// =========================================================================
function StudentMonitorDrawer({
  student,
  consolidation,
  evalItems,
  call,
  allSyllabi = [],
  gradeConfig,
  isAdmin = false,
  onDownloadPdf,
  isDownloading,
  onRefresh
}) {
  const sId = String(student._id || student.id);

  // Notas de cada fase calculadas desde las evaluaciones individuales
  const kihonVals = evalItems.map(e => getPhaseAvgFromEvalRecord(e.evalRecord, 'kihon')).filter(v => typeof v === 'number');
  const kataVals = evalItems.map(e => getPhaseAvgFromEvalRecord(e.evalRecord, 'kata')).filter(v => typeof v === 'number');
  const kumiteVals = evalItems.map(e => getPhaseAvgFromEvalRecord(e.evalRecord, 'kumite')).filter(v => typeof v === 'number');

  const colegiadoKihon = kihonVals.length ? Math.round(kihonVals.reduce((a, b) => a + b, 0) / kihonVals.length) : null;
  const colegiadoKata = kataVals.length ? Math.round(kataVals.reduce((a, b) => a + b, 0) / kataVals.length) : null;
  const colegiadoKumite = kumiteVals.length ? Math.round(kumiteVals.reduce((a, b) => a + b, 0) / kumiteVals.length) : null;

  // Ajustes de fase por el tribunal
  const [phaseAdjustments, setPhaseAdjustments] = useState({
    kihon: consolidation?.phaseAdjustments?.kihon || 0,
    kata: consolidation?.phaseAdjustments?.kata || 0,
    kumite: consolidation?.phaseAdjustments?.kumite || 0
  });

  // Nota opcional de Examen Escrito (vacío = tachón, no afecta promedio ni veredicto)
  const [writtenScoreInput, setWrittenScoreInput] = useState(
    typeof consolidation?.writtenScore === 'number' && Number.isFinite(consolidation.writtenScore)
      ? String(consolidation.writtenScore)
      : ''
  );

  const parsedWrittenScore = (() => {
    const trimmed = String(writtenScoreInput ?? '').trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    if (!Number.isFinite(n)) return null;
    return Math.min(100, Math.max(0, Math.round(n)));
  })();

  const [martialAdjustmentReason, setMartialAdjustmentReason] = useState(
    consolidation?.martialAdjustmentReason || ''
  );
  const [isSavingVerdict, setIsSavingVerdict] = useState(false);
  const [isSynthesizingAi, setIsSynthesizingAi] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState(null);
  // Pestaña activa del estudiante: 'colegiado' | 'senseis_all' | <key de cada sensei>
  const [activeDrawerTab, setActiveDrawerTab] = useState('colegiado');

  // Bases numéricas
  const baseKihon = colegiadoKihon !== null
    ? colegiadoKihon
    : (typeof consolidation?.phaseScores?.kihon === 'number' && consolidation.phaseScores.kihon > 0 ? consolidation.phaseScores.kihon : null);
  const baseKata = colegiadoKata !== null
    ? colegiadoKata
    : (typeof consolidation?.phaseScores?.kata === 'number' && consolidation.phaseScores.kata > 0 ? consolidation.phaseScores.kata : null);
  const baseKumite = colegiadoKumite !== null
    ? colegiadoKumite
    : (typeof consolidation?.phaseScores?.kumite === 'number' && consolidation.phaseScores.kumite > 0 ? consolidation.phaseScores.kumite : null);

  const finalKihon = baseKihon !== null ? Math.min(100, Math.max(0, baseKihon + (phaseAdjustments.kihon || 0))) : null;
  const finalKata = baseKata !== null ? Math.min(100, Math.max(0, baseKata + (phaseAdjustments.kata || 0))) : null;
  const finalKumite = baseKumite !== null ? Math.min(100, Math.max(0, baseKumite + (phaseAdjustments.kumite || 0))) : null;

  const evaluatedFinals = [finalKihon, finalKata, finalKumite, parsedWrittenScore].filter(v => v !== null);
  const calculatedFinalScore = evaluatedFinals.length > 0
    ? Math.round(evaluatedFinals.reduce((a, b) => a + b, 0) / evaluatedFinals.length)
    : (typeof consolidation?.finalGrade === 'number' && consolidation.finalGrade > 0
      ? consolidation.finalGrade
      : (() => {
        const evPctList = evalItems.map(e => e.evalRecord?.percentage).filter(v => typeof v === 'number' && v > 0);
        return evPctList.length > 0 ? Math.round(evPctList.reduce((a, b) => a + b, 0) / evPctList.length) : null;
      })());

  const targetRankStr = consolidation?.promotedRank
    || student?.targetRank
    || student?.currentRank
    || '8° Kyu (Cinta Naranja)';
  const minPassingGrade = getMinPassingScore(targetRankStr, gradeConfig);
  const drawerVerdict = evaluateTechnicalExamVerdict({
    kihonScore: finalKihon,
    kataScore: finalKata,
    kumiteScore: finalKumite,
    writtenScore: parsedWrittenScore,
    finalScore: calculatedFinalScore,
    targetRank: targetRankStr,
    minPassingScore: minPassingGrade
  });
  const calculatedIsPassed = calculatedFinalScore !== null ? drawerVerdict.isPassed : false;

  const evaluatedBases = [baseKihon, baseKata, baseKumite, parsedWrittenScore].filter(v => v !== null);
  const baseTechnicalScore = evaluatedBases.length > 0
    ? Math.round(evaluatedBases.reduce((a, b) => a + b, 0) / evaluatedBases.length)
    : (typeof consolidation?.technicalPercentage === 'number' && consolidation.technicalPercentage > 0 ? consolidation.technicalPercentage : null);
  const netAdjustment = (calculatedFinalScore !== null && baseTechnicalScore !== null) ? calculatedFinalScore - baseTechnicalScore : 0;

  const handleAdjustPhase = (phaseKey, delta) => {
    const base = phaseKey === 'kihon' ? baseKihon : phaseKey === 'kata' ? baseKata : baseKumite;
    if (base === null) return;
    setPhaseAdjustments(prev => {
      const currentAdj = prev[phaseKey] || 0;
      const nextScore = Math.min(100, Math.max(0, base + currentAdj + delta));
      return {
        ...prev,
        [phaseKey]: nextScore - base
      };
    });
  };

  // Temario exacto del estudiante en MongoDB (para resolver estrellas por criterio real)
  const studentSyllabus = useMemo(() => {
    return findSyllabusForStudent(allSyllabi, { ...student, targetRank: targetRankStr }) || allSyllabi[0] || null;
  }, [allSyllabi, student, targetRankStr]);

  const studentTechniques = useMemo(() => studentSyllabus?.techniques || [], [studentSyllabus]);
  const studentAspects = useMemo(() => studentSyllabus?.technicalAspects || [], [studentSyllabus]);

  // Criterios reales del temario evaluados por debajo de 9★ (promedio colegiado de estrellas)
  const kihonAspectScores = useMemo(() => extractAspectScoresFromEvaluations({
    evaluations: evalItems,
    phase: 'kihon',
    techniques: studentTechniques,
    technicalAspects: studentAspects,
    starThreshold: 9
  }), [evalItems, studentTechniques, studentAspects]);

  const kataAspectScores = useMemo(() => extractAspectScoresFromEvaluations({
    evaluations: evalItems,
    phase: 'kata',
    techniques: studentTechniques,
    technicalAspects: studentAspects,
    starThreshold: 9
  }), [evalItems, studentTechniques, studentAspects]);

  const kumiteAspectScores = useMemo(() => extractAspectScoresFromEvaluations({
    evaluations: evalItems,
    phase: 'kumite',
    techniques: studentTechniques,
    technicalAspects: studentAspects,
    starThreshold: 9
  }), [evalItems, studentTechniques, studentAspects]);

  // Notas textuales clasificadas por fase
  const kihonNotesList = useMemo(() => evalItems
    .map(e => ({ evaluatorName: e.evaluator.name, evaluatorRole: e.evaluator.role, note: e.evalRecord?.phaseNotes?.kihon || '' }))
    .filter(item => item.note && item.note.trim().length > 0), [evalItems]);
  const kataNotesList = useMemo(() => evalItems
    .map(e => ({ evaluatorName: e.evaluator.name, evaluatorRole: e.evaluator.role, note: e.evalRecord?.phaseNotes?.kata || e.evalRecord?.phaseNotes?.kata_2 || '' }))
    .filter(item => item.note && item.note.trim().length > 0), [evalItems]);
  const kumiteNotesList = useMemo(() => evalItems
    .map(e => ({ evaluatorName: e.evaluator.name, evaluatorRole: e.evaluator.role, note: e.evalRecord?.phaseNotes?.kumite || '' }))
    .filter(item => item.note && item.note.trim().length > 0), [evalItems]);

  const defaultKihonBullets = useMemo(() => {
    return getPhaseImprovementBullets('kihon', kihonNotesList, [], finalKihon || 75, targetRankStr, '', kihonAspectScores);
  }, [kihonNotesList, finalKihon, targetRankStr, kihonAspectScores]);

  const defaultKataBullets = useMemo(() => {
    return getPhaseImprovementBullets('kata', kataNotesList, [], finalKata || 75, targetRankStr, '', kataAspectScores);
  }, [kataNotesList, finalKata, targetRankStr, kataAspectScores]);

  const defaultKumiteBullets = useMemo(() => {
    return getPhaseImprovementBullets('kumite', kumiteNotesList, [], finalKumite || 75, targetRankStr, '', kumiteAspectScores);
  }, [kumiteNotesList, finalKumite, targetRankStr, kumiteAspectScores]);

  const sanitizeStoredBullets = (arr) => {
    if (!Array.isArray(arr)) return null;
    const cleaned = arr
      .map(b => {
        const txt = extractBulletText(b);
        if (!txt) return null;
        return typeof b === 'object' && b !== null ? { ...b, text: txt } : txt;
      })
      .filter(Boolean);
    return cleaned.length > 0 ? cleaned : null;
  };

  const [phaseBullets, setPhaseBullets] = useState({
    kihon: sanitizeStoredBullets(consolidation?.customPhaseBullets?.kihon),
    kata: sanitizeStoredBullets(consolidation?.customPhaseBullets?.kata),
    kumite: sanitizeStoredBullets(consolidation?.customPhaseBullets?.kumite)
  });

  useEffect(() => {
    if (consolidation?.customPhaseBullets) {
      setPhaseBullets({
        kihon: sanitizeStoredBullets(consolidation.customPhaseBullets.kihon),
        kata: sanitizeStoredBullets(consolidation.customPhaseBullets.kata),
        kumite: sanitizeStoredBullets(consolidation.customPhaseBullets.kumite)
      });
    }
  }, [consolidation]);

  const currentKihonBullets = phaseBullets.kihon || defaultKihonBullets;
  const currentKataBullets = phaseBullets.kata || defaultKataBullets;
  const currentKumiteBullets = phaseBullets.kumite || defaultKumiteBullets;

  const [editingBullet, setEditingBullet] = useState(null);
  const [addingBulletPhase, setAddingBulletPhase] = useState(null);
  const [newBulletText, setNewBulletText] = useState('');

  const handleUpdateBullet = (phase, index, newText) => {
    const list = [...(phase === 'kihon' ? currentKihonBullets : phase === 'kata' ? currentKataBullets : currentKumiteBullets)];
    list[index] = newText.trim();
    setPhaseBullets(prev => ({ ...prev, [phase]: list }));
    setEditingBullet(null);
  };

  const handleDeleteBullet = (phase, index) => {
    const list = [...(phase === 'kihon' ? currentKihonBullets : phase === 'kata' ? currentKataBullets : currentKumiteBullets)];
    list.splice(index, 1);
    setPhaseBullets(prev => ({ ...prev, [phase]: list }));
  };

  const handleAddBullet = (phase, text) => {
    if (!text || !text.trim()) return;
    const list = [...(phase === 'kihon' ? currentKihonBullets : phase === 'kata' ? currentKataBullets : currentKumiteBullets), text.trim()];
    setPhaseBullets(prev => ({ ...prev, [phase]: list }));
    setAddingBulletPhase(null);
    setNewBulletText('');
  };

  const handleResetPhaseBullets = (phase) => {
    setPhaseBullets(prev => ({ ...prev, [phase]: null }));
  };

  const [confirmRegenerateAi, setConfirmRegenerateAi] = useState(false);
  const [lastAiSourceHash, setLastAiSourceHash] = useState(consolidation?.aiSourceHash || '');

  const hasSavedCommentsInDb = Boolean(
    (consolidation?.customPhaseBullets?.kihon?.length || 0) > 0 ||
    (consolidation?.customPhaseBullets?.kata?.length || 0) > 0 ||
    (consolidation?.customPhaseBullets?.kumite?.length || 0) > 0
  );

  const handleSynthesizeWithAI = async ({ force = false } = {}) => {
    if (!isAdmin || isSynthesizingAi) return;
    setConfirmRegenerateAi(false);
    setIsSynthesizingAi(true);
    setSaveFeedback(null);
    try {
      const res = await synthesizeStudentPhaseBulletsWithAI({
        callId: call?._id || call?.id,
        studentId: sId,
        starThreshold: 9,
        persistToDb: true,
        force
      });

      if (res?.success && res.phaseBullets) {
        if (res.skipped) {
          setSaveFeedback({
            type: 'success',
            message: res.message || 'Sin comentarios ni estrellas nuevas; se conservaron los comentarios existentes intactos.'
          });
          return;
        }

        const tagSource = res.source === 'gemini' ? 'ai' : 'stars';
        const tagIcon = tagSource === 'ai' ? '✨' : '⭐';
        const tagLabel =
          res.source === 'gemini'
            ? `Síntesis Gemini (${res.model || 'IA'})`
            : 'Motor Estrellas + Notas ISKF';

        const wrapBullets = (arr, phase) =>
          (Array.isArray(arr) ? arr : []).map(txt => ({
            text: extractBulletText(txt),
            phase,
            sourceType: tagSource,
            sourceIcon: tagIcon,
            sourceLabel: tagLabel
          })).filter(b => b.text);

        setPhaseBullets({
          kihon: wrapBullets(res.phaseBullets.kihon, 'kihon'),
          kata: wrapBullets(res.phaseBullets.kata, 'kata'),
          kumite: wrapBullets(res.phaseBullets.kumite, 'kumite')
        });
        if (res.aiSourceHash) setLastAiSourceHash(res.aiSourceHash);
        setSaveFeedback({
          type: 'success',
          message: `${res.message || 'Síntesis generada y guardada en BD.'}`
        });
        if (typeof onRefresh === 'function') onRefresh();
      } else {
        setSaveFeedback({
          type: 'error',
          message: res?.error || 'No se pudo sintetizar con IA en este momento.'
        });
      }
    } catch (err) {
      setSaveFeedback({
        type: 'error',
        message: err?.message || 'Error al ejecutar la síntesis con IA.'
      });
    } finally {
      setIsSynthesizingAi(false);
    }
  };

  const handleSaveConsolidatedWithAdjustment = async () => {
    setIsSavingVerdict(true);
    setSaveFeedback(null);
    try {
      const evaluatorsList = evalItems.map(e => ({
        evaluatorName: e.evaluator.name,
        evaluatorEmail: e.evaluator.email,
        percentage: e.evalRecord?.percentage || 0,
        isPassed: (e.evalRecord?.percentage || 0) >= minPassingGrade
      }));

      const verdictPayload = {
        callId: call?._id || call?.id,
        studentId: sId,
        studentName: student.name,
        studentRank: student.currentRank,
        targetRank: targetRankStr,
        dojoId: call?.dojoId,
        dojoName: call?.dojoName,
        syllabusId: call?.syllabusSnapshots?.[0]?.id || call?.syllabusId,
        syllabusName: call?.syllabusSnapshots?.[0]?.name || 'Temario Oficial ISKF',
        evaluators: evaluatorsList,
        phaseScores: {
          kihon: finalKihon,
          kata: finalKata,
          kumite: finalKumite
        },
        phaseAdjustments: {
          kihon: phaseAdjustments.kihon || 0,
          kata: phaseAdjustments.kata || 0,
          kumite: phaseAdjustments.kumite || 0
        },
        writtenScore: parsedWrittenScore,
        technicalPercentage: baseTechnicalScore,
        martialAdjustment: netAdjustment,
        martialAdjustmentReason: (martialAdjustmentReason || '').trim(),
        customPhaseBullets: {
          kihon: currentKihonBullets.map(b => extractBulletText(b)).filter(Boolean),
          kata: currentKataBullets.map(b => extractBulletText(b)).filter(Boolean),
          kumite: currentKumiteBullets.map(b => extractBulletText(b)).filter(Boolean)
        },
        overallPercentage: calculatedFinalScore,
        isPassed: calculatedIsPassed,
        aiConsolidatedSummary: [
          ...currentKihonBullets.map(b => extractBulletText(b)).filter(Boolean).map(t => `* [Kihon] ${t}`),
          ...currentKataBullets.map(b => extractBulletText(b)).filter(Boolean).map(t => `* [Kata] ${t}`),
          ...currentKumiteBullets.map(b => extractBulletText(b)).filter(Boolean).map(t => `* [Kumite] ${t}`)
        ].join('\n') || consolidation?.aiAnalysis || consolidation?.observations || 'Dictamen colegiado oficializado por el tribunal.',
        aiSourceHash: lastAiSourceHash || consolidation?.aiSourceHash || null,
        consolidatedBy: 'Comisión Técnica ISKF'
      };

      const res = await executeResilientWrite({
        opKey: `verdict:${call?._id || call?.id}:${sId}`,
        module: 'technicalExams',
        actionName: 'technicalExams:saveConsolidatedVerdict',
        label: `Dictamen de ${student.name}`,
        payload: verdictPayload,
        executor: saveConsolidatedVerdict
      });

      if (res?.success) {
        setSaveFeedback({
          type: 'success',
          message: res.queuedOffline
            ? '⚡ Sin conexión: dictamen guardado en Dexie, se subirá a MongoDB automáticamente.'
            : '¡Dictamen guardado exitosamente!'
        });
        if (!res.queuedOffline && typeof onRefresh === 'function') onRefresh();
      } else {
        setSaveFeedback({ type: 'error', message: res?.error || 'Error al persistir dictamen.' });
      }
    } catch (err) {
      console.error('Error al guardar veredicto:', err);
      setSaveFeedback({ type: 'error', message: 'Error de conexión.' });
    } finally {
      setIsSavingVerdict(false);
      setTimeout(() => setSaveFeedback(null), 4000);
    }
  };

  return (
    <div className="bg-slate-50/70 rounded-2xl border border-indigo-200 p-4 space-y-4 text-xs">
      {/* 1. Encabezado Minimalista: Identidad y Descarga Directa PDF */}
      <div className="flex items-center justify-between gap-3 flex-wrap bg-white p-3 rounded-xl border border-gray-200">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm font-black text-gray-900">{student.name}</span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
              {student.currentRank} ➜ {targetRankStr}
            </span>
          </div>
          <p className="text-[11px] text-gray-500 mt-0.5">
            Mínimo para aprobar: <strong className="font-mono text-gray-800">{minPassingGrade}%</strong>
          </p>
        </div>

        <button
          type="button"
          onClick={() => onDownloadPdf(student, evalItems, {
            ...consolidation,
            phaseScores: { kihon: finalKihon, kata: finalKata, kumite: finalKumite },
            phaseAdjustments,
            writtenScore: parsedWrittenScore,
            technicalPercentage: baseTechnicalScore,
            martialAdjustment: netAdjustment,
            martialAdjustmentReason: (martialAdjustmentReason || '').trim(),
            customPhaseBullets: {
              kihon: currentKihonBullets,
              kata: currentKataBullets,
              kumite: currentKumiteBullets
            },
            finalGrade: calculatedFinalScore,
            isPassed: calculatedIsPassed,
            minPassingScore: minPassingGrade
          })}
          disabled={isDownloading}
          className="px-3.5 py-2 bg-[#BE1622] hover:bg-[#9E121C] text-white rounded-xl font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {isDownloading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Award className="w-4 h-4" />}
          <span>Descargar Certificado PDF</span>
        </button>
      </div>

      {/* 1.5 BARRA DE PESTAÑAS DEL ESTUDIANTE: UNA PESTAÑA POR CADA SENSEI CONVOCADO + TAB APARTE DE PROMEDIO COLEGIADO */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 custom-scrollbar bg-white p-1.5 rounded-xl border border-gray-200">
        <span className="text-[10px] font-black uppercase tracking-wider text-gray-400 px-2 shrink-0 hidden sm:inline">
          Tribunal Convocado:
        </span>
        {evalItems.map(evItem => {
          const rec = evItem.evalRecord;
          const k = getPhaseAvgFromEvalRecord(rec, 'kihon');
          const ka = getPhaseAvgFromEvalRecord(rec, 'kata');
          const ku = getPhaseAvgFromEvalRecord(rec, 'kumite');
          const sTotal = typeof rec?.percentage === 'number' && rec.percentage > 0
            ? rec.percentage
            : (() => {
              const avgs = [k, ka, ku].filter(v => typeof v === 'number');
              return avgs.length > 0 ? Math.round(avgs.reduce((a, b) => a + b, 0) / avgs.length) : null;
            })();
          const sVerdict = evaluateTechnicalExamVerdict({
            kihonScore: k,
            kataScore: ka,
            kumiteScore: ku,
            finalScore: sTotal,
            targetRank: targetRankStr,
            minPassingScore: minPassingGrade
          });
          const isSelected = activeDrawerTab === evItem.key;

          return (
            <button
              key={evItem.key}
              type="button"
              onClick={() => setActiveDrawerTab(evItem.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${isSelected
                ? 'bg-slate-900 text-white shadow-2xs font-black'
                : 'text-gray-700 hover:text-gray-900 hover:bg-gray-100 border border-gray-200/70'
                }`}
            >
              <span>🥋 {evItem.evaluator.name}</span>
              <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${isSelected
                ? 'bg-white/20 text-white'
                : sTotal !== null
                  ? (sVerdict.status === 'aprobado'
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : sVerdict.status === 'aplazado'
                      ? 'bg-amber-50 text-amber-800 border border-amber-300'
                      : 'bg-rose-50 text-rose-700 border border-rose-200')
                  : 'bg-gray-100 text-gray-400'
                }`}>
                {sTotal !== null ? `${sTotal}%` : 'Pend.'}
              </span>
            </button>
          );
        })}

        <div className="h-5 w-px bg-gray-200 mx-1 shrink-0 hidden sm:block" />

        <button
          type="button"
          onClick={() => setActiveDrawerTab('colegiado')}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ml-auto ${activeDrawerTab === 'colegiado'
            ? 'bg-[#2D2E83] text-white shadow-2xs'
            : 'bg-indigo-50/70 text-[#2D2E83] hover:bg-indigo-100 border border-indigo-200'
            }`}
        >
          <span>🏛️ Promedio Colegiado</span>
          {calculatedFinalScore !== null && (
            <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${activeDrawerTab === 'colegiado'
              ? 'bg-white/20 text-white'
              : drawerVerdict.status === 'aprobado'
                ? 'bg-emerald-100 text-emerald-800'
                : drawerVerdict.status === 'aplazado'
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-rose-100 text-rose-800'
              }`}>
              {calculatedFinalScore}%
            </span>
          )}
        </button>
      </div>

      {/* PESTAÑA INDIVIDUAL DE UN SENSEI DEL TRIBUNAL (NOTAS POR FASE Y COMENTARIOS POR FASE) */}
      {activeDrawerTab !== 'colegiado' && (() => {
        const selectedEv = evalItems.find(e => e.key === activeDrawerTab);
        if (!selectedEv) return null;
        const rec = selectedEv.evalRecord;
        const k = getPhaseAvgFromEvalRecord(rec, 'kihon');
        const ka = getPhaseAvgFromEvalRecord(rec, 'kata');
        const ku = getPhaseAvgFromEvalRecord(rec, 'kumite');
        const sTotal = typeof rec?.percentage === 'number' && rec.percentage > 0
          ? rec.percentage
          : (() => {
            const avgs = [k, ka, ku].filter(v => typeof v === 'number');
            return avgs.length > 0 ? Math.round(avgs.reduce((a, b) => a + b, 0) / avgs.length) : null;
          })();
        const pNotes = rec?.phaseNotes || {};
        const pAdj = rec?.phaseAdjustments || {};
        const techEntries = Object.entries(rec?.techniqueAverages || {}).filter(([, val]) => typeof val === 'number' && val > 0);
        const obsEntries = Object.entries(rec?.observations || {}).filter(([, tags]) => Array.isArray(tags) && tags.length > 0);
        const syncedTime = rec?.evaluatedAt
          ? formatCostaRicaTime(rec.evaluatedAt)
          : null;

        const studentKatasList = getKatasFromSyllabus(studentSyllabus);
        const perKataScores = getIndividualKataScoresFromEvalRecord(rec, studentKatasList);
        const kataCombinedNote = [
          pNotes.kata?.trim() ? (studentKatasList.length > 1 ? `Kata 1 (${studentKatasList[0]?.name || 'Kata 1'}):\n${pNotes.kata.trim()}` : pNotes.kata.trim()) : '',
          pNotes.kata_2?.trim() ? `Kata 2 (${studentKatasList[1]?.name || 'Kata 2'}):\n${pNotes.kata_2.trim()}` : ''
        ].filter(Boolean).join('\n\n');

        const senseiVerdict = evaluateTechnicalExamVerdict({
          kihonScore: k,
          kataScore: ka,
          kumiteScore: ku,
          finalScore: sTotal,
          targetRank: targetRankStr,
          minPassingScore: minPassingGrade
        });

        return (
          <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-4 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-gray-100">
              <div>
                <h4 className="text-sm font-black text-gray-900">
                  🥋 {selectedEv.evaluator.name}
                  <span className="ml-2 text-xs font-medium text-gray-500">({selectedEv.evaluator.role || 'Sinodal'})</span>
                </h4>
                <p className="text-[11px] text-gray-500 font-mono mt-0.5">
                  {syncedTime ? `Última sincronización en MongoDB: ${syncedTime}` : 'Sin calificación registrada en MongoDB aún'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {sTotal !== null ? (
                  <span className={`px-3 py-1 rounded-xl font-mono text-sm font-black border ${senseiVerdict.status === 'aprobado'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                    : senseiVerdict.status === 'aplazado'
                      ? 'bg-amber-50 text-amber-800 border-amber-300'
                      : 'bg-rose-50 text-rose-800 border-rose-300'
                    }`}>
                    Nota Sensei: {sTotal}% ({senseiVerdict.label})
                  </span>
                ) : (
                  <span className="px-3 py-1 rounded-xl bg-gray-100 text-gray-500 font-bold text-xs border border-gray-200">
                    Pendiente de evaluar
                  </span>
                )}
              </div>
            </div>

            {/* Calificaciones por fase de este Sensei */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                { key: 'kihon', label: 'Kihon', score: k, adj: pAdj.kihon, note: pNotes.kihon, box: 'border-blue-200 bg-blue-50/30', title: 'text-blue-900' },
                { key: 'kata', label: studentKatasList.length > 1 ? `Kata (Prom. ${studentKatasList.length} Katas)` : 'Kata', score: ka, adj: pAdj.kata, note: kataCombinedNote, box: 'border-purple-200 bg-purple-50/30', title: 'text-purple-900', katas: perKataScores },
                { key: 'kumite', label: 'Kumite', score: ku, adj: pAdj.kumite, note: pNotes.kumite, box: 'border-amber-200 bg-amber-50/30', title: 'text-amber-900' }
              ].map(ph => {
                const isBelowMin = typeof ph.score === 'number' && ph.score < minPassingGrade;
                return (
                  <div key={ph.key} className={`rounded-xl border p-3 space-y-2 ${isBelowMin ? 'border-rose-300 bg-rose-50/60' : ph.box}`}>
                    <div className="flex items-center justify-between">
                      <span className={`font-black uppercase text-xs ${isBelowMin ? 'text-rose-800' : ph.title}`}>{ph.label}</span>
                      <div className="flex items-center gap-1.5 font-mono">
                        <span className={`text-base font-black ${isBelowMin ? 'text-rose-600' : 'text-gray-900'}`}>
                          {ph.score !== null ? `${ph.score}%` : '—'}
                        </span>
                        {isBelowMin && (
                          <span className="text-[9px] font-sans font-black px-1.5 py-0.5 rounded bg-rose-600 text-white">
                            Bajo mín. {minPassingGrade}%
                          </span>
                        )}
                        {Number(ph.adj) !== 0 && (
                          <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-white border border-gray-300 text-gray-700">
                            {Number(ph.adj) > 0 ? `+${ph.adj}%` : `${ph.adj}%`}
                          </span>
                        )}
                      </div>
                    </div>
                    {ph.key === 'kata' && Array.isArray(ph.katas) && ph.katas.length > 1 && (
                      <div className="flex flex-wrap gap-1.5">
                        {ph.katas.map((kt) => {
                          const ktBelow = typeof kt.score === 'number' && kt.score < minPassingGrade;
                          return (
                            <span key={kt.id || kt.index} className={`px-2 py-0.5 rounded-md bg-white border text-[10px] font-bold font-mono ${ktBelow ? 'border-rose-300 text-rose-700' : 'border-purple-200 text-purple-900'}`}>
                              K{kt.index + 1} ({kt.name}): <strong>{kt.score !== null ? `${kt.score}%` : '—'}</strong>
                            </span>
                          );
                        })}
                      </div>
                    )}
                    <div className="bg-white rounded-lg border border-gray-200/80 p-2.5 text-[11px] text-gray-800 min-h-[60px]">
                      {ph.note && ph.note.trim() ? (
                        <p className="whitespace-pre-line leading-snug">{ph.note.trim()}</p>
                      ) : (
                        <span className="text-gray-400 italic">Sin observaciones técnicas escritas en {ph.label}.</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Observaciones generales / finales y etiquetas por técnica */}
            {(pNotes.aspectos || rec?.finalComments || pNotes.promedio_final || rec?.notes) && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="text-[11px] font-black uppercase text-slate-700">Comentarios Adicionales del Sensei</div>
                {pNotes.aspectos && (
                  <p className="text-xs text-gray-800 whitespace-pre-line"><strong>Aspectos:</strong> {pNotes.aspectos}</p>
                )}
                {(rec?.finalComments || pNotes.promedio_final) && (
                  <p className="text-xs text-gray-800 whitespace-pre-line"><strong>Observación Final:</strong> {rec?.finalComments || pNotes.promedio_final}</p>
                )}
                {!pNotes.kihon && !pNotes.kata && !pNotes.kumite && !pNotes.aspectos && rec?.notes && (
                  <p className="text-xs text-gray-800 whitespace-pre-line">{rec.notes}</p>
                )}
              </div>
            )}

            {obsEntries.length > 0 && (
              <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 space-y-1.5">
                <div className="text-[11px] font-black uppercase text-gray-700">Etiquetas Correctivas Registradas por Técnica</div>
                <div className="flex flex-wrap gap-1.5">
                  {obsEntries.flatMap(([tKey, tags]) =>
                    tags.map((tag, idx) => (
                      <span key={`${tKey}-${idx}`} className="px-2 py-0.5 rounded-md bg-white border border-gray-300 text-[11px] font-semibold text-gray-800">
                        {tag}
                      </span>
                    ))
                  )}
                </div>
              </div>
            )}

            {techEntries.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-black uppercase text-gray-600">Puntaje por Técnica Evaluada ({techEntries.length})</div>
                <div className="flex flex-wrap gap-1.5">
                  {techEntries.map(([tKey, tVal]) => {
                    const normPct = tVal <= 10 ? Math.round(tVal * 10) : Math.round(tVal);
                    return (
                      <span key={tKey} className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[10.5px] font-mono">
                        <span className="text-gray-600 font-sans font-semibold">{tKey}:</span>
                        <strong className="text-gray-900">{normPct}%</strong>
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* PESTAÑA PRINCIPAL: PROMEDIO COLEGIADO OFICIAL */}
      {activeDrawerTab === 'colegiado' && (
        <>
          {/* 2. Matriz Minimalista de Calificaciones por Fase (Cada Sensei por aparte + Colegiado) */}
          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-2xs">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-gray-50/80 border-b border-gray-200 text-[10px] font-black uppercase text-gray-500">
                  <th className="py-2.5 px-3">Evaluador / Tribunal</th>
                  <th className="py-2.5 px-3 text-center">Kihon</th>
                  <th className="py-2.5 px-3 text-center">Kata</th>
                  <th className="py-2.5 px-3 text-center">Kumite</th>
                  <th className="py-2.5 px-3 text-center">Examen Escrito</th>
                  <th className="py-2.5 px-3 text-center">Total Asignado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {evalItems.map(e => {
                  const k = getPhaseAvgFromEvalRecord(e.evalRecord, 'kihon');
                  const ka = getPhaseAvgFromEvalRecord(e.evalRecord, 'kata');
                  const ku = getPhaseAvgFromEvalRecord(e.evalRecord, 'kumite');
                  const totalPct = typeof e.evalRecord?.percentage === 'number' && e.evalRecord.percentage > 0
                    ? e.evalRecord.percentage
                    : (() => {
                      const avgs = [k, ka, ku].filter(v => typeof v === 'number');
                      return avgs.length > 0 ? Math.round(avgs.reduce((a, b) => a + b, 0) / avgs.length) : null;
                    })();

                  const kLow = typeof k === 'number' && k < minPassingGrade;
                  const kaLow = typeof ka === 'number' && ka < minPassingGrade;
                  const kuLow = typeof ku === 'number' && ku < minPassingGrade;
                  const rowVerdict = evaluateTechnicalExamVerdict({
                    kihonScore: k,
                    kataScore: ka,
                    kumiteScore: ku,
                    finalScore: totalPct,
                    targetRank: targetRankStr,
                    minPassingScore: minPassingGrade
                  });

                  return (
                    <tr key={e.key} className="hover:bg-gray-50/40">
                      <td className="py-2 px-3 font-bold text-gray-800">
                        🥋 {e.evaluator.name} <span className="text-[10px] text-gray-400 font-normal">({e.evaluator.role})</span>
                      </td>
                      <td className={`py-2 px-3 text-center font-mono ${kLow ? 'font-black text-rose-600 bg-rose-50/80' : 'font-bold text-blue-800'}`}>
                        {k !== null ? `${k}%` : '—'}
                      </td>
                      <td className={`py-2 px-3 text-center font-mono ${kaLow ? 'font-black text-rose-600 bg-rose-50/80' : 'font-bold text-purple-800'}`}>
                        {ka !== null ? `${ka}%` : '—'}
                      </td>
                      <td className={`py-2 px-3 text-center font-mono ${kuLow ? 'font-black text-rose-600 bg-rose-50/80' : 'font-bold text-amber-800'}`}>
                        {ku !== null ? `${ku}%` : '—'}
                      </td>
                      <td className="py-2 px-3 text-center font-mono text-gray-300">
                        —
                      </td>
                      <td className={`py-2 px-3 text-center font-mono font-black ${totalPct === null
                        ? 'text-gray-400'
                        : rowVerdict.status === 'reprobado'
                          ? 'text-rose-600'
                          : rowVerdict.status === 'aplazado'
                            ? 'text-amber-700'
                            : 'text-gray-900'
                        }`}>
                        {totalPct !== null ? `${totalPct}%` : '—'}
                      </td>
                    </tr>
                  );
                })}

                {/* Fila del Promedio Colegiado ISKF */}
                <tr className="bg-indigo-50/60 font-bold border-t-2 border-indigo-200">
                  <td className="py-2.5 px-3 text-[#2D2E83] font-black">
                    🏛️ Promedio Colegiado Oficial
                  </td>

                  {/* Kihon Colegiado con ajuste */}
                  <td className="py-2.5 px-3 text-center font-mono">
                    <div className="inline-flex items-center gap-1.5 justify-center">
                      <span className={`font-black text-sm ${drawerVerdict.kihonFailed ? 'text-rose-600' : 'text-blue-950'}`}>
                        {finalKihon !== null ? `${finalKihon}%` : '—'}
                      </span>
                      {baseKihon !== null && (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => handleAdjustPhase('kihon', -1)}
                            disabled={finalKihon === null || finalKihon <= 0}
                            className="w-5 h-5 rounded bg-white border border-gray-200 text-gray-600 hover:bg-gray-100 flex items-center justify-center cursor-pointer text-[10px]"
                            title="Disminuir 1%"
                          >
                            -
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAdjustPhase('kihon', 1)}
                            disabled={finalKihon === null || finalKihon >= 100}
                            className="w-5 h-5 rounded bg-white border border-gray-200 text-gray-600 hover:bg-gray-100 flex items-center justify-center cursor-pointer text-[10px]"
                            title="Aumentar 1%"
                          >
                            +
                          </button>
                        </div>
                      )}
                    </div>
                  </td>

                  {/* Kata Colegiado con ajuste */}
                  <td className="py-2.5 px-3 text-center font-mono">
                    <div className="inline-flex items-center gap-1.5 justify-center">
                      <span className={`font-black text-sm ${drawerVerdict.kataFailed ? 'text-rose-600' : 'text-purple-950'}`}>
                        {finalKata !== null ? `${finalKata}%` : '—'}
                      </span>
                      {baseKata !== null && (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => handleAdjustPhase('kata', -1)}
                            disabled={finalKata === null || finalKata <= 0}
                            className="w-5 h-5 rounded bg-white border border-gray-200 text-gray-600 hover:bg-gray-100 flex items-center justify-center cursor-pointer text-[10px]"
                            title="Disminuir 1%"
                          >
                            -
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAdjustPhase('kata', 1)}
                            disabled={finalKata === null || finalKata >= 100}
                            className="w-5 h-5 rounded bg-white border border-gray-200 text-gray-600 hover:bg-gray-100 flex items-center justify-center cursor-pointer text-[10px]"
                            title="Aumentar 1%"
                          >
                            +
                          </button>
                        </div>
                      )}
                    </div>
                  </td>

                  {/* Kumite Colegiado con ajuste */}
                  <td className="py-2.5 px-3 text-center font-mono">
                    <div className="inline-flex items-center gap-1.5 justify-center">
                      <span className={`font-black text-sm ${drawerVerdict.kumiteFailed ? 'text-rose-600' : 'text-amber-950'}`}>
                        {finalKumite !== null ? `${finalKumite}%` : '—'}
                      </span>
                      {baseKumite !== null && (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => handleAdjustPhase('kumite', -1)}
                            disabled={finalKumite === null || finalKumite <= 0}
                            className="w-5 h-5 rounded bg-white border border-gray-200 text-gray-600 hover:bg-gray-100 flex items-center justify-center cursor-pointer text-[10px]"
                            title="Disminuir 1%"
                          >
                            -
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAdjustPhase('kumite', 1)}
                            disabled={finalKumite === null || finalKumite >= 100}
                            className="w-5 h-5 rounded bg-white border border-gray-200 text-gray-600 hover:bg-gray-100 flex items-center justify-center cursor-pointer text-[10px]"
                            title="Aumentar 1%"
                          >
                            +
                          </button>
                        </div>
                      )}
                    </div>
                  </td>

                  {/* Examen Escrito Editable (vacío = tachón, no afecta promedio ni veredicto) */}
                  <td className="py-2.5 px-3 text-center font-mono">
                    <div className="inline-flex items-center gap-1 justify-center">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        inputMode="numeric"
                        value={writtenScoreInput}
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === '') {
                            setWrittenScoreInput('');
                            return;
                          }
                          const num = Number(raw);
                          if (!Number.isNaN(num)) {
                            setWrittenScoreInput(String(Math.min(100, Math.max(0, Math.round(num)))));
                          }
                        }}
                        placeholder="—"
                        title={`Opcional • Vacío = tachón (no afecta promedio). Con nota, se evalúa contra la misma nota mínima (${minPassingGrade}%)`}
                        className={`w-16 px-2 py-1 text-center rounded-lg border text-xs font-mono font-black outline-hidden transition-all ${parsedWrittenScore === null
                          ? 'bg-white border-gray-300 text-gray-500 placeholder:text-gray-400 focus:border-indigo-500'
                          : drawerVerdict.writtenFailed
                            ? 'bg-rose-50 border-rose-400 text-rose-700 focus:border-rose-600'
                            : 'bg-white border-indigo-300 text-indigo-950 focus:border-indigo-600'
                          }`}
                      />
                      {parsedWrittenScore !== null && (
                        <button
                          type="button"
                          onClick={() => setWrittenScoreInput('')}
                          className="w-5 h-5 rounded bg-white border border-gray-200 text-gray-400 hover:text-rose-600 hover:border-rose-300 flex items-center justify-center cursor-pointer"
                          title="Quitar nota escrita (dejar en tachón)"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </td>

                  {/* Promedio General */}
                  <td className="py-2.5 px-3 text-center font-mono">
                    {calculatedFinalScore !== null ? (
                      <span className={`px-2.5 py-1 rounded-lg text-xs font-black ${drawerVerdict.status === 'aprobado'
                        ? 'bg-emerald-600 text-white'
                        : drawerVerdict.status === 'aplazado'
                          ? 'bg-amber-600 text-white'
                          : 'bg-rose-600 text-white'
                        }`}>
                        {calculatedFinalScore}% ({drawerVerdict.label})
                      </span>
                    ) : (
                      <span className="text-gray-400 font-mono">—</span>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {netAdjustment !== 0 && (
            <div className="flex items-center gap-2 p-2.5 bg-amber-50/80 border border-amber-200 rounded-xl text-xs">
              <span className="font-bold text-amber-900 shrink-0">Motivo de Ajuste Marcial ({netAdjustment > 0 ? `+${netAdjustment}%` : `${netAdjustment}%`}):</span>
              <input
                type="text"
                value={martialAdjustmentReason}
                onChange={e => setMartialAdjustmentReason(e.target.value)}
                placeholder="Criterio técnico de ajuste..."
                className="flex-1 px-2 py-1 bg-white border border-amber-300 rounded text-gray-800 text-xs focus:outline-hidden focus:ring-1 focus:ring-amber-500"
              />
            </div>
          )}

          {/* 3. Observaciones y Puntos Correctivos por Fase (100% Técnicos) */}
          <div className="space-y-3 bg-white p-3.5 rounded-xl border border-gray-200">
            <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-gray-100">
              <div className="flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-indigo-600" />
                <h4 className="text-xs font-black uppercase text-gray-800">
                  Puntos Técnicos a Corregir por Fase
                </h4>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {isAdmin && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => handleSynthesizeWithAI({ force: false })}
                      disabled={isSynthesizingAi || isSavingVerdict}
                      className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-300 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      title="Solo Administrador • Detecta comentarios o estrellas nuevas y los resume con Gemini IA; si no hay cambios nuevos, conserva los comentarios existentes intactos"
                    >
                      {isSynthesizingAi ? <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" /> : <Sparkles className="w-3.5 h-3.5 text-indigo-600" />}
                      <span>{isSynthesizingAi ? 'Resumiendo...' : 'Resumir con IA'}</span>
                    </button>
                    {hasSavedCommentsInDb && (
                      !confirmRegenerateAi ? (
                        <button
                          type="button"
                          onClick={() => setConfirmRegenerateAi(true)}
                          disabled={isSynthesizingAi || isSavingVerdict}
                          className="px-2 py-1.5 text-[11px] font-bold text-indigo-700 hover:bg-indigo-50 border border-indigo-200 rounded-lg transition-all cursor-pointer disabled:opacity-50"
                          title="Forzar regeneración manual con Gemini IA (requiere confirmación)"
                        >
                          <RotateCcw className="w-3 h-3 inline mr-1" />
                          Forzar IA
                        </button>
                      ) : (
                        <div className="flex items-center gap-1 bg-amber-50 border border-amber-300 rounded-lg px-2 py-1 text-[11px]">
                          <span className="font-bold text-amber-900">¿Reemplazar?</span>
                          <button
                            type="button"
                            onClick={() => handleSynthesizeWithAI({ force: true })}
                            disabled={isSynthesizingAi}
                            className="px-2 py-0.5 bg-amber-600 hover:bg-amber-700 text-white rounded font-bold cursor-pointer"
                          >
                            Sí
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRegenerateAi(false)}
                            className="px-2 py-0.5 bg-white hover:bg-gray-100 text-gray-700 border border-gray-300 rounded font-bold cursor-pointer"
                          >
                            No
                          </button>
                        </div>
                      )
                    )}
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleSaveConsolidatedWithAdjustment}
                  disabled={isSavingVerdict || isSynthesizingAi}
                  className="px-3 py-1.5 bg-[#2D2E83] hover:bg-[#232468] text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSavingVerdict ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>Guardar Dictamen</span>
                </button>
              </div>
            </div>

            {saveFeedback && (
              <div className={`p-2 rounded-lg text-xs font-bold ${saveFeedback.type === 'success' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'
                }`}>
                {saveFeedback.message}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* KIHON */}
              <div className="rounded-lg border border-blue-200 bg-blue-50/20 p-3 space-y-2">
                <div className="flex items-center justify-between font-black text-blue-900 uppercase text-[11px]">
                  <span>Kihon</span>
                  <span className="font-mono text-[10px]">{finalKihon !== null ? `${finalKihon}%` : '—'}</span>
                </div>
                <div className="space-y-1.5">
                  {currentKihonBullets.map((bItem, bIdx) => {
                    const text = extractBulletText(bItem);
                    const meta = typeof bItem === 'object' && bItem !== null ? bItem : null;
                    const isEditing = editingBullet?.phase === 'kihon' && editingBullet?.index === bIdx;
                    if (isEditing) {
                      return (
                        <div key={bIdx} className="p-1.5 bg-white border border-blue-300 rounded space-y-1">
                          <textarea
                            rows={2}
                            value={editingBullet.text}
                            onChange={e => setEditingBullet(prev => ({ ...prev, text: e.target.value }))}
                            className="w-full text-xs p-1 border rounded text-gray-900"
                            autoFocus
                          />
                          <div className="flex justify-end gap-1">
                            <button type="button" onClick={() => setEditingBullet(null)} className="px-1.5 py-0.5 text-[10px] text-gray-500">Cancelar</button>
                            <button type="button" onClick={() => handleUpdateBullet('kihon', bIdx, editingBullet.text)} className="px-2 py-0.5 bg-blue-600 text-white rounded text-[10px] font-bold">Guardar</button>
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div key={bIdx} className="flex items-start justify-between gap-1 text-[11px] text-gray-800 bg-white p-2 rounded border border-blue-100">
                        <div className="min-w-0 flex-1 space-y-1">
                          <span className="leading-snug block">• {text}</span>
                          {meta?.sourceLabel && (
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-bold ${meta.sourceType === 'stars'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : meta.sourceType === 'ai'
                                  ? 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                                  : 'bg-slate-100 text-slate-600 border border-slate-200'
                                }`}
                            >
                              <span>{meta.sourceIcon || '•'}</span>
                              <span>{meta.sourceLabel}</span>
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button type="button" onClick={() => setEditingBullet({ phase: 'kihon', index: bIdx, text })} className="p-0.5 text-gray-400 hover:text-blue-600"><Edit3 className="w-3 h-3" /></button>
                          <button type="button" onClick={() => handleDeleteBullet('kihon', bIdx)} className="p-0.5 text-gray-400 hover:text-rose-600"><Trash2 className="w-3 h-3" /></button>
                        </div>
                      </div>
                    );
                  })}
                  {addingBulletPhase === 'kihon' ? (
                    <div className="p-1.5 bg-white border border-blue-300 rounded space-y-1">
                      <textarea
                        rows={2}
                        value={newBulletText}
                        onChange={e => setNewBulletText(e.target.value)}
                        placeholder="Escriba la corrección para Kihon..."
                        className="w-full text-xs p-1 border rounded text-gray-900"
                        autoFocus
                      />
                      <div className="flex justify-end gap-1">
                        <button type="button" onClick={() => { setAddingBulletPhase(null); setNewBulletText(''); }} className="px-1.5 py-0.5 text-[10px] text-gray-500">Cancelar</button>
                        <button type="button" onClick={() => handleAddBullet('kihon', newBulletText)} className="px-2 py-0.5 bg-blue-600 text-white rounded text-[10px] font-bold">+ Agregar</button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex justify-between items-center pt-1 text-[10px]">
                      <button type="button" onClick={() => { setAddingBulletPhase('kihon'); setNewBulletText(''); }} className="text-blue-700 font-bold hover:underline">+ Agregar punto</button>
                      {phaseBullets.kihon && (
                        <button type="button" onClick={() => handleResetPhaseBullets('kihon')} className="text-gray-400 hover:text-gray-600">Restablecer</button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* KATA */}
              <div className="rounded-lg border border-purple-200 bg-purple-50/20 p-3 space-y-2">
                <div className="flex items-center justify-between font-black text-purple-900 uppercase text-[11px]">
                  <span>Kata</span>
                  <span className="font-mono text-[10px]">{finalKata !== null ? `${finalKata}%` : '—'}</span>
                </div>
                <div className="space-y-1.5">
                  {currentKataBullets.map((bItem, bIdx) => {
                    const text = extractBulletText(bItem);
                    const meta = typeof bItem === 'object' && bItem !== null ? bItem : null;
                    const isEditing = editingBullet?.phase === 'kata' && editingBullet?.index === bIdx;
                    if (isEditing) {
                      return (
                        <div key={bIdx} className="p-1.5 bg-white border border-purple-300 rounded space-y-1">
                          <textarea
                            rows={2}
                            value={editingBullet.text}
                            onChange={e => setEditingBullet(prev => ({ ...prev, text: e.target.value }))}
                            className="w-full text-xs p-1 border rounded text-gray-900"
                            autoFocus
                          />
                          <div className="flex justify-end gap-1">
                            <button type="button" onClick={() => setEditingBullet(null)} className="px-1.5 py-0.5 text-[10px] text-gray-500">Cancelar</button>
                            <button type="button" onClick={() => handleUpdateBullet('kata', bIdx, editingBullet.text)} className="px-2 py-0.5 bg-purple-600 text-white rounded text-[10px] font-bold">Guardar</button>
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div key={bIdx} className="flex items-start justify-between gap-1 text-[11px] text-gray-800 bg-white p-2 rounded border border-purple-100">
                        <div className="min-w-0 flex-1 space-y-1">
                          <span className="leading-snug block">• {text}</span>
                          {meta?.sourceLabel && (
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-bold ${meta.sourceType === 'stars'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : meta.sourceType === 'ai'
                                  ? 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                                  : 'bg-slate-100 text-slate-600 border border-slate-200'
                                }`}
                            >
                              <span>{meta.sourceIcon || '•'}</span>
                              <span>{meta.sourceLabel}</span>
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button type="button" onClick={() => setEditingBullet({ phase: 'kata', index: bIdx, text })} className="p-0.5 text-gray-400 hover:text-purple-600"><Edit3 className="w-3 h-3" /></button>
                          <button type="button" onClick={() => handleDeleteBullet('kata', bIdx)} className="p-0.5 text-gray-400 hover:text-rose-600"><Trash2 className="w-3 h-3" /></button>
                        </div>
                      </div>
                    );
                  })}
                  {addingBulletPhase === 'kata' ? (
                    <div className="p-1.5 bg-white border border-purple-300 rounded space-y-1">
                      <textarea
                        rows={2}
                        value={newBulletText}
                        onChange={e => setNewBulletText(e.target.value)}
                        placeholder="Escriba la corrección para Kata..."
                        className="w-full text-xs p-1 border rounded text-gray-900"
                        autoFocus
                      />
                      <div className="flex justify-end gap-1">
                        <button type="button" onClick={() => { setAddingBulletPhase(null); setNewBulletText(''); }} className="px-1.5 py-0.5 text-[10px] text-gray-500">Cancelar</button>
                        <button type="button" onClick={() => handleAddBullet('kata', newBulletText)} className="px-2 py-0.5 bg-purple-600 text-white rounded text-[10px] font-bold">+ Agregar</button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex justify-between items-center pt-1 text-[10px]">
                      <button type="button" onClick={() => { setAddingBulletPhase('kata'); setNewBulletText(''); }} className="text-purple-700 font-bold hover:underline">+ Agregar punto</button>
                      {phaseBullets.kata && (
                        <button type="button" onClick={() => handleResetPhaseBullets('kata')} className="text-gray-400 hover:text-gray-600">Restablecer</button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* KUMITE */}
              <div className="rounded-lg border border-amber-200 bg-amber-50/20 p-3 space-y-2">
                <div className="flex items-center justify-between font-black text-amber-900 uppercase text-[11px]">
                  <span>Kumite</span>
                  <span className="font-mono text-[10px]">{finalKumite !== null ? `${finalKumite}%` : '—'}</span>
                </div>
                <div className="space-y-1.5">
                  {currentKumiteBullets.map((bItem, bIdx) => {
                    const text = extractBulletText(bItem);
                    const meta = typeof bItem === 'object' && bItem !== null ? bItem : null;
                    const isEditing = editingBullet?.phase === 'kumite' && editingBullet?.index === bIdx;
                    if (isEditing) {
                      return (
                        <div key={bIdx} className="p-1.5 bg-white border border-amber-300 rounded space-y-1">
                          <textarea
                            rows={2}
                            value={editingBullet.text}
                            onChange={e => setEditingBullet(prev => ({ ...prev, text: e.target.value }))}
                            className="w-full text-xs p-1 border rounded text-gray-900"
                            autoFocus
                          />
                          <div className="flex justify-end gap-1">
                            <button type="button" onClick={() => setEditingBullet(null)} className="px-1.5 py-0.5 text-[10px] text-gray-500">Cancelar</button>
                            <button type="button" onClick={() => handleUpdateBullet('kumite', bIdx, editingBullet.text)} className="px-2 py-0.5 bg-amber-600 text-white rounded text-[10px] font-bold">Guardar</button>
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div key={bIdx} className="flex items-start justify-between gap-1 text-[11px] text-gray-800 bg-white p-2 rounded border border-amber-100">
                        <div className="min-w-0 flex-1 space-y-1">
                          <span className="leading-snug block">• {text}</span>
                          {meta?.sourceLabel && (
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-bold ${meta.sourceType === 'stars'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : meta.sourceType === 'ai'
                                  ? 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                                  : 'bg-slate-100 text-slate-600 border border-slate-200'
                                }`}
                            >
                              <span>{meta.sourceIcon || '•'}</span>
                              <span>{meta.sourceLabel}</span>
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button type="button" onClick={() => setEditingBullet({ phase: 'kumite', index: bIdx, text })} className="p-0.5 text-gray-400 hover:text-amber-600"><Edit3 className="w-3 h-3" /></button>
                          <button type="button" onClick={() => handleDeleteBullet('kumite', bIdx)} className="p-0.5 text-gray-400 hover:text-rose-600"><Trash2 className="w-3 h-3" /></button>
                        </div>
                      </div>
                    );
                  })}
                  {addingBulletPhase === 'kumite' ? (
                    <div className="p-1.5 bg-white border border-amber-300 rounded space-y-1">
                      <textarea
                        rows={2}
                        value={newBulletText}
                        onChange={e => setNewBulletText(e.target.value)}
                        placeholder="Escriba la corrección para Kumite..."
                        className="w-full text-xs p-1 border rounded text-gray-900"
                        autoFocus
                      />
                      <div className="flex justify-end gap-1">
                        <button type="button" onClick={() => { setAddingBulletPhase(null); setNewBulletText(''); }} className="px-1.5 py-0.5 text-[10px] text-gray-500">Cancelar</button>
                        <button type="button" onClick={() => handleAddBullet('kumite', newBulletText)} className="px-2 py-0.5 bg-amber-600 text-white rounded text-[10px] font-bold">+ Agregar</button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex justify-between items-center pt-1 text-[10px]">
                      <button type="button" onClick={() => { setAddingBulletPhase('kumite'); setNewBulletText(''); }} className="text-amber-700 font-bold hover:underline">+ Agregar punto</button>
                      {phaseBullets.kumite && (
                        <button type="button" onClick={() => handleResetPhaseBullets('kumite')} className="text-gray-400 hover:text-gray-600">Restablecer</button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// =========================================================================
// COMPONENTE PRINCIPAL: TRIBUNAL PROGRESS MONITOR (VISTA MINIMALISTA)
// =========================================================================
export default function TribunalProgressMonitor({
  call,
  students = [],
  isAdmin = false,
  currentEvaluatorEmail = null,
  currentEvaluatorToken = null,
  onEditTribunal = null,
  gradeConfig: propGradeConfig = null,
  initialProgressData = null
}) {
  const callId = call?._id || call?.id;
  const initialCache = initialProgressData || (callId ? TRIBUNAL_CLIENT_CACHE.get(String(callId)) : null);
  const [isLoading, setIsLoading] = useState(!initialCache);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [progressData, setProgressData] = useState(initialCache);
  const [dexiePendingLocalCount, setDexiePendingLocalCount] = useState(0);
  const gradeConfig = propGradeConfig || progressData?.gradeConfig || null;
  const [copiedToken, setCopiedToken] = useState(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState(null);
  const [selectedBloqueIndex, setSelectedBloqueIndex] = useState('all');
  const [expandedStudentId, setExpandedStudentId] = useState(null);
  const [downloadingStudentId, setDownloadingStudentId] = useState(null);

  // Construye el payload oficial del Certificado PDF para un estudiante (reutilizado por descarga individual y ZIP masivo)
  const buildCertificatePayloadForStudent = (st, evalItems, cons) => {
    const sId = String(st._id || st.id);
    const studentName = st.name || 'Estudiante';
    const dojoName = progressData?.dojoName || call?.dojoName || 'Dojo ISKF';
    const dojoSensei = call?.dojoSensei || 'Sensei David Artavia';

    const aspirantInfo = (progressData?.aspirants || []).find(a => String(a.studentId) === sId)
      || (call?.aspirants || []).find(a => String(a.studentId) === sId);

    const currentRank = st.currentRank || aspirantInfo?.currentRank || '10° Kyu (Cinta Blanca)';
    const targetRank = cons?.promotedRank || st.targetRank || aspirantInfo?.targetRank || currentRank || '9° Kyu (Cinta Amarilla)';

    const isDay2 = (Number(aspirantInfo?.examDay) === 2);
    const rawExamDate = (call?.isMultiDay && isDay2 && call?.examEndDate)
      ? call.examEndDate
      : (call?.examDate || new Date());
    const examDate = formatDateDDMMAAAA(rawExamDate);

    const kihonVals = evalItems.map(e => getPhaseAvgFromEvalRecord(e.evalRecord, 'kihon')).filter(v => typeof v === 'number');
    const kataVals = evalItems.map(e => getPhaseAvgFromEvalRecord(e.evalRecord, 'kata')).filter(v => typeof v === 'number');
    const kumiteVals = evalItems.map(e => getPhaseAvgFromEvalRecord(e.evalRecord, 'kumite')).filter(v => typeof v === 'number');
    const totalVals = evalItems.map(e => e.evalRecord?.percentage).filter(v => typeof v === 'number' && v > 0);

    const kScore = cons?.phaseScores?.kihon !== undefined && cons?.phaseScores?.kihon !== null
      ? Number(cons.phaseScores.kihon)
      : (kihonVals.length ? Math.round(kihonVals.reduce((a, b) => a + b, 0) / kihonVals.length) : null);
    const kaScore = cons?.phaseScores?.kata !== undefined && cons?.phaseScores?.kata !== null
      ? Number(cons.phaseScores.kata)
      : (kataVals.length ? Math.round(kataVals.reduce((a, b) => a + b, 0) / kataVals.length) : null);
    const kuScore = cons?.phaseScores?.kumite !== undefined && cons?.phaseScores?.kumite !== null
      ? Number(cons.phaseScores.kumite)
      : (kumiteVals.length ? Math.round(kumiteVals.reduce((a, b) => a + b, 0) / kumiteVals.length) : null);

    const writtenScore =
      typeof cons?.writtenScore === 'number' && Number.isFinite(cons.writtenScore)
        ? Math.min(100, Math.max(0, Math.round(cons.writtenScore)))
        : null;

    const phaseScoresList = [kScore, kaScore, kuScore].filter(v => typeof v === 'number' && v > 0);
    if (writtenScore !== null) phaseScoresList.push(writtenScore);
    const finalScore = cons?.finalGrade !== undefined && cons?.finalGrade !== null
      ? Number(cons.finalGrade)
      : (phaseScoresList.length > 0
        ? Math.round(phaseScoresList.reduce((a, b) => a + b, 0) / phaseScoresList.length)
        : (totalVals.length ? Math.round(totalVals.reduce((a, b) => a + b, 0) / totalVals.length) : null));

    const allSyllabi = progressData?.syllabiSnapshots || progressData?.allSyllabi || call?.syllabusSnapshots || [];
    const studentSyllabus = findSyllabusForStudent(allSyllabi, st);
    const studentTechs = studentSyllabus?.techniques || progressData?.syllabusTechniques || [];
    const studentAspects = studentSyllabus?.technicalAspects || [];
    const studentKatas = getKatasFromSyllabus(studentSyllabus);

    const pdfKihonAspectScores = extractAspectScoresFromEvaluations({
      evaluations: evalItems,
      phase: 'kihon',
      techniques: studentTechs,
      technicalAspects: studentAspects,
      starThreshold: 9
    });
    const pdfKataAspectScores = extractAspectScoresFromEvaluations({
      evaluations: evalItems,
      phase: 'kata',
      techniques: studentTechs,
      technicalAspects: studentAspects,
      starThreshold: 9
    });
    const pdfKumiteAspectScores = extractAspectScoresFromEvaluations({
      evaluations: evalItems,
      phase: 'kumite',
      techniques: studentTechs,
      technicalAspects: studentAspects,
      starThreshold: 9
    });

    const kihonTechScores = studentTechs
      .filter(t => (t.group || t.phase || 'kihon').toLowerCase() === 'kihon')
      .map(t => {
        const vals = evalItems.map(e => getTechScoreFromEvalRecord(e.evalRecord, t.id)).filter(v => typeof v === 'number');
        const avg = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
        return { id: t.id, name: t.name, score: avg };
      });

    const kataTechScores = studentKatas.map((k, kIdx) => {
      const vals = evalItems
        .map(e => {
          const perKatas = getIndividualKataScoresFromEvalRecord(e.evalRecord, studentKatas);
          return perKatas[kIdx]?.score ?? getTechScoreFromEvalRecord(e.evalRecord, k.id);
        })
        .filter(v => typeof v === 'number');
      const avg = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
      return { id: k.id, name: k.name, score: avg };
    });

    const kumiteTechScores = studentTechs
      .filter(t => (t.group || t.phase || '').toLowerCase() === 'kumite')
      .map(t => {
        const vals = evalItems.map(e => getTechScoreFromEvalRecord(e.evalRecord, t.id)).filter(v => typeof v === 'number');
        const avg = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
        return { id: t.id, name: t.name, score: avg };
      });

    const kihonRawList = evalItems.map(e => ({ evaluatorName: e.evaluator.name, note: e.evalRecord?.phaseNotes?.kihon })).filter(i => i.note);
    const kumiteRawList = evalItems.map(e => ({ evaluatorName: e.evaluator.name, note: e.evalRecord?.phaseNotes?.kumite })).filter(i => i.note);

    const customKihon = cons?.customPhaseBullets?.kihon;
    const customKata = cons?.customPhaseBullets?.kata;
    const customKumite = cons?.customPhaseBullets?.kumite;

    const resolvedKihonNotes = (customKihon && customKihon.length > 0)
      ? customKihon.map(b => extractBulletText(b)).filter(Boolean).join('\n')
      : synthesizePhaseBulletsWithAI({
        phase: 'kihon',
        notesList: kihonRawList,
        techniqueScores: kihonTechScores,
        aspectScores: pdfKihonAspectScores,
        phaseAverage: kScore,
        targetRank
      }).map(b => extractBulletText(b)).filter(Boolean).join('\n');

    let resolvedKataNotes = '';
    let katasPayload = [];

    if (customKata && customKata.length > 0) {
      resolvedKataNotes = customKata.map(b => extractBulletText(b)).filter(Boolean).join('\n');
      if (studentKatas.length > 1) {
        katasPayload = studentKatas.map((kt, idx) => ({
          name: kt.name || `Kata ${idx + 1}`,
          score: kataTechScores[idx]?.score ?? kaScore,
          text: idx === 0 ? resolvedKataNotes : ''
        }));
      } else {
        katasPayload = [
          { name: kataTechScores[0]?.name || studentKatas[0]?.name || 'Kata Oficial', score: kaScore, text: resolvedKataNotes }
        ];
      }
    } else if (studentKatas.length > 1) {
      katasPayload = studentKatas.map((kt, idx) => {
        const noteKey = idx === 0 ? 'kata' : `kata_${idx + 1}`;
        const kataRaw = evalItems
          .map(e => ({ evaluatorName: e.evaluator.name, note: e.evalRecord?.phaseNotes?.[noteKey] }))
          .filter(i => i.note);
        const prefix = idx === 0 ? 'kata' : `kata${idx + 1}`;
        const kataSpecificAspects = pdfKataAspectScores.filter((a) => {
          const lk = String(a.key || '').toLowerCase();
          return idx === 0 ? (lk.startsWith('kata_kata_') || lk.startsWith('kata_rubric_')) : lk.startsWith(`${prefix}_`);
        });
        const ktScore = kataTechScores[idx]?.score ?? kaScore;
        const ktNotes = synthesizePhaseBulletsWithAI({
          phase: 'kata',
          notesList: kataRaw,
          techniqueScores: kataTechScores[idx] ? [kataTechScores[idx]] : [],
          aspectScores: kataSpecificAspects,
          phaseAverage: ktScore,
          targetRank,
          specificKataName: kt.name
        }).map(b => extractBulletText(b)).filter(Boolean).join('\n');

        return {
          name: kt.name || `Kata ${idx + 1}`,
          score: ktScore,
          text: ktNotes
        };
      });
      resolvedKataNotes = katasPayload.map(k => k.text).filter(Boolean).join('\n');
    } else {
      const k1Name = kataTechScores[0]?.name || studentKatas[0]?.name || 'Kata Oficial';
      const kataRawList = evalItems.map(e => ({ evaluatorName: e.evaluator.name, note: e.evalRecord?.phaseNotes?.kata })).filter(i => i.note);
      resolvedKataNotes = synthesizePhaseBulletsWithAI({
        phase: 'kata',
        notesList: kataRawList,
        techniqueScores: kataTechScores,
        aspectScores: pdfKataAspectScores,
        phaseAverage: kaScore,
        targetRank,
        specificKataName: k1Name
      }).map(b => extractBulletText(b)).filter(Boolean).join('\n');
      katasPayload = [
        { name: k1Name, score: kaScore, text: resolvedKataNotes }
      ];
    }

    const resolvedKumiteNotes = (customKumite && customKumite.length > 0)
      ? customKumite.map(b => extractBulletText(b)).filter(Boolean).join('\n')
      : synthesizePhaseBulletsWithAI({
        phase: 'kumite',
        notesList: kumiteRawList,
        techniqueScores: kumiteTechScores,
        aspectScores: pdfKumiteAspectScores,
        phaseAverage: kuScore,
        targetRank
      }).map(b => extractBulletText(b)).filter(Boolean).join('\n');

    const positiveText = (st?.positiveAspects || '').trim();
    const adj = Number(cons?.martialAdjustment) || 0;
    const baseTechnical = (typeof cons?.technicalPercentage === 'number' && cons.technicalPercentage > 0)
      ? Number(cons.technicalPercentage)
      : finalScore;
    const adjustedFinalScore = (cons?.finalGrade !== undefined && cons?.finalGrade !== null)
      ? Math.min(100, Math.max(0, Math.round(Number(cons.finalGrade))))
      : Math.min(100, Math.max(0, Math.round((baseTechnical || 75) + adj)));
    const minPassingGrade = getMinPassingScore(targetRank, gradeConfig);
    const pdfVerdict = evaluateTechnicalExamVerdict({
      kihonScore: kScore,
      kataScore: kaScore,
      kumiteScore: kuScore,
      writtenScore,
      finalScore: adjustedFinalScore,
      targetRank,
      minPassingScore: minPassingGrade
    });

    return {
      studentName,
      currentRank,
      dojoName,
      dojoSensei,
      targetRank,
      examDate,
      kihonScore: kScore,
      kataScore: kaScore,
      kumiteScore: kuScore,
      writtenScore,
      technicalScore: baseTechnical,
      finalScore: adjustedFinalScore,
      martialAdjustment: adj,
      martialAdjustmentReason: cons?.martialAdjustmentReason || '',
      isPassed: pdfVerdict.isPassed,
      verdictLabel: pdfVerdict.label,
      minPassingScore: minPassingGrade,
      kihonText: resolvedKihonNotes,
      kataText: resolvedKataNotes,
      kumiteText: resolvedKumiteNotes,
      katas: katasPayload,
      kata1Name: katasPayload[0]?.name,
      kata1Score: katasPayload[0]?.score,
      kata1Text: katasPayload[0]?.text,
      positiveText,
      finalComments: (cons?.finalComments || '').trim(),
      _generalComment: cons?.observations || 'Seguir las observaciones para pulir su técnica hacia su siguiente grado.',
      evaluators: evalItems.map(e => ({ name: e.evaluator.name, role: e.evaluator.role }))
    };
  };

  // Descarga directa del Certificado Oficial en PDF para un estudiante
  const handleDownloadCertificateForStudent = async (st, evalItems, cons) => {
    const sId = String(st._id || st.id);
    setDownloadingStudentId(sId);
    try {
      const payload = buildCertificatePayloadForStudent(st, evalItems, cons);
      const { generateTechnicalExamCertificatePDF } = await import('../../lib/pdf/technicalExamCertificateGenerator');
      await generateTechnicalExamCertificatePDF(payload);
    } catch (err) {
      console.error('Error al generar PDF en monitor:', err);
    } finally {
      setDownloadingStudentId(null);
    }
  };

  const isFetchingRef = useRef(false);
  const prevSenseiSyncStateRef = useRef(new Map());
  const [liveSyncAlerts, setLiveSyncAlerts] = useState([]);
  const [isBatchSavingAverages, setIsBatchSavingAverages] = useState(false);
  const [isBatchSynthesizingAi, setIsBatchSynthesizingAi] = useState(false);
  const [batchAiProgress, setBatchAiProgress] = useState(null);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [zipProgress, setZipProgress] = useState(null);
  const [batchSaveFeedback, setBatchSaveFeedback] = useState(null);

  const fetchProgress = useCallback(async (silent = false) => {
    if (!callId || isFetchingRef.current) return;
    isFetchingRef.current = true;
    const hasData = Boolean(TRIBUNAL_CLIENT_CACHE.get(String(callId)));
    if (!silent && !hasData) setIsLoading(true);
    else setIsRefreshing(true);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    try {
      // 1. Integración Dexie en el Monitor: si en este dispositivo quedaron notas pendientes en IndexedDB,
      //    subirlas primero automáticamente a MongoDB antes de consultar el estado del tribunal
      if (typeof navigator === 'undefined' || navigator.onLine) {
        const flushRes = await flushAllPendingOutboxForCall(callId).catch(() => ({ flushedCount: 0, remainingCount: 0 }));
        setDexiePendingLocalCount(flushRes?.remainingCount || 0);
      }

      // 2. Alimentación directa desde MongoDB vía endpoint REST dedicado sin caché HTTP ni cola FIFO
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
      if (res && res.success) {
        // Persistir snapshot fresco en Dexie IndexedDB para carga instantánea y resiliencia offline
        saveTribunalSnapshotToDexie(callId, res).catch(() => null);
        // Detectar en tiempo real cuando algún Sensei sincroniza una fase (Kihon / Kata / Kumite) o completa el 100% en MongoDB
        const nextList = res.progressByEvaluator || [];
        const prevMap = prevSenseiSyncStateRef.current;
        const isFirstLoad = prevMap.size === 0;
        const newlyGeneratedAlerts = [];
        const timeStr = formatCostaRicaTime(new Date()) || '';

        nextList.forEach(item => {
          const key = String(item.evaluator?.email || item.evaluator?.name || '').toLowerCase();
          if (!key) return;
          const prev = prevMap.get(key);
          const nowFull = Boolean(item.isFullySynced);
          const nowKihon = item.kihonSyncedCount || 0;
          const nowKata = item.kataSyncedCount || 0;
          const nowKumite = item.kumiteSyncedCount || 0;
          const total = item.totalToEvaluate || 0;
          const evName = item.evaluator?.name || key;

          if (!isFirstLoad && prev) {
            if (!prev.isFullySynced && nowFull) {
              newlyGeneratedAlerts.push({
                id: `${Date.now()}-${key}-full`,
                type: 'sensei_done',
                title: `${evName} sincronizó el 100% de sus notas en MongoDB (${timeStr})`,
                desc: 'Todas las fases (Kihon, Kata y Kumite) quedaron grabadas en base de datos.'
              });
            } else {
              const updatedPhases = [];
              if (nowKihon > (prev.kihonSyncedCount || 0)) updatedPhases.push(`KIHON (${nowKihon}/${total})`);
              if (nowKata > (prev.kataSyncedCount || 0)) updatedPhases.push(`KATA (${nowKata}/${total})`);
              if (nowKumite > (prev.kumiteSyncedCount || 0)) updatedPhases.push(`KUMITE (${nowKumite}/${total})`);

              if (updatedPhases.length > 0) {
                newlyGeneratedAlerts.push({
                  id: `${Date.now()}-${key}-phase`,
                  type: 'phase_sync',
                  title: `${evName} sincronizó en MongoDB: ${updatedPhases.join(' • ')} (${timeStr})`,
                  desc: 'Datos recibidos directamente desde la base de datos.'
                });
              }
            }
          }

          prevMap.set(key, {
            isFullySynced: nowFull,
            evaluatedCount: item.evaluatedCount || 0,
            allPhasesSyncedCount: item.allPhasesSyncedCount || 0,
            kihonSyncedCount: nowKihon,
            kataSyncedCount: nowKata,
            kumiteSyncedCount: nowKumite
          });
        });

        if (newlyGeneratedAlerts.length > 0) {
          setLiveSyncAlerts(prev => [...newlyGeneratedAlerts, ...prev].slice(0, 5));
        }

        TRIBUNAL_CLIENT_CACHE.set(String(callId), res);
        setProgressData(res);
        setLastRefreshedAt(new Date());
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        console.error('Error al actualizar progreso del tribunal:', err);
        // Respaldo automático desde Dexie si la red falló
        const cachedDexie = await getTribunalSnapshotFromDexie(callId).catch(() => null);
        if (cachedDexie) {
          setProgressData(prev => prev || cachedDexie);
        }
      }
    } finally {
      clearTimeout(timer);
      setIsLoading(false);
      setIsRefreshing(false);
      isFetchingRef.current = false;
    }
  }, [callId]);

  const handleBatchConsolidateAverages = async ({ studentIds = null, allowPartial = false } = {}) => {
    if (!callId || isBatchSavingAverages) return;
    setIsBatchSavingAverages(true);
    setBatchSaveFeedback(null);

    try {
      const res = await batchConsolidateAndSaveAverages({
        callId,
        studentIds,
        allowPartial
      });

      if (res?.code === 'INCOMPLETE_TRIBUNAL' && !allowPartial) {
        const confirmPartial = window.confirm(
          `${res.error}\n\n¿Deseas calcular y grabar igualmente los promedios parciales con las notas ya sincronizadas en MongoDB? (Podrás recalcular y regrabar cuando terminen todos los Senseis).`
        );
        if (confirmPartial) {
          setIsBatchSavingAverages(false);
          return handleBatchConsolidateAverages({ studentIds, allowPartial: true });
        }
        setBatchSaveFeedback({
          type: 'warning',
          title: 'Esperando sincronización completa del tribunal',
          message: res.error
        });
        return;
      }

      if (res?.success) {
        const verifiedTime = formatCostaRicaTime(res.verifiedAt || new Date()) || '';
        setBatchSaveFeedback({
          type: 'success',
          title: `Promedios Oficiales Grabados y Verificados en MongoDB (${verifiedTime})`,
          message: `${res.savedCount} de ${res.totalStudents} resultados colegiados fueron calculados y guardados de forma permanente en la base de datos.`
        });
        await fetchProgress(true);
      } else {
        setBatchSaveFeedback({
          type: 'error',
          title: 'No se pudieron grabar los promedios',
          message: res?.error || 'Error de conexión con la base de datos.'
        });
      }
    } catch (err) {
      console.error('Error grabando promedios en lote:', err);
      setBatchSaveFeedback({
        type: 'error',
        title: 'Error de conexión',
        message: 'No se pudo contactar al servidor para grabar los promedios.'
      });
    } finally {
      setIsBatchSavingAverages(false);
    }
  };

  // Helper para resolver los datos completos de un estudiante y sus evaluaciones del tribunal
  const buildEvalItemsForStudentId = (cleanSId) => {
    const rawList = progressData?.progressByEvaluator || [];
    return rawList.map((item, idx) => {
      const rec = item.evaluationsByStudent?.[cleanSId]
        || Object.values(item.evaluationsByStudent || {}).find(e => String(e.studentId || e._id || '').trim() === cleanSId);
      return {
        evaluator: item.evaluator,
        evalRecord: rec || null,
        key: item.evaluator.email || item.evaluator.token || `ev-${idx}`
      };
    });
  };

  // Helper para obtener todos los estudiantes agrupados por bloque con sus datos completos
  const getOrderedStudentsWithBlocks = (filterStudentIds = null) => {
    const filterSet = Array.isArray(filterStudentIds) && filterStudentIds.length > 0
      ? new Set(filterStudentIds.map(id => String(id).trim()))
      : null;

    const stMap = new Map();
    (students || []).forEach(s => {
      const k = String(s._id || s.id || '').trim();
      if (k) stMap.set(k, s);
    });
    (progressData?.aspirants || []).forEach(a => {
      const k = String(a.studentId || '').trim();
      if (k && !stMap.has(k)) {
        stMap.set(k, {
          _id: k,
          id: k,
          name: a.studentName || 'Estudiante',
          currentRank: a.currentRank || '10° Kyu (Cinta Blanca)',
          targetRank: a.targetRank || a.currentRank || '9° Kyu (Cinta Amarilla)',
          positiveAspects: a.positiveAspects || ''
        });
      }
    });

    const result = [];
    const seen = new Set();
    const allBlocks = progressData?.schedules || call?.schedules || [];

    allBlocks.forEach((b, bIdx) => {
      const blockLabel = b.blockName || `Tanda ${bIdx + 1}`;
      (b.studentIds || []).forEach(rawId => {
        const cleanId = String(rawId).trim();
        if (!cleanId || seen.has(cleanId)) return;
        if (filterSet && !filterSet.has(cleanId)) return;
        const stObj = stMap.get(cleanId);
        if (stObj) {
          seen.add(cleanId);
          result.push({ student: stObj, studentId: cleanId, blockName: blockLabel, blockIndex: bIdx + 1 });
        }
      });
    });

    stMap.forEach((stObj, cleanId) => {
      if (seen.has(cleanId)) return;
      if (filterSet && !filterSet.has(cleanId)) return;
      seen.add(cleanId);
      result.push({ student: stObj, studentId: cleanId, blockName: 'Sin Bloque', blockIndex: allBlocks.length + 1 });
    });

    return result;
  };

  // Síntesis masiva inteligente en micro-lotes de 6 aspirantes (anti-timeout en Vercel + barra de progreso)
  const handleBatchSynthesizeComments = async ({ studentIds = null, label = 'toda la convocatoria' } = {}) => {
    if (!isAdmin || !callId || isBatchSynthesizingAi) return;
    setIsBatchSynthesizingAi(true);
    setBatchSaveFeedback(null);

    try {
      const targetIds = Array.isArray(studentIds) && studentIds.length > 0
        ? Array.from(new Set(studentIds.map(id => String(id).trim()).filter(Boolean)))
        : Array.from(new Set(
          (progressData?.aspirants || call?.aspirants || [])
            .map(a => String(a.studentId || '').trim())
            .filter(Boolean)
        ));

      if (targetIds.length === 0) {
        setBatchSaveFeedback({
          type: 'warning',
          title: 'Sin aspirantes para revisar',
          message: 'No hay aspirantes registrados en el alcance seleccionado.'
        });
        return;
      }

      const CHUNK_SIZE = 6;
      let processed = 0;
      let totalUpdated = 0;
      let totalSkipped = 0;
      let totalNoEvals = 0;
      let totalFailed = 0;
      let totalGemini = 0;
      let lastModel = null;
      let fatalError = null;

      setBatchAiProgress({
        processed: 0,
        total: targetIds.length,
        updated: 0,
        skipped: 0,
        failed: 0,
        label
      });

      for (let i = 0; i < targetIds.length; i += CHUNK_SIZE) {
        const chunk = targetIds.slice(i, i + CHUNK_SIZE);
        const res = await batchSynthesizeCallCommentsWithAI({
          callId,
          studentIds: chunk,
          starThreshold: 9,
          force: false
        });

        if (!res?.success) {
          if (res?.code === 'FORBIDDEN') {
            fatalError = res.error;
            break;
          }
          totalFailed += chunk.length;
        } else {
          totalUpdated += Number(res.updatedCount || 0);
          totalSkipped += Number(res.skippedCount || 0);
          totalNoEvals += Number(res.noEvalsCount || 0);
          totalFailed += Number(res.failedCount || 0);
          totalGemini += Number(res.geminiCount || 0);
          if (res.model) lastModel = res.model;
        }

        processed = Math.min(targetIds.length, i + chunk.length);
        setBatchAiProgress({
          processed,
          total: targetIds.length,
          updated: totalUpdated,
          skipped: totalSkipped,
          failed: totalFailed,
          label
        });
      }

      if (fatalError) {
        setBatchSaveFeedback({
          type: 'error',
          title: 'Acceso restringido',
          message: fatalError
        });
        return;
      }

      const verifiedTime = formatCostaRicaTime(new Date()) || '';
      const parts = [];
      if (totalUpdated > 0) {
        const via = totalGemini > 0 ? `Gemini IA (${lastModel || 'gemini-3.5-flash-lite'})` : 'Motor Estrellas ISKF';
        parts.push(`${totalUpdated} resumido${totalUpdated === 1 ? '' : 's'} con ${via}`);
      }
      if (totalSkipped > 0) {
        parts.push(`${totalSkipped} sin cambios (conservado${totalSkipped === 1 ? '' : 's'} intacto${totalSkipped === 1 ? '' : 's'})`);
      }
      if (totalNoEvals > 0) parts.push(`${totalNoEvals} sin evaluaciones`);
      if (totalFailed > 0) parts.push(`${totalFailed} con error`);

      setBatchSaveFeedback({
        type: totalFailed > 0 && totalUpdated === 0 ? 'warning' : 'success',
        title: `Resumen IA Completado (${verifiedTime})`,
        message: parts.length > 0
          ? `Se revisaron ${targetIds.length} aspirantes: ${parts.join(' • ')}.`
          : `Se revisaron ${targetIds.length} aspirantes sin cambios pendientes.`
      });
      await fetchProgress(true);
    } catch (err) {
      console.error('Error resumiendo comentarios con IA en lote:', err);
      setBatchSaveFeedback({
        type: 'error',
        title: 'Error de conexión',
        message: 'No se pudo contactar al servidor para ejecutar el resumen de comentarios IA.'
      });
    } finally {
      setBatchAiProgress(null);
      setIsBatchSynthesizingAi(false);
    }
  };

  // Descarga masiva de certificados oficiales PDF empaquetados en un solo archivo ZIP
  const handleDownloadBulkCertificatesZip = async ({ studentIds = null, label = 'Convocatoria_Completa' } = {}) => {
    if (isExportingZip) return;
    const entries = getOrderedStudentsWithBlocks(studentIds);
    if (entries.length === 0) {
      setBatchSaveFeedback({
        type: 'warning',
        title: 'Sin certificados para descargar',
        message: 'No hay aspirantes disponibles en el bloque o convocatoria seleccionada.'
      });
      return;
    }

    setIsExportingZip(true);
    setBatchSaveFeedback(null);
    setZipProgress({ current: 0, total: entries.length, label });

    try {
      const [{ generateTechnicalExamCertificatePDF }, { createZipBlob }] = await Promise.all([
        import('../../lib/pdf/technicalExamCertificateGenerator'),
        import('../../lib/utils/zipBuilder')
      ]);

      const consolidationsMap = progressData?.consolidationsByStudent || {};
      const zipFiles = [];
      const usedNames = new Set();

      for (let i = 0; i < entries.length; i++) {
        const { student: st, studentId: cleanSId, blockName, blockIndex } = entries[i];
        const evalItems = buildEvalItemsForStudentId(cleanSId);
        const cons = consolidationsMap[cleanSId] || null;

        const payload = buildCertificatePayloadForStudent(st, evalItems, cons);
        const pdfRes = await generateTechnicalExamCertificatePDF({ ...payload, returnBlob: true });

        const cleanFolder = `${String(blockIndex).padStart(2, '0')}_${String(blockName)
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .replace(/_+/g, '_')
          .replace(/^_|_$/g, '')
          .substring(0, 30)}`;

        let entryPath = `${cleanFolder}/${String(i + 1).padStart(2, '0')}_${pdfRes.fileName}`;
        if (usedNames.has(entryPath)) {
          entryPath = `${cleanFolder}/${String(i + 1).padStart(2, '0')}_${cleanSId.slice(-4)}_${pdfRes.fileName}`;
        }
        usedNames.add(entryPath);

        zipFiles.push({ name: entryPath, data: pdfRes.data });
        setZipProgress({ current: i + 1, total: entries.length, label });

        // Ceder el hilo principal brevemente para mantener fluida la barra de progreso
        await new Promise(resolve => setTimeout(resolve, 0));
      }

      const zipBlob = createZipBlob(zipFiles);
      const dojoSlug = String(progressData?.dojoName || call?.dojoName || 'Dojo_ISKF')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '')
        .substring(0, 25);
      const labelSlug = String(label)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '')
        .substring(0, 30);

      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Certificados_ISKF_${dojoSlug}_${labelSlug}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 5000);

      setBatchSaveFeedback({
        type: 'success',
        title: `ZIP de Certificados Descargado (${zipFiles.length} PDFs)`,
        message: `Se empaquetaron ${zipFiles.length} boletas oficiales organizadas por tanda/bloque en un solo archivo ZIP.`
      });
    } catch (err) {
      console.error('Error generando ZIP de certificados:', err);
      setBatchSaveFeedback({
        type: 'error',
        title: 'Error al generar el ZIP de certificados',
        message: err?.message || 'Ocurrió un error al empaquetar las boletas PDF.'
      });
    } finally {
      setZipProgress(null);
      setIsExportingZip(false);
    }
  };

  // Exportación en 1 clic del Acta Oficial consolidada en formato CSV (compatible con Excel con acentos UTF-8 BOM)
  const handleExportOfficialActaCsv = ({ studentIds = null, label = 'Convocatoria' } = {}) => {
    const entries = getOrderedStudentsWithBlocks(studentIds);
    if (entries.length === 0) {
      setBatchSaveFeedback({
        type: 'warning',
        title: 'Sin datos para exportar',
        message: 'No hay aspirantes disponibles para exportar el acta CSV.'
      });
      return;
    }

    const consolidationsMap = progressData?.consolidationsByStudent || {};
    const escapeCsv = (val) => {
      const str = String(val ?? '').replace(/\r?\n/g, ' | ');
      if (/[",;\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
      return str;
    };

    const headers = [
      'Bloque',
      'Aspirante',
      'Grado Actual',
      'Grado Aspirado',
      'Kihon (%)',
      'Kata (%)',
      'Kumite (%)',
      'Examen Escrito',
      'Nota Minima (%)',
      'Promedio Final (%)',
      'Veredicto Oficial',
      'Observaciones Kihon',
      'Observaciones Kata',
      'Observaciones Kumite'
    ];

    const rows = entries.map(({ student: st, studentId: cleanSId, blockName }) => {
      const evalItems = buildEvalItemsForStudentId(cleanSId);
      const cons = consolidationsMap[cleanSId] || null;
      const p = buildCertificatePayloadForStudent(st, evalItems, cons);
      const writtenCell = typeof p.writtenScore === 'number' ? p.writtenScore : '-';

      return [
        blockName,
        p.studentName,
        p.currentRank,
        p.targetRank,
        p.kihonScore ?? '',
        p.kataScore ?? '',
        p.kumiteScore ?? '',
        writtenCell,
        p.minPassingScore,
        p.finalScore ?? '',
        p.verdictLabel || (p.isPassed ? 'Aprobado' : 'Reprobado'),
        p.kihonText || '',
        p.kataText || '',
        p.kumiteText || ''
      ].map(escapeCsv).join(',');
    });

    const csvContent = '\uFEFF' + [headers.map(escapeCsv).join(','), ...rows].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const dojoSlug = String(progressData?.dojoName || call?.dojoName || 'Dojo_ISKF')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .substring(0, 25);
    const labelSlug = String(label)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '')
      .substring(0, 25);

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Acta_Oficial_ISKF_${dojoSlug}_${labelSlug}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    setBatchSaveFeedback({
      type: 'success',
      title: `Acta Oficial CSV Exportada (${rows.length} aspirantes)`,
      message: 'Archivo CSV listo para abrir directamente en Excel o Google Sheets con tildes, notas mínimas y veredictos oficiales.'
    });
  };

  useEffect(() => {
    fetchProgress(false);

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchProgress(true);
      }
    };

    const handleStorageSync = (e) => {
      if (!callId) return;
      if (e.key === `iskf_tribunal_last_sync_${String(callId)}`) {
        fetchProgress(true);
      }
    };

    let channel = null;
    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('iskf-tribunal-sync');
        channel.onmessage = (event) => {
          const msg = event?.data;
          if (!msg || !callId || String(msg.callId) === String(callId)) {
            fetchProgress(true);
          }
        };
      } catch {
        channel = null;
      }
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', handleStorageSync);
    }

    // Sondeo en vivo directo a MongoDB cada 3 segundos para reflejar notas de todas las tablets en tatami
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchProgress(true);
      }
    }, 3000);

    return () => {
      clearInterval(interval);
      if (channel) {
        try { channel.close(); } catch { /* noop */ }
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', handleStorageSync);
      }
    };
  }, [fetchProgress, callId]);

  const [copiedPin, setCopiedPin] = useState(false);
  const [isRegeneratingPin, setIsRegeneratingPin] = useState(false);
  const [overridePin, setOverridePin] = useState('');

  const effectivePin = overridePin || progressData?.evaluatorPin || call?.evaluatorPin || '';

  const handleCopyPin = () => {
    if (!effectivePin) return;
    navigator.clipboard?.writeText(effectivePin);
    setCopiedPin(true);
    setTimeout(() => setCopiedPin(false), 2000);
  };

  const handleRegeneratePin = async () => {
    if (!callId || isRegeneratingPin) return;
    const ok = window.confirm(
      '¿Regenerar el PIN de mesa de 6 dígitos?\n\nLos sinodales deberán digitar el nuevo PIN para continuar guardando calificaciones.'
    );
    if (!ok) return;
    setIsRegeneratingPin(true);
    try {
      const res = await regenerateExamCallPin({ callId });
      if (res?.success && res.evaluatorPin) {
        setOverridePin(res.evaluatorPin);
        fetchProgress(true);
      }
    } catch (err) {
      console.error('Error al regenerar PIN:', err);
    } finally {
      setIsRegeneratingPin(false);
    }
  };

  const handleCopyLink = (token, evaluatorName = '') => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://iskf.cr';
    const link = `${origin}/evaluar/${call?.accessToken}/${token}`;
    const textToCopy = effectivePin
      ? `Mesa de Evaluación ISKF${evaluatorName ? ` — ${evaluatorName}` : ''}\nEnlace: ${link}\nPIN de Mesa: ${effectivePin}\n(Requiere iniciar sesión con tu cuenta Google autorizada)`
      : link;
    navigator.clipboard?.writeText(textToCopy);
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(null), 2500);
  };

  const isSenseiSession = Boolean(currentEvaluatorEmail || currentEvaluatorToken);

  const rawEvaluatorsProgress = useMemo(() => {
    return progressData?.progressByEvaluator || [];
  }, [progressData]);

  const schedules = useMemo(() => {
    return progressData?.schedules || call?.schedules || [];
  }, [progressData, call]);

  // El monitor siempre muestra a todos los evaluadores en tatami, tanto para admin como en sesión de Sensei
  const evaluatorsProgress = rawEvaluatorsProgress;

  // Karatecas evaluados en base de datos que no estén en un bloque específico de horario
  const allEvaluatedStudentIds = useMemo(() => {
    const ids = new Set();
    rawEvaluatorsProgress.forEach(p => {
      Object.keys(p.evaluationsByStudent || {}).forEach(sid => ids.add(String(sid).trim()));
    });
    return Array.from(ids);
  }, [rawEvaluatorsProgress]);

  const scheduledStudentIds = useMemo(() => {
    const ids = new Set();
    schedules.forEach(s => (s.studentIds || []).forEach(sid => ids.add(String(sid).trim())));
    return ids;
  }, [schedules]);

  const unscheduledEvaluatedIds = useMemo(() => {
    return allEvaluatedStudentIds.filter(id => !scheduledStudentIds.has(id));
  }, [allEvaluatedStudentIds, scheduledStudentIds]);

  const displayedSchedules = useMemo(() => {
    let list = [];
    if (selectedBloqueIndex === 'all') {
      list = [...schedules];
      if (unscheduledEvaluatedIds.length > 0) {
        list.push({
          id: 'bloque_adicionales_evaluados',
          blockName: 'Karatecas Evaluados en Convocatoria',
          startTime: '',
          endTime: '',
          day: 1,
          studentIds: unscheduledEvaluatedIds
        });
      }
    } else {
      const idx = Number(selectedBloqueIndex);
      list = schedules[idx] ? [schedules[idx]] : schedules;
    }
    return list;
  }, [schedules, selectedBloqueIndex, unscheduledEvaluatedIds]);

  return (
    <div className="space-y-4">
      {/* 1. BARRA SUPERIOR EJECUTIVA Y MINIMALISTA */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full overflow-hidden border border-indigo-200 bg-white shrink-0 flex items-center justify-center">
              <img
                src={progressData?.dojoLogo || call?.dojoLogo || '/images/dojos/default_logo.jpg'}
                alt="Logo Dojo"
                className="w-full h-full object-contain p-0.5"
                onError={(e) => {
                  e.currentTarget.onerror = null;
                  e.currentTarget.src = '/images/iskf-logo.png';
                }}
              />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm sm:text-base font-black text-gray-900">
                  Monitor del Tribunal — {progressData?.dojoName || call?.dojoName || 'Dojo ISKF'}
                </h3>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  En Vivo
                </span>
              </div>
              <p className="text-xs text-gray-500 mt-0.5">
                {rawEvaluatorsProgress.length} Senseis evaluadores en tatami
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {dexiePendingLocalCount > 0 && (
              <button
                type="button"
                onClick={() => fetchProgress(false)}
                className="px-2.5 py-1 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 text-[11px] font-black flex items-center gap-1 cursor-pointer"
                title="Hay calificaciones locales en Dexie en este dispositivo pendientes de subir a MongoDB. Clic para sincronizar ahora."
              >
                <Database className="w-3.5 h-3.5 text-amber-700" />
                <span>Subir {dexiePendingLocalCount} de Dexie</span>
              </button>
            )}
            {lastRefreshedAt && (
              <span suppressHydrationWarning className="text-[11px] text-gray-400 font-mono hidden sm:inline">
                {formatCostaRicaTime(lastRefreshedAt)}
              </span>
            )}
            <button
              type="button"
              onClick={() => fetchProgress(false)}
              disabled={isRefreshing || isLoading}
              className="p-2 text-gray-500 hover:text-[#2D2E83] hover:bg-gray-100 rounded-xl transition-all cursor-pointer border border-gray-200"
              title="Refrescar datos en vivo"
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-[#2D2E83]' : ''}`} />
            </button>
            {onEditTribunal && !isSenseiSession && (
              <button
                type="button"
                onClick={onEditTribunal}
                className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-[#2D2E83] border border-indigo-200 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Users className="w-3.5 h-3.5" />
                <span>Configurar Tribunal</span>
              </button>
            )}
          </div>
        </div>

        {/* Sinodales, PIN de Mesa y Enlaces Privados (Compacto) */}
        {!isSenseiSession && rawEvaluatorsProgress.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-100">
            {effectivePin && (
              <div className="inline-flex items-center gap-1.5 bg-amber-50 border border-amber-300 px-2.5 py-1 rounded-lg text-xs">
                <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                <span className="font-bold text-amber-800">PIN Mesa:</span>
                <span className="font-mono font-black tracking-widest text-amber-950 select-all">
                  {effectivePin}
                </span>
                <button
                  type="button"
                  onClick={handleCopyPin}
                  className="text-amber-700 hover:text-amber-950 p-0.5 cursor-pointer"
                  title="Copiar PIN de mesa"
                >
                  {copiedPin ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={handleRegeneratePin}
                  disabled={isRegeneratingPin}
                  className="text-amber-700 hover:text-rose-700 p-0.5 cursor-pointer disabled:opacity-40"
                  title="Regenerar PIN de mesa (invalida sesiones anteriores)"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRegeneratingPin ? 'animate-spin' : ''}`} />
                </button>
              </div>
            )}
            <span className="text-[11px] font-bold text-gray-500">Sinodales:</span>
            {rawEvaluatorsProgress.map((item, idx) => {
              const ev = item.evaluator;
              const isCopied = copiedToken === ev.token;
              return (
                <div key={idx} className="inline-flex items-center gap-1.5 bg-gray-50 border border-gray-200 px-2 py-1 rounded-lg text-xs">
                  <span className="font-bold text-gray-800">🥋 {ev.name}</span>
                  <button
                    type="button"
                    onClick={() => handleCopyLink(ev.token, ev.name)}
                    className="text-gray-400 hover:text-[#2D2E83] p-0.5 cursor-pointer"
                    title="Copiar enlace + PIN de mesa para el sinodal"
                  >
                    {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                  <a
                    href={`/evaluar/${call?.accessToken}/${ev.token}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-gray-400 hover:text-[#2D2E83] p-0.5"
                    title="Abrir mesa de evaluación"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 1.5 PANEL DE SINCRONIZACIÓN EN VIVO POR SENSEI + ALERTAS + GRABADO OFICIAL DE PROMEDIOS */}
      {rawEvaluatorsProgress.length > 0 && (() => {
        const totalEvs = rawEvaluatorsProgress.length;
        const syncedEvsCount = rawEvaluatorsProgress.filter(p => p.isFullySynced).length;
        const allEvsSynced = totalEvs > 0 && syncedEvsCount === totalEvs;
        const totalAsp = progressData?.tribunalSyncSummary?.totalAspirants || progressData?.totalAspirants || 0;
        const savedConsCount = progressData?.tribunalSyncSummary?.savedConsolidationsCount
          ?? Object.keys(progressData?.consolidationsByStudent || {}).length;
        const allPersisted = totalAsp > 0 && savedConsCount >= totalAsp;

        return (
          <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-2xs space-y-3">
            {/* Alertas en vivo cuando un Sensei completa el 100% */}
            {liveSyncAlerts.length > 0 && (
              <div className="space-y-1.5">
                {liveSyncAlerts.map(alert => (
                  <div
                    key={alert.id}
                    className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-950 text-xs animate-in fade-in slide-in-from-top-1 duration-200"
                  >
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <div>
                        <span className="font-black">{alert.title}</span>
                        <span className="text-emerald-800 ml-1.5 hidden sm:inline">— {alert.desc}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLiveSyncAlerts(prev => prev.filter(a => a.id !== alert.id))}
                      className="p-0.5 text-emerald-700 hover:text-emerald-950 cursor-pointer"
                      title="Cerrar alerta"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Banner Global de Estado del Tribunal + Botón Oficial de Cálculo y Grabado */}
            <div className={`rounded-xl border p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${allEvsSynced
              ? 'bg-emerald-50/90 border-emerald-300'
              : 'bg-amber-50/70 border-amber-200'
              }`}>
              <div className="flex items-start gap-2.5">
                <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${allEvsSynced
                  ? 'bg-emerald-100 border-emerald-300 text-emerald-700'
                  : 'bg-amber-100 border-amber-300 text-amber-700'
                  }`}>
                  {allEvsSynced ? <CheckCircle2 className="w-5 h-5" /> : <Database className="w-5 h-5" />}
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className={`text-xs sm:text-sm font-black ${allEvsSynced ? 'text-emerald-950' : 'text-amber-950'}`}>
                      {allEvsSynced
                        ? 'Tribunal 100% Sincronizado en Base de Datos'
                        : `Sincronización en Progreso (${syncedEvsCount} de ${totalEvs} Senseis al 100% en BD)`}
                    </h4>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black font-mono border ${allPersisted
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      : 'bg-white text-gray-700 border-gray-300'
                      }`}>
                      {savedConsCount}/{totalAsp} promedios grabados en BD
                    </span>
                    {isAdmin && (() => {
                      const pendingAi = progressData?.tribunalSyncSummary?.pendingAiCount ?? 0;
                      const syncedAi = progressData?.tribunalSyncSummary?.syncedAiCount ?? 0;
                      if (pendingAi === 0 && syncedAi === 0) return null;
                      return (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${pendingAi > 0
                            ? 'bg-indigo-100 text-indigo-900 border-indigo-300'
                            : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                            }`}
                          title="Estado de síntesis IA respecto a notas y estrellas actuales en MongoDB"
                        >
                          {pendingAi > 0 ? `✨ ${pendingAi} pendiente${pendingAi === 1 ? '' : 's'} IA` : `✓ IA al día (${syncedAi})`}
                        </span>
                      );
                    })()}
                  </div>
                  <p className={`text-xs mt-0.5 ${allEvsSynced ? 'text-emerald-800' : 'text-amber-800'}`}>
                    {allEvsSynced
                      ? 'Todas las calificaciones de cada Sensei están confirmadas en MongoDB. Presiona el botón para calcular y grabar oficialmente los promedios colegiados.'
                      : 'Las notas aparecen abajo por cada Sensei conforme se graban en MongoDB. Cuando todos lleguen al 100%, calcula y graba los promedios oficiales.'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => handleBatchSynthesizeComments({ studentIds: null, label: 'toda la convocatoria' })}
                    disabled={isBatchSynthesizingAi || isBatchSavingAverages || isExportingZip}
                    className="px-3.5 py-2.5 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm shrink-0 active:scale-[0.98] disabled:opacity-60 bg-indigo-600 hover:bg-indigo-700 text-white"
                    title="Solo Administrador • Sintetiza por micro-lotes con Gemini IA comentarios escritos y criterios por estrellas; si un aspirante no tiene cambios nuevos, lo deja igual"
                  >
                    {isBatchSynthesizingAi ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>
                          {batchAiProgress
                            ? `IA ${batchAiProgress.processed}/${batchAiProgress.total}...`
                            : 'Resumiendo IA...'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        <span>Resumir Comentarios IA</span>
                      </>
                    )}
                  </button>
                )}

                {!isSenseiSession && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleDownloadBulkCertificatesZip({ studentIds: null, label: 'Convocatoria_Completa' })}
                      disabled={isExportingZip || isBatchSynthesizingAi}
                      className="px-3 py-2.5 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm shrink-0 active:scale-[0.98] disabled:opacity-60 bg-rose-600 hover:bg-rose-700 text-white"
                      title="Descargar todas las boletas oficiales PDF organizadas por bloque en un solo archivo ZIP"
                    >
                      {isExportingZip ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>{zipProgress ? `ZIP ${zipProgress.current}/${zipProgress.total}` : 'Generando ZIP...'}</span>
                        </>
                      ) : (
                        <>
                          <Download className="w-4 h-4" />
                          <span>Certificados ZIP</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleExportOfficialActaCsv({ studentIds: null, label: 'Convocatoria_Completa' })}
                      disabled={isExportingZip}
                      className="px-3 py-2.5 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm shrink-0 active:scale-[0.98] disabled:opacity-60 bg-white hover:bg-gray-50 text-gray-800 border border-gray-300"
                      title="Exportar sábana oficial en formato CSV lista para abrir en Excel"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                      <span>Acta CSV</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleBatchConsolidateAverages({ allowPartial: false })}
                      disabled={isBatchSavingAverages || isBatchSynthesizingAi}
                      className={`px-4 py-2.5 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm shrink-0 active:scale-[0.98] disabled:opacity-60 ${allEvsSynced
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-[#2D2E83] hover:bg-[#222368] text-white'
                        }`}
                    >
                      {isBatchSavingAverages ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Calculando y Grabando en BD...</span>
                        </>
                      ) : (
                        <>
                          <Save className="w-4 h-4" />
                          <span>
                            {allEvsSynced
                              ? 'Calcular y Grabar Promedios Oficiales en BD'
                              : 'Calcular y Grabar Promedios en BD'}
                          </span>
                        </>
                      )}
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Barra de progreso en vivo para síntesis masiva IA (anti-timeout en micro-lotes) */}
            {batchAiProgress && (
              <div className="px-3.5 py-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-950 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2 font-bold">
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
                    <span>Resumiendo comentarios con Gemini IA ({batchAiProgress.label})...</span>
                  </span>
                  <span className="font-mono text-[11px]">
                    {batchAiProgress.processed}/{batchAiProgress.total} ({Math.round((batchAiProgress.processed / Math.max(1, batchAiProgress.total)) * 100)}%)
                  </span>
                </div>
                <div className="w-full h-2 bg-indigo-200/70 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-indigo-600 transition-all duration-300 rounded-full"
                    style={{ width: `${Math.round((batchAiProgress.processed / Math.max(1, batchAiProgress.total)) * 100)}%` }}
                  />
                </div>
                <div className="text-[11px] text-indigo-800 flex items-center gap-3 flex-wrap">
                  <span>✨ Actualizados: <strong>{batchAiProgress.updated}</strong></span>
                  <span>✓ Sin cambios (omitidos): <strong>{batchAiProgress.skipped}</strong></span>
                  {batchAiProgress.failed > 0 && <span className="text-rose-700">⚠ Errores: <strong>{batchAiProgress.failed}</strong></span>}
                </div>
              </div>
            )}

            {/* Barra de progreso en vivo para empaquetado masivo de certificados PDF en ZIP */}
            {zipProgress && (
              <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-950 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2 font-bold">
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-600" />
                    <span>Generando certificados PDF y empaquetando ZIP...</span>
                  </span>
                  <span className="font-mono text-[11px]">
                    {zipProgress.current}/{zipProgress.total} ({Math.round((zipProgress.current / Math.max(1, zipProgress.total)) * 100)}%)
                  </span>
                </div>
                <div className="w-full h-2 bg-rose-200/70 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-rose-600 transition-all duration-200 rounded-full"
                    style={{ width: `${Math.round((zipProgress.current / Math.max(1, zipProgress.total)) * 100)}%` }}
                  />
                </div>
              </div>
            )}

            {/* Confirmación irrefutable del grabado oficial en MongoDB */}
            {batchSaveFeedback && (
              <div className={`px-3.5 py-2.5 rounded-xl border text-xs flex items-start justify-between gap-2 ${batchSaveFeedback.type === 'success'
                ? 'bg-emerald-600 text-white border-emerald-500 shadow-md'
                : batchSaveFeedback.type === 'warning'
                  ? 'bg-amber-50 text-amber-950 border-amber-300'
                  : 'bg-rose-50 text-rose-900 border-rose-300'
                }`}>
                <div className="flex items-start gap-2">
                  {batchSaveFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-200 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-black">{batchSaveFeedback.title}</div>
                    <div className={`text-[11px] mt-0.5 ${batchSaveFeedback.type === 'success' ? 'text-emerald-100' : ''}`}>
                      {batchSaveFeedback.message}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setBatchSaveFeedback(null)}
                  className="p-0.5 opacity-80 hover:opacity-100 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Tarjetas de Estado de Sincronización Directa por Cada Sensei */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2.5">
              {rawEvaluatorsProgress.map((item, idx) => {
                const total = item.totalToEvaluate || totalAsp || 0;
                const evaluated = item.evaluatedCount || 0;
                const allPhases = item.allPhasesSyncedCount || 0;
                const pct = total > 0 ? Math.min(100, Math.round((allPhases / total) * 100)) : 0;
                const isDone = Boolean(item.isFullySynced);
                const hasStarted = evaluated > 0;
                const lastTime = item.lastEvaluatedAt
                  ? formatCostaRicaTime(item.lastEvaluatedAt)
                  : null;

                return (
                  <div
                    key={item.evaluator?.email || idx}
                    className={`rounded-xl border p-3 space-y-2 transition-all ${isDone
                      ? 'bg-emerald-50/70 border-emerald-300'
                      : hasStarted
                        ? 'bg-blue-50/40 border-blue-200'
                        : 'bg-gray-50 border-gray-200'
                      }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-black text-gray-900 truncate">
                          🥋 {item.evaluator?.name}
                        </div>
                        <div className="text-[10px] text-gray-500 truncate">
                          {item.evaluator?.role || 'Sinodal'}
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-[9.5px] font-black uppercase shrink-0 border ${isDone
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : hasStarted
                          ? 'bg-blue-100 text-blue-800 border-blue-200'
                          : 'bg-gray-100 text-gray-500 border-gray-200'
                        }`}>
                        {isDone ? '✓ 100% BD' : hasStarted ? `${pct}% BD` : 'Esperando'}
                      </span>
                    </div>

                    <div className="w-full h-1.5 bg-gray-200 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${isDone ? 'bg-emerald-500' : 'bg-[#2D2E83]'
                          }`}
                        style={{ width: `${Math.max(hasStarted ? 8 : 0, pct)}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[10px] font-mono text-gray-600">
                      <span>K:{item.kihonSyncedCount || 0}/{total}</span>
                      <span>Ka:{item.kataSyncedCount || 0}/{total}</span>
                      <span>Ku:{item.kumiteSyncedCount || 0}/{total}</span>
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-gray-500 pt-0.5 border-t border-gray-200/60">
                      <span className="font-semibold">
                        {allPhases}/{total} completos
                      </span>
                      {lastTime ? (
                        <span suppressHydrationWarning className="inline-flex items-center gap-0.5 font-mono text-gray-500" title="Última nota recibida en MongoDB">
                          <Clock className="w-2.5 h-2.5" />
                          {lastTime}
                        </span>
                      ) : (
                        <span className="text-gray-400">Sin datos</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* 2. PESTAÑAS DE BLOQUES DE HORARIO */}
      <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-2xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-gray-100">
          <div className="flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-[#2D2E83]" />
            <h4 className="text-xs sm:text-sm font-black text-gray-900">
              Avance por Bloques de Tatami
            </h4>
          </div>

          {schedules.length > 1 && (
            <div className="flex items-center gap-1 overflow-x-auto pb-1 custom-scrollbar">
              <button
                type="button"
                onClick={() => setSelectedBloqueIndex('all')}
                className={`px-3 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer ${selectedBloqueIndex === 'all'
                  ? 'bg-[#2D2E83] text-white shadow-2xs'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
              >
                Todos ({schedules.length})
              </button>
              {schedules.map((sch, sIdx) => (
                <button
                  key={sch.id || sIdx}
                  type="button"
                  onClick={() => setSelectedBloqueIndex(sIdx)}
                  className={`px-3 py-1 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${selectedBloqueIndex === sIdx
                    ? 'bg-[#2D2E83] text-white shadow-2xs'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                >
                  {sch.blockName || `Bloque ${sIdx + 1}`} ({sch.studentIds?.length || 0})
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 3. TABLAS MINIMALISTAS POR BLOQUE */}
        {displayedSchedules.length === 0 ? (
          <div className="py-6 text-center text-xs text-gray-400 font-medium">
            No hay bloques de tatami configurados.
          </div>
        ) : (
          <div className="space-y-4">
            {displayedSchedules.map((bloque, tIdx) => {
              const studentIds = bloque.studentIds || [];
              const bloqueStudentsList = studentIds
                .map(id => {
                  const sId = String(id).trim();
                  const fromProps = (students || []).find(s => String(s._id || s.id).trim() === sId);
                  const fromAspirants = (progressData?.aspirants || []).find(a => String(a.studentId || a._id || a.id).trim() === sId)
                    || (call?.aspirants || []).find(a => String(a.studentId || a._id || a.id).trim() === sId);
                  const fromCons = progressData?.consolidationsByStudent?.[sId];
                  const fromEvals = rawEvaluatorsProgress.flatMap(p => Object.values(p.evaluationsByStudent || {})).find(e => String(e.studentId || e._id || '').trim() === sId);

                  const currentRank = fromAspirants?.currentRank || fromProps?.currentRank || fromEvals?.studentRank || '10° Kyu (Cinta Blanca)';
                  const targetRank = fromCons?.promotedRank
                    || fromAspirants?.targetRank
                    || fromProps?.targetRank
                    || fromEvals?.targetRank
                    || currentRank
                    || '9° Kyu (Cinta Amarilla)';

                  return {
                    ...(fromProps || {}),
                    _id: sId,
                    id: sId,
                    name: fromProps?.name || fromAspirants?.studentName || fromEvals?.studentName || `Karateca (${sId.slice(-4)})`,
                    currentRank,
                    targetRank
                  };
                })
                .filter(Boolean);

              return (
                <div key={bloque.id || tIdx} className="border border-gray-200 rounded-xl overflow-hidden shadow-2xs">
                  {/* Encabezado del Bloque */}
                  <div className="bg-gray-50 px-3.5 py-2.5 flex items-center justify-between border-b border-gray-200">
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-md bg-indigo-100 text-[#2D2E83] font-black text-xs flex items-center justify-center">
                        #{tIdx + 1}
                      </span>
                      <span className="text-xs font-black text-gray-900">
                        {bloque.blockName || `Bloque ${tIdx + 1}`}
                      </span>
                      <span className="text-[11px] text-gray-500 font-mono">
                        {bloque.startTime ? `(${bloque.startTime} - ${bloque.endTime})` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      {isAdmin && bloqueStudentsList.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleBatchSynthesizeComments({
                            studentIds: bloqueStudentsList.map(s => String(s._id || s.id)),
                            label: bloque.blockName || `Bloque ${tIdx + 1}`
                          })}
                          disabled={isBatchSynthesizingAi || isBatchSavingAverages || isExportingZip}
                          className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-black transition-all flex items-center gap-1 cursor-pointer shadow-2xs disabled:opacity-50"
                          title="Solo Administrador • Resumir con Gemini IA solo los aspirantes de este bloque que tengan comentarios o estrellas nuevas"
                        >
                          {isBatchSynthesizingAi ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                          <span>Resumir Bloque IA</span>
                        </button>
                      )}
                      {!isSenseiSession && bloqueStudentsList.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleDownloadBulkCertificatesZip({
                              studentIds: bloqueStudentsList.map(s => String(s._id || s.id)),
                              label: bloque.blockName || `Bloque_${tIdx + 1}`
                            })}
                            disabled={isExportingZip || isBatchSynthesizingAi}
                            className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-black transition-all flex items-center gap-1 cursor-pointer shadow-2xs disabled:opacity-50"
                            title="Descargar todos los certificados PDF de este bloque en un ZIP"
                          >
                            {isExportingZip ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
                            <span>ZIP</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleBatchConsolidateAverages({
                              studentIds: bloqueStudentsList.map(s => String(s._id || s.id)),
                              allowPartial: false
                            })}
                            disabled={isBatchSavingAverages}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black transition-all flex items-center gap-1 cursor-pointer shadow-2xs disabled:opacity-50"
                            title="Calcular promedios colegiados y grabar este bloque en MongoDB"
                          >
                            {isBatchSavingAverages ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                            <span>Grabar Bloque en BD</span>
                          </button>
                        </>
                      )}
                      <span className="text-[11px] font-bold text-gray-600 bg-white border border-gray-200 px-2 py-0.5 rounded-md">
                        {bloqueStudentsList.length} karatecas
                      </span>
                    </div>
                  </div>

                  {/* Tabla Minimalista del Bloque */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-gray-200 bg-white text-[10px] font-black text-gray-500 uppercase tracking-wider">
                          <th className="py-2.5 px-3">Karateca (Clic para desglose)</th>
                          <th className="py-2.5 px-3">Grado</th>
                          {evaluatorsProgress.map((item, evIdx) => {
                            const evCount = Object.keys(item.evaluationsByStudent || {}).length;
                            return (
                              <th key={evIdx} className="py-2.5 px-3 text-center">
                                <div className="font-bold text-gray-900 normal-case text-xs">
                                  🥋 {item.evaluator.name}
                                </div>
                                <div className="text-[10px] text-indigo-600 font-mono font-semibold normal-case">
                                  {evCount > 0 ? `${evCount} evaluados` : '0 evaluados'}
                                </div>
                              </th>
                            );
                          })}
                          <th className="py-2.5 px-3 text-center">Promedio Colegiado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 bg-white">
                        {bloqueStudentsList.length === 0 ? (
                          <tr>
                            <td colSpan={evaluatorsProgress.length + 3} className="py-4 text-center text-xs text-gray-400">
                              No hay karatecas matriculados en este bloque.
                            </td>
                          </tr>
                        ) : (
                          bloqueStudentsList.map((st, sIdx) => {
                            const sId = String(st._id || st.id);
                            const cleanSId = sId.trim();
                            const isExpanded = expandedStudentId === cleanSId;
                            const cons = progressData?.consolidationsByStudent?.[cleanSId] || null;

                            // Promedio colegiado de fases
                            const stKihonVals = evaluatorsProgress
                              .map(item => {
                                const rec = item.evaluationsByStudent?.[cleanSId] || Object.values(item.evaluationsByStudent || {}).find(e => String(e.studentId || e._id || '').trim() === cleanSId);
                                return getPhaseAvgFromEvalRecord(rec, 'kihon');
                              })
                              .filter(v => typeof v === 'number');

                            const stKataVals = evaluatorsProgress
                              .map(item => {
                                const rec = item.evaluationsByStudent?.[cleanSId] || Object.values(item.evaluationsByStudent || {}).find(e => String(e.studentId || e._id || '').trim() === cleanSId);
                                return getPhaseAvgFromEvalRecord(rec, 'kata');
                              })
                              .filter(v => typeof v === 'number');

                            const stKumiteVals = evaluatorsProgress
                              .map(item => {
                                const rec = item.evaluationsByStudent?.[cleanSId] || Object.values(item.evaluationsByStudent || {}).find(e => String(e.studentId || e._id || '').trim() === cleanSId);
                                return getPhaseAvgFromEvalRecord(rec, 'kumite');
                              })
                              .filter(v => typeof v === 'number');

                            const stKihonAvg = stKihonVals.length ? Math.round(stKihonVals.reduce((a, b) => a + b, 0) / stKihonVals.length) : null;
                            const stKataAvg = stKataVals.length ? Math.round(stKataVals.reduce((a, b) => a + b, 0) / stKataVals.length) : null;
                            const stKumiteAvg = stKumiteVals.length ? Math.round(stKumiteVals.reduce((a, b) => a + b, 0) / stKumiteVals.length) : null;

                            const activePhaseAvgs = [stKihonAvg, stKataAvg, stKumiteAvg].filter(v => v !== null);
                            const colegiadoAvg = activePhaseAvgs.length > 0
                              ? Math.round(activePhaseAvgs.reduce((a, b) => a + b, 0) / activePhaseAvgs.length)
                              : (() => {
                                const grades = evaluatorsProgress
                                  .map(item => {
                                    const rec = item.evaluationsByStudent?.[cleanSId] || Object.values(item.evaluationsByStudent || {}).find(e => String(e.studentId || e._id || '').trim() === cleanSId);
                                    return rec?.percentage;
                                  })
                                  .filter(p => typeof p === 'number' && p > 0);
                                return grades.length > 0 ? Math.round(grades.reduce((a, b) => a + b, 0) / grades.length) : null;
                              })();

                            const stMinScore = getMinPassingScore(st?.targetRank || st?.currentRank, gradeConfig);
                            const stWritten = typeof cons?.writtenScore === 'number' && Number.isFinite(cons.writtenScore) ? cons.writtenScore : null;
                            const stPhaseKihon = typeof cons?.phaseScores?.kihon === 'number' && cons.phaseScores.kihon > 0 ? cons.phaseScores.kihon : stKihonAvg;
                            const stPhaseKata = typeof cons?.phaseScores?.kata === 'number' && cons.phaseScores.kata > 0 ? cons.phaseScores.kata : stKataAvg;
                            const stPhaseKumite = typeof cons?.phaseScores?.kumite === 'number' && cons.phaseScores.kumite > 0 ? cons.phaseScores.kumite : stKumiteAvg;
                            const fallbackWithWritten = (() => {
                              const vals = [stPhaseKihon, stPhaseKata, stPhaseKumite].filter(v => typeof v === 'number' && v > 0);
                              if (stWritten !== null) vals.push(stWritten);
                              return vals.length > 0 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : colegiadoAvg;
                            })();
                            const finalVal = (typeof cons?.finalGrade === 'number' && cons.finalGrade > 0) ? cons.finalGrade : fallbackWithWritten;
                            const stVerdict = evaluateTechnicalExamVerdict({
                              kihonScore: stPhaseKihon,
                              kataScore: stPhaseKata,
                              kumiteScore: stPhaseKumite,
                              writtenScore: stWritten,
                              finalScore: finalVal,
                              targetRank: st?.targetRank || st?.currentRank,
                              minPassingScore: stMinScore
                            });

                            return (
                              <React.Fragment key={cleanSId}>
                                <tr
                                  onClick={() => setExpandedStudentId(prev => prev === cleanSId ? null : cleanSId)}
                                  className={`transition-colors cursor-pointer ${isExpanded ? 'bg-indigo-50/60 border-b border-indigo-200' : 'hover:bg-gray-50/80'
                                    }`}
                                >
                                  {/* Nombre y toggle */}
                                  <td className="py-2.5 px-3 font-bold text-gray-900">
                                    <div className="flex items-center gap-2">
                                      <button type="button" className="p-0.5 text-gray-400">
                                        {isExpanded ? <ChevronDown className="w-4 h-4 text-[#2D2E83]" /> : <ChevronRight className="w-4 h-4" />}
                                      </button>
                                      <div>
                                        <div className="flex items-center gap-1.5">
                                          <span className="font-mono text-gray-400 text-[10px]">#{sIdx + 1}</span>
                                          <span className="font-bold text-gray-900">{st.name}</span>
                                        </div>
                                        <div className="text-[10px] text-indigo-600 font-medium">
                                          {isExpanded ? '▲ Ocultar desglose' : '▼ Clic para ver notas por Sensei y PDF'}
                                        </div>
                                      </div>
                                    </div>
                                  </td>

                                  {/* Grado actual */}
                                  <td className="py-2.5 px-3 text-gray-600 font-medium">
                                    {st.currentRank}
                                  </td>

                                  {/* Calificaciones por cada Sensei (Desglose por Fase) */}
                                  {evaluatorsProgress.map((item, evIdx) => {
                                    const evRecord = item.evaluationsByStudent?.[cleanSId]
                                      || Object.values(item.evaluationsByStudent || {}).find(e => String(e.studentId || e._id || '').trim() === cleanSId);
                                    const kScore = getPhaseAvgFromEvalRecord(evRecord, 'kihon');
                                    const kaScore = getPhaseAvgFromEvalRecord(evRecord, 'kata');
                                    const kuScore = getPhaseAvgFromEvalRecord(evRecord, 'kumite');

                                    const isRated = Boolean(
                                      evRecord && (
                                        (typeof evRecord.percentage === 'number' && evRecord.percentage > 0) ||
                                        (evRecord.scoresCount && evRecord.scoresCount > 0) ||
                                        (kScore !== null || kaScore !== null || kuScore !== null)
                                      )
                                    );

                                    const senseiTotal = typeof evRecord?.percentage === 'number' && evRecord.percentage > 0
                                      ? evRecord.percentage
                                      : (() => {
                                        const phases = [kScore, kaScore, kuScore].filter(v => typeof v === 'number');
                                        return phases.length > 0 ? Math.round(phases.reduce((a, b) => a + b, 0) / phases.length) : null;
                                      })();

                                    const senseiVerdictRow = evaluateTechnicalExamVerdict({
                                      kihonScore: kScore,
                                      kataScore: kaScore,
                                      kumiteScore: kuScore,
                                      finalScore: senseiTotal,
                                      targetRank: st?.targetRank || st?.currentRank,
                                      minPassingScore: stMinScore
                                    });

                                    return (
                                      <td key={evIdx} className="py-2.5 px-3 text-center">
                                        {isRated && senseiTotal !== null ? (
                                          <div className="inline-flex flex-col items-center gap-0.5">
                                            <span className={`px-2 py-0.5 rounded-md text-xs font-mono font-black border ${senseiVerdictRow.status === 'aprobado'
                                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                              : senseiVerdictRow.status === 'aplazado'
                                                ? 'bg-amber-50 text-amber-800 border-amber-300'
                                                : 'bg-rose-50 text-rose-800 border-rose-300'
                                              }`}>
                                              {senseiTotal}%
                                            </span>
                                            <div className="flex items-center gap-1 text-[9px] font-mono text-gray-500">
                                              <span title={senseiVerdictRow.kihonFailed ? `Kihon bajo mínima (${stMinScore}%)` : 'Kihon'} className={kScore !== null ? (senseiVerdictRow.kihonFailed ? 'font-black text-rose-700 bg-rose-100 border border-rose-300 px-1 rounded' : 'font-bold text-blue-700') : 'text-gray-300'}>
                                                K:{kScore !== null ? `${kScore}%` : '—'}
                                              </span>
                                              <span className="text-gray-300">•</span>
                                              <span title={senseiVerdictRow.kataFailed ? `Kata bajo mínima (${stMinScore}%)` : 'Kata'} className={kaScore !== null ? (senseiVerdictRow.kataFailed ? 'font-black text-rose-700 bg-rose-100 border border-rose-300 px-1 rounded' : 'font-bold text-purple-700') : 'text-gray-300'}>
                                                Ka:{kaScore !== null ? `${kaScore}%` : '—'}
                                              </span>
                                              <span className="text-gray-300">•</span>
                                              <span title={senseiVerdictRow.kumiteFailed ? `Kumite bajo mínima (${stMinScore}%)` : 'Kumite'} className={kuScore !== null ? (senseiVerdictRow.kumiteFailed ? 'font-black text-rose-700 bg-rose-100 border border-rose-300 px-1 rounded' : 'font-bold text-amber-700') : 'text-gray-300'}>
                                                Ku:{kuScore !== null ? `${kuScore}%` : '—'}
                                              </span>
                                            </div>
                                          </div>
                                        ) : (
                                          <span className="text-[11px] text-gray-300 font-mono">—</span>
                                        )}
                                      </td>
                                    );
                                  })}

                                  {/* Promedio Colegiado y Dictamen */}
                                  <td className="py-2.5 px-3 text-center font-bold font-mono">
                                    {(() => {
                                      const totalEvsForRow = evaluatorsProgress.length;
                                      const ratedEvsForRow = evaluatorsProgress.filter(item => {
                                        const rec = item.evaluationsByStudent?.[cleanSId] || Object.values(item.evaluationsByStudent || {}).find(e => String(e.studentId || e._id || '').trim() === cleanSId);
                                        if (!rec) return false;
                                        const k = getPhaseAvgFromEvalRecord(rec, 'kihon');
                                        const ka = getPhaseAvgFromEvalRecord(rec, 'kata');
                                        const ku = getPhaseAvgFromEvalRecord(rec, 'kumite');
                                        return (typeof rec.percentage === 'number' && rec.percentage > 0) || k !== null || ka !== null || ku !== null;
                                      }).length;
                                      const isAllSenseisForStudent = totalEvsForRow > 0 && ratedEvsForRow >= totalEvsForRow;
                                      const isPersistedInDb = Boolean(cons?.consolidatedAt || cons?.id);

                                      if (finalVal === null) {
                                        return <span className="text-gray-300 font-mono text-xs">—</span>;
                                      }

                                      return (
                                        <div className="inline-flex flex-col items-center gap-0.5">
                                          <span className={`px-2.5 py-0.5 rounded-md text-xs font-black border ${stVerdict.status === 'aprobado'
                                            ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                            : stVerdict.status === 'aplazado'
                                              ? 'bg-amber-100 text-amber-900 border-amber-300'
                                              : 'bg-rose-100 text-rose-900 border-rose-300'
                                            }`}>
                                            {finalVal}% {stVerdict.status === 'aprobado' ? '✓' : stVerdict.status === 'aplazado' ? 'Aplazado' : '✗'}
                                          </span>
                                          <div className="flex items-center gap-1 text-[9px] font-mono text-gray-500">
                                            <span title={stVerdict.kihonFailed ? `Kihon Colegiado bajo mínima (${stMinScore}%)` : 'Kihon Colegiado'} className={stPhaseKihon !== null ? (stVerdict.kihonFailed ? 'font-black text-rose-700 bg-rose-100 border border-rose-300 px-1 rounded' : 'font-bold text-blue-700') : 'text-gray-300'}>
                                              K:{stPhaseKihon !== null ? `${stPhaseKihon}%` : '—'}
                                            </span>
                                            <span className="text-gray-300">•</span>
                                            <span title={stVerdict.kataFailed ? `Kata Colegiado bajo mínima (${stMinScore}%)` : 'Kata Colegiado'} className={stPhaseKata !== null ? (stVerdict.kataFailed ? 'font-black text-rose-700 bg-rose-100 border border-rose-300 px-1 rounded' : 'font-bold text-purple-700') : 'text-gray-300'}>
                                              Ka:{stPhaseKata !== null ? `${stPhaseKata}%` : '—'}
                                            </span>
                                            <span className="text-gray-300">•</span>
                                            <span title={stVerdict.kumiteFailed ? `Kumite Colegiado bajo mínima (${stMinScore}%)` : 'Kumite Colegiado'} className={stPhaseKumite !== null ? (stVerdict.kumiteFailed ? 'font-black text-rose-700 bg-rose-100 border border-rose-300 px-1 rounded' : 'font-bold text-amber-700') : 'text-gray-300'}>
                                              Ku:{stPhaseKumite !== null ? `${stPhaseKumite}%` : '—'}
                                            </span>
                                            {stWritten !== null && (
                                              <>
                                                <span className="text-gray-300">•</span>
                                                <span title={stVerdict.writtenFailed ? `Examen Escrito bajo mínima (${stMinScore}%)` : 'Examen Escrito'} className={stVerdict.writtenFailed ? 'font-black text-rose-700 bg-rose-100 border border-rose-300 px-1 rounded' : 'font-bold text-indigo-700'}>
                                                  E:{stWritten}%
                                                </span>
                                              </>
                                            )}
                                          </div>
                                          <div className="flex items-center gap-1 flex-wrap justify-center mt-0.5">
                                            <span
                                              className={`text-[8.5px] font-sans font-bold px-1.5 py-0.2 rounded border ${isAllSenseisForStudent
                                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                : 'bg-amber-50 text-amber-800 border-amber-200'
                                                }`}
                                              title={`${ratedEvsForRow} de ${totalEvsForRow} Senseis con nota en MongoDB`}
                                            >
                                              {isAllSenseisForStudent ? `${ratedEvsForRow}/${totalEvsForRow} Senseis ✓` : `Parcial ${ratedEvsForRow}/${totalEvsForRow}`}
                                            </span>
                                            <span
                                              className={`text-[8.5px] font-sans font-black px-1.5 py-0.2 rounded border ${isPersistedInDb
                                                ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                                : 'bg-gray-100 text-gray-500 border-gray-200'
                                                }`}
                                              title={isPersistedInDb ? 'Promedio oficial grabado en MongoDB (TechnicalExamConsolidation)' : 'Aún no grabado como dictamen oficial en MongoDB'}
                                            >
                                              {isPersistedInDb ? '✓ Grabado BD' : 'Sin grabar'}
                                            </span>
                                            {isAdmin && (() => {
                                              const aiStat = progressData?.aiSyncStatusByStudent?.[cleanSId];
                                              if (!aiStat?.hasEvals) return null;
                                              return (
                                                <span
                                                  className={`text-[8.5px] font-sans font-black px-1.5 py-0.2 rounded border ${aiStat.hasPendingChanges
                                                    ? 'bg-amber-50 text-amber-800 border-amber-300'
                                                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                    }`}
                                                  title={aiStat.hasPendingChanges
                                                    ? 'Tiene notas o estrellas nuevas pendientes de resumir con Gemini IA'
                                                    : 'Comentarios IA sincronizados al día con las notas y estrellas actuales'}
                                                >
                                                  {aiStat.hasPendingChanges ? '✨ IA pendiente' : '✓ IA al día'}
                                                </span>
                                              );
                                            })()}
                                          </div>
                                          {cons?.martialAdjustment ? (
                                            <span className="text-[8.5px] font-bold px-1 rounded bg-amber-100 text-amber-900 border border-amber-300 mt-0.5">
                                              🥋 {cons.martialAdjustment > 0 ? `+${cons.martialAdjustment}%` : `${cons.martialAdjustment}%`}
                                            </span>
                                          ) : null}
                                        </div>
                                      );
                                    })()}
                                  </td>
                                </tr>

                                {/* DESGLOSE EXPANDIDO DEL ESTUDIANTE */}
                                {isExpanded && (
                                  <tr>
                                    <td colSpan={evaluatorsProgress.length + 3} className="p-3 bg-gray-50/50">
                                      <StudentMonitorDrawer
                                        student={st}
                                        consolidation={cons}
                                        evalItems={rawEvaluatorsProgress.map((item, idx) => {
                                          const rec = item.evaluationsByStudent?.[cleanSId] || Object.values(item.evaluationsByStudent || {}).find(e => String(e.studentId || e._id || '').trim() === cleanSId);
                                          return {
                                            evaluator: item.evaluator,
                                            evalRecord: rec || null,
                                            key: item.evaluator.email || item.evaluator.token || `ev-${idx}`
                                          };
                                        })}
                                        call={call}
                                        allSyllabi={progressData?.syllabiSnapshots || progressData?.allSyllabi || call?.syllabusSnapshots || []}
                                        gradeConfig={gradeConfig}
                                        isAdmin={Boolean(isAdmin)}
                                        onDownloadPdf={handleDownloadCertificateForStudent}
                                        isDownloading={downloadingStudentId === cleanSId}
                                        onRefresh={() => fetchProgress(true)}
                                      />
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

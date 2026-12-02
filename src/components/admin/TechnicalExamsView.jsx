"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { 
  ArrowLeft, 
  Users, 
  Award, 
  BookOpen, 
  Plus, 
  Search, 
  Edit3, 
  Trash2, 
  Calendar, 
  MapPin, 
  Mail, 
  Phone, 
  Shield, 
  CheckCircle2, 
  Loader2, 
  AlertCircle,
  AlertTriangle,
  ChevronUp,
  ChevronDown,
  Sparkles,
  Info,
  X,
  UserCheck,
  Star,
  StarHalf,
  Eye,
  Filter,
  Check,
  Camera,
  Upload,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  CheckCheck,
  Save,
  Flame,
  Repeat,
  ArrowRightLeft,
  Database,
  MessageSquare,
  SlidersHorizontal,
  Sliders,
  Bot,
  UserPlus,
  FileCheck,
  Clock,
  Copy,
  ArrowRight,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  GripVertical,
  UserMinus,
  KeyRound,
  ShieldAlert,
  Lock,
  Unlock,
  Archive,
  ExternalLink,
  Share2
} from 'lucide-react';
import { 
  getStudentsByDojo, 
  createStudent, 
  updateStudent, 
  deleteStudent,
  getDojosForSelector,
  toggleStudentExamPromotion,
  toggleAllStudentsExamPromotion
} from '../../lib/actions/students';
import { getExamSyllabi } from '../../lib/actions/syllabi';
import { 
  getTechnicalEvaluationsByDojo, 
  saveTatamiBatchScores,
  getAllSenseiEvaluationsForTatami,
  synthesizeSenseiObservationsWithAI,
  saveConsolidatedVerdict,
  getConsolidatedEvaluationsByDojo,
  createTechnicalExamCall,
  getExamCallsByDojo,
  closeExamCall,
  reopenExamCall,
  deleteExamCall,
  saveCallSchedules,
  toggleStudentPromotionForCall,
  updateExamCallSchedulesAndEvaluators,
  updateExamCallMaxPerBloque,
  transferStudentExamDay,
  getTechnicalExamCallDetails,
  getActiveEvaluatorUsers
} from '../../lib/actions/technicalExams';
import { getExamCostConfig } from '../../lib/actions/examCosts';
import { getExamGradeConfig } from '../../lib/actions/gradeConfig';
import { getMinPassingScore, extractBulletText } from '../../lib/utils/gradeConfigHelper';
import { synthesizePhaseBulletsWithAI, extractAspectScoresFromEvaluations } from '../../lib/utils/martialAiSynthesizer';
import ConfirmModal from '../ui/ConfirmModal';
import AlertModal from '../ui/AlertModal';
import {
  readDexieCache,
  writeDexieCache,
  executeResilientWrite
} from '../../lib/offline/iskfUniversalDb';
import TimePickerField from '../ui/TimePickerField';
import DatePickerField from '../ui/DatePickerField';
import dynamic from 'next/dynamic';

const TechnicalExamEvaluatorCore = dynamic(
  () => import('../examinations/TechnicalExamEvaluatorCore'),
  {
    ssr: false,
    loading: () => (
      <div className="flex flex-col items-center justify-center p-12 bg-white rounded-3xl border border-gray-200 shadow-sm animate-pulse space-y-3">
        <Loader2 className="w-8 h-8 text-indigo-600 animate-spin" />
        <p className="text-sm font-bold text-gray-700">Cargando mesa de evaluación técnica...</p>
      </div>
    )
  }
);

const TribunalProgressMonitor = dynamic(
  () => import('./TribunalProgressMonitor'),
  {
    ssr: false,
    loading: () => (
      <div className="flex flex-col items-center justify-center p-12 bg-white rounded-3xl border border-gray-200 shadow-sm animate-pulse space-y-3">
        <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
        <p className="text-sm font-bold text-gray-700">Cargando monitor del tribunal en vivo...</p>
      </div>
    )
  }
);
import { DEFAULT_TECHNICAL_ASPECTS } from '../../lib/constants/technicalAspects';
import { doesCriterionApplyToTechnique, sortCriteriaMartialOrder } from '../../lib/utils/evaluatorHelpers';
import { handleBulletInputChange, handleBulletKeyDown } from '../../lib/utils/bulletNotes';
import { getNextRank, compareStudentsForExam, getRankSortOrder, findSyllabusForStudent, getKatasFromSyllabus } from '../../lib/constants/kyuRanks';
import { 
  parseCustomDate, 
  calculateAge, 
  formatDateDDMMAAAA, 
  formatDateTimeDDMMAAAA, 
  toIsoDate 
} from '../../lib/utils/dateFormatter';

function pointToRubric(pointStr, idx, category, defaultIcon = '🎯') {
  let text = '';
  if (typeof pointStr === 'object' && pointStr !== null) {
    text = String(pointStr.text || pointStr.point || pointStr.rawText || '').trim();
  } else {
    text = String(pointStr || '').trim();
  }
  if (!text) return null;

  // ID estable basado en categoría, índice y texto
  const slug = text.toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, '_')
    .substring(0, 30);
  const id = `rub_${category}_${slug}`;

  let label = text;
  let desc = text;
  if (text.includes(':')) {
    const parts = text.split(':');
    label = parts[0].trim();
    desc = parts.slice(1).join(':').trim() || label;
  }
  let icon = defaultIcon;

  const lower = text.toLowerCase();

  // Detección de icono contextual según temática marcial
  if (lower.includes('equilibrio') || lower.includes('balance') || lower.includes('estabilidad')) {
    icon = '⚖️';
  } else if (lower.includes('velocidad') || lower.includes('speed') || lower.includes('rapidez')) {
    icon = '⚡';
  } else if (lower.includes('fuerza') || lower.includes('potencia') || lower.includes('strength')) {
    icon = '💪';
  } else if (lower.includes('tiempo') || lower.includes('timing') || lower.includes('sincroniz') || lower.includes('ritmo')) {
    icon = '⏱️';
  } else if (lower.includes('respiración') || lower.includes('respiracion') || lower.includes('breathing')) {
    icon = '💨';
  } else if (lower.includes('transición') || lower.includes('transicion') || lower.includes('transition') || lower.includes('giro') || lower.includes('desplazamiento')) {
    icon = '🔄';
  } else if (lower.includes('conformidad') || lower.includes('conformance') || lower.includes('consistencia')) {
    icon = '📜';
  } else if (lower.includes('kime') || lower.includes('enfoque') || lower.includes('focus') || lower.includes('kiai')) {
    icon = '🔥';
  } else if (lower.includes('dedo') || lower.includes('apreta') || lower.includes('puño') || lower.includes('tsuki') || lower.includes('zuki') || lower.includes('golpe')) {
    icon = '👊';
  } else if (lower.includes('angulación') || lower.includes('codo') || lower.includes('bloqueo') || lower.includes('uke') || lower.includes('barai') || lower.includes('defensa')) {
    icon = '🛡️';
  } else if (lower.includes('patada') || lower.includes('geri') || lower.includes('pie base') || lower.includes('koshi') || lower.includes('hikiashi')) {
    icon = '🦶';
  } else if (lower.includes('zenkutsu') || lower.includes('kokutsu') || lower.includes('kiba') || lower.includes('postura') || lower.includes('dachi') || lower.includes('stance') || lower.includes('paso')) {
    icon = '🦵';
  } else if (lower.includes('tecnica') || lower.includes('técnica') || lower.includes('technique') || lower.includes('waza') || lower.includes('hikite') || lower.includes('cadera') || lower.includes('hanmi')) {
    icon = '🥋';
  } else if (lower.includes('tronco') || lower.includes('hombro') || lower.includes('vista')) {
    icon = '🧍';
  } else if (lower.includes('saludo') || lower.includes('seiretsu') || lower.includes('seiza') || lower.includes('mokuso') || lower.includes('rei')) {
    icon = '⛩️';
  } else if (lower.includes('comando') || lower.includes('orden')) {
    icon = '⚡';
  } else if (lower.includes('dojo kun') || lower.includes('disciplina') || lower.includes('etiqueta')) {
    icon = '📜';
  }

  return { id, label, desc, icon, rawText: text };
}

function generateExamTechniques(syllabus) {
  if (!syllabus) return [];

  const aspects = Array.isArray(syllabus.technicalAspects) ? syllabus.technicalAspects : [];
  const techniques = Array.isArray(syllabus.techniques) ? syllabus.techniques : [];

  const tsukiAspect = aspects.find(a => a.category === 'tsuki');
  const ukeAspect = aspects.find(a => a.category === 'uke');
  const dachiAspect = aspects.find(a => a.category === 'dachi');
  const geriAspect = aspects.find(a => a.category === 'geri');

  const items = [];

  // =========================================================================
  // 1. TÉCNICAS OFICIALES REGISTRADAS EN LA BASE DE DATOS (Kihon, Kumite, Kata)
  // =========================================================================
  techniques.forEach((tech, idx) => {
    let phase = tech.group || 'kihon';
    let phaseLabel = '1. KIHON (Técnicas Básicas)';
    if (phase === 'kumite') phaseLabel = '2. YAKUSOKU-KUMITE';
    if (phase === 'kata') phaseLabel = '3. KATA (Forma Oficial)';

    let rubrics = [];
    const techNameLower = (tech.name || '').toLowerCase();

    if (phase === 'kihon') {
      // 1. Mapea dinámicamente TODOS los puntos del aspecto Dachi Waza filtrados por aplicabilidad a esta técnica
      let dachiRubrics = (dachiAspect?.points || [])
        .map((p, pIdx) => {
          if (doesCriterionApplyToTechnique(p, tech)) {
            return pointToRubric(p, pIdx, 'dachi', '🦵');
          }
          return null;
        })
        .filter(Boolean);

      // Si ninguno aplicó específicamente con appliesTo, cargar el punto de postura base correspondiente
      if (dachiRubrics.length === 0 && dachiAspect?.points?.length > 0) {
        const techStance = (tech.stance || '').toLowerCase();
        let fallbackPoint = dachiAspect.points[0];
        let fallbackIdx = 0;
        if (techStance.includes('kiba') && dachiAspect.points[1]) {
          fallbackPoint = dachiAspect.points[1];
          fallbackIdx = 1;
        } else if (techStance.includes('kokutsu') && dachiAspect.points[2]) {
          fallbackPoint = dachiAspect.points[2];
          fallbackIdx = 2;
        }
        const fallbackRubric = pointToRubric(fallbackPoint, fallbackIdx, 'dachi', '🦵');
        if (fallbackRubric) dachiRubrics = [fallbackRubric];
      }

      if (techNameLower.includes('zuki') || techNameLower.includes('tsuki') || techNameLower.includes('chudan') || techNameLower.includes('jodan') || techNameLower.includes('puño') || techNameLower.includes('golpe')) {
        const tsukiRubrics = (tsukiAspect?.points || []).filter(p => doesCriterionApplyToTechnique(p, tech)).map((p, pIdx) => pointToRubric(p, pIdx, 'tsuki', '👊')).filter(Boolean);
        rubrics = [...dachiRubrics, ...tsukiRubrics];
      } else if (techNameLower.includes('uke') || techNameLower.includes('barai') || techNameLower.includes('bloqueo')) {
        const ukeRubrics = (ukeAspect?.points || []).filter(p => doesCriterionApplyToTechnique(p, tech)).map((p, pIdx) => pointToRubric(p, pIdx, 'uke', '🛡️')).filter(Boolean);
        rubrics = [...dachiRubrics, ...ukeRubrics];
      } else if (techNameLower.includes('geri') || techNameLower.includes('patada')) {
        const geriRubrics = (geriAspect?.points || []).filter(p => doesCriterionApplyToTechnique(p, tech)).map((p, pIdx) => pointToRubric(p, pIdx, 'geri', '🦶')).filter(Boolean);
        rubrics = [...dachiRubrics, ...geriRubrics];
      } else {
        rubrics = dachiRubrics.length > 0 ? dachiRubrics : [
          pointToRubric('Postura y Estabilidad: Base firme sin paso en falso', 0, 'dachi', '🦵'),
          pointToRubric('Precisión Técnica: Mecánica y trayectoria', 1, 'gen', '🎯'),
          pointToRubric('Kime y Enfoque: Respiración, cadera y punto de impacto', 2, 'gen', '⚡')
        ].filter(Boolean);
      }
      // Ordenamiento biomecánico canónico: 1° Dachi -> 2° Uke -> 3° Tsuki/Geri -> 4° Kime/Foco
      rubrics = sortCriteriaMartialOrder(rubrics);
    } else if (phase === 'kumite') {
      const kumiteAspect = aspects.find(a => (a.category || a.id || '').toLowerCase().includes('kumite'));
      if (kumiteAspect && Array.isArray(kumiteAspect.points)) {
        rubrics = kumiteAspect.points.map((p, pIdx) => pointToRubric(p, pIdx, 'kumite', '⚔️')).filter(Boolean);
      } else {
        const defaultKumite = DEFAULT_TECHNICAL_ASPECTS.find(a => a.category === 'kumite');
        rubrics = (defaultKumite?.points || []).map((p, pIdx) => pointToRubric(p, pIdx, 'kumite', '⚔️')).filter(Boolean);
      }
    } else if (phase === 'kata') {
      const kataAspect = aspects.find(a => (a.category || a.id || '').toLowerCase().includes('kata'));
      if (kataAspect && Array.isArray(kataAspect.points)) {
        rubrics = kataAspect.points.map((p, pIdx) => pointToRubric(p, pIdx, 'kata', '📜')).filter(Boolean);
      } else {
        const defaultKata = DEFAULT_TECHNICAL_ASPECTS.find(a => a.category === 'kata');
        rubrics = (defaultKata?.points || []).map((p, pIdx) => pointToRubric(p, pIdx, 'kata', '📜')).filter(Boolean);
      }
    }

    items.push({
      id: tech.id || `tech-eval-${idx}`,
      phase,
      phaseLabel,
      name: tech.name,
      subname: tech.notes || `${tech.direction || 'Mae'} • ${tech.stance || 'Zenkutsu Dachi'}`,
      stance: tech.stance || 'Zenkutsu Dachi',
      direction: tech.direction || 'Adelante (Mae)',
      repetitions: tech.repetitions || 3,
      tripType: tech.tripType || 'ida_y_vuelta',
      command: tech.notes || `Ejecutar ${tech.name} con ritmo oficial`,
      embusen: tech.embusen || (tech.group === 'kata' ? 'Embusen Oficial ISKF' : ''),
      rubrics
    });
  });

  // =========================================================================
  // 2. ASPECTOS GENERALES EVALUABLES (Físicos, Mentales y DO)
  // Las técnicas fundamentales (Tsuki, Uke, Dachi, Geri) ya fueron evaluadas
  // dentro de cada técnica del Kihon, por lo tanto NO deben aparecer a evaluar por sí mismas.
  // =========================================================================
  aspects.forEach((aspect, aIdx) => {
    const cat = (aspect.category || '').toLowerCase();
    
    // Omitir Tsuki, Uke, Dachi, Geri, Kata y Kumite: ya se evalúan dentro de sus técnicas respectivas
    if (['tsuki', 'uke', 'dachi', 'geri', 'kata', 'kumite'].includes(cat)) {
      return;
    }

    const isSec2 = ['physical', 'mental', 'do'].includes(cat);
    
    // Si es sección 2, filtramos solo los que tienen isEvaluable === true
    const validPoints = (aspect.points || []).filter(p => {
      if (!p) return false;
      if (!isSec2) return true;
      if (typeof p === 'object') {
        return Boolean(p.isEvaluable || p.evaluableInExam || p.evaluable);
      }
      return false; // Strings antiguos de sección 2 son sólo formativos/preparatorios
    });

    if (validPoints.length === 0) return;

    const aspectRubrics = validPoints.map((p, pIdx) => pointToRubric(p, pIdx, aspect.category || `cat_${aIdx}`, '⭐')).filter(Boolean);
    if (aspectRubrics.length === 0) return;

    items.push({
      id: `eval_aspect_${aspect.id || aspect.category || aIdx}`,
      phase: 'aspectos',
      phaseLabel: '4. ASPECTOS GENERALES & EL “DO”',
      name: aspect.title || `Aspecto ${aIdx + 1}`,
      subname: aspect.subtitle || aspect.categoryLabel || 'Evaluación de Parámetros Normativos Oficiales',
      stance: 'Evaluación Técnica Normativa',
      direction: 'Tatami',
      repetitions: 1,
      tripType: 'solo_ida',
      command: `Evaluar con 1-5★ cada uno de los ${aspectRubrics.length} puntos oficiales de ${aspect.title}`,
      rubrics: aspectRubrics
    });
  });

  return items;
}

// Grados Kyu oficiales para evaluación técnica (10° Kyu a 1° Kyu). Los exámenes de Dan se evalúan a nivel internacional.
const KYU_OPTIONS = [
  '10° Kyu (Cinta Blanca)',
  '9° Kyu (Cinta Amarilla)',
  '8° Kyu (Cinta Naranja)',
  '7° Kyu (Cinta Verde)',
  '6° Kyu (Cinta Azul)',
  '5° Kyu (Cinta Morada)',
  '4° Kyu (Cinta Morada con Línea Blanca)',
  '3° Kyu (Cinta Marrón 3)',
  '2° Kyu (Cinta Marrón 2)',
  '1° Kyu (Cinta Marrón 1)',
];

function normalizeSearchText(text) {
  return (text || '')
    .toString()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function getBeltBadge(kyuString) {
  const str = String(kyuString || '').trim();
  const kyu = str.toLowerCase();
  
  if (kyu.includes('10') || ((kyu.includes('blanco') || kyu.includes('blanca')) && !kyu.includes('amarill') && !kyu.includes('linea') && !kyu.includes('línea'))) {
    return { bg: 'bg-slate-100 text-slate-800 border-slate-300', dot: 'bg-slate-400', label: '10° Kyu (Blanca)' };
  }
  if (kyu.includes('9') || kyu.includes('amarill')) {
    return { bg: 'bg-amber-100 text-amber-900 border-amber-300', dot: 'bg-amber-500', label: '9° Kyu (Amarilla)' };
  }
  if (kyu.includes('8') || kyu.includes('naranj')) {
    return { bg: 'bg-orange-100 text-orange-900 border-orange-300', dot: 'bg-orange-500', label: '8° Kyu (Naranja)' };
  }
  if (kyu.includes('7') || kyu.includes('verd')) {
    return { bg: 'bg-emerald-100 text-emerald-900 border-emerald-300', dot: 'bg-emerald-500', label: '7° Kyu (Verde)' };
  }
  if (kyu.includes('6') || kyu.includes('azul')) {
    return { bg: 'bg-blue-100 text-blue-900 border-blue-300', dot: 'bg-blue-500', label: '6° Kyu (Azul)' };
  }
  if (kyu.includes('4') || ((kyu.includes('linea') || kyu.includes('línea')) && kyu.includes('morad'))) {
    return { bg: 'bg-purple-100 text-purple-900 border-purple-400 border-dashed', dot: 'bg-purple-600', label: '4° Kyu (Morada I)' };
  }
  if (kyu.includes('5') || kyu.includes('morad') || kyu.includes('púrpura') || kyu.includes('purpura')) {
    return { bg: 'bg-purple-100 text-purple-900 border-purple-300', dot: 'bg-purple-600', label: '5° Kyu (Morada)' };
  }
  if (kyu.includes('3') || ((kyu.includes('marrón') || kyu.includes('marron') || kyu.includes('cafe') || kyu.includes('café')) && kyu.includes('3'))) {
    return { bg: 'bg-amber-950/10 text-amber-950 border-amber-900/30', dot: 'bg-amber-800', label: '3° Kyu (Marrón 3)' };
  }
  if (kyu.includes('2') || ((kyu.includes('marrón') || kyu.includes('marron') || kyu.includes('cafe') || kyu.includes('café')) && kyu.includes('2'))) {
    return { bg: 'bg-amber-950/10 text-amber-950 border-amber-900/30', dot: 'bg-amber-800', label: '2° Kyu (Marrón 2)' };
  }
  if (kyu.includes('1') || kyu.includes('marrón') || kyu.includes('marron') || kyu.includes('cafe') || kyu.includes('café')) {
    return { bg: 'bg-amber-950/10 text-amber-950 border-amber-900/30', dot: 'bg-amber-800', label: '1° Kyu (Marrón 1)' };
  }
  if (kyu.includes('dan') || kyu.includes('negr') || kyu.includes('shodan')) {
    return { bg: 'bg-gray-900 text-white border-black', dot: 'bg-red-500', label: '1° Dan (Negra)' };
  }
  return { bg: 'bg-gray-100 text-gray-800 border-gray-300', dot: 'bg-gray-400', label: str || 'Kyu' };
}

function getEvaluatorPhaseDetails(ev, techniques = []) {
  const techMap = {};
  techniques.forEach(t => {
    if (t.id) {
      techMap[t.id] = {
        name: t.name || t.id,
        phase: (t.group || t.phase || 'kihon').toLowerCase()
      };
    }
  });

  const phases = {
    kihon: { name: 'Kihon', icon: '🥋', techniques: [], notes: ev.phaseNotes?.kihon || '' },
    kata: { name: 'Kata', icon: '🥋', techniques: [], notes: ev.phaseNotes?.kata || '' },
    kumite: { name: 'Kumite', icon: '🥋', techniques: [], notes: ev.phaseNotes?.kumite || '' }
  };

  if (Array.isArray(ev.grades) && ev.grades.length > 0) {
    ev.grades.forEach(g => {
      const ph = (g.phase || g.techniqueGroup || techMap[g.techniqueId]?.phase || 'kihon').toLowerCase();
      const target = phases[ph] || phases.kihon;
      target.techniques.push({
        id: g.techniqueId,
        name: g.techniqueName || techMap[g.techniqueId]?.name || g.techniqueId,
        score: Number(g.average) || 0
      });
    });
  } else if (ev.techniqueAverages && typeof ev.techniqueAverages === 'object') {
    Object.entries(ev.techniqueAverages).forEach(([techId, avg]) => {
      const ph = techMap[techId]?.phase || (techId.includes('-ka') ? 'kata' : techId.includes('-ku') ? 'kumite' : 'kihon');
      const target = phases[ph] || phases.kihon;
      target.techniques.push({
        id: techId,
        name: techMap[techId]?.name || techId,
        score: (Number(avg) <= 10 && Number(avg) > 0 ? Math.round(Number(avg) * 10) : (Number(avg) || 0))
      });
    });
  }

  const result = {};
  Object.keys(phases).forEach(k => {
    const list = phases[k].techniques;
    const rawAvg = list.length > 0
      ? Math.round(list.reduce((sum, t) => sum + t.score, 0) / list.length)
      : 0;
    const adjusted = typeof ev.phaseScores?.[k] === 'number' && ev.phaseScores[k] > 0
      ? Number(ev.phaseScores[k])
      : (typeof ev.phaseAdjustments?.[k] === 'number' && ev.phaseAdjustments[k] !== 0
          ? Math.min(100, Math.max(0, rawAvg + Number(ev.phaseAdjustments[k])))
          : rawAvg);
    result[k] = {
      ...phases[k],
      average: adjusted
    };
  });

  return result;
}

function getStudentConsolidatedPhases(evaluations = [], techniques = []) {
  const phaseStats = {
    kihon: { name: 'Kihon General', sum: 0, count: 0, techniquesMap: {} },
    kata: { name: 'Kata General', sum: 0, count: 0, techniquesMap: {} },
    kumite: { name: 'Kumite General', sum: 0, count: 0, techniquesMap: {} }
  };

  evaluations.forEach(ev => {
    const evPhases = getEvaluatorPhaseDetails(ev, techniques);
    Object.keys(phaseStats).forEach(phKey => {
      const p = evPhases[phKey];
      if (p && p.average > 0 && p.techniques.length > 0) {
        phaseStats[phKey].sum += p.average;
        phaseStats[phKey].count++;
        p.techniques.forEach(t => {
          if (!phaseStats[phKey].techniquesMap[t.id]) {
            phaseStats[phKey].techniquesMap[t.id] = { id: t.id, name: t.name, sum: 0, count: 0 };
          }
          phaseStats[phKey].techniquesMap[t.id].sum += t.score;
          phaseStats[phKey].techniquesMap[t.id].count++;
        });
      }
    });
  });

  const res = {};
  Object.keys(phaseStats).forEach(phKey => {
    const item = phaseStats[phKey];
    const avg = item.count > 0 ? Math.round(item.sum / item.count) : 0;
    const techs = Object.values(item.techniquesMap).map(t => ({
      id: t.id,
      name: t.name,
      score: t.count > 0 ? Math.round(t.sum / t.count) : 0
    }));
    res[phKey] = {
      name: item.name,
      average: avg,
      techniques: techs
    };
  });

  return res;
}

function StudentEvaluationBreakdown({ item, examTechniques = [], onGenerateAI, isSynthesizing }) {
  const [activeTabKey, setActiveTabKey] = useState('final');
  const evaluations = useMemo(() => item.evaluations || [], [item.evaluations]);
  const consolidated = useMemo(() => getStudentConsolidatedPhases(evaluations, examTechniques), [evaluations, examTechniques]);

  const selectedEval = evaluations.find(e => (e.evaluatorEmail || e.evaluationId) === activeTabKey);
  const selectedEvalPhases = useMemo(() => {
    return selectedEval ? getEvaluatorPhaseDetails(selectedEval, examTechniques) : null;
  }, [selectedEval, examTechniques]);

  return (
    <div className="w-full space-y-3 pt-2">
      {/* Barra de Tabs: Promedios Finales + Cada Sensei */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-2.5 custom-scrollbar border-b border-gray-200">
        <button
          type="button"
          onClick={() => setActiveTabKey('final')}
          className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
            activeTabKey === 'final'
              ? 'bg-[#2D2E83] text-white shadow-xs'
              : 'bg-gray-100 hover:bg-gray-200 text-gray-700'
          }`}
        >
          <Award className="w-3.5 h-3.5" />
          <span>Promedio Colegiado</span>
          <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-black ${
            activeTabKey === 'final' ? 'bg-white/20 text-white' : 'bg-gray-200 text-gray-800'
          }`}>
            {item.averagePercentage}%
          </span>
        </button>

        {evaluations.map((ev, idx) => {
          const tabId = ev.evaluatorEmail || ev.evaluationId || `sensei-${idx}`;
          const isSelected = activeTabKey === tabId;
          const senseiName = ev.evaluatorName || `Sinodal ${idx + 1}`;
          return (
            <button
              key={tabId}
              type="button"
              onClick={() => setActiveTabKey(tabId)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
                isSelected
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-indigo-50/70 hover:bg-indigo-100 text-indigo-900 border border-indigo-200/60'
              }`}
            >
              <span>🥋</span>
              <span>{senseiName}</span>
              <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-black ${
                isSelected ? 'bg-white/20 text-white' : 'bg-white text-indigo-900 border border-indigo-200'
              }`}>
                {ev.percentage}%
              </span>
            </button>
          );
        })}
      </div>

      {/* CONTENIDO DEL TAB SELECCIONADO */}
      {activeTabKey === 'final' ? (
        <div className="space-y-3 animate-in fade-in-50 duration-150">
          {/* Tarjetas de Promedios por Fase */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="p-3 rounded-2xl bg-blue-50/70 border border-blue-200 text-xs space-y-1">
              <div className="flex items-center justify-between text-blue-950 font-bold">
                <span className="flex items-center gap-1">🥋 Kihon General</span>
                <span className="font-mono font-black text-blue-900 bg-white px-2 py-0.5 rounded-md border border-blue-200">
                  {consolidated.kihon.average}%
                </span>
              </div>
              <p className="text-[11px] text-blue-800/80">
                {consolidated.kihon.techniques.length} técnicas promediadas
              </p>
            </div>

            <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-200 text-xs space-y-1">
              <div className="flex items-center justify-between text-amber-950 font-bold">
                <span className="flex items-center gap-1">🥋 Kata General</span>
                <span className="font-mono font-black text-amber-900 bg-white px-2 py-0.5 rounded-md border border-amber-200">
                  {consolidated.kata.average}%
                </span>
              </div>
              <p className="text-[11px] text-amber-800/80">
                {consolidated.kata.techniques.length} kata evaluado
              </p>
            </div>

            <div className="p-3 rounded-2xl bg-rose-50/70 border border-rose-200 text-xs space-y-1">
              <div className="flex items-center justify-between text-rose-950 font-bold">
                <span className="flex items-center gap-1">🥋 Kumite General</span>
                <span className="font-mono font-black text-rose-900 bg-white px-2 py-0.5 rounded-md border border-rose-200">
                  {consolidated.kumite.average}%
                </span>
              </div>
              <p className="text-[11px] text-rose-800/80">
                {consolidated.kumite.techniques.length} técnica de kumite
              </p>
            </div>
          </div>

          {/* Comparativa entre Evaluadores */}
          <div className="p-3 rounded-2xl bg-gray-50 border border-gray-200 text-xs flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">
              Calificación por Sinodal:
            </span>
            <div className="flex items-center gap-2 flex-wrap">
              {evaluations.map((ev, idx) => (
                <span
                  key={idx}
                  className="px-2.5 py-1 rounded-xl bg-white border border-gray-200 font-bold text-gray-700 text-xs flex items-center gap-1.5 shadow-2xs"
                >
                  <span className="text-gray-500">🥋 {ev.evaluatorName}:</span>
                  <span className="font-mono font-black text-[#2D2E83]">{ev.percentage}%</span>
                </span>
              ))}
            </div>
          </div>

          {/* Dictamen de Observaciones IA */}
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="font-black text-[#2D2E83] text-[11px] uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                Dictamen Oficial de Puntos Comunes (IA)
              </span>
              {onGenerateAI && (
                <button
                  type="button"
                  onClick={onGenerateAI}
                  disabled={isSynthesizing}
                  className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 cursor-pointer"
                >
                  {isSynthesizing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Bot className="w-3 h-3" />}
                  <span>{item.aiSummary ? 'Regenerar con IA' : 'Generar Síntesis IA'}</span>
                </button>
              )}
            </div>

            {item.aiSummary ? (
              <div className="text-gray-800 font-medium leading-relaxed whitespace-pre-line bg-white p-3 rounded-xl border border-slate-200">
                {item.aiSummary}
              </div>
            ) : (
              <p className="text-gray-400 italic text-[11px]">
                Presione &ldquo;Generar Síntesis IA&rdquo; para extraer los puntos comunes de las notas de los evaluadores.
              </p>
            )}
          </div>
        </div>
      ) : selectedEval && selectedEvalPhases ? (
        <div className="space-y-3 animate-in fade-in-50 duration-150">
          <div className="p-2.5 rounded-xl bg-indigo-50/90 border border-indigo-200 flex items-center justify-between text-xs">
            <span className="font-bold text-indigo-950">
              Evaluación detallada de: <strong>{selectedEval.evaluatorName}</strong>
            </span>
            <span className="font-black font-mono text-indigo-900 bg-white px-2 py-0.5 rounded-lg border border-indigo-200">
              Nota Global: {selectedEval.percentage}%
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {/* Kihon de este Sensei */}
            <div className="p-3 rounded-2xl bg-white border border-blue-200 shadow-2xs space-y-2 text-xs">
              <div className="flex items-center justify-between pb-1.5 border-b border-blue-100">
                <span className="font-black text-blue-950">🥋 Kihon</span>
                <span className="font-mono font-black text-blue-900 bg-blue-50 px-2 py-0.5 rounded-md">
                  Promedio: {selectedEvalPhases.kihon.average}%
                </span>
              </div>
              <div className="space-y-1">
                {selectedEvalPhases.kihon.techniques.map(t => (
                  <div key={t.id} className="flex items-center justify-between text-[11px] text-gray-700">
                    <span className="truncate pr-1">• {t.name}</span>
                    <span className="font-mono font-bold text-gray-900 shrink-0">{t.score}%</span>
                  </div>
                ))}
              </div>
              {selectedEvalPhases.kihon.notes && (
                <div className="pt-1.5 border-t border-gray-100 text-[10px] text-gray-600 italic whitespace-pre-line">
                  {selectedEvalPhases.kihon.notes}
                </div>
              )}
            </div>

            {/* Kata de este Sensei */}
            <div className="p-3 rounded-2xl bg-white border border-amber-200 shadow-2xs space-y-2 text-xs">
              <div className="flex items-center justify-between pb-1.5 border-b border-amber-100">
                <span className="font-black text-amber-950">🥋 Kata</span>
                <span className="font-mono font-black text-amber-900 bg-amber-50 px-2 py-0.5 rounded-md">
                  Promedio: {selectedEvalPhases.kata.average}%
                </span>
              </div>
              <div className="space-y-1">
                {selectedEvalPhases.kata.techniques.map(t => (
                  <div key={t.id} className="flex items-center justify-between text-[11px] text-gray-700">
                    <span className="truncate pr-1">• {t.name}</span>
                    <span className="font-mono font-bold text-gray-900 shrink-0">{t.score}%</span>
                  </div>
                ))}
              </div>
              {selectedEvalPhases.kata.notes && (
                <div className="pt-1.5 border-t border-gray-100 text-[10px] text-gray-600 italic whitespace-pre-line">
                  {selectedEvalPhases.kata.notes}
                </div>
              )}
            </div>

            {/* Kumite de este Sensei */}
            <div className="p-3 rounded-2xl bg-white border border-rose-200 shadow-2xs space-y-2 text-xs">
              <div className="flex items-center justify-between pb-1.5 border-b border-rose-100">
                <span className="font-black text-rose-950">🥋 Kumite</span>
                <span className="font-mono font-black text-rose-900 bg-rose-50 px-2 py-0.5 rounded-md">
                  Promedio: {selectedEvalPhases.kumite.average}%
                </span>
              </div>
              <div className="space-y-1">
                {selectedEvalPhases.kumite.techniques.map(t => (
                  <div key={t.id} className="flex items-center justify-between text-[11px] text-gray-700">
                    <span className="truncate pr-1">• {t.name}</span>
                    <span className="font-mono font-bold text-gray-900 shrink-0">{t.score}%</span>
                  </div>
                ))}
              </div>
              {selectedEvalPhases.kumite.notes && (
                <div className="pt-1.5 border-t border-gray-100 text-[10px] text-gray-600 italic whitespace-pre-line">
                  {selectedEvalPhases.kumite.notes}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// Caché en memoria para evitar consultas redundantes a MongoDB de alumnos y temarios
const DOJO_STUDENTS_MEMORY_CACHE = new Map(); // dojoId -> { students: [], timestamp: number }

export default function TechnicalExamsView({ initialDojos = [], initialSyllabi = [], currentUser = null, initialExamCosts = null, initialGradeConfig = null, initialSelectedCallId = null }) {
  const router = useRouter();
  const isInstructor = currentUser?.role === 'editor';
  const isAdmin = currentUser?.role === 'admin';

  // Configuración oficial de notas mínimas de aprobación por cinturón
  const [gradeConfig, setGradeConfig] = useState(() => initialGradeConfig);

  useEffect(() => {
    if (!gradeConfig) {
      getExamGradeConfig().then(res => {
        if (res?.success && res.config) setGradeConfig(res.config);
      });
    }
  }, [gradeConfig]);

  // Configuración de costos oficiales para el cálculo en vivo de cobros del padrón
  const [costConfig, setCostConfig] = useState(() => initialExamCosts || {
    senseiDojo: 15000,
    directorGeneral: 10000,
    iskfCr: 5000,
    total: 30000,
    currencySymbol: '₡'
  });

  useEffect(() => {
    getExamCostConfig().then(res => {
      if (res?.success && res.config) {
        setCostConfig(res.config);
      }
    }).catch(console.error);
  }, []);

  // Vista principal: Convocatorias de Examen Técnico
  const [activeTab, setActiveTab] = useState('convocatorias');

  // Temarios Oficiales sincronizados desde MongoDB
  const [syllabi, setSyllabi] = useState(initialSyllabi);
  const [selectedSyllabusId, setSelectedSyllabusId] = useState(() => {
    return initialSyllabi.length > 0 ? (initialSyllabi[0]._id || initialSyllabi[0].id) : '';
  });

  // Evaluaciones persistidas en MongoDB por estudiante: { [studentId]: evaluationDoc }
  const [evaluationsByStudent, setEvaluationsByStudent] = useState({});
  const [isLoadingEvaluations, setIsLoadingEvaluations] = useState(false);
  const [isSavingScores, setIsSavingScores] = useState(false);

  // Modal para ver informe completo de notas de un estudiante
  const [selectedStudentReport, setSelectedStudentReport] = useState(null);


  // Sincronizar temarios oficiales frescos directamente desde MongoDB al montar y al cambiar de pestaña
  useEffect(() => {
    let isMounted = true;
    getExamSyllabi().then(fresh => {
      if (isMounted && fresh && fresh.length > 0) {
        setSyllabi(fresh);
        setSelectedSyllabusId(prev => {
          if (prev && fresh.some(s => (s._id || s.id) === prev)) return prev;
          return fresh[0]._id || fresh[0].id;
        });
      }
    }).catch(err => console.error("Error al refrescar temarios desde MongoDB:", err));

    return () => { isMounted = false; };
  }, [activeTab]);

  // Dojos y selección activa directamente conectados a MongoDB
  const [dojos, setDojos] = useState(initialDojos);
  
  const getInitialDojoId = () => {
    if (currentUser?.dojoId) {
      const match = initialDojos.find(d => (d._id || d.id) === currentUser.dojoId.toString());
      if (match) return match._id || match.id;
    }
    if (currentUser?.dojoName) {
      const match = initialDojos.find(d => d.name?.toLowerCase() === currentUser.dojoName.toLowerCase());
      if (match) return match._id || match.id;
    }
    return initialDojos.length > 0 ? (initialDojos[0]._id || initialDojos[0].id) : '';
  };

  const [selectedDojoId, setSelectedDojoId] = useState(getInitialDojoId);

  // Sincronización continua con la base de datos real
  useEffect(() => {
    if (initialDojos && initialDojos.length > 0) {
      setDojos(initialDojos);
      if (!selectedDojoId || isInstructor) {
        let targetId = initialDojos[0]._id || initialDojos[0].id;
        if (currentUser?.dojoId) {
          const match = initialDojos.find(d => (d._id || d.id) === currentUser.dojoId.toString());
          if (match) targetId = match._id || match.id;
        } else if (currentUser?.dojoName) {
          const match = initialDojos.find(d => d.name?.toLowerCase() === currentUser.dojoName.toLowerCase());
          if (match) targetId = match._id || match.id;
        }
        setSelectedDojoId(targetId);
      }
    } else {
      getDojosForSelector().then(freshDojos => {
        if (freshDojos && freshDojos.length > 0) {
          setDojos(freshDojos);
          let targetId = freshDojos[0]._id || freshDojos[0].id;
          if (currentUser?.dojoId) {
            const match = freshDojos.find(d => (d._id || d.id) === currentUser.dojoId.toString());
            if (match) targetId = match._id || match.id;
          } else if (currentUser?.dojoName) {
            const match = freshDojos.find(d => d.name?.toLowerCase() === currentUser.dojoName.toLowerCase());
            if (match) targetId = match._id || match.id;
          }
          setSelectedDojoId(targetId);
        }
      }).catch(err => console.error("Error sincronizando dojos desde MongoDB:", err));
    }
  }, [initialDojos, currentUser, isInstructor, selectedDojoId]);

  const handleOpenConsolidationRef = useRef(null);

  // Cargar automáticamente consolidaciones del tribunal al entrar a la pestaña de Cierre Oficial
  useEffect(() => {
    if (activeTab === 'closure' && selectedDojoId) {
      handleOpenConsolidationRef.current?.(false);
    }
  }, [activeTab, selectedDojoId]);

  // Helper para normalizar nombres eliminando tildes, prefijo "Sensei " y espacios
  const cleanNormName = (v) =>
    String(v || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/^sensei\s+/, '')
      .trim();

  // Usuarios activos registrados en MongoDB (Users) elegibles para iniciar sesión con Google y evaluar
  const [activeEvaluatorUsers, setActiveEvaluatorUsers] = useState([]);
  const [copiedCallPinId, setCopiedCallPinId] = useState(null);

  useEffect(() => {
    let isMounted = true;
    getActiveEvaluatorUsers()
      .then(res => {
        if (isMounted && res?.success && Array.isArray(res.users)) {
          setActiveEvaluatorUsers(res.users);
        }
      })
      .catch(err => console.debug('Error cargando usuarios evaluadores activos:', err));
    return () => { isMounted = false; };
  }, []);

  // Senseis disponibles: prioriza usuarios activos en MongoDB (Users) + Dojos + Director Nacional
  const availableSenseis = useMemo(() => {
    const map = new Map();
    const activeByEmail = new Map();
    const activeByName = new Map();

    (activeEvaluatorUsers || []).forEach(u => {
      const em = String(u.email || '').trim().toLowerCase();
      if (em) activeByEmail.set(em, u);
      const nk = cleanNormName(u.name || '');
      if (nk) activeByName.set(nk, u);
    });

    const resolveActiveAccount = (name, email) => {
      const em = String(email || '').trim().toLowerCase();
      if (em && activeByEmail.has(em)) return activeByEmail.get(em);
      const nk = cleanNormName(name || '');
      if (nk && activeByName.has(nk)) return activeByName.get(nk);
      return null;
    };

    // 1. Sensei Roy Gatjens (padre) como Director Nacional de la ISKF (convocado permanente)
    const royActive = resolveActiveAccount('Sensei Roy Gatjens', 'roygatjens@iskf.cr');
    map.set('roy gatjens', {
      id: royActive?.id || 'sensei-roy-gatjens',
      name: 'Sensei Roy Gatjens',
      email: royActive?.email || 'roygatjens@iskf.cr',
      rank: 'Director Nacional ISKF / 7° Dan',
      role: 'Director Nacional / Sinodal Principal',
      dojoName: 'Honbu Dojo ISKF Costa Rica',
      province: 'San José',
      isPermanent: true,
      hasActiveAccount: Boolean(royActive)
    });

    dojos.forEach(d => {
      const rawSensei = String(d.sensei || '').trim();
      if (!rawSensei) return;
      const cleanName = rawSensei.startsWith('Sensei ') ? rawSensei : `Sensei ${rawSensei}`;
      const key = cleanNormName(cleanName);
      
      // Omitir solo a Sensei Roy Gatjens padre para no duplicarlo, pero conservar a Sensei Roy Lee
      if (key.includes('gatjens') && !key.includes('lee')) return;

      if (!map.has(key)) {
        const dojoEmail = (d.email && d.email.includes('@'))
          ? d.email.trim().toLowerCase()
          : `sensei.${key.replace(/[^a-z0-9]+/g, '.')}@iskf.cr`;
        const matchedActive = resolveActiveAccount(cleanName, dojoEmail);
        map.set(key, {
          id: matchedActive?.id || d._id || d.id,
          dojoId: (d._id || d.id)?.toString(),
          name: cleanName,
          email: matchedActive?.email || dojoEmail,
          rank: d.rank || 'Sensei ISKF',
          dojoName: d.name,
          province: d.province,
          hasActiveAccount: Boolean(matchedActive)
        });
      }
    });

    // Incorporar todos los usuarios activos de MongoDB (admin, editor, sensei) que no estén aún en la lista
    (activeEvaluatorUsers || []).forEach(u => {
      const em = String(u.email || '').trim().toLowerCase();
      if (!em) return;
      const alreadyPresent = Array.from(map.values()).some(
        s => String(s.email || '').trim().toLowerCase() === em
      );
      if (alreadyPresent) return;

      const rawName = String(u.name || em.split('@')[0]).trim();
      const key = cleanNormName(rawName) || em;
      if (!map.has(key)) {
        map.set(key, {
          id: u.id,
          dojoId: u.dojoId || null,
          name: rawName,
          email: em,
          rank: u.role === 'admin' ? 'Administrador ISKF' : u.role === 'editor' ? 'Editor / Comisión Técnica' : 'Sensei ISKF',
          dojoName: u.dojoName || 'Usuario Registrado ISKF',
          province: 'Costa Rica',
          hasActiveAccount: true
        });
      }
    });

    // Garantizar que Sensei Luis Román Navarro (Dojo SEK) esté siempre disponible sin duplicados
    const hasLuisRoman = Array.from(map.values()).some(s => {
      const n = cleanNormName(s.name);
      return n.includes('luis roman') || (s.email && s.email.includes('luis.roman'));
    });

    if (!hasLuisRoman) {
      const sekDojo = dojos.find(d => (d.name || '').toLowerCase().includes('sek') || (d.idName || '').toLowerCase() === 'sek');
      const luisActive = resolveActiveAccount('Sensei Luis Román Navarro', 'luis.roman@sekcostarica.com');
      map.set('luis roman navarro', {
        id: luisActive?.id || (sekDojo ? `${sekDojo._id || sekDojo.id}-roman` : 'sensei-luis-roman-sek'),
        dojoId: (sekDojo?._id || sekDojo?.id)?.toString(),
        name: 'Sensei Luis Román Navarro',
        email: luisActive?.email || 'luis.roman@sekcostarica.com',
        rank: 'Sensei ISKF / Dojo SEK',
        dojoName: sekDojo?.name || 'Dojo SEK',
        province: sekDojo?.province || 'San José',
        hasActiveAccount: Boolean(luisActive)
      });
    }

    // Garantizar que Sensei Andrea Maroto (Dojo SEK) esté también disponible sin duplicados
    const hasAndreaMaroto = Array.from(map.values()).some(s => {
      const n = cleanNormName(s.name);
      return n.includes('andrea maroto') || (s.email && s.email.includes('andrea.maroto'));
    });

    if (!hasAndreaMaroto) {
      const sekDojo = dojos.find(d => (d.name || '').toLowerCase().includes('sek') || (d.idName || '').toLowerCase() === 'sek');
      const andreaActive = resolveActiveAccount('Sensei Andrea Maroto', 'andrea.maroto@sekcostarica.com');
      map.set('andrea maroto', {
        id: andreaActive?.id || (sekDojo ? `${sekDojo._id || sekDojo.id}-maroto` : 'sensei-andrea-maroto-sek'),
        dojoId: (sekDojo?._id || sekDojo?.id)?.toString(),
        name: 'Sensei Andrea Maroto',
        email: andreaActive?.email || 'andrea.maroto@sekcostarica.com',
        rank: 'Sensei ISKF / Dojo SEK',
        dojoName: sekDojo?.name || 'Dojo SEK',
        province: sekDojo?.province || 'San José',
        hasActiveAccount: Boolean(andreaActive)
      });
    }

    // Colocar a Sensei Roy Gatjens (Director Nacional) de primero, luego los usuarios con cuenta activa en BD y el resto alfabéticamente
    const all = Array.from(map.values());
    const royDirector = all.find(s => s.isPermanent || (s.name.toLowerCase().includes('gatjens') && !s.name.toLowerCase().includes('lee')));
    const others = all
      .filter(s => s !== royDirector)
      .sort((a, b) => {
        if (Boolean(a.hasActiveAccount) !== Boolean(b.hasActiveAccount)) {
          return a.hasActiveAccount ? -1 : 1;
        }
        return a.name.localeCompare(b.name, 'es');
      });
    return royDirector ? [royDirector, ...others] : others;
  }, [dojos, activeEvaluatorUsers]);

  // Helper para verificar si un Sensei es el titular o dueño del dojo que se está evaluando.
  // Por reglamento técnico de la ISKF, el Sensei titular no puede evaluar a sus propios alumnos
  // para evitar cualquier conflicto de interés.
  const isDojoOwnerSensei = useCallback((sensei, targetDojo) => {
    if (!sensei || !targetDojo) return false;

    // Coincidencia directa por ID de Dojo
    const targetDojoId = (targetDojo._id || targetDojo.id)?.toString();
    if (sensei.dojoId && targetDojoId && sensei.dojoId === targetDojoId) {
      return true;
    }

    const clean = (val) =>
      String(val || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/^sensei\s+/, '')
        .trim();

    const sName = clean(sensei.name);
    const dSensei = clean(targetDojo.sensei);
    const sEmail = String(sensei.email || '').toLowerCase().trim();
    const dEmail = String(targetDojo.email || '').toLowerCase().trim();

    // Distinción estricta entre Sensei Roy Gatjens y Sensei Roy Lee Gatjens
    const sHasLee = sName.includes('lee');
    const dHasLee = dSensei.includes('lee');
    if (sHasLee !== dHasLee) {
      // Uno es Roy Lee y el otro es Roy padre: no coinciden como titular
    } else if (dSensei && sName) {
      if (dSensei === sName || dSensei.includes(sName) || sName.includes(dSensei)) {
        return true;
      }
    }

    // 2. Coincidencia por correo electrónico registrado del dojo
    if (sEmail && dEmail && sEmail === dEmail) {
      return true;
    }

    // 3. Coincidencia por nombre de dojo (siempre que no sea el Director Nacional permanente)
    const sDojoName = clean(sensei.dojoName);
    const dName = clean(targetDojo.name);
    if (sDojoName && dName && (sDojoName === dName || sDojoName.includes(dName) || dName.includes(sDojoName))) {
      if (!sensei.isPermanent) {
        return true;
      }
    }

    return false;
  }, []);

  // ==========================================
  // CONVOCATORIAS OFICIALES PARA EL DOJO (ETAPAS 1, 2 Y 3)
  // ==========================================
  const [examCalls, setExamCalls] = useState([]);
  const [techCallSearchQuery, setTechCallSearchQuery] = useState('');
  const [techCallSortOrder, setTechCallSortOrder] = useState('date-desc'); // 'date-desc' | 'date-asc' | 'alpha-asc' | 'alpha-desc'
  const [isPastTechCallsExpanded, setIsPastTechCallsExpanded] = useState(false);

  const { activeTechCalls, pastTechCalls, totalFilteredTechCalls } = useMemo(() => {
    const q = techCallSearchQuery.trim().toLowerCase();
    const matchesSearch = (call) => {
      if (!q) return true;
      const titleMatch = (call.title || '').toLowerCase().includes(q);
      const dojoMatch = (call.dojoName || '').toLowerCase().includes(q);
      const senseiMatch = (call.dojoSensei || '').toLowerCase().includes(q);
      const locationMatch = (call.location || '').toLowerCase().includes(q);
      const dateMatch = (call.examDate || '').toLowerCase().includes(q);
      const evaluatorsMatch = (call.evaluators || []).some(e => (e.name || '').toLowerCase().includes(q));
      return titleMatch || dojoMatch || senseiMatch || locationMatch || dateMatch || evaluatorsMatch;
    };

    const getTimestamp = (call) => {
      if (call.examDate) {
        const d = parseCustomDate(call.examDate);
        if (d && !isNaN(d.getTime())) return d.getTime();
      }
      if (call.createdAt) {
        const t = new Date(call.createdAt).getTime();
        if (!isNaN(t)) return t;
      }
      return 0;
    };

    const sortFn = (a, b) => {
      if (techCallSortOrder === 'date-desc') return getTimestamp(b) - getTimestamp(a);
      if (techCallSortOrder === 'date-asc') return getTimestamp(a) - getTimestamp(b);
      if (techCallSortOrder === 'alpha-asc') return (a.title || a.dojoName || '').localeCompare(b.title || b.dojoName || '');
      if (techCallSortOrder === 'alpha-desc') return (b.title || b.dojoName || '').localeCompare(a.title || a.dojoName || '');
      return 0;
    };

    let latestTime = 0;
    examCalls.forEach(c => {
      const t = getTimestamp(c);
      if (t > latestTime) latestTime = t;
    });

    const isPastCall = (call) => {
      if (call.status === 'cerrado') return true;
      if (call.examDate) {
        const d = parseCustomDate(call.examDate);
        if (d) {
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          if (d < today) return true;
        }
      }
      return false;
    };

    const filtered = examCalls.filter(matchesSearch);
    const active = filtered.filter(c => !isPastCall(c)).sort(sortFn);
    const past = filtered.filter(c => isPastCall(c)).sort(sortFn);

    return { activeTechCalls: active, pastTechCalls: past, totalFilteredTechCalls: filtered.length };
  }, [examCalls, techCallSearchQuery, techCallSortOrder]);
  const [isLoadingExamCalls, setIsLoadingExamCalls] = useState(false);
  const [showNewCallModal, setShowNewCallModal] = useState(false);
  const [isCreatingCall, setIsCreatingCall] = useState(false);
  const [createdCallResult, setCreatedCallResult] = useState(null);
  const [copiedCallToken, setCopiedCallToken] = useState(null);
  const [newCallForm, setNewCallForm] = useState({
    title: 'Convocatoria Oficial de Examen Técnico ISKF',
    dojoId: '',
    examDate: formatDateDDMMAAAA(new Date()),
    isMultiDay: false,
    examEndDate: '',
    startTime: '09:00 AM',
    startTimeDay2: '09:00 AM',
    location: '',
    notes: '',
    maxPerBloque: 6,
  });
  const [selectedSenseisForCall, setSelectedSenseisForCall] = useState([]);

  // Selector desplegable con Logo de Dojos dentro del modal Convocar a Examen
  const [isModalDojoDropdownOpen, setIsModalDojoDropdownOpen] = useState(false);
  const [modalDojoSearch, setModalDojoSearch] = useState('');
  const modalDojoDropdownRef = useRef(null);

  const currentModalDojo = useMemo(() => {
    return dojos.find(d => (d._id || d.id) === (newCallForm.dojoId || selectedDojoId)) || dojos[0];
  }, [dojos, newCallForm.dojoId, selectedDojoId]);

  useEffect(() => {
    const handleClickOutsideModalDojo = (e) => {
      if (modalDojoDropdownRef.current && !modalDojoDropdownRef.current.contains(e.target)) {
        setIsModalDojoDropdownOpen(false);
      }
    };
    if (isModalDojoDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutsideModalDojo);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutsideModalDojo);
    };
  }, [isModalDojoDropdownOpen]);

  // Detalle de Convocatoria Activa y Configuración de bloques
  const [selectedCallForDetail, setSelectedCallForDetail] = useState(null);
  const [activeCallDayFilter, setActiveCallDayFilter] = useState(1); // 1 | 2 (Exclusión mutua estricta: nunca 'all')
  const [callReadyStudents, setCallReadyStudents] = useState([]);
  const [dojoAllStudents, setDojoAllStudents] = useState([]);
  const [isLoadingCallStudents, setIsLoadingCallStudents] = useState(false);
  const [studentListFilterTab, setStudentListFilterTab] = useState('promoted'); // 'promoted' | 'unpromoted'
  const [studentSearchQuery, setStudentSearchQuery] = useState('');
  const [isTogglingPromotionId, setIsTogglingPromotionId] = useState(null);
  const [callBloques, setCallBloques] = useState([]);
  const [draggedStudentData, setDraggedStudentData] = useState(null); // { studentId, sourceBloqueId }
  const [dragOverTargetId, setDragOverTargetId] = useState(null); // bloque.id o 'unassigned'
  const [dragOverStudentId, setDragOverStudentId] = useState(null); // stId para intercambio directo
  const [draggedBloqueData, setDraggedBloqueData] = useState(null); // { bloqueId, index }
  const [dragOverBloqueReorderIndex, setDragOverBloqueReorderIndex] = useState(null);
  const [detailMaxPerBloque, setDetailMaxPerBloque] = useState(6);
  const [isUpdatingMaxPerBloque, setIsUpdatingMaxPerBloque] = useState(false);
  const [callDetailSubTab, setCallDetailSubTab] = useState('bloques'); // 'bloques' | 'evaluation' | 'monitor'

  // Las pestañas de evaluación y monitor están siempre disponibles para administradores y convocatorias con bloques o aspirantes
  const _isCallUnlocked = useMemo(() => {
    const hasSchedules = (Array.isArray(callBloques) && callBloques.length > 0) || 
                         (Array.isArray(selectedCallForDetail?.schedules) && selectedCallForDetail.schedules.length > 0);
    const hasAspirants = Array.isArray(selectedCallForDetail?.aspirants) && selectedCallForDetail.aspirants.length > 0;
    return Boolean(selectedCallForDetail && (selectedCallForDetail.isUnlocked || hasSchedules || hasAspirants || true));
  }, [selectedCallForDetail, callBloques]);

  const callEvaluationStudents = useMemo(() => {
    const map = new Map();
    // 1. Indexar primero a todos los estudiantes del dojo con su fotografía y perfil completo
    (dojoAllStudents || []).forEach(s => {
      map.set(String(s._id || s.id), s);
    });
    // 2. Fusionar los estudiantes de la convocatoria asegurando preservar la foto
    (callReadyStudents || []).forEach(s => {
      const sId = String(s._id || s.id);
      const existing = map.get(sId);
      map.set(sId, {
        ...existing,
        ...s,
        photo: s.photo || existing?.photo || existing?.photoUrl || existing?.image || ''
      });
    });
    return Array.from(map.values());
  }, [callReadyStudents, dojoAllStudents]);

  useEffect(() => {
    if (selectedCallForDetail?.maxPerBloque) {
      setDetailMaxPerBloque(Number(selectedCallForDetail.maxPerBloque) || 6);
    }
  }, [selectedCallForDetail?.maxPerBloque]);

  // Refrescar temarios y criterios oficiales automáticamente al ingresar a la mesa de evaluación
  useEffect(() => {
    if (callDetailSubTab === 'evaluation') {
      // Si la convocatoria está cerrada y cuenta con un snapshot histórico, respetar dicho temario inmutable
      if (selectedCallForDetail?.status === 'cerrado' && Array.isArray(selectedCallForDetail?.syllabusSnapshots) && selectedCallForDetail.syllabusSnapshots.length > 0) {
        setSyllabi(selectedCallForDetail.syllabusSnapshots);
        return;
      }
      getExamSyllabi().then(fresh => {
        if (fresh && fresh.length > 0) setSyllabi(fresh);
      }).catch(console.error);
    }
  }, [callDetailSubTab, selectedCallForDetail]);

  const handleChangeMaxPerBloque = async (newVal) => {
    const parsed = parseInt(newVal, 10);
    if (isNaN(parsed) || parsed < 1 || parsed > 50) return;
    setDetailMaxPerBloque(parsed);
    if (!selectedCallForDetail) return;
    const callId = selectedCallForDetail._id || selectedCallForDetail.id;
    if (!callId) return;

    setSelectedCallForDetail(prev => prev ? ({ ...prev, maxPerBloque: parsed }) : null);
    setExamCalls(prev => prev.map(c => ((c._id || c.id) === callId ? { ...c, maxPerBloque: parsed } : c)));

    setIsUpdatingMaxPerBloque(true);
    try {
      const res = await updateExamCallMaxPerBloque({ callId, maxPerBloque: parsed });
      if (!res.success) {
        showAlert(res.error || 'Error al actualizar cupo por bloque.', 'Error', true);
      }
    } catch (err) {
      console.error('Error al actualizar maxPerBloque:', err);
      showAlert('Error de conexión al actualizar cupo por bloque.', 'Error', true);
    } finally {
      setIsUpdatingMaxPerBloque(false);
    }
  };

  // Edición de Senseis Evaluadores en convocatorias creadas
  const [editingTribunalCall, setEditingTribunalCall] = useState(null);
  const [editingSenseisList, setEditingSenseisList] = useState([]);
  const [isUpdatingTribunal, setIsUpdatingTribunal] = useState(false);
  const [customSenseiName, setCustomSenseiName] = useState('');
  const [customSenseiEmail, setCustomSenseiEmail] = useState('');
  const [newCallCustomSenseiName, setNewCallCustomSenseiName] = useState('');
  const [newCallCustomSenseiEmail, setNewCallCustomSenseiEmail] = useState('');

  // Comparador robusto e inteligente para evitar duplicaciones entre Senseis registrados y manuales
  const isSameSensei = useCallback((a, b) => {
    if (!a || !b) return false;
    const emA = String(a.email || '').trim().toLowerCase();
    const emB = String(b.email || '').trim().toLowerCase();
    if (emA && emB && emA === emB) return true;

    const nA = cleanNormName(a.name);
    const nB = cleanNormName(b.name);
    if (!nA || !nB) return false;
    if (nA === nB) return true;

    // Distinción estricta: Sensei Roy Gatjens (padre, Director Nacional) vs Sensei Roy Lee Gatjens (hijo)
    const aHasLee = nA.includes('lee');
    const bHasLee = nB.includes('lee');
    if (aHasLee !== bHasLee) return false;

    // Si ambos comparten al menos 2 palabras clave significativas (ej. "luis" y "roman")
    const wordsA = nA.split(/\s+/).filter(w => w.length > 2);
    const wordsB = nB.split(/\s+/).filter(w => w.length > 2);
    const common = wordsA.filter(w => wordsB.includes(w));
    if (common.length >= 2) return true;
    return false;
  }, []);

  // Lista unificada para la edición del tribunal (incluye disponibles + cualquier sensei manual/invitado convocado)
  const allSenseisForEdit = useMemo(() => {
    const list = [...availableSenseis];
    (editingSenseisList || []).forEach(custom => {
      const exists = list.some(s => isSameSensei(s, custom));
      if (!exists) {
        list.push({
          ...custom,
          isCustom: true
        });
      }
    });
    return list;
  }, [availableSenseis, editingSenseisList, isSameSensei]);

  // Lista unificada para la creación de convocatoria (incluye disponibles + cualquier sensei manual agregado)
  const allSenseisForNewCall = useMemo(() => {
    const list = [...availableSenseis];
    (selectedSenseisForCall || []).forEach(custom => {
      const exists = list.some(s => isSameSensei(s, custom));
      if (!exists) {
        list.push({
          ...custom,
          isCustom: true
        });
      }
    });
    return list;
  }, [availableSenseis, selectedSenseisForCall, isSameSensei]);

  const adminEvaluator = useMemo(() => {
    if (selectedCallForDetail && Array.isArray(selectedCallForDetail.evaluators)) {
      const match = selectedCallForDetail.evaluators.find(e => e.email === currentUser?.email);
      if (match) return match;
      if (selectedCallForDetail.evaluators[0]) return selectedCallForDetail.evaluators[0];
    }
    return {
      name: currentUser?.name || 'Sensei Administrador',
      email: currentUser?.email || 'admin@iskf.cr',
      role: 'Sinodal Administrador',
      token: 'admin'
    };
  }, [selectedCallForDetail, currentUser]);

  // Persistir bloques directamente en MongoDB ante eventos específicos del usuario
  const persistBloquesEvent = useCallback(async (newBloques) => {
    if (!selectedCallForDetail) return;
    const callId = selectedCallForDetail._id || selectedCallForDetail.id;
    if (!callId) return;

    try {
      const schedulePayload = {
        callId,
        schedules: newBloques,
        maxPerBloque: detailMaxPerBloque
      };
      const res = await executeResilientWrite({
        opKey: `technicalExams:schedules:${callId}`,
        module: 'technicalExams',
        actionName: 'technicalExams:saveCallSchedules',
        label: `Bloques de ${selectedCallForDetail.title || 'convocatoria'}`,
        payload: schedulePayload,
        executor: saveCallSchedules
      });
      if (res.success) {
        const nextSchedules = res.schedules || newBloques;
        setSelectedCallForDetail(prev => prev ? ({
          ...prev,
          schedulesCount: newBloques.length,
          schedules: nextSchedules,
          status: res.status || prev.status,
          isUnlocked: res.isUnlocked !== undefined ? Boolean(res.isUnlocked) : prev.isUnlocked
        }) : null);
        setExamCalls(prev => {
          const nextCalls = prev.map(c => {
            if ((c._id || c.id) === callId) {
              return {
                ...c,
                schedulesCount: newBloques.length,
                schedules: nextSchedules,
                status: res.status || c.status,
                isUnlocked: res.isUnlocked !== undefined ? Boolean(res.isUnlocked) : c.isUnlocked
              };
            }
            return c;
          });
          writeDexieCache('technical_calls_all', 'technical_calls', nextCalls);
          return nextCalls;
        });
      }
    } catch (err) {
      console.error('Error al persistir bloques por evento:', err);
    }
  }, [selectedCallForDetail, detailMaxPerBloque]);

  // Estudiantes del dojo que NO están postulados para examen
  const unpromotedDojoStudents = useMemo(() => {
    const readyIds = new Set(callReadyStudents.map(s => s._id || s.id));
    return (dojoAllStudents || []).filter(s => !readyIds.has(s._id || s.id));
  }, [dojoAllStudents, callReadyStudents]);

  // Filtro por búsqueda de nombre o rango y por día (en convocatorias multidía con exclusión mutua estricta: sólo el día activo)
  const filteredReadyStudents = useMemo(() => {
    let list = callReadyStudents;
    if (selectedCallForDetail?.isMultiDay) {
      const targetDay = Number(activeCallDayFilter) === 2 ? 2 : 1;
      list = list.filter(s => (Number(s.examDay) === 2 ? 2 : 1) === targetDay);
    }
    if (!studentSearchQuery.trim()) return list;
    const q = studentSearchQuery.toLowerCase();
    return list.filter(s => 
      (s.name || '').toLowerCase().includes(q) || 
      (s.currentRank || '').toLowerCase().includes(q)
    );
  }, [callReadyStudents, studentSearchQuery, selectedCallForDetail?.isMultiDay, activeCallDayFilter]);

  const filteredUnpromotedStudents = useMemo(() => {
    if (!studentSearchQuery.trim()) return unpromotedDojoStudents;
    const q = studentSearchQuery.toLowerCase();
    return unpromotedDojoStudents.filter(s => 
      (s.name || '').toLowerCase().includes(q) || 
      (s.currentRank || '').toLowerCase().includes(q)
    );
  }, [unpromotedDojoStudents, studentSearchQuery]);

  // Cargar todas las convocatorias vigentes (Dexie instantáneo 0ms + sincronización silenciosa con MongoDB)
  useEffect(() => {
    let isMounted = true;
    readDexieCache('technical_calls_all').then((cachedCalls) => {
      if (isMounted && Array.isArray(cachedCalls) && cachedCalls.length > 0) {
        setExamCalls(cachedCalls);
        setIsLoadingExamCalls(false);
      } else if (isMounted) {
        setIsLoadingExamCalls(true);
      }
    });

    getExamCallsByDojo('all').then(calls => {
      if (isMounted && Array.isArray(calls)) {
        setExamCalls(calls);
        writeDexieCache('technical_calls_all', 'technical_calls', calls);
      }
    }).catch(err => console.error("Error al cargar convocatorias:", err))
      .finally(() => {
        if (isMounted) setIsLoadingExamCalls(false);
      });
    return () => { isMounted = false; };
  }, []);

  // Abrir automáticamente la convocatoria si se pasa initialSelectedCallId desde ruta dedicada
  useEffect(() => {
    if (!initialSelectedCallId) return;
    const currentId = selectedCallForDetail?._id || selectedCallForDetail?.id;
    if (currentId && String(currentId) === String(initialSelectedCallId)) return;

    if (examCalls && examCalls.length > 0) {
      const match = examCalls.find(c => String(c._id || c.id) === String(initialSelectedCallId));
      if (match) {
        handleOpenCallDetail(match);
        return;
      }
    }

    getTechnicalExamCallDetails(initialSelectedCallId).then(res => {
      if (res?.success && res.call) {
        handleOpenCallDetail(res.call);
      }
    }).catch(console.error);
  }, [initialSelectedCallId, examCalls, selectedCallForDetail]);

  // Dropdown selector personalizado de dojos
  const [isDojoDropdownOpen, setIsDojoDropdownOpen] = useState(false);
  const [dojoSearchFilter, setDojoSearchFilter] = useState('');
  const dojoDropdownRef = useRef(null);
  const dojoSearchInputRef = useRef(null);

  // Auto-enfoque al abrir el menú desplegable
  useEffect(() => {
    if (isDojoDropdownOpen) {
      const timer = setTimeout(() => {
        dojoSearchInputRef.current?.focus();
      }, 40);
      return () => clearTimeout(timer);
    }
  }, [isDojoDropdownOpen]);

  // Filtrado exhaustivo por toda la descripción: nombre, provincia, sensei, dirección, etc. (Insensible a tildes y mayúsculas)
  const filteredDojos = useMemo(() => {
    const query = normalizeSearchText(dojoSearchFilter);
    if (!query) return dojos;
    const tokens = query.split(/\s+/).filter(Boolean);

    return dojos.filter((dojo) => {
      const fullText = normalizeSearchText(
        `${dojo.name} ${dojo.province} ${dojo.sensei} ${dojo.address || ''} ${dojo.idName || ''} ${dojo.rank || ''} Dojo Sensei ${dojo.studentCount || 0} alumnos`
      );
      return tokens.every((token) => fullText.includes(token));
    });
  }, [dojos, dojoSearchFilter]);

  // Cerrar selector al hacer clic fuera
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dojoDropdownRef.current && !dojoDropdownRef.current.contains(e.target)) {
        setIsDojoDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);


  // Estudiantes del dojo seleccionado
  const [students, setStudents] = useState([]);
  const [isLoadingStudents, setIsLoadingStudents] = useState(false);
  const [selectedStudentForAspects, setSelectedStudentForAspects] = useState(null);

  // Filtros y búsqueda
  const [searchQuery, setSearchQuery] = useState('');
  const [rankFilter, setRankFilter] = useState('all');
  const [promotionFilter, setPromotionFilter] = useState('all'); // 'all' | 'promoted' | 'not_promoted'
  const [togglingPromotionId, setTogglingPromotionId] = useState(null);
  const [studentSortField, setStudentSortField] = useState('index');
  const [studentSortDirection, setStudentSortDirection] = useState('asc');

  // Conteo de alumnos postulados a examen
  const promotedCount = useMemo(() => {
    return students.filter(s => s.isPromotedForExam).length;
  }, [students]);

  // Filtrado de estudiantes
  const filteredStudents = useMemo(() => {
    return students.filter(student => {
      const matchesSearch = student.name.toLowerCase().includes(searchQuery.toLowerCase().trim());
      const matchesRank = rankFilter === 'all' || student.currentRank === rankFilter;
      const matchesPromotion = promotionFilter === 'all' ||
        (promotionFilter === 'promoted' && Boolean(student.isPromotedForExam)) ||
        (promotionFilter === 'not_promoted' && !student.isPromotedForExam);
      return matchesSearch && matchesRank && matchesPromotion;
    });
  }, [students, searchQuery, rankFilter, promotionFilter]);

  const handleStudentSort = (field) => {
    if (studentSortField === field) {
      setStudentSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setStudentSortField(field);
      setStudentSortDirection('asc');
    }
  };

  const sortedStudents = useMemo(() => {
    const list = filteredStudents.map((s, idx) => ({ ...s, originalIndex: idx + 1 }));
    if (studentSortField === 'index') {
      return studentSortDirection === 'desc' ? list.reverse() : list;
    }

    list.sort((a, b) => {
      let comparison = 0;
      if (studentSortField === 'name') {
        comparison = a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
      } else if (studentSortField === 'rank') {
        comparison = getRankSortOrder(a.currentRank) - getRankSortOrder(b.currentRank);
      } else if (studentSortField === 'birthDate') {
        const timeA = a.birthDate ? (parseCustomDate(a.birthDate)?.getTime() || 0) : 0;
        const timeB = b.birthDate ? (parseCustomDate(b.birthDate)?.getTime() || 0) : 0;
        comparison = timeA - timeB;
      } else if (studentSortField === 'status') {
        const statA = a.isPromotedForExam ? 1 : 0;
        const statB = b.isPromotedForExam ? 1 : 0;
        comparison = statB - statA;
      }
      return studentSortDirection === 'asc' ? comparison : -comparison;
    });

    return list;
  }, [filteredStudents, studentSortField, studentSortDirection]);

  // Manejo de alternancia rápida de Matrícula para Examen (Promoción)
  const handleTogglePromotion = async (student) => {
    const studentId = student._id || student.id;
    const nextState = !student.isPromotedForExam;
    setTogglingPromotionId(studentId);

    // Actualización optimista en memoria
    setStudents(prev => prev.map(s => {
      if ((s._id || s.id) === studentId) {
        return {
          ...s,
          isPromotedForExam: nextState,
          promotedAt: nextState ? new Date().toISOString() : null
        };
      }
      return s;
    }));

    try {
      const res = await toggleStudentExamPromotion(studentId, nextState);
      if (res.success) {
        showAlert(
          nextState 
            ? `Estudiante "${student.name}" matriculado como candidato a examen.` 
            : `Se removió la postulación a examen de "${student.name}".`,
          nextState ? 'Candidato a Examen' : 'Postulación Removida'
        );
      } else {
        // Rollback
        setStudents(prev => prev.map(s => {
          if ((s._id || s.id) === studentId) {
            return {
              ...s,
              isPromotedForExam: !nextState,
              promotedAt: student.promotedAt
            };
          }
          return s;
        }));
        showAlert(res.error || 'No se pudo actualizar el estado de examen.', 'Error', true);
      }
    } catch (err) {
      console.error('Error toggling promotion:', err);
      // Rollback
      setStudents(prev => prev.map(s => {
        if ((s._id || s.id) === studentId) {
          return {
            ...s,
            isPromotedForExam: !nextState,
            promotedAt: student.promotedAt
          };
        }
        return s;
      }));
      showAlert('Error de conexión al guardar el estado.', 'Error', true);
    } finally {
      setTogglingPromotionId(null);
    }
  };

  const areAllFilteredStudentsPromoted = filteredStudents.length > 0 && filteredStudents.every(s => Boolean(s.isPromotedForExam));

  const handleToggleAllPromotion = async (forceState = null) => {
    if (filteredStudents.length === 0) return;
    const shouldPromote = forceState !== null ? forceState : !areAllFilteredStudentsPromoted;
    const targetIds = filteredStudents.map(s => s._id || s.id);
    const count = targetIds.length;
    const actionLabel = shouldPromote ? 'marcar como listos para examen' : 'desmarcar del examen';

    setConfirmModal({
      isOpen: true,
      title: shouldPromote ? '¿Marcar todos para examen?' : '¿Desmarcar todos del examen?',
      message: `Se van a ${actionLabel} a ${count} estudiante(s) ${searchQuery || rankFilter !== 'all' || promotionFilter !== 'all' ? 'que coinciden con los filtros actuales' : `de ${selectedDojo?.name}`}. ¿Deseas continuar?`,
      confirmText: shouldPromote ? 'Marcar Todos' : 'Desmarcar Todos',
      isDanger: !shouldPromote,
      onConfirm: async () => {
        setIsBatchUpdatingStudents(true);
        const previousStudents = [...students];
        setStudents(prev => prev.map(s => {
          const sid = s._id || s.id;
          if (targetIds.includes(sid)) {
            return { ...s, isPromotedForExam: shouldPromote };
          }
          return s;
        }));

        try {
          const res = await toggleAllStudentsExamPromotion(selectedDojoId, shouldPromote, targetIds);
          if (res.success) {
            showAlert(
              shouldPromote 
                ? `Se han marcado ${res.modifiedCount || count} estudiante(s) listos para la examinación.` 
                : `Se han desmarcado ${res.modifiedCount || count} estudiante(s) de la examinación.`,
              'Actualización Exitosa'
            );
          } else {
            setStudents(previousStudents);
            showAlert(res.error || 'Error al actualizar a los estudiantes.', 'Error', true);
          }
        } catch (err) {
          setStudents(previousStudents);
          console.error(err);
          showAlert('Error de conexión al actualizar a los estudiantes.', 'Error', true);
        } finally {
          setIsBatchUpdatingStudents(false);
        }
      }
    });
  };

  // ==========================================
  // ESTADO DE EVALUACIÓN EN TATAMI DINÁMICO
  // ==========================================
  const activeSyllabus = useMemo(() => {
    if (!syllabi || syllabi.length === 0) return null;
    return syllabi.find(s => (s._id || s.id) === selectedSyllabusId) || syllabi[0];
  }, [syllabi, selectedSyllabusId]);

  const dynamicTechniques = useMemo(() => {
    return generateExamTechniques(activeSyllabus);
  }, [activeSyllabus]);

  const [examTechniques, setExamTechniques] = useState(dynamicTechniques);
  const [activeTechniqueIndex, setActiveTechniqueIndex] = useState(0);
  const [tatamiBatchIndex, setTatamiBatchIndex] = useState(0);
  const [tatamiScores, setTatamiScores] = useState({}); // { [studentId]: { [techniqueId]: { [rubricId]: score (1-5) } } }
  const [tatamiObservations, setTatamiObservations] = useState({}); // { [studentId]: { [techniqueId]: string } }

  // ==========================================
  // TRIBUNAL EVALUADOR MULTI-SENSEI (1 A 5 SENSEIS)
  // ==========================================
  const initialTribunal = useMemo(() => {
    const list = [];
    const mainSenseiName = currentUser?.name || 'Sensei Principal ISKF';
    const mainSenseiEmail = currentUser?.email || 'sensei.principal@iskf.cr';
    list.push({ name: mainSenseiName, email: mainSenseiEmail, role: 'Sensei Principal' });
    list.push({ name: 'Sensei Carlos Artavia', email: 'carlos.artavia@iskf.cr', role: 'Sinodal 1' });
    list.push({ name: 'Sensei Laura Brenes', email: 'laura.brenes@iskf.cr', role: 'Sinodal 2' });
    return list;
  }, [currentUser]);

  const [tribunalSenseis, setTribunalSenseis] = useState(initialTribunal);
  const [activeEvaluatorName, setActiveEvaluatorName] = useState(() => currentUser?.name || 'Sensei Principal ISKF');
  const [activeEvaluatorEmail, setActiveEvaluatorEmail] = useState(() => currentUser?.email || 'sensei.principal@iskf.cr');
  const [isTribunalModalOpen, setIsTribunalModalOpen] = useState(false);
  const [newTribunalName, setNewTribunalName] = useState('');
  const [newTribunalRole, setNewTribunalRole] = useState('Sinodal');

  // ==========================================
  // MESA DE CONSOLIDACIÓN Y DICTAMEN CON IA
  // ==========================================
  const [isConsolidationModalOpen, setIsConsolidationModalOpen] = useState(false);
  const [isLoadingConsolidation, setIsLoadingConsolidation] = useState(false);
  const [consolidationDataByStudent, setConsolidationDataByStudent] = useState({});
  const [aiSynthesizingId, setAiSynthesizingId] = useState(null);
  const [isSynthesizingAll, setIsSynthesizingAll] = useState(false);
  const [isSavingConsolidationId, setIsSavingConsolidationId] = useState(null);
  const [expandedObservationsStudentId, setExpandedObservationsStudentId] = useState(null);
  const [consolidatedVerdictsByStudent, setConsolidatedVerdictsByStudent] = useState({});

  // Sincronizar técnicas cuando cambie el temario activo
  useEffect(() => {
    setExamTechniques(dynamicTechniques);
    setActiveTechniqueIndex(0);
  }, [dynamicTechniques]);

  // Cargar evaluaciones técnicas guardadas en MongoDB para el dojo seleccionado y el Sensei activo
  useEffect(() => {
    if (!selectedDojoId) return;

    let isMounted = true;
    setIsLoadingEvaluations(true);

    // Cargar tanto las notas del evaluador activo como los dictámenes consolidados
    Promise.all([
      getTechnicalEvaluationsByDojo(selectedDojoId, selectedSyllabusId, activeEvaluatorEmail),
      getConsolidatedEvaluationsByDojo(selectedDojoId, selectedSyllabusId)
    ]).then(([evals, consolidations]) => {
      if (!isMounted) return;
      const map = {};
      const loadedScores = {};
      const loadedObservations = {};

      evals.forEach(e => {
        map[e.studentId] = e;
        if (e.scores && typeof e.scores === 'object') {
          loadedScores[e.studentId] = e.scores;
        }
        if (e.observations && typeof e.observations === 'object') {
          loadedObservations[e.studentId] = e.observations;
        }
      });

      const verdictsMap = {};
      (consolidations || []).forEach(c => {
        verdictsMap[c.studentId] = c;
      });
      setConsolidatedVerdictsByStudent(verdictsMap);

      setEvaluationsByStudent(map);
      setTatamiScores(loadedScores);
      setTatamiObservations(loadedObservations);
    }).catch(err => {
      console.error("Error cargando evaluaciones técnicas desde MongoDB:", err);
    }).finally(() => {
      if (isMounted) setIsLoadingEvaluations(false);
    });

    return () => { isMounted = false; };
  }, [selectedDojoId, selectedSyllabusId, activeEvaluatorEmail]);

  // Cambiar de Sensei evaluador en este dispositivo
  const handleSwitchEvaluator = async (sensei) => {
    setActiveEvaluatorName(sensei.name);
    setActiveEvaluatorEmail(sensei.email);
    if (!selectedDojoId) return;
    setIsLoadingEvaluations(true);
    try {
      const evals = await getTechnicalEvaluationsByDojo(selectedDojoId, selectedSyllabusId, sensei.email);
      const loadedScores = {};
      const loadedObservations = {};
      evals.forEach(e => {
        if (e.scores && typeof e.scores === 'object') loadedScores[e.studentId] = e.scores;
        if (e.observations && typeof e.observations === 'object') loadedObservations[e.studentId] = e.observations;
      });
      setTatamiScores(loadedScores);
      setTatamiObservations(loadedObservations);
    } catch (err) {
      console.error("Error al alternar evaluador:", err);
    } finally {
      setIsLoadingEvaluations(false);
    }
  };

  // Agregar nuevo Sensei al Tribunal (máximo 5)
  const handleAddTribunalSensei = () => {
    const trimmed = newTribunalName.trim();
    if (!trimmed) {
      showAlert('Por favor ingresa el nombre del Sensei.', 'Atención', true);
      return;
    }
    if (tribunalSenseis.length >= 5) {
      showAlert('El tribunal colegiado tiene un límite máximo de 5 Senseis evaluadores.', 'Límite de Tribunal', true);
      return;
    }
    const cleanEmail = `sensei.${trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@iskf.cr`;
    const newMember = {
      name: trimmed,
      email: cleanEmail,
      role: newTribunalRole || `Sinodal ${tribunalSenseis.length}`
    };
    setTribunalSenseis(prev => [...prev, newMember]);
    setNewTribunalName('');
  };

  // Remover Sensei del Tribunal (mínimo 1)
  const handleRemoveTribunalSensei = (emailToRemove) => {
    if (tribunalSenseis.length <= 1) {
      showAlert('El tribunal debe contar con al menos un Sensei evaluador.', 'Atención', true);
      return;
    }
    setTribunalSenseis(prev => prev.filter(s => s.email !== emailToRemove));
    if (activeEvaluatorEmail === emailToRemove) {
      const remaining = tribunalSenseis.filter(s => s.email !== emailToRemove);
      if (remaining[0]) {
        handleSwitchEvaluator(remaining[0]);
      }
    }
  };

  // Guardar permanentemente en MongoDB las notas de el bloque / grupo evaluado para el Sensei Activo
  const handleSaveTatamiScores = async () => {
    if (!selectedDojo) {
      showAlert('Por favor selecciona un dojo válido.', 'Atención', true);
      return;
    }

    if (currentTatamiGroup.length === 0) {
      showAlert('No hay estudiantes en este bloque para guardar.', 'Atención', true);
      return;
    }

    setIsSavingScores(true);
    try {
      const batchData = currentTatamiGroup.map(st => {
        const studentId = st._id || st.id;
        const sScores = tatamiScores[studentId] || {};
        const sObservations = tatamiObservations[studentId] || {};
        const overall = getStudentOverallExam(studentId);

        const averages = {};
        examTechniques.forEach(tech => {
          const avg = getStudentTechniqueScore(studentId, tech);
          if (avg !== null) averages[tech.id] = Number(avg);
        });

        return {
          studentId,
          studentName: st.name,
          studentRank: st.currentRank,
          targetRank: activeSyllabus?.targetRank || st.currentRank,
          scores: sScores,
          observations: sObservations,
          techniqueAverages: averages,
          percentage: overall.pct,
          pointsEarned: overall.points,
          pointsPossible: overall.totalMax,
          isPassed: overall.isPassed
        };
      });

      const res = await saveTatamiBatchScores({
        dojoId: selectedDojo._id || selectedDojo.id,
        dojoName: selectedDojo.name,
        syllabusId: activeSyllabus?._id || activeSyllabus?.id,
        syllabusName: activeSyllabus?.name || 'Temario Oficial ISKF',
        targetRank: activeSyllabus?.targetRank || '10° Kyu (Cinta Blanca)',
        evaluatorName: activeEvaluatorName,
        evaluatorEmail: activeEvaluatorEmail,
        batchScoresByStudent: batchData
      });

      if (res.success) {
        setEvaluationsByStudent(prev => {
          const updated = { ...prev };
          batchData.forEach(item => {
            updated[item.studentId] = {
              ...(updated[item.studentId] || {}),
              studentId: item.studentId,
              studentName: item.studentName,
              studentRank: item.studentRank,
              targetRank: item.targetRank,
              syllabusName: activeSyllabus?.name || 'Temario Oficial ISKF',
              scores: item.scores,
              observations: item.observations,
              techniqueAverages: item.techniqueAverages,
              percentage: item.percentage,
              pointsEarned: item.pointsEarned,
              pointsPossible: item.pointsPossible,
              isPassed: item.isPassed,
              evaluatorName: activeEvaluatorName,
              evaluatorEmail: activeEvaluatorEmail,
              evaluatedAt: new Date().toISOString()
            };
          });
          return updated;
        });

        showAlert(
          `¡Notas de ${activeEvaluatorName} guardadas con éxito en MongoDB! El tribunal acumula las evaluaciones de cada Sensei para promediar y consolidar con IA al finalizar.`,
          'Evaluación de Sensei Guardada'
        );
      } else {
        showAlert(res.error || 'Ocurrió un error al guardar en la base de datos.', 'Error', true);
      }
    } catch (err) {
      console.error('Error al guardar notas de tatami:', err);
      showAlert('Error de conexión al guardar en la base de datos.', 'Error', true);
    } finally {
      setIsSavingScores(false);
    }
  };

  // Abrir Mesa de Consolidación y Dictamen del Tribunal con IA
  const handleOpenConsolidation = async (openModal = false) => {
    if (!selectedDojo) {
      if (openModal) showAlert('Por favor selecciona un dojo válido.', 'Atención', true);
      return;
    }
    if (openModal) setIsConsolidationModalOpen(true);
    setIsLoadingConsolidation(true);
    try {
      const targetList = candidateStudents.length > 0 ? candidateStudents : students;
      const studentIds = targetList.map(s => s._id || s.id);
      const [allEvalsRes, existingConsolidations] = await Promise.all([
        getAllSenseiEvaluationsForTatami({
          dojoId: selectedDojo._id || selectedDojo.id,
          syllabusId: activeSyllabus?._id || activeSyllabus?.id,
          studentIds,
          callId: selectedCallForDetail?._id || selectedCallForDetail?.id || null
        }),
        getConsolidatedEvaluationsByDojo(
          selectedDojo._id || selectedDojo.id,
          activeSyllabus?._id || activeSyllabus?.id
        )
      ]);

      const existingMap = {};
      (existingConsolidations || []).forEach(c => {
        existingMap[c.studentId] = c;
      });

      const merged = {};
      targetList.forEach(st => {
        const sId = st._id || st.id;
        const evData = allEvalsRes.success && allEvalsRes.byStudent ? (allEvalsRes.byStudent[sId] || { evaluations: [] }) : { evaluations: [] };
        const existing = existingMap[sId] || null;

        let evals = evData.evaluations || [];
        if (evals.length === 0 && existing && Array.isArray(existing.evaluators) && existing.evaluators.length > 0) {
          evals = existing.evaluators.map(ev => ({
            evaluatorName: ev.evaluatorName,
            evaluatorEmail: ev.evaluatorEmail,
            percentage: ev.percentage,
            isPassed: ev.isPassed,
            scores: existing.averagedScores || {},
            techniqueAverages: existing.averagedTechniqueScores || {},
            phaseNotes: {
              kihon: existing.aiConsolidatedSummary || '',
              kata: '',
              kumite: ''
            }
          }));
        }

        // Promedio colegiado calculado estrictamente entre las tres fases finales: Kihon, Kata y Kumite
        const consolidatedPhases = getStudentConsolidatedPhases(evals, examTechniques);
        const phaseAveragesList = [
          consolidatedPhases.kihon?.average,
          consolidatedPhases.kata?.average,
          consolidatedPhases.kumite?.average
        ].filter(v => typeof v === 'number' && v > 0);

        let avgPct = 0;
        if (phaseAveragesList.length > 0) {
          avgPct = Math.round(phaseAveragesList.reduce((sum, v) => sum + v, 0) / phaseAveragesList.length);
        } else if (evals.length > 0) {
          avgPct = Math.round(evals.reduce((sum, e) => sum + (e.percentage || 0), 0) / evals.length);
        } else if (existing) {
          avgPct = existing.overallPercentage || 0;
        }

        // Agrupar observaciones de los Senseis por fase (Kihon, Kata, Kumite) y por técnica
        const rawObs = {};
        evals.forEach(ev => {
          // 1. Observaciones condensadas por fase
          if (ev.phaseNotes && typeof ev.phaseNotes === 'object') {
            Object.entries(ev.phaseNotes).forEach(([phaseKey, text]) => {
              if (text && String(text).trim().length > 0) {
                const phaseId = `fase_${phaseKey}`;
                if (!rawObs[phaseId]) rawObs[phaseId] = [];
                rawObs[phaseId].push({
                  evaluatorName: ev.evaluatorName || 'Sensei',
                  observation: text.trim()
                });
              }
            });
          } else if (ev.notes && String(ev.notes).trim().length > 0) {
            // Retrocompatibilidad con notas generales antiguas
            if (!rawObs['fase_kihon']) rawObs['fase_kihon'] = [];
            rawObs['fase_kihon'].push({
              evaluatorName: ev.evaluatorName || 'Sensei',
              observation: ev.notes.trim()
            });
          }

          // 2. Observaciones por técnica específica si las hubiera
          if (ev.observations && typeof ev.observations === 'object') {
            Object.entries(ev.observations).forEach(([techId, text]) => {
              if (text && String(text).trim().length > 0) {
                if (!rawObs[techId]) rawObs[techId] = [];
                rawObs[techId].push({
                  evaluatorName: ev.evaluatorName || 'Sensei',
                  observation: String(text).trim()
                });
              }
            });
          }
        });

        merged[sId] = {
          student: st,
          evaluations: evals,
          evaluatorCount: evals.length,
          phaseScores: {
            kihon: consolidatedPhases.kihon?.average || 0,
            kata: consolidatedPhases.kata?.average || 0,
            kumite: consolidatedPhases.kumite?.average || 0
          },
          averagePercentage: avgPct,
          isPassed: avgPct >= 70,
          rawObservations: rawObs,
          aiSummary: existing?.aiConsolidatedSummary || '',
          isSaved: Boolean(existing?.aiConsolidatedSummary)
        };
      });

      setConsolidationDataByStudent(merged);
    } catch (err) {
      console.error("Error al preparar consolidación del tribunal:", err);
      showAlert("Error al recopilar las evaluaciones del tribunal.", "Error", true);
    } finally {
      setIsLoadingConsolidation(false);
    }
  };
  handleOpenConsolidationRef.current = handleOpenConsolidation;

  // Generar con IA el dictamen unificado para un aspirante (solo Administrador; evita resincronizar si no hay cambios nuevos)
  const handleGenerateStudentAISynthesis = async (studentId, { force = false } = {}) => {
    if (!isAdmin) return { skipped: true };
    const item = consolidationDataByStudent[studentId];
    if (!item) return { skipped: true };

    const notesList = [];
    Object.entries(item.rawObservations || {}).forEach(([techId, list]) => {
      let techName = techId;
      if (techId === 'fase_kihon') techName = 'Kihon';
      else if (techId === 'fase_kata') techName = 'Kata';
      else if (techId === 'fase_kumite') techName = 'Kumite';
      else if (techId === 'fase_aspectos') techName = 'Aspectos Técnicos';
      else {
        const techObj = examTechniques.find(t => t.id === techId);
        techName = techObj?.name || techId;
      }
      list.forEach(obs => {
        notesList.push({
          evaluatorName: obs.evaluatorName,
          techniqueName: techName,
          observation: obs.observation
        });
      });
    });

    const aggregatedTechAvgs = {};
    const techCounts = {};
    const aggregatedScores = {};
    const scoreCounts = {};

    (item.evaluations || []).forEach(ev => {
      Object.entries(ev.techniqueAverages || {}).forEach(([tId, avg]) => {
        if (typeof avg === 'number') {
          aggregatedTechAvgs[tId] = (aggregatedTechAvgs[tId] || 0) + avg;
          techCounts[tId] = (techCounts[tId] || 0) + 1;
        }
      });
      Object.entries(ev.scores || {}).forEach(([sKey, val]) => {
        if (typeof val === 'number') {
          aggregatedScores[sKey] = (aggregatedScores[sKey] || 0) + val;
          scoreCounts[sKey] = (scoreCounts[sKey] || 0) + 1;
        }
      });
    });
    Object.keys(aggregatedTechAvgs).forEach(tId => {
      aggregatedTechAvgs[tId] = Math.round(aggregatedTechAvgs[tId] / techCounts[tId]);
    });
    Object.keys(aggregatedScores).forEach(sKey => {
      aggregatedScores[sKey] = Math.round(aggregatedScores[sKey] / scoreCounts[sKey]);
    });

    const currentSignature = JSON.stringify({
      notes: notesList.map(n => `${n.evaluatorName}|${n.techniqueName}|${String(n.observation || '').trim()}`).sort(),
      scores: Object.entries(aggregatedScores).sort(([a], [b]) => a.localeCompare(b))
    });

    if (!force && item.aiSummary && item.aiSourceSignature === currentSignature) {
      return { skipped: true, unchanged: true };
    }

    setAiSynthesizingId(studentId);
    try {
      const res = await synthesizeSenseiObservationsWithAI({
        studentName: item.student.name,
        targetRank: item.consolidation?.promotedRank || item.student?.targetRank || item.student?.currentRank || activeSyllabus?.targetRank || '8° Kyu (Cinta Naranja)',
        syllabusName: activeSyllabus?.name || 'Temario Oficial ISKF',
        averagedPercentage: item.averagePercentage,
        isPassed: item.isPassed,
        senseiObservations: notesList,
        scores: aggregatedScores,
        techniqueAverages: aggregatedTechAvgs,
        techniques: activeSyllabus?.techniques || [],
        technicalAspects: activeSyllabus?.technicalAspects || []
      });

      if (res.success && res.summary) {
        setConsolidationDataByStudent(prev => ({
          ...prev,
          [studentId]: {
            ...prev[studentId],
            aiSummary: res.summary,
            aiSourceSignature: currentSignature
          }
        }));
        return { skipped: false, updated: true };
      } else {
        showAlert(res.error || 'No se pudo generar la síntesis con IA', 'Atención', true);
        return { skipped: false, error: true };
      }
    } catch (err) {
      console.error("Error generando dictamen con IA:", err);
      showAlert("Error de conexión al generar la síntesis con IA.", "Error", true);
      return { skipped: false, error: true };
    } finally {
      setAiSynthesizingId(null);
    }
  };

  // Generar con IA para todos los aspirantes convocados (solo Administrador; omite los que no tienen cambios nuevos)
  const handleGenerateAllAISyntheses = async () => {
    if (!isAdmin) return;
    setIsSynthesizingAll(true);
    try {
      for (const st of candidateStudents) {
        const sId = st._id || st.id;
        await handleGenerateStudentAISynthesis(sId, { force: false });
      }
    } finally {
      setIsSynthesizingAll(false);
    }
  };

  // Oficializar y guardar en MongoDB el dictamen final del tribunal
  const handleSaveStudentConsolidatedVerdict = async (studentId) => {
    const item = consolidationDataByStudent[studentId];
    if (!item) return;

    setIsSavingConsolidationId(studentId);
    try {
      const evaluatorsList = (item.evaluations || []).map(e => ({
        evaluatorName: e.evaluatorName,
        evaluatorEmail: e.evaluatorEmail,
        percentage: e.percentage,
        isPassed: e.isPassed
      }));

      const res = await saveConsolidatedVerdict({
        studentId,
        studentName: item.student.name,
        studentRank: item.student.currentRank,
        targetRank: item.consolidation?.promotedRank || item.student?.targetRank || item.student?.currentRank || activeSyllabus?.targetRank || '8° Kyu (Cinta Naranja)',
        dojoId: selectedDojo._id || selectedDojo.id,
        dojoName: selectedDojo.name,
        syllabusId: activeSyllabus?._id || activeSyllabus?.id,
        syllabusName: activeSyllabus?.name || 'Temario Oficial ISKF',
        evaluators: evaluatorsList,
        phaseScores: item.phaseScores || {},
        technicalPercentage: item.averagePercentage,
        martialAdjustment: item.martialAdjustment || 0,
        martialAdjustmentReason: item.martialAdjustmentReason || '',
        overallPercentage: Math.min(100, Math.max(0, (item.averagePercentage || 0) + (item.martialAdjustment || 0))),
        isPassed: ((item.averagePercentage || 0) + (item.martialAdjustment || 0)) >= 70,
        rawObservationsByTechnique: item.rawObservations,
        aiConsolidatedSummary: item.aiSummary || '',
        consolidatedBy: currentUser?.name || activeEvaluatorName || 'Comisión Técnica ISKF'
      });

      if (res.success) {
        setConsolidationDataByStudent(prev => ({
          ...prev,
          [studentId]: {
            ...prev[studentId],
            isSaved: true
          }
        }));
        setConsolidatedVerdictsByStudent(prev => ({
          ...prev,
          [studentId]: {
            studentId,
            overallPercentage: item.averagePercentage,
            aiConsolidatedSummary: item.aiSummary || '',
            consolidatedBy: currentUser?.name || activeEvaluatorName || 'Comisión Técnica ISKF'
          }
        }));
        showAlert(`¡Dictamen oficial registrado en base de datos para ${item.student.name}!`, 'Dictamen Oficializado');
      } else {
        showAlert(res.error || 'Error al guardar dictamen.', 'Error', true);
      }
    } catch (err) {
      console.error("Error guardando dictamen consolidado:", err);
      showAlert("Error al guardar en base de datos.", "Error", true);
    } finally {
      setIsSavingConsolidationId(null);
    }
  };

  const handleAddCustomSenseiToNewCall = () => {
    const name = newCallCustomSenseiName.trim();
    if (!name) {
      showAlert('Por favor ingresa el nombre del Sensei.', 'Dato Requerido', true);
      return;
    }
    if (selectedSenseisForCall.length >= 5) {
      showAlert('El tribunal colegiado permite un máximo de 5 Senseis convocados.', 'Límite Máximo', true);
      return;
    }
    const cleanName = name.startsWith('Sensei ') ? name : `Sensei ${name}`;
    const email = newCallCustomSenseiEmail.trim() || `sensei.${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@iskf.cr`;
    const newSensei = {
      id: `custom-${Date.now()}`,
      name: cleanName,
      email: email.toLowerCase(),
      role: `Sinodal ${selectedSenseisForCall.length + 1}`,
      dojoName: 'Sensei Invitado / Sinodal',
      province: 'Costa Rica',
      isCustom: true
    };
    setSelectedSenseisForCall(prev => [...prev, newSensei]);
    setNewCallCustomSenseiName('');
    setNewCallCustomSenseiEmail('');
  };

  // Abrir modal para crear nueva convocatoria oficial
  const handleOpenNewCallModal = () => {
    setCreatedCallResult(null);
    setIsModalDojoDropdownOpen(false);
    setModalDojoSearch('');
    const targetDojo = selectedDojo || dojos[0];
    const initialSenseis = [];

    // Sensei Roy Gatjens como Director Nacional de la ISKF siempre preside el tribunal.
    // Por directiva ISKF, Sensei Roy Gatjens puede calificar solo (1 evaluador) o acompañado
    // de 1 a 4 sinodales opcionales según decida el administrador al convocar.
    const royGatjens = availableSenseis.find(s => s.name.toLowerCase().includes('gatjens') && !s.name.toLowerCase().includes('lee')) || {
      id: 'sensei-roy-gatjens',
      name: 'Sensei Roy Gatjens',
      email: 'roygatjens@iskf.cr',
      rank: 'Director Nacional ISKF / 7° Dan',
      role: 'Director Nacional / Sinodal Principal',
      dojoName: 'Honbu Dojo ISKF Costa Rica',
      isPermanent: true
    };
    initialSenseis.push(royGatjens);

    setSelectedSenseisForCall(initialSenseis);
    setNewCallForm({
      title: targetDojo ? `Convocatoria Oficial de Examen Técnico — ${targetDojo.name}` : 'Examen Técnico ISKF',
      dojoId: targetDojo?._id || targetDojo?.id || selectedDojoId,
      examDate: formatDateDDMMAAAA(new Date()),
      startTime: '09:00 AM',
      location: targetDojo?.location || targetDojo?.address || '',
      notes: '',
      maxPerBloque: 6,
    });
    setShowNewCallModal(true);
  };

  // Crear una nueva convocatoria oficial de examen y matricular los aspirantes listos
  const handleCreateExamCall = async (e) => {
    e.preventDefault();
    const targetDojoId = newCallForm.dojoId || selectedDojoId;
    const targetDojo = dojos.find(d => (d._id || d.id) === targetDojoId) || selectedDojo;

    if (!targetDojoId || !targetDojo) {
      showAlert('Por favor selecciona el Dojo donde se realizará el examen.', 'Atención', true);
      return;
    }

    // Filtrar para excluir cualquier Sensei titular del dojo a evaluar
    const validSenseis = (selectedSenseisForCall || []).filter(s => !isDojoOwnerSensei(s, targetDojo));

    if (validSenseis.length === 0) {
      showAlert('Por favor convoca entre 1 y 5 Senseis evaluadores. El Sensei titular del dojo a evaluar no puede evaluarse a sí mismo.', 'Tribunal Requerido', true);
      return;
    }

    setIsCreatingCall(true);
    try {
      const evaluatorsList = validSenseis.slice(0, 5).map((s, idx) => ({
        name: s.name,
        email: s.email,
        role: idx === 0 ? 'Sinodal Principal' : `Sinodal ${idx + 1}`
      }));

      const res = await createTechnicalExamCall({
        dojoId: targetDojo._id || targetDojo.id,
        title: newCallForm.title,
        examDate: newCallForm.examDate,
        isMultiDay: Boolean(newCallForm.isMultiDay),
        examEndDate: newCallForm.examEndDate,
        startTime: newCallForm.startTime,
        startTimeDay2: newCallForm.startTimeDay2,
        location: newCallForm.location || targetDojo.location || targetDojo.address || '',
        notes: newCallForm.notes,
        evaluators: evaluatorsList,
        syllabusIds: [selectedSyllabusId],
        maxPerBloque: Number(newCallForm.maxPerBloque) > 0 ? Number(newCallForm.maxPerBloque) : 6
      });

      if (res.success) {
        setShowNewCallModal(false);
        setCreatedCallResult(null);
        setSelectedCallForDetail(null);
        const calls = await getExamCallsByDojo('all');
        setExamCalls(calls || []);
      } else {
        showAlert(res.error || 'Error al crear la convocatoria.', 'Error', true);
      }
    } catch (err) {
      console.error(err);
      showAlert('Error al conectar con el servidor.', 'Error', true);
    } finally {
      setIsCreatingCall(false);
    }
  };

  // Abrir modal de edición de Senseis del Tribunal Evaluador para una convocatoria creada
  const handleOpenEditTribunal = (call) => {
    if (!call) return;
    setEditingTribunalCall(call);
    const existing = Array.isArray(call.evaluators) ? call.evaluators : [];
    const callDojo = dojos.find(d => (d._id || d.id)?.toString() === (call.dojoId?._id || call.dojoId)?.toString()) || selectedDojo;
    
    // Normalizar lista de senseis actuales mapeándolos con availableSenseis si existe coincidencia
    let currentList = existing.map((ev, idx) => {
      const match = availableSenseis.find(s => isSameSensei(s, ev));
      return match || {
        name: ev.name || `Sensei ${idx + 1}`,
        email: ev.email || `sensei_${idx + 1}@iskf.cr`,
        role: ev.role || (idx === 0 ? 'Director Nacional / Sinodal Principal' : `Sinodal ${idx + 1}`),
        dojoName: 'Dojo Convocado',
        province: 'Costa Rica',
        token: ev.token
      };
    });

    // Excluir al sensei titular del dojo evaluado para evitar conflicto de interés
    currentList = currentList.filter(s => !isDojoOwnerSensei(s, callDojo));

    // Asegurar que Sensei Roy Gatjens (Director Nacional) siempre esté convocado
    const roy = availableSenseis.find(s => s.name.toLowerCase().includes('gatjens') && !s.name.toLowerCase().includes('lee')) || {
      name: 'Sensei Roy Gatjens',
      email: 'roygatjens@iskf.cr',
      role: 'Director Nacional / Sinodal Principal',
      isPermanent: true
    };
    if (!currentList.some(s => s.name.toLowerCase().includes('gatjens') && !s.name.toLowerCase().includes('lee'))) {
      currentList.unshift(roy);
    }

    setEditingSenseisList(currentList);
    setCustomSenseiName('');
    setCustomSenseiEmail('');
  };

  const handleToggleSenseiForEdit = (sensei) => {
    const isDirector = Boolean(sensei.isPermanent || (sensei.name.toLowerCase().includes('gatjens') && !sensei.name.toLowerCase().includes('lee')));
    if (isDirector) return; // Sensei Roy Gatjens es inamovible en la mesa colegiada

    const callDojo = dojos.find(d => (d._id || d.id)?.toString() === (editingTribunalCall?.dojoId?._id || editingTribunalCall?.dojoId)?.toString()) || selectedDojo;
    if (isDojoOwnerSensei(sensei, callDojo)) {
      showAlert(`Sensei ${sensei.name} es el titular del dojo a evaluar y no puede formar parte del tribunal examinador de sus propios alumnos.`, 'Conflicto de Interés', true);
      return;
    }

    const isAlready = editingSenseisList.some(s => isSameSensei(s, sensei));

    if (isAlready) {
      if (editingSenseisList.length <= 1) {
        showAlert('El tribunal debe contar con al menos 1 Sensei evaluador.', 'Atención', true);
        return;
      }
      setEditingSenseisList(prev => prev.filter(s => !isSameSensei(s, sensei)));
    } else {
      if (editingSenseisList.length >= 5) {
        showAlert('El tribunal colegiado permite un máximo de 5 Senseis evaluadores.', 'Límite Máximo', true);
        return;
      }
      setEditingSenseisList(prev => [...prev, sensei]);
    }
  };

  const handleAddCustomSenseiToEdit = () => {
    const name = customSenseiName.trim();
    if (!name) {
      showAlert('Por favor ingresa el nombre del Sensei.', 'Dato Requerido', true);
      return;
    }
    if (editingSenseisList.length >= 5) {
      showAlert('El tribunal colegiado permite un máximo de 5 Senseis evaluadores.', 'Límite Máximo', true);
      return;
    }
    const email = customSenseiEmail.trim() || `sensei.${name.toLowerCase().replace(/[^a-z0-9]+/g, '.')}@iskf.cr`;
    const cleanName = name.startsWith('Sensei ') ? name : `Sensei ${name}`;
    const newSensei = {
      name: cleanName,
      email: email.toLowerCase(),
      role: `Sinodal ${editingSenseisList.length + 1}`,
      dojoName: 'Sensei Invitado / Sinodal',
      province: 'Costa Rica'
    };

    const callDojo = dojos.find(d => (d._id || d.id)?.toString() === (editingTribunalCall?.dojoId?._id || editingTribunalCall?.dojoId)?.toString()) || selectedDojo;
    if (isDojoOwnerSensei(newSensei, callDojo)) {
      showAlert(`El Sensei ${cleanName} es titular del dojo a evaluar y no puede agregarse al tribunal.`, 'Conflicto de Interés', true);
      return;
    }

    setEditingSenseisList(prev => [...prev, newSensei]);
    setCustomSenseiName('');
    setCustomSenseiEmail('');
  };

  const handleSaveEditedTribunal = async () => {
    if (!editingTribunalCall) return;
    if (editingSenseisList.length < 1 || editingSenseisList.length > 5) {
      showAlert('El tribunal debe contar con entre 1 y 5 Senseis evaluadores.', 'Tribunal Inválido', true);
      return;
    }
    setIsUpdatingTribunal(true);
    try {
      const callId = editingTribunalCall._id || editingTribunalCall.id;
      const res = await updateExamCallSchedulesAndEvaluators({
        callId,
        evaluators: editingSenseisList,
        schedules: editingTribunalCall.schedules || []
      });

      if (res.success) {
        showAlert('Tribunal evaluador actualizado con éxito en la convocatoria.', 'Tribunal Actualizado');
        const updatedEvaluators = res.evaluators || editingSenseisList;
        // Actualizar lista local de examCalls
        setExamCalls(prev => prev.map(c => {
          if ((c._id || c.id) === callId) {
            return {
              ...c,
              evaluators: updatedEvaluators,
              evaluatorCount: updatedEvaluators.length
            };
          }
          return c;
        }));
        // Si estamos viendo los detalles de esta misma convocatoria, sincronizarla
        setSelectedCallForDetail(prev => {
          if (prev && ((prev._id || prev.id) === callId)) {
            return {
              ...prev,
              evaluators: updatedEvaluators,
              evaluatorCount: updatedEvaluators.length
            };
          }
          return prev;
        });
        setEditingTribunalCall(null);
      } else {
        showAlert(res.error || 'Error al actualizar el tribunal evaluador.', 'Error', true);
      }
    } catch (err) {
      console.error('Error al guardar tribunal editado:', err);
      showAlert('Error de conexión al actualizar el tribunal evaluador.', 'Error', true);
    } finally {
      setIsUpdatingTribunal(false);
    }
  };

  // Funciones utilitarias para cálculo y sincronización de horarios de bloques
  const parseTimeToMinutes = (timeStr) => {
    if (!timeStr || typeof timeStr !== 'string') return 9 * 60;
    const clean = timeStr.trim().toUpperCase();
    const match = clean.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/);
    if (!match) return 9 * 60;
    let hours = parseInt(match[1], 10);
    const minutes = parseInt(match[2], 10);
    const meridiem = match[3];

    if (meridiem === 'PM' && hours < 12) hours += 12;
    if (meridiem === 'AM' && hours === 12) hours = 0;

    return (hours * 60) + minutes;
  };

  // Abrir vista detallada de una convocatoria para gestionar examinandos y bloques
  const handleOpenCallDetail = async (call) => {
    setSelectedCallForDetail(call);
    setActiveCallDayFilter(1);
    setDetailMaxPerBloque(Number(call.maxPerBloque) || 6);
    setStudentListFilterTab('promoted');
    setStudentSearchQuery('');
    setCallDetailSubTab('bloques');

    // ⚡ Carga inmediata en 0ms: los bloques y aspirantes ya vienen guardados en el objeto call
    if (Array.isArray(call.schedules) && call.schedules.length > 0) {
      setCallBloques(call.schedules.map((s, idx) => ({
        id: s.id || (s._id ? String(s._id) : `bloque_${idx}`),
        blockName: s.blockName || `Bloque ${idx + 1}`,
        startTime: s.startTime || '09:00 AM',
        endTime: s.endTime || '10:00 AM',
        day: Number(s.day) === 2 ? 2 : 1,
        studentIds: Array.isArray(s.studentIds) ? s.studentIds.map(String) : []
      })));
    } else {
      setCallBloques([]);
    }

    if (Array.isArray(call.aspirants) && call.aspirants.length > 0) {
      const immediateAspirants = call.aspirants.map(a => ({
        _id: String(a.studentId || a._id || a.id),
        id: String(a.studentId || a._id || a.id),
        name: a.studentName || 'Karateca',
        currentRank: a.currentRank || '10° Kyu',
        targetRank: a.targetRank || '9° Kyu',
        examDay: Number(a.examDay) === 2 ? 2 : 1,
        scheduleBlock: a.scheduleBlock || '',
        isPromotedForExam: true
      }));
      setCallReadyStudents(immediateAspirants.sort(compareStudentsForExam));
    }

    // Comprobar si ya tenemos alumnos del dojo en caché de sesión (0ms de latencia)
    const cachedDojoData = call.dojoId ? DOJO_STUDENTS_MEMORY_CACHE.get(String(call.dojoId)) : null;
    const isCacheFresh = cachedDojoData && (Date.now() - cachedDojoData.timestamp < 120000); // 2 minutos TTL

    if (cachedDojoData) {
      const allDojoActive = cachedDojoData.students;
      setDojoAllStudents(allDojoActive);

      // Enriquecimiento instantáneo de fotos y datos en memoria
      const allAspirantsEnriched = (call.aspirants || []).map(a => {
        const sId = String(a.studentId || a._id || a.id);
        const fullStudent = allDojoActive.find(s => String(s._id || s.id) === sId);
        return {
          ...(fullStudent || {}),
          _id: sId,
          id: sId,
          name: a.studentName || fullStudent?.name || 'Karateca',
          currentRank: a.currentRank || fullStudent?.currentRank || '10° Kyu',
          targetRank: a.targetRank || fullStudent?.targetRank || '9° Kyu',
          examDay: Number(a.examDay) === 2 ? 2 : 1,
          scheduleBlock: a.scheduleBlock || '',
          isPromotedForExam: true,
          photo: fullStudent?.photo || fullStudent?.photoUrl || fullStudent?.image || ''
        };
      });

      if (allAspirantsEnriched.length > 0) {
        setCallReadyStudents(allAspirantsEnriched.sort(compareStudentsForExam));
      }
    }

    // Solo mostrar spinner en el padrón de no postulados si la caché está completamente vacía
    if (!cachedDojoData) {
      setIsLoadingCallStudents(true);
    }

    // Si la caché está fresca, no disparamos petición de red; si es vieja o no existe, refrescamos en background
    if (isCacheFresh) {
      return;
    }

    try {
      // Optimizamos: solo se consulta getStudentsByDojo (elimina la consulta redundante de getStudentsReadyForExam y getExamSyllabi)
      const allStudents = await getStudentsByDojo(call.dojoId);
      const allDojoActive = (allStudents || []).filter(s => s.status !== 'inactive');
      
      // Guardar en caché cliente
      if (call.dojoId) {
        DOJO_STUDENTS_MEMORY_CACHE.set(String(call.dojoId), {
          students: allDojoActive,
          timestamp: Date.now()
        });
      }

      setDojoAllStudents(allDojoActive);

      // Enriquecer a los aspirantes de la convocatoria con su fotografía y datos completos de estudiante
      const allAspirantsEnriched = (call.aspirants || []).map(a => {
        const sId = String(a.studentId || a._id || a.id);
        const fullStudent = allDojoActive.find(s => String(s._id || s.id) === sId);
        return {
          ...(fullStudent || {}),
          _id: sId,
          id: sId,
          name: a.studentName || fullStudent?.name || 'Karateca',
          currentRank: a.currentRank || fullStudent?.currentRank || '10° Kyu',
          targetRank: a.targetRank || fullStudent?.targetRank || '9° Kyu',
          examDay: Number(a.examDay) === 2 ? 2 : 1,
          scheduleBlock: a.scheduleBlock || '',
          isPromotedForExam: true,
          photo: fullStudent?.photo || fullStudent?.photoUrl || fullStudent?.image || ''
        };
      });

      if (allAspirantsEnriched.length > 0) {
        setCallReadyStudents(allAspirantsEnriched.sort(compareStudentsForExam));
      }
    } catch (err) {
      console.error("Error al sincronizar alumnos del dojo en segundo plano:", err);
    } finally {
      setIsLoadingCallStudents(false);
    }
  };

  // Trasladar a un estudiante entre Día 1 y Día 2 con exclusión mutua estricta
  const handleTransferStudentDay = async (student, targetDay) => {
    if (!selectedCallForDetail) return;
    const callId = selectedCallForDetail._id || selectedCallForDetail.id;
    const studentId = student._id || student.id;
    if (!callId || !studentId) return;

    const dayNum = Number(targetDay) === 2 ? 2 : 1;

    // Actualización optimista de estado local
    setCallReadyStudents(prev => prev.map(s => {
      if ((s._id || s.id) === studentId) {
        return { ...s, examDay: dayNum };
      }
      return s;
    }));

    // Exclusión mutua en bloques: removerlo de cualquier bloque del otro día
    const updatedBloques = callBloques.map(bloque => {
      const tDay = Number(bloque.day) === 2 ? 2 : 1;
      if (tDay !== dayNum && (bloque.studentIds || []).includes(studentId)) {
        return {
          ...bloque,
          studentIds: (bloque.studentIds || []).filter(id => id !== studentId)
        };
      }
      return bloque;
    });
    setCallBloques(updatedBloques);
    persistBloquesEvent(updatedBloques);

    try {
      const res = await transferStudentExamDay({ callId, studentId, targetDay: dayNum });
      if (!res.success) {
        showAlert(res.error || 'Error al trasladar estudiante de día.', 'Error', true);
        // Rollback
        setCallReadyStudents(prev => prev.map(s => {
          if ((s._id || s.id) === studentId) {
            return { ...s, examDay: dayNum === 1 ? 2 : 1 };
          }
          return s;
        }));
      } else {
        setSelectedCallForDetail(prev => {
          if (!prev) return prev;
          const updatedAspirants = (prev.aspirants || []).map(a => {
            if (String(a.studentId) === String(studentId)) {
              return { ...a, examDay: dayNum };
            }
            return a;
          });
          return { ...prev, aspirants: updatedAspirants };
        });
      }
    } catch (err) {
      console.error('Error al transferir de día:', err);
      showAlert('Error de conexión al trasladar karateca de día.', 'Error', true);
    }
  };

  // Reagrupar automáticamente a los examinandos en bloques según detailMaxPerBloque
  const handleAutoGroupBloques = () => {
    if (callReadyStudents.length === 0) {
      showAlert('No hay estudiantes listos para examen en este dojo para agrupar.', 'Sin Examinandos', true);
      return;
    }
    const maxPerBloque = detailMaxPerBloque || 6;
    const chunkSize = maxPerBloque;

    const fmt = (min) => {
      const h = Math.floor(min / 60) % 24;
      const m = min % 60;
      const p = h >= 12 ? 'PM' : 'AM';
      const h12 = h % 12 || 12;
      return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${p}`;
    };

    /**
     * Agrupa una lista de estudiantes en bloques priorizando que pertenezcan estrictamente
     * al mismo Kyu (cinturón). Si hay 3 blancos y 3 amarillos, no se revuelven:
     * crea 1 bloque exclusiva de blancos y 1 bloque exclusiva de amarillos
     * (solo se mezclarán si el organizador decide moverlos manualmente).
     */
    const groupStudentsByKyuChunks = (studentsList, startBaseMinutes, dayNumber = 1) => {
      // 1. Ordenar por rango (Kyu) y edad
      const sorted = [...studentsList].sort(compareStudentsForExam);

      // 2. Agrupar por Kyu (currentRank)
      const rankGroups = new Map();
      sorted.forEach(s => {
        const rKey = s.currentRank || '10° Kyu (Cinta Blanca)';
        if (!rankGroups.has(rKey)) {
          rankGroups.set(rKey, []);
        }
        rankGroups.get(rKey).push(s);
      });

      // 3. Crear bloques respetando los grupos de Kyu (cada grupo se divide en bloques de chunkSize)
      const chunks = [];
      rankGroups.forEach((groupStudents, rankKey) => {
        for (let i = 0; i < groupStudents.length; i += chunkSize) {
          const chunk = groupStudents.slice(i, i + chunkSize);
          chunks.push({
            rankKey,
            studentIds: chunk.map(s => s._id || s.id)
          });
        }
      });

      // 4. Asignar nombres, horarios continuos y metadatos
      return chunks.map((item, idx) => {
        const bloqueNum = idx + 1;
        const startM = startBaseMinutes + (idx * 60);
        const endM = startM + 60;
        const dayPrefix = selectedCallForDetail?.isMultiDay ? `Día ${dayNumber} - ` : '';
        return {
          id: `bloque_d${dayNumber}_${bloqueNum}_${Date.now()}_${idx}`,
          blockName: `${dayPrefix}Bloque ${bloqueNum}`,
          startTime: fmt(startM),
          endTime: fmt(endM),
          day: dayNumber,
          studentIds: item.studentIds
        };
      });
    };

    if (selectedCallForDetail?.isMultiDay) {
      // Si hay un día específico seleccionado en el filtro (1 o 2), agrupar solo ese día
      if (activeCallDayFilter === 1 || activeCallDayFilter === 2) {
        const targetDay = activeCallDayFilter;
        const studentsForDay = callReadyStudents.filter(s => (Number(s.examDay) === 2 ? 2 : 1) === targetDay);
        if (studentsForDay.length === 0) {
          showAlert(`No hay karatecas asignados al Día ${targetDay} para agrupar.`, `Sin Alumnos en Día ${targetDay}`, true);
          return;
        }

        const startBaseMinutes = targetDay === 2
          ? parseTimeToMinutes(selectedCallForDetail.startTimeDay2 || '09:00 AM')
          : parseTimeToMinutes(selectedCallForDetail.startTime || '09:00 AM');

        const newChunksForDay = groupStudentsByKyuChunks(studentsForDay, startBaseMinutes, targetDay);

        // Mantener los bloques del otro día
        const otherDayBloques = callBloques.filter(t => (Number(t.day) === 2 ? 2 : 1) !== targetDay);
        const combined = targetDay === 1
          ? [...newChunksForDay, ...otherDayBloques]
          : [...otherDayBloques, ...newChunksForDay];

        setCallBloques(combined);
        persistBloquesEvent(combined);
        showAlert(`Se organizaron ${studentsForDay.length} examinandos del Día ${targetDay} en ${newChunksForDay.length} bloques agrupadas por Kyu.`, `Bloques Día ${targetDay} Organizadas`);
        return;
      }

      // Si se seleccionó 'all': agrupar Día 1 y Día 2 de manera independiente respetando sus horarios y exclusión
      const day1Students = callReadyStudents.filter(s => (Number(s.examDay) === 2 ? 2 : 1) === 1);
      const day2Students = callReadyStudents.filter(s => (Number(s.examDay) === 2 ? 2 : 1) === 2);

      const startBaseDay1 = parseTimeToMinutes(selectedCallForDetail.startTime || '09:00 AM');
      const startBaseDay2 = parseTimeToMinutes(selectedCallForDetail.startTimeDay2 || '09:00 AM');

      const day1Chunks = groupStudentsByKyuChunks(day1Students, startBaseDay1, 1);
      const day2Chunks = groupStudentsByKyuChunks(day2Students, startBaseDay2, 2);
      const allChunks = [...day1Chunks, ...day2Chunks];

      setCallBloques(allChunks);
      persistBloquesEvent(allChunks);
      showAlert(`Se organizaron ${callReadyStudents.length} examinandos (${day1Students.length} en Día 1 y ${day2Students.length} en Día 2) en ${allChunks.length} bloques agrupadas por Kyu.`, 'Bloques Multidía Organizadas');
      return;
    }

    const startBase = parseTimeToMinutes(selectedCallForDetail?.startTime || '09:00 AM');
    const chunks = groupStudentsByKyuChunks(callReadyStudents, startBase, 1);
    setCallBloques(chunks);
    persistBloquesEvent(chunks);
    showAlert(`Se organizaron ${callReadyStudents.length} examinandos en ${chunks.length} bloques agrupadas estrictamente por Kyu sin mezclarse.`, 'Bloques Organizadas');
  };

  const minutesToFormattedTime = (totalMinutes) => {
    const normalized = ((totalMinutes % 1440) + 1440) % 1440;
    const hours24 = Math.floor(normalized / 60);
    const minutes = normalized % 60;
    const meridiem = hours24 >= 12 ? 'PM' : 'AM';
    const hours12 = hours24 % 12 || 12;
    return `${String(hours12).padStart(2, '0')}:${String(minutes).padStart(2, '0')} ${meridiem}`;
  };

  const getBloqueDurationStr = (startTime, endTime) => {
    const startM = parseTimeToMinutes(startTime);
    const endM = parseTimeToMinutes(endTime);
    let diff = endM - startM;
    if (diff < 0) diff += 1440;
    return `${diff} min`;
  };

  // Sincronización en cascada de bloques para evitar solapamientos y desfases (aislado por día)
  const syncBloquesCascade = (bloques, tIdx, field, targetMinutes) => {
    const list = bloques.map(t => ({ ...t }));
    const currentBloqueDay = Number(list[tIdx]?.day) === 2 ? 2 : 1;

    if (field === 'endTime') {
      const startM = parseTimeToMinutes(list[tIdx].startTime);
      let endM = targetMinutes;
      // La hora fin no puede ser menor o igual a la hora de inicio de la misma bloque
      if (endM <= startM) {
        endM = startM + 15;
      }
      list[tIdx].endTime = minutesToFormattedTime(endM);

      // Sincronizar en cascada hacia el bloque siguiente y posteriores (del mismo día)
      if (tIdx < list.length - 1) {
        let currentHandover = endM;
        for (let nextIdx = tIdx + 1; nextIdx < list.length; nextIdx++) {
          const nextDay = Number(list[nextIdx]?.day) === 2 ? 2 : 1;
          if (list[nextIdx]?.day && nextDay !== currentBloqueDay) {
            break; // No desbordar hacia bloques de otro día
          }
          const nextStartM = parseTimeToMinutes(list[nextIdx].startTime);
          const nextEndM = parseTimeToMinutes(list[nextIdx].endTime);
          const duration = Math.max(15, nextEndM - nextStartM);

          list[nextIdx].startTime = minutesToFormattedTime(currentHandover);
          const newNextEndM = currentHandover + duration;
          list[nextIdx].endTime = minutesToFormattedTime(newNextEndM);
          currentHandover = newNextEndM;
        }
      }
    } else if (field === 'startTime') {
      const startM = targetMinutes;
      list[tIdx].startTime = minutesToFormattedTime(startM);

      const currentEndM = parseTimeToMinutes(list[tIdx].endTime);
      if (currentEndM <= startM) {
        list[tIdx].endTime = minutesToFormattedTime(startM + 15);
      }

      // Sincronizar hacia el bloque anterior (su fin es el inicio de la actual, del mismo día)
      if (tIdx > 0) {
        const prevIdx = tIdx - 1;
        const prevDay = Number(list[prevIdx]?.day) === 2 ? 2 : 1;
        if (!list[prevIdx]?.day || prevDay === currentBloqueDay) {
          list[prevIdx].endTime = minutesToFormattedTime(startM);
          const prevStartM = parseTimeToMinutes(list[prevIdx].startTime);
          if (prevStartM >= startM) {
            list[prevIdx].startTime = minutesToFormattedTime(Math.max(0, startM - 15));
          }
        }
      }

      // Asegurar que los bloques siguientes mantengan continuidad (del mismo día)
      const updatedEndM = parseTimeToMinutes(list[tIdx].endTime);
      if (tIdx < list.length - 1) {
        let currentHandover = updatedEndM;
        for (let nextIdx = tIdx + 1; nextIdx < list.length; nextIdx++) {
          const nextDay = Number(list[nextIdx]?.day) === 2 ? 2 : 1;
          if (list[nextIdx]?.day && nextDay !== currentBloqueDay) {
            break; // No desbordar hacia bloques de otro día
          }
          const nextStartM = parseTimeToMinutes(list[nextIdx].startTime);
          const nextEndM = parseTimeToMinutes(list[nextIdx].endTime);
          const duration = Math.max(15, nextEndM - nextStartM);

          list[nextIdx].startTime = minutesToFormattedTime(currentHandover);
          const newNextEndM = currentHandover + duration;
          list[nextIdx].endTime = minutesToFormattedTime(newNextEndM);
          currentHandover = newNextEndM;
        }
      }
    }

    return list;
  };

  // Ajustar hora de bloque mediante botones arriba/abajo (stepper de 15 min, acepta bloqueId o index)
  const handleStepBloqueTime = (bloqueIdOrIdx, field, deltaMinutes) => {
    if (!callBloques) return;
    const tIdx = typeof bloqueIdOrIdx === 'string'
      ? callBloques.findIndex(t => t.id === bloqueIdOrIdx)
      : bloqueIdOrIdx;
    if (tIdx < 0 || !callBloques[tIdx]) return;
    const currentM = parseTimeToMinutes(callBloques[tIdx][field]);
    const targetM = currentM + deltaMinutes;
    const updated = syncBloquesCascade(callBloques, tIdx, field, targetM);
    setCallBloques(updated);
    persistBloquesEvent(updated);
  };

  // Ajustar hora de bloque mediante tipeo directo (acepta bloqueId o index)
  const handleUpdateBloqueTime = (bloqueIdOrIdx, field, value) => {
    if (!callBloques) return;
    const tIdx = typeof bloqueIdOrIdx === 'string'
      ? callBloques.findIndex(t => t.id === bloqueIdOrIdx)
      : bloqueIdOrIdx;
    if (tIdx < 0 || !callBloques[tIdx]) return;
    const newBloques = callBloques.map(t => ({ ...t }));
    newBloques[tIdx][field] = value;
    const match = value.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
    if (match) {
      const targetM = parseTimeToMinutes(value);
      const updated = syncBloquesCascade(newBloques, tIdx, field, targetM);
      setCallBloques(updated);
      persistBloquesEvent(updated);
    } else {
      setCallBloques(newBloques);
    }
  };



  // Eliminar un bloque y resincronizar
  const handleRemoveBloque = (bloqueId) => {
    const newBloques = callBloques.filter(t => t.id !== bloqueId);
    setCallBloques(newBloques);
    persistBloquesEvent(newBloques);
  };

  // Modificar campo de un bloque (blockName)
  const handleUpdateBloqueField = (bloqueId, field, value) => {
    const newBloques = callBloques.map(t => {
      if (t.id === bloqueId) {
        return { ...t, [field]: value };
      }
      return t;
    });
    setCallBloques(newBloques);
    persistBloquesEvent(newBloques);
  };

  // Asignar estudiante a un bloque respetando el límite configurado detailMaxPerBloque
  const handleAddStudentToBloque = (bloqueId, studentId) => {
    const maxPerBloque = detailMaxPerBloque || 6;
    const target = callBloques.find(t => t.id === bloqueId);
    if (!target) return;
    if (target.studentIds.includes(studentId)) return;
    if (target.studentIds.length >= maxPerBloque) {
      showAlert(`este bloque ya tiene el aforo completo de ${maxPerBloque} karatecas.`, 'Bloque Completa', true);
      return;
    }

    if (selectedCallForDetail?.isMultiDay) {
      const studentObj = callReadyStudents.find(s => (s._id || s.id) === studentId);
      const studentDay = Number(studentObj?.examDay) === 2 ? 2 : 1;
      const bloqueDay = Number(target.day) === 2 ? 2 : 1;
      if (studentDay !== bloqueDay) {
        showAlert(`Este karateca está asignado al Día ${studentDay}. Para agregarlo a un bloque del Día ${bloqueDay}, trasládalo primero al Día ${bloqueDay}.`, 'Día Diferente', true);
        return;
      }
    }

    const newBloques = callBloques.map(t => {
      if (t.id === bloqueId) {
        return { ...t, studentIds: [...t.studentIds, studentId] };
      }
      // Si el estudiante ya estaba en otro bloque, removerlo de esa para mantener unicidad
      return { ...t, studentIds: t.studentIds.filter(id => id !== studentId) };
    });
    setCallBloques(newBloques);
    persistBloquesEvent(newBloques);
  };

  // Remover estudiante de un bloque
  const handleRemoveStudentFromBloque = (bloqueId, studentId) => {
    const newBloques = callBloques.map(t => {
      if (t.id === bloqueId) {
        return { ...t, studentIds: t.studentIds.filter(id => id !== studentId) };
      }
      return t;
    });
    setCallBloques(newBloques);
    persistBloquesEvent(newBloques);
  };

  // Convocar o despostular a un karateca directamente desde la vista de bloques (sin recargar)
  const handleToggleStudentPromotion = async (student, shouldPromote) => {
    if (!selectedCallForDetail) return;
    const sId = student._id || student.id;
    const callId = selectedCallForDetail._id || selectedCallForDetail.id;

    setIsTogglingPromotionId(sId);
    try {
      const res = await toggleStudentPromotionForCall({
        callId,
        studentId: sId,
        isPromoted: shouldPromote,
        targetRank: getNextRank(student.currentRank) || student.currentRank
      });

      if (!res.success) {
        showAlert(res.error || 'Error al actualizar el estado de convocatoria.', 'Error', true);
        return;
      }

      if (shouldPromote) {
        setCallReadyStudents(prev => {
          if (prev.some(s => (s._id || s.id) === sId)) return prev;
          return [...prev, { ...student, isPromotedForExam: true }];
        });
      } else {
        setCallReadyStudents(prev => prev.filter(s => (s._id || s.id) !== sId));
        const updated = callBloques.map(t => ({
          ...t,
          studentIds: (t.studentIds || []).filter(id => id !== sId)
        }));
        setCallBloques(updated);
        persistBloquesEvent(updated);
      }
    } catch (err) {
      console.error('Error al cambiar postulación de alumno:', err);
      showAlert('Error de conexión al actualizar la postulación.', 'Error', true);
    } finally {
      setIsTogglingPromotionId(null);
    }
  };

  // Drag and Drop de karatecas entre bloques y lista de convocados
  const handleStudentDragStart = (e, studentId, sourceBloqueId) => {
    const payload = { studentId, sourceBloqueId };
    e.dataTransfer.setData('application/json', JSON.stringify(payload));
    e.dataTransfer.setData('text/plain', studentId);
    e.dataTransfer.effectAllowed = 'move';
    setDraggedStudentData(payload);
  };

  const handleStudentDragEnd = () => {
    setDraggedStudentData(null);
    setDragOverTargetId(null);
    setDragOverStudentId(null);
  };

  const handleStudentDragOver = (e, targetStudentId) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverStudentId !== targetStudentId) {
      setDragOverStudentId(targetStudentId);
    }
  };

  const handleStudentDragLeave = (e, targetStudentId) => {
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget)) return;
    if (dragOverStudentId === targetStudentId) {
      setDragOverStudentId(null);
    }
  };

  // Intercambiar karatecas (dentro de la misma bloque para reordenar, o entre diferentes bloques)
  const handleDropOnStudent = (e, targetStudentId, targetBloqueId) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverStudentId(null);
    setDragOverTargetId(null);

    let data = draggedStudentData;
    if (!data) {
      try {
        const raw = e.dataTransfer.getData('application/json');
        if (raw) data = JSON.parse(raw);
      } catch (err) {
        console.debug('Error al leer datos transferidos:', err);
      }
    }
    if (!data || !data.studentId) return;

    const { studentId, sourceBloqueId } = data;
    if (studentId === targetStudentId) {
      setDraggedStudentData(null);
      return;
    }

    let updated = callBloques;
    // 1. Misma bloque: Intercambiar posiciones entre los dos karatecas (reordenar)
    if (sourceBloqueId === targetBloqueId) {
      updated = callBloques.map(t => {
        if (t.id === targetBloqueId) {
          const ids = [...(t.studentIds || [])];
          const idxSource = ids.indexOf(studentId);
          const idxTarget = ids.indexOf(targetStudentId);
          if (idxSource !== -1 && idxTarget !== -1) {
            ids[idxSource] = targetStudentId;
            ids[idxTarget] = studentId;
          }
          return { ...t, studentIds: ids };
        }
        return t;
      });
    } else if (sourceBloqueId && sourceBloqueId !== targetBloqueId) {
      // 2. Diferentes bloques: Intercambio 1 a 1 entre bloques (no altera el aforo total de ninguna)
      updated = callBloques.map(t => {
        if (t.id === targetBloqueId) {
          const ids = (t.studentIds || []).map(id => id === targetStudentId ? studentId : id);
          return { ...t, studentIds: ids };
        }
        if (t.id === sourceBloqueId) {
          const ids = (t.studentIds || []).map(id => id === studentId ? targetStudentId : id);
          return { ...t, studentIds: ids };
        }
        return t;
      });
    } else {
      // 3. Viene de la lista de convocados (sin asignar): sustituye al karateca en el bloque
      updated = callBloques.map(t => {
        if (t.id === targetBloqueId) {
          const ids = (t.studentIds || []).map(id => id === targetStudentId ? studentId : id);
          return { ...t, studentIds: ids };
        }
        return { ...t, studentIds: (t.studentIds || []).filter(id => id !== studentId) };
      });
    }
    setCallBloques(updated);
    persistBloquesEvent(updated);

    // Si el estudiante arrastrado aún no estaba postulado en la convocatoria, autopostularlo de inmediato
    const unpromotedStudent = dojoAllStudents.find(s => (s._id || s.id) === studentId);
    if (unpromotedStudent && !callReadyStudents.some(s => (s._id || s.id) === studentId)) {
      setCallReadyStudents(prev => [...prev, { ...unpromotedStudent, isPromotedForExam: true }]);
      toggleStudentPromotionForCall({
        callId: selectedCallForDetail._id || selectedCallForDetail.id,
        studentId,
        isPromoted: true,
        targetRank: getNextRank(unpromotedStudent.currentRank) || unpromotedStudent.currentRank
      }).catch(err => console.error('Error al autopostular karateca:', err));
    }

    setDraggedStudentData(null);
  };

  const handleBloqueDragOver = (e, bloqueId) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverTargetId !== bloqueId) {
      setDragOverTargetId(bloqueId);
    }
  };

  const handleBloqueDragLeave = (e, bloqueId) => {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    if (dragOverTargetId === bloqueId) {
      setDragOverTargetId(null);
    }
  };

  const handleDropOnBloque = (e, targetBloqueId) => {
    e.preventDefault();
    setDragOverTargetId(null);
    let data = draggedStudentData;
    if (!data) {
      try {
        const raw = e.dataTransfer.getData('application/json');
        if (raw) data = JSON.parse(raw);
      } catch (err) {
        console.debug('Error al leer datos transferidos:', err);
      }
    }
    if (!data || !data.studentId) return;

    const { studentId, sourceBloqueId } = data;
    if (sourceBloqueId === targetBloqueId) {
      setDraggedStudentData(null);
      return;
    }

    const maxPerBloque = detailMaxPerBloque || 6;
    const target = callBloques.find(t => t.id === targetBloqueId);
    if (!target) return;
    if ((target.studentIds || []).includes(studentId)) return;
    if ((target.studentIds || []).length >= maxPerBloque) {
      showAlert(`este bloque ya tiene el aforo completo de ${maxPerBloque} karatecas.`, 'Bloque Completa', true);
      return;
    }

    // Si el estudiante arrastrado aún no estaba postulado en la convocatoria, autopostularlo de inmediato
    const unpromoted = dojoAllStudents.find(s => (s._id || s.id) === studentId);
    if (unpromoted && !callReadyStudents.some(s => (s._id || s.id) === studentId)) {
      setCallReadyStudents(prevReady => [...prevReady, { ...unpromoted, isPromotedForExam: true }]);
      toggleStudentPromotionForCall({
        callId: selectedCallForDetail._id || selectedCallForDetail.id,
        studentId,
        isPromoted: true,
        targetRank: getNextRank(unpromoted.currentRank) || unpromoted.currentRank
      }).catch(err => console.error('Error al autopostular karateca:', err));
    }

    const updated = callBloques.map(t => {
      if (t.id === targetBloqueId) {
        return { ...t, studentIds: [...(t.studentIds || []), studentId] };
      }
      if (t.id === sourceBloqueId || (t.studentIds || []).includes(studentId)) {
        return { ...t, studentIds: (t.studentIds || []).filter(id => id !== studentId) };
      }
      return t;
    });
    setCallBloques(updated);
    persistBloquesEvent(updated);
    setDraggedStudentData(null);
  };

  const handleDropOnUnassigned = (e) => {
    e.preventDefault();
    setDragOverTargetId(null);
    let data = draggedStudentData;
    if (!data) {
      try {
        const raw = e.dataTransfer.getData('application/json');
        if (raw) data = JSON.parse(raw);
      } catch (err) {
        console.debug('Error al leer datos transferidos:', err);
      }
    }
    if (!data || !data.studentId) return;
    const { studentId, sourceBloqueId } = data;
    if (!sourceBloqueId) {
      setDraggedStudentData(null);
      return;
    }

    const updated = callBloques.map(t => {
      if (t.id === sourceBloqueId || (t.studentIds || []).includes(studentId)) {
        return { ...t, studentIds: (t.studentIds || []).filter(id => id !== studentId) };
      }
      return t;
    });
    setCallBloques(updated);
    persistBloquesEvent(updated);
    setDraggedStudentData(null);
  };

  // Drag and Drop para reordenar bloques completas
  const handleBloqueDragStart = (e, bloqueId, index) => {
    e.stopPropagation();
    const payload = { type: 'bloque', bloqueId, index };
    e.dataTransfer.setData('application/json', JSON.stringify(payload));
    e.dataTransfer.setData('text/plain', `bloque:${bloqueId}`);
    e.dataTransfer.effectAllowed = 'move';
    setDraggedBloqueData(payload);
  };

  const handleBloqueDragEnd = () => {
    setDraggedBloqueData(null);
    setDragOverBloqueReorderIndex(null);
  };

  const handleDropReorderBloque = (e, targetBloqueIdOrIdx) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverBloqueReorderIndex(null);

    let data = draggedBloqueData;
    if (!data) {
      try {
        const raw = e.dataTransfer.getData('application/json');
        if (raw) data = JSON.parse(raw);
      } catch (err) {
        console.debug('Error al leer datos de bloque arrastrada:', err);
      }
    }
    if (!data || data.type !== 'bloque') return;

    const sourceBloqueId = data.bloqueId;
    const sourceIndex = typeof data.index === 'number' && data.index >= 0
      ? data.index
      : callBloques.findIndex(t => t.id === sourceBloqueId);

    const targetIndex = typeof targetBloqueIdOrIdx === 'number'
      ? targetBloqueIdOrIdx
      : callBloques.findIndex(t => t.id === targetBloqueIdOrIdx);

    if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) {
      setDraggedBloqueData(null);
      return;
    }

    const list = [...callBloques];
    const [movedBloque] = list.splice(sourceIndex, 1);
    list.splice(targetIndex, 0, movedBloque);

    // Recalcular horarios continuos manteniendo la duración de cada bloque (aislado por día)
    const recalculateDayTimes = (dayNumber, defaultStart) => {
      const dayBloques = list.filter(t => (Number(t.day) === 2 ? 2 : 1) === dayNumber);
      if (dayBloques.length === 0) return;
      let currentM = parseTimeToMinutes(defaultStart || '09:00 AM');
      dayBloques.forEach((t) => {
        const prevStart = parseTimeToMinutes(t.startTime);
        const prevEnd = parseTimeToMinutes(t.endTime);
        const duration = Math.max(15, prevEnd - prevStart);

        t.startTime = minutesToFormattedTime(currentM);
        currentM += duration;
        t.endTime = minutesToFormattedTime(currentM);
      });
    };

    if (selectedCallForDetail?.isMultiDay) {
      recalculateDayTimes(1, selectedCallForDetail.startTime || '09:00 AM');
      recalculateDayTimes(2, selectedCallForDetail.startTimeDay2 || '09:00 AM');
    } else {
      recalculateDayTimes(1, selectedCallForDetail?.startTime || '09:00 AM');
    }

    setCallBloques(list);
    persistBloquesEvent(list);
    setDraggedBloqueData(null);
  };

  // Mover bloque arriba o abajo con botones step (acepta bloqueId o index)
  const handleMoveBloqueStep = (bloqueIdOrIdx, delta) => {
    const list = [...callBloques];
    const sourceIndex = typeof bloqueIdOrIdx === 'number'
      ? bloqueIdOrIdx
      : list.findIndex(t => t.id === bloqueIdOrIdx);
    if (sourceIndex < 0 || !list[sourceIndex]) return;

    const bloque = list[sourceIndex];
    const currentDay = Number(bloque.day) === 2 ? 2 : 1;

    // Encontrar índices de bloques del mismo día en la lista completa
    const dayIndices = list
      .map((t, idx) => ((Number(t.day) === 2 ? 2 : 1) === currentDay ? idx : -1))
      .filter(idx => idx !== -1);
    
    const posInDay = dayIndices.indexOf(sourceIndex);
    const targetPosInDay = posInDay + delta;
    if (targetPosInDay < 0 || targetPosInDay >= dayIndices.length) return;

    const targetIndex = dayIndices[targetPosInDay];
    const [moved] = list.splice(sourceIndex, 1);
    list.splice(targetIndex, 0, moved);

    const recalculateDayTimes = (dayNumber, defaultStart) => {
      const dayBloques = list.filter(t => (Number(t.day) === 2 ? 2 : 1) === dayNumber);
      if (dayBloques.length === 0) return;
      let currentM = parseTimeToMinutes(defaultStart || '09:00 AM');
      dayBloques.forEach((t) => {
        const prevStart = parseTimeToMinutes(t.startTime);
        const prevEnd = parseTimeToMinutes(t.endTime);
        const duration = Math.max(15, prevEnd - prevStart);

        t.startTime = minutesToFormattedTime(currentM);
        currentM += duration;
        t.endTime = minutesToFormattedTime(currentM);
      });
    };

    if (selectedCallForDetail?.isMultiDay) {
      recalculateDayTimes(1, selectedCallForDetail.startTime || '09:00 AM');
      recalculateDayTimes(2, selectedCallForDetail.startTimeDay2 || '09:00 AM');
    } else {
      recalculateDayTimes(1, selectedCallForDetail?.startTime || '09:00 AM');
    }

    setCallBloques(list);
    persistBloquesEvent(list);
  };

  const [togglingCallId, setTogglingCallId] = useState(null);

  // Cerrar oficialmente una convocatoria con validación de completitud
  const handleCloseExamCall = async (callId, force = false) => {
    setTogglingCallId(callId);
    try {
      const res = await closeExamCall({ callId, force });
      if (res.success) {
        showAlert(res.message || 'Convocatoria de examen cerrada oficialmente. Se ha finalizado la mesa.', 'Examen Concluido');
        const calls = await getExamCallsByDojo('all');
        setExamCalls(calls || []);
      } else if (res.isIncomplete) {
        showConfirm({
          title: '⚠️ Examen Incompleto — Fases Pendientes',
          message: `${res.error}\n\n¿Deseas FORZAR el cierre anticipado de la convocatoria de todas formas? Al cerrarla, los sinodales no podrán registrar más notas.`,
          confirmText: 'Forzar Cierre Anticipado',
          cancelText: 'Volver y Completar Evaluación',
          isDanger: true,
          onConfirm: async () => {
            await handleCloseExamCall(callId, true);
          }
        });
      } else {
        showAlert(res.error || 'Error al cerrar convocatoria.', 'Error', true);
      }
    } catch (err) {
      console.error(err);
      showAlert('Error al procesar el cierre del examen.', 'Error', true);
    } finally {
      setTogglingCallId(null);
    }
  };

  // Reabrir una convocatoria cerrada oficialmente para continuar evaluando
  const handleReopenExamCall = async (callId) => {
    showConfirm({
      title: '¿Reabrir Convocatoria de Examen?',
      message: 'Esta acción reactivará la convocatoria para que los sinodales puedan seguir evaluando y completando las notas de Kihon, Kata y Kumite.',
      confirmText: 'Sí, Reabrir Convocatoria',
      cancelText: 'Cancelar',
      isDanger: false,
      onConfirm: async () => {
        setTogglingCallId(callId);
        try {
          const res = await reopenExamCall({ callId, targetStatus: 'en_tatami' });
          if (res.success) {
            showAlert(res.message, 'Convocatoria Reabierta');
            const calls = await getExamCallsByDojo('all');
            setExamCalls(calls || []);
          } else {
            showAlert(res.error || 'Error al reabrir la convocatoria.', 'Error', true);
          }
        } catch (err) {
          console.error(err);
          showAlert('Error al reabrir la convocatoria.', 'Error', true);
        } finally {
          setTogglingCallId(null);
        }
      }
    });
  };

  // Alternador de estado interactivo (Abierta / Cerrada)
  const handleToggleCallStatus = async (call, e) => {
    e?.stopPropagation();
    const callId = call._id || call.id;
    if (call.status === 'cerrado') {
      await handleReopenExamCall(callId);
    } else {
      await handleCloseExamCall(callId);
    }
  };

  // Eliminar convocatoria permanentemente con confirmación
  const handleDeleteExamCall = (call) => {
    const callId = call._id || call.id;
    showConfirm({
      title: '¿Eliminar Convocatoria de Examen?',
      message: `¿Estás seguro de que deseas eliminar permanentemente la convocatoria "${call.title}"? Esta acción no se puede deshacer.`,
      confirmText: 'Sí, Eliminar Convocatoria',
      isDanger: true,
      onConfirm: async () => {
        try {
          const res = await deleteExamCall({ callId });
          if (res.success) {
            showAlert('La convocatoria ha sido eliminada exitosamente.', 'Convocatoria Eliminada');
            setExamCalls(prev => prev.filter(c => (c._id || c.id) !== callId));
            if (selectedCallForDetail && (selectedCallForDetail._id || selectedCallForDetail.id) === callId) {
              setSelectedCallForDetail(null);
            }
          } else {
            showAlert(res.error || 'Error al eliminar la convocatoria.', 'Error', true);
          }
        } catch (err) {
          console.error('Error al eliminar convocatoria:', err);
          showAlert('Error al procesar la eliminación de la convocatoria.', 'Error', true);
        }
      }
    });
  };

  // Descargar Certificado Oficial en PDF con firmas y observaciones condensadas
  const handleDownloadCertificate = async (item) => {
    try {
      const evals = item.evaluations || [];

      // Resolver el temario específico y los Katas oficiales del estudiante según su grado
      const studentSyllabus = findSyllabusForStudent(syllabi, item.student);
      const studentTechs = studentSyllabus?.techniques || examTechniques;
      const targetRankForCert = item.consolidation?.promotedRank || item.student?.targetRank || item.student?.currentRank || studentSyllabus?.targetRank || '8° Kyu (Cinta Naranja)';
      const writtenScore = null;

      const calcTechScore = (techId) => {
        let total = 0;
        let count = 0;
        evals.forEach(ev => {
          if (!ev?.techniqueAverages) return;
          const avgs = ev.techniqueAverages;
          if (typeof avgs[techId] === 'number') {
            const v = avgs[techId];
            total += (v <= 10 ? v * 10 : v);
            count++;
          } else {
            const matchingKeys = Object.keys(avgs).filter(k => k === techId || k.startsWith(`${techId}_`));
            if (matchingKeys.length > 0) {
              const vals = matchingKeys.map(k => avgs[k]).filter(v => typeof v === 'number');
              if (vals.length > 0) {
                const subAvg = vals.reduce((a, b) => a + b, 0) / vals.length;
                total += (subAvg <= 10 ? subAvg * 10 : subAvg);
                count++;
              }
            }
          }
        });
        return count > 0 ? Math.round(total / count) : null;
      };

      // Calcular promedios por grupo técnico: Kihon, Kata, Kumite
      const calcGroupScore = (grp) => {
        const directScores = evals.map(ev => {
          const direct = ev.phaseScores?.[grp] ?? ev.phaseAverages?.[grp];
          if (typeof direct === 'number' && direct > 0) return direct <= 10 ? direct * 10 : direct;
          return null;
        }).filter(v => v !== null);

        if (directScores.length > 0) {
          return Math.round(directScores.reduce((a, b) => a + b, 0) / directScores.length);
        }

        const groupTechs = studentTechs.filter(t => (t.group || t.phase || 'kihon').toLowerCase() === grp);
        if (groupTechs.length > 0) {
          const techVals = groupTechs.map(t => calcTechScore(t.id)).filter(v => typeof v === 'number');
          if (techVals.length > 0) {
            return Math.round(techVals.reduce((a, b) => a + b, 0) / techVals.length);
          }
        }

        const consPhase = item.consolidation?.phaseScores?.[grp];
        if (typeof consPhase === 'number' && consPhase > 0) return consPhase;

        return item.averagePercentage || 100;
      };

      const kihonScore = calcGroupScore('kihon');
      const kataScore = calcGroupScore('kata');
      const kumiteScore = calcGroupScore('kumite');

      // El promedio colegiado técnico es estrictamente entre las tres fases finales: Kihon, Kata y Kumite
      const activePhaseScores = [kihonScore, kataScore, kumiteScore].filter(v => typeof v === 'number' && v > 0);
      const finalScore = activePhaseScores.length > 0
        ? Math.round(activePhaseScores.reduce((sum, v) => sum + v, 0) / activePhaseScores.length)
        : (item.averagePercentage || 100);

      const studentKatas = getKatasFromSyllabus(studentSyllabus);
      const kataTechs = studentKatas.length > 0
        ? studentKatas
        : studentTechs.filter(t => (t.group || t.phase || '').toLowerCase() === 'kata');
      const hasMultipleKatas = kataTechs.length > 1;

      // Extraer notas de texto por evaluador para alimentar el sintetizador marcial
      const kihonNotes = [];
      const kumiteNotes = [];
      evals.forEach(ev => {
        const evName = ev.evaluatorName || 'Sensei';
        if (ev.phaseNotes?.kihon) kihonNotes.push({ evaluatorName: evName, note: ev.phaseNotes.kihon });
        if (ev.phaseNotes?.kumite) kumiteNotes.push({ evaluatorName: evName, note: ev.phaseNotes.kumite });
      });

      const kihonTechScores = studentTechs
        .filter(t => (t.group || t.phase || 'kihon').toLowerCase() === 'kihon')
        .map(t => ({ id: t.id, name: t.name, score: calcTechScore(t.id) }));

      const kumiteTechScores = studentTechs
        .filter(t => (t.group || t.phase || '').toLowerCase() === 'kumite')
        .map(t => ({ id: t.id, name: t.name, score: calcTechScore(t.id) }));

      // Extraer aspectos puntuados < 10 para garantizar retroalimentación técnica en el certificado
      const aspectScoresKihon = extractAspectScoresFromEvaluations({
        evaluations: evals,
        phase: 'kihon',
        techniques: studentTechs,
        technicalAspects: studentSyllabus?.technicalAspects || []
      });

      const aspectScoresKata = extractAspectScoresFromEvaluations({
        evaluations: evals,
        phase: 'kata',
        techniques: studentTechs,
        technicalAspects: studentSyllabus?.technicalAspects || []
      });

      const aspectScoresKumite = extractAspectScoresFromEvaluations({
        evaluations: evals,
        phase: 'kumite',
        techniques: studentTechs,
        technicalAspects: studentSyllabus?.technicalAspects || []
      });

      // Kihon Text
      const customKihon = item.consolidation?.customPhaseBullets?.kihon;
      const kihonText = (customKihon && customKihon.length > 0)
        ? customKihon.map(b => extractBulletText(b)).filter(Boolean).join('\n')
        : synthesizePhaseBulletsWithAI({
            phase: 'kihon',
            notesList: kihonNotes,
            techniqueScores: kihonTechScores,
            phaseAverage: kihonScore,
            targetRank: targetRankForCert,
            aspectScores: aspectScoresKihon
          }).map(b => b.text).join('\n');

      // Kumite Text
      const customKumite = item.consolidation?.customPhaseBullets?.kumite;
      const kumiteText = (customKumite && customKumite.length > 0)
        ? customKumite.map(b => extractBulletText(b)).filter(Boolean).join('\n')
        : synthesizePhaseBulletsWithAI({
            phase: 'kumite',
            notesList: kumiteNotes,
            techniqueScores: kumiteTechScores,
            phaseAverage: kumiteScore,
            targetRank: targetRankForCert,
            aspectScores: aspectScoresKumite
          }).map(b => b.text).join('\n');

      // Katas Text y Payload
      let katasPayload = [];
      let resolvedKataText = '';
      const customKata = item.consolidation?.customPhaseBullets?.kata;

      if (customKata && customKata.length > 0) {
        resolvedKataText = customKata.map(b => extractBulletText(b)).filter(Boolean).join('\n');
        katasPayload = [
          { name: kataTechs[0]?.name || 'Kata Oficial', score: kataScore, text: resolvedKataText }
        ];
      } else if (hasMultipleKatas) {
        const k1 = kataTechs[0];
        const k1Score = calcTechScore(k1.id) || kataScore;
        const k1Notes = [];
        evals.forEach(ev => {
          const evName = ev.evaluatorName || 'Sensei';
          const pNote = ev.phaseNotes?.kata || ev.phaseNotes?.kata_1 || ev.observations?.[k1.id];
          if (pNote && String(pNote).trim().length > 0) k1Notes.push({ evaluatorName: evName, note: pNote.trim() });
        });
        const k1Bullets = synthesizePhaseBulletsWithAI({
          phase: 'kata',
          notesList: k1Notes,
          techniqueScores: [{ id: k1.id, name: k1.name, score: k1Score }],
          phaseAverage: k1Score,
          targetRank: targetRankForCert,
          specificKataName: k1.name,
          aspectScores: aspectScoresKata
        }).map(b => b.text).join('\n');

        const k2 = kataTechs[1];
        const k2Score = calcTechScore(k2.id) || kataScore;
        const k2Notes = [];
        evals.forEach(ev => {
          const evName = ev.evaluatorName || 'Sensei';
          const pNote = ev.phaseNotes?.kata_2 || ev.observations?.[k2.id];
          if (pNote && String(pNote).trim().length > 0) k2Notes.push({ evaluatorName: evName, note: pNote.trim() });
        });
        const k2Bullets = synthesizePhaseBulletsWithAI({
          phase: 'kata',
          notesList: k2Notes,
          techniqueScores: [{ id: k2.id, name: k2.name, score: k2Score }],
          phaseAverage: k2Score,
          targetRank: targetRankForCert,
          specificKataName: k2.name,
          aspectScores: aspectScoresKata
        }).map(b => b.text).join('\n');

        katasPayload = [
          { name: k1.name, score: k1Score, text: k1Bullets },
          { name: k2.name, score: k2Score, text: k2Bullets }
        ];
        resolvedKataText = `${k1Bullets}\n\n${k2Bullets}`;
      } else {
        const kataName = kataTechs[0]?.name || 'Kata Oficial';
        const kataNotes = [];
        evals.forEach(ev => {
          const evName = ev.evaluatorName || 'Sensei';
          if (ev.phaseNotes?.kata) kataNotes.push({ evaluatorName: evName, note: ev.phaseNotes.kata });
        });
        const kataTechScores = [{ id: kataTechs[0]?.id || 'kata', name: kataName, score: kataScore }];
        resolvedKataText = synthesizePhaseBulletsWithAI({
          phase: 'kata',
          notesList: kataNotes,
          techniqueScores: kataTechScores,
          phaseAverage: kataScore,
          targetRank: targetRankForCert,
          specificKataName: kataName,
          aspectScores: aspectScoresKata
        }).map(b => b.text).join('\n');

        katasPayload = [
          { name: kataName, score: kataScore, text: resolvedKataText }
        ];
      }

      // Aspectos Positivos: Únicamente lo que el sensei colocó al agregar al atleta uno a uno
      const positiveText = (item.student?.positiveAspects || '').trim();
      let resolvedFinalComments = (item.consolidation?.finalComments || item.finalComments || '').trim();
      if (!resolvedFinalComments) {
        const royEval = evals.find(ev => (ev.evaluatorName && /roy/i.test(ev.evaluatorName)) || (ev.evaluatorEmail && /roy/i.test(ev.evaluatorEmail)));
        if (royEval?.finalComments) {
          resolvedFinalComments = royEval.finalComments.trim();
        } else if (royEval?.phaseNotes?.promedio_final) {
          resolvedFinalComments = royEval.phaseNotes.promedio_final.trim();
        }
      }

      const generalComment = 'Tomar las notas y recomendaciones anteriores para corregir y asi mejorar su nivel';

      const isDay2 = (Number(item?.student?.examDay) === 2);
      const rawStudentExamDate = (selectedCallForDetail?.isMultiDay && isDay2 && selectedCallForDetail?.examEndDate)
        ? selectedCallForDetail.examEndDate
        : (selectedCallForDetail?.examDate || new Date());
      const studentExamDate = formatDateDDMMAAAA(rawStudentExamDate);

      const targetMinPassingScore = getMinPassingScore(targetRankForCert, gradeConfig);

      const { generateTechnicalExamCertificatePDF } = await import('../../lib/pdf/technicalExamCertificateGenerator');
      await generateTechnicalExamCertificatePDF({
        studentName: item.student.name,
        dojoName: selectedDojo?.name || 'Kuma',
        dojoSensei: selectedDojo?.sensei || 'David Artavia Rodríguez',
        targetRank: targetRankForCert,
        examDate: studentExamDate,
        kihonScore,
        kataScore,
        kumiteScore,
        writtenScore,
        finalScore,
        isPassed: item.isPassed !== undefined ? item.isPassed : (finalScore >= targetMinPassingScore),
        minPassingScore: targetMinPassingScore,
        kihonText,
        kataText: resolvedKataText,
        kumiteText,
        katas: katasPayload,
        kata1Name: katasPayload[0]?.name,
        kata1Score: katasPayload[0]?.score,
        kata1Text: katasPayload[0]?.text,
        kata2Name: katasPayload[1]?.name,
        kata2Score: katasPayload[1]?.score,
        kata2Text: katasPayload[1]?.text,
        positiveText,
        finalComments: resolvedFinalComments,
        generalComment,
        evaluators: tribunalSenseis
      });
    } catch (err) {
      console.error(err);
      showAlert('Error al generar la boleta oficial de examen en PDF.', 'Error', true);
    }
  };

  // Estudiantes candidatos en tatami: ÚNICAMENTE los postulados/promovidos con "Listo para Examen"
  const candidateStudents = useMemo(() => {
    return students.filter(s => Boolean(s.isPromotedForExam || s.isReadyForExam));
  }, [students]);

  const totalTatamiBatches = useMemo(() => {
    return Math.max(1, Math.ceil(candidateStudents.length / 6));
  }, [candidateStudents]);

  // Asegurar que el índice de bloque esté siempre dentro de los límites si cambia la lista
  useEffect(() => {
    if (tatamiBatchIndex >= totalTatamiBatches) {
      setTatamiBatchIndex(0);
    }
  }, [tatamiBatchIndex, totalTatamiBatches]);

  const currentTatamiGroup = useMemo(() => {
    return candidateStudents.slice(tatamiBatchIndex * 6, (tatamiBatchIndex + 1) * 6);
  }, [candidateStudents, tatamiBatchIndex]);

  const activeTechnique = useMemo(() => {
    return examTechniques[activeTechniqueIndex] || examTechniques[0];
  }, [examTechniques, activeTechniqueIndex]);

  const adminStarTrackerRef = useRef({});

  // Manejo de puntuación de un rubro específico (1 a 10 estrellas)
  const applyTatamiScore = (studentId, techniqueId, rubricId, score) => {
    setTatamiScores(prev => ({
      ...prev,
      [studentId]: {
        ...(prev[studentId] || {}),
        [techniqueId]: {
          ...((prev[studentId] || {})[techniqueId] || {}),
          [rubricId]: score
        }
      }
    }));
  };

  const handleAdminStarClick = (studentId, techniqueId, rubricId, starNum, e) => {
    e?.preventDefault?.();
    const cellKey = `${studentId}__${techniqueId}__${rubricId}`;
    const now = Date.now();
    const tracker = adminStarTrackerRef.current[cellKey] || { time: 0, star: null, initialVal: 0 };
    const isQuickSecondClick = tracker.star === starNum && (now - tracker.time < 350);

    const currentScore = tatamiScores[studentId]?.[techniqueId]?.[rubricId] || 0;

    if (isQuickSecondClick) {
      const baseVal = tracker.initialVal;
      const targetVal = (baseVal === starNum - 0.5 || currentScore === starNum - 0.5)
        ? starNum
        : starNum - 0.5;
      adminStarTrackerRef.current[cellKey] = { time: 0, star: null, initialVal: targetVal };
      applyTatamiScore(studentId, techniqueId, rubricId, targetVal);
    } else {
      adminStarTrackerRef.current[cellKey] = { time: now, star: starNum, initialVal: currentScore };
      applyTatamiScore(studentId, techniqueId, rubricId, starNum);
    }
  };

  const handleAdminStarDoubleClick = (studentId, techniqueId, rubricId, starNum, e) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    const cellKey = `${studentId}__${techniqueId}__${rubricId}`;
    const currentScore = tatamiScores[studentId]?.[techniqueId]?.[rubricId] || 0;
    const targetVal = currentScore === starNum ? starNum - 0.5 : (currentScore === starNum - 0.5 ? starNum : starNum - 0.5);
    adminStarTrackerRef.current[cellKey] = { time: 0, star: null, initialVal: targetVal };
    applyTatamiScore(studentId, techniqueId, rubricId, targetVal);
  };

  // Manejo de observaciones puntuales por técnica para cada estudiante
  const handleSetObservation = (studentId, techniqueId, text) => {
    setTatamiObservations(prev => {
      const studentMap = prev[studentId] || {};
      return {
        ...prev,
        [studentId]: {
          ...studentMap,
          [techniqueId]: text
        }
      };
    });
  };

  // Promedio de un estudiante en la técnica activa (1 a 5 estrellas)
  const getStudentTechniqueScore = (studentId, technique) => {
    const sScores = tatamiScores[studentId]?.[technique.id] || {};
    const values = technique.rubrics.map(r => sScores[r.id] || 0).filter(v => v > 0);
    if (values.length === 0) return null;
    const avg = values.reduce((a, b) => a + b, 0) / technique.rubrics.length;
    return avg.toFixed(1);
  };

  // Calificación global del estudiante en todo el examen (0 a 100%)
  const getStudentOverallExam = (studentId) => {
    const sMap = tatamiScores[studentId] || {};
    let totalScore = 0;
    let totalMax = 0;
    examTechniques.forEach(tech => {
      const tScores = sMap[tech.id] || {};
      tech.rubrics.forEach(r => {
        const val = tScores[r.id] || 0;
        if (val > 0) {
          totalMax += 10;
          totalScore += val;
        }
      });
    });
    if (totalMax === 0) return { pct: 0, points: 0, totalMax: 0, isPassed: false };
    const pct = Math.round((totalScore / totalMax) * 100);
    const targetStudentObj = students.find(s => (s._id || s.id) === studentId);
    const targetRankForCalc = targetStudentObj?.targetRank || targetStudentObj?.currentRank || '';
    const minPassing = getMinPassingScore(targetRankForCalc, gradeConfig);
    return {
      pct,
      points: totalScore,
      totalMax,
      isPassed: pct >= minPassing,
      minPassing
    };
  };

  // Modal Crear / Editar Estudiante
  const [isStudentModalOpen, setIsStudentModalOpen] = useState(false);
  const [studentModalMode, setStudentModalMode] = useState('create'); // 'create' | 'edit'
  const [editingStudentId, setEditingStudentId] = useState(null);
  const [studentName, setStudentName] = useState('');
  const [studentBirthDate, setStudentBirthDate] = useState('');
  const [studentRank, setStudentRank] = useState(KYU_OPTIONS[0]);
  const [studentNotes, setStudentNotes] = useState('');
  const [studentPhoto, setStudentPhoto] = useState('');
  const [studentPositiveAspects, setStudentPositiveAspects] = useState('');
  const [studentHasSpecialCondition, setStudentHasSpecialCondition] = useState(false);
  const [studentSpecialCondition, setStudentSpecialCondition] = useState('');
  const [isSavingStudent, setIsSavingStudent] = useState(false);
  const photoInputRef = useRef(null);
  const birthDatePickerRef = useRef(null);
  const [isBatchUpdatingStudents, setIsBatchUpdatingStudents] = useState(false);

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

  // Modales de Alerta y Confirmación
  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    confirmText: 'Confirmar',
    isDanger: true,
    onConfirm: () => {}
  });

  const [alertModal, setAlertModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    isError: false
  });

  const showAlert = (message, title = 'Atención', isError = false) => {
    setAlertModal({ isOpen: true, title, message, isError });
  };

  const showConfirm = ({ title, message, onConfirm, confirmText = 'Confirmar', isDanger = true }) => {
    setConfirmModal({ isOpen: true, title, message, onConfirm, confirmText, isDanger });
  };

  // Dojo actualmente seleccionado
  const selectedDojo = useMemo(() => {
    return dojos.find(d => (d._id || d.id) === selectedDojoId) || null;
  }, [dojos, selectedDojoId]);

  // Cargar estudiantes al cambiar el dojo
  useEffect(() => {
    if (!selectedDojoId) return;

    let isMounted = true;
    async function loadStudents() {
      setIsLoadingStudents(true);
      try {
        const data = await getStudentsByDojo(selectedDojoId);
        if (isMounted) {
          setStudents(data);
        }
      } catch (err) {
        console.error('Error cargando estudiantes:', err);
        if (isMounted) {
          showAlert('No se pudieron cargar los estudiantes de este dojo.', 'Error de Carga', true);
        }
      } finally {
        if (isMounted) {
          setIsLoadingStudents(false);
        }
      }
    }

    loadStudents();
    return () => { isMounted = false; };
  }, [selectedDojoId]);

  // Manejo de carga de fotografía de estudiante (máx 2MB)
  const handleStudentPhotoUpload = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 2 * 1024 * 1024) {
        showAlert('La foto es demasiado pesada. El tamaño máximo permitido es 2MB.', 'Archivo muy grande', true);
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        setStudentPhoto(reader.result);
      };
      reader.readAsDataURL(file);
    }
  };

  // Manejo de Modal de Estudiante
  const handleOpenCreateStudent = () => {
    if (!selectedDojo) {
      showAlert('Primero debes seleccionar un dojo.', 'Atención', true);
      return;
    }
    setStudentModalMode('create');
    setEditingStudentId(null);
    setStudentName('');
    setStudentBirthDate('');
    setStudentRank(KYU_OPTIONS[0]);
    setStudentNotes('');
    setStudentPhoto('');
    setStudentPositiveAspects('');
    setStudentHasSpecialCondition(false);
    setStudentSpecialCondition('');
    setIsStudentModalOpen(true);
  };

  const handleOpenEditStudent = (student) => {
    setStudentModalMode('edit');
    setEditingStudentId(student._id || student.id);
    setStudentName(student.name || '');
    setStudentBirthDate(student.birthDate ? formatDateDDMMAAAA(student.birthDate) : '');
    setStudentRank(student.currentRank || KYU_OPTIONS[0]);
    setStudentNotes(student.notes || '');
    setStudentPhoto(student.photo || '');
    setStudentPositiveAspects(student.positiveAspects || '');
    setStudentHasSpecialCondition(Boolean(student.hasSpecialCondition));
    setStudentSpecialCondition(student.specialCondition || '');
    setIsStudentModalOpen(true);
  };

  const handleSaveStudent = async (e) => {
    e.preventDefault();

    if (!studentName.trim()) {
      showAlert('Por favor ingresa el nombre completo del estudiante.', 'Campo Requerido', true);
      return;
    }

    const cleanBirth = (studentBirthDate || '').trim();
    if (cleanBirth && cleanBirth !== 'No indicada' && cleanBirth !== 'No registrada') {
      const parsedBirth = parseCustomDate(cleanBirth);
      if (!parsedBirth) {
        showAlert('La fecha de nacimiento no es válida. Por favor utiliza el formato DD/MM/AAAA (ejemplo: 20/02/1995).', 'Fecha Inválida', true);
        return;
      }

      if (parsedBirth > new Date()) {
        showAlert('La fecha de nacimiento no puede ser una fecha futura.', 'Fecha Inválida', true);
        return;
      }
    }

    const finalPositiveAspects = (studentPositiveAspects || '').trim();
    const finalSpecialCondition = studentHasSpecialCondition
      ? (studentSpecialCondition.trim() || '• Condición especial')
      : '';

    setIsSavingStudent(true);
    try {
      if (studentModalMode === 'create') {
        const res = await createStudent({
          name: studentName,
          birthDate: cleanBirth,
          currentRank: studentRank,
          dojoId: selectedDojo._id || selectedDojo.id,
          notes: studentNotes,
          photo: studentPhoto,
          positiveAspects: finalPositiveAspects,
          hasSpecialCondition: studentHasSpecialCondition,
          specialCondition: finalSpecialCondition
        });

        if (res.success && res.student) {
          setStudents(prev => [...prev, res.student]);
          // Actualizar conteo en la lista de dojos
          setDojos(prev => prev.map(d => {
            if ((d._id || d.id) === selectedDojoId) {
              return { ...d, studentCount: (d.studentCount || 0) + 1 };
            }
            return d;
          }));
          setIsStudentModalOpen(false);
          showAlert(`Estudiante "${res.student.name}" registrado correctamente en ${selectedDojo.name}.`, 'Registro Exitoso');
        } else {
          showAlert(res.error || 'No se pudo registrar el estudiante.', 'Error', true);
        }
      } else {
        const res = await updateStudent(editingStudentId, {
          name: studentName,
          birthDate: cleanBirth,
          currentRank: studentRank,
          notes: studentNotes,
          photo: studentPhoto,
          positiveAspects: finalPositiveAspects,
          hasSpecialCondition: studentHasSpecialCondition,
          specialCondition: finalSpecialCondition
        });

        if (res.success && res.student) {
          setStudents(prev => prev.map(s => (String(s._id || s.id) === String(editingStudentId)) ? res.student : s));
          setCallReadyStudents(prev => prev.map(s => (String(s._id || s.id) === String(editingStudentId)) ? res.student : s));
          setDojoAllStudents(prev => prev.map(s => (String(s._id || s.id) === String(editingStudentId)) ? res.student : s));
          setIsStudentModalOpen(false);
          showAlert(`Datos de "${res.student.name}" actualizados con éxito.`, 'Actualización Exitosa');
        } else {
          showAlert(res.error || 'No se pudo actualizar el estudiante.', 'Error', true);
        }
      }
    } catch (err) {
      console.error('Error al guardar estudiante:', err);
      showAlert('Ocurrió un error inesperado al guardar.', 'Error', true);
    } finally {
      setIsSavingStudent(false);
    }
  };

  const handleDeleteStudent = (student) => {
    showConfirm({
      title: 'Eliminar Estudiante',
      message: `¿Estás seguro de que deseas eliminar a "${student.name}" del padrón de ${selectedDojo?.name}? Esta acción no se puede deshacer.`,
      confirmText: 'Sí, Eliminar',
      isDanger: true,
      onConfirm: async () => {
        try {
          const res = await deleteStudent(student._id || student.id);
          if (res.success) {
            setStudents(prev => prev.filter(s => (s._id || s.id) !== (student._id || student.id)));
            setDojos(prev => prev.map(d => {
              if ((d._id || d.id) === selectedDojoId) {
                return { ...d, studentCount: Math.max(0, (d.studentCount || 1) - 1) };
              }
              return d;
            }));
            showAlert(`El estudiante "${student.name}" fue eliminado del padrón.`, 'Eliminado');
          } else {
            showAlert(res.error || 'No se pudo eliminar el estudiante.', 'Error', true);
          }
        } catch (err) {
          console.error(err);
          showAlert('Error al procesar la eliminación.', 'Error', true);
        }
      }
    });
  };

  // Edad en tiempo real para el modal
  const modalCalculatedAge = useMemo(() => {
    return calculateAge(studentBirthDate);
  }, [studentBirthDate]);

  const renderCallRow = (call, isPast = false) => {
    const matchedDojo = dojos.find(d => 
      String(d.id || d._id) === String(call.dojoId) || 
      d.name?.toLowerCase().trim() === call.dojoName?.toLowerCase().trim()
    );

    return (
      <tr 
        key={call._id || call.id} 
        className={`transition-colors group ${isPast ? 'hover:bg-slate-100/70 bg-slate-50/40 text-slate-700' : 'hover:bg-blue-50/20'}`}
      >
<td className="py-4 px-5 align-middle">
                                    <div className="space-y-1.5 max-w-xs sm:max-w-sm">
                                      <div className="font-black text-sm text-gray-900 group-hover:text-[#2D2E83] transition-colors leading-snug">
                                        {call.title?.replace(/^Convocatoria Oficial de Examen Técnico\s*[-—–:]\s*/i, '') || call.title || call.dojoName}
                                      </div>
                                      <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
                                        <span className="flex items-center gap-1 font-bold">
                                          <Calendar className="w-3.5 h-3.5 text-gray-400" />
                                          {call.isMultiDay ? `${formatDateDDMMAAAA(call.examDate)} y ${formatDateDDMMAAAA(call.examEndDate) || 'Día 2'}` : formatDateDDMMAAAA(call.examDate)}
                                        </span>
                                        {call.isMultiDay && (
                                          <span className="px-1.5 py-0.2 rounded-full text-[10px] font-black uppercase tracking-wider bg-blue-100 text-[#2D2E83] border border-blue-200">
                                            2 Días
                                          </span>
                                        )}
                                        <span>•</span>
                                        <span className="flex items-center gap-1 text-gray-500">
                                          <Clock className="w-3.5 h-3.5 text-gray-400" />
                                          {call.startTime}
                                        </span>
                                      </div>
                                    </div>
                                  </td>

                                {/* Col 2: Dojo Sede con Logo a la Izquierda */}
                                <td className="py-4 px-4 align-middle">
                                  <div className="flex items-center gap-2.5 min-w-0 max-w-[220px]">
                                    <div className="w-9 h-9 rounded-xl overflow-hidden border border-gray-200 bg-white shrink-0 flex items-center justify-center shadow-2xs">
                                      <img
                                        src={matchedDojo?.logo || '/images/dojos/default_logo.jpg'}
                                        alt={`Logo ${call.dojoName}`}
                                        className="w-full h-full object-contain p-0.5"
                                        onError={(e) => {
                                          e.currentTarget.onerror = null;
                                          e.currentTarget.src = '/images/dojos/default_logo.jpg';
                                        }}
                                      />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="font-bold text-gray-900 truncate">
                                          {call.dojoName || 'Dojo'}
                                        </span>
                                        {matchedDojo?.province && (
                                          <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-blue-50 text-[#2D2E83] border border-blue-200/60 shrink-0">
                                            {matchedDojo.province}
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[10px] text-gray-500 font-medium truncate mt-0.5">
                                        Sensei: {matchedDojo?.sensei || call.dojoSensei || 'Sensei Titular'}
                                      </p>
                                    </div>
                                  </div>
                                </td>

                                {/* Col 3: Tribunal de Senseis */}
                                <td className="py-4 px-4 align-middle">
                                  <div className="space-y-1.5 max-w-[220px]">
                                    <div className="flex flex-wrap gap-1">
                                      {(call.evaluators && call.evaluators.length > 0) ? (
                                        call.evaluators.map((ev, evIdx) => (
                                          <span
                                            key={evIdx}
                                            className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-gray-100 text-gray-700 border border-gray-200 truncate max-w-[180px]"
                                            title={`${ev.name} (${ev.role || 'Sinodal'})`}
                                          >
                                            🥋 {ev.name}
                                          </span>
                                        ))
                                      ) : (
                                        <span className="text-gray-400 text-[11px] italic">
                                          {call.evaluatorCount || 1} Senseis
                                        </span>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenEditTribunal(call)}
                                      className="text-[10px] text-[#2D2E83] hover:text-[#BE1622] font-black flex items-center gap-1 transition-colors cursor-pointer hover:underline"
                                      title="Modificar Senseis del tribunal"
                                    >
                                      <Edit3 className="w-3 h-3" />
                                      <span>Editar Senseis ({call.evaluators?.length || call.evaluatorCount || 0})</span>
                                    </button>
                                    {call.evaluatorPin && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          navigator.clipboard?.writeText(call.evaluatorPin);
                                          setCopiedCallPinId(call._id || call.id);
                                          setTimeout(() => setCopiedCallPinId(null), 2000);
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-[10px] font-bold transition-colors cursor-pointer"
                                        title="Clic para copiar el PIN de mesa de 6 dígitos"
                                      >
                                        <KeyRound className="w-3 h-3 text-amber-600" />
                                        <span>PIN:</span>
                                        <span className="font-mono font-black tracking-wider">{call.evaluatorPin}</span>
                                        {copiedCallPinId === (call._id || call.id) ? (
                                          <Check className="w-3 h-3 text-emerald-600" />
                                        ) : (
                                          <Copy className="w-2.5 h-2.5 text-amber-700" />
                                        )}
                                      </button>
                                    )}
                                  </div>
                                </td>

                                {/* Col 4: Estado (Toggle Switch Abierta / Cerrada) */}
                                <td className="py-4 px-4 align-middle text-center">
                                  <div className="inline-flex flex-col items-center justify-center gap-1.5">
                                    <button
                                      type="button"
                                      role="switch"
                                      aria-checked={call.status !== 'cerrado'}
                                      onClick={(e) => handleToggleCallStatus(call, e)}
                                      disabled={togglingCallId === (call._id || call.id)}
                                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-[#2D2E83] focus:ring-offset-1 select-none disabled:opacity-60 ${
                                        call.status !== 'cerrado' ? 'bg-emerald-600' : 'bg-gray-300'
                                      }`}
                                      title={`Convocatoria ${call.status !== 'cerrado' ? 'Abierta (Clic para cerrar)' : 'Cerrada (Clic para reabrir)'}`}
                                    >
                                      <span
                                        className={`pointer-events-none flex items-center justify-center h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                                          call.status !== 'cerrado' ? 'translate-x-5' : 'translate-x-0'
                                        }`}
                                      >
                                        {togglingCallId === (call._id || call.id) ? (
                                          <Loader2 className="w-3 h-3 text-[#2D2E83] animate-spin" />
                                        ) : (
                                          <span className={`w-1.5 h-1.5 rounded-full ${call.status !== 'cerrado' ? 'bg-emerald-600' : 'bg-gray-400'}`} />
                                        )}
                                      </span>
                                    </button>

                                    <span className={`text-[10px] font-black uppercase tracking-wider font-mono px-2 py-0.5 rounded-md border shadow-2xs ${
                                      call.status !== 'cerrado'
                                        ? 'text-emerald-800 bg-emerald-50 border-emerald-300'
                                        : 'text-gray-600 bg-gray-100 border-gray-200'
                                    }`}>
                                      {call.status !== 'cerrado' ? 'Abierta' : 'Cerrada'}
                                    </span>
                                  </div>
                                </td>

                                {/* Col 5: Padrón & Bloques */}
                                <td className="py-4 px-4 align-middle text-center">
                                  <div className="inline-flex flex-col items-center gap-1">
                                    <span className="px-2.5 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-700 font-bold text-xs">
                                      {call.aspirantsCount || 0} aspirantes
                                    </span>
                                    <span className="text-[10px] text-gray-500 font-mono">
                                      {call.schedulesCount || (call.schedules?.length) || 0} bloques (máx {call.maxPerBloque || 6})
                                    </span>
                                  </div>
                                </td>

                                {/* Col 6: Acciones */}
                                <td className="py-4 px-5 align-middle text-right">
                                  <div className="flex items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const cId = call._id || call.id;
                                        if (cId) {
                                          router.push(`/admin/examinations/technical/${cId}/bloques`);
                                        } else {
                                          handleOpenCallDetail(call);
                                        }
                                      }}
                                      className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                                      title={`Configurar bloques de ${call.maxPerBloque || 6} y examinandos`}
                                    >
                                      <SlidersHorizontal className="w-3.5 h-3.5" />
                                      <span>Configurar</span>
                                    </button>

                                    <Link
                                      href={`/convocatoria/${call.accessToken}`}
                                      target="_blank"
                                      className="p-1.5 text-gray-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors border border-transparent hover:border-indigo-200 cursor-pointer"
                                      title="Abrir vista pública del Dojo"
                                    >
                                      <ArrowRight className="w-4 h-4" />
                                    </Link>


                                    <button
                                      type="button"
                                      onClick={() => handleDeleteExamCall(call)}
                                      className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors border border-transparent hover:border-rose-200 cursor-pointer"
                                      title="Eliminar convocatoria"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
    );
  };

  return (
    <div className="w-full space-y-2.5 pt-0.5 pb-12 font-sans text-gray-900">
      {/* Breadcrumb Principal */}
      <div className="flex items-center justify-between gap-4 border-b border-gray-200/80 pb-2">
        <div className="flex items-center gap-2 text-xs font-bold text-gray-500">
          <Link href="/admin/examinations" className="text-[#2D2E83] hover:underline flex items-center gap-1.5 transition-colors">
            <ArrowLeft className="w-3.5 h-3.5" />
            Examinaciones
          </Link>
          <span className="text-gray-400">/</span>
          <span className="text-[#BE1622] font-mono uppercase tracking-wider">Módulo Técnico</span>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* TAB 0: CONVOCATORIAS OFICIALES Y ENLACE ÚNICO DEL DOJO (ETAPA 1) */}
      {/* ========================================================================= */}
      {activeTab === 'convocatorias' && (
        <div className="space-y-3.5 w-full">
          {selectedCallForDetail ? (
            /* ========================================================================= */
            /* VISTA DETALLE: GESTIÓN DE EXAMINANDOS Y CONFIGURACIÓN DE BLOQUES DE 6 */
            /* ========================================================================= */
            <div className="space-y-3.5">
              {/* Barra Superior de Navegación de la Convocatoria: Sub-Pestañas Ágiles */}
              <div className="bg-white/95 backdrop-blur-md border border-gray-200/90 rounded-2xl p-2 sm:p-2.5 shadow-xs flex flex-wrap items-center justify-between gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCallForDetail(null);
                    router.push('/admin/examinations/technical');
                  }}
                  className="px-3.5 py-2 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Volver al Listado</span>
                </button>

                {/* Selector de Día para Convocatorias Multi-Día (Visible en todas las sub-pestañas) */}
                {selectedCallForDetail?.isMultiDay && (
                  <div className="flex items-center gap-1 p-1 bg-gray-100/90 rounded-xl text-xs font-bold shadow-2xs">
                    <button
                      type="button"
                      onClick={() => setActiveCallDayFilter(1)}
                      className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                        (Number(activeCallDayFilter) === 2 ? 2 : 1) === 1
                          ? 'bg-[#2D2E83] text-white shadow-2xs font-black'
                          : 'text-gray-600 hover:text-gray-900 hover:bg-gray-200/60'
                      }`}
                    >
                      <span>🌅 Día 1</span>
                      <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-white/20 font-mono">
                        {callReadyStudents.filter(s => (Number(s.examDay) === 2 ? 2 : 1) === 1).length}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveCallDayFilter(2)}
                      className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                        (Number(activeCallDayFilter) === 2 ? 2 : 1) === 2
                          ? 'bg-[#BE1622] text-white shadow-2xs font-black'
                          : 'text-gray-600 hover:text-gray-900 hover:bg-gray-200/60'
                      }`}
                    >
                      <span>🔴 Día 2</span>
                      <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-white/20 font-mono">
                        {callReadyStudents.filter(s => (Number(s.examDay) === 2 ? 2 : 1) === 2).length}
                      </span>
                    </button>
                  </div>
                )}

                {/* Selector de Pestañas: Bloques vs Mi Evaluación (Admin) vs Monitor del Tribunal */}
                <div className="flex items-center gap-1.5 p-1 bg-gray-100/90 rounded-xl text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => {
                      setCallDetailSubTab('bloques');
                      const cId = selectedCallForDetail?._id || selectedCallForDetail?.id;
                      if (cId) router.push(`/admin/examinations/technical/${cId}/bloques`);
                    }}
                    className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                      callDetailSubTab === 'bloques'
                        ? 'bg-white text-indigo-950 shadow-2xs font-black'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5 text-indigo-600" />
                    <span>📋 Bloques y Horarios</span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-indigo-50 text-indigo-700 font-mono">
                      {callBloques.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const cId = selectedCallForDetail?._id || selectedCallForDetail?.id;
                      if (cId) {
                        router.push(`/admin/examinations/technical/${cId}/evaluar`);
                      } else {
                        setCallDetailSubTab('evaluation');
                      }
                    }}
                    className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                      callDetailSubTab === 'evaluation'
                        ? 'bg-white text-amber-950 shadow-2xs font-black'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                    title="Califica técnica por técnica con estrellas a la par de los otros jueces"
                  >
                    <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                    <span>⭐ Mi Evaluación</span>
                    <span className="text-[9px] px-1.5 py-0.2 rounded-full border bg-amber-50 text-amber-800 border-amber-200">
                      Admin Juez
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const cId = selectedCallForDetail?._id || selectedCallForDetail?.id;
                      if (cId) {
                        router.push(`/admin/examinations/technical/${cId}/monitor`);
                      } else {
                        setCallDetailSubTab('monitor');
                      }
                    }}
                    className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                      callDetailSubTab === 'monitor'
                        ? 'bg-white text-blue-950 shadow-2xs font-black'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                    title="Supervisa en vivo el avance de los Senseis evaluadores y envía sus enlaces"
                  >
                    <Users className="w-3.5 h-3.5 text-blue-600" />
                    <span>📡 Monitor del Tribunal</span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded-full font-mono bg-blue-50 text-blue-700">
                      {(selectedCallForDetail.evaluators || []).length}
                    </span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenEditTribunal(selectedCallForDetail)}
                    className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-[#2D2E83] border border-blue-200/90 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95"
                    title="Modificar Senseis del Tribunal Evaluador"
                  >
                    <Users className="w-3.5 h-3.5 text-[#2D2E83]" />
                    <span>Editar Tribunal</span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-blue-100 text-[#2D2E83] font-mono font-bold">
                      {(selectedCallForDetail.evaluators || []).length}
                    </span>
                  </button>
                  {(() => {
                    const callDojo = dojos.find(d => String(d._id || d.id) === String(selectedCallForDetail.dojoId))
                      || dojos.find(d => (d.name || '').trim().toLowerCase() === (selectedCallForDetail.dojoName || '').trim().toLowerCase());
                    const dojoLogoSrc = callDojo?.logo || selectedCallForDetail?.dojoLogo || '/images/dojos/default_logo.jpg';

                    return (
                      <div className="flex items-center gap-2 bg-gray-50/90 hover:bg-white border border-gray-200/90 py-1 px-2.5 rounded-xl shadow-2xs transition-all">
                        <div className="w-6 h-6 rounded-full overflow-hidden border border-gray-300 bg-white shrink-0 flex items-center justify-center shadow-xs">
                          <img
                            src={dojoLogoSrc}
                            alt={`Logo ${selectedCallForDetail.dojoName}`}
                            className="w-full h-full object-contain p-0.5"
                            onError={(e) => {
                              e.currentTarget.onerror = null;
                              e.currentTarget.src = '/images/iskf-logo.png';
                            }}
                          />
                        </div>
                        <span className="text-xs font-black text-gray-900 truncate max-w-[150px] sm:max-w-[220px]">
                          {selectedCallForDetail.dojoName}
                        </span>
                      </div>
                    );
                  })()}
                  <button
                    type="button"
                    onClick={() => handleDeleteExamCall(selectedCallForDetail)}
                    className="p-2 text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded-xl transition-colors border border-rose-200/80 flex items-center justify-center cursor-pointer active:scale-95"
                    title="Eliminar convocatoria"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {callDetailSubTab === 'bloques' && (
                <>
                  {/* Selector de Días con Exclusión Mutua Estricta para Convocatoria de 2 Días */}
                  {selectedCallForDetail?.isMultiDay && (
                    <div className="bg-gradient-to-r from-blue-50/90 via-indigo-50/80 to-purple-50/90 border border-indigo-200/90 rounded-2xl p-3 shadow-xs flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <div className="w-8 h-8 rounded-xl bg-[#2D2E83] text-white flex items-center justify-center shadow-xs shrink-0">
                          <Calendar className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-black text-gray-900">
                              Convocatoria Multidía de 2 Fechas Consecutivas
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-300">
                              🔒 Exclusión Mutua Activa
                            </span>
                          </div>
                          <p className="text-[11px] text-gray-500">
                            Los karatecas asignados a un día no aparecen en el otro. Puedes trasladarlos de día con un solo clic.
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 p-1.5 bg-white/95 border border-indigo-200/80 rounded-xl text-xs font-bold shadow-2xs">
                        <button
                          type="button"
                          onClick={() => setActiveCallDayFilter(1)}
                          className={`px-4 py-2 rounded-lg transition-all flex items-center gap-2 cursor-pointer ${
                            (Number(activeCallDayFilter) === 2 ? 2 : 1) === 1
                              ? 'bg-[#2D2E83] text-white shadow-2xs font-black ring-2 ring-[#2D2E83]/20'
                              : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
                          }`}
                        >
                          <span>🥋 Día 1: {formatDateDDMMAAAA(selectedCallForDetail.examDate) || 'Fecha 1'}</span>
                          <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-bold ${
                            (Number(activeCallDayFilter) === 2 ? 2 : 1) === 1 ? 'bg-white/20 text-white' : 'bg-blue-100 text-[#2D2E83]'
                          }`}>
                            {callReadyStudents.filter(s => (Number(s.examDay) === 2 ? 2 : 1) === 1).length} atletas
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setActiveCallDayFilter(2)}
                          className={`px-4 py-2 rounded-lg transition-all flex items-center gap-2 cursor-pointer ${
                            (Number(activeCallDayFilter) === 2 ? 2 : 1) === 2
                              ? 'bg-[#BE1622] text-white shadow-2xs font-black ring-2 ring-[#BE1622]/20'
                              : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
                          }`}
                        >
                          <span>🥋 Día 2: {formatDateDDMMAAAA(selectedCallForDetail.examEndDate) || 'Fecha 2'}</span>
                          <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-bold ${
                            (Number(activeCallDayFilter) === 2 ? 2 : 1) === 2 ? 'bg-white/20 text-white' : 'bg-red-100 text-[#BE1622]'
                          }`}>
                            {callReadyStudents.filter(s => (Number(s.examDay) === 2 ? 2 : 1) === 2).length} atletas
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Barra de Acciones Superior Compacta de bloques */}
                  <div className="bg-white/95 backdrop-blur-md border border-gray-200/90 rounded-2xl p-3 sm:p-3.5 shadow-xs flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 flex-wrap">
                      <div className="text-xs font-bold text-gray-700">
                        Configuración de Bloques
                      </div>

                      {/* Control Interactivo de Capacidad de Karatecas por Bloque */}
                      <div className="flex items-center gap-1.5 bg-indigo-50/80 border border-indigo-200/90 rounded-xl px-2.5 py-1 text-xs shadow-2xs">
                        <span className="text-[11px] font-black uppercase text-indigo-900 tracking-wider">
                          Karatecas por Bloque:
                        </span>
                        <div className="flex items-center gap-1 bg-white border border-indigo-300 rounded-lg p-0.5 shadow-2xs">
                          <button
                            type="button"
                            disabled={detailMaxPerBloque <= 1 || isUpdatingMaxPerBloque}
                            onClick={() => handleChangeMaxPerBloque(detailMaxPerBloque - 1)}
                            className="w-6 h-6 rounded flex items-center justify-center font-black text-indigo-700 hover:bg-indigo-100 disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                            title="Reducir capacidad de karatecas por bloque"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            value={detailMaxPerBloque}
                            onChange={(e) => handleChangeMaxPerBloque(e.target.value)}
                            className="w-10 text-center font-mono font-black text-xs text-indigo-950 focus:outline-none"
                            title="Capacidad máxima de aspirantes por bloque"
                          />
                          <button
                            type="button"
                            disabled={detailMaxPerBloque >= 50 || isUpdatingMaxPerBloque}
                            onClick={() => handleChangeMaxPerBloque(detailMaxPerBloque + 1)}
                            className="w-6 h-6 rounded flex items-center justify-center font-black text-indigo-700 hover:bg-indigo-100 disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
                            title="Aumentar capacidad de karatecas por bloque"
                          >
                            +
                          </button>
                        </div>
                        {isUpdatingMaxPerBloque && (
                          <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin ml-0.5" />
                        )}
                      </div>
                    </div>

                {/* Botones de Acción de bloques y Convocatoria Alineados */}
                <div className="flex flex-wrap items-center gap-2.5">
                  {/* Ver y Compartir Enlace Público de bloques */}
                  {selectedCallForDetail?.isMultiDay ? (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {/* Ver Día Activo */}
                      <a
                        href={`/bloques/${selectedCallForDetail?.accessToken}?dia=${Number(activeCallDayFilter) === 2 ? 2 : 1}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3.5 py-2.5 bg-gradient-to-r from-[#2D2E83] to-indigo-800 hover:from-indigo-900 hover:to-indigo-950 text-white rounded-xl text-xs font-black transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer active:scale-95"
                        title={`Abrir vista pública del Día ${Number(activeCallDayFilter) === 2 ? 2 : 1}`}
                      >
                        <ExternalLink className="w-4 h-4 text-amber-300" />
                        <span>📋 Ver Día {Number(activeCallDayFilter) === 2 ? 2 : 1}</span>
                      </a>

                      {/* Botón rápido Copiar Día 1 */}
                      <button
                        type="button"
                        onClick={() => {
                          if (typeof window !== 'undefined' && selectedCallForDetail?.accessToken) {
                            const url = `${window.location.origin}/bloques/${selectedCallForDetail.accessToken}?dia=1`;
                            navigator.clipboard.writeText(url);
                            showAlert(`✓ Enlace exclusivo del DÍA 1 copiado al portapapeles:\n${url}`, 'Enlace Día 1 Copiado');
                          }
                        }}
                        className="px-2.5 py-2 text-[#2D2E83] hover:text-white hover:bg-[#2D2E83] bg-blue-50 rounded-xl transition-all border border-blue-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer active:scale-95 shadow-2xs"
                        title="Copiar enlace público exclusivo del Día 1"
                      >
                        <Share2 className="w-3.5 h-3.5 text-[#2D2E83]" />
                        <span>Copiar Día 1</span>
                      </button>

                      {/* Botón rápido Copiar Día 2 */}
                      <button
                        type="button"
                        onClick={() => {
                          if (typeof window !== 'undefined' && selectedCallForDetail?.accessToken) {
                            const url = `${window.location.origin}/bloques/${selectedCallForDetail.accessToken}?dia=2`;
                            navigator.clipboard.writeText(url);
                            showAlert(`✓ Enlace exclusivo del DÍA 2 copiado al portapapeles:\n${url}`, 'Enlace Día 2 Copiado');
                          }
                        }}
                        className="px-2.5 py-2 text-[#BE1622] hover:text-white hover:bg-[#BE1622] bg-red-50 rounded-xl transition-all border border-red-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer active:scale-95 shadow-2xs"
                        title="Copiar enlace público exclusivo del Día 2"
                      >
                        <Share2 className="w-3.5 h-3.5 text-[#BE1622]" />
                        <span>Copiar Día 2</span>
                      </button>

                      {/* Botón rápido Copiar Ambos Días */}
                      <button
                        type="button"
                        onClick={() => {
                          if (typeof window !== 'undefined' && selectedCallForDetail?.accessToken) {
                            const url = `${window.location.origin}/bloques/${selectedCallForDetail.accessToken}?dia=all`;
                            navigator.clipboard.writeText(url);
                            showAlert(`✓ Enlace completo de AMBOS DÍAS copiado al portapapeles:\n${url}`, 'Enlace Copiado');
                          }
                        }}
                        className="p-2 text-gray-600 hover:text-gray-900 bg-gray-100 hover:bg-gray-200 rounded-xl transition-all border border-gray-200 flex items-center justify-center cursor-pointer active:scale-95"
                        title="Copiar enlace con ambos días juntos"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      {/* Ver y Compartir Enlace Público de bloques */}
                      <a
                        href={`/bloques/${selectedCallForDetail?.accessToken}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-4 py-2.5 bg-gradient-to-r from-[#2D2E83] to-indigo-800 hover:from-indigo-900 hover:to-indigo-950 text-white rounded-xl text-xs font-black transition-all shadow-sm flex items-center justify-center gap-2 cursor-pointer active:scale-95"
                        title="Abrir enlace público de bloques y horarios"
                      >
                        <ExternalLink className="w-4 h-4 text-amber-300" />
                        <span>📋 Ver / Compartir Bloques</span>
                      </a>

                      {/* Copiar Enlace Directo */}
                      <button
                        type="button"
                        onClick={() => {
                          if (typeof window !== 'undefined' && selectedCallForDetail?.accessToken) {
                            const url = `${window.location.origin}/bloques/${selectedCallForDetail.accessToken}`;
                            navigator.clipboard.writeText(url);
                            showAlert('✓ Enlace público de bloques y horarios copiado al portapapeles. Puedes compartirlo con el Sensei o terceros.', 'Enlace Copiado');
                          }
                        }}
                        className="p-2.5 text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100 rounded-xl transition-colors border border-indigo-200 flex items-center justify-center cursor-pointer active:scale-95"
                        title="Copiar enlace directo de bloques para compartir con terceros"
                      >
                        <Share2 className="w-4 h-4" />
                      </button>
                    </>
                  )}

                  {/* 2. Agrupar en bloques */}
                  <button
                    type="button"
                    onClick={handleAutoGroupBloques}
                    className="px-4 py-2.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-black transition-all shadow-sm flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                    title={`Divide a los examinandos listos en bloques de máximo ${detailMaxPerBloque} karatecas`}
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>
                      {selectedCallForDetail?.isMultiDay
                        ? `⚡ Agrupar Bloques Día ${Number(activeCallDayFilter) === 2 ? 2 : 1}`
                        : `⚡ Agrupar en bloques de ${detailMaxPerBloque}`}
                    </span>
                  </button>

                  {/* Eliminar Convocatoria */}
                  <button
                    type="button"
                    onClick={() => handleDeleteExamCall(selectedCallForDetail)}
                    className="p-2.5 text-rose-600 hover:text-rose-800 hover:bg-rose-50 rounded-xl transition-colors border border-rose-200/80 flex items-center justify-center cursor-pointer active:scale-95"
                    title="Eliminar convocatoria"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Paneles de Dos Columnas: Examinandos Listos vs Configuración de bloques */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Columna Izquierda: Gestión Ágil de Examinandos (Postulados vs No Postulados del Dojo) */}
                <div 
                  className={`lg:col-span-5 space-y-4 rounded-2xl transition-all ${
                    dragOverTargetId === 'unassigned' && draggedStudentData?.sourceBloqueId
                      ? 'ring-2 ring-amber-400 bg-amber-50/50 p-1'
                      : ''
                  }`}
                  onDragOver={(e) => {
                    if (draggedStudentData?.sourceBloqueId) {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverTargetId !== 'unassigned') setDragOverTargetId('unassigned');
                    }
                  }}
                  onDragLeave={(e) => {
                    if (e.currentTarget.contains(e.relatedTarget)) return;
                    if (dragOverTargetId === 'unassigned') setDragOverTargetId(null);
                  }}
                  onDrop={handleDropOnUnassigned}
                >
                  <div className="bg-white rounded-2xl border border-gray-200/90 p-4 shadow-xs">
                    {/* Encabezado del Panel Izquierdo */}
                    <div className="flex items-center justify-between gap-2 pb-3 border-b border-gray-100">
                      <div>
                        <h3 className="text-sm font-black text-gray-900 flex items-center gap-1.5">
                          <Users className="w-4 h-4 text-[#2D2E83]" />
                          <span>Padrón de Alumnos del Dojo</span>
                        </h3>
                        <p className="text-[11px] text-gray-500">
                          Convoca o despostula karatecas sin salir de esta pantalla
                        </p>
                      </div>
                      <span className="px-2.5 py-1 rounded-full text-xs font-mono font-black bg-indigo-50 text-indigo-700 border border-indigo-200">
                        {callReadyStudents.length} postulados
                      </span>
                    </div>

                    {/* Selector de Pestañas Ágiles: Postulados vs No Postulados */}
                    <div className="flex items-center gap-1.5 p-1 bg-gray-100/80 rounded-xl my-3 text-xs font-bold">
                      <button
                        type="button"
                        onClick={() => setStudentListFilterTab('promoted')}
                        className={`flex-1 py-1.5 px-2.5 rounded-lg text-center transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                          studentListFilterTab === 'promoted'
                            ? 'bg-white text-indigo-900 shadow-2xs font-black'
                            : 'text-gray-500 hover:text-gray-900'
                        }`}
                      >
                        <Users className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Postulados {selectedCallForDetail?.isMultiDay ? `Día ${Number(activeCallDayFilter) === 2 ? 2 : 1}` : ''} ({filteredReadyStudents.length})</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setStudentListFilterTab('unpromoted')}
                        onDragOver={(e) => {
                          if (draggedStudentData) {
                            e.preventDefault();
                            e.stopPropagation();
                            e.dataTransfer.dropEffect = 'move';
                            if (dragOverTargetId !== 'unpromoted_tab') setDragOverTargetId('unpromoted_tab');
                          }
                        }}
                        onDragLeave={(e) => {
                          e.stopPropagation();
                          if (dragOverTargetId === 'unpromoted_tab') setDragOverTargetId(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setDragOverTargetId(null);
                          let data = draggedStudentData;
                          if (!data) {
                            try {
                              const raw = e.dataTransfer.getData('application/json');
                              if (raw) data = JSON.parse(raw);
                            } catch (err) {
                              console.debug('Error en drop:', err);
                            }
                          }
                          if (data?.studentId) {
                            const st = callReadyStudents.find(s => (s._id || s.id) === data.studentId) ||
                                       dojoAllStudents.find(s => (s._id || s.id) === data.studentId);
                            if (st) {
                              handleToggleStudentPromotion(st, false);
                              setStudentListFilterTab('unpromoted');
                            }
                          }
                          setDraggedStudentData(null);
                        }}
                        className={`flex-1 py-1.5 px-2.5 rounded-lg text-center transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                          dragOverTargetId === 'unpromoted_tab'
                            ? 'bg-rose-100 text-rose-900 border-2 border-dashed border-rose-400 scale-[1.02] shadow-sm font-black animate-pulse'
                            : studentListFilterTab === 'unpromoted'
                            ? 'bg-white text-amber-900 shadow-2xs font-black'
                            : 'text-gray-500 hover:text-gray-900'
                        }`}
                        title="Ver no postulados (o arrastra a un karateca aquí para desconvocarlo)"
                      >
                        <UserMinus className={`w-3.5 h-3.5 ${dragOverTargetId === 'unpromoted_tab' ? 'text-rose-600' : 'text-amber-600'}`} />
                        <span>{dragOverTargetId === 'unpromoted_tab' ? 'Soltar para Desconvocar' : `No Postulados (${unpromotedDojoStudents.length})`}</span>
                      </button>
                    </div>

                    {/* Barra de Búsqueda Rápida */}
                    <div className="relative mb-3">
                      <input
                        type="text"
                        value={studentSearchQuery}
                        onChange={(e) => setStudentSearchQuery(e.target.value)}
                        placeholder={studentListFilterTab === 'promoted' ? "Buscar entre postulados..." : "Buscar alumno del dojo para convocar..."}
                        className="w-full pl-8 pr-7 py-1.5 bg-gray-50/90 border border-gray-200 rounded-xl text-xs text-gray-800 placeholder-gray-400 focus:bg-white focus:border-indigo-500 outline-hidden transition-all shadow-2xs"
                      />
                      <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2.5 pointer-events-none" />
                      {studentSearchQuery && (
                        <button
                          type="button"
                          onClick={() => setStudentSearchQuery('')}
                          className="absolute right-2.5 top-2 text-gray-400 hover:text-gray-600 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    {/* Aviso visual al arrastrar un karateca desde un bloque para desasignarlo */}
                    {draggedStudentData?.sourceBloqueId && (
                      <div className={`mb-3 py-2 px-3 rounded-xl text-center text-xs font-bold border transition-all ${
                        dragOverTargetId === 'unassigned'
                          ? 'bg-amber-100 text-amber-900 border-amber-300 animate-pulse'
                          : 'bg-amber-50 text-amber-700 border-amber-200 border-dashed'
                      }`}>
                        ⬇️ Suelta aquí para desasignar de el bloque
                      </div>
                    )}

                    {isLoadingCallStudents ? (
                      <div className="py-12 text-center">
                        <Loader2 className="w-6 h-6 text-indigo-600 animate-spin mx-auto mb-2" />
                        <p className="text-xs text-gray-500 font-bold">Cargando alumnos del dojo...</p>
                      </div>
                    ) : studentListFilterTab === 'promoted' ? (
                      /* ========================================================================= */
                      /* PESTAÑA 1: EXAMINANDOS POSTULADOS / CONVOCADOS */
                      /* ========================================================================= */
                      filteredReadyStudents.length === 0 ? (
                        <div className="py-10 text-center text-gray-500 border-2 border-dashed border-gray-200 rounded-xl p-4">
                          <Users className="w-8 h-8 mx-auto text-gray-300 mb-2" />
                          <p className="text-xs font-bold text-gray-700">
                            {studentSearchQuery ? 'No se encontraron postulados con ese nombre' : 'No hay karatecas postulados todavía'}
                          </p>
                          <p className="text-[11px] text-gray-400 max-w-xs mx-auto mt-1 mb-3">
                            Puedes convocar alumnos directamente desde la pestaña &ldquo;No Postulados&rdquo;.
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setStudentListFilterTab('unpromoted');
                              setStudentSearchQuery('');
                            }}
                            className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-xs font-bold transition-all shadow-2xs inline-flex items-center gap-1 cursor-pointer"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            <span>Ver Alumnos No Postulados</span>
                          </button>
                        </div>
                      ) : (
                        <div className="divide-y divide-gray-100 max-h-[580px] overflow-y-auto pr-2 space-y-0.5 custom-scrollbar">
                          {filteredReadyStudents.map((st, idx) => {
                            const sId = st._id || st.id;
                            const assignedBloque = callBloques.find(t => (t.studentIds || []).includes(sId));
                            const belt = getBeltBadge(st.currentRank);
                            const isBeingDragged = draggedStudentData?.studentId === sId;

                            return (
                              <div 
                                key={sId}
                                draggable={true}
                                onDragStart={(e) => handleStudentDragStart(e, sId, assignedBloque?.id || null)}
                                onDragEnd={handleStudentDragEnd}
                                className={`group py-2 flex items-center justify-between gap-2 px-2 rounded-xl transition-all cursor-grab active:cursor-grabbing border select-none ${
                                  isBeingDragged
                                    ? 'opacity-40 border-dashed border-indigo-400 bg-indigo-50/40 scale-98'
                                    : 'border-transparent hover:border-gray-200 hover:bg-gray-50/90 hover:shadow-2xs'
                                }`}
                                title="Arrastra a cualquier bloque, o usa el botón rojo para despostularlo"
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <GripVertical className="w-3.5 h-3.5 text-gray-300 group-hover:text-indigo-600 shrink-0 transition-colors" />
                                  <span className="w-4 text-center text-[11px] font-mono font-bold text-gray-400 shrink-0">
                                    {idx + 1}
                                  </span>
                                  <div className="w-8 h-8 rounded-full bg-[#2D2E83]/10 text-[#2D2E83] flex items-center justify-center font-bold text-xs shrink-0 overflow-hidden border border-gray-200">
                                    {st.photo ? (
                                      <img src={st.photo} alt={st.name} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                                    ) : (
                                      st.name.substring(0, 2).toUpperCase()
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleOpenEditStudent(st);
                                        }}
                                        className="p-1 rounded-lg text-gray-400 hover:text-indigo-700 hover:bg-indigo-50 border border-transparent hover:border-indigo-200 transition-all cursor-pointer shrink-0"
                                        title="Editar datos del karateca"
                                      >
                                        <Edit3 className="w-3.5 h-3.5" />
                                      </button>
                                      <span className="text-xs font-bold text-gray-900 truncate">
                                        {st.name}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                                      <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border flex items-center gap-1 shadow-2xs ${belt.bg}`}>
                                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${belt.dot}`} />
                                        <span>{belt.label}</span>
                                      </span>
                                      {st.birthDate && (
                                        <span className="text-[10px] text-gray-500 font-mono" title={`Nacimiento: ${formatDateDDMMAAAA(st.birthDate)}`}>
                                          {calculateAge(st.birthDate) !== null ? `${calculateAge(st.birthDate)} años` : ''} ({formatDateDDMMAAAA(st.birthDate)})
                                        </span>
                                      )}
                                      {st.hasSpecialCondition && (
                                        <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-50 text-amber-800 border border-amber-200" title={st.specialCondition}>
                                          Especial
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                                  {/* Indicador de Día y Botón de Traslado de Día (Convocatoria Multidía) */}
                                  {selectedCallForDetail?.isMultiDay && (
                                    <div className="flex items-center gap-1">
                                      <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-black uppercase border ${
                                        (Number(st.examDay) === 2)
                                          ? 'bg-red-50 text-[#BE1622] border-red-200'
                                          : 'bg-blue-50 text-[#2D2E83] border-blue-200'
                                      }`}>
                                        Día {Number(st.examDay) === 2 ? 2 : 1}
                                      </span>

                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          const targetDay = Number(st.examDay) === 2 ? 1 : 2;
                                          handleTransferStudentDay(st, targetDay);
                                        }}
                                        className="px-2 py-0.5 text-[10px] font-bold text-indigo-700 hover:text-indigo-900 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md transition-all flex items-center gap-0.5 cursor-pointer shadow-2xs active:scale-95"
                                        title={`Trasladar a este karateca al Día ${Number(st.examDay) === 2 ? 1 : 2}`}
                                      >
                                        <span>{Number(st.examDay) === 2 ? '⬅️ A Día 1' : '➡️ A Día 2'}</span>
                                      </button>
                                    </div>
                                  )}

                                  {assignedBloque ? (
                                    <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 text-right">
                                      {assignedBloque.blockName || 'Bloque'}
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                      Sin Asignar
                                    </span>
                                  )}

                                  {/* Botón Ágil para Despostular / Desconvocar */}
                                  <button
                                    type="button"
                                    disabled={isTogglingPromotionId === sId}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleToggleStudentPromotion(st, false);
                                    }}
                                    className="px-2.5 py-1 text-[11px] font-bold text-rose-700 hover:text-rose-800 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-all flex items-center gap-1 cursor-pointer disabled:opacity-40 shadow-2xs active:scale-95"
                                    title="Despostular / desconvocar a este karateca del examen oficial"
                                  >
                                    {isTogglingPromotionId === sId ? (
                                      <Loader2 className="w-3 h-3 animate-spin text-rose-500" />
                                    ) : (
                                      <UserMinus className="w-3 h-3 text-rose-500" />
                                    )}
                                    <span>Desconvocar</span>
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )
                    ) : (
                      /* ========================================================================= */
                      /* PESTAÑA 2: ALUMNOS DEL DOJO NO POSTULADOS (PARA CONVOCAR ÁGILMENTE) */
                      /* ========================================================================= */
                      filteredUnpromotedStudents.length === 0 ? (
                        <div className="py-10 text-center text-gray-500 border-2 border-dashed border-gray-200 rounded-xl p-4">
                          <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-400 mb-2" />
                          <p className="text-xs font-bold text-gray-700">
                            {studentSearchQuery ? 'No se encontraron alumnos con ese nombre' : '¡Todos los alumnos activos están postulados!'}
                          </p>
                          <p className="text-[11px] text-gray-400 max-w-xs mx-auto mt-1">
                            No quedan alumnos pendientes en este dojo para convocar.
                          </p>
                        </div>
                      ) : (
                        <div className="divide-y divide-gray-100 max-h-[580px] overflow-y-auto pr-2 space-y-0.5 custom-scrollbar">
                          {filteredUnpromotedStudents.map((st, idx) => {
                            const sId = st._id || st.id;
                            const belt = getBeltBadge(st.currentRank);
                            const isBeingDragged = draggedStudentData?.studentId === sId;

                            return (
                              <div 
                                key={sId}
                                draggable={true}
                                onDragStart={(e) => handleStudentDragStart(e, sId, null)}
                                onDragEnd={handleStudentDragEnd}
                                className={`group py-2 flex items-center justify-between gap-2 px-2 rounded-xl transition-all cursor-grab active:cursor-grabbing border select-none ${
                                  isBeingDragged
                                    ? 'opacity-40 border-dashed border-emerald-400 bg-emerald-50/40 scale-98'
                                    : 'border-transparent hover:border-gray-200 hover:bg-gray-50/90 hover:shadow-2xs'
                                }`}
                                title="Presiona 'Convocar' o arrastra directamente a un bloque"
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <GripVertical className="w-3.5 h-3.5 text-gray-300 group-hover:text-emerald-600 shrink-0 transition-colors" />
                                  <span className="w-4 text-center text-[11px] font-mono font-bold text-gray-400 shrink-0">
                                    {idx + 1}
                                  </span>
                                  <div className="w-8 h-8 rounded-full bg-gray-100 text-gray-600 flex items-center justify-center font-bold text-xs shrink-0 overflow-hidden border border-gray-200">
                                    {st.photo ? (
                                      <img src={st.photo} alt={st.name} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                                    ) : (
                                      st.name.substring(0, 2).toUpperCase()
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleOpenEditStudent(st);
                                        }}
                                        className="p-1 rounded-lg text-gray-400 hover:text-indigo-700 hover:bg-indigo-50 border border-transparent hover:border-indigo-200 transition-all cursor-pointer shrink-0"
                                        title="Editar datos del karateca"
                                      >
                                        <Edit3 className="w-3.5 h-3.5" />
                                      </button>
                                      <span className="text-xs font-bold text-gray-900 truncate">
                                        {st.name}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                                      <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border flex items-center gap-1 shadow-2xs ${belt.bg}`}>
                                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${belt.dot}`} />
                                        <span>{belt.label}</span>
                                      </span>
                                      {st.birthDate && (
                                        <span className="text-[10px] text-gray-500 font-mono" title={`Nacimiento: ${formatDateDDMMAAAA(st.birthDate)}`}>
                                          {calculateAge(st.birthDate) !== null ? `${calculateAge(st.birthDate)} años` : ''} ({formatDateDDMMAAAA(st.birthDate)})
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                <div className="shrink-0">
                                  {/* Botón Ágil para Convocar / Postular */}
                                  <button
                                    type="button"
                                    disabled={isTogglingPromotionId === sId}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleToggleStudentPromotion(st, true);
                                    }}
                                    className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold transition-all flex items-center gap-1 cursor-pointer disabled:opacity-40 shadow-2xs active:scale-95"
                                    title="Convocar inmediatamente al examen oficial"
                                  >
                                    {isTogglingPromotionId === sId ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                                    ) : (
                                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                                    )}
                                    <span>Convocar</span>
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )
                    )}
                  </div>

                  {/* Cuadro Dinámico y Minimalista de Aranceles de Examen por Aspirante */}
                  {(() => {
                    const count = callReadyStudents.length;
                    const sCost = Number(costConfig?.senseiDojo) || 0;
                    const dCost = Number(costConfig?.directorGeneral) || 0;
                    const iCost = Number(costConfig?.iskfCr) || 0;
                    const unitTotal = sCost + dCost + iCost;

                    return (
                      <div className="bg-white rounded-2xl border border-gray-200/90 p-3.5 shadow-xs">
                        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-gray-100">
                          <div>
                            <h4 className="text-xs font-black text-gray-900 tracking-tight flex items-center gap-1.5">
                              <Award className="w-3.5 h-3.5 text-[#2D2E83]" />
                              <span>Detalle de Aranceles por Aspirante</span>
                            </h4>
                            <p className="text-[10px] text-gray-500">
                              Cálculo en vivo según karatecas convocados
                            </p>
                          </div>
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-black bg-indigo-50 text-[#2D2E83] border border-indigo-200">
                            {count} {count === 1 ? 'karateca' : 'karatecas'}
                          </span>
                        </div>

                        <div className="overflow-x-auto mt-2">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="text-[10px] uppercase font-bold text-gray-400 border-b border-gray-100">
                                <th className="py-2 px-1 font-mono">Rubro</th>
                                <th className="py-2 px-1 text-right font-mono">Por Alumno</th>
                                <th className="py-2 px-1 text-right font-mono">Total ({count})</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-50 font-medium">
                              <tr className="hover:bg-gray-50/50 transition-colors">
                                <td className="py-2 px-1 text-gray-800 font-semibold">Sensei Dojo</td>
                                <td className="py-2 px-1 text-right font-mono text-gray-600">
                                  ₡{sCost.toLocaleString('es-CR')}
                                </td>
                                <td className="py-2 px-1 text-right font-mono font-bold text-gray-900">
                                  ₡{(sCost * count).toLocaleString('es-CR')}
                                </td>
                              </tr>
                              <tr className="hover:bg-gray-50/50 transition-colors">
                                <td className="py-2 px-1 text-gray-800 font-semibold">Director General</td>
                                <td className="py-2 px-1 text-right font-mono text-gray-600">
                                  ₡{dCost.toLocaleString('es-CR')}
                                </td>
                                <td className="py-2 px-1 text-right font-mono font-bold text-gray-900">
                                  ₡{(dCost * count).toLocaleString('es-CR')}
                                </td>
                              </tr>
                              <tr className="hover:bg-gray-50/50 transition-colors">
                                <td className="py-2 px-1 text-gray-800 font-semibold">ISKF CR</td>
                                <td className="py-2 px-1 text-right font-mono text-gray-600">
                                  ₡{iCost.toLocaleString('es-CR')}
                                </td>
                                <td className="py-2 px-1 text-right font-mono font-bold text-gray-900">
                                  ₡{(iCost * count).toLocaleString('es-CR')}
                                </td>
                              </tr>
                            </tbody>
                            <tfoot>
                              <tr className="border-t-2 border-gray-200 bg-gray-50/80 font-black">
                                <td className="py-2.5 px-1 text-gray-900 text-[11px] uppercase tracking-wider">
                                  TOTAL
                                </td>
                                <td className="py-2.5 px-1 text-right font-mono text-gray-900 font-bold">
                                  ₡{unitTotal.toLocaleString('es-CR')}
                                </td>
                                <td className="py-2.5 px-1 text-right font-mono text-[#2D2E83] text-sm font-black">
                                  ₡{(unitTotal * count).toLocaleString('es-CR')}
                                </td>
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* Columna Derecha: Configuración de bloques */}
                <div className="lg:col-span-7 space-y-4">
                  <div className="bg-white rounded-2xl border border-gray-200/90 p-4 shadow-xs">
                    <div className="flex items-center justify-between gap-2 pb-3 border-b border-gray-100">
                      <div>
                        <h3 className="text-sm font-black text-gray-900 flex items-center gap-1.5">
                          <SlidersHorizontal className="w-4 h-4 text-indigo-600" />
                          <span>Configuración de bloques (Máximo {detailMaxPerBloque})</span>
                        </h3>
                        <p className="text-[11px] text-gray-500">
                          Arrastra bloques para darles orden, o mueve e intercambia karatecas entre ellas
                        </p>
                      </div>


                    </div>

                    {(() => {
                      const currentActiveDay = Number(activeCallDayFilter) === 2 ? 2 : 1;
                      const visibleBloques = callBloques.filter(bloque => 
                        !selectedCallForDetail?.isMultiDay || (Number(bloque.day) === 2 ? 2 : 1) === currentActiveDay
                      );
                      const studentsForActiveDay = callReadyStudents.filter(s => 
                        !selectedCallForDetail?.isMultiDay || (Number(s.examDay) === 2 ? 2 : 1) === currentActiveDay
                      );

                      if (visibleBloques.length === 0) {
                        return (
                          <div className="py-12 text-center border-2 border-dashed border-gray-200 rounded-2xl p-6 mt-4">
                            <Clock className="w-8 h-8 text-gray-300 mx-auto mb-2" />
                            <h4 className="text-xs font-bold text-gray-800">
                              {selectedCallForDetail?.isMultiDay
                                ? `No hay bloques configuradas para el Día ${currentActiveDay} aún`
                                : 'No hay bloques configuradas aún'}
                            </h4>
                            <p className="text-[11px] text-gray-400 max-w-sm mx-auto mt-1 mb-4">
                              {selectedCallForDetail?.isMultiDay
                                ? `Presione "⚡ Organizar Bloques Día ${currentActiveDay}" para estructurar a los ${studentsForActiveDay.length} examinandos del Día ${currentActiveDay}.`
                                : `Presione "⚡ Organizar en bloques de ${detailMaxPerBloque}" para organizar automáticamente a los ${callReadyStudents.length} examinandos en bloques de ${detailMaxPerBloque}.`}
                            </p>
                            <button
                              type="button"
                              onClick={handleAutoGroupBloques}
                              className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-black transition-all shadow-sm inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Sparkles className="w-4 h-4" />
                              <span>
                                {selectedCallForDetail?.isMultiDay
                                  ? `⚡ Organizar Bloques Día ${currentActiveDay}`
                                  : `⚡ Organizar en bloques de ${detailMaxPerBloque}`}
                              </span>
                            </button>
                          </div>
                        );
                      }

                      return (
                        <div className="space-y-4 mt-4">
                          {visibleBloques.map((bloque, tIdx) => {
                            const assignedCount = (bloque.studentIds || []).length;
                            const isFull = assignedCount >= detailMaxPerBloque;
                            const isOver = assignedCount > detailMaxPerBloque;
                            const bloqueDay = Number(bloque.day) === 2 ? 2 : 1;

                            // Alumnos disponibles que no están en este bloque y pertenecen al mismo día (en multidía)
                            const availableForThisBloque = callReadyStudents.filter(
                              s => !(bloque.studentIds || []).includes(s._id || s.id) &&
                                   (!selectedCallForDetail?.isMultiDay || (Number(s.examDay) === 2 ? 2 : 1) === bloqueDay)
                            );

                            return (
                              <React.Fragment key={bloque.id || tIdx}>
                                <div 
                                  onDragOver={(e) => {
                                    if (draggedBloqueData) {
                                      e.preventDefault();
                                      e.dataTransfer.dropEffect = 'move';
                                      if (dragOverBloqueReorderIndex !== tIdx) {
                                        setDragOverBloqueReorderIndex(tIdx);
                                      }
                                    } else {
                                      handleBloqueDragOver(e, bloque.id);
                                    }
                                  }}
                                  onDragLeave={(e) => {
                                    if (draggedBloqueData) {
                                      if (e.currentTarget.contains(e.relatedTarget)) return;
                                      if (dragOverBloqueReorderIndex === tIdx) {
                                        setDragOverBloqueReorderIndex(null);
                                      }
                                    } else {
                                      handleBloqueDragLeave(e, bloque.id);
                                    }
                                  }}
                                  onDrop={(e) => {
                                    if (draggedBloqueData) {
                                      handleDropReorderBloque(e, bloque.id);
                                    } else {
                                      handleDropOnBloque(e, bloque.id);
                                    }
                                  }}
                                  className={`p-4 rounded-2xl border transition-all space-y-3 ${
                                    draggedBloqueData?.bloqueId === bloque.id
                                      ? 'opacity-30 border-dashed border-indigo-400 bg-indigo-50/20 scale-[0.99]'
                                      : dragOverBloqueReorderIndex === tIdx
                                      ? 'bg-indigo-50/90 border-indigo-400 ring-2 ring-indigo-500 scale-[1.01] shadow-md'
                                      : dragOverTargetId === bloque.id
                                      ? isFull && !bloque.studentIds?.includes(draggedStudentData?.studentId)
                                        ? 'bg-rose-50/80 border-rose-300 ring-2 ring-rose-400 scale-[1.01]'
                                        : 'bg-indigo-50/80 border-indigo-400 ring-2 ring-indigo-500 scale-[1.01]'
                                      : 'bg-gray-50/60 border-gray-200/90 shadow-2xs'
                                  }`}
                                >
                                  {/* Banner visual durante reordenamiento de bloque completa */}
                                  {dragOverBloqueReorderIndex === tIdx && draggedBloqueData?.bloqueId !== bloque.id && (
                                    <div className="py-2 px-3 rounded-xl bg-indigo-600 text-white text-center text-xs font-black shadow-sm flex items-center justify-center gap-2 animate-in fade-in duration-150">
                                      <ArrowUpDown className="w-4 h-4 text-indigo-200 animate-bounce" />
                                      <span>Soltar aquí para mover a la Posición #{tIdx + 1}</span>
                                    </div>
                                  )}

                                  {/* Indicador visual durante Drag & Drop de karateca */}
                                  {dragOverTargetId === bloque.id && !draggedBloqueData && (
                                    <div className={`py-1.5 px-3 rounded-xl text-center text-xs font-bold border transition-all animate-pulse ${
                                      isFull && !bloque.studentIds?.includes(draggedStudentData?.studentId)
                                        ? 'bg-rose-100 text-rose-800 border-rose-300'
                                        : 'bg-indigo-100 text-indigo-800 border-indigo-300'
                                    }`}>
                                      {isFull && !bloque.studentIds?.includes(draggedStudentData?.studentId)
                                        ? `⚠️ Capacidad máxima alcanzada (${detailMaxPerBloque} karatecas)`
                                        : `⬇️ Suelta al karateca aquí para asignarlo a ${bloque.blockName || `Bloque ${tIdx + 1}`}`}
                                    </div>
                                  )}

                                  {/* Encabezado de el bloque */}
                                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2 border-b border-gray-200/80">
                                    <div className="flex items-center gap-2 flex-1 flex-wrap">
                                      {/* Drag Handle para reordenar el bloque completa */}
                                      <div
                                        draggable={true}
                                        onDragStart={(e) => handleBloqueDragStart(e, bloque.id, callBloques.findIndex(ct => ct.id === bloque.id))}
                                        onDragEnd={handleBloqueDragEnd}
                                        className="p-1 rounded-lg text-gray-400 hover:text-indigo-600 hover:bg-indigo-100/70 cursor-grab active:cursor-grabbing shrink-0 transition-colors"
                                        title="Arrastrar para mover y reordenar este bloque completa"
                                      >
                                        <GripVertical className="w-4 h-4" />
                                      </div>

                                      <span className="w-6 h-6 rounded-lg bg-indigo-600 text-white text-[11px] font-black flex items-center justify-center shrink-0">
                                        {tIdx + 1}
                                      </span>

                                      {/* Botones rápidos subir/bajar bloque de orden */}
                                      <div className="flex items-center border border-gray-200 bg-white rounded-lg p-0.5 shadow-2xs">
                                        <button
                                          type="button"
                                          disabled={tIdx === 0}
                                          onClick={() => handleMoveBloqueStep(bloque.id, -1)}
                                          className="p-1 text-gray-400 hover:text-indigo-600 disabled:opacity-25 disabled:pointer-events-none rounded hover:bg-indigo-50 transition-colors"
                                          title="Subir bloque de posición"
                                        >
                                          <ChevronUp className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={tIdx === visibleBloques.length - 1}
                                          onClick={() => handleMoveBloqueStep(bloque.id, 1)}
                                          className="p-1 text-gray-400 hover:text-indigo-600 disabled:opacity-25 disabled:pointer-events-none rounded hover:bg-indigo-50 transition-colors"
                                          title="Bajar bloque de posición"
                                        >
                                          <ChevronDown className="w-3.5 h-3.5" />
                                        </button>
                                      </div>

                                    <input
                                      type="text"
                                      value={bloque.blockName || `Bloque ${tIdx + 1}`}
                                      onChange={(e) => handleUpdateBloqueField(bloque.id, 'blockName', e.target.value)}
                                      className="px-2 py-1 bg-white border border-gray-300 rounded-lg text-xs font-black text-gray-900 focus:border-indigo-600 outline-hidden w-28"
                                      placeholder="Nombre Bloque"
                                    />

                                    {selectedCallForDetail?.isMultiDay && (
                                      <div className="flex items-center gap-1">
                                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider border shrink-0 ${
                                          (Number(bloque.day) === 2)
                                            ? 'bg-red-50 text-[#BE1622] border-red-200'
                                            : 'bg-blue-50 text-[#2D2E83] border-blue-200'
                                        }`}>
                                          Día {Number(bloque.day) === 2 ? 2 : 1}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const nextDay = Number(bloque.day) === 2 ? 1 : 2;
                                            handleUpdateBloqueField(bloque.id, 'day', nextDay);
                                          }}
                                          className="px-1.5 py-0.5 text-[9px] font-bold text-gray-500 hover:text-indigo-700 bg-gray-100 hover:bg-indigo-50 border border-gray-200 rounded transition-colors cursor-pointer"
                                          title="Alternar día asignado a este bloque"
                                        >
                                          ⇄ Día {Number(bloque.day) === 2 ? 1 : 2}
                                        </button>
                                      </div>
                                    )}

                                    {/* Etiquetas de Kyu / Grado presentes en este bloque */}
                                    {(() => {
                                      const bloqueStudents = (bloque.studentIds || [])
                                        .map(stId => callReadyStudents.find(s => (s._id || s.id) === stId) || dojoAllStudents.find(s => (s._id || s.id) === stId))
                                        .filter(Boolean);
                                      const uniqueRanks = Array.from(new Set(bloqueStudents.map(s => s.currentRank || 'Sin Grado')));
                                      if (uniqueRanks.length === 0) return null;
                                      return (
                                        <div className="flex items-center gap-1 flex-wrap">
                                          {uniqueRanks.map(rank => {
                                            const b = getBeltBadge(rank);
                                            return (
                                              <span
                                                key={rank}
                                                className={`px-2 py-0.5 rounded-lg text-[10px] font-black border flex items-center gap-1 shadow-2xs shrink-0 ${b.bg}`}
                                                title={`Atletas en este bloque: ${rank}`}
                                              >
                                                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${b.dot}`} />
                                                <span>{b.label}</span>
                                              </span>
                                            );
                                          })}
                                        </div>
                                      );
                                    })()}

                                    {/* Horarios con controladores de Arriba / Abajo sincronizados */}
                                    <div className="flex items-center gap-1.5 text-xs">
                                      {/* Hora de Inicio */}
                                      <div className="flex items-center bg-white border border-gray-300 rounded-lg overflow-hidden shadow-2xs">
                                        <input
                                          type="text"
                                          value={bloque.startTime || '09:00 AM'}
                                          onChange={(e) => handleUpdateBloqueTime(bloque.id, 'startTime', e.target.value)}
                                          placeholder="09:00 AM"
                                          className="w-18 px-1.5 py-1 text-xs font-mono font-bold text-gray-800 text-center outline-hidden focus:bg-indigo-50/30"
                                          title="Hora de Inicio (sincroniza fin de bloque anterior)"
                                        />
                                        <div className="flex flex-col border-l border-gray-200 bg-gray-50/90">
                                          <button
                                            type="button"
                                            onClick={() => handleStepBloqueTime(bloque.id, 'startTime', +15)}
                                            className="px-1 py-0.5 hover:bg-indigo-100 text-gray-500 hover:text-indigo-700 transition-colors cursor-pointer border-b border-gray-200"
                                            title="+15 min (sincroniza bloque anterior)"
                                          >
                                            <ChevronUp className="w-3 h-3" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleStepBloqueTime(bloque.id, 'startTime', -15)}
                                            className="px-1 py-0.5 hover:bg-indigo-100 text-gray-500 hover:text-indigo-700 transition-colors cursor-pointer"
                                            title="-15 min (sincroniza bloque anterior)"
                                          >
                                            <ChevronDown className="w-3 h-3" />
                                          </button>
                                        </div>
                                      </div>

                                      <span className="text-gray-400 font-bold">-</span>

                                      {/* Hora de Fin */}
                                      <div className="flex items-center bg-white border border-gray-300 rounded-lg overflow-hidden shadow-2xs">
                                        <input
                                          type="text"
                                          value={bloque.endTime || '10:00 AM'}
                                          onChange={(e) => handleUpdateBloqueTime(bloque.id, 'endTime', e.target.value)}
                                          placeholder="10:00 AM"
                                          className="w-18 px-1.5 py-1 text-xs font-mono font-bold text-gray-800 text-center outline-hidden focus:bg-indigo-50/30"
                                          title="Hora de Fin (sincroniza inicio de bloque siguiente)"
                                        />
                                        <div className="flex flex-col border-l border-gray-200 bg-gray-50/90">
                                          <button
                                            type="button"
                                            onClick={() => handleStepBloqueTime(bloque.id, 'endTime', +15)}
                                            className="px-1 py-0.5 hover:bg-indigo-100 text-gray-500 hover:text-indigo-700 transition-colors cursor-pointer border-b border-gray-200"
                                            title="+15 min (sincroniza bloque siguiente)"
                                          >
                                            <ChevronUp className="w-3 h-3" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleStepBloqueTime(bloque.id, 'endTime', -15)}
                                            className="px-1 py-0.5 hover:bg-indigo-100 text-gray-500 hover:text-indigo-700 transition-colors cursor-pointer"
                                            title="-15 min (sincroniza bloque siguiente)"
                                          >
                                            <ChevronDown className="w-3 h-3" />
                                          </button>
                                        </div>
                                      </div>

                                      {/* Duración de el bloque */}
                                      <span 
                                        className="text-[10px] font-mono font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200/60 hidden xl:inline-block"
                                        title="Duración total de este bloque"
                                      >
                                        {getBloqueDurationStr(bloque.startTime, bloque.endTime)}
                                      </span>
                                    </div>
                                  </div>

                                  {/* Contador de Capacidad y Botón Eliminar */}
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className={`px-2.5 py-1 rounded-full text-[11px] font-mono font-black border ${
                                      isOver
                                        ? 'bg-rose-100 text-rose-800 border-rose-300'
                                        : isFull
                                        ? 'bg-blue-100 text-blue-800 border-blue-300'
                                        : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                    }`}>
                                      {assignedCount} / {detailMaxPerBloque} Karatecas {isFull && !isOver ? '✓' : ''}
                                    </span>

                                    <button
                                      type="button"
                                      onClick={() => handleRemoveBloque(bloque.id)}
                                      className="p-1.5 text-gray-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition-colors cursor-pointer"
                                      title="Eliminar este bloque"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>
                                </div>

                                {/* Lista de Examinandos asignados a este bloque */}
                                {assignedCount === 0 ? (
                                  <div className={`py-4 px-3 text-center text-xs rounded-xl border border-dashed transition-all ${
                                    dragOverTargetId === bloque.id
                                      ? 'border-indigo-400 bg-white text-indigo-700 font-bold'
                                      : 'border-gray-200 text-gray-400 font-medium'
                                  }`}>
                                    {dragOverTargetId === bloque.id
                                      ? '⬇️ ¡Suelta aquí al karateca!'
                                      : 'este bloque no tiene examinandos aún. Arrastra un karateca aquí para asignarlo.'}
                                  </div>
                                ) : (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    {(bloque.studentIds || []).map((stId, sIdx) => {
                                      const studentObj = callReadyStudents.find(s => (s._id || s.id) === stId) || dojoAllStudents.find(s => (s._id || s.id) === stId);
                                      const isBeingDragged = draggedStudentData?.studentId === stId;
                                      const isDropTargetHover = dragOverStudentId === stId && draggedStudentData?.studentId !== stId;
                                      const hasAspectsToConsider = Boolean(
                                        (studentObj?.hasSpecialCondition && studentObj?.specialCondition?.trim()) ||
                                        studentObj?.specialCondition?.trim() ||
                                        studentObj?.aspectsToConsider?.trim()
                                      );

                                      return (
                                        <div
                                          key={stId}
                                          draggable={true}
                                          onDragStart={(e) => handleStudentDragStart(e, stId, bloque.id)}
                                          onDragEnd={handleStudentDragEnd}
                                          onDragOver={(e) => handleStudentDragOver(e, stId)}
                                          onDragLeave={(e) => handleStudentDragLeave(e, stId)}
                                          onDrop={(e) => handleDropOnStudent(e, stId, bloque.id)}
                                          className={`relative group p-2 rounded-xl bg-white border flex items-center justify-between gap-2 shadow-2xs transition-all cursor-grab active:cursor-grabbing select-none overflow-hidden ${
                                            isBeingDragged
                                              ? 'opacity-40 border-dashed border-indigo-400 scale-95'
                                              : isDropTargetHover
                                              ? 'ring-2 ring-amber-500 bg-amber-50/90 border-amber-400 scale-[1.02] shadow-md z-10'
                                              : 'border-gray-200/80 hover:border-indigo-300 hover:shadow-xs'
                                          }`}
                                          title={
                                            draggedStudentData?.sourceBloqueId === bloque.id
                                              ? 'Suelta encima para intercambiar orden en este bloque'
                                              : 'Arrastra para mover o suelta encima de otro para intercambiar'
                                          }
                                        >
                                          {/* Overlay de Intercambio / Reordenamiento al pasar el ratón por encima */}
                                          {isDropTargetHover && (
                                            <div className="absolute inset-0 bg-gradient-to-r from-amber-500 to-amber-600 text-white rounded-xl flex items-center justify-center gap-1.5 text-xs font-black z-20 shadow-sm pointer-events-none px-2 text-center animate-in fade-in duration-150">
                                              <ArrowRightLeft className="w-3.5 h-3.5 text-amber-100 shrink-0" />
                                              <span className="truncate">
                                                {draggedStudentData?.sourceBloqueId === bloque.id
                                                  ? `Reordenar con #${sIdx + 1}`
                                                  : 'Intercambiar karatecas'}
                                              </span>
                                            </div>
                                          )}

                                          <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                            {/* Botón para editar datos al lado izquierdo del atleta */}
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                if (studentObj) handleOpenEditStudent(studentObj);
                                              }}
                                              className="p-1 rounded-lg text-gray-400 hover:text-indigo-700 hover:bg-indigo-50 border border-transparent hover:border-indigo-200 transition-all cursor-pointer shrink-0"
                                              title="Editar datos del atleta (verificar edad, nombre, aspectos)"
                                            >
                                              <Edit3 className="w-3.5 h-3.5" />
                                            </button>

                                            <GripVertical className="w-3.5 h-3.5 text-gray-300 group-hover:text-indigo-600 shrink-0 transition-colors" />
                                            <span className="w-4 text-[10px] font-mono font-bold text-gray-400 shrink-0">
                                              {sIdx + 1}.
                                            </span>
                                            <div className="min-w-0 flex-1">
                                               <div className="flex flex-col gap-1 min-w-0">
                                                 <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                                                   {hasAspectsToConsider ? (
                                                     <span
                                                       className="text-xs font-black text-gray-950 whitespace-normal break-words leading-snug line-clamp-2 dark-radiance-glow"
                                                       style={{
                                                         textShadow: '0 1px 2px rgba(0, 0, 0, 0.45), 0 0 6px rgba(0, 0, 0, 0.25)'
                                                       }}
                                                       title={studentObj?.name || 'Estudiante'}
                                                     >
                                                       {studentObj?.name || 'Estudiante'}
                                                     </span>
                                                   ) : (
                                                     <span
                                                       className="text-xs font-bold text-gray-900 whitespace-normal break-words leading-snug line-clamp-2"
                                                       title={studentObj?.name || 'Estudiante'}
                                                     >
                                                       {studentObj?.name || 'Estudiante'}
                                                     </span>
                                                   )}

                                                   {(() => {
                                                     const b = getBeltBadge(studentObj?.currentRank);
                                                     return (
                                                       <span
                                                         className={`px-1.5 py-0.5 rounded text-[9px] font-black border flex items-center gap-1 shadow-2xs shrink-0 ${b.bg}`}
                                                         title={`Cinturón actual: ${studentObj?.currentRank || 'Sin Grado'}`}
                                                       >
                                                         <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${b.dot}`} />
                                                         <span>{b.label}</span>
                                                       </span>
                                                     );
                                                   })()}
                                                 </div>

                                                 <div className="flex items-center gap-1.5 flex-wrap">
                                                   {studentObj?.birthDate && (
                                                     <span className="text-[10px] text-gray-500 font-mono" title={`Nacimiento: ${formatDateDDMMAAAA(studentObj.birthDate)}`}>
                                                       {calculateAge(studentObj.birthDate) !== null ? `${calculateAge(studentObj.birthDate)} años` : ''} ({formatDateDDMMAAAA(studentObj.birthDate)})
                                                     </span>
                                                   )}
                                                   {hasAspectsToConsider && (
                                                     <button
                                                       type="button"
                                                       onClick={(e) => {
                                                         e.stopPropagation();
                                                         setSelectedStudentForAspects(studentObj);
                                                       }}
                                                       className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 text-[9px] font-black transition-colors cursor-pointer shrink-0"
                                                       title="Ver aspectos a considerar"
                                                     >
                                                       <AlertTriangle className="w-2.5 h-2.5 text-amber-600 animate-pulse shrink-0" />
                                                       <span>REVISAR</span>
                                                     </button>
                                                   )}
                                                 </div>
                                               </div>
                                             </div>
                                          </div>

                                          <div className="flex items-center gap-1 shrink-0">
                                            {/* Quitar de este bloque (pasa a Sin Asignar) */}
                                            <button
                                              type="button"
                                              onClick={() => handleRemoveStudentFromBloque(bloque.id, stId)}
                                              className="p-1 text-gray-400 hover:text-amber-600 hover:bg-amber-50 rounded-md transition-colors cursor-pointer"
                                              title="Quitar de este bloque (pasa a Sin Asignar)"
                                            >
                                              <X className="w-3.5 h-3.5" />
                                            </button>

                                            {/* Desconvocar totalmente del examen */}
                                            <button
                                              type="button"
                                              disabled={isTogglingPromotionId === stId}
                                              onClick={() => {
                                                const st = studentObj || dojoAllStudents.find(s => (s._id || s.id) === stId);
                                                if (st) handleToggleStudentPromotion(st, false);
                                              }}
                                              className="p-1 text-gray-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer disabled:opacity-40"
                                              title="Desconvocar totalmente del examen (quitar del padrón)"
                                            >
                                              {isTogglingPromotionId === stId ? (
                                                <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-500" />
                                              ) : (
                                                <UserMinus className="w-3.5 h-3.5" />
                                              )}
                                            </button>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}

                                {/* Asignar estudiante a el bloque */}
                                {!isFull ? (
                                  <div className="pt-1">
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        if (e.target.value) {
                                          handleAddStudentToBloque(bloque.id, e.target.value);
                                        }
                                      }}
                                      className="w-full px-3 py-1.5 bg-white border border-dashed border-gray-300 rounded-xl text-xs font-bold text-indigo-700 hover:border-indigo-400 focus:border-indigo-600 outline-hidden cursor-pointer"
                                    >
                                      <option value="">+ Asignar Karateca a este Bloque ({Math.max(0, detailMaxPerBloque - assignedCount)} cupos disponibles)...</option>
                                      {availableForThisBloque.map((st) => {
                                        const isAssignedOther = callBloques.some(
                                          t => t.id !== bloque.id && (t.studentIds || []).includes(st._id || st.id)
                                        );
                                        return (
                                          <option key={st._id || st.id} value={st._id || st.id}>
                                            {st.name} — {st.currentRank} {isAssignedOther ? '(se moverá desde otro bloque)' : ''}
                                          </option>
                                        );
                                      })}
                                    </select>
                                  </div>
                                ) : (
                                  <div className="text-center py-1 text-[11px] font-bold text-blue-700 bg-blue-50/70 border border-blue-200/60 rounded-xl">
                                    ✓ Bloque completo con {detailMaxPerBloque} karatecas
                                  </div>
                                )}
                              </div>

                              {/* Controlador de Relevo entre bloques consecutivos */}
                              {tIdx < visibleBloques.length - 1 && (
                                <div className="flex items-center justify-center -my-1 py-1 relative z-10">
                                  <div className="bg-white border border-indigo-200/90 rounded-full px-3 py-1 shadow-2xs flex items-center gap-2 text-[11px] font-mono text-gray-700">
                                    <span className="text-[10px] uppercase font-bold text-gray-400">Pase Bloque {tIdx + 1} ➔ {tIdx + 2}:</span>
                                    <span className="font-black text-indigo-700">{bloque.endTime}</span>
                                    <div className="flex items-center gap-0.5 border-l border-gray-200 pl-1.5">
                                      <button
                                        type="button"
                                        onClick={() => handleStepBloqueTime(bloque.id, 'endTime', +15)}
                                        className="p-1 hover:bg-indigo-50 text-gray-500 hover:text-indigo-700 rounded-md cursor-pointer transition-colors"
                                        title="Avanzar relevo +15 min (sincroniza fin e inicio)"
                                      >
                                        <ChevronUp className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleStepBloqueTime(bloque.id, 'endTime', -15)}
                                        className="p-1 hover:bg-indigo-50 text-gray-500 hover:text-indigo-700 rounded-md cursor-pointer transition-colors"
                                        title="Retroceder relevo -15 min (sincroniza fin e inicio)"
                                      >
                                        <ChevronDown className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </div>
                    );
                  })()}

                    {/* Barra inferior informativa */}
                    {callBloques.length > 0 && (
                      <div className="pt-3 mt-4 border-t border-gray-100 flex items-center justify-between gap-3">
                        <span className="text-xs text-gray-500 font-bold">
                          {selectedCallForDetail?.isMultiDay
                            ? `Bloques Día ${Number(activeCallDayFilter) === 2 ? 2 : 1}: `
                            : 'Total bloques configuradas: '}
                          <strong className="text-gray-900">
                            {selectedCallForDetail?.isMultiDay
                              ? callBloques.filter(t => (Number(t.day) === 2 ? 2 : 1) === (Number(activeCallDayFilter) === 2 ? 2 : 1)).length
                              : callBloques.length}
                          </strong>
                          {selectedCallForDetail?.isMultiDay && (
                            <span className="text-gray-400 font-normal ml-1">
                              ({callBloques.length} en total de ambos días)
                            </span>
                          )}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ========================================================================= */}
          {/* SUB-PESTAÑA 2: MI EVALUACIÓN (SENSEI ADMINISTRADOR JUEZ ACTIVO) */}
          {/* ========================================================================= */}
          {callDetailSubTab === 'evaluation' && (
            <div className="space-y-2.5">
              <TechnicalExamEvaluatorCore
                call={{
                  ...selectedCallForDetail,
                  schedules: callBloques.length > 0 ? callBloques : selectedCallForDetail?.schedules
                }}
                evaluator={adminEvaluator}
                students={callEvaluationStudents}
                syllabi={syllabi}
                isAdmin={true}
                gradeConfig={gradeConfig}
                initialDay={Number(activeCallDayFilter) === 2 ? 2 : 1}
              />
            </div>
          )}

          {/* ========================================================================= */}
          {/* SUB-PESTAÑA 3: MONITOR EN VIVO DEL TRIBUNAL DE EVALUADORES */}
          {/* ========================================================================= */}
          {callDetailSubTab === 'monitor' && (
            <div className="space-y-4">
              <TribunalProgressMonitor
                call={{
                  ...selectedCallForDetail,
                  schedules: callBloques.length > 0 ? callBloques : selectedCallForDetail?.schedules
                }}
                students={callEvaluationStudents}
                isAdmin={isAdmin}
                gradeConfig={gradeConfig}
                onEditTribunal={() => handleOpenEditTribunal(selectedCallForDetail)}
              />
            </div>
          )}
        </div>
      ) : (
            /* ========================================================================= */
            /* VISTA LISTADO: CONVOCATORIAS OFICIALES REGISTRADAS */
            /* ========================================================================= */
            <>
              {/* Listado de Convocatorias Registradas */}
              {isLoadingExamCalls ? (
                <div className="py-16 text-center bg-white rounded-2xl border border-gray-200/80">
                  <Loader2 className="w-8 h-8 text-indigo-600 animate-spin mx-auto mb-2" />
                  <p className="text-xs text-gray-500 font-bold">Cargando convocatorias...</p>
                </div>
              ) : examCalls.length === 0 ? (
                <div className="py-16 text-center bg-white rounded-2xl border border-dashed border-gray-300 p-8">
                  <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-3">
                    <FileCheck className="w-7 h-7" />
                  </div>
                  <h3 className="text-sm font-bold text-gray-800">No hay convocatorias activas</h3>
                  <p className="text-xs text-gray-500 max-w-md mx-auto mt-1 mb-5">
                    Presione &ldquo;Convocar a Examen&rdquo; para generar una nueva convocatoria técnica y seleccionar el dojo y los senseis convocados.
                  </p>
                  <button
                    type="button"
                    onClick={handleOpenNewCallModal}
                    className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all shadow-md inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Convocar a Examen</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Barra Superior de la Lista: Título, Filtros, Búsqueda y Ordenación */}
                  <div className="space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-black uppercase tracking-wider text-gray-500">
                          Convocatorias Registradas
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                          {totalFilteredTechCalls}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={handleOpenNewCallModal}
                        className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all shadow-md shadow-indigo-600/20 flex items-center gap-2 cursor-pointer self-start sm:self-auto active:scale-95"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Convocar a Examen</span>
                      </button>
                    </div>

                    {/* Barra de Búsqueda y Ordenación */}
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white/90 p-3 sm:p-4 rounded-2xl border border-gray-200 shadow-2xs">
                      {/* Buscador reactivo */}
                      <div className="relative flex-1 min-w-[240px]">
                        <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={techCallSearchQuery}
                          onChange={(e) => setTechCallSearchQuery(e.target.value)}
                          placeholder="Buscar por convocatoria, dojo sede, sensei o fecha..."
                          className="w-full pl-9 pr-8 py-2 bg-gray-50 hover:bg-white focus:bg-white border border-gray-200 focus:border-indigo-600 rounded-xl text-xs font-medium text-gray-900 transition-all outline-hidden shadow-2xs"
                        />
                        {techCallSearchQuery && (
                          <button
                            type="button"
                            onClick={() => setTechCallSearchQuery('')}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 p-0.5 rounded-full cursor-pointer"
                            title="Limpiar búsqueda"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        {/* Selector de Orden */}
                        <div className="flex items-center gap-1.5 bg-gray-50 border border-gray-200 rounded-xl px-2.5 py-1.5 text-xs text-gray-700 shadow-2xs">
                          <ArrowUpDown className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                          <span className="text-[11px] font-bold text-gray-500 hidden sm:inline">Orden:</span>
                          <select
                            value={techCallSortOrder}
                            onChange={(e) => setTechCallSortOrder(e.target.value)}
                            className="bg-transparent border-none text-xs font-bold text-gray-800 focus:outline-hidden cursor-pointer"
                          >
                            <option value="date-desc">Más recientes primero (Defecto)</option>
                            <option value="date-asc">Más antiguas primero</option>
                            <option value="alpha-asc">Dojo / Título (A - Z)</option>
                            <option value="alpha-desc">Dojo / Título (Z - A)</option>
                          </select>
                        </div>

                        {/* Resumen de Conteo */}
                        <div className="flex items-center gap-1.5 text-xs font-mono">
                          <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold" title="Convocatorias activas / en tatami">
                            🟢 {activeTechCalls.length} Activas
                          </span>
                          <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 border border-slate-200 font-bold" title="Convocatorias cerradas">
                            ⚪ {pastTechCalls.length} Pasadas
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Listado de Convocatorias en 2 Niveles */}
                  <div className="space-y-5">
                    {/* Bloque 1: Convocatorias Actuales (Arriba) */}
                    <div className="bg-white/95 border border-gray-200/90 rounded-2xl overflow-hidden shadow-xs backdrop-blur-md">
                      <div className="px-5 py-3 border-b border-gray-100 bg-gradient-to-r from-blue-50/40 via-white to-gray-50/50 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
                          <h3 className="text-xs sm:text-sm font-black text-gray-900 uppercase tracking-wide">
                            Convocatorias Técnicas Actuales ({activeTechCalls.length})
                          </h3>
                        </div>
                        {techCallSearchQuery && (
                          <span className="text-xs text-gray-500 font-medium">
                            Filtrando por: &ldquo;{techCallSearchQuery}&rdquo;
                          </span>
                        )}
                      </div>

                      {activeTechCalls.length > 0 ? (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="border-b border-gray-200 bg-gray-50/90 text-[11px] uppercase tracking-wider font-mono text-gray-700">
                                <th className="py-3.5 px-5 font-bold">Convocatoria & Fecha</th>
                                <th className="py-3.5 px-4 font-bold">Dojo Sede</th>
                                <th className="py-3.5 px-4 font-bold">Tribunal Evaluador</th>
                                <th className="py-3.5 px-4 font-bold text-center">Estado</th>
                                <th className="py-3.5 px-4 font-bold text-center">Padrón / Bloques</th>
                                <th className="py-3.5 px-5 font-bold text-right">Acciones</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 text-xs text-gray-800">
                              {activeTechCalls.map((call) => renderCallRow(call, false))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <div className="p-8 text-center space-y-2">
                          <p className="text-sm font-bold text-gray-700">
                            {techCallSearchQuery
                              ? 'No se encontraron convocatorias actuales para la búsqueda.'
                              : 'No hay convocatorias técnicas activas en este momento.'}
                          </p>
                          <p className="text-xs text-gray-500">
                            {pastTechCalls.length > 0
                              ? 'Las convocatorias cerradas están organizadas en el agrupador histórico inferior para no estorbar.'
                              : 'Puedes crear una convocatoria con el botón superior.'}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Bloque 2: Agrupador / Wrap de Convocatorias Pasadas / Cerradas (Abajo) */}
                    {pastTechCalls.length > 0 && (
                      <div className="border border-slate-200/90 rounded-2xl bg-slate-50/70 overflow-hidden shadow-2xs transition-all">
                        <button
                          type="button"
                          onClick={() => setIsPastTechCallsExpanded(prev => !prev)}
                          className="w-full px-5 py-3.5 flex items-center justify-between gap-4 bg-gradient-to-r from-slate-100/90 via-white to-slate-100/80 hover:bg-slate-100 text-left transition-all cursor-pointer group"
                          title={isPastTechCallsExpanded ? 'Clic para contraer' : 'Clic para desplegar convocatorias pasadas'}
                        >
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-xl bg-slate-200/90 text-slate-700 flex items-center justify-center shrink-0 group-hover:bg-[#2D2E83] group-hover:text-white transition-colors shadow-2xs">
                              <Archive className="w-4 h-4" />
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <h3 className="text-xs sm:text-sm font-bold text-slate-900 group-hover:text-[#2D2E83] transition-colors">
                                  Convocatorias Pasadas / Cerradas
                                </h3>
                                <span className="px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-slate-200 text-slate-700">
                                  {pastTechCalls.length}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500">
                                {isPastTechCallsExpanded
                                  ? 'Clic para contraer y ocultar del flujo principal'
                                  : 'Historial archivado de exámenes ya finalizados (agrupado para no estorbar)'}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-xs font-bold text-[#2D2E83] group-hover:underline hidden sm:inline">
                              {isPastTechCallsExpanded ? 'Ocultar pasadas' : `Ver pasadas (${pastTechCalls.length})`}
                            </span>
                            <div className={`p-1.5 rounded-xl text-slate-400 group-hover:text-[#2D2E83] transition-transform duration-200 ${isPastTechCallsExpanded ? 'rotate-180' : ''}`}>
                              <ChevronDown className="w-5 h-5" />
                            </div>
                          </div>
                        </button>

                        {isPastTechCallsExpanded && (
                          <div className="border-t border-slate-200 bg-white animate-in fade-in duration-200">
                            <div className="overflow-x-auto opacity-95 hover:opacity-100 transition-opacity">
                              <table className="w-full text-left border-collapse">
                                <thead>
                                  <tr className="border-b border-gray-200 bg-gray-50/90 text-[11px] uppercase tracking-wider font-mono text-gray-600">
                                    <th className="py-3 px-5 font-bold">Convocatoria & Fecha</th>
                                    <th className="py-3 px-4 font-bold">Dojo Sede</th>
                                    <th className="py-3 px-4 font-bold">Tribunal Evaluador</th>
                                    <th className="py-3 px-4 font-bold text-center">Estado</th>
                                    <th className="py-3 px-4 font-bold text-center">Padrón / Bloques</th>
                                    <th className="py-3 px-5 font-bold text-right">Acciones</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100 text-xs text-gray-800">
                                  {pastTechCalls.map((call) => renderCallRow(call, true))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 1: PADRÓN DE ESTUDIANTES POR DOJO */}
      {/* ========================================================================= */}
      {activeTab === 'students' && (
        <div className="space-y-6">
          {/* Barra Superior de Selección de Dojo */}
          <div className={`bg-white/95 backdrop-blur-md border border-gray-200/90 rounded-2xl p-5 shadow-xs transition-all ${isDojoDropdownOpen ? 'relative z-50' : 'relative z-20'}`}>
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              {/* Combobox de Dojos / Vista Fija para Instructor */}
              <div className="flex-1 space-y-1.5">
                {isInstructor ? (
                  <div className="space-y-1.5">
                    <label className="text-xs font-black uppercase tracking-wider text-[#2D2E83] flex items-center gap-1.5">
                      <Shield className="w-4 h-4 text-[#2D2E83]" />
                      Mi Dojo Asignado
                    </label>
                    <div className="w-full px-4 py-3 bg-blue-50/60 border-2 border-[#2D2E83]/20 rounded-2xl flex items-center justify-between gap-3 shadow-2xs">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-10 h-10 rounded-xl overflow-hidden border border-gray-200 bg-white shrink-0 flex items-center justify-center shadow-2xs">
                          <img
                            src={selectedDojo?.logo || '/images/dojos/default_logo.jpg'}
                            alt={`Logo ${selectedDojo?.name}`}
                            className="w-full h-full object-contain p-0.5"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm md:text-base font-black text-[#2D2E83] truncate">
                              {selectedDojo?.name || 'Dojo del Instructor'}
                            </span>
                            {selectedDojo?.province && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-white text-[#2D2E83] border border-[#2D2E83]/20 shrink-0">
                                {selectedDojo.province}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] sm:text-xs text-gray-600 font-semibold truncate mt-0.5">
                            Sensei Titular: <span className="text-gray-900 font-bold">{selectedDojo?.sensei}</span>
                            <span className="ml-2 font-mono text-[#2D2E83] font-bold">[{students.length} alumnos registrados]</span>
                          </p>
                        </div>
                      </div>
                      <div className="hidden sm:flex items-center gap-1 px-3 py-1 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Dojo Activo</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    <label className="text-xs font-black uppercase tracking-wider text-gray-700 flex items-center gap-1.5">
                      <Shield className="w-4 h-4 text-[#2D2E83]" />
                      Seleccionar Dojo Afiliado
                    </label>
                    <div className="relative z-50" ref={dojoDropdownRef}>
                      {/* Botón Selector Principal con Logo del Dojo Seleccionado */}
                      <button
                        type="button"
                        onClick={() => setIsDojoDropdownOpen(prev => !prev)}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setIsDojoDropdownOpen(true);
                          } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
                            setIsDojoDropdownOpen(true);
                            setDojoSearchFilter(e.key);
                          }
                        }}
                        className="w-full px-3.5 py-2.5 bg-gray-50/90 hover:bg-white border-2 border-gray-200 hover:border-[#2D2E83]/40 focus:border-[#2D2E83] focus:bg-white rounded-xl text-left transition-all cursor-pointer shadow-2xs flex items-center justify-between gap-3"
                      >
                        {selectedDojo ? (
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <div className="w-9 h-9 rounded-xl overflow-hidden border border-gray-200 bg-white shrink-0 flex items-center justify-center shadow-2xs">
                              <img
                                src={selectedDojo.logo || '/images/dojos/default_logo.jpg'}
                                alt={`Logo ${selectedDojo.name}`}
                                className="w-full h-full object-contain p-0.5"
                                onError={(e) => {
                                  e.currentTarget.onerror = null;
                                  e.currentTarget.src = '/images/dojos/default_logo.jpg';
                                }}
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs sm:text-sm md:text-base font-black text-gray-900 truncate">
                                  {selectedDojo.name}
                                </span>
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-[#2D2E83] border border-blue-200/60 shrink-0">
                                  {selectedDojo.province}
                                </span>
                              </div>
                              <p className="text-[11px] sm:text-xs text-gray-500 font-semibold truncate mt-0.5">
                                Sensei: <span className="text-gray-800">{selectedDojo.sensei?.toLowerCase().startsWith('sensei') ? selectedDojo.sensei.substring(6).trim() : selectedDojo.sensei}</span>
                                <span className="ml-2 font-mono text-[#2D2E83] font-bold">[{selectedDojo.studentCount || 0} alumnos]</span>
                              </p>
                            </div>
                          </div>
                        ) : (
                          <span className="text-gray-400 text-sm font-semibold">Seleccionar Dojo Afiliado...</span>
                        )}
                        <div className="flex items-center gap-1.5 shrink-0 pl-2">
                          <span className="hidden sm:inline text-[11px] font-bold text-gray-400 uppercase">Cambiar</span>
                          <ChevronDown className={`w-4 h-4 text-gray-500 transition-transform duration-200 ${isDojoDropdownOpen ? 'rotate-180 text-[#2D2E83]' : ''}`} />
                        </div>
                      </button>

                      {/* Menú Desplegable con el Logo a la Izquierda de Cada Registro */}
                      {isDojoDropdownOpen && (
                        <div className="absolute left-0 right-0 top-full mt-1.5 z-[100] bg-white border-2 border-gray-200/90 rounded-2xl shadow-2xl overflow-hidden divide-y divide-gray-100 animate-in fade-in duration-150">
                          {/* Barra de Búsqueda Siempre Visible con Enfoque Directo */}
                          <div className="p-2.5 bg-gray-50/95 border-b border-gray-100 sticky top-0 z-20 backdrop-blur-xs">
                            <div className="relative">
                              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                ref={dojoSearchInputRef}
                                type="text"
                                value={dojoSearchFilter}
                                onChange={(e) => setDojoSearchFilter(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') {
                                    setIsDojoDropdownOpen(false);
                                  } else if (e.key === 'Enter' && filteredDojos.length > 0) {
                                    e.preventDefault();
                                    setSelectedDojoId(filteredDojos[0]._id || filteredDojos[0].id);
                                    setIsDojoDropdownOpen(false);
                                    setDojoSearchFilter('');
                                  }
                                }}
                                placeholder="Buscar por dojo, sensei o provincia (ej. ku, kuma, alajuela)..."
                                className="w-full pl-9 pr-8 py-2 bg-white border border-gray-200 rounded-xl text-xs md:text-sm font-semibold text-gray-800 placeholder:text-gray-400 focus:outline-none focus:border-[#2D2E83] focus:ring-2 focus:ring-[#2D2E83]/10"
                              />
                              {dojoSearchFilter && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDojoSearchFilter('');
                                    dojoSearchInputRef.current?.focus();
                                  }}
                                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-0.5 rounded-md cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Lista de Registros Filtrados */}
                          <div className="max-h-80 overflow-y-auto divide-y divide-gray-100 overscroll-contain">
                            {filteredDojos.length === 0 ? (
                              <div className="p-6 text-center text-xs md:text-sm text-gray-500 space-y-2">
                                <p className="font-semibold text-gray-700">
                                  No se encontró ningún dojo para &ldquo;{dojoSearchFilter}&rdquo;
                                </p>
                                <p className="text-xs text-gray-400">
                                  Busca por nombre de dojo, Sensei o provincia.
                                </p>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDojoSearchFilter('');
                                    dojoSearchInputRef.current?.focus();
                                  }}
                                  className="text-xs font-bold text-[#2D2E83] hover:underline cursor-pointer"
                                >
                                  Ver todos los dojos
                                </button>
                              </div>
                            ) : (
                              filteredDojos.map((dojo) => {
                                const isSelected = (dojo._id || dojo.id) === selectedDojoId;
                                return (
                                  <div
                                    key={dojo._id || dojo.id}
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      setSelectedDojoId(dojo._id || dojo.id);
                                      setIsDojoDropdownOpen(false);
                                      setDojoSearchFilter('');
                                    }}
                                    onClick={() => {
                                      setSelectedDojoId(dojo._id || dojo.id);
                                      setIsDojoDropdownOpen(false);
                                      setDojoSearchFilter('');
                                    }}
                                    className={`w-full px-4 py-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer select-none ${
                                      isSelected ? 'bg-blue-50/90 text-[#2D2E83]' : 'hover:bg-gray-50 text-gray-800'
                                    }`}
                                  >
                                    <div className="flex items-center gap-3 min-w-0 flex-1">
                                      {/* LOGO A LA IZQUIERDA DE CADA REGISTRO */}
                                      <div className="w-9 h-9 rounded-xl overflow-hidden border border-gray-200 bg-white shrink-0 flex items-center justify-center shadow-2xs">
                                        <img
                                          src={dojo.logo || '/images/dojos/default_logo.jpg'}
                                          alt={`Logo ${dojo.name}`}
                                          className="w-full h-full object-contain p-0.5"
                                          onError={(e) => {
                                            e.currentTarget.onerror = null;
                                            e.currentTarget.src = '/images/dojos/default_logo.jpg';
                                          }}
                                        />
                                      </div>

                                      <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <span className={`text-xs sm:text-sm font-black ${isSelected ? 'text-[#2D2E83]' : 'text-gray-900'}`}>
                                            {dojo.name}
                                          </span>
                                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-gray-100 text-gray-600 border border-gray-200 shrink-0">
                                            {dojo.province}
                                          </span>
                                        </div>
                                        <p className="text-[11px] sm:text-xs text-gray-500 font-medium mt-0.5 truncate">
                                          Sensei: <strong className="font-semibold text-gray-800">{dojo.sensei?.toLowerCase().startsWith('sensei') ? dojo.sensei.substring(6).trim() : dojo.sensei}</strong>
                                        </p>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0">
                                      <span className="px-2 py-1 rounded-lg text-[11px] font-bold font-mono bg-white border border-gray-200 text-gray-700 shadow-2xs">
                                        {dojo.studentCount || 0} alumnos
                                      </span>
                                      {isSelected && (
                                        <Check className="w-4 h-4 text-[#2D2E83] shrink-0" />
                                      )}
                                    </div>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>

              {/* Botón de Acción Principal: Registrar Alumno */}
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={handleOpenCreateStudent}
                  disabled={!selectedDojo}
                  className="w-full sm:w-auto px-6 py-3 bg-[#2D2E83] hover:bg-[#232468] disabled:bg-gray-300 text-white rounded-xl text-xs md:text-sm font-black transition-all shadow-md shadow-[#2D2E83]/20 flex items-center justify-center gap-2 cursor-pointer active:scale-95 disabled:cursor-not-allowed"
                >
                  <Plus className="w-4 h-4" />
                  Registrar Estudiante en este Dojo
                </button>
              </div>
            </div>
          </div>


          {/* Barra de Filtros y Búsqueda de Estudiantes */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-white/90 border border-gray-200/80 rounded-2xl p-3.5 shadow-xs relative z-10">
            <div className="relative w-full sm:w-80">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por nombre de alumno..."
                className="w-full pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 focus:border-[#2D2E83] focus:bg-white rounded-xl text-xs md:text-sm font-medium text-gray-900 transition-all placeholder:text-gray-400"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap sm:flex-nowrap">
              {/* Filtro Rápido: Todos vs Para Examen */}
              <div className="inline-flex rounded-xl bg-gray-100 p-1 border border-gray-200 text-xs font-bold shrink-0">
                <button
                  type="button"
                  onClick={() => setPromotionFilter('all')}
                  className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                    promotionFilter === 'all'
                      ? 'bg-white text-[#2D2E83] shadow-xs font-black'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  Todos ({students.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPromotionFilter('promoted')}
                  className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
                    promotionFilter === 'promoted'
                      ? 'bg-emerald-600 text-white shadow-xs font-black'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Para Examen ({promotedCount})
                </button>
              </div>

              {/* Selector de Kyu */}
              <div className="flex items-center gap-2 flex-1 sm:flex-initial">
                <Filter className="w-3.5 h-3.5 text-gray-500 shrink-0" />
                <select
                  value={rankFilter}
                  onChange={(e) => setRankFilter(e.target.value)}
                  className="w-full sm:w-auto px-3 py-2 bg-gray-50 border border-gray-200 focus:border-[#2D2E83] rounded-xl text-xs font-bold text-gray-800 transition-all cursor-pointer"
                >
                  <option value="all">Todos los Kyu</option>
                  {KYU_OPTIONS.map((k) => (
                    <option key={k} value={k}>{k}</option>
                  ))}
                </select>
              </div>

              {/* Botón Acción Masiva: Marcar Todos */}
              {filteredStudents.length > 0 && (
                <button
                  type="button"
                  disabled={isBatchUpdatingStudents}
                  onClick={() => handleToggleAllPromotion()}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black transition-all shadow-xs shrink-0 cursor-pointer ${
                    areAllFilteredStudentsPromoted
                      ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300'
                      : 'bg-emerald-600 hover:bg-emerald-700 text-white border border-emerald-700 shadow-emerald-700/20'
                  }`}
                  title={areAllFilteredStudentsPromoted ? 'Desmarcar a todos los alumnos listados' : 'Marcar a todos los alumnos listados como listos para examen'}
                >
                  {isBatchUpdatingStudents ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : areAllFilteredStudentsPromoted ? (
                    <X className="w-3.5 h-3.5 text-amber-700" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-white" />
                  )}
                  <span>{areAllFilteredStudentsPromoted ? 'Desmarcar todos' : 'Marcar todos'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Tabla de Estudiantes (Optimizado para Tablet y Computadora) */}
          <div className="bg-white border border-gray-200/90 rounded-2xl shadow-xs overflow-hidden">
            {isLoadingStudents ? (
              <div className="p-16 flex flex-col items-center justify-center gap-3 text-gray-500">
                <Loader2 className="w-8 h-8 animate-spin text-[#2D2E83]" />
                <p className="text-xs md:text-sm font-bold">Cargando padrón de estudiantes...</p>
              </div>
            ) : filteredStudents.length === 0 ? (
              <div className="p-12 md:p-16 text-center space-y-4">
                <div className="w-16 h-16 rounded-2xl bg-gray-100 flex items-center justify-center text-gray-400 mx-auto">
                  <Users className="w-8 h-8" />
                </div>
                <div className="space-y-1 max-w-md mx-auto">
                  <h3 className="text-base font-black text-gray-900">
                    {searchQuery || rankFilter !== 'all' 
                      ? 'No se encontraron alumnos con los filtros seleccionados' 
                      : `Aún no hay alumnos registrados en ${selectedDojo?.name || 'este dojo'}`}
                  </h3>
                  <p className="text-xs text-gray-500 font-medium">
                    {searchQuery || rankFilter !== 'all'
                      ? 'Prueba restableciendo los filtros de búsqueda o kyu.'
                      : 'El Sensei titular puede comenzar a inscribir a sus alumnos para mantener el padrón listo para las fechas de examen.'}
                  </p>
                </div>
                {!searchQuery && rankFilter === 'all' && (
                  <button
                    onClick={handleOpenCreateStudent}
                    className="px-5 py-2.5 bg-[#2D2E83] hover:bg-[#232468] text-white rounded-xl text-xs font-black transition-all shadow-sm inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Registrar Primer Alumno
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-gray-50/80 border-b border-gray-200/80 text-[11px] font-black uppercase tracking-wider text-gray-600 select-none">
                      <th 
                        onClick={() => handleStudentSort('index')}
                        className="py-3.5 px-3 md:px-4 text-center w-14 cursor-pointer hover:bg-gray-100 hover:text-gray-900 transition-colors"
                        title="Ordenar por número consecutivo"
                      >
                        <div className="flex items-center justify-center gap-1">
                          <span>#</span>
                          {studentSortField === 'index' ? (
                            studentSortDirection === 'asc' ? <ArrowUp className="w-3 h-3 text-[#2D2E83]" /> : <ArrowDown className="w-3 h-3 text-[#2D2E83]" />
                          ) : (
                            <ArrowUpDown className="w-2.5 h-2.5 opacity-30" />
                          )}
                        </div>
                      </th>
                      <th 
                        onClick={() => handleStudentSort('name')}
                        className="py-3.5 px-4 md:px-6 cursor-pointer hover:bg-gray-100 hover:text-gray-900 transition-colors"
                        title="Ordenar por nombre"
                      >
                        <div className="flex items-center gap-1.5">
                          <span>Estudiante</span>
                          {studentSortField === 'name' ? (
                            studentSortDirection === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-[#2D2E83]" /> : <ArrowDown className="w-3.5 h-3.5 text-[#2D2E83]" />
                          ) : (
                            <ArrowUpDown className="w-3 h-3 opacity-30" />
                          )}
                        </div>
                      </th>
                      <th 
                        onClick={() => handleStudentSort('rank')}
                        className="py-3.5 px-4 md:px-6 cursor-pointer hover:bg-gray-100 hover:text-gray-900 transition-colors"
                        title="Ordenar por cinturón / kyu"
                      >
                        <div className="flex items-center gap-1.5">
                          <span>Cinturón / Grado Actual</span>
                          {studentSortField === 'rank' ? (
                            studentSortDirection === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-[#2D2E83]" /> : <ArrowDown className="w-3.5 h-3.5 text-[#2D2E83]" />
                          ) : (
                            <ArrowUpDown className="w-3 h-3 opacity-30" />
                          )}
                        </div>
                      </th>
                      <th 
                        onClick={() => handleStudentSort('birthDate')}
                        className="py-3.5 px-4 md:px-6 cursor-pointer hover:bg-gray-100 hover:text-gray-900 transition-colors"
                        title="Ordenar por fecha de nacimiento / edad"
                      >
                        <div className="flex items-center gap-1.5">
                          <span>Nacimiento & Edad</span>
                          {studentSortField === 'birthDate' ? (
                            studentSortDirection === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-[#2D2E83]" /> : <ArrowDown className="w-3.5 h-3.5 text-[#2D2E83]" />
                          ) : (
                            <ArrowUpDown className="w-3 h-3 opacity-30" />
                          )}
                        </div>
                      </th>
                      <th 
                        className="py-3 px-4 md:px-6 text-center"
                      >
                        <div className="flex flex-col items-center justify-center gap-1.5">
                          <div 
                            onClick={() => handleStudentSort('status')}
                            className="flex items-center justify-center gap-1.5 cursor-pointer hover:text-gray-900 transition-colors select-none"
                            title="Ordenar por matrícula para examen"
                          >
                            <span>Matrícula a Examen</span>
                            {studentSortField === 'status' ? (
                              studentSortDirection === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-[#2D2E83]" /> : <ArrowDown className="w-3.5 h-3.5 text-[#2D2E83]" />
                            ) : (
                              <ArrowUpDown className="w-3 h-3 opacity-30" />
                            )}
                          </div>
                          {filteredStudents.length > 0 && (
                            <button
                              type="button"
                              disabled={isBatchUpdatingStudents}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleToggleAllPromotion();
                              }}
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black tracking-normal transition-all cursor-pointer shadow-2xs ${
                                areAllFilteredStudentsPromoted
                                  ? 'bg-amber-100 text-amber-900 border border-amber-300 hover:bg-amber-200'
                                  : 'bg-emerald-100 text-emerald-900 border border-emerald-300 hover:bg-emerald-200'
                              }`}
                              title={areAllFilteredStudentsPromoted ? "Desmarcar a todos" : "Marcar a todos"}
                            >
                              {areAllFilteredStudentsPromoted ? (
                                <>
                                  <X className="w-2.5 h-2.5" />
                                  <span>Desmarcar todos</span>
                                </>
                              ) : (
                                <>
                                  <CheckCircle2 className="w-2.5 h-2.5 text-emerald-700" />
                                  <span>Marcar todos</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </th>
                      <th className="py-3.5 px-4 md:px-6 text-center">Evaluación Técnica (BD)</th>
                      <th className="py-3.5 px-4 md:px-6 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-xs md:text-sm font-medium text-gray-800">
                    {sortedStudents.map((student) => {
                      const badge = getBeltBadge(student.currentRank);
                      const age = calculateAge(student.birthDate);
                      const birthFormatted = formatDateDDMMAAAA(student.birthDate);

                      return (
                        <tr 
                          key={student._id || student.id}
                          className="hover:bg-blue-50/40 transition-colors group"
                        >
                          {/* Numeral Consecutivo */}
                          <td className="py-4 px-3 md:px-4 text-center font-mono text-xs font-bold text-gray-400 select-none">
                            {student.originalIndex}
                          </td>

                          {/* Columna: Nombre */}
                          <td className="py-4 px-4 md:px-6">
                            <div className="flex items-center gap-3">
                              {student.photo ? (
                                <div className="w-10 h-10 rounded-xl overflow-hidden border border-[#2D2E83]/20 bg-white shrink-0 shadow-2xs">
                                  <img 
                                    src={student.photo} 
                                    alt={student.name} 
                                    className="w-full h-full object-cover" 
                                  />
                                </div>
                              ) : (
                                <div className="w-10 h-10 rounded-xl bg-[#2D2E83]/10 text-[#2D2E83] font-black text-xs flex items-center justify-center shrink-0 border border-[#2D2E83]/20 shadow-2xs">
                                  {student.name.charAt(0).toUpperCase()}
                                </div>
                              )}
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-black text-gray-900 block leading-tight">
                                    {student.name}
                                  </span>
                                  {student.hasSpecialCondition && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300" title={student.specialCondition}>
                                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
                                      Condición Especial
                                    </span>
                                  )}
                                </div>
                                {student.hasSpecialCondition && (
                                  <div className="text-[11px] text-amber-900 font-medium mt-0.5 line-clamp-1">
                                    <span className="font-bold text-amber-800">Condición:</span> {student.specialCondition || 'En observación'}
                                  </div>
                                )}
                                {student.positiveAspects && (
                                  <div className="mt-1 space-y-0.5" title={student.positiveAspects}>
                                    {student.positiveAspects.split('\n').filter(Boolean).map((line, i) => (
                                      <div key={i} className="flex items-start gap-1 text-[11px] text-emerald-800 font-medium">
                                        <span className="text-emerald-600 font-black shrink-0 leading-none mt-0.5">•</span>
                                        <span className="line-clamp-1">{line.replace(/^[\s•\-*]+/, '')}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {student.notes && (
                                  <span className="text-[11px] text-gray-500 line-clamp-1 italic mt-0.5 block">
                                    {student.notes}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* Columna: Kyu */}
                          <td className="py-4 px-4 md:px-6 whitespace-nowrap">
                            <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${badge.bg}`}>
                              <span className={`w-2 h-2 rounded-full ${badge.dot}`} />
                              {student.currentRank}
                            </span>
                          </td>

                          {/* Columna: Nacimiento & Edad */}
                          <td className="py-4 px-4 md:px-6 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <span className="text-gray-900 font-mono font-bold text-xs sm:text-sm">
                                {birthFormatted}
                              </span>
                              {age !== null ? (
                                <span className="px-2 py-0.5 rounded-md text-[11px] font-bold font-mono bg-blue-50 text-[#2D2E83] border border-blue-200">
                                  {age} años
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold font-mono bg-gray-100 text-gray-500">
                                  —
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Columna: Matrícula para Examen (Promocionado) */}
                          <td className="py-4 px-4 md:px-6 whitespace-nowrap text-center">
                            <button
                              type="button"
                              onClick={() => handleTogglePromotion(student)}
                              disabled={togglingPromotionId === (student._id || student.id)}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black transition-all shadow-2xs border cursor-pointer active:scale-95 disabled:opacity-50 ${
                                student.isPromotedForExam
                                  ? 'bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700 shadow-emerald-600/20'
                                  : 'bg-gray-100 hover:bg-gray-200 text-gray-700 border-gray-300'
                              }`}
                              title={student.isPromotedForExam ? "Haga clic para quitar postulación a examen" : "Haga clic para postular a examen"}
                            >
                              {togglingPromotionId === (student._id || student.id) ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-gray-500" />
                              ) : student.isPromotedForExam ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-white" />
                              ) : (
                                <div className="w-3.5 h-3.5 rounded-full border-2 border-gray-400" />
                              )}
                              <span>{student.isPromotedForExam ? 'Listo para Examen' : 'En Preparación'}</span>
                            </button>
                          </td>

                          {/* Columna: Evaluación Técnica en BD */}
                          <td className="py-4 px-4 md:px-6 whitespace-nowrap text-center">
                            {evaluationsByStudent[student._id || student.id] ? (
                              <button
                                type="button"
                                onClick={() => setSelectedStudentReport(evaluationsByStudent[student._id || student.id])}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black transition-all border shadow-2xs cursor-pointer active:scale-95 ${
                                  evaluationsByStudent[student._id || student.id].isPassed
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                                    : evaluationsByStudent[student._id || student.id].percentage > 0
                                    ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                                    : 'bg-gray-100 text-gray-500 border-gray-200'
                                }`}
                                title="Ver desglose detallado de notas con estrellas"
                              >
                                <Star className={`w-3.5 h-3.5 ${evaluationsByStudent[student._id || student.id].isPassed ? 'fill-emerald-600 text-emerald-600' : 'fill-amber-500 text-amber-500'}`} />
                                <span>{evaluationsByStudent[student._id || student.id].percentage}%</span>
                                <span>{evaluationsByStudent[student._id || student.id].isPassed ? '✓ Aprobado' : 'En Evaluación'}</span>
                                <Eye className="w-3.5 h-3.5 text-gray-400 ml-0.5" />
                              </button>
                            ) : (
                              <span className="text-gray-400 text-xs italic font-medium">Sin evaluar</span>
                            )}
                          </td>

                          {/* Columna: Acciones */}
                          <td className="py-4 px-4 md:px-6 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                onClick={() => handleOpenEditStudent(student)}
                                className="p-2 rounded-xl text-gray-600 hover:text-[#2D2E83] hover:bg-blue-50 border border-transparent hover:border-blue-200 transition-all cursor-pointer"
                                title="Editar estudiante"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => handleDeleteStudent(student)}
                                className="p-2 rounded-xl text-gray-400 hover:text-[#BE1622] hover:bg-red-50 border border-transparent hover:border-red-200 transition-all cursor-pointer"
                                title="Eliminar estudiante"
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
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: MESA DE EVALUACIÓN EN TATAMI (OPCIÓN B - 6 COLUMNAS CON MICRO-BARRAS) */}
      {/* ========================================================================= */}
      {activeTab === 'tatami' && (
        <div className="space-y-6">
          {/* ========================================================================= */}
          {/* BARRA DE TRIBUNAL EVALUADOR (1 A 5 SENSEIS) & ACCIÓN "EXPONER EVALUACIÓN" */}
          {/* ========================================================================= */}
          <div className="bg-linear-to-r from-slate-900 via-[#2D2E83] to-blue-900 rounded-2xl p-4 text-white shadow-lg border border-white/10 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3 w-full md:w-auto">
              <div className="w-11 h-11 rounded-2xl bg-amber-400 text-amber-950 flex items-center justify-center font-black text-lg shrink-0 shadow-md border border-amber-300">
                🥋
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-black uppercase tracking-wider text-amber-300 font-mono">
                    Tribunal Examinador Convocado
                  </span>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-black bg-white/10 text-blue-100 border border-white/20">
                    <Users className="w-3 h-3" />
                    {tribunalSenseis.length} {tribunalSenseis.length === 1 ? 'Sensei' : 'Senseis'}
                  </span>
                  {isLoadingEvaluations && (
                    <span className="inline-flex items-center gap-1 text-[10px] text-amber-300 font-mono">
                      <Loader2 className="w-3 h-3 animate-spin" /> Sincronizando notas...
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                  <span className="text-xs text-blue-200 font-medium">Evaluando en este dispositivo:</span>
                  <div className="relative inline-block">
                    <select
                      value={activeEvaluatorEmail}
                      onChange={(e) => {
                        const match = tribunalSenseis.find(s => s.email === e.target.value);
                        if (match) handleSwitchEvaluator(match);
                      }}
                      className="bg-white/15 hover:bg-white/25 border border-white/30 text-white rounded-xl px-3 py-1 text-xs font-black cursor-pointer appearance-none pr-7 transition-all focus:outline-none focus:ring-2 focus:ring-amber-400"
                    >
                      {tribunalSenseis.map((s, idx) => (
                        <option key={s.email || idx} value={s.email} className="text-gray-900 font-bold">
                          🥋 {s.name} ({s.role || `Sinodal ${idx + 1}`})
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-white/70 pointer-events-none" />
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsTribunalModalOpen(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-all cursor-pointer border border-white/20"
                    title="Configurar Tribunal (Convocatoria de 1 a 5 Senseis)"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-amber-300" />
                    <span className="text-[11px]">Convocatoria</span>
                  </button>
                </div>
              </div>
            </div>

            {/* BOTÓN PRINCIPAL: EXPONER EVALUACIÓN */}
            <div className="flex items-center gap-2.5 w-full md:w-auto justify-end">
              <button
                type="button"
                onClick={handleOpenConsolidation}
                className="w-full md:w-auto px-5 py-2.5 bg-linear-to-r from-amber-400 via-amber-300 to-yellow-400 hover:from-amber-300 hover:to-yellow-300 text-amber-950 font-black rounded-xl text-xs md:text-sm shadow-lg shadow-amber-400/25 flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-95 border border-amber-300"
              >
                <Sparkles className="w-4 h-4 fill-amber-950 text-amber-950 animate-pulse" />
                <span>Exponer Evaluación (Tribunal & IA)</span>
              </button>
            </div>
          </div>

          {/* Selector de Fases y Técnicas del Temario Oficial */}
          <div className="bg-white/95 border border-gray-200/90 rounded-2xl p-4 shadow-xs space-y-3">
            {/* Pestañas de Fases Dinámicas + Controles Compactos */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 overflow-x-auto pb-2.5 custom-scrollbar">
              {['kihon', 'kumite', 'kata'].map((phaseKey) => {
                const isCurrentPhase = activeTechnique.phase === phaseKey;
                const phaseIcons = { kihon: '🥋', kumite: '⚔️', kata: '📜' };
                const phaseCount = examTechniques.filter(t => t.phase === phaseKey).length;
                if (phaseCount === 0) return null;
                const phaseTitles = { 
                  kihon: `1. KIHON (${phaseCount})`, 
                  kumite: `2. KUMITE (${phaseCount})`, 
                  kata: `3. KATA (${phaseCount})` 
                };

                return (
                  <button
                    key={phaseKey}
                    type="button"
                    onClick={() => {
                      const firstTechIndex = examTechniques.findIndex(t => t.phase === phaseKey);
                      if (firstTechIndex !== -1) setActiveTechniqueIndex(firstTechIndex);
                    }}
                    className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-2 shrink-0 cursor-pointer ${
                      isCurrentPhase
                        ? 'bg-[#2D2E83] text-white shadow-md shadow-[#2D2E83]/20'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    }`}
                  >
                    <span>{phaseIcons[phaseKey]}</span>
                    <span>{phaseTitles[phaseKey]}</span>
                  </button>
                );
              })}
              </div>

              {/* Controles Compactos a la derecha: Temario y Bloque (si aplican) */}
              <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                {syllabi.length > 1 && (
                  <div className="flex items-center gap-1.5 bg-gray-50 px-2.5 py-1.5 rounded-xl border border-gray-200 shadow-2xs">
                    <BookOpen className="w-3.5 h-3.5 text-[#2D2E83]" />
                    <select
                      value={selectedSyllabusId}
                      onChange={(e) => setSelectedSyllabusId(e.target.value)}
                      className="bg-transparent text-xs font-bold text-[#2D2E83] focus:outline-none cursor-pointer max-w-[200px] truncate"
                    >
                      {syllabi.map(s => (
                        <option key={s._id || s.id} value={s._id || s.id}>
                          {s.targetRank || s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {totalTatamiBatches > 1 && (
                  <div className="flex items-center gap-1.5 bg-gray-50 px-2.5 py-1.5 rounded-xl border border-gray-200 shadow-2xs">
                    <span className="text-[11px] font-bold text-gray-500 uppercase">Bloque:</span>
                    <select
                      value={tatamiBatchIndex}
                      onChange={(e) => setTatamiBatchIndex(parseInt(e.target.value, 10))}
                      className="bg-transparent text-xs font-bold text-[#2D2E83] focus:outline-none cursor-pointer"
                    >
                      {Array.from({ length: totalTatamiBatches }).map((_, idx) => (
                        <option key={idx} value={idx}>
                          Bloque {idx + 1} ({idx * 6 + 1}-{Math.min((idx + 1) * 6, candidateStudents.length)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>

            {/* Pastillas de Técnicas Específicas Dinámicas de la Fase Seleccionada */}
            <div className="flex items-center justify-between gap-3 pt-2 border-t border-gray-100">
              <button
                type="button"
                disabled={activeTechniqueIndex === 0}
                onClick={() => setActiveTechniqueIndex(prev => Math.max(0, prev - 1))}
                className="px-3 py-2 rounded-xl text-xs font-bold bg-gray-100 hover:bg-gray-200 disabled:opacity-40 disabled:hover:bg-gray-100 text-gray-700 flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                <span className="hidden sm:inline">Anterior</span>
              </button>

              <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar py-2 flex-1 justify-center">
                {examTechniques
                  .map((tech, idx) => ({ tech, idx }))
                  .filter(({ tech }) => tech.phase === activeTechnique.phase)
                  .map(({ tech, idx }, localIdx) => {
                    const isActive = idx === activeTechniqueIndex;
                    return (
                      <button
                        key={tech.id}
                        type="button"
                        onClick={() => setActiveTechniqueIndex(idx)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
                          isActive
                            ? 'bg-amber-400 text-amber-950 font-black shadow-xs ring-2 ring-amber-400/30'
                            : 'bg-gray-50 text-gray-600 hover:bg-gray-100 border border-gray-200'
                        }`}
                      >
                        <span>{localIdx + 1}. {tech.name}</span>
                      </button>
                    );
                  })}
              </div>

              <button
                type="button"
                disabled={activeTechniqueIndex === examTechniques.length - 1}
                onClick={() => setActiveTechniqueIndex(prev => Math.min(examTechniques.length - 1, prev + 1))}
                className="px-3 py-2 rounded-xl text-xs font-bold bg-[#2D2E83] hover:bg-[#232468] disabled:opacity-40 text-white flex items-center gap-1 cursor-pointer shadow-xs"
              >
                <span className="hidden sm:inline">Siguiente</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Tarjeta de la Técnica Activa en Ejecución */}
          <div className="bg-linear-to-r from-blue-900 via-[#2D2E83] to-slate-900 rounded-2xl p-5 text-white shadow-lg space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-amber-400 text-amber-950 font-mono">
                    Técnica {activeTechniqueIndex + 1} de {examTechniques.length}
                  </span>
                  <span className="text-xs text-blue-200 font-bold">
                    {activeTechnique.phaseLabel}
                  </span>
                </div>
                <h3 className="text-2xl md:text-3xl font-black tracking-tight text-white flex items-center gap-2">
                  {activeTechnique.name}
                </h3>
                <p className="text-xs text-blue-100 font-medium">
                  {activeTechnique.subname} • <strong className="text-amber-300">🥋 {activeTechnique.stance}</strong>
                </p>


                {/* SOLO KATA: Atributo Embusen */}
                {activeTechnique.phase === 'kata' && (
                  <div className="flex items-center gap-2 pt-1 pb-0.5">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-400/20 text-amber-200 border border-amber-400/40">
                      <span>📜 Embusen:</span>
                      <strong className="text-white font-mono">{activeTechnique.embusen || 'Embusen Oficial ISKF'}</strong>
                    </span>
                  </div>
                )}

                <p className="text-[11px] text-amber-200/90 font-mono">
                  📣 {activeTechnique.phase === 'aspectos' ? 'Pautas Oficiales de Evaluación (BD):' : 'Comando Oficial:'} {activeTechnique.command}
                </p>
              </div>

            </div>
          </div>

          {/* ========================================================================= */}
          {/* TABLA DE EVALUACIÓN EN TATAMI (HASTA 6 ALUMNOS EN LÍNEA SIN CORTES) */}
          {/* ========================================================================= */}
          {currentTatamiGroup.length === 0 ? (
            <div className="bg-white border border-gray-200 rounded-2xl p-12 text-center space-y-3">
              <Users className="w-12 h-12 text-gray-300 mx-auto" />
              <h4 className="text-base font-black text-gray-800">No hay estudiantes postulados para evaluación</h4>
              <p className="text-xs text-gray-500 max-w-md mx-auto">
                Únicamente los estudiantes marcados como &ldquo;Listo para Examen&rdquo; aparecerán en esta mesa de evaluación. Ve a la pestaña &ldquo;Padrón de Estudiantes&rdquo; para postular a los alumnos que saldrán a tatami.
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('students')}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-[#2D2E83] hover:bg-[#232468] text-white rounded-xl text-xs font-black transition-all shadow-xs cursor-pointer active:scale-95"
                >
                  <Users className="w-4 h-4" />
                  Ir al Padrón de Estudiantes
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-white border border-gray-200/90 rounded-2xl overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#2D2E83] text-white text-[11px] uppercase tracking-wider font-bold divide-x divide-[#232468]">
                      <th className="py-3 px-3 w-20 text-center">Puesto</th>
                      <th className="py-3 px-4 min-w-[220px]">Aspirante (Tatami)</th>
                      {activeTechnique.rubrics.map((rub, rIdx) => (
                        <th key={rub.id} className={`py-3 px-4 min-w-[240px] max-w-[340px] ${rIdx > 0 ? '!border-l !border-red-500/35' : ''}`}>
                          <div className="flex items-start gap-1.5 text-white">
                            <span className="shrink-0 mt-0.5">{rub.icon}</span>
                            <span className="font-bold text-xs normal-case leading-snug">{rub.label}</span>
                          </div>
                        </th>
                      ))}
                      {/* Observaciones como criterio al final de la derecha */}
                      <th className="py-3 px-4 min-w-[260px] max-w-[340px]">
                        <div className="flex items-start gap-1.5 text-white">
                          <MessageSquare className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
                          <div>
                            <span className="font-bold text-xs normal-case leading-snug">Observaciones</span>
                            <p className="text-[10px] text-blue-200/90 font-normal normal-case">Puntuales de la técnica</p>
                          </div>
                        </div>
                      </th>
                      <th className="py-3 px-3 w-28 text-center">Técnica</th>
                      <th className="py-3 px-3 w-28 text-center">Examen Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-xs">
                    {currentTatamiGroup.map((student, posIdx) => {
                      const studentId = student._id || student.id;
                      const stScores = tatamiScores[studentId]?.[activeTechnique.id] || {};
                      const techAvg = getStudentTechniqueScore(studentId, activeTechnique);
                      const overall = getStudentOverallExam(studentId);
                      const badge = getBeltBadge(student.currentRank);

                      return (
                        <tr
                          key={studentId}
                          className="hover:bg-blue-50/40 transition-colors group divide-x divide-gray-100"
                        >
                          {/* Puesto */}
                          <td className="py-3.5 px-3 text-center align-middle bg-gray-50/50">
                            <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-lg text-xs font-black font-mono bg-[#2D2E83] text-white shadow-2xs">
                              #{posIdx + 1}
                            </span>
                          </td>

                          {/* Aspirante (Nombre completo, foto y cinta sin truncar) */}
                          <td className="py-3.5 px-4 align-middle">
                            <div className="flex items-center gap-3">
                              {student.photo ? (
                                <div className="w-11 h-11 rounded-xl overflow-hidden border border-gray-200 bg-white shrink-0 shadow-2xs">
                                  <img
                                    src={student.photo}
                                    alt={student.name}
                                    className="w-full h-full object-cover"
                                  />
                                </div>
                              ) : (
                                <div className="w-11 h-11 rounded-xl bg-[#2D2E83]/10 text-[#2D2E83] font-black text-sm flex items-center justify-center shrink-0 border border-[#2D2E83]/20 shadow-2xs">
                                  {student.name.charAt(0).toUpperCase()}
                                </div>
                              )}
                              <div className="min-w-0">
                                <h4 className="text-sm font-black text-gray-900 leading-tight">
                                  {student.name}
                                </h4>
                                <div className="flex items-center gap-1.5 mt-1">
                                  <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${badge.bg}`}>
                                    <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
                                    <span>{student.currentRank}</span>
                                  </span>
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* Criterios / Rubros específicos de la técnica con 1 a 5 estrellas */}
                          {activeTechnique.rubrics.map((rub, rIdx) => {
                            const currentVal = stScores[rub.id] || 0;

                            return (
                              <td key={rub.id} className={`py-3.5 px-4 align-middle ${rIdx > 0 ? '!border-l !border-red-500/30' : ''}`}>
                                <div className="flex items-center gap-2">
                                  <div className="flex flex-col gap-1 bg-gray-50 p-1.5 rounded-xl border border-gray-200/90 shadow-2xs select-none">
                                    {/* Fila 1: Estrellas 1 a 5 */}
                                    <div className="flex items-center gap-1">
                                      {[1, 2, 3, 4, 5].map((starNum) => {
                                        const isSelected = currentVal >= starNum;
                                        const isHalf = !isSelected && (currentVal >= starNum - 0.5);
                                        return (
                                          <button
                                            key={starNum}
                                            type="button"
                                            onClick={(e) => handleAdminStarClick(studentId, activeTechnique.id, rub.id, starNum, e)}
                                            onDoubleClick={(e) => handleAdminStarDoubleClick(studentId, activeTechnique.id, rub.id, starNum, e)}
                                            className={`w-5 h-5 rounded text-[10px] font-black transition-all flex items-center justify-center cursor-pointer active:scale-95 select-none relative ${
                                              isSelected
                                                ? 'bg-amber-400 text-amber-950 shadow-2xs'
                                                : isHalf
                                                ? 'bg-amber-100 border border-amber-300'
                                                : 'bg-white text-gray-300 border border-gray-200 hover:border-amber-300 hover:text-amber-500'
                                            }`}
                                            title={`${starNum}/10 estrellas: ${rub.label} (Doble clic para media estrella)`}
                                          >
                                            {isHalf ? (
                                              <span className="relative inline-flex items-center justify-center">
                                                <Star className="w-3 h-3 text-gray-300" />
                                                <StarHalf className="w-3 h-3 absolute inset-0 text-amber-600 fill-amber-500" />
                                              </span>
                                            ) : (
                                              <Star className={`w-3 h-3 ${isSelected ? 'fill-amber-950 text-amber-950' : 'text-gray-300'}`} />
                                            )}
                                          </button>
                                        );
                                      })}
                                    </div>

                                    {/* Fila 2: Estrellas 6 a 10 */}
                                    <div className="flex items-center gap-1">
                                      {[6, 7, 8, 9, 10].map((starNum) => {
                                        const isSelected = currentVal >= starNum;
                                        const isHalf = !isSelected && (currentVal >= starNum - 0.5);
                                        return (
                                          <button
                                            key={starNum}
                                            type="button"
                                            onClick={(e) => handleAdminStarClick(studentId, activeTechnique.id, rub.id, starNum, e)}
                                            onDoubleClick={(e) => handleAdminStarDoubleClick(studentId, activeTechnique.id, rub.id, starNum, e)}
                                            className={`w-5 h-5 rounded text-[10px] font-black transition-all flex items-center justify-center cursor-pointer active:scale-95 select-none relative ${
                                              isSelected
                                                ? 'bg-amber-400 text-amber-950 shadow-2xs'
                                                : isHalf
                                                ? 'bg-amber-100 border border-amber-300'
                                                : 'bg-white text-gray-300 border border-gray-200 hover:border-amber-300 hover:text-amber-500'
                                            }`}
                                            title={`${starNum}/10 estrellas: ${rub.label} (Doble clic para media estrella)`}
                                          >
                                            {isHalf ? (
                                              <span className="relative inline-flex items-center justify-center">
                                                <Star className="w-3 h-3 text-gray-300" />
                                                <StarHalf className="w-3 h-3 absolute inset-0 text-amber-600 fill-amber-500" />
                                              </span>
                                            ) : (
                                              <Star className={`w-3 h-3 ${isSelected ? 'fill-amber-950 text-amber-950' : 'text-gray-300'}`} />
                                            )}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                  <span className={`text-xs font-black font-mono w-10 text-center ${currentVal > 0 ? 'text-amber-700' : 'text-gray-300'}`}>
                                    {currentVal > 0 ? `${currentVal}/10` : '—'}
                                  </span>
                                </div>
                              </td>
                            );
                          })}

                          {/* Campo de observaciones puntuales por técnica */}
                          <td className="py-3.5 px-4 align-middle min-w-[260px] max-w-[340px]">
                            <textarea
                              value={tatamiObservations[studentId]?.[activeTechnique.id] || ''}
                              onChange={(e) => {
                                const currentVal = tatamiObservations[studentId]?.[activeTechnique.id] || '';
                                handleBulletInputChange(e, currentVal, (formatted) => {
                                  handleSetObservation(studentId, activeTechnique.id, formatted);
                                });
                              }}
                              onKeyDown={(e) => {
                                const currentVal = tatamiObservations[studentId]?.[activeTechnique.id] || '';
                                handleBulletKeyDown(e, currentVal, (formatted) => {
                                  handleSetObservation(studentId, activeTechnique.id, formatted);
                                });
                              }}
                              placeholder="• Escribir observaciones..."
                              rows={2}
                              className="w-full text-xs p-2 rounded-xl border border-gray-200 bg-white focus:bg-white focus:border-[#2D2E83] focus:ring-2 focus:ring-[#2D2E83]/20 outline-hidden resize-none transition-all placeholder:text-gray-400 font-medium leading-relaxed shadow-2xs"
                            />
                          </td>

                          {/* Promedio de la Técnica Activa */}
                          <td className="py-3.5 px-3 text-center align-middle">
                            {techAvg !== null ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-black font-mono bg-amber-50 text-amber-900 border border-amber-300 shadow-2xs">
                                <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                                {techAvg}
                              </span>
                            ) : (
                              <span className="text-[11px] font-bold text-gray-400">—</span>
                            )}
                          </td>

                          {/* Examen Total Acumulado */}
                          <td className="py-3.5 px-3 text-center align-middle">
                            {overall.pct > 0 ? (
                              <div className="inline-flex flex-col items-center gap-0.5">
                                <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-black font-mono border ${
                                  overall.isPassed
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                    : 'bg-rose-50 text-rose-800 border-rose-300'
                                }`}>
                                  {overall.pct}% {overall.isPassed ? '✓ Aprobado' : '✗ Reprobado'}
                                </span>
                                {overall.minPassing && (
                                  <span className="text-[8.5px] font-sans text-gray-500">
                                    mín. {overall.minPassing}%
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="text-gray-400 font-mono text-xs">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Barra Inferior de Navegación y Finalización */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-gray-200/90 shadow-xs">
            <div className="flex items-center gap-2 text-xs font-bold text-gray-600">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>Técnica evaluada: <strong>{activeTechnique.name}</strong> ({activeTechniqueIndex + 1} de {examTechniques.length})</span>
            </div>

            <div className="flex items-center gap-2 flex-wrap justify-end">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('closure');
                  handleOpenConsolidation();
                }}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border border-slate-200"
              >
                <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                <span>Ir al Cierre de Examen</span>
              </button>

              <button
                type="button"
                disabled={isSavingScores}
                onClick={handleSaveTatamiScores}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-black transition-all shadow-md shadow-emerald-600/20 flex items-center gap-2 cursor-pointer active:scale-95"
              >
                {isSavingScores ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Guardando en BD...</span>
                  </>
                ) : (
                  <>
                    <Database className="w-4 h-4" />
                    <span>Guardar Notas ({activeEvaluatorName.split(' ')[0]})</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={activeTechniqueIndex === examTechniques.length - 1}
                onClick={() => setActiveTechniqueIndex(prev => Math.min(examTechniques.length - 1, prev + 1))}
                className="px-5 py-2.5 bg-[#2D2E83] hover:bg-[#232468] disabled:opacity-40 text-white rounded-xl text-xs font-black transition-all shadow-md shadow-[#2D2E83]/20 flex items-center gap-1.5 cursor-pointer"
              >
                <span>Siguiente Técnica</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: CIERRE DE EXAMEN, CONDENSACIÓN Y CERTIFICADOS OFICIALES (ETAPA 5) */}
      {/* ========================================================================= */}
      {activeTab === 'closure' && (
        <div className="space-y-6">
          {/* Banner Explicativo de la Etapa 5 */}
          <div className="bg-linear-to-r from-emerald-900 via-teal-900 to-slate-900 rounded-3xl p-6 text-white shadow-xl border border-emerald-500/30">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500 text-white shadow-xs">
                    Etapa 5 • Cierre Oficial
                  </span>
                  <span className="text-xs text-emerald-200 font-bold">
                    ISKF Costa Rica • Post-Tatami
                  </span>
                </div>
                <h2 className="text-xl md:text-2xl font-black tracking-tight">
                  Condensación del Tribunal y Emisión de Certificados
                </h2>
                <p className="text-xs md:text-sm text-emerald-100/90 max-w-2xl leading-relaxed">
                  Esta fase se realiza <strong>únicamente cuando TODOS los karatecas han terminado</strong> de examinarse en tatami. 
                  El sistema promedia las notas de los evaluadores, la IA analiza exclusivamente las notas del campo <em>Observaciones</em> para encontrar puntos comunes en viñetas (<code className="bg-black/30 px-1 py-0.5 rounded text-amber-300 font-mono">*</code>), y se generan los Certificados Oficiales en PDF.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={handleOpenConsolidation}
                  disabled={isLoadingConsolidation}
                  className="px-4 py-2.5 bg-white/10 hover:bg-white/20 text-white border border-white/20 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isLoadingConsolidation ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
                  <span>Refrescar Notas de Tatami</span>
                </button>

                {isAdmin && (
                  <button
                    type="button"
                    onClick={handleGenerateAllAISyntheses}
                    disabled={isSynthesizingAll || isLoadingConsolidation}
                    className="px-5 py-2.5 bg-linear-to-r from-amber-400 to-yellow-400 hover:from-amber-300 hover:to-yellow-300 text-amber-950 font-black rounded-xl text-xs transition-all shadow-lg shadow-amber-400/20 flex items-center justify-center gap-2 cursor-pointer active:scale-95 border border-amber-300"
                    title="Solo Administrador • Sintetiza con Gemini IA solo los aspirantes con notas o estrellas nuevas"
                  >
                    {isSynthesizingAll ? <Loader2 className="w-4 h-4 animate-spin text-amber-950" /> : <Bot className="w-4 h-4" />}
                    <span>Resumir Observaciones con IA (Todos)</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Listado de Aspirantes y Generación de Certificados */}
          {isLoadingConsolidation ? (
            <div className="py-20 text-center bg-white rounded-3xl border border-gray-200">
              <Loader2 className="w-8 h-8 text-emerald-600 animate-spin mx-auto mb-2" />
              <p className="text-xs text-gray-500 font-bold">Condensando evaluaciones del tribunal...</p>
            </div>
          ) : Object.keys(consolidationDataByStudent).length === 0 ? (
            <div className="py-16 text-center bg-white rounded-3xl border border-dashed border-gray-300 p-8">
              <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto mb-3">
                <FileCheck className="w-7 h-7" />
              </div>
              <h3 className="text-sm font-bold text-gray-800">No hay evaluaciones registradas aún</h3>
              <p className="text-xs text-gray-500 max-w-md mx-auto mt-1 mb-4">
                Primero deben calificarse a los aspirantes en tatami. Una vez evaluados, aquí aparecerán sus promedios consolidados y certificados.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('tatami')}
                className="px-5 py-2.5 bg-[#BE1622] text-white rounded-xl text-xs font-bold transition-all shadow-md inline-flex items-center gap-2 cursor-pointer"
              >
                <span>Ir a la Mesa de Tatami</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {Object.values(consolidationDataByStudent).map((item) => {
                const sId = item.student._id || item.student.id;
                const isSynthesizing = aiSynthesizingId === sId;
                const isSaving = isSavingConsolidationId === sId;
                const belt = getBeltBadge(item.student.currentRank);

                return (
                  <div
                    key={sId}
                    className="p-6 rounded-3xl bg-white border border-gray-200/90 shadow-sm hover:border-emerald-300 transition-all flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6"
                  >
                    {/* Datos del Karateca y Notas del Tribunal */}
                    <div className="flex-1 space-y-3">
                      <div className="flex items-center gap-3">
                        <div className="w-11 h-11 rounded-2xl bg-[#2D2E83] text-white font-black text-sm flex items-center justify-center shadow-xs">
                          {item.student.name.substring(0, 2).toUpperCase()}
                        </div>
                        <div>
                          <h3 className="text-base font-black text-gray-900 leading-snug">{item.student.name}</h3>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${belt.bg}`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${belt.dot}`} />
                              <span>{item.student.currentRank}</span>
                            </span>
                            <span className="text-xs text-gray-400">→</span>
                            <span className="text-xs font-black text-[#2D2E83]">
                              {activeSyllabus?.targetRank || 'Pase de Grado'}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Desglose Completo de Notas por Sensei y Promedios Finales con Tabs */}
                      <StudentEvaluationBreakdown
                        item={item}
                        examTechniques={examTechniques}
                        onGenerateAI={isAdmin ? () => handleGenerateStudentAISynthesis(sId) : null}
                        isSynthesizing={isSynthesizing}
                      />
                    </div>

                    {/* Acciones de Cierre y Emisión */}
                    <div className="flex flex-col sm:flex-row lg:flex-col gap-2 shrink-0 w-full sm:w-auto">
                      <button
                        type="button"
                        onClick={() => handleDownloadCertificate(item)}
                        className="px-5 py-2.5 bg-[#BE1622] hover:bg-[#9E121C] text-white rounded-xl text-xs font-black transition-all shadow-md shadow-red-600/20 flex items-center justify-center gap-2 cursor-pointer active:scale-95"
                      >
                        <Award className="w-4 h-4" />
                        <span>Descargar Certificado (PDF)</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSaveStudentConsolidatedVerdict(sId)}
                        disabled={isSaving}
                        className="px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-[#2D2E83] rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border border-indigo-200"
                      >
                        {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                        <span>{item.isSaved ? 'Dictamen Guardado en BD' : 'Oficializar en BD'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}


      {/* ========================================================================= */}
      {/* MODAL: ASPECTOS A CONSIDERAR DEL KARATECA */}
      {/* ========================================================================= */}
      {selectedStudentForAspects && (
        <div className="fixed inset-0 z-[1050] flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl border border-amber-300 shadow-2xl max-w-md w-full p-5 space-y-4 animate-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-amber-50 text-amber-600 border border-amber-200 flex items-center justify-center shadow-xs">
                  <AlertTriangle className="w-5 h-5 animate-pulse" />
                </div>
                <div>
                  <h4 className="text-sm font-black text-gray-900">Aspectos a Considerar</h4>
                  <p className="text-xs text-amber-800 font-bold">{selectedStudentForAspects.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudentForAspects(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-2 custom-scrollbar">
              {/* Condición Especial */}
              {(selectedStudentForAspects.hasSpecialCondition || selectedStudentForAspects.specialCondition) && (
                <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-300 space-y-1.5">
                  <div className="text-[11px] font-black uppercase tracking-wider text-amber-900 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>Condición Especial / Adaptación</span>
                  </div>
                  <div className="text-xs text-amber-950 whitespace-pre-line leading-relaxed font-medium">
                    {selectedStudentForAspects.specialCondition || '• Condición especial en observación.'}
                  </div>
                </div>
              )}

              {/* Aspectos Positivos */}
              {selectedStudentForAspects.positiveAspects && (
                <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-300 space-y-1.5">
                  <div className="text-[11px] font-black uppercase tracking-wider text-emerald-900 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>Aspectos Positivos / Fortalezas</span>
                  </div>
                  <div className="text-xs text-emerald-950 whitespace-pre-line leading-relaxed font-medium">
                    {selectedStudentForAspects.positiveAspects}
                  </div>
                </div>
              )}

              {/* Notas del Dojo */}
              {selectedStudentForAspects.notes && (
                <div className="p-3.5 rounded-2xl bg-gray-50 border border-gray-200 space-y-1.5">
                  <div className="text-[11px] font-black uppercase tracking-wider text-gray-700 flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-gray-500 shrink-0" />
                    <span>Observaciones del Dojo</span>
                  </div>
                  <div className="text-xs text-gray-800 whitespace-pre-line leading-relaxed font-medium">
                    {selectedStudentForAspects.notes}
                  </div>
                </div>
              )}

              {!selectedStudentForAspects.specialCondition && !selectedStudentForAspects.positiveAspects && !selectedStudentForAspects.notes && (
                <div className="py-6 text-center text-xs text-gray-500">
                  No hay aspectos especiales registrados para este atleta.
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-gray-100 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedStudentForAspects(null)}
                className="px-5 py-2 rounded-xl bg-gray-900 hover:bg-gray-800 text-xs font-bold text-white transition-colors cursor-pointer"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: REGISTRAR / EDITAR ESTUDIANTE */}
      {/* ========================================================================= */}
      {isStudentModalOpen && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150 overflow-y-auto">
          <div className="bg-white rounded-3xl shadow-2xl border border-gray-200/90 w-full max-w-lg max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2.5rem)] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 my-auto">
            {/* Cabecera del Modal */}
            <div className="shrink-0 px-5 sm:px-6 py-3.5 sm:py-4 bg-linear-to-r from-blue-50/80 via-white to-gray-50/80 border-b border-gray-200/80 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-[#2D2E83] text-white flex items-center justify-center shadow-sm shrink-0">
                  <UserCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-black text-gray-900 tracking-tight">
                    {studentModalMode === 'create' ? 'Inscribir Nuevo Karateca' : 'Editar Datos del Karateca'}
                  </h3>
                  <p className="text-xs text-gray-600 font-medium">
                    Dojo: <strong className="text-[#2D2E83]">{selectedDojo?.name}</strong>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsStudentModalOpen(false)}
                className="p-1.5 sm:p-2 rounded-xl text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Formulario con Scroll Interno */}
            <form onSubmit={handleSaveStudent} className="p-5 sm:p-6 space-y-4 flex-1 overflow-y-auto min-h-0 custom-scrollbar">
              {/* Foto del Estudiante */}
              <div className="flex flex-col sm:flex-row items-center gap-4 p-4 rounded-2xl bg-gray-50 border border-gray-200">
                <div className="relative group shrink-0">
                  <div className="w-20 h-20 rounded-2xl overflow-hidden border-2 border-[#2D2E83]/20 bg-white shadow-inner flex items-center justify-center">
                    {studentPhoto ? (
                      <img 
                        src={studentPhoto} 
                        alt="Foto del estudiante" 
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center justify-center text-gray-400">
                        <Users className="w-7 h-7 opacity-40" />
                        <span className="text-[10px] font-bold mt-1 text-gray-400">Sin foto</span>
                      </div>
                    )}
                  </div>
                  {studentPhoto && (
                    <button
                      type="button"
                      onClick={() => setStudentPhoto('')}
                      className="absolute -top-1.5 -right-1.5 p-1 rounded-full bg-red-500 text-white hover:bg-red-600 transition-colors shadow-xs cursor-pointer"
                      title="Eliminar foto"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <div className="space-y-1.5 text-center sm:text-left flex-1">
                  <label className="text-xs font-black uppercase tracking-wider text-gray-700 block">
                    Fotografía del Estudiante (Opcional)
                  </label>
                  <p className="text-[11px] text-gray-500 font-medium">
                    Formato JPG o PNG, máx. 2MB. Visible en el padrón técnico y actas de examen.
                  </p>
                  <div>
                    <input
                      ref={photoInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleStudentPhotoUpload}
                      className="hidden"
                      id="student-photo-upload"
                    />
                    <label
                      htmlFor="student-photo-upload"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-white text-[#2D2E83] border border-[#2D2E83]/30 hover:bg-[#2D2E83]/5 transition-all cursor-pointer shadow-2xs"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      {studentPhoto ? 'Cambiar Fotografía' : 'Subir Fotografía'}
                    </label>
                  </div>
                </div>
              </div>
              {/* Nombre Completo */}
              <div className="space-y-1.5">
                <label className="text-xs font-black uppercase tracking-wider text-gray-700">
                  Nombre Completo del Estudiante *
                </label>
                <input
                  type="text"
                  required
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  placeholder="Ej: Daniel Morales Alvarado"
                  className="w-full px-4 py-2.5 bg-gray-50 border border-gray-300 focus:border-[#2D2E83] focus:bg-white rounded-xl text-sm font-semibold text-gray-900 transition-all placeholder:text-gray-400"
                />
              </div>

              {/* Fecha de Nacimiento & Edad en Vivo */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-black uppercase tracking-wider text-gray-700 flex items-center justify-between">
                    <span
                      onClick={handleOpenDatePicker}
                      className="flex items-center gap-1.5 cursor-pointer hover:text-[#2D2E83] transition-colors"
                      title="Abrir selector de fecha"
                    >
                      <Calendar className="w-3.5 h-3.5 text-[#2D2E83]" />
                      Nacimiento (Date Picker) (Opcional)
                    </span>
                  </label>
                  <div className="relative flex items-center">
                    <input
                      ref={birthDatePickerRef}
                      type="date"
                      value={toIsoDate(studentBirthDate)}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) {
                          setStudentBirthDate('');
                          return;
                        }
                        const parts = val.split('-');
                        if (parts.length === 3) {
                          setStudentBirthDate(`${parts[2]}/${parts[1]}/${parts[0]}`);
                        }
                      }}
                      onClick={(e) => {
                        if (typeof e.target.showPicker === 'function') {
                          try { e.target.showPicker(); } catch { /* ignore */ }
                        }
                      }}
                      className="w-full px-4 py-2.5 bg-gray-50 border border-gray-300 focus:border-[#2D2E83] focus:bg-white rounded-xl text-xs sm:text-sm font-semibold text-gray-900 transition-all cursor-pointer shadow-2xs"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-black uppercase tracking-wider text-gray-700">
                    Edad Calculada
                  </label>
                  <div className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between border transition-all ${
                    modalCalculatedAge !== null
                      ? 'bg-blue-50/80 border-blue-200 text-[#2D2E83]'
                      : 'bg-gray-100/90 border-gray-200 text-gray-500'
                  }`}>
                    <span>Años cumplidos:</span>
                    <span className="font-mono text-sm font-black">
                      {modalCalculatedAge !== null ? `${modalCalculatedAge} años` : '—'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Selector de Kyu / Grado */}
              <div className="space-y-1.5">
                <label className="text-xs font-black uppercase tracking-wider text-gray-700">
                  Cinturón / Grado Actual (Kyu) *
                </label>
                <div className="relative">
                  <select
                    value={studentRank}
                    onChange={(e) => setStudentRank(e.target.value)}
                    className="w-full pl-4 pr-10 py-2.5 bg-gray-50 border border-gray-300 focus:border-[#2D2E83] focus:bg-white rounded-xl text-xs md:text-sm font-bold text-gray-900 transition-all cursor-pointer appearance-none"
                  >
                    {KYU_OPTIONS.map((kyu) => (
                      <option key={kyu} value={kyu}>{kyu}</option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 pointer-events-none" />
                </div>
              </div>

              {/* Aspectos Positivos Desglosados en Viñetas Automáticas */}
              <div className="space-y-1.5">
                <label className="text-xs font-black uppercase tracking-wider text-gray-700 block">
                  Aspectos Positivos
                </label>
                <textarea
                  rows={3}
                  value={studentPositiveAspects}
                  onChange={(e) => handleBulletInputChange(e, studentPositiveAspects, setStudentPositiveAspects)}
                  onKeyDown={(e) => handleBulletKeyDown(e, studentPositiveAspects, setStudentPositiveAspects)}
                  placeholder="• Escriba las fortalezas o aspectos positivos del karateca..."
                  className="w-full px-3.5 py-2.5 bg-gray-50 border border-gray-300 focus:border-[#2D2E83] focus:bg-white rounded-xl text-xs md:text-sm font-medium text-gray-900 transition-all placeholder:text-gray-400 outline-hidden leading-relaxed resize-y"
                />
                <p className="text-[11px] text-gray-500">
                  Al escribir se inicia automáticamente con viñeta. Presiona <strong>Enter</strong> para crear una nueva línea con viñeta.
                </p>
              </div>

              {/* Toggle Condición Especial */}
              <div className="space-y-2 pt-1 border-t border-gray-100">
                <div className="flex items-center justify-between">
                  <label htmlFor="toggleSpecialExam" className="text-xs font-black uppercase tracking-wider text-gray-700 cursor-pointer">
                    ¿Tiene Condición Especial?
                  </label>
                  <button
                    type="button"
                    id="toggleSpecialExam"
                    role="switch"
                    aria-checked={studentHasSpecialCondition}
                    onClick={() => {
                      setStudentHasSpecialCondition(prev => !prev);
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                      studentHasSpecialCondition ? 'bg-amber-600' : 'bg-gray-300'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                        studentHasSpecialCondition ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {studentHasSpecialCondition && (
                  <div className="space-y-1.5 animate-in fade-in duration-150">
                    <textarea
                      rows={2}
                      value={studentSpecialCondition}
                      onChange={(e) => handleBulletInputChange(e, studentSpecialCondition, setStudentSpecialCondition)}
                      onKeyDown={(e) => handleBulletKeyDown(e, studentSpecialCondition, setStudentSpecialCondition)}
                      placeholder="• Indique la condición física, médica o adaptación especial..."
                      className="w-full px-4 py-2 bg-amber-50/50 border border-amber-300 focus:border-[#2D2E83] focus:bg-white rounded-xl text-xs font-medium text-gray-900 outline-hidden leading-relaxed resize-y"
                    />
                    <p className="text-[11px] text-gray-500">
                      Al escribir se inicia automáticamente con viñeta. Presiona <strong>Enter</strong> para crear una nueva línea con viñeta.
                    </p>
                  </div>
                )}
              </div>

              {/* Botones de Acción */}
              <div className="sticky -bottom-5 sm:-bottom-6 -mx-5 sm:-mx-6 px-5 sm:px-6 py-3.5 bg-white/95 backdrop-blur-md border-t border-gray-200/90 flex items-center justify-end gap-3 z-10 shadow-xs mt-4">
                <button
                  type="button"
                  onClick={() => setIsStudentModalOpen(false)}
                  disabled={isSavingStudent}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-gray-700 bg-gray-100 hover:bg-gray-200 transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSavingStudent}
                  className="px-5 sm:px-6 py-2.5 rounded-xl text-xs font-black text-white bg-[#2D2E83] hover:bg-[#232468] transition-all shadow-md shadow-[#2D2E83]/20 flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSavingStudent ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Guardando en Base de Datos...
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      {studentModalMode === 'create' ? 'Registrar Estudiante' : 'Guardar Cambios'}
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: INFORME Y DESGLOSE COMPLETO DE EVALUACIÓN TÉCNICA (MONGODB) */}
      {/* ========================================================================= */}
      {selectedStudentReport && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150 overflow-y-auto">
          <div className="bg-white rounded-3xl shadow-2xl border border-gray-200/90 w-full max-w-2xl max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2.5rem)] overflow-hidden flex flex-col my-auto animate-in zoom-in-95 duration-200">
            {/* Cabecera del Informe Fija */}
            <div className="shrink-0 px-5 sm:px-6 py-3.5 sm:py-4 bg-linear-to-r from-blue-900 via-[#2D2E83] to-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-white/10 backdrop-blur-md text-amber-300 flex items-center justify-center border border-white/20 shrink-0">
                  <Award className="w-5 h-5 sm:w-6 sm:h-6" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-black tracking-tight text-white flex items-center gap-2">
                    {selectedStudentReport.studentName}
                  </h3>
                  <p className="text-xs text-blue-200 font-medium">
                    {selectedStudentReport.syllabusName || 'Temario Oficial ISKF'} • {selectedStudentReport.targetRank}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className={`px-2.5 sm:px-3 py-1 rounded-xl text-xs font-black font-mono border ${
                  selectedStudentReport.isPassed
                    ? 'bg-emerald-500 text-white border-emerald-400'
                    : 'bg-amber-400 text-amber-950 border-amber-300'
                }`}>
                  {selectedStudentReport.percentage}% {selectedStudentReport.isPassed ? '✓ APROBADO' : 'EN EVALUACIÓN'}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedStudentReport(null)}
                  className="p-1.5 sm:p-2 rounded-xl text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Metadatos de la evaluación */}
            <div className="shrink-0 px-5 sm:px-6 py-2.5 bg-gray-50 border-b border-gray-200 flex items-center justify-between text-xs text-gray-600 flex-wrap gap-2">
              <div>
                <span>Evaluador: </span>
                <strong className="text-gray-900 font-bold">{selectedStudentReport.evaluatorName || 'Comisión Técnica'}</strong>
              </div>
              <div>
                <span>Registrado en BD: </span>
                <strong className="text-gray-900 font-bold">
                  {selectedStudentReport.evaluatedAt ? formatDateTimeDDMMAAAA(selectedStudentReport.evaluatedAt) : 'Hoy'}
                </strong>
              </div>
            </div>

            {/* Desglose por Técnica y Aspecto */}
            <div className="p-6 overflow-y-auto space-y-4 flex-1 custom-scrollbar">
              <h4 className="text-xs font-black uppercase tracking-wider text-gray-500">
                Puntuación Detallada por Técnica y Criterio Evaluado (1 a 5 Estrellas)
              </h4>

              <div className="space-y-3">
                {examTechniques.map((tech) => {
                  const techScores = selectedStudentReport.scores?.[tech.id] || {};
                  const average = selectedStudentReport.techniqueAverages?.[tech.id];

                  return (
                    <div key={tech.id} className="p-4 rounded-2xl bg-gray-50/70 border border-gray-200/90 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="text-xs font-black text-gray-900 block">{tech.name}</span>
                          <span className="text-[11px] text-gray-500 font-medium">{tech.phaseLabel}</span>
                        </div>
                        {average ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-black font-mono bg-amber-50 text-amber-900 border border-amber-300">
                            <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                            {average}★
                          </span>
                        ) : (
                          <span className="text-xs text-gray-400 font-medium italic">Sin calificar</span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-gray-200/60">
                        {tech.rubrics.map((rub) => {
                          const starVal = techScores[rub.id] || 0;
                          return (
                            <div key={rub.id} className="flex items-center justify-between bg-white px-3 py-2 rounded-xl border border-gray-200/80 text-xs">
                              <span className="font-bold text-gray-700 truncate pr-2">{rub.label}</span>
                              <div className="flex items-center gap-2 shrink-0">
                                <div className="flex flex-col gap-0.5">
                                  {/* Fila 1: 1 a 5 */}
                                  <div className="flex items-center gap-0.5">
                                    {[1, 2, 3, 4, 5].map((s) => {
                                      const isFilled = starVal >= s;
                                      const isHalf = !isFilled && (starVal >= s - 0.5);
                                      return isHalf ? (
                                        <span key={s} className="relative inline-flex items-center justify-center">
                                          <Star className="w-3 h-3 text-gray-200" />
                                          <StarHalf className="w-3 h-3 absolute inset-0 fill-amber-400 text-amber-500" />
                                        </span>
                                      ) : (
                                        <Star
                                          key={s}
                                          className={`w-3 h-3 ${isFilled ? 'fill-amber-400 text-amber-500' : 'text-gray-200'}`}
                                        />
                                      );
                                    })}
                                  </div>
                                  {/* Fila 2: 6 a 10 */}
                                  <div className="flex items-center gap-0.5">
                                    {[6, 7, 8, 9, 10].map((s) => {
                                      const isFilled = starVal >= s;
                                      const isHalf = !isFilled && (starVal >= s - 0.5);
                                      return isHalf ? (
                                        <span key={s} className="relative inline-flex items-center justify-center">
                                          <Star className="w-3 h-3 text-gray-200" />
                                          <StarHalf className="w-3 h-3 absolute inset-0 fill-amber-400 text-amber-500" />
                                        </span>
                                      ) : (
                                        <Star
                                          key={s}
                                          className={`w-3 h-3 ${isFilled ? 'fill-amber-400 text-amber-500' : 'text-gray-200'}`}
                                        />
                                      );
                                    })}
                                  </div>
                                </div>
                                <span className="font-mono font-black text-amber-800 text-xs min-w-7 text-right">
                                  {starVal > 0 ? `${starVal}/10` : '—'}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Observaciones registradas para la técnica en el informe */}
                      {selectedStudentReport.observations?.[tech.id] && (
                        <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200/90 text-xs">
                          <span className="font-bold text-amber-950 flex items-center gap-1.5 mb-1">
                            <MessageSquare className="w-3.5 h-3.5 text-amber-700" /> Observaciones de la técnica:
                          </span>
                          <p className="text-gray-800 italic font-medium leading-relaxed">
                            {selectedStudentReport.observations[tech.id]}
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {/* Dictamen Oficial Consolidado del Tribunal con IA si existe */}
              {consolidatedVerdictsByStudent[selectedStudentReport.studentId]?.aiConsolidatedSummary && (
                <div className="p-4 rounded-2xl bg-linear-to-r from-indigo-50/90 via-purple-50/80 to-blue-50/90 border border-indigo-200/90 space-y-2 shadow-2xs">
                  <div className="flex items-center gap-1.5 text-xs font-black text-[#2D2E83] uppercase tracking-wider">
                    <Sparkles className="w-3.5 h-3.5 text-amber-500 fill-amber-400" />
                    <span>Dictamen Oficial Consolidado del Tribunal (IA):</span>
                  </div>
                  <div className="text-xs text-gray-800 font-medium leading-relaxed whitespace-pre-line bg-white/80 p-3 rounded-xl border border-indigo-100">
                    {consolidatedVerdictsByStudent[selectedStudentReport.studentId].aiConsolidatedSummary}
                  </div>
                  <div className="text-[10px] text-gray-500 font-bold pt-1.5 border-t border-indigo-100 flex items-center justify-between">
                    <span>Oficializado por: {consolidatedVerdictsByStudent[selectedStudentReport.studentId].consolidatedBy || 'Comisión Técnica'}</span>
                    <span>Promedio Tribunal: {consolidatedVerdictsByStudent[selectedStudentReport.studentId].overallPercentage}%</span>
                  </div>
                </div>
              )}
            </div>

            {/* Pie del Modal Fijo */}
            <div className="shrink-0 px-5 sm:px-6 py-3.5 bg-gray-50 border-t border-gray-200 flex items-center justify-between">
              <span className="text-xs text-gray-500 font-medium">
                ISKF Costa Rica • Sistema Oficial de Examinaciones
              </span>
              <button
                type="button"
                onClick={() => setSelectedStudentReport(null)}
                className="px-5 py-2 rounded-xl text-xs font-black bg-[#2D2E83] hover:bg-[#232468] text-white transition-colors cursor-pointer"
              >
                Cerrar Informe
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 1: MESA DE CONSOLIDACIÓN Y DICTAMEN FINAL DEL TRIBUNAL (CON IA) */}
      {/* ========================================================================= */}
      {isConsolidationModalOpen && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150 overflow-y-auto">
          <div className="bg-white rounded-3xl shadow-2xl border border-gray-200/90 w-full max-w-4xl max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2.5rem)] overflow-hidden flex flex-col my-auto animate-in zoom-in-95 duration-200">
            {/* Cabecera del Modal Fija */}
            <div className="shrink-0 px-5 sm:px-6 py-3.5 sm:py-4 bg-linear-to-r from-blue-900 via-[#2D2E83] to-slate-900 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-amber-400 text-amber-950 flex items-center justify-center font-black shadow-md border border-amber-300">
                  <Sparkles className="w-6 h-6 fill-amber-950 text-amber-950" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-black tracking-tight text-white flex items-center gap-2">
                    Exponer Evaluación • Dictamen del Tribunal (IA)
                  </h3>
                  <p className="text-xs text-blue-200 font-medium">
                    {selectedDojo?.name} • {activeSyllabus?.targetRank || activeSyllabus?.name} • {candidateStudents.length} aspirantes convocados
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 self-end sm:self-auto">
                {isAdmin && (
                  <button
                    type="button"
                    disabled={isSynthesizingAll || isLoadingConsolidation}
                    onClick={handleGenerateAllAISyntheses}
                    className="px-3.5 py-2 rounded-xl text-xs font-black bg-amber-400 hover:bg-amber-300 text-amber-950 transition-all flex items-center gap-1.5 shadow-md shadow-amber-400/20 cursor-pointer disabled:opacity-50"
                    title="Solo Administrador • Generar resumen con Gemini IA (omite los que no tienen cambios nuevos)"
                  >
                    {isSynthesizingAll ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Resumiendo Todos...</span>
                      </>
                    ) : (
                      <>
                        <Bot className="w-3.5 h-3.5" />
                        <span>Resumir Todo con IA</span>
                      </>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setIsConsolidationModalOpen(false)}
                  className="p-2 rounded-xl text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Sub-barra informativa */}
            <div className="px-6 py-2.5 bg-amber-50/80 border-b border-amber-200 text-amber-950 text-xs font-medium flex items-center justify-between flex-wrap gap-2">
              <span className="flex items-center gap-1.5">
                <span>🥋</span>
                <strong>Tribunal Convocado:</strong> {tribunalSenseis.map(s => s.name).join(' • ')}
              </span>
              <span className="text-[11px] text-amber-900 font-bold">
                Las notas se promedian automáticamente y las observaciones se unifican por IA.
              </span>
            </div>

            {/* Cuerpo del Modal */}
            <div className="p-4 sm:p-6 overflow-y-auto space-y-4 flex-1 bg-gray-50/40 custom-scrollbar">
              {isLoadingConsolidation ? (
                <div className="py-20 text-center space-y-3">
                  <Loader2 className="w-8 h-8 animate-spin text-[#2D2E83] mx-auto" />
                  <p className="text-xs font-bold text-gray-600">
                    Recopilando evaluaciones de los Senseis y calculando promedios...
                  </p>
                </div>
              ) : candidateStudents.length === 0 ? (
                <div className="py-16 text-center space-y-2">
                  <Users className="w-10 h-10 text-gray-300 mx-auto" />
                  <p className="text-xs font-bold text-gray-500">
                    No hay estudiantes candidatos convocados a examen en este momento.
                  </p>
                </div>
              ) : (
                candidateStudents.map(student => {
                  const studentId = student._id || student.id;
                  const item = consolidationDataByStudent[studentId] || {
                    evaluations: [],
                    evaluatorCount: 0,
                    averagePercentage: 0,
                    isPassed: false,
                    rawObservations: {},
                    aiSummary: '',
                    isSaved: false
                  };

                  const badge = getBeltBadge(student.currentRank);
                  const isExpanded = expandedObservationsStudentId === studentId;
                  const totalRawNotes = Object.values(item.rawObservations || {}).reduce((acc, curr) => acc + (curr?.length || 0), 0);

                  return (
                    <div
                      key={studentId}
                      className="bg-white rounded-2xl border border-gray-200 p-4 sm:p-5 shadow-xs space-y-4 transition-all"
                    >
                      {/* Cabecera del Aspirante */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-gray-100">
                        <div className="flex items-center gap-3">
                          {student.photo ? (
                            <img
                              src={student.photo}
                              alt={student.name}
                              className="w-12 h-12 rounded-xl object-cover border border-gray-200 shadow-2xs"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-xl bg-[#2D2E83]/10 text-[#2D2E83] font-black text-base flex items-center justify-center border border-[#2D2E83]/20 shadow-2xs">
                              {student.name.charAt(0).toUpperCase()}
                            </div>
                          )}
                          <div>
                            <h4 className="text-sm sm:text-base font-black text-gray-900 leading-tight">
                              {student.name}
                            </h4>
                            <div className="flex items-center gap-2 mt-1">
                              <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${badge.bg}`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
                                <span>{student.currentRank}</span>
                              </span>
                              <span className="text-[11px] font-bold text-gray-400">➜</span>
                              <span className="text-[11px] font-black text-[#2D2E83] bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">
                                Opta a: {activeSyllabus?.targetRank || student.currentRank}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Promedio General del Tribunal */}
                        <div className="flex items-center gap-2 self-start sm:self-auto">
                          {(() => {
                            const stTarget = student.targetRank || student.currentRank || activeSyllabus?.targetRank;
                            const stMin = getMinPassingScore(stTarget, gradeConfig);
                            const isPassing = item.averagePercentage >= stMin;
                            return (
                              <div className={`px-3.5 py-1.5 rounded-xl text-xs font-black font-mono border flex items-center gap-1.5 shadow-2xs ${
                                item.averagePercentage > 0
                                  ? isPassing
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                    : 'bg-rose-50 text-rose-800 border-rose-300'
                                  : 'bg-gray-100 text-gray-500 border-gray-200'
                              }`}>
                                <span className="text-sm">{item.averagePercentage}%</span>
                                <span>{item.averagePercentage > 0 ? (isPassing ? `✓ APROBADO (≥${stMin}%)` : `✗ REPROBADO (<${stMin}%)`) : 'PENDIENTE'}</span>
                              </div>
                            );
                          })()}
                        </div>
                      </div>

                      {/* Desglose de Evaluadores que Calificaron */}
                      <div className="space-y-1.5">
                        <span className="text-[10px] font-black uppercase tracking-wider text-gray-400 block">
                          Senseis que Evaluaron ({item.evaluations.length} de {tribunalSenseis.length} convocados):
                        </span>
                        <div className="flex items-center gap-2 flex-wrap">
                          {tribunalSenseis.map((sensei) => {
                            const evalMatch = item.evaluations.find(e => e.evaluatorEmail?.toLowerCase() === sensei.email?.toLowerCase());
                            return (
                              <div
                                key={sensei.email}
                                className={`px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all ${
                                  evalMatch
                                    ? 'bg-blue-50 text-[#2D2E83] border-blue-200 shadow-2xs'
                                    : 'bg-gray-50 text-gray-400 border-gray-200 border-dashed'
                                }`}
                              >
                                <span>🥋 {sensei.name}:</span>
                                {evalMatch ? (
                                  <span className="font-mono font-black text-amber-700 bg-white px-1.5 py-0.5 rounded-md border border-amber-200">
                                    {evalMatch.percentage}%
                                  </span>
                                ) : (
                                  <span className="text-[10px] italic">Sin notas</span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Acordeón de Observaciones por Técnica */}
                      {totalRawNotes > 0 && (
                        <div className="space-y-2">
                          <button
                            type="button"
                            onClick={() => setExpandedObservationsStudentId(isExpanded ? null : studentId)}
                            className="text-xs font-bold text-gray-600 hover:text-[#2D2E83] flex items-center gap-1 cursor-pointer"
                          >
                            <span>📝 Observaciones de los Senseis por técnica ({totalRawNotes} notas)</span>
                            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                          </button>

                          {isExpanded && (
                            <div className="p-3 bg-gray-50 rounded-xl border border-gray-200 space-y-2 text-xs">
                              {Object.entries(item.rawObservations || {}).map(([techId, notes]) => {
                                let techName = techId;
                                if (techId === 'fase_kihon') techName = '🥋 Observaciones de Kihon';
                                else if (techId === 'fase_kata') techName = '🥋 Observaciones de Kata';
                                else if (techId === 'fase_kumite') techName = '🥋 Observaciones de Kumite';
                                else if (techId === 'fase_aspectos') techName = '🥋 Observaciones de Aspectos';
                                else {
                                  const techObj = examTechniques.find(t => t.id === techId);
                                  techName = techObj?.name || techId;
                                }
                                return (
                                  <div key={techId} className="space-y-1 pb-1 border-b border-gray-200/60 last:border-none">
                                    <strong className="text-gray-900 font-bold block">{techName}:</strong>
                                    <div className="space-y-0.5 pl-2">
                                      {notes.map((n, nIdx) => (
                                        <p key={nIdx} className="text-gray-600 italic">
                                          &bull; <strong className="text-gray-800 not-italic">{n.evaluatorName}:</strong> &ldquo;{n.observation}&rdquo;
                                        </p>
                                      ))}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Caja del Dictamen Final con IA */}
                      <div className="p-4 rounded-2xl bg-linear-to-r from-indigo-50/80 via-purple-50/70 to-blue-50/80 border border-indigo-200/80 space-y-2.5">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <div className="flex items-center gap-2">
                            <Sparkles className="w-4 h-4 text-amber-500 fill-amber-400" />
                            <span className="text-xs font-black text-[#2D2E83] uppercase tracking-wider">
                              Dictamen Técnico Unificado (IA ISKF)
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            {isAdmin && (
                              <button
                                type="button"
                                disabled={aiSynthesizingId === studentId}
                                onClick={() => handleGenerateStudentAISynthesis(studentId)}
                                className="px-3 py-1 rounded-lg text-xs font-bold bg-white text-[#2D2E83] hover:bg-indigo-50 border border-indigo-200 transition-all shadow-2xs flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                title="Solo Administrador • Resume comentarios y estrellas nuevas con Gemini IA; si no hay cambios nuevos, conserva el texto actual"
                              >
                                {aiSynthesizingId === studentId ? (
                                  <>
                                    <Loader2 className="w-3 h-3 animate-spin text-[#2D2E83]" />
                                    <span>Resumiendo...</span>
                                  </>
                                ) : (
                                  <>
                                    <Bot className="w-3 h-3 text-[#2D2E83]" />
                                    <span>{item.aiSummary ? 'Actualizar con IA' : 'Resumir con IA'}</span>
                                  </>
                                )}
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={isSavingConsolidationId === studentId || !item.aiSummary}
                              onClick={() => handleSaveStudentConsolidatedVerdict(studentId)}
                              className="px-3.5 py-1 rounded-lg text-xs font-black bg-[#2D2E83] hover:bg-[#232468] text-white transition-all shadow-2xs flex items-center gap-1 cursor-pointer disabled:opacity-40"
                            >
                              {isSavingConsolidationId === studentId ? (
                                <>
                                  <Loader2 className="w-3 h-3 animate-spin text-white" />
                                  <span>Guardando...</span>
                                </>
                              ) : (
                                <>
                                  <FileCheck className="w-3 h-3" />
                                  <span>Oficializar Dictamen</span>
                                </>
                              )}
                            </button>

                            {item.isSaved && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                                <Check className="w-3 h-3 text-emerald-700" />
                                Guardado en BD
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Textarea editable para la lista de enunciados del dictamen final */}
                        <textarea
                          rows={4}
                          value={item.aiSummary || ''}
                          onChange={(e) => {
                            handleBulletInputChange(e, item.aiSummary || '', (text) => {
                              setConsolidationDataByStudent(prev => ({
                                ...prev,
                                [studentId]: {
                                  ...prev[studentId],
                                  aiSummary: text,
                                  isSaved: false
                                }
                              }));
                            });
                          }}
                          onKeyDown={(e) => {
                            handleBulletKeyDown(e, item.aiSummary || '', (text) => {
                              setConsolidationDataByStudent(prev => ({
                                ...prev,
                                [studentId]: {
                                  ...prev[studentId],
                                  aiSummary: text,
                                  isSaved: false
                                }
                              }));
                            });
                          }}
                          placeholder="• Escribir observaciones del dictamen final..."
                          className="w-full text-xs sm:text-sm p-3 rounded-xl border border-indigo-200/90 bg-white focus:border-[#2D2E83] focus:ring-2 focus:ring-[#2D2E83]/20 outline-hidden resize-none transition-all placeholder:text-gray-400 font-medium leading-relaxed text-gray-800 shadow-2xs font-sans"
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Pie del Modal Fijo */}
            <div className="shrink-0 px-5 sm:px-6 py-3.5 bg-gray-50 border-t border-gray-200 flex items-center justify-between">
              <span className="text-xs text-gray-500 font-medium">
                ISKF Costa Rica • Sistema Oficial de Dictamen Colegiado
              </span>
              <button
                type="button"
                onClick={() => setIsConsolidationModalOpen(false)}
                className="px-5 py-2 rounded-xl text-xs font-black bg-[#2D2E83] hover:bg-[#232468] text-white transition-colors cursor-pointer"
              >
                Cerrar Mesa
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL 2: CONVOCATORIA DEL TRIBUNAL EVALUADOR (1 A 5 SENSEIS) */}
      {/* ========================================================================= */}
      {isTribunalModalOpen && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150 overflow-y-auto">
          <div className="bg-white rounded-3xl shadow-2xl border border-gray-200/90 w-full max-w-md max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2.5rem)] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 my-auto">
            {/* Cabecera Fija */}
            <div className="shrink-0 px-5 sm:px-6 py-3.5 sm:py-4 bg-linear-to-r from-blue-900 to-[#2D2E83] text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-amber-400 text-amber-950 flex items-center justify-center font-black shrink-0">
                  🥋
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-black text-white">
                    Convocatoria del Tribunal
                  </h3>
                  <p className="text-xs text-blue-200">
                    Mesa de Senseis evaluadores (1 a 5 miembros)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsTribunalModalOpen(false)}
                className="p-1.5 rounded-lg text-white/70 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Cuerpo con Scroll */}
            <div className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1 min-h-0 custom-scrollbar">
              <p className="text-xs text-gray-600 font-medium">
                Cada Sensei convocado puede evaluar desde su propia tablet o computadora. Sus notas se promedian y sus observaciones se unifican al exponer el examen.
              </p>

              {/* Lista actual de Senseis */}
              <div className="space-y-2">
                <span className="text-[10px] font-black uppercase tracking-wider text-gray-400">
                  Senseis en Mesa ({tribunalSenseis.length} de 5 máximo):
                </span>
                <div className="space-y-1.5">
                  {tribunalSenseis.map((sensei, idx) => {
                    const isCurrent = activeEvaluatorEmail === sensei.email;
                    return (
                      <div
                        key={sensei.email || idx}
                        className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs transition-all ${
                          isCurrent
                            ? 'bg-blue-50 border-[#2D2E83] text-[#2D2E83] font-bold'
                            : 'bg-gray-50 border-gray-200 text-gray-700'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-gray-200 text-gray-700 font-black">
                            #{idx + 1}
                          </span>
                          <div className="truncate">
                            <span className="font-black text-gray-900 block truncate">{sensei.name}</span>
                            <span className="text-[10px] text-gray-500">{sensei.role || 'Sinodal'}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {isCurrent ? (
                            <span className="text-[10px] font-black bg-[#2D2E83] text-white px-2 py-0.5 rounded-md">
                              Activo
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleSwitchEvaluator(sensei)}
                              className="text-[11px] font-bold text-[#2D2E83] hover:underline cursor-pointer"
                            >
                              Seleccionar
                            </button>
                          )}

                          {tribunalSenseis.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveTribunalSensei(sensei.email)}
                              className="p-1 rounded text-red-500 hover:bg-red-50 cursor-pointer"
                              title="Remover de la mesa"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Agregar nuevo Sensei si < 5 */}
              {tribunalSenseis.length < 5 && (
                <div className="p-3.5 rounded-2xl bg-gray-50 border border-gray-200 space-y-2.5">
                  <span className="text-xs font-black text-gray-800 flex items-center gap-1.5">
                    <UserPlus className="w-3.5 h-3.5 text-[#2D2E83]" /> Convocar a otro Sensei:
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Nombre del Sensei (ej. Sensei Marco)"
                      value={newTribunalName}
                      onChange={(e) => setNewTribunalName(e.target.value)}
                      className="px-3 py-1.5 text-xs bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-[#2D2E83]"
                    />
                    <input
                      type="text"
                      placeholder="Rol (ej. Sinodal 3)"
                      value={newTribunalRole}
                      onChange={(e) => setNewTribunalRole(e.target.value)}
                      className="px-3 py-1.5 text-xs bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-[#2D2E83]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddTribunalSensei}
                    className="w-full py-2 bg-[#2D2E83] hover:bg-[#232468] text-white rounded-xl text-xs font-black transition-all cursor-pointer shadow-xs"
                  >
                    + Agregar a la Mesa Evaluadora
                  </button>
                </div>
              )}
            </div>

            {/* Pie Fijo */}
            <div className="shrink-0 px-5 sm:px-6 py-3.5 bg-gray-50 border-t border-gray-200 flex justify-end">
              <button
                type="button"
                onClick={() => setIsTribunalModalOpen(false)}
                className="px-5 py-2 rounded-xl text-xs font-black bg-[#2D2E83] hover:bg-[#232468] text-white cursor-pointer"
              >
                Listo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: CREAR CONVOCATORIA DE EXAMEN Y GENERAR ENLACE ÚNICO (ETAPA 1) */}
      {/* ========================================================================= */}
      {showNewCallModal && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150 overflow-y-auto">
          <div className="bg-white rounded-3xl shadow-2xl border border-gray-200/90 w-full max-w-xl max-h-[calc(100dvh-1.5rem)] sm:max-h-[calc(100dvh-2.5rem)] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 my-auto">
            {/* Cabecera Fija */}
            <div className="shrink-0 px-5 sm:px-6 py-3.5 sm:py-4 bg-linear-to-r from-indigo-900 via-[#2D2E83] to-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-2xl bg-white/10 backdrop-blur-md text-amber-300 flex items-center justify-center border border-white/20 shrink-0">
                  <FileCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-black tracking-tight text-white">
                    Nueva Convocatoria de Examen
                  </h3>
                  <p className="text-xs text-blue-200 font-medium">
                    {currentModalDojo?.name ? currentModalDojo.name : 'Configuración Oficial ISKF'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowNewCallModal(false)}
                className="p-1.5 rounded-xl text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Contenido con Scroll Independiente */}
            <div className="p-5 sm:p-6 overflow-y-auto flex-1 min-h-0 custom-scrollbar">
              {createdCallResult ? (
                <div className="space-y-4 text-center py-4">
                  <div className="w-14 h-14 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                  <h4 className="text-base font-black text-gray-900">¡Convocatoria Creada con Éxito!</h4>
                  <p className="text-xs text-gray-500 max-w-sm mx-auto">
                    Copie el enlace único a continuación y envíeselo al Sensei del dojo para que postule a los estudiantes y programe los horarios.
                  </p>

                  <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-2xl text-left">
                    <div className="text-[10px] font-black text-indigo-900 uppercase tracking-wider mb-1">
                      Enlace Único de Acceso para el Sensei
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={typeof window !== 'undefined' ? `${window.location.origin}${createdCallResult.link}` : createdCallResult.link}
                        className="flex-1 px-3 py-1.5 text-xs bg-white border border-indigo-200 rounded-xl font-mono text-gray-800 select-all truncate"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const fullUrl = typeof window !== 'undefined' ? `${window.location.origin}${createdCallResult.link}` : createdCallResult.link;
                          navigator.clipboard.writeText(fullUrl);
                          setCopiedCallToken(createdCallResult.accessToken);
                          setTimeout(() => setCopiedCallToken(null), 2500);
                        }}
                        className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        {copiedCallToken === createdCallResult.accessToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedCallToken === createdCallResult.accessToken ? 'Copiado' : 'Copiar'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="pt-3 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewCallModal(false)}
                      className="px-5 py-2 rounded-xl text-xs font-bold bg-gray-100 hover:bg-gray-200 text-gray-700 cursor-pointer"
                    >
                      Cerrar
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleCreateExamCall} className="space-y-4">
                  {/* Selector de Dojo Sede con Logo a la Izquierda */}
                  <div className={`space-y-1.5 ${isModalDojoDropdownOpen ? 'relative z-50' : 'relative z-20'}`} ref={modalDojoDropdownRef}>
                    <label className="text-xs font-bold text-gray-700 block">
                      Dojo Sede del Examen *
                    </label>

                    {/* Botón Principal del Dropdown */}
                    <button
                      type="button"
                      onClick={() => setIsModalDojoDropdownOpen(prev => !prev)}
                      className="w-full px-3 py-2 bg-gray-50 hover:bg-white border-2 border-gray-200 hover:border-[#2D2E83]/40 focus:border-[#2D2E83] focus:bg-white rounded-xl text-left transition-all cursor-pointer shadow-2xs flex items-center justify-between gap-3"
                    >
                      {currentModalDojo ? (
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          {/* LOGO A LA IZQUIERDA DEL DOJO SELECCIONADO */}
                          <div className="w-9 h-9 rounded-xl overflow-hidden border border-gray-200 bg-white shrink-0 flex items-center justify-center shadow-2xs">
                            <img
                              src={currentModalDojo.logo || '/images/dojos/default_logo.jpg'}
                              alt={`Logo ${currentModalDojo.name}`}
                              className="w-full h-full object-contain p-0.5"
                              onError={(e) => {
                                e.currentTarget.onerror = null;
                                e.currentTarget.src = '/images/dojos/default_logo.jpg';
                              }}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs sm:text-sm font-black text-gray-900 truncate">
                                {currentModalDojo.name}
                              </span>
                              {currentModalDojo.province && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-[#2D2E83] border border-blue-200/60 shrink-0">
                                  {currentModalDojo.province}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-gray-500 font-medium truncate mt-0.5">
                              Sensei Titular: <strong className="text-gray-800">{currentModalDojo.sensei}</strong>
                            </p>
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs text-gray-400 font-bold">Seleccionar Dojo Sede...</span>
                      )}

                      <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform duration-200 shrink-0 ${isModalDojoDropdownOpen ? 'rotate-180 text-[#2D2E83]' : ''}`} />
                    </button>

                    {/* Menú Desplegable con Todos los Dojos y Logo a la Izquierda */}
                    {isModalDojoDropdownOpen && (
                      <div className="absolute top-full left-0 right-0 mt-1 z-50 bg-white border-2 border-gray-200 rounded-2xl shadow-2xl overflow-hidden animate-in fade-in duration-150">
                        {/* Buscador de Dojos */}
                        {dojos.length > 3 && (
                          <div className="p-2.5 border-b border-gray-100 bg-gray-50/80">
                            <div className="relative">
                              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                              <input
                                type="text"
                                placeholder="Filtrar por nombre, provincia o Sensei..."
                                value={modalDojoSearch}
                                onChange={(e) => setModalDojoSearch(e.target.value)}
                                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-[#2D2E83] font-medium"
                                autoFocus
                              />
                            </div>
                          </div>
                        )}

                        <div className="max-h-56 overflow-y-auto divide-y divide-gray-100">
                          {dojos
                            .filter(d => {
                              if (!modalDojoSearch) return true;
                              const q = modalDojoSearch.toLowerCase().trim();
                              return (
                                d.name?.toLowerCase().includes(q) ||
                                d.province?.toLowerCase().includes(q) ||
                                d.sensei?.toLowerCase().includes(q)
                              );
                            })
                            .map((dojo) => {
                              const isSelected = (dojo._id || dojo.id) === (newCallForm.dojoId || currentModalDojo?._id || currentModalDojo?.id);
                              return (
                                <button
                                  key={dojo._id || dojo.id}
                                  type="button"
                                  onClick={() => {
                                    const targetId = dojo._id || dojo.id;
                                    setNewCallForm(prev => ({
                                      ...prev,
                                      dojoId: targetId,
                                      title: `Convocatoria Oficial de Examen Técnico — ${dojo.name}`,
                                      location: dojo.location || dojo.address || ''
                                    }));

                                    // El sensei titular del dojo a evaluar NO puede ser evaluador por conflicto de interés.
                                    // Se remueve de la lista seleccionada si estaba presente, y se completan evaluadores no titulares.
                                    setSelectedSenseisForCall(prev => {
                                      const filtered = prev.filter(s => !isDojoOwnerSensei(s, dojo));
                                      for (const s of availableSenseis) {
                                        if (filtered.length >= 3) break;
                                        if (isDojoOwnerSensei(s, dojo)) continue;
                                        if (!filtered.some(item => item.email === s.email)) {
                                          filtered.push(s);
                                        }
                                      }
                                      return filtered;
                                    });

                                    setIsModalDojoDropdownOpen(false);
                                    setModalDojoSearch('');
                                  }}
                                  className={`w-full px-3 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer select-none ${
                                    isSelected ? 'bg-indigo-50/90 text-[#2D2E83] font-black' : 'hover:bg-gray-50 text-gray-800'
                                  }`}
                                >
                                  <div className="flex items-center gap-3 min-w-0 flex-1">
                                    {/* LOGO A LA IZQUIERDA DE CADA DOJO */}
                                    <div className="w-9 h-9 rounded-xl overflow-hidden border border-gray-200 bg-white shrink-0 flex items-center justify-center shadow-2xs">
                                      <img
                                        src={dojo.logo || '/images/dojos/default_logo.jpg'}
                                        alt={`Logo ${dojo.name}`}
                                        className="w-full h-full object-contain p-0.5"
                                        onError={(e) => {
                                          e.currentTarget.onerror = null;
                                          e.currentTarget.src = '/images/dojos/default_logo.jpg';
                                        }}
                                      />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="text-xs sm:text-sm font-bold text-gray-900 truncate">
                                          {dojo.name}
                                        </span>
                                        {dojo.province && (
                                          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-[#2D2E83] border border-blue-200/60 shrink-0">
                                            {dojo.province}
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[11px] text-gray-500 font-medium truncate mt-0.5">
                                        Sensei: <span className="text-gray-800 font-semibold">{dojo.sensei}</span>
                                      </p>
                                    </div>
                                  </div>

                                  {isSelected && (
                                    <Check className="w-4 h-4 text-[#2D2E83] shrink-0" />
                                  )}
                                </button>
                              );
                            })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Selector del Tribunal de Evaluación (1 a 5 Senseis de la BD) */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-bold text-gray-700">
                        Tribunal de Senseis Convocados *
                      </label>
                      <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                        selectedSenseisForCall.length >= 1 && selectedSenseisForCall.length <= 5
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}>
                        {selectedSenseisForCall.length} de 5 Senseis {selectedSenseisForCall.length === 1 ? '(Sinodal Único)' : ''}
                      </span>
                    </div>
                    <p className="text-[11px] text-gray-500 mb-1.5">
                      Sensei Roy Gatjens puede calificar solo (1 evaluador) o acompañado de hasta 4 sinodales opcionales.
                    </p>

                    <div className="max-h-44 overflow-y-auto p-2 bg-gray-50 border border-gray-200 rounded-xl space-y-1.5">
                      {allSenseisForNewCall.map((sensei) => {
                        const currentModalDojo = dojos.find(d => (d._id || d.id) === newCallForm.dojoId) || selectedDojo;
                        const isDirector = Boolean(sensei.isPermanent || (sensei.name.toLowerCase().includes('gatjens') && !sensei.name.toLowerCase().includes('lee')));
                        const isDojoOwner = isDojoOwnerSensei(sensei, currentModalDojo);
                        const isSelected = !isDojoOwner && (isDirector || selectedSenseisForCall.some(s => isSameSensei(s, sensei)));

                        return (
                          <label
                            key={sensei.email}
                            className={`flex items-center justify-between p-2 rounded-lg text-xs transition-all border ${
                              isDojoOwner
                                ? 'bg-rose-50/50 border-rose-200 text-gray-400 cursor-not-allowed opacity-80'
                                : isDirector
                                ? 'bg-amber-50/90 border-amber-300 text-amber-950 font-bold'
                                : isSelected
                                ? 'bg-indigo-50/90 border-indigo-200 text-indigo-950 font-bold cursor-pointer'
                                : 'bg-white border-gray-100 hover:border-gray-200 text-gray-700 cursor-pointer'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                disabled={isDirector || isDojoOwner}
                                onChange={() => {
                                  if (isDirector) return;
                                  if (isDojoOwner) {
                                    showAlert('El Sensei titular del dojo a evaluar no puede ser evaluador por conflicto de interés (no puede evaluar a sus propios alumnos).', 'Reglamento ISKF', true);
                                    return;
                                  }
                                  if (isSelected) {
                                    if (selectedSenseisForCall.length <= 1) {
                                      showAlert('Debe convocar al menos 1 Sensei para el Tribunal.', 'Atención', true);
                                      return;
                                    }
                                    setSelectedSenseisForCall(prev => prev.filter(s => !isSameSensei(s, sensei)));
                                  } else {
                                    if (selectedSenseisForCall.length >= 5) {
                                      showAlert('El tribunal colegiado permite un máximo de 5 Senseis convocados.', 'Límite Máximo', true);
                                      return;
                                    }
                                    setSelectedSenseisForCall(prev => [...prev, sensei]);
                                  }
                                }}
                                className={`rounded w-4 h-4 ${
                                  isDojoOwner
                                    ? 'text-gray-300 border-gray-300 cursor-not-allowed'
                                    : isDirector
                                    ? 'text-amber-600 focus:ring-amber-500 cursor-not-allowed opacity-90'
                                    : 'text-indigo-600 focus:ring-indigo-500 cursor-pointer'
                                }`}
                              />
                              <div className="min-w-0 truncate">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className={`font-bold ${isDojoOwner ? 'text-gray-500 line-through' : 'text-gray-900'}`}>{sensei.name}</span>
                                  {!isDojoOwner && (
                                    sensei.hasActiveAccount ? (
                                      <span className="text-[9px] bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold px-1.5 py-0.2 rounded" title={`Cuenta Google activa en BD: ${sensei.email}`}>
                                        ✓ Cuenta Activa
                                      </span>
                                    ) : (
                                      <span className="text-[9px] bg-amber-100 text-amber-800 border border-amber-300 font-bold px-1.5 py-0.2 rounded" title={`Registra y activa ${sensei.email} en Panel de Usuarios para que pueda iniciar sesión`}>
                                        Sin cuenta activa
                                      </span>
                                    )
                                  )}
                                  {isDojoOwner && (
                                    <span className="text-[9px] bg-rose-100 text-rose-700 border border-rose-300 font-bold px-1.5 py-0.2 rounded">
                                      Titular del Dojo
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10px] text-gray-500 font-normal block truncate">
                                  {isDojoOwner ? 'Inhabilitado por reglamento (conflicto de interés)' : `(${sensei.rank || 'Sensei'} • ${sensei.dojoName})`}
                                </span>
                              </div>
                            </div>
                            {isDojoOwner ? (
                              <span className="text-[10px] px-2 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-800 font-bold shrink-0">
                                🚫 Inhabilitado
                              </span>
                            ) : isDirector ? (
                              <span className="text-[10px] px-2 py-0.5 rounded bg-amber-200 border border-amber-400 text-amber-950 font-black shrink-0">
                                👑 Director Nacional (Obligatorio)
                              </span>
                            ) : isSelected ? (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-600 text-white font-bold shrink-0">
                                Convocado
                              </span>
                            ) : null}
                          </label>
                        );
                      })}
                    </div>

                    {/* Agregar Sensei adicional / Invitado en nueva convocatoria si hay espacio */}
                    {selectedSenseisForCall.length < 5 && (
                      <div className="p-2.5 bg-gray-50 border border-gray-200 rounded-xl space-y-2 mt-2">
                        <div className="text-[11px] font-bold text-gray-700 flex items-center gap-1.5">
                          <UserPlus className="w-3.5 h-3.5 text-[#2D2E83]" />
                          <span>¿Convocar a otro Sensei Invitado o adicional?</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <input
                            type="text"
                            placeholder="Nombre (ej. Sensei Luis Román)"
                            value={newCallCustomSenseiName}
                            onChange={(e) => setNewCallCustomSenseiName(e.target.value)}
                            className="px-2.5 py-1 text-xs bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-[#2D2E83]"
                          />
                          <input
                            type="email"
                            placeholder="Correo electrónico"
                            value={newCallCustomSenseiEmail}
                            onChange={(e) => setNewCallCustomSenseiEmail(e.target.value)}
                            className="px-2.5 py-1 text-xs bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-[#2D2E83]"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={handleAddCustomSenseiToNewCall}
                          className="w-full py-1 bg-[#2D2E83] hover:bg-[#232468] text-white rounded-lg text-xs font-bold transition-all cursor-pointer"
                        >
                          + Agregar Sensei al Tribunal
                        </button>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="text-xs font-bold text-gray-700 block mb-1">
                      Título de la Convocatoria
                    </label>
                    <input
                      type="text"
                      required
                      value={newCallForm.title}
                      onChange={(e) => setNewCallForm(prev => ({ ...prev, title: e.target.value }))}
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-300 rounded-xl text-xs font-medium focus:bg-white focus:border-[#2D2E83] focus:ring-1 focus:ring-[#2D2E83] outline-hidden"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-xs font-bold text-gray-700 block mb-1">
                        Fecha del Examen *
                      </label>
                      <DatePickerField
                        required
                        value={newCallForm.examDate}
                        onChange={(val) => setNewCallForm(prev => ({ ...prev, examDate: val }))}
                      />
                    </div>

                    <div>
                      <label className="text-xs font-bold text-gray-700 block mb-1">
                        Hora de Inicio General
                      </label>
                      <TimePickerField
                        value={newCallForm.startTime}
                        onChange={(val) => setNewCallForm(prev => ({ ...prev, startTime: val }))}
                      />
                    </div>

                    <div>
                      <label className="text-xs font-bold text-gray-700 block mb-1">
                        Karatecas por Bloque *
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        required
                        value={newCallForm.maxPerBloque ?? 6}
                        onChange={(e) => setNewCallForm(prev => ({ ...prev, maxPerBloque: parseInt(e.target.value, 10) || '' }))}
                        placeholder="6"
                        className="w-full px-3 py-2 bg-gray-50 border border-gray-300 rounded-xl text-xs font-bold text-indigo-700 focus:bg-white focus:border-[#2D2E83] outline-hidden"
                      />
                    </div>
                  </div>

                  {/* Selector / Toggle de Convocatoria de 2 Días Consecutivos */}
                  <div className="bg-blue-50/70 border border-blue-200/80 rounded-2xl p-3.5 space-y-3">
                    <label className="flex items-center gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={newCallForm.isMultiDay}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setNewCallForm(prev => ({
                            ...prev,
                            isMultiDay: checked,
                            examEndDate: checked && !prev.examEndDate ? prev.examDate : prev.examEndDate
                          }));
                        }}
                        className="w-4 h-4 text-[#2D2E83] rounded border-gray-300 focus:ring-[#2D2E83]"
                      />
                      <div>
                        <span className="text-xs font-black text-gray-900 block">
                          🗓️ Programar en 2 Días Consecutivos (Sábado y Domingo / Fechas sucesivas)
                        </span>
                        <span className="text-[11px] text-gray-500 font-medium block">
                          Permite dividir el examen en dos fechas distintas con exclusión mutua de atletas.
                        </span>
                      </div>
                    </label>

                    {newCallForm.isMultiDay && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2.5 border-t border-blue-200/60">
                        <div>
                          <label className="text-[11px] font-bold text-gray-700 block mb-1">
                            Fecha Día 2 *
                          </label>
                          <DatePickerField
                            required={newCallForm.isMultiDay}
                            value={newCallForm.examEndDate}
                            onChange={(val) => setNewCallForm(prev => ({ ...prev, examEndDate: val }))}
                            inputClassName="bg-white border-blue-300"
                          />
                        </div>

                        <div>
                          <label className="text-[11px] font-bold text-gray-700 block mb-1">
                            Hora Inicio Día 2
                          </label>
                          <TimePickerField
                            value={newCallForm.startTimeDay2}
                            onChange={(val) => setNewCallForm(prev => ({ ...prev, startTimeDay2: val }))}
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <div>
                    <label className="text-xs font-bold text-gray-700 block mb-1">
                      Lugar o Sede (opcional)
                    </label>
                    <input
                      type="text"
                      value={newCallForm.location}
                      onChange={(e) => setNewCallForm(prev => ({ ...prev, location: e.target.value }))}
                      placeholder="Instalaciones del Dojo sede"
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-300 rounded-xl text-xs font-medium focus:bg-white focus:border-[#2D2E83] outline-hidden"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-bold text-gray-700 block mb-1">
                      Instrucciones o Notas Especiales
                    </label>
                    <textarea
                      rows={2}
                      value={newCallForm.notes}
                      onChange={(e) => setNewCallForm(prev => ({ ...prev, notes: e.target.value }))}
                      placeholder="ej. Se requiere karategi blanco oficial ISKF y cinta limpia."
                      className="w-full px-3 py-2 bg-gray-50 border border-gray-300 rounded-xl text-xs font-medium focus:bg-white focus:border-[#2D2E83] outline-hidden resize-none"
                    />
                  </div>

                  <div className="sticky -bottom-5 sm:-bottom-6 -mx-5 sm:-mx-6 px-5 sm:px-6 py-3.5 bg-white/95 backdrop-blur-md border-t border-gray-200/90 flex items-center justify-end gap-2 z-10 shadow-xs mt-4">
                    <button
                      type="button"
                      onClick={() => setShowNewCallModal(false)}
                      className="px-4 py-2 rounded-xl text-xs font-bold text-gray-700 hover:bg-gray-100 transition-colors cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={isCreatingCall || selectedSenseisForCall.length === 0}
                      className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black transition-all shadow-md shadow-indigo-600/20 flex items-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      {isCreatingCall ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileCheck className="w-4 h-4" />}
                      <span>Generar Convocatoria y Enlace</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODAL: MODIFICAR TRIBUNAL EVALUADOR DE CONVOCATORIA EXISTENTE */}
      {/* ========================================================================= */}
      {editingTribunalCall && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl shadow-2xl border border-gray-200/90 w-full max-w-xl max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 my-auto">
            {/* Cabecera */}
            <div className="p-4 sm:p-5 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center text-lg font-black shadow-md shrink-0">
                  🥋
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-black text-white">
                    Modificar Tribunal Evaluador
                  </h3>
                  <p className="text-xs text-indigo-200 mt-0.5">
                    {editingTribunalCall.title?.replace(/^Convocatoria Oficial de Examen Técnico\s*[-—–:]\s*/i, '') || editingTribunalCall.title || editingTribunalCall.dojoName} • {formatDateDDMMAAAA(editingTribunalCall.examDate)}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setEditingTribunalCall(null)}
                className="p-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Contenido con Scroll */}
            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1 custom-scrollbar">
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-950 flex items-start gap-2.5">
                <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Mesa Colegiada (1 a 5 Senseis)</p>
                  <p className="text-[11px] text-amber-900 mt-0.5">
                    Sensei Roy Gatjens (Director Nacional) encabeza permanentemente la mesa. Marca o desmarca los Senseis convocados para corregir o actualizar la mesa evaluadora.
                  </p>
                </div>
              </div>

              {/* Contador de seleccionados */}
              <div className="flex items-center justify-between text-xs font-bold text-gray-700">
                <span>Senseis Convocados en Mesa:</span>
                <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold ${
                  editingSenseisList.length >= 1 && editingSenseisList.length <= 5
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border border-rose-200'
                }`}>
                  {editingSenseisList.length} de 5 Senseis {editingSenseisList.length === 1 ? '(Sinodal Único)' : ''}
                </span>
              </div>
              <p className="text-[11px] text-gray-500">
                Sensei Roy Gatjens puede calificar solo (1 evaluador) o acompañado de hasta 4 sinodales opcionales.
              </p>

              {/* Lista seleccionable de Senseis */}
              <div className="space-y-2 max-h-60 overflow-y-auto p-1 custom-scrollbar">
                {allSenseisForEdit.map((sensei) => {
                  const callDojo = dojos.find(d => (d._id || d.id)?.toString() === (editingTribunalCall?.dojoId?._id || editingTribunalCall?.dojoId)?.toString()) || selectedDojo;
                  const isDojoOwner = isDojoOwnerSensei(sensei, callDojo);
                  const isDirector = Boolean(sensei.isPermanent || (sensei.name.toLowerCase().includes('gatjens') && !sensei.name.toLowerCase().includes('lee')));
                  const isSelected = !isDojoOwner && (isDirector || editingSenseisList.some(s => isSameSensei(s, sensei)));

                  return (
                    <label
                      key={sensei.email || sensei.name}
                      className={`flex items-center justify-between p-2.5 rounded-xl border transition-all ${
                        isDojoOwner
                          ? 'bg-rose-50/50 border-rose-200 text-gray-400 cursor-not-allowed opacity-80'
                          : isDirector
                          ? 'bg-amber-50/90 border-amber-300 text-amber-950 font-bold'
                          : isSelected
                          ? 'bg-blue-50/90 border-[#2D2E83] text-[#2D2E83] font-bold shadow-2xs cursor-pointer'
                          : 'bg-white border-gray-200 hover:border-gray-300 text-gray-700 cursor-pointer'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={isDirector || isDojoOwner}
                          onChange={() => {
                            if (isDojoOwner) {
                              showAlert(`Sensei ${sensei.name} es el titular del dojo a evaluar y no puede formar parte del tribunal de sus propios alumnos.`, 'Conflicto de Interés', true);
                              return;
                            }
                            handleToggleSenseiForEdit(sensei);
                          }}
                          className={`rounded w-4 h-4 ${
                            isDojoOwner
                              ? 'text-gray-300 border-gray-300 cursor-not-allowed'
                              : isDirector
                              ? 'text-amber-600 cursor-not-allowed opacity-80'
                              : 'text-[#2D2E83] cursor-pointer'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-black truncate flex items-center gap-1.5">
                            <span className={isDojoOwner ? 'text-gray-500 line-through' : ''}>{sensei.name}</span>
                            {isDirector && (
                              <span className="text-[9px] bg-amber-200/80 text-amber-950 px-1.5 py-0.2 rounded font-bold">
                                Director
                              </span>
                            )}
                            {isDojoOwner && (
                              <span className="text-[9px] bg-rose-100 text-rose-700 border border-rose-300 font-bold px-1.5 py-0.2 rounded">
                                Titular del Dojo
                              </span>
                            )}
                            {!isDojoOwner && (
                              sensei.hasActiveAccount ? (
                                <span className="text-[9px] bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold px-1.5 py-0.2 rounded" title={`Cuenta Google activa en BD: ${sensei.email}`}>
                                  ✓ Cuenta Activa
                                </span>
                              ) : (
                                <span className="text-[9px] bg-amber-100 text-amber-800 border border-amber-300 font-bold px-1.5 py-0.2 rounded" title={`Activa ${sensei.email} en Panel de Usuarios para habilitar acceso`}>
                                  Sin cuenta activa
                                </span>
                              )
                            )}
                          </div>
                          <div className="text-[10px] text-gray-500 font-medium truncate">
                            {isDojoOwner ? 'Inhabilitado por reglamento (conflicto de interés)' : `${sensei.email} • ${sensei.dojoName || 'Sinodal ISKF'}`}
                          </div>
                        </div>
                      </div>

                      {isDojoOwner ? (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 border border-rose-300 shrink-0">
                          🚫 Inhabilitado
                        </span>
                      ) : (
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md shrink-0 ${
                          isSelected ? 'bg-[#2D2E83] text-white' : 'bg-gray-100 text-gray-500'
                        }`}>
                          {isSelected ? 'Convocado' : 'Disponible'}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>

              {/* Agregar Sensei adicional / Invitado si hay espacio */}
              {editingSenseisList.length < 5 && (
                <div className="p-3 bg-gray-50 border border-gray-200 rounded-2xl space-y-2">
                  <div className="text-xs font-bold text-gray-700 flex items-center gap-1.5">
                    <UserPlus className="w-3.5 h-3.5 text-[#2D2E83]" />
                    <span>¿Convocar a otro Sensei Invitado o adicional?</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="Nombre (ej. Sensei Juan Pérez)"
                      value={customSenseiName}
                      onChange={(e) => setCustomSenseiName(e.target.value)}
                      className="px-3 py-1.5 text-xs bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-[#2D2E83]"
                    />
                    <input
                      type="email"
                      placeholder="Email de contacto"
                      value={customSenseiEmail}
                      onChange={(e) => setCustomSenseiEmail(e.target.value)}
                      className="px-3 py-1.5 text-xs bg-white border border-gray-300 rounded-lg focus:outline-none focus:border-[#2D2E83]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAddCustomSenseiToEdit}
                    className="w-full py-1.5 bg-[#2D2E83] hover:bg-[#232468] text-white rounded-lg text-xs font-bold transition-all cursor-pointer"
                  >
                    + Agregar Sensei al Tribunal
                  </button>
                </div>
              )}
            </div>

            {/* Pie del modal */}
            <div className="p-4 bg-gray-50 border-t border-gray-200 flex items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setEditingTribunalCall(null)}
                disabled={isUpdatingTribunal}
                className="px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-800 rounded-xl text-xs font-bold transition-colors cursor-pointer"
              >
                Cancelar
              </button>

              <button
                type="button"
                onClick={handleSaveEditedTribunal}
                disabled={isUpdatingTribunal || editingSenseisList.length < 1 || editingSenseisList.length > 5}
                className="px-5 py-2 bg-[#2D2E83] hover:bg-[#232468] text-white rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shadow-sm disabled:opacity-50"
              >
                {isUpdatingTribunal ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Guardando cambios...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Guardar Tribunal ({editingSenseisList.length})</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modales Genéricos en Página */}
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
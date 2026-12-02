'use server';

import { revalidatePath } from 'next/cache';
import mongoose from 'mongoose';
import crypto from 'crypto';
import dbConnect from '../mongodb';
import TechnicalExamEvaluation from '../../models/TechnicalExamEvaluation';
import TechnicalExamConsolidation from '../../models/TechnicalExamConsolidation';
import TechnicalExamCall from '../../models/TechnicalExamCall';
import ExamSyllabus from '../../models/ExamSyllabus';
import ExamGradeConfig from '../../models/ExamGradeConfig';
import Student from '../../models/Student';
import Dojo from '../../models/Dojo';
import User from '../../models/User';
import { auth } from '../../auth';
import {
  generateEvaluatorPin,
  generateSecureEvaluatorToken,
  verifyEvaluatorPinValue,
  hasValidEvaluatorPinCookie,
  setEvaluatorPinCookie,
  checkPinRateLimit,
  recordPinFailure,
  clearPinFailures,
  getAuthenticatedActiveEvaluatorUser,
  ensureCallEvaluatorPin
} from '../security/evaluatorAuth';
import {
  getKataForRank,
  getKumiteForRank,
  getPrimaryStance
} from '../utils/shotokanCriteriaFeedback';
import {
  synthesizePhaseBulletsWithAI,
  extractAspectScoresFromEvaluations,
  resolveCriterionMetaFromKey
} from '../utils/martialAiSynthesizer';
import { getNextRank, compareStudentsForExam, isSameRank, findSyllabusForStudent, getKatasFromSyllabus } from '../constants/kyuRanks';
import { getExamCostConfig } from './examCosts';
import { getMinPassingScore, evaluateTechnicalExamVerdict, extractBulletText } from '../utils/gradeConfigHelper';

// =========================================================================
// ⚡ CACHÉ EN MEMORIA DE ALTO RENDIMIENTO (TTL) PARA TATAMI EN VIVO
// Evita consultas repetitivas de temarios, configuraciones y dojos a MongoDB
// =========================================================================
const MEMORY_CACHE = {
  gradeConfig: { data: null, expiresAt: 0 },
  syllabi: { data: null, expiresAt: 0 },
  dojos: new Map(), // dojoId -> { data, expiresAt }
  callsMeta: new Map(), // callId -> { data, expiresAt }
  tribunalProgress: new Map(), // callId -> { data, expiresAt }
  schedulesLatest: new Map(), // cacheKey -> { data, expiresAt }
};

/**
 * Serializador seguro de `technicalAspects[].points` desde MongoDB.
 * Evita que objetos `{ text, isEvaluable, appliesTo }` se conviertan en "[object Object]" al usar `.map(String)`.
 */
function serializeAspectPoints(points) {
  if (!Array.isArray(points)) return [];
  return points
    .map((p) => {
      if (p === null || p === undefined) return '';
      if (typeof p === 'string') return p.trim();
      if (typeof p === 'object') {
        return String(p.text || p.point || p.rawText || p.label || '').trim();
      }
      return String(p).trim();
    })
    .filter((s) => s.length > 0 && !/\[object\s+object\]/i.test(s));
}

const getCachedGradeConfig = async () => {
  const now = Date.now();
  if (MEMORY_CACHE.gradeConfig.data && MEMORY_CACHE.gradeConfig.expiresAt > now) {
    return MEMORY_CACHE.gradeConfig.data;
  }
  const doc = await ExamGradeConfig.findOne().lean();
  MEMORY_CACHE.gradeConfig = { data: doc, expiresAt: now + 60000 }; // 60s TTL
  return doc;
};

const getCachedAllSyllabi = async () => {
  const now = Date.now();
  if (MEMORY_CACHE.syllabi.data && MEMORY_CACHE.syllabi.expiresAt > now) {
    return MEMORY_CACHE.syllabi.data;
  }
  const rawDbSyllabi = await ExamSyllabus.find({ isActive: { $ne: false } }).sort({ sortOrder: 1, name: 1 }).lean();
  MEMORY_CACHE.syllabi = { data: rawDbSyllabi, expiresAt: now + 60000 }; // 60s TTL
  return rawDbSyllabi;
};

const getCachedCallMeta = async (callId) => {
  if (!callId || !mongoose.Types.ObjectId.isValid(callId)) return null;
  const now = Date.now();
  const cId = String(callId);
  const existing = MEMORY_CACHE.callsMeta.get(cId);
  if (existing && existing.expiresAt > now) {
    return existing.data;
  }
  const doc = await TechnicalExamCall.findById(callId).select('status evaluators title isUnlocked dojoId dojoName syllabusSnapshots aspirants schedules evaluatorPin accessToken').lean();
  if (doc) {
    MEMORY_CACHE.callsMeta.set(cId, { data: doc, expiresAt: now + 15000 }); // 15s TTL
  }
  return doc;
};

const getCachedDojo = async (dojoId) => {
  if (!dojoId || !mongoose.Types.ObjectId.isValid(dojoId)) return null;
  const now = Date.now();
  const dId = String(dojoId);
  const existing = MEMORY_CACHE.dojos.get(dId);
  if (existing && existing.expiresAt > now) {
    return existing.data;
  }
  const doc = await Dojo.findById(dojoId).lean();
  if (doc) {
    MEMORY_CACHE.dojos.set(dId, { data: doc, expiresAt: now + 120000 }); // 2 min TTL
  }
  return doc;
};

/**
 * Obtener evaluaciones técnicas de un dojo específico (para Padrón y Tatami)
 * Si se especifica evaluatorEmail, filtra únicamente las notas de ese Sensei.
 */
export async function getTechnicalEvaluationsByDojo(dojoId, syllabusId = null, evaluatorEmail = null) {
  try {
    await dbConnect();

    if (!dojoId || !mongoose.Types.ObjectId.isValid(dojoId)) {
      return [];
    }

    const query = { dojoId: new mongoose.Types.ObjectId(dojoId) };
    if (syllabusId) {
      query.syllabusId = String(syllabusId);
    }
    if (evaluatorEmail) {
      query.evaluatorEmail = String(evaluatorEmail).trim().toLowerCase();
    }

    const evals = await TechnicalExamEvaluation.find(query).sort({ updatedAt: -1 }).lean();

    return evals.map(e => ({
      _id: e._id.toString(),
      id: e._id.toString(),
      studentId: e.studentId.toString(),
      studentName: e.studentName,
      studentRank: e.studentRank,
      targetRank: e.targetRank,
      dojoId: e.dojoId.toString(),
      dojoName: e.dojoName || '',
      syllabusId: e.syllabusId || '',
      syllabusName: e.syllabusName || '',
      scores: e.scores || {},
      techniqueAverages: e.techniqueAverages || {},
      // Observaciones específicas por técnica según el temario
      observations: e.observations || {},
      percentage: Number(e.percentage) || 0,
      pointsEarned: Number(e.pointsEarned) || 0,
      pointsPossible: Number(e.pointsPossible) || 0,
      isPassed: Boolean(e.isPassed),
      evaluatorId: e.evaluatorId ? e.evaluatorId.toString() : null,
      evaluatorName: e.evaluatorName || 'Comisión Técnica',
      evaluatorEmail: e.evaluatorEmail || '',
      notes: e.notes || '',
      evaluatedAt: e.evaluatedAt ? e.evaluatedAt.toISOString() : null,
      updatedAt: e.updatedAt ? e.updatedAt.toISOString() : null,
    }));
  } catch (error) {
    console.error('Error al obtener evaluaciones técnicas:', error);
    return [];
  }
}

/**
 * Guardar o actualizar un lote de notas de evaluación técnica en MongoDB por un Sensei
 * Soporta múltiples evaluadores (Tribunal de 1 a 5 Senseis)
 */
export async function saveTatamiBatchScores({
  dojoId,
  dojoName,
  syllabusId,
  syllabusName,
  targetRank,
  evaluatorName = null,
  evaluatorEmail = null,
  batchScoresByStudent // Array of { studentId, studentName, studentRank, scores, observations, techniqueAverages, percentage, pointsEarned, pointsPossible, isPassed }
}) {
  try {
    const session = await auth();
    if (!session?.user || (session.user.role !== 'admin' && session.user.role !== 'editor')) {
      return { success: false, error: 'No tienes permisos para registrar evaluaciones en tatami.' };
    }

    await dbConnect();

    if (!dojoId || !mongoose.Types.ObjectId.isValid(dojoId)) {
      return { success: false, error: 'ID de Dojo inválido.' };
    }

    if (!Array.isArray(batchScoresByStudent) || batchScoresByStudent.length === 0) {
      return { success: false, error: 'No se recibieron notas de estudiantes para guardar.' };
    }

    const finalEvaluatorName = (evaluatorName || session.user.name || 'Comisión Técnica ISKF').trim();
    const finalEvaluatorEmail = (evaluatorEmail || session.user.email || 'comision@iskf.cr').trim().toLowerCase();
    const now = new Date();

    const results = [];

    for (const item of batchScoresByStudent) {
      if (!item.studentId || !mongoose.Types.ObjectId.isValid(item.studentId)) {
        continue;
      }

      // Consulta discriminada por estudiante Y por Sensei evaluador
      const query = {
        studentId: new mongoose.Types.ObjectId(item.studentId),
        evaluatorEmail: finalEvaluatorEmail,
        ...(syllabusId ? { syllabusId: String(syllabusId) } : {})
      };

      const updateData = {
        studentId: new mongoose.Types.ObjectId(item.studentId),
        studentName: item.studentName || 'Estudiante',
        studentRank: item.studentRank || '10° Kyu (Cinta Blanca)',
        targetRank: targetRank || item.targetRank || '10° Kyu (Cinta Blanca)',
        dojoId: new mongoose.Types.ObjectId(dojoId),
        dojoName: dojoName || '',
        syllabusId: syllabusId ? String(syllabusId) : '',
        syllabusName: syllabusName || 'Temario Oficial ISKF',
        scores: item.scores || {},
        techniqueAverages: item.techniqueAverages || {},
        observations: item.observations || {},
        percentage: Number(item.percentage) || 0,
        pointsEarned: Number(item.pointsEarned) || 0,
        pointsPossible: Number(item.pointsPossible) || 0,
        isPassed: Boolean(item.isPassed),
        evaluatorName: finalEvaluatorName,
        evaluatorEmail: finalEvaluatorEmail,
        evaluatedAt: now,
      };

      const savedDoc = await TechnicalExamEvaluation.findOneAndUpdate(
        query,
        { $set: updateData },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      results.push({
        studentId: item.studentId,
        evaluationId: savedDoc._id.toString(),
        percentage: savedDoc.percentage,
        isPassed: savedDoc.isPassed,
        evaluatorName: finalEvaluatorName
      });
    }

    revalidatePath('/admin/examinations/technical');
    revalidatePath('/admin/examinations');

    return {
      success: true,
      count: results.length,
      evaluations: results,
      message: `Se guardaron exitosamente ${results.length} evaluaciones técnicas para el evaluador ${finalEvaluatorName}.`
    };
  } catch (error) {
    console.error('Error al guardar notas de tatami en base de datos:', error);
    return { success: false, error: error.message || 'Error al persistir notas en la base de datos.' };
  }
}

/**
 * Obtener todas las evaluaciones individuales de todos los Senseis para un examen/tatami,
 * agrupadas por estudiante para calcular promedios cruzados y recopilar observaciones.
 */
export async function getAllSenseiEvaluationsForTatami({ dojoId, syllabusId: _syllabusId = null, studentIds = null, callId = null }) {
  try {
    await dbConnect();

    if (!dojoId || !mongoose.Types.ObjectId.isValid(dojoId)) {
      return { success: false, error: 'ID de Dojo inválido' };
    }

    const query = {};
    if (callId && mongoose.Types.ObjectId.isValid(callId)) {
      query.$or = [{ callId: new mongoose.Types.ObjectId(callId) }, { callId: String(callId) }];
    } else if (dojoId && mongoose.Types.ObjectId.isValid(dojoId)) {
      query.dojoId = new mongoose.Types.ObjectId(dojoId);
    }
    if (Array.isArray(studentIds) && studentIds.length > 0) {
      query.studentId = { $in: studentIds.map(id => new mongoose.Types.ObjectId(id)) };
    }

    const allEvals = await TechnicalExamEvaluation.find(query).sort({ evaluatorName: 1, updatedAt: -1 }).lean();

    // Agrupar por studentId
    const byStudent = {};

    allEvals.forEach(ev => {
      const sId = ev.studentId.toString();
      if (!byStudent[sId]) {
        byStudent[sId] = {
          studentId: sId,
          studentName: ev.studentName,
          studentRank: ev.studentRank,
          targetRank: ev.targetRank,
          syllabusId: ev.syllabusId,
          syllabusName: ev.syllabusName,
          evaluations: []
        };
      }
      byStudent[sId].evaluations.push({
        evaluationId: ev._id.toString(),
        evaluatorName: ev.evaluatorName || ev.evaluatorSenseiName || 'Sensei',
        evaluatorEmail: ev.evaluatorEmail,
        scores: ev.scores || {},
        techniqueAverages: ev.techniqueAverages || {},
        grades: ev.grades || [],
        observations: ev.observations || {},
        phaseNotes: ev.phaseNotes || {},
        notes: ev.notes || '',
        percentage: Number(ev.percentage) || 0,
        isPassed: Boolean(ev.isPassed),
        evaluatedAt: ev.evaluatedAt ? ev.evaluatedAt.toISOString() : null,
      });
    });

    return {
      success: true,
      byStudent
    };
  } catch (error) {
    console.error('Error al obtener evaluaciones de todos los senseis:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Helper interno para invocar Google Gemini API con modelos vigentes (gemini-3.5-flash-lite -> gemini-3.5-flash -> alias latest)
 */
async function callGeminiApiWithFallback(prompt, { jsonMode = false, maxOutputTokens = 700, temperature = 0.2 } = {}) {
  const geminiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY || '').trim();
  if (!geminiKey) return null;

  const modelsToTry = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-lite-latest', 'gemini-flash-latest'];
  for (const modelName of modelsToTry) {
    try {
      const generationConfig = {
        temperature,
        maxOutputTokens,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {})
      };

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig
          })
        }
      );

      if (!response.ok) {
        console.warn(`Gemini (${modelName}) devolvió HTTP ${response.status}; probando respaldo.`);
        continue;
      }

      const data = await response.json();
      const generatedText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (generatedText && generatedText.trim().length > 2) {
        return { text: generatedText.trim(), model: modelName };
      }
    } catch (err) {
      console.warn(`Error al invocar Gemini (${modelName}):`, err?.message || err);
    }
  }
  return null;
}

/**
 * Calcula una huella SHA-256 determinista sobre todas las notas escritas, observaciones
 * y estrellas de los Senseis convocados para un aspirante.
 * Si ningún Sensei agregó/editó notas ni cambió estrellas, la huella es idéntica y la IA NO resincroniza.
 */
function computeStudentAiSourceHash(convokedEvals = []) {
  const normalized = (Array.isArray(convokedEvals) ? convokedEvals : [])
    .map(ev => {
      const email = getCanonicalEvaluatorEmail(ev?.evaluatorEmail, ev?.evaluatorName) || String(ev?.evaluatorName || '').trim().toLowerCase();
      const rawPhaseNotes = ev?.phaseNotes || {};
      const phaseNotes = {
        kihon: String(rawPhaseNotes.kihon || '').trim(),
        kata: String(rawPhaseNotes.kata || '').trim(),
        kata_2: String(rawPhaseNotes.kata_2 || '').trim(),
        kumite: String(rawPhaseNotes.kumite || '').trim(),
        aspectos: String(rawPhaseNotes.aspectos || '').trim()
      };
      const observations = Object.entries(ev?.observations || {})
        .map(([k, v]) => [String(k), String(v || '').trim()])
        .filter(([, v]) => v.length > 0)
        .sort(([a], [b]) => a.localeCompare(b));
      const scores = Object.entries(ev?.scores || {})
        .map(([k, v]) => [String(k), Number(v)])
        .filter(([, v]) => Number.isFinite(v) && v > 0)
        .map(([k, v]) => [k, Math.round(v * 100) / 100])
        .sort(([a], [b]) => a.localeCompare(b));
      return { email, phaseNotes, observations, scores };
    })
    .sort((a, b) => a.email.localeCompare(b.email));

  return crypto
    .createHash('sha256')
    .update(JSON.stringify(normalized))
    .digest('hex');
}

function hasNonEmptyPhaseBullets(bulletsObj) {
  if (!bulletsObj || typeof bulletsObj !== 'object') return false;
  const k = Array.isArray(bulletsObj.kihon) ? bulletsObj.kihon.map(b => extractBulletText(b)).filter(Boolean).length : 0;
  const ka = Array.isArray(bulletsObj.kata) ? bulletsObj.kata.map(b => extractBulletText(b)).filter(Boolean).length : 0;
  const ku = Array.isArray(bulletsObj.kumite) ? bulletsObj.kumite.map(b => extractBulletText(b)).filter(Boolean).length : 0;
  return (k + ka + ku) > 0;
}

/**
 * Síntesis inteligente con IA de las observaciones de todos los Senseis (solo Administrador).
 * Enruta toda la generación IA a través de Google Gemini API (GEMINI_API_KEY, proyecto 435925709887)
 * con respaldo automático al motor determinista ISKF basado en estrellas reales de MongoDB.
 */
export async function synthesizeSenseiObservationsWithAI({
  studentName,
  targetRank,
  syllabusName = 'Temario Oficial ISKF',
  averagedPercentage = 0,
  _isPassed = false,
  senseiObservations = [], // Array of { evaluatorName, techniqueName, observation }
  scores = {},             // Map of criteria scores (e.g. { "kihon_piernas_0": 7.5, "kata_kata_2": 8 })
  techniqueAverages = {},  // Map of technique scores (e.g. { "tech-01": 7.5 })
  techniques = [],         // Techniques from syllabus
  technicalAspects = []    // Aspects from syllabus
}) {
  try {
    const session = await auth();
    if (!session?.user || session.user.role !== 'admin') {
      return {
        success: false,
        code: 'FORBIDDEN',
        error: 'Solo un usuario con rol de Administrador puede generar resúmenes con IA.'
      };
    }

    const validNotes = senseiObservations.filter(o => o.observation && String(o.observation).trim().length > 0);
    const pct = Number(averagedPercentage) || 0;

    // 1. Resolver nombres específicos de Kata, Kumite y postura del cinturón evaluado
    const kataName = getKataForRank(targetRank, techniques);
    const kumiteName = getKumiteForRank(targetRank, techniques);
    const primaryStance = getPrimaryStance(targetRank, techniques);

    // 2. Analizar promedios y falencias por técnica y criterio según estrellas
    const nonPerfectTechs = [];
    const lowTechs = [];
    const moderateTechs = [];

    Object.entries(techniqueAverages || {}).forEach(([techId, val]) => {
      if (typeof val !== 'number') return;
      const normalized = val <= 10 ? val * 10 : val;
      const tObj = (techniques || []).find(t => t.id === techId);
      const tName = tObj?.name || techId;
      const tGroup = (tObj?.group || tObj?.phase || 'kihon').toLowerCase();
      const techItem = { id: techId, name: tName, group: tGroup, score: normalized, stars: Math.round((normalized / 10) * 10) / 10 };

      if (normalized < 100) nonPerfectTechs.push(techItem);
      if (normalized < 70) lowTechs.push(techItem);
      else if (normalized < 90) moderateTechs.push(techItem);
    });

    // Analizar TODOS los criterios específicos calificados con estrellas menores a 9★ (< 90%),
    // con respaldo automático < 10★ para aspirantes de alto rendimiento (todo >= 9★)
    const buildCriteriaMarginList = (threshold) => {
      const list = [];
      Object.entries(scores || {}).forEach(([scoreKey, val]) => {
        const rawNum = Number(val);
        if (!Number.isFinite(rawNum) || rawNum <= 0) return;
        const starsVal = rawNum > 10 ? Math.round((rawNum / 10) * 10) / 10 : Math.round(rawNum * 10) / 10;
        const normalized = Math.round(starsVal * 10);
        if (starsVal >= threshold) return;

        const meta = resolveCriterionMetaFromKey(scoreKey, technicalAspects, techniques);
        const matchedPointText = meta.criterionText || scoreKey.replace(/_/g, ' ');
        list.push({
          key: scoreKey,
          techniqueName: meta.categoryLabel || (meta.phase === 'kata' ? kataName : meta.phase === 'kumite' ? kumiteName : 'Kihon'),
          categoryKey: meta.categoryKey,
          categoryLabel: meta.categoryLabel,
          group: meta.phase,
          phase: meta.phase,
          stars: starsVal,
          avgStars: starsVal,
          score: normalized,
          criterion: matchedPointText
        });
      });
      list.sort((a, b) => a.avgStars - b.avgStars);
      return list;
    };

    let criteriaMarginList = buildCriteriaMarginList(9);
    if (criteriaMarginList.length === 0) {
      criteriaMarginList = buildCriteriaMarginList(10);
    }

    // 3. Preparar contexto para la IA
    const notesSummaryText = validNotes.length > 0
      ? validNotes.map((item) => `[${item.techniqueName || 'Observación'}]: "${item.observation}"`).join('\n')
      : 'No se redactaron notas textuales. La evaluación se realizó mediante la escala oficial de estrellas por criterio del temario.';

    const lowTechsDesc = lowTechs.length > 0
      ? lowTechs.map(t => `- ${t.name} (${t.group}): ${t.stars}/10 estrellas (${t.score}%). Falla crítica en ejecución.`).join('\n')
      : 'Ninguna técnica en nivel crítico.';

    const moderateTechsDesc = moderateTechs.length > 0
      ? moderateTechs.map(t => `- ${t.name} (${t.group}): ${t.stars}/10 estrellas (${t.score}%). Margen de mejora correctivo.`).join('\n')
      : 'Sin técnicas adicionales en rango intermedio.';

    const criteriaMarginDesc = criteriaMarginList.length > 0
      ? criteriaMarginList.map(c => `- [${c.group.toUpperCase()} - ${c.techniqueName}]: ${c.stars}/10 estrellas en "${c.criterion}".`).join('\n')
      : 'Todos los criterios evaluados alcanzaron 10/10 estrellas.';

    const prompt = `Analiza la evaluación técnica del karateca ${studentName} para el grado de ${targetRank} (${syllabusName}), con una calificación final de ${pct}% (sobre 100%):

INFORMACIÓN REAL DEL TEMARIO Y CALIFICACIONES DEL ASPIRANTE:
- Grado aspirado: ${targetRank}
- Kata oficial del grado: ${kataName}
- Combate oficial del grado: ${kumiteName}
- Postura base: ${primaryStance}
- Calificación consolidada: ${pct}%
- Técnicas con calificación baja (<7 estrellas / <70%):
${lowTechsDesc}
- Técnicas con calificación intermedia (7 a 8.5 estrellas):
${moderateTechsDesc}
- Criterios específicos del temario calificados por debajo del máximo de estrellas:
${criteriaMarginDesc}

OBSERVACIONES ESCRITAS POR EVALUADORES:
${notesSummaryText}

REGLAS OBLIGATORIAS:
1. 100% CORRECTIVO (PROHIBIDAS FELICITACIONES O ADULACIONES):
   - Queda terminantemente PROHIBIDO incluir halagos, felicitaciones o complacencia ("excelente", "sobresaliente", "gran actitud", "actitud ejemplar", "felicitaciones", "muy buen desempeño").
   - Todo punto debe ser estrictamente técnico y correctivo para el progreso marcial del aspirante.
2. FIDELIDAD ESTRICTA A LAS ESTRELLAS Y NOTAS REALES:
   - Basa tus viñetas EXCLUSIVAMENTE en las notas escritas y en los criterios específicos por estrellas listados arriba.
   - NO inventes fallas que no estén respaldadas por esas estrellas o comentarios.
3. SIN NOMBRES NI ATRIBUCIÓN:
   - NUNCA menciones nombres de Senseis, ni "según el tribunal", ni "los evaluadores".
4. TONO SEGÚN PUNTAJE:
   - Si algún criterio o fase está por debajo de 7 estrellas (<70%), sé firme y prioritario en señalar la corrección biomecánica obligatoria.
   - Para criterios entre 7 y 9.5 estrellas, enfoca la viñeta en el ajuste técnico fino necesario para subir al nivel superior.
5. Formato OBLIGATORIO: Lista con viñetas (*), una por línea, máximo 6 viñetas concisas y accionables.`;

    // 4. Invocar Google Gemini API (gemini-3.5-flash-lite -> gemini-3.5-flash -> alias latest)
    const geminiResult = await callGeminiApiWithFallback(prompt, { jsonMode: false, maxOutputTokens: 550, temperature: 0.2 });
    if (geminiResult?.text && geminiResult.text.length > 10) {
      return {
        success: true,
        summary: geminiResult.text,
        source: 'gemini',
        model: geminiResult.model
      };
    }

    // 5. Motor Heurístico y Semántico de Nivel 1 (respaldo offline conectado a estrellas reales de MongoDB + notas escritas)
    const kihonNotes = validNotes
      .filter(n => {
        const t = (n.techniqueName || '').toLowerCase();
        return t.includes('kihon') || t.includes('dachi') || t.includes('zuki') || t.includes('uke') || t.includes('geri') || t.includes('básic');
      })
      .map(n => ({ evaluatorName: n.evaluatorName, note: n.observation }));

    const kataNotes = validNotes
      .filter(n => (n.techniqueName || '').toLowerCase().includes('kata') || (n.techniqueName || '').toLowerCase().includes('shodan') || (n.techniqueName || '').toLowerCase().includes('heian'))
      .map(n => ({ evaluatorName: n.evaluatorName, note: n.observation }));

    const kumiteNotes = validNotes
      .filter(n => (n.techniqueName || '').toLowerCase().includes('kumite') || (n.techniqueName || '').toLowerCase().includes('gohon') || (n.techniqueName || '').toLowerCase().includes('combate'))
      .map(n => ({ evaluatorName: n.evaluatorName, note: n.observation }));

    validNotes.forEach(n => {
      const lowerObs = (n.observation || '').toLowerCase();
      const inK = kihonNotes.some(x => x.note === n.observation);
      const inKa = kataNotes.some(x => x.note === n.observation);
      const inKu = kumiteNotes.some(x => x.note === n.observation);
      if (!inK && !inKa && !inKu) {
        if (lowerObs.includes('kata') || lowerObs.includes('karategui') || lowerObs.includes('embusen') || lowerObs.includes('mirada')) {
          kataNotes.push({ evaluatorName: n.evaluatorName, note: n.observation });
        } else if (lowerObs.includes('kumite') || lowerObs.includes('combate') || lowerObs.includes('distancia') || lowerObs.includes('guardia') || lowerObs.includes('respiracion')) {
          kumiteNotes.push({ evaluatorName: n.evaluatorName, note: n.observation });
        } else {
          kihonNotes.push({ evaluatorName: n.evaluatorName, note: n.observation });
        }
      }
    });

    const kihonAspectScores = criteriaMarginList.filter(c => c.group === 'kihon');
    const kataAspectScores = criteriaMarginList.filter(c => c.group === 'kata');
    const kumiteAspectScores = criteriaMarginList.filter(c => c.group === 'kumite');

    const synK = synthesizePhaseBulletsWithAI({
      phase: 'kihon',
      notesList: kihonNotes,
      techniqueScores: nonPerfectTechs.filter(t => t.group === 'kihon'),
      aspectScores: kihonAspectScores,
      phaseAverage: pct,
      targetRank
    });
    const synKa = synthesizePhaseBulletsWithAI({
      phase: 'kata',
      notesList: kataNotes,
      techniqueScores: nonPerfectTechs.filter(t => t.group === 'kata'),
      aspectScores: kataAspectScores,
      phaseAverage: pct,
      targetRank
    });
    const synKu = synthesizePhaseBulletsWithAI({
      phase: 'kumite',
      notesList: kumiteNotes,
      techniqueScores: nonPerfectTechs.filter(t => t.group === 'kumite'),
      aspectScores: kumiteAspectScores,
      phaseAverage: pct,
      targetRank
    });

    const combinedList = [];
    synK.forEach(b => {
      const txt = extractBulletText(b);
      if (txt && txt !== '[object Object]') combinedList.push(`* ${txt}`);
    });
    synKa.forEach(b => {
      const txt = extractBulletText(b);
      if (txt && txt !== '[object Object]') combinedList.push(`* ${txt}`);
    });
    synKu.forEach(b => {
      const txt = extractBulletText(b);
      if (txt && txt !== '[object Object]') combinedList.push(`* ${txt}`);
    });

    if (combinedList.length === 0) {
      combinedList.push(`* Kihon: Mantener la máxima profundidad y asentamiento del talón en ${primaryStance} para sostener el estándar técnico en el siguiente grado.`);
      combinedList.push(`* Kata (${kataName}): Fijar la mirada de Chakugan sin titubeos tras cada técnica y sostener el Zanshin hasta la orden oficial.`);
      combinedList.push(`* Combate (${kumiteName}): Acelerar la salida de contraataque inmediatamente tras el bloqueo preservando la guardia de Kamae.`);
    }

    const synthesizedVerdict = combinedList.join('\n');

    return {
      success: true,
      summary: synthesizedVerdict,
      source: 'star-engine'
    };
  } catch (error) {
    console.error('Error al sintetizar observaciones con IA:', error);
    return {
      success: false,
      error: error.message || 'Error al procesar la síntesis con IA.'
    };
  }
}

/**
 * Motor interno compartido para sintetizar viñetas correctivas por fase (Kihon / Kata / Kumite)
 * de un estudiante, con detección de cambios por huella SHA-256 (`aiSourceHash`) y enrutamiento
 * unificado a Google Gemini (`gemini-3.5-flash-lite` -> `gemini-3.5-flash` -> alias latest).
 */
async function _synthesizeStudentPhaseBulletsCore({
  call,
  student,
  allEvals = [],
  rawDbSyllabi = [],
  existingCons = null,
  gradeConfigDoc = null,
  starThreshold = 9,
  persistToDb = false,
  force = false,
  consolidatedBy = 'Comisión Técnica ISKF'
}) {
  const callIdStr = String(call._id || call.id);
  const studentIdStr = String(student._id || student.id);
  const callObjId = new mongoose.Types.ObjectId(callIdStr);
  const studentObjId = new mongoose.Types.ObjectId(studentIdStr);

  // Filtrar estrictamente evaluaciones pertenecientes a los Senseis convocados oficialmente en esta convocatoria
  const convokedCanonicalSet = new Set(
    (call.evaluators || []).map(e => getCanonicalEvaluatorEmail(e.email, e.name)).filter(Boolean)
  );
  const convokedEvalsMap = new Map();
  allEvals.forEach(ev => {
    const cEmail = getCanonicalEvaluatorEmail(ev.evaluatorEmail, ev.evaluatorName);
    if (convokedCanonicalSet.size > 0 && !convokedCanonicalSet.has(cEmail)) return;
    if (!convokedEvalsMap.has(cEmail)) {
      convokedEvalsMap.set(cEmail, ev);
    }
  });
  const convokedEvals = Array.from(convokedEvalsMap.values());

  if (convokedEvals.length === 0) {
    return {
      success: false,
      code: 'NO_EVALS',
      error: 'Este aspirante aún no tiene calificaciones sincronizadas por los Senseis convocados.'
    };
  }

  // Huella determinista de todas las notas escritas + estrellas actuales
  const currentSourceHash = computeStudentAiSourceHash(convokedEvals);

  // Si no se fuerza regeneración, existe huella idéntica y ya hay comentarios guardados -> NO resincronizar
  if (
    !force &&
    existingCons?.aiSourceHash &&
    existingCons.aiSourceHash === currentSourceHash &&
    hasNonEmptyPhaseBullets(existingCons.customPhaseBullets)
  ) {
    const cachedBullets = {
      kihon: (existingCons.customPhaseBullets.kihon || []).map(b => extractBulletText(b)).filter(Boolean),
      kata: (existingCons.customPhaseBullets.kata || []).map(b => extractBulletText(b)).filter(Boolean),
      kumite: (existingCons.customPhaseBullets.kumite || []).map(b => extractBulletText(b)).filter(Boolean)
    };
    return {
      success: true,
      skipped: true,
      unchanged: true,
      source: 'cached',
      model: null,
      phaseBullets: cachedBullets,
      aiSourceHash: currentSourceHash,
      manualNotesCount: 0,
      starCriteriaCount: 0,
      message: 'Sin comentarios ni estrellas nuevas; se conservaron los comentarios existentes intactos.'
    };
  }

  const aspirantMeta = (call.aspirants || []).find(a => String(a.studentId) === studentIdStr);
  const targetRank = aspirantMeta?.targetRank || student.targetRank || student.currentRank || '9° Kyu (Cinta Amarilla)';

  // Resolver temario exacto del estudiante desde MongoDB (call.syllabusSnapshots -> ExamSyllabi)
  const syllabiPool = [
    ...(Array.isArray(call.syllabusSnapshots) ? call.syllabusSnapshots : []),
    ...(Array.isArray(rawDbSyllabi) ? rawDbSyllabi : [])
  ];
  const matchedSyllabus = findSyllabusForStudent(syllabiPool, { ...student, targetRank }) || syllabiPool[0] || null;
  const techniques = Array.isArray(matchedSyllabus?.techniques) ? matchedSyllabus.techniques : [];
  const technicalAspects = Array.isArray(matchedSyllabus?.technicalAspects) ? matchedSyllabus.technicalAspects : [];

  const kataName = getKataForRank(targetRank, techniques);
  const kumiteName = getKumiteForRank(targetRank, techniques);

  // Extraer notas manuales reales por fase (incluyendo phaseNotes y observations por técnica si existen)
  const kihonNotes = [];
  const kataNotes = [];
  const kumiteNotes = [];

  convokedEvals.forEach(ev => {
    const evName = ev.evaluatorName || 'Sensei';
    const pn = ev.phaseNotes || {};
    if (pn.kihon && String(pn.kihon).trim()) kihonNotes.push({ evaluatorName: evName, note: String(pn.kihon).trim() });
    const kataCombined = [pn.kata, pn.kata_2].map(v => String(v || '').trim()).filter(Boolean).join('\n');
    if (kataCombined) kataNotes.push({ evaluatorName: evName, note: kataCombined });
    if (pn.kumite && String(pn.kumite).trim()) kumiteNotes.push({ evaluatorName: evName, note: String(pn.kumite).trim() });

    // También incluir notas en `observations` (por técnica/fase) si no están duplicadas en phaseNotes
    Object.entries(ev.observations || {}).forEach(([obsKey, obsVal]) => {
      const text = String(obsVal || '').trim();
      if (!text) return;
      const lk = String(obsKey).toLowerCase();
      if (lk.includes('kata') || lk.includes('heian') || lk.includes('tekki') || lk.includes('bassai') || lk.includes('-ka')) {
        if (!kataNotes.some(n => n.note === text)) kataNotes.push({ evaluatorName: evName, note: text });
      } else if (lk.includes('kumite') || lk.includes('gohon') || lk.includes('sanbon') || lk.includes('ippon') || lk.includes('-ku')) {
        if (!kumiteNotes.some(n => n.note === text)) kumiteNotes.push({ evaluatorName: evName, note: text });
      } else {
        if (!kihonNotes.some(n => n.note === text)) kihonNotes.push({ evaluatorName: evName, note: text });
      }
    });
  });

  // Extraer criterios reales de MongoDB por estrellas (< starThreshold, con fallback < 10★ en extractAspectScoresFromEvaluations)
  const kihonAspects = extractAspectScoresFromEvaluations({
    evaluations: convokedEvals,
    phase: 'kihon',
    techniques,
    technicalAspects,
    starThreshold
  });
  const kataAspects = extractAspectScoresFromEvaluations({
    evaluations: convokedEvals,
    phase: 'kata',
    techniques,
    technicalAspects,
    starThreshold
  });
  const kumiteAspects = extractAspectScoresFromEvaluations({
    evaluations: convokedEvals,
    phase: 'kumite',
    techniques,
    technicalAspects,
    starThreshold
  });

  const calcPhaseAvg = (pKey) => {
    const vals = convokedEvals
      .map(ev => ev.phaseScores?.[pKey] ?? ev.phaseAverages?.[pKey])
      .filter(v => typeof v === 'number' && v > 0)
      .map(v => (v <= 10 ? v * 10 : v));
    return vals.length > 0 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  };

  const avgKihon = calcPhaseAvg('kihon');
  const avgKata = calcPhaseAvg('kata');
  const avgKumite = calcPhaseAvg('kumite');

  // Nivel 1 determinista como base garantizada
  const baseKihon = synthesizePhaseBulletsWithAI({
    phase: 'kihon',
    notesList: kihonNotes,
    aspectScores: kihonAspects,
    phaseAverage: avgKihon,
    targetRank,
    starThreshold,
    maxStarBullets: 3
  });
  const baseKata = synthesizePhaseBulletsWithAI({
    phase: 'kata',
    notesList: kataNotes,
    aspectScores: kataAspects,
    phaseAverage: avgKata,
    targetRank,
    specificKataName: kataName,
    starThreshold,
    maxStarBullets: 3
  });
  const baseKumite = synthesizePhaseBulletsWithAI({
    phase: 'kumite',
    notesList: kumiteNotes,
    aspectScores: kumiteAspects,
    phaseAverage: avgKumite,
    targetRank,
    starThreshold,
    maxStarBullets: 3
  });

  const manualNotesCount = kihonNotes.length + kataNotes.length + kumiteNotes.length;
  const starCriteriaCount = kihonAspects.length + kataAspects.length + kumiteAspects.length;

  let finalBullets = {
    kihon: baseKihon.map(b => b.text).filter(Boolean),
    kata: baseKata.map(b => b.text).filter(Boolean),
    kumite: baseKumite.map(b => b.text).filter(Boolean)
  };
  let source = 'star-engine';
  let modelUsed = null;

  // Nivel 2: Síntesis unificada a través de Google Gemini API (gemini-3.5-flash-lite -> fallback)
  if (manualNotesCount > 0 || starCriteriaCount > 0) {
    const formatPhaseBlock = (label, avg, notes, aspects) => {
      const notesTxt = notes.length > 0
        ? notes.map(n => `  - Nota escrita: "${n.note.trim()}"`).join('\n')
        : '  - Sin notas escritas.';
      const starsTxt = aspects.length > 0
        ? aspects.slice(0, 6).map(a => `  - Criterio (${a.avgStars}/10★): ${a.categoryLabel ? `[${a.categoryLabel}] ` : ''}${a.criterion}`).join('\n')
        : '  - Sin criterios por debajo del umbral de estrellas.';
      return `${label} (Promedio: ${avg !== null ? `${avg}%` : 'N/D'}):\n${notesTxt}\n${starsTxt}`;
    };

    const jsonPrompt = `Sintetiza en español marcial profesional (Karate-Do Shotokan ISKF Costa Rica) los puntos técnicos a corregir para el aspirante ${student.name} al grado ${targetRank} (Kata: ${kataName}, Combate: ${kumiteName}).

EVIDENCIA REAL REGISTRADA EN EL EXAMEN (ÚNICA FUENTE PERMITIDA):
${formatPhaseBlock('KIHON', avgKihon, kihonNotes, kihonAspects)}

${formatPhaseBlock('KATA', avgKata, kataNotes, kataAspects)}

${formatPhaseBlock('KUMITE', avgKumite, kumiteNotes, kumiteAspects)}

REGLAS ESTRICTAS (OBLIGATORIAS):
1. 100% CORRECTIVO: Queda terminantemente PROHIBIDO incluir felicitaciones, halagos, cumplidos o frases complacientes ("excelente", "muy bien", "gran actitud", "sobresaliente", "felicidades").
2. FIDELIDAD TOTAL: Redacta viñetas ÚNICAMENTE con base en las notas escritas y los criterios por estrellas mostrados arriba. Si una fase no tiene notas ni criterios con estrellas bajas, devuelve [] para esa fase.
3. SIN ATRIBUCIÓN: Nunca menciones nombres de Senseis, ni "el tribunal", ni "los evaluadores", ni puntajes numéricos de estrellas dentro del texto.
4. CONCISIÓN Y UNIFICACIÓN: Deduplica ideas repetidas entre notas y estrellas. Máximo 3 o 4 viñetas claras, directas y biomecánicas por fase, sin prefijos como "•", "*", "-" ni "Ajuste técnico:".
5. RESPUESTA EXCLUSIVAMENTE EN JSON VÁLIDO con este esquema exacto:
{"kihon": ["..."], "kata": ["..."], "kumite": ["..."]}`;

    const parseAiPhaseJson = (rawText) => {
      if (!rawText) return null;
      try {
        const cleaned = rawText.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();
        const parsed = JSON.parse(cleaned);
        if (!parsed || typeof parsed !== 'object') return null;
        const cleanList = (arr) =>
          Array.isArray(arr)
            ? arr
                .map(s => String(s || '').replace(/^[•*\-\s]+/, '').trim())
                .filter(s => s.length > 4)
                .slice(0, 4)
            : [];
        return {
          kihon: cleanList(parsed.kihon),
          kata: cleanList(parsed.kata),
          kumite: cleanList(parsed.kumite)
        };
      } catch {
        return null;
      }
    };

    const geminiRes = await callGeminiApiWithFallback(jsonPrompt, { jsonMode: true, maxOutputTokens: 800, temperature: 0.2 });
    const parsedGemini = parseAiPhaseJson(geminiRes?.text);

    if (parsedGemini && (parsedGemini.kihon.length + parsedGemini.kata.length + parsedGemini.kumite.length > 0)) {
      finalBullets = {
        kihon: parsedGemini.kihon.length > 0 ? parsedGemini.kihon : finalBullets.kihon,
        kata: parsedGemini.kata.length > 0 ? parsedGemini.kata : finalBullets.kata,
        kumite: parsedGemini.kumite.length > 0 ? parsedGemini.kumite : finalBullets.kumite
      };
      source = 'gemini';
      modelUsed = geminiRes.model;
    }
  }

  if (persistToDb) {
    const combinedAnalysis = [
      ...finalBullets.kihon.map(t => `* [Kihon] ${t}`),
      ...finalBullets.kata.map(t => `* [Kata] ${t}`),
      ...finalBullets.kumite.map(t => `* [Kumite] ${t}`)
    ].join('\n');

    if (existingCons?._id) {
      await TechnicalExamConsolidation.findByIdAndUpdate(existingCons._id, {
        $set: {
          customPhaseBullets: finalBullets,
          aiConsolidatedSummary: combinedAnalysis,
          aiAnalysis: combinedAnalysis,
          observations: combinedAnalysis,
          aiSourceHash: currentSourceHash
        }
      });
    } else {
      const activePhaseVals = [avgKihon, avgKata, avgKumite].filter(v => typeof v === 'number' && v > 0);
      const pctVals = convokedEvals.map(e => Number(e.percentage || 0)).filter(v => v > 0);
      const baseTech = activePhaseVals.length > 0
        ? Math.round(activePhaseVals.reduce((a, b) => a + b, 0) / activePhaseVals.length)
        : (pctVals.length > 0 ? Math.round(pctVals.reduce((a, b) => a + b, 0) / pctVals.length) : 0);
      const minPassingScore = getMinPassingScore(targetRank, gradeConfigDoc);
      const verdict = evaluateTechnicalExamVerdict({
        kihonScore: avgKihon,
        kataScore: avgKata,
        kumiteScore: avgKumite,
        finalScore: baseTech,
        targetRank,
        minPassingScore
      });

      await TechnicalExamConsolidation.findOneAndUpdate(
        { callId: callObjId, studentId: studentObjId },
        {
          $set: {
            callId: callObjId,
            studentId: studentObjId,
            studentName: student.name || aspirantMeta?.studentName || 'Estudiante',
            studentRank: student.currentRank || aspirantMeta?.currentRank || '10° Kyu (Cinta Blanca)',
            targetRank,
            promotedRank: targetRank,
            dojoId: new mongoose.Types.ObjectId(call.dojoId || student.dojoId),
            dojoName: call.dojoName || '',
            syllabusId: matchedSyllabus?._id ? String(matchedSyllabus._id) : '',
            syllabusName: matchedSyllabus?.name || 'Temario Oficial ISKF',
            evaluators: convokedEvals.map(ev => ({
              evaluatorName: ev.evaluatorName || 'Sinodal',
              evaluatorEmail: ev.evaluatorEmail || '',
              percentage: Number(ev.percentage || 0),
              isPassed: Number(ev.percentage || 0) >= minPassingScore
            })),
            evaluatorCount: convokedEvals.length,
            phaseScores: {
              ...(avgKihon !== null ? { kihon: avgKihon } : {}),
              ...(avgKata !== null ? { kata: avgKata } : {}),
              ...(avgKumite !== null ? { kumite: avgKumite } : {})
            },
            technicalPercentage: baseTech,
            overallPercentage: baseTech,
            finalGrade: baseTech,
            officialVerdict: verdict.label,
            isPassed: verdict.isPassed,
            customPhaseBullets: finalBullets,
            aiConsolidatedSummary: combinedAnalysis,
            aiAnalysis: combinedAnalysis,
            observations: combinedAnalysis,
            aiSourceHash: currentSourceHash,
            consolidatedBy,
            status: 'oficializado',
            consolidatedAt: new Date()
          }
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    }

    MEMORY_CACHE.tribunalProgress.delete(callIdStr);
  }

  return {
    success: true,
    skipped: false,
    unchanged: false,
    source,
    model: modelUsed,
    phaseBullets: finalBullets,
    aiSourceHash: currentSourceHash,
    manualNotesCount,
    starCriteriaCount,
    message:
      source === 'gemini'
        ? `Síntesis generada con Gemini IA (${modelUsed}) usando ${manualNotesCount} nota(s) y ${starCriteriaCount} criterio(s) por estrellas.`
        : `Síntesis generada por Motor Técnico ISKF usando ${manualNotesCount} nota(s) y ${starCriteriaCount} criterio(s) por estrellas (<${starThreshold}★).`
  };
}

/**
 * Nivel 2 — Síntesis estructurada por fase (Kihon / Kata / Kumite) para el Monitor del Tribunal (solo Administrador).
 * Lee directamente de MongoDB las evaluaciones de los Senseis convocados y el temario real del alumno,
 * verifica mediante huella SHA-256 si hay comentarios o estrellas nuevas (si no hay cambios, conserva intacto),
 * y sintetiza con Google Gemini (gemini-3.5-flash-lite) + respaldo del motor determinista por estrellas.
 */
export async function synthesizeStudentPhaseBulletsWithAI({
  callId,
  studentId,
  starThreshold = 9,
  persistToDb = false,
  force = false
}) {
  try {
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    if (!authCheck.ok) {
      return { success: false, code: authCheck.code, error: authCheck.error };
    }
    if (!authCheck.isAdmin) {
      return {
        success: false,
        code: 'FORBIDDEN',
        error: 'Solo un usuario con rol de Administrador puede generar o resumir comentarios con IA.'
      };
    }

    if (!callId || !mongoose.Types.ObjectId.isValid(callId) || !studentId || !mongoose.Types.ObjectId.isValid(studentId)) {
      return { success: false, error: 'Identificadores de convocatoria o estudiante inválidos.' };
    }

    await dbConnect();

    const callObjId = new mongoose.Types.ObjectId(callId);
    const studentObjId = new mongoose.Types.ObjectId(studentId);

    const [call, student, allEvals, rawDbSyllabi, existingCons, gradeConfigDoc] = await Promise.all([
      TechnicalExamCall.findById(callObjId).lean(),
      Student.findById(studentObjId).select('name currentRank targetRank dojoId').lean(),
      TechnicalExamEvaluation.find({
        $or: [{ callId: callObjId }, { callId: String(callId) }],
        studentId: studentObjId
      }).sort({ updatedAt: -1 }).lean(),
      getCachedAllSyllabi(),
      TechnicalExamConsolidation.findOne({
        callId: callObjId,
        studentId: studentObjId
      }).lean(),
      ExamGradeConfig.findOne().lean().catch(() => null)
    ]);

    if (!call || !student) {
      return { success: false, error: 'Convocatoria o estudiante no encontrado.' };
    }

    return await _synthesizeStudentPhaseBulletsCore({
      call,
      student,
      allEvals,
      rawDbSyllabi,
      existingCons,
      gradeConfigDoc,
      starThreshold,
      persistToDb,
      force,
      consolidatedBy: authCheck.user?.name || 'Comisión Técnica ISKF'
    });
  } catch (error) {
    console.error('Error en synthesizeStudentPhaseBulletsWithAI:', error);
    return {
      success: false,
      error: error?.message || 'Error al sintetizar observaciones por fase.'
    };
  }
}

/**
 * Guardar el dictamen consolidado final del tribunal en MongoDB
 */
export async function saveConsolidatedVerdict({
  callId = null,
  studentId,
  studentName,
  studentRank,
  targetRank,
  dojoId,
  dojoName,
  syllabusId,
  syllabusName,
  evaluators = [],
  averagedScores = {},
  averagedTechniqueScores = {},
  phaseScores = {},
  phaseAdjustments = {},
  writtenScore = null,
  technicalPercentage,
  martialAdjustment = 0,
  martialAdjustmentReason = '',
  finalComments = '',
  customPhaseBullets = null,
  overallPercentage = 0,
  isPassed,
  rawObservationsByTechnique = {},
  aiConsolidatedSummary = '',
  aiSourceHash = null,
  consolidatedBy = 'Comisión Técnica ISKF'
}) {
  try {
    const session = await auth();
    if (!session?.user || (session.user.role !== 'admin' && session.user.role !== 'editor')) {
      return { success: false, error: 'No tienes permisos para oficializar actas de examen.' };
    }

    await dbConnect();

    if (!studentId || !mongoose.Types.ObjectId.isValid(studentId)) {
      return { success: false, error: 'ID de estudiante inválido.' };
    }

    if (!dojoId || !mongoose.Types.ObjectId.isValid(dojoId)) {
      return { success: false, error: 'ID de Dojo inválido.' };
    }

    const query = callId && mongoose.Types.ObjectId.isValid(callId)
      ? {
          callId: new mongoose.Types.ObjectId(callId),
          studentId: new mongoose.Types.ObjectId(studentId)
        }
      : {
          studentId: new mongoose.Types.ObjectId(studentId),
          ...(syllabusId ? { syllabusId: String(syllabusId) } : {})
        };

    // Fetch syllabus snapshot if an ID is provided
    const syllabusDoc = syllabusId && mongoose.Types.ObjectId.isValid(syllabusId)
      ? await ExamSyllabus.findById(syllabusId).lean()
      : null;

    // Sanitizar nota opcional de examen escrito (null si está en blanco -> no afecta promedio ni veredicto)
    const sanitizedWrittenScore =
      writtenScore !== null &&
      writtenScore !== undefined &&
      writtenScore !== '' &&
      Number.isFinite(Number(writtenScore))
        ? Math.min(100, Math.max(0, Math.round(Number(writtenScore))))
        : null;

    // Cálculo marcial consolidado: si se proporcionan phaseScores (y opcionalmente writtenScore), el promedio se calcula automáticamente
    let finalOverall = Number(overallPercentage) || 0;
    const activePhaseVals = [phaseScores?.kihon, phaseScores?.kata, phaseScores?.kumite]
      .filter(v => typeof v === 'number' && !isNaN(v) && v > 0);
    if (sanitizedWrittenScore !== null) {
      activePhaseVals.push(sanitizedWrittenScore);
    }

    if (activePhaseVals.length > 0) {
      finalOverall = Math.round(activePhaseVals.reduce((a, b) => a + b, 0) / activePhaseVals.length);
    } else {
      const baseTechnical = technicalPercentage !== undefined
        ? Number(technicalPercentage)
        : (Number(overallPercentage) || 0);
      const adj = Number(martialAdjustment) || 0;
      finalOverall = Math.min(100, Math.max(0, Math.round(baseTechnical + adj)));
    }

    const baseTechnicalScore = technicalPercentage !== undefined
      ? Number(technicalPercentage)
      : finalOverall;
    const computedAdjustment = martialAdjustment !== undefined && martialAdjustment !== 0
      ? Number(martialAdjustment)
      : (finalOverall - baseTechnicalScore);

    let minPassingScore = 70;
    try {
      const gConf = await ExamGradeConfig.findOne().lean();
      minPassingScore = getMinPassingScore(targetRank, gConf);
    } catch {
      minPassingScore = 70;
    }

    const verdict = evaluateTechnicalExamVerdict({
      kihonScore: phaseScores?.kihon,
      kataScore: phaseScores?.kata,
      kumiteScore: phaseScores?.kumite,
      writtenScore: sanitizedWrittenScore,
      finalScore: finalOverall,
      targetRank,
      minPassingScore
    });
    const passed = isPassed !== undefined && verdict.failedPhasesCount === 0
      ? Boolean(isPassed)
      : verdict.isPassed;
    const resolvedOfficialVerdict = verdict.failedPhasesCount > 0
      ? verdict.label
      : (passed ? 'Aprobado' : 'Reprobado');

    const sanitizedCustomPhaseBullets = customPhaseBullets && typeof customPhaseBullets === 'object'
      ? {
          kihon: Array.isArray(customPhaseBullets.kihon)
            ? customPhaseBullets.kihon.map(b => extractBulletText(b)).filter(Boolean)
            : [],
          kata: Array.isArray(customPhaseBullets.kata)
            ? customPhaseBullets.kata.map(b => extractBulletText(b)).filter(Boolean)
            : [],
          kumite: Array.isArray(customPhaseBullets.kumite)
            ? customPhaseBullets.kumite.map(b => extractBulletText(b)).filter(Boolean)
            : []
        }
      : null;

    const updateData = {
      ...(callId && mongoose.Types.ObjectId.isValid(callId) ? { callId: new mongoose.Types.ObjectId(callId) } : {}),
      studentId: new mongoose.Types.ObjectId(studentId),
      studentName: studentName || 'Estudiante',
      studentRank: studentRank || '10° Kyu (Cinta Blanca)',
      targetRank: targetRank || '10° Kyu (Cinta Blanca)',
      dojoId: new mongoose.Types.ObjectId(dojoId),
      dojoName: dojoName || '',
      syllabusId: syllabusId ? String(syllabusId) : '',
      syllabusName: syllabusName || 'Temario Oficial ISKF',
      evaluators: evaluators || [],
      evaluatorCount: evaluators.length || 1,
      averagedScores: averagedScores || {},
      averagedTechniqueScores: averagedTechniqueScores || {},
      phaseScores: phaseScores || {},
      phaseAdjustments: phaseAdjustments || {},
      writtenScore: sanitizedWrittenScore,
      technicalPercentage: baseTechnicalScore,
      martialAdjustment: computedAdjustment,
      martialAdjustmentReason: String(martialAdjustmentReason || '').trim(),
      finalComments: String(finalComments || '').trim(),
      ...(sanitizedCustomPhaseBullets ? { customPhaseBullets: sanitizedCustomPhaseBullets } : {}),
      overallPercentage: finalOverall,
      finalGrade: finalOverall,
      officialVerdict: resolvedOfficialVerdict,
      isPassed: passed,
      rawObservationsByTechnique: rawObservationsByTechnique || {},
      aiConsolidatedSummary: String(aiConsolidatedSummary || '').trim(),
      ...(aiSourceHash ? { aiSourceHash: String(aiSourceHash).trim() } : {}),
      consolidatedBy: consolidatedBy || session.user.name || 'Comisión Técnica ISKF',
      status: 'oficializado',
      consolidatedAt: new Date(),
      // Snapshot of the criteria (techniques and technical aspects) used for this exam
      criteriaSnapshot: syllabusDoc
        ? {
          techniques: syllabusDoc.techniques || [],
          technicalAspects: syllabusDoc.technicalAspects || [],
        }
        : {},
    };

    const doc = await TechnicalExamConsolidation.findOneAndUpdate(
      query,
      { $set: updateData },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    if (callId) {
      MEMORY_CACHE.tribunalProgress.delete(String(callId));
      revalidatePath(`/admin/examinations/technical/${callId}/monitor`);
    }
    revalidatePath('/admin/examinations/technical');
    revalidatePath('/admin/examinations');

    return {
      success: true,
      consolidationId: doc._id.toString(),
      summary: doc.aiConsolidatedSummary,
      message: 'Dictamen consolidado del tribunal guardado exitosamente en base de datos.'
    };
  } catch (error) {
    console.error('Error al guardar dictamen consolidado:', error);
    return { success: false, error: error.message || 'Error al persistir dictamen consolidado.' };
  }
}

/**
 * Obtener todos los dictámenes consolidados de un dojo y temario
 */
export async function getConsolidatedEvaluationsByDojo(dojoId, syllabusId = null) {
  try {
    await dbConnect();

    if (!dojoId || !mongoose.Types.ObjectId.isValid(dojoId)) {
      return [];
    }

    const query = { dojoId: new mongoose.Types.ObjectId(dojoId) };
    if (syllabusId) {
      query.syllabusId = String(syllabusId);
    }

    const consolidations = await TechnicalExamConsolidation.find(query).sort({ updatedAt: -1 }).lean();

    return consolidations.map(c => ({
      _id: c._id.toString(),
      id: c._id.toString(),
      studentId: c.studentId.toString(),
      studentName: c.studentName,
      studentRank: c.studentRank,
      targetRank: c.targetRank,
      dojoId: c.dojoId.toString(),
      dojoName: c.dojoName,
      syllabusId: c.syllabusId,
      syllabusName: c.syllabusName,
      evaluators: (c.evaluators || []).map(e => ({
        evaluatorName: String(e.evaluatorName || ''),
        evaluatorEmail: String(e.evaluatorEmail || ''),
        percentage: Number(e.percentage || 0),
        isPassed: Boolean(e.isPassed),
        evaluatedAt: e.evaluatedAt ? new Date(e.evaluatedAt).toISOString() : null
      })),
      evaluatorCount: c.evaluatorCount || 1,
      averagedScores: c.averagedScores || {},
      averagedTechniqueScores: c.averagedTechniqueScores || {},
      technicalPercentage: c.technicalPercentage !== undefined ? c.technicalPercentage : (c.overallPercentage || 0),
      martialAdjustment: c.martialAdjustment || 0,
      martialAdjustmentReason: c.martialAdjustmentReason || '',
      overallPercentage: c.overallPercentage || 0,
      isPassed: c.isPassed,
      rawObservationsByTechnique: c.rawObservationsByTechnique || {},
      aiConsolidatedSummary: c.aiConsolidatedSummary || '',
      criteriaSnapshot: c.criteriaSnapshot || null,
      consolidatedBy: c.consolidatedBy,
      status: c.status,
      isUnlocked: Boolean(c.isUnlocked && (c.schedules || []).length > 0),
      consolidatedAt: c.consolidatedAt ? c.consolidatedAt.toISOString() : null,
      updatedAt: c.updatedAt ? c.updatedAt.toISOString() : null,
    }));
  } catch (error) {
    console.error('Error al obtener dictámenes consolidados:', error);
    return [];
  }
}

/**
 * ============================================================================
 * ETAPA 1: CREAR CONVOCATORIA DE EXAMEN Y GENERAR ENLACE ÚNICO
 * ============================================================================
 */
export async function createTechnicalExamCall({
  dojoId,
  title = 'Convocatoria Oficial de Examen Técnico ISKF',
  examDate,
  isMultiDay = false,
  examEndDate = '',
  startTime = '09:00 AM',
  startTimeDay2 = '09:00 AM',
  location = '',
  notes = '',
  syllabusIds = [],
  evaluators = [],
  maxPerTanda = 6
}) {
  try {
    const session = await auth();
    if (!session?.user || (session.user.role !== 'admin' && session.user.role !== 'editor')) {
      return { success: false, error: 'No tienes permisos para crear convocatorias de examen.' };
    }

    await dbConnect();

    if (!dojoId || !mongoose.Types.ObjectId.isValid(dojoId)) {
      return { success: false, error: 'ID de Dojo inválido.' };
    }

    const dojo = await Dojo.findById(dojoId).lean();
    if (!dojo) {
      return { success: false, error: 'Dojo no encontrado.' };
    }

    // Helper para generar tokens criptográficos únicos de 32 caracteres por evaluador
    const generateSenseiToken = () => generateSecureEvaluatorToken();

    // Sensei Roy Gatjens (padre) es el Director Nacional de la ISKF y siempre preside el tribunal examinador
    const isGatjensDirector = (e) => {
      const n = String(e?.name || '').toLowerCase();
      const em = String(e?.email || '').toLowerCase();
      return (n.includes('gatjens') || em.includes('roygatjens')) && !n.includes('lee') && !em.includes('roylee');
    };

    // Regla reglamentaria ISKF: El Sensei titular / dueño del dojo a evaluar NO puede ser evaluador de sus propios alumnos
    const isOwnerOfDojo = (e) => {
      if (!e || !dojo) return false;
      const normalize = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^sensei\s+/, '').trim();
      const eName = normalize(e?.name);
      const dSensei = normalize(dojo?.sensei);
      const eEmail = String(e?.email || '').toLowerCase().trim();
      const dEmail = String(dojo?.email || '').toLowerCase().trim();
      if (dSensei && eName && (dSensei === eName || dSensei.includes(eName) || eName.includes(dSensei))) return true;
      if (eEmail && dEmail && eEmail === dEmail) return true;
      return false;
    };

    const providedEvaluators = (Array.isArray(evaluators) && evaluators.length > 0) ? evaluators : [];
    const validEvaluators = providedEvaluators.filter(e => !isOwnerOfDojo(e));
    const existingRoy = validEvaluators.find(isGatjensDirector);
    const otherEvaluators = validEvaluators.filter(e => !isGatjensDirector(e));

    const royEvaluator = {
      name: 'Sensei Roy Gatjens',
      email: existingRoy?.email && existingRoy.email.includes('@') ? existingRoy.email.trim() : 'roygatjens@iskf.cr',
      role: 'Director Nacional / Sinodal Principal',
      token: existingRoy?.token || generateSenseiToken('Sensei Roy Gatjens', 'roygatjens@iskf.cr')
    };

    const formattedOthers = otherEvaluators.slice(0, 4).map((e, idx) => ({
      name: String(e.name || '').trim(),
      email: String(e.email || '').trim(),
      role: String(e.role || `Sinodal ${idx + 2}`).trim(),
      token: e.token || generateSenseiToken(e.name, e.email)
    }));

    const defaultEvaluators = [royEvaluator, ...formattedOthers];

    // Token seguro único de 32 caracteres hexadecimales para el enlace público del dojo
    const accessToken = crypto.randomBytes(16).toString('hex');
    // PIN de mesa de 6 dígitos generado automáticamente con la convocatoria
    const evaluatorPin = generateEvaluatorPin();

    // Capturar snapshot inmutable de los temarios vigentes para salvaguardar históricos
    let syllabusSnapshots = [];
    const targetSyllabusIds = Array.isArray(syllabusIds) && syllabusIds.length > 0
      ? syllabusIds.filter(id => mongoose.Types.ObjectId.isValid(id))
      : [];

    if (targetSyllabusIds.length > 0) {
      const foundSyllabi = await ExamSyllabus.find({ _id: { $in: targetSyllabusIds } }).lean();
      syllabusSnapshots = foundSyllabi.map(s => ({
        syllabusId: s._id.toString(),
        targetRank: s.targetRank,
        name: s.name,
        techniques: s.techniques || [],
        technicalAspects: s.technicalAspects || [],
        version: s.version || 1
      }));
    } else {
      const allActiveSyllabi = await ExamSyllabus.find({ isActive: { $ne: false } }).lean();
      syllabusSnapshots = allActiveSyllabi.map(s => ({
        syllabusId: s._id.toString(),
        targetRank: s.targetRank,
        name: s.name,
        techniques: s.techniques || [],
        technicalAspects: s.technicalAspects || [],
        version: s.version || 1
      }));
    }

    const newCall = await TechnicalExamCall.create({
      title: title.trim(),
      dojoId: dojo._id,
      dojoName: dojo.name,
      dojoSensei: dojo.sensei || '',
      examDate: examDate ? String(examDate).trim() : new Date().toISOString().split('T')[0],
      isMultiDay: Boolean(isMultiDay),
      examEndDate: examEndDate ? String(examEndDate).trim() : '',
      startTime: String(startTime).trim() || '09:00 AM',
      startTimeDay2: String(startTimeDay2 || '09:00 AM').trim(),
      location: location ? String(location).trim() : (dojo.location || ''),
      accessToken,
      evaluatorPin,
      evaluatorPinUpdatedAt: new Date(),
      status: 'convocado',
      isUnlocked: false,
      syllabusIds: syllabusIds || [],
      syllabusSnapshots,
      evaluators: defaultEvaluators,
      schedules: [],
      aspirants: [],
      maxPerTanda: Number(maxPerTanda) > 0 ? Number(maxPerTanda) : 6,
      notes: notes ? String(notes).trim() : '',
      createdBy: session.user.name || 'Comisión Técnica ISKF',
    });

    const safeCall = {
      _id: newCall._id.toString(),
      id: newCall._id.toString(),
      title: String(newCall.title || ''),
      dojoId: newCall.dojoId.toString(),
      dojoName: String(newCall.dojoName || ''),
      dojoSensei: String(newCall.dojoSensei || ''),
      examDate: String(newCall.examDate || ''),
      isMultiDay: Boolean(newCall.isMultiDay),
      examEndDate: String(newCall.examEndDate || ''),
      startTime: String(newCall.startTime || '09:00 AM'),
      startTimeDay2: String(newCall.startTimeDay2 || '09:00 AM'),
      location: String(newCall.location || ''),
      accessToken: String(newCall.accessToken || ''),
      evaluatorPin: String(newCall.evaluatorPin || evaluatorPin),
      status: String(newCall.status || 'convocado'),
      isUnlocked: false,
      aspirantsCount: 0,
      evaluatorCount: defaultEvaluators.length,
      schedulesCount: 0,
      evaluators: defaultEvaluators.map(e => ({
        name: String(e.name || ''),
        email: String(e.email || ''),
        role: String(e.role || 'Sinodal'),
        token: String(e.token || '')
      })),
      schedules: [],
      aspirants: [],
      syllabusIds: (newCall.syllabusIds || []).map(String),
      syllabusSnapshots: syllabusSnapshots.map(s => ({
        syllabusId: String(s.syllabusId || ''),
        targetRank: String(s.targetRank || ''),
        name: String(s.name || ''),
        techniques: (s.techniques || []).map(t => ({
          id: String(t.id || ''),
          name: String(t.name || ''),
          group: String(t.group || ''),
          repetitions: Number(t.repetitions) || 3,
          notes: String(t.notes || '')
        })),
        technicalAspects: (s.technicalAspects || []).map(a => ({
          id: String(a.id || ''),
          category: String(a.category || ''),
          title: String(a.title || ''),
          points: serializeAspectPoints(a.points)
        })),
        version: Number(s.version) || 1
      })),
      maxPerTanda: Number(newCall.maxPerTanda) || 6,
      notes: String(newCall.notes || ''),
      createdAt: newCall.createdAt ? newCall.createdAt.toISOString() : new Date().toISOString()
    };

    revalidatePath('/admin/examinations/technical');
    revalidatePath('/admin/examinations');

    return {
      success: true,
      callId: safeCall.id,
      accessToken: safeCall.accessToken,
      link: `/convocatoria/${safeCall.accessToken}`,
      call: safeCall,
      message: 'Convocatoria creada exitosamente. Comparta el enlace con el Sensei del Dojo.'
    };
  } catch (error) {
    console.error('Error al crear convocatoria de examen:', error);
    return { success: false, error: error.message || 'Error al crear la convocatoria.' };
  }
}

/**
 * ============================================================================
 * ETAPA 2: OBTENER CONVOCATORIA POR TOKEN PARA EL SENSEI DEL DOJO
 * ============================================================================
 */
export async function getTechnicalExamCallByToken(accessToken) {
  try {
    await dbConnect();

    if (!accessToken || typeof accessToken !== 'string') {
      return { success: false, error: 'Token de convocatoria inválido.' };
    }

    const call = await TechnicalExamCall.findOne({ accessToken: accessToken.trim() }).lean();
    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada o el enlace ha expirado.' };
    }

    // Cargar todos los alumnos activos del Dojo
    const students = await Student.find({
      dojoId: call.dojoId,
      status: 'active'
    }).sort({ name: 1 }).lean();

    // Cargar los temarios: priorizar el snapshot histórico de la convocatoria si existe
    let syllabi = [];
    if (Array.isArray(call.syllabusSnapshots) && call.syllabusSnapshots.length > 0) {
      syllabi = call.syllabusSnapshots;
    } else {
      syllabi = await ExamSyllabus.find({ isActive: { $ne: false } }).sort({ sortOrder: 1, name: 1 }).lean();
    }

    // Cargar configuración de costos/aranceles del dojo
    let costConfig = null;
    try {
      const costRes = await getExamCostConfig(call.dojoId ? call.dojoId.toString() : null);
      if (costRes?.success) {
        costConfig = costRes.config;
      }
    } catch (costErr) {
      console.debug('Error obteniendo costos para la convocatoria:', costErr);
    }

    const callPayload = {
      success: true,
      costConfig,
      call: {
        _id: call._id.toString(),
        id: call._id.toString(),
        title: call.title,
        dojoId: call.dojoId.toString(),
        dojoName: call.dojoName,
        dojoSensei: call.dojoSensei,
        examDate: call.examDate,
        isMultiDay: Boolean(call.isMultiDay),
        examEndDate: call.examEndDate || '',
        startTime: call.startTime,
        startTimeDay2: call.startTimeDay2 || '09:00 AM',
        location: call.location,
        accessToken: call.accessToken,
        status: call.status,
        isUnlocked: Boolean(call.isUnlocked && (call.schedules || []).length > 0),
        syllabusIds: call.syllabusIds || [],
        syllabusSnapshots: (call.syllabusSnapshots || []).map(s => ({
          syllabusId: String(s.syllabusId || s._id || ''),
          targetRank: String(s.targetRank || ''),
          name: String(s.name || ''),
          version: Number(s.version) || 1,
          techniques: (s.techniques || []).map(t => ({
            id: String(t.id || ''),
            name: String(t.name || ''),
            group: String(t.group || ''),
            repetitions: Number(t.repetitions) || 3,
            notes: String(t.notes || '')
          })),
          technicalAspects: (s.technicalAspects || []).map(a => ({
            id: String(a.id || ''),
            category: String(a.category || ''),
            title: String(a.title || ''),
            points: serializeAspectPoints(a.points)
          }))
        })),
        evaluators: (call.evaluators || []).map(ev => ({
          name: ev.name || '',
          email: ev.email || '',
          role: ev.role || 'Sinodal'
        })),
        paidStudentIds: (call.paidStudentIds || []).map(String),
        schedules: (call.schedules || []).map((sc, scIdx) => ({
          id: sc._id ? sc._id.toString() : (sc.id || `tanda_${scIdx}`),
          blockName: sc.blockName || '',
          startTime: sc.startTime || '',
          endTime: sc.endTime || '',
          day: Number(sc.day) === 2 ? 2 : 1,
          targetRanks: sc.targetRanks || [],
          studentIds: (sc.studentIds || []).map(id => id.toString()),
          status: sc.status || 'pendiente'
        })),
        aspirants: (call.aspirants || []).map(a => ({
          studentId: a.studentId.toString(),
          studentName: a.studentName || '',
          currentRank: a.currentRank || '',
          targetRank: a.targetRank || '',
          scheduleBlock: a.scheduleBlock || '',
          examDay: Number(a.examDay) === 2 ? 2 : 1,
          promotedAt: a.promotedAt ? a.promotedAt.toISOString() : null,
        })),
        maxPerTanda: call.maxPerTanda || 6,
        notes: call.notes || '',
        createdAt: call.createdAt ? call.createdAt.toISOString() : null,
        updatedAt: call.updatedAt ? call.updatedAt.toISOString() : null,
      },
      students: students.map(s => ({
        _id: s._id.toString(),
        id: s._id.toString(),
        name: s.name,
        birthDate: s.birthDate ? s.birthDate.toISOString() : null,
        currentRank: s.currentRank,
        dojoId: s.dojoId ? s.dojoId.toString() : '',
        dojoName: s.dojoName || '',
        photo: s.photo || '',
        notes: s.notes || '',
        positiveAspects: s.positiveAspects || '',
        hasSpecialCondition: Boolean(s.hasSpecialCondition),
        specialCondition: s.specialCondition || '',
        isPromotedForExam: Boolean(s.isPromotedForExam),
        promotedAt: s.promotedAt ? s.promotedAt.toISOString() : null,
      })),
      syllabi: syllabi.map(syl => ({
        _id: (syl._id || syl.syllabusId || '').toString(),
        id: (syl._id || syl.syllabusId || '').toString(),
        name: String(syl.name || ''),
        targetRank: String(syl.targetRank || ''),
        karanType: String(syl.karanType || ''),
        minimumScore: Number(syl.minimumScore) || 70,
        version: Number(syl.version) || 1,
        techniques: (syl.techniques || []).map(t => ({
          id: String(t.id || ''),
          name: String(t.name || ''),
          group: String(t.group || ''),
          repetitions: Number(t.repetitions) || 3,
          notes: String(t.notes || '')
        })),
        technicalAspects: (syl.technicalAspects || []).map(a => ({
          id: String(a.id || ''),
          category: String(a.category || ''),
          title: String(a.title || ''),
          points: serializeAspectPoints(a.points)
        }))
      }))
    };
    return JSON.parse(JSON.stringify(callPayload));
  } catch (error) {
    console.error('Error al obtener convocatoria por token:', error);
    return { success: false, error: 'Ocurrió un error al cargar la convocatoria.' };
  }
}

/**
 * Polling reactivo y eficiente para la vista pública de tandas en tiempo real.
 * Si el documento no ha cambiado según su updatedAt, responde inmediatamente con { unchanged: true }.
 */
export async function getTandasLiveUpdateByToken(accessToken, lastUpdatedAt = null) {
  try {
    await dbConnect();

    if (!accessToken || typeof accessToken !== 'string') {
      return { success: false, error: 'Token de convocatoria inválido.' };
    }

    const header = await TechnicalExamCall.findOne(
      { accessToken: accessToken.trim() },
      { _id: 1, updatedAt: 1 }
    ).lean();

    if (!header) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    const currentUpdatedAt = header.updatedAt ? new Date(header.updatedAt).toISOString() : null;

    if (lastUpdatedAt && currentUpdatedAt && lastUpdatedAt === currentUpdatedAt) {
      return {
        success: true,
        unchanged: true,
        updatedAt: currentUpdatedAt
      };
    }

    const fullRes = await getTechnicalExamCallByToken(accessToken);
    return {
      ...fullRes,
      unchanged: false,
      updatedAt: currentUpdatedAt
    };
  } catch (error) {
    console.error('Error en getTandasLiveUpdateByToken:', error);
    return { success: false, error: 'Error al verificar actualizaciones en tiempo real.' };
  }
}

export const getBloquesLiveUpdateByToken = getTandasLiveUpdateByToken;

/**
 * ============================================================================
 * ETAPA 2: PROMOCIONAR / DESMARCAR ALUMNO PARA EL PADRÓN DE EXAMEN
 * ============================================================================
 */
export async function toggleStudentPromotionForCall({
  callId,
  studentId,
  isPromoted,
  targetRank = '',
  scheduleBlock = ''
}) {
  try {
    await dbConnect();

    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }
    if (!studentId || !mongoose.Types.ObjectId.isValid(studentId)) {
      return { success: false, error: 'ID de estudiante inválido.' };
    }

    const student = await Student.findById(studentId);
    if (!student) {
      return { success: false, error: 'Estudiante no encontrado.' };
    }

    // Actualizar bandera en el modelo de estudiante
    student.isPromotedForExam = Boolean(isPromoted);
    student.promotedAt = isPromoted ? new Date() : null;
    await student.save();

    // Actualizar el padrón de aspirantes en la convocatoria
    const call = await TechnicalExamCall.findById(callId);
    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    if (!Array.isArray(call.aspirants)) {
      call.aspirants = [];
    }

    const existingIndex = call.aspirants.findIndex(
      a => a.studentId.toString() === studentId.toString()
    );

    if (isPromoted) {
      const existingExamDay = (existingIndex >= 0 && call.aspirants[existingIndex]?.examDay)
        ? call.aspirants[existingIndex].examDay
        : 1;

      const resolvedTarget = (targetRank && !isSameRank(targetRank, student.currentRank))
        ? targetRank
        : (getNextRank(student.currentRank) || student.currentRank);

      const aspirantData = {
        studentId: student._id,
        studentName: student.name,
        currentRank: student.currentRank,
        targetRank: resolvedTarget,
        scheduleBlock: scheduleBlock || '',
        examDay: existingExamDay,
        promotedAt: new Date(),
      };

      if (existingIndex >= 0) {
        call.aspirants[existingIndex] = aspirantData;
      } else {
        call.aspirants.push(aspirantData);
      }
    } else {
      if (existingIndex >= 0) {
        call.aspirants.splice(existingIndex, 1);
      }
    }

    await call.save();

    revalidatePath(`/convocatoria/${call.accessToken}`);
    revalidatePath(`/tandas/${call.accessToken}`);
    revalidatePath('/admin/examinations/technical');

    return {
      success: true,
      isPromoted: Boolean(isPromoted),
      aspirantsCount: call.aspirants.length,
      message: isPromoted
        ? `${student.name} fue agregado(a) al Padrón Oficial de Examen.`
        : `${student.name} fue retirado(a) del Padrón de Examen.`
    };
  } catch (error) {
    console.error('Error al alternar promoción de estudiante:', error);
    return { success: false, error: error.message || 'Error al actualizar promoción del aspirante.' };
  }
}

/**
 * Traslada a un estudiante entre el Día 1 y el Día 2 de una convocatoria multifecha.
 * Garantiza exclusión mutua estricta: un karateca asignado a un día no aparece en el otro día.
 * Además, lo remueve automáticamente de cualquier tanda configurada en el día anterior.
 */
export async function transferStudentExamDay({ callId, studentId, targetDay = 1 }) {
  try {
    await dbConnect();
    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }
    if (!studentId || !mongoose.Types.ObjectId.isValid(studentId)) {
      return { success: false, error: 'ID de estudiante inválido.' };
    }

    const dayNum = Number(targetDay) === 2 ? 2 : 1;
    const call = await TechnicalExamCall.findById(callId);
    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    let studentName = '';
    if (Array.isArray(call.aspirants)) {
      for (const a of call.aspirants) {
        if (a.studentId?.toString() === studentId.toString()) {
          a.examDay = dayNum;
          studentName = a.studentName || '';
          break;
        }
      }
    }

    // Exclusión mutua en tandas: remover al estudiante de cualquier tanda del otro día
    if (Array.isArray(call.schedules)) {
      for (const tanda of call.schedules) {
        const tDay = Number(tanda.day) === 2 ? 2 : 1;
        if (tDay !== dayNum && Array.isArray(tanda.studentIds)) {
          tanda.studentIds = tanda.studentIds.filter(id => id.toString() !== studentId.toString());
        }
      }
    }

    await call.save();

    revalidatePath(`/convocatoria/${call.accessToken}`);
    revalidatePath(`/tandas/${call.accessToken}`);
    revalidatePath('/admin/examinations/technical');

    return {
      success: true,
      studentId: studentId.toString(),
      studentName,
      targetDay: dayNum,
      message: `${studentName || 'Karateca'} trasladado(a) exitosamente al Día ${dayNum}.`
    };
  } catch (error) {
    console.error('Error al transferir estudiante entre días:', error);
    return { success: false, error: error.message || 'Error al trasladar de día.' };
  }
}

/**
 * Traslada en lote a múltiples karatecas entre Día 1 y Día 2.
 */
export async function batchTransferStudentsExamDay({ callId, studentIds = [], targetDay = 1 }) {
  try {
    await dbConnect();
    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }
    if (!Array.isArray(studentIds) || studentIds.length === 0) {
      return { success: false, error: 'Lista de estudiantes vacía.' };
    }

    const dayNum = Number(targetDay) === 2 ? 2 : 1;
    const idsStr = studentIds.map(String);
    const call = await TechnicalExamCall.findById(callId);
    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    if (Array.isArray(call.aspirants)) {
      for (const a of call.aspirants) {
        if (idsStr.includes(a.studentId?.toString())) {
          a.examDay = dayNum;
        }
      }
    }

    // Exclusión mutua: removerlos de tandas del otro día
    if (Array.isArray(call.schedules)) {
      for (const tanda of call.schedules) {
        const tDay = Number(tanda.day) === 2 ? 2 : 1;
        if (tDay !== dayNum && Array.isArray(tanda.studentIds)) {
          tanda.studentIds = tanda.studentIds.filter(id => !idsStr.includes(id.toString()));
        }
      }
    }

    await call.save();

    revalidatePath(`/convocatoria/${call.accessToken}`);
    revalidatePath(`/tandas/${call.accessToken}`);
    revalidatePath('/admin/examinations/technical');

    return {
      success: true,
      transferredCount: idsStr.length,
      targetDay: dayNum,
      message: `${idsStr.length} karateca(s) trasladados al Día ${dayNum} exitosamente.`
    };
  } catch (error) {
    console.error('Error en batchTransferStudentsExamDay:', error);
    return { success: false, error: error.message || 'Error al transferir estudiantes en lote.' };
  }
}

/**
 * ============================================================================
 * ETAPA 2: INSCRIPCIÓN RÁPIDA DE ALUMNO NUEVO DIRECTO AL PADRÓN
 * ============================================================================
 */
export async function quickRegisterStudentForCall({
  callId,
  dojoId,
  dojoName,
  name,
  birthDate,
  currentRank,
  targetRank = '',
  scheduleBlock = ''
}) {
  try {
    await dbConnect();

    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }
    if (!dojoId || !mongoose.Types.ObjectId.isValid(dojoId)) {
      return { success: false, error: 'ID de Dojo inválido.' };
    }
    if (!name || !name.trim()) {
      return { success: false, error: 'El nombre completo del karateca es obligatorio.' };
    }

    const newStudent = await Student.create({
      name: name.trim(),
      birthDate: birthDate ? new Date(birthDate) : new Date('2010-01-01'),
      currentRank: currentRank ? currentRank.trim() : '10° Kyu (Cinta Blanca)',
      dojoId: new mongoose.Types.ObjectId(dojoId),
      dojoName: dojoName ? dojoName.trim() : 'Dojo Afiliado ISKF',
      status: 'active',
      isPromotedForExam: true,
      promotedAt: new Date(),
    });

    const call = await TechnicalExamCall.findById(callId);
    if (call) {
      if (!Array.isArray(call.aspirants)) call.aspirants = [];
      call.aspirants.push({
        studentId: newStudent._id,
        studentName: newStudent.name,
        currentRank: newStudent.currentRank,
        targetRank: targetRank || newStudent.currentRank,
        scheduleBlock: scheduleBlock || '',
        promotedAt: new Date(),
      });
      await call.save();
    }

    revalidatePath(`/convocatoria/${call?.accessToken}`);
    revalidatePath('/admin/examinations/technical');

    return {
      success: true,
      student: {
        _id: newStudent._id.toString(),
        name: newStudent.name,
        currentRank: newStudent.currentRank,
        isPromotedForExam: true,
      },
      message: `${newStudent.name} registrado(a) e incorporado(a) al Padrón Oficial con éxito.`
    };
  } catch (error) {
    console.error('Error al registrar alumno rápido:', error);
    return { success: false, error: error.message || 'Error al inscribir al karateca.' };
  }
}

/**
 * ============================================================================
 * ETAPA 3: ACTUALIZAR HORARIOS PROGRAMADOS Y TRIBUNAL DE EVALUADORES
 * ============================================================================
 */
export async function updateExamCallSchedulesAndEvaluators({
  callId,
  schedules = [],
  evaluators = [],
  status = null,
  accessToken = null
}) {
  try {
    await dbConnect();

    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }

    const call = await TechnicalExamCall.findById(callId);
    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    // Verificar autorización: requiere sesión admin/editor activa en BD O accessToken válido de la convocatoria
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    const isAdminOrEditor = Boolean(authCheck.ok && (authCheck.isAdmin || authCheck.isEditor));
    const hasMatchingAccessToken = Boolean(accessToken && call.accessToken && String(accessToken).trim() === String(call.accessToken).trim());
    if (!isAdminOrEditor && !hasMatchingAccessToken) {
      return { success: false, error: 'No tienes permisos para modificar horarios o el tribunal de esta convocatoria.' };
    }

    if (Array.isArray(schedules)) {
      call.schedules = schedules;
    }

    // Solo admin/editor autenticados pueden modificar el tribunal evaluador (previene inyección de evaluadores desde enlace público)
    if (isAdminOrEditor && Array.isArray(evaluators) && evaluators.length > 0) {
      const dojo = await Dojo.findById(call.dojoId).lean();
      const isOwnerOfDojo = (e) => {
        if (!e || !dojo) return false;
        const normalize = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^sensei\s+/, '').trim();
        const eName = normalize(e?.name);
        const dSensei = normalize(dojo?.sensei);
        const eEmail = String(e?.email || '').toLowerCase().trim();
        const dEmail = String(dojo?.email || '').toLowerCase().trim();
        if (dSensei && eName && (dSensei === eName || dSensei.includes(eName) || eName.includes(dSensei))) return true;
        if (eEmail && dEmail && eEmail === dEmail) return true;
        return false;
      };

      // Tribunal de 1 a 5 evaluadores: Sensei Roy Gatjens (Director Nacional) siempre encabeza la mesa en la posición 0
      const isGatjensDirector = (e) => {
        const n = String(e?.name || '').toLowerCase();
        const em = String(e?.email || '').toLowerCase();
        return (n.includes('gatjens') || em.includes('roygatjens')) && !n.includes('lee') && !em.includes('roylee');
      };

      const validEvaluators = evaluators.filter(e => !isOwnerOfDojo(e));
      const existingRoy = validEvaluators.find(isGatjensDirector);
      const otherEvaluators = validEvaluators.filter(e => !isGatjensDirector(e));

      const royEvaluator = {
        name: 'Sensei Roy Gatjens',
        email: existingRoy?.email && existingRoy.email.includes('@') ? existingRoy.email.trim() : 'roygatjens@iskf.cr',
        role: 'Director Nacional / Sinodal Principal',
        token: existingRoy?.token || generateSecureEvaluatorToken()
      };

      const formattedOthers = otherEvaluators.slice(0, 4).map((e, idx) => ({
        name: String(e.name || '').trim(),
        email: String(e.email || '').trim(),
        role: String(e.role || `Sinodal ${idx + 2}`).trim(),
        token: e.token || generateSecureEvaluatorToken()
      }));

      call.evaluators = [royEvaluator, ...formattedOthers];
    }

    if (status && ['convocado', 'programado', 'en_tatami', 'cerrado'].includes(status)) {
      call.status = status;
    } else if (call.status === 'convocado' && schedules.length > 0) {
      call.status = 'programado';
    }

    if (!call.evaluatorPin || !/^\d{6}$/.test(String(call.evaluatorPin))) {
      call.evaluatorPin = generateEvaluatorPin();
      call.evaluatorPinUpdatedAt = new Date();
    }

    await call.save();
    MEMORY_CACHE.callsMeta.delete(String(call._id));
    MEMORY_CACHE.tribunalProgress.delete(String(call._id));
    MEMORY_CACHE.schedulesLatest.delete(String(call._id));

    revalidatePath(`/convocatoria/${call.accessToken}`);
    revalidatePath(`/tandas/${call.accessToken}`);
    revalidatePath('/admin/examinations/technical');

    return {
      success: true,
      status: call.status,
      isUnlocked: Boolean(call.isUnlocked),
      evaluatorCount: call.evaluators.length,
      evaluators: call.evaluators.map(e => ({
        name: e.name,
        email: e.email,
        role: e.role,
        ...(isAdminOrEditor ? { token: e.token } : {})
      })),
      scheduleCount: call.schedules.length,
      message: 'Horarios de atención y mesa de evaluadores actualizados exitosamente.'
    };
  } catch (error) {
    console.error('Error al actualizar horarios y tribunal:', error);
    return { success: false, error: error.message || 'Error al actualizar horarios y tribunal.' };
  }
}

/**
 * Desbloquear o bloquear el acceso a la mesa de evaluación y al monitor del tribunal
 * Permite garantizar que las tandas estén totalmente repartidas antes de habilitar tatami.
 */
export async function toggleExamCallLock({ callId, isUnlocked }) {
  try {
    const session = await auth();
    if (!session?.user || (session.user.role !== 'admin' && session.user.role !== 'editor')) {
      return { success: false, error: 'No tienes permisos para modificar el estado del examen.' };
    }

    await dbConnect();

    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }

    const call = await TechnicalExamCall.findById(callId);
    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    const nextUnlocked = Boolean(isUnlocked);
    call.isUnlocked = nextUnlocked;
    if (nextUnlocked) {
      if (call.status === 'convocado' || call.status === 'programado') {
        call.status = 'en_tatami';
      }
    } else {
      if (call.status === 'en_tatami') {
        call.status = (call.schedules && call.schedules.length > 0) ? 'programado' : 'convocado';
      }
    }

    await call.save();

    revalidatePath('/admin/examinations/technical');
    revalidatePath(`/convocatoria/${call.accessToken}`);

    return {
      success: true,
      callId: call._id.toString(),
      isUnlocked: call.isUnlocked,
      status: call.status,
      message: nextUnlocked
        ? '¡Evaluación y Monitor desbloqueados! El tatami está listo para calificar.'
        : 'Evaluación y Monitor bloqueados temporalmente para ajustar tandas.'
    };
  } catch (error) {
    console.error('Error al cambiar bloqueo de convocatoria:', error);
    return { success: false, error: error.message || 'Error al cambiar bloqueo de convocatoria.' };
  }
}

/**
 * ============================================================================
 * ETAPA 5: CIERRE OFICIAL DE CONVOCATORIA DE EXAMEN
 * ============================================================================
 */
export async function closeExamCall({ callId, force = false }) {
  try {
    const session = await auth();
    if (!session?.user || (session.user.role !== 'admin' && session.user.role !== 'editor')) {
      return { success: false, error: 'Solo el Sensei Administrador puede cerrar la convocatoria de examen.' };
    }

    await dbConnect();

    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }

    const callObjId = new mongoose.Types.ObjectId(callId);
    const call = await TechnicalExamCall.findById(callObjId).lean();

    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    if (call.status === 'cerrado') {
      return { success: false, error: 'La convocatoria ya se encuentra cerrada.' };
    }

    // Identificar aspirantes convocados
    const rawStudentIds = [
      ...(call.aspirants || []).map(a => a.studentId?.toString()),
      ...(call.schedules || []).flatMap(s => (s.studentIds || []).map(String))
    ].filter(Boolean);
    const uniqueStudentIds = [...new Set(rawStudentIds)].filter(id => mongoose.Types.ObjectId.isValid(id));

    // Si no es un cierre forzado explícito, verificar completitud estricta de Kihon y demás fases
    if (!force && uniqueStudentIds.length > 0) {
      const studentObjIds = uniqueStudentIds.map(id => new mongoose.Types.ObjectId(id));
      const students = await Student.find({ _id: { $in: studentObjIds } }).select('name currentRank targetRank').lean();
      const studentNameMap = new Map();
      students.forEach(s => studentNameMap.set(s._id.toString(), s.name));

      // Mapear técnicas esperadas de los temarios de la convocatoria
      const techGroupMap = {};
      let expectedKihon = 0;
      let expectedKata = 0;
      let expectedKumite = 0;

      (call.syllabusSnapshots || []).forEach(snap => {
        (snap.techniques || []).forEach(t => {
          if (t.id) {
            const grp = (t.group || t.phase || 'kihon').toLowerCase();
            techGroupMap[t.id] = grp;
            if (grp === 'kihon') expectedKihon++;
            else if (grp === 'kata') expectedKata++;
            else if (grp === 'kumite') expectedKumite++;
          }
        });
      });

      if (expectedKihon === 0) expectedKihon = 6;
      if (expectedKata === 0) expectedKata = 1;
      if (expectedKumite === 0) expectedKumite = 1;

      // Buscar evaluaciones registradas para esta convocatoria
      const evaluations = await TechnicalExamEvaluation.find({ callId: callObjId }).lean();

      // Analizar avance por alumno (agrupando evaluaciones)
      const studentKihonStatus = {};
      const studentKataStatus = {};
      const studentKumiteStatus = {};

      uniqueStudentIds.forEach(stId => {
        studentKihonStatus[stId] = { techs: new Set(), scores: 0 };
        studentKataStatus[stId] = { techs: new Set(), scores: 0 };
        studentKumiteStatus[stId] = { techs: new Set(), scores: 0 };
      });

      evaluations.forEach(ev => {
        const stId = ev.studentId?.toString();
        if (!stId || !studentKihonStatus[stId]) return;

        Object.entries(ev.scores || {}).forEach(([k, val]) => {
          if (typeof val !== 'number' || val <= 0) return;
          const prefix = k.split('_')[0];
          const grpFromMap = techGroupMap[prefix];
          if (grpFromMap === 'kata' || k.includes('_kata_') || prefix.includes('-ka') || k.startsWith('kata_')) {
            studentKataStatus[stId].scores++;
          } else if (grpFromMap === 'kumite' || k.includes('_kumite_') || prefix.includes('-ku') || k.startsWith('kumite_')) {
            studentKumiteStatus[stId].scores++;
          } else if (k.startsWith('aspect_') || k.startsWith('eval_aspect_') || k.includes('_aspectos_')) {
            // aspectos
          } else {
            studentKihonStatus[stId].scores++;
          }
        });

        Object.keys(ev.techniqueAverages || {}).forEach(techKey => {
          const grp = techGroupMap[techKey] || (techKey.includes('-ka') ? 'kata' : techKey.includes('-ku') ? 'kumite' : techKey.startsWith('aspect') ? 'aspectos' : 'kihon');
          if (grp === 'kihon') studentKihonStatus[stId].techs.add(techKey);
          else if (grp === 'kata') studentKataStatus[stId].techs.add(techKey);
          else if (grp === 'kumite') studentKumiteStatus[stId].techs.add(techKey);
        });

        if (ev.phaseNotes?.kihon) studentKihonStatus[stId].scores++;
        if (ev.phaseNotes?.kata) studentKataStatus[stId].scores++;
        if (ev.phaseNotes?.kumite) studentKumiteStatus[stId].scores++;
      });

      // Validar si Kihon y demás fases están completadas
      const pendingKihonStudents = [];
      const pendingKataStudents = [];
      const pendingKumiteStudents = [];

      uniqueStudentIds.forEach(stId => {
        const sName = studentNameMap.get(stId) || 'Aspirante sin nombre';
        const kStatus = studentKihonStatus[stId];
        const kaStatus = studentKataStatus[stId];
        const kuStatus = studentKumiteStatus[stId];

        const kihonIsDone = kStatus.techs.size >= expectedKihon || (kStatus.scores >= expectedKihon && kStatus.techs.size > 0);
        if (!kihonIsDone) {
          pendingKihonStudents.push({ id: stId, name: sName, evaluatedTechs: kStatus.techs.size, expectedTechs: expectedKihon });
        }

        const kataIsDone = kaStatus.techs.size >= expectedKata || (kaStatus.scores >= expectedKata && kaStatus.techs.size > 0);
        if (!kataIsDone) {
          pendingKataStudents.push({ id: stId, name: sName, evaluatedTechs: kaStatus.techs.size, expectedTechs: expectedKata });
        }

        const kumiteIsDone = kuStatus.techs.size >= expectedKumite || (kuStatus.scores >= expectedKumite && kuStatus.techs.size > 0);
        if (!kumiteIsDone) {
          pendingKumiteStudents.push({ id: stId, name: sName, evaluatedTechs: kuStatus.techs.size, expectedTechs: expectedKumite });
        }
      });

      if (pendingKihonStudents.length > 0 || pendingKataStudents.length > 0 || pendingKumiteStudents.length > 0) {
        const missingMessages = [];
        if (pendingKihonStudents.length > 0) {
          const names = pendingKihonStudents.map(p => p.name).join(', ');
          missingMessages.push(`🥋 Kihon incompleto (${uniqueStudentIds.length - pendingKihonStudents.length}/${uniqueStudentIds.length} completados): Faltan ${names}`);
        }
        if (pendingKataStudents.length > 0) {
          const names = pendingKataStudents.map(p => p.name).join(', ');
          missingMessages.push(`🥋 Kata incompleto (${uniqueStudentIds.length - pendingKataStudents.length}/${uniqueStudentIds.length} completados): Faltan ${names}`);
        }
        if (pendingKumiteStudents.length > 0) {
          const names = pendingKumiteStudents.map(p => p.name).join(', ');
          missingMessages.push(`🥋 Kumite incompleto (${uniqueStudentIds.length - pendingKumiteStudents.length}/${uniqueStudentIds.length} completados): Faltan ${names}`);
        }

        return {
          success: false,
          isIncomplete: true,
          totalStudents: uniqueStudentIds.length,
          pendingKihonCount: pendingKihonStudents.length,
          pendingKataCount: pendingKataStudents.length,
          pendingKumiteCount: pendingKumiteStudents.length,
          pendingKihonStudents,
          pendingKataStudents,
          pendingKumiteStudents,
          error: `No se puede cerrar el examen porque las evaluaciones técnicas están incompletas:\n\n${missingMessages.join('\n')}`
        };
      }
    }

    const updatedCall = await TechnicalExamCall.findByIdAndUpdate(
      callId,
      {
        $set: {
          status: 'cerrado',
          closedAt: new Date(),
          closedForced: Boolean(force)
        }
      },
      { new: true }
    );

    if (!updatedCall) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    revalidatePath(`/convocatoria/${updatedCall.accessToken}`);
    revalidatePath('/admin/examinations/technical');
    revalidatePath('/admin/examinations');

    return {
      success: true,
      closedAt: updatedCall.closedAt.toISOString(),
      closedForced: Boolean(force),
      message: force
        ? 'Convocatoria de examen cerrada de forma forzada por el administrador.'
        : 'Convocatoria de examen cerrada oficialmente. Se ha finalizado la mesa de evaluación.'
    };
  } catch (error) {
    console.error('Error al cerrar convocatoria de examen:', error);
    return { success: false, error: error.message || 'Error al cerrar la convocatoria.' };
  }
}

/**
 * Reabrir convocatoria de examen para continuar evaluando
 */
export async function reopenExamCall({ callId, targetStatus = 'en_tatami' }) {
  try {
    const session = await auth();
    if (!session?.user || (session.user.role !== 'admin' && session.user.role !== 'editor')) {
      return { success: false, error: 'Solo el Sensei Administrador puede reabrir la convocatoria de examen.' };
    }

    await dbConnect();

    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }

    const validStatuses = ['convocado', 'programado', 'en_tatami'];
    const newStatus = validStatuses.includes(targetStatus) ? targetStatus : 'en_tatami';

    const call = await TechnicalExamCall.findByIdAndUpdate(
      callId,
      {
        $set: {
          status: newStatus,
          closedAt: null,
          reopenedAt: new Date()
        }
      },
      { new: true }
    );

    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    revalidatePath(`/convocatoria/${call.accessToken}`);
    revalidatePath('/admin/examinations/technical');
    revalidatePath('/admin/examinations');

    return {
      success: true,
      newStatus: call.status,
      message: `Convocatoria de examen reabierta exitosamente (estado: ${call.status}). El tribunal examinador puede continuar con la evaluación.`
    };
  } catch (error) {
    console.error('Error al reabrir convocatoria de examen:', error);
    return { success: false, error: error.message || 'Error al reabrir la convocatoria.' };
  }
}

/**
 * ============================================================================
 * ELIMINAR CONVOCATORIA DE EXAMEN
 * ============================================================================
 */
export async function deleteExamCall({ callId }) {
  try {
    const session = await auth();
    if (!session?.user || (session.user.role !== 'admin' && session.user.role !== 'editor')) {
      return { success: false, error: 'No tienes permisos para eliminar la convocatoria de examen.' };
    }

    await dbConnect();

    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }

    const call = await TechnicalExamCall.findByIdAndDelete(callId);
    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    revalidatePath('/admin/examinations/technical');
    revalidatePath('/admin/examinations');

    return {
      success: true,
      message: 'Convocatoria de examen eliminada exitosamente.'
    };
  } catch (error) {
    console.error('Error al eliminar convocatoria de examen:', error);
    return { success: false, error: error.message || 'Error al eliminar la convocatoria.' };
  }
}

/**
 * Obtener convocatorias de examen por dojo
 */
export async function getExamCallsByDojo(dojoId) {
  try {
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    if (!authCheck.ok) {
      return [];
    }
    const canSeeSecrets = authCheck.isAdmin || authCheck.isEditor;

    await dbConnect();

    const query = (dojoId && dojoId !== 'all' && mongoose.Types.ObjectId.isValid(dojoId))
      ? { dojoId: new mongoose.Types.ObjectId(dojoId) }
      : {};

    const calls = await TechnicalExamCall.find(query)
      .select('-syllabusSnapshots')
      .sort({ createdAt: -1 })
      .lean();

    // Asegurar que convocatorias antiguas sin evaluatorPin reciban uno de 6 dígitos
    const enrichedCalls = await Promise.all(
      calls.map(async (c) => {
        if (canSeeSecrets && (!c.evaluatorPin || !/^\d{6}$/.test(String(c.evaluatorPin)))) {
          c.evaluatorPin = await ensureCallEvaluatorPin(c, TechnicalExamCall);
        }
        return c;
      })
    );

    return enrichedCalls.map(c => ({
      _id: c._id.toString(),
      id: c._id.toString(),
      title: c.title,
      dojoId: c.dojoId.toString(),
      dojoName: c.dojoName,
      dojoSensei: c.dojoSensei || '',
      examDate: c.examDate,
      isMultiDay: Boolean(c.isMultiDay),
      examEndDate: c.examEndDate || '',
      startTime: c.startTime || '09:00 AM',
      startTimeDay2: c.startTimeDay2 || '09:00 AM',
      location: c.location || '',
      accessToken: c.accessToken,
      ...(canSeeSecrets ? { evaluatorPin: String(c.evaluatorPin || '') } : {}),
      status: c.status,
      isUnlocked: Boolean(c.isUnlocked && (c.schedules || []).length > 0),
      aspirantsCount: (c.aspirants || []).length,
      evaluatorCount: (c.evaluators || []).length,
      schedulesCount: (c.schedules || []).length,
      evaluators: (c.evaluators || []).map(e => ({
        name: e.name,
        email: e.email,
        role: e.role,
        ...(canSeeSecrets ? { token: e.token || generateSecureEvaluatorToken() } : {})
      })),
      schedules: (c.schedules || []).map(s => ({
        blockName: s.blockName,
        startTime: s.startTime,
        endTime: s.endTime || '',
        day: Number(s.day) === 2 ? 2 : 1,
        targetRanks: s.targetRanks || [],
        studentIds: (s.studentIds || []).map(id => id.toString())
      })),
      aspirants: (c.aspirants || []).map(a => ({
        studentId: a.studentId.toString(),
        studentName: a.studentName,
        currentRank: a.currentRank,
        targetRank: a.targetRank,
        scheduleBlock: a.scheduleBlock,
        examDay: Number(a.examDay) === 2 ? 2 : 1
      })),
      maxPerTanda: c.maxPerTanda || 6,
      syllabusIds: (c.syllabusIds || []).map(String),
      syllabusSnapshots: (c.syllabusSnapshots || []).map(s => ({
        syllabusId: String(s.syllabusId || s._id || ''),
        targetRank: String(s.targetRank || ''),
        name: String(s.name || ''),
        version: Number(s.version) || 1,
        techniques: (s.techniques || []).map(t => ({
          id: String(t.id || ''),
          name: String(t.name || ''),
          group: String(t.group || ''),
          repetitions: Number(t.repetitions) || 3,
          notes: String(t.notes || '')
        })),
        technicalAspects: (s.technicalAspects || []).map(a => ({
          id: String(a.id || ''),
          category: String(a.category || ''),
          title: String(a.title || ''),
          points: serializeAspectPoints(a.points)
        }))
      })),
      createdAt: c.createdAt ? c.createdAt.toISOString() : null,
      closedAt: c.closedAt ? c.closedAt.toISOString() : null,
    }));
  } catch (error) {
    console.error('Error al obtener convocatorias por dojo:', error);
    return [];
  }
}

/**
 * Obtener estudiantes de un dojo que están listos para examen (isPromotedForExam = true)
 */
export async function getStudentsReadyForExam(dojoId) {
  try {
    await dbConnect();
    if (!dojoId || !mongoose.Types.ObjectId.isValid(dojoId)) {
      return [];
    }

    const students = await Student.find({
      dojoId: new mongoose.Types.ObjectId(dojoId),
      isPromotedForExam: true,
      status: 'active'
    })
      .select('name currentRank targetRank birthDate photo hasSpecialCondition specialCondition positiveAspects notes isPromotedForExam dojoId')
      .lean();

    const formattedStudents = students.map(s => ({
      _id: s._id.toString(),
      id: s._id.toString(),
      name: s.name,
      currentRank: s.currentRank,
      birthDate: s.birthDate ? s.birthDate.toISOString() : null,
      photo: s.photo || '',
      hasSpecialCondition: Boolean(s.hasSpecialCondition),
      specialCondition: s.specialCondition || '',
      positiveAspects: s.positiveAspects || '',
      notes: s.notes || '',
      isPromotedForExam: true,
    }));

    return formattedStudents.sort(compareStudentsForExam);
  } catch (error) {
    console.error('Error al obtener estudiantes listos para examen:', error);
    return [];
  }
}

/**
 * Actualizar la capacidad máxima de karatecas por tanda en una convocatoria
 */
export async function updateExamCallMaxPerTanda({ callId, maxPerTanda, maxPerBloque }) {
  try {
    await dbConnect();
    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }
    const val = maxPerBloque !== undefined ? maxPerBloque : maxPerTanda;
    const safeMax = parseInt(val, 10);
    if (isNaN(safeMax) || safeMax < 1 || safeMax > 50) {
      return { success: false, error: 'La capacidad por bloque debe ser un número entre 1 y 50.' };
    }

    const call = await TechnicalExamCall.findById(callId);
    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    call.maxPerTanda = safeMax;
    await call.save();

    revalidatePath('/admin/examinations/technical');
    revalidatePath(`/convocatoria/${call.accessToken}`);

    return {
      success: true,
      maxPerTanda: call.maxPerTanda,
      maxPerBloque: call.maxPerTanda,
      message: `Capacidad de bloques configurada a ${call.maxPerTanda} karatecas.`
    };
  } catch (error) {
    console.error('Error al actualizar capacidad por bloque:', error);
    return { success: false, error: error.message || 'Error al actualizar capacidad por bloque.' };
  }
}

export async function updateExamCallMaxPerBloque(params) {
  return updateExamCallMaxPerTanda(params);
}

/**
 * Guardar las tandas y sus horarios para una convocatoria
 */
export async function saveCallSchedules({ callId, schedules = [], maxPerTanda = null }) {
  try {
    await dbConnect();
    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }

    const call = await TechnicalExamCall.findById(callId);
    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    if (typeof maxPerTanda === 'number' && maxPerTanda > 0 && maxPerTanda <= 50) {
      call.maxPerTanda = Math.round(maxPerTanda);
    }

    call.schedules = schedules.map(s => ({
      blockName: String(s.blockName || '').trim(),
      startTime: String(s.startTime || '').trim(),
      endTime: String(s.endTime || '').trim(),
      day: Number(s.day) === 2 ? 2 : 1,
      targetRanks: Array.isArray(s.targetRanks) ? s.targetRanks : [],
      studentIds: Array.isArray(s.studentIds) ? s.studentIds.map(id => String(id)) : []
    }));

    if (call.schedules.length > 0) {
      call.status = 'en_tatami';
      call.isUnlocked = true;
    } else {
      call.status = 'convocado';
      call.isUnlocked = false;
    }

    // Asegurar que cualquier alumno asignado en tanda esté registrado en el padrón de aspirantes
    const existingAspirantIds = new Set((call.aspirants || []).map(a => a.studentId.toString()));
    const allScheduleStudentIds = [...new Set(call.schedules.flatMap(s => s.studentIds || []))];
    const missingStudentIds = allScheduleStudentIds.filter(id => !existingAspirantIds.has(id) && mongoose.Types.ObjectId.isValid(id));

    if (missingStudentIds.length > 0) {
      const missingStudents = await Student.find({
        _id: { $in: missingStudentIds.map(id => new mongoose.Types.ObjectId(id)) }
      }).lean();

      missingStudents.forEach(st => {
        call.aspirants.push({
          studentId: st._id,
          studentName: st.name,
          currentRank: st.currentRank,
          targetRank: st.currentRank,
          scheduleBlock: '',
          promotedAt: new Date()
        });
      });
    }

    await call.save();

    revalidatePath('/admin/examinations/technical');
    revalidatePath(`/convocatoria/${call.accessToken}`);
    revalidatePath(`/tandas/${call.accessToken}`);
    revalidatePath('/evaluar', 'layout');

    return {
      success: true,
      status: call.status,
      isUnlocked: Boolean(call.isUnlocked),
      schedules: call.schedules.map(s => ({
        blockName: s.blockName,
        startTime: s.startTime,
        endTime: s.endTime,
        targetRanks: s.targetRanks,
        studentIds: s.studentIds.map(id => id.toString())
      })),
      message: 'Tandas de examen guardadas con éxito.'
    };
  } catch (error) {
    console.error('Error al guardar tandas de convocatoria:', error);
    return { success: false, error: error.message || 'Error al guardar las tandas.' };
  }
}

/**
 * ============================================================================
 * ETAPA 6: EVALUACIÓN DE SINODAL POR ENLACE PRIVADO (TOKEN DE EVALUADOR)
 * ============================================================================
 */

/**
 * Obtener lista de usuarios activos en MongoDB elegibles para el Tribunal Evaluador
 */
export async function getActiveEvaluatorUsers() {
  try {
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    if (!authCheck.ok || (!authCheck.isAdmin && !authCheck.isEditor)) {
      return { success: false, users: [], error: 'No autorizado.' };
    }

    await dbConnect();
    const users = await User.find({
      isActive: true,
      role: { $in: ['admin', 'editor', 'sensei'] }
    })
      .select('name email role dojoId dojoName isActive')
      .sort({ name: 1 })
      .lean();

    return {
      success: true,
      users: users.map(u => ({
        id: u._id.toString(),
        name: u.name || u.email,
        email: String(u.email || '').trim().toLowerCase(),
        role: u.role,
        dojoId: u.dojoId ? u.dojoId.toString() : null,
        dojoName: u.dojoName || '',
        isActive: Boolean(u.isActive)
      }))
    };
  } catch (error) {
    console.error('Error al obtener usuarios evaluadores activos:', error);
    return { success: false, users: [], error: 'Error al consultar usuarios activos.' };
  }
}

/**
 * Regenerar el PIN de mesa de 6 dígitos de una convocatoria (invalida cookies previas)
 */
export async function regenerateExamCallPin({ callId }) {
  try {
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    if (!authCheck.ok || (!authCheck.isAdmin && !authCheck.isEditor)) {
      return { success: false, error: 'Solo administradores o editores pueden regenerar el PIN de mesa.' };
    }

    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }

    await dbConnect();
    const newPin = generateEvaluatorPin();
    const updated = await TechnicalExamCall.findByIdAndUpdate(
      callId,
      { $set: { evaluatorPin: newPin, evaluatorPinUpdatedAt: new Date() } },
      { new: true }
    ).lean();

    if (!updated) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    MEMORY_CACHE.callsMeta.delete(String(callId));
    MEMORY_CACHE.tribunalProgress.delete(String(callId));
    revalidatePath('/admin/examinations/technical');
    revalidatePath(`/admin/examinations/technical/${callId}/monitor`);

    return {
      success: true,
      evaluatorPin: newPin,
      message: 'Nuevo PIN de mesa generado. Los sinodales deberán ingresar el nuevo PIN para continuar.'
    };
  } catch (error) {
    console.error('Error al regenerar PIN de mesa:', error);
    return { success: false, error: 'No se pudo regenerar el PIN de la convocatoria.' };
  }
}

/**
 * Resuelve si un correo solicitado coincide estrictamente con alguno de los Senseis
 * convocados oficialmente en una convocatoria (call.evaluators), devolviendo su identidad canónica.
 */
function findConvokedEvaluator(callRecord, requestedEmail) {
  const evaluators = Array.isArray(callRecord?.evaluators) ? callRecord.evaluators : [];
  const normReq = String(requestedEmail || '').trim().toLowerCase();
  if (!normReq || evaluators.length === 0) return null;

  const reqCanonical = getCanonicalEvaluatorEmail(normReq, '');

  for (const ev of evaluators) {
    const evRaw = String(ev?.email || '').trim().toLowerCase();
    const evCanonical = getCanonicalEvaluatorEmail(evRaw, ev?.name);
    if (
      (evRaw && evRaw === normReq) ||
      (evCanonical && (evCanonical === normReq || evCanonical === reqCanonical))
    ) {
      return {
        email: evCanonical || evRaw,
        rawEmail: evRaw || evCanonical,
        name: getCanonicalEvaluatorName(evCanonical || evRaw, ev?.name),
        role: ev?.role || 'Sinodal'
      };
    }
  }
  return null;
}

/**
 * Verificar el PIN de mesa de 6 dígitos para una convocatoria por callId
 * Requiere sesión Google autenticada y usuario ACTIVO en MongoDB (Users).
 * Tras validar el PIN, permite registrar notas en nombre de cualquier Sensei convocado en esa convocatoria.
 */
export async function verifyPinForCallSession({ callId, pin }) {
  try {
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    if (!authCheck.ok) {
      return { success: false, code: authCheck.code, error: authCheck.error };
    }

    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, code: 'INVALID_CALL', error: 'ID de convocatoria inválido.' };
    }

    const cleanPin = String(pin || '').replace(/\D/g, '').trim();
    if (!/^\d{6}$/.test(cleanPin)) {
      return { success: false, code: 'INVALID_PIN_FORMAT', error: 'El PIN de mesa debe tener exactamente 6 dígitos numéricos.' };
    }

    await dbConnect();
    const call = await TechnicalExamCall.findById(callId).lean();
    if (!call) {
      return { success: false, code: 'CALL_NOT_FOUND', error: 'Convocatoria no encontrada.' };
    }

    if (call.status === 'cerrado') {
      return { success: false, code: 'CALL_CLOSED', error: 'Esta convocatoria ya se encuentra cerrada.' };
    }

    const isPrivilegedStaff = authCheck.isAdmin || authCheck.isEditor;
    const isCallUnlocked = Boolean(call.isUnlocked || call.status === 'en_tatami');
    if (!isPrivilegedStaff && !isCallUnlocked) {
      return { success: false, code: 'CALL_LOCKED', error: 'La mesa de evaluación aún no ha sido desbloqueada por el administrador.' };
    }

    const userEmail = authCheck.user.email;
    const expectedPin = await ensureCallEvaluatorPin(call, TechnicalExamCall);
    const rateKey = `${call._id.toString()}:${userEmail}`;
    const rate = checkPinRateLimit(rateKey);
    if (!rate.allowed) {
      return {
        success: false,
        code: 'RATE_LIMITED',
        error: `Demasiados intentos fallidos. Espera ${rate.retryAfterSec} segundos antes de volver a intentar.`
      };
    }

    if (!verifyEvaluatorPinValue(cleanPin, expectedPin)) {
      const left = recordPinFailure(rateKey);
      return {
        success: false,
        code: 'WRONG_PIN',
        remainingAttempts: left,
        error: left > 0
          ? `PIN incorrecto. Te quedan ${left} intento${left === 1 ? '' : 's'}.`
          : 'PIN incorrecto. Acceso bloqueado temporalmente por 5 minutos.'
      };
    }

    clearPinFailures(rateKey);
    await setEvaluatorPinCookie({
      callId: call._id.toString(),
      email: userEmail,
      pin: expectedPin
    });

    return {
      success: true,
      message: 'PIN de mesa verificado correctamente.'
    };
  } catch (error) {
    console.error('Error al verificar PIN por callId:', error);
    return { success: false, code: 'SERVER_ERROR', error: 'Error de servidor al validar el PIN.' };
  }
}

/**
 * Verificar el PIN de mesa de 6 dígitos para un Sinodal autenticado y activo en BD
 */
export async function verifyEvaluatorPinForCall({ accessToken, evaluatorToken, pin }) {
  try {
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    if (!authCheck.ok) {
      return { success: false, code: authCheck.code, error: authCheck.error };
    }

    if (!accessToken || typeof accessToken !== 'string' || !evaluatorToken || typeof evaluatorToken !== 'string') {
      return { success: false, code: 'INVALID_LINK', error: 'Enlace de evaluación inválido o incompleto.' };
    }

    const cleanPin = String(pin || '').replace(/\D/g, '').trim();
    if (!/^\d{6}$/.test(cleanPin)) {
      return { success: false, code: 'INVALID_PIN_FORMAT', error: 'El PIN de mesa debe tener exactamente 6 dígitos numéricos.' };
    }

    await dbConnect();
    const call = await TechnicalExamCall.findOne({ accessToken: accessToken.trim() }).lean();
    if (!call) {
      return { success: false, code: 'CALL_NOT_FOUND', error: 'Convocatoria no encontrada.' };
    }

    if (call.status === 'cerrado') {
      return { success: false, code: 'CALL_CLOSED', error: 'Esta convocatoria ya se encuentra cerrada.' };
    }

    const isCallUnlocked = Boolean(call.isUnlocked || call.status === 'en_tatami');
    if (!isCallUnlocked) {
      return { success: false, code: 'CALL_LOCKED', error: 'La mesa de evaluación aún no ha sido desbloqueada por el administrador.' };
    }

    const evaluators = Array.isArray(call.evaluators) ? call.evaluators : [];
    const evaluator = evaluators.find(e => e.token && String(e.token).trim() === evaluatorToken.trim());
    if (!evaluator) {
      return { success: false, code: 'INVALID_EVALUATOR_TOKEN', error: 'El enlace de evaluador no es válido para esta convocatoria.' };
    }

    const userEmail = authCheck.user.email;

    const expectedPin = await ensureCallEvaluatorPin(call, TechnicalExamCall);
    const rateKey = `${call._id.toString()}:${userEmail}`;
    const rate = checkPinRateLimit(rateKey);
    if (!rate.allowed) {
      return {
        success: false,
        code: 'RATE_LIMITED',
        error: `Demasiados intentos fallidos. Espera ${rate.retryAfterSec} segundos antes de volver a intentar.`
      };
    }

    if (!verifyEvaluatorPinValue(cleanPin, expectedPin)) {
      const left = recordPinFailure(rateKey);
      return {
        success: false,
        code: 'WRONG_PIN',
        remainingAttempts: left,
        error: left > 0
          ? `PIN incorrecto. Te quedan ${left} intento${left === 1 ? '' : 's'}.`
          : 'PIN incorrecto. Acceso bloqueado temporalmente por 5 minutos.'
      };
    }

    clearPinFailures(rateKey);
    await setEvaluatorPinCookie({
      callId: call._id.toString(),
      email: userEmail,
      pin: expectedPin
    });

    return {
      success: true,
      message: 'PIN verificado correctamente. Accediendo a la mesa de evaluación...'
    };
  } catch (error) {
    console.error('Error al verificar PIN de evaluador:', error);
    return { success: false, code: 'SERVER_ERROR', error: 'Error de servidor al validar el PIN.' };
  }
}

/**
 * Obtener datos completos de convocatoria para el Sinodal mediante su enlace único
 * Requiere: 1) Enlace exacto sin fallbacks, 2) Sesión Google activa en Users,
 * 3) PIN de mesa de 6 dígitos validado (para todos los usuarios, incluidos administradores).
 * Una vez validado, permite evaluar en nombre del Sensei del enlace o cambiar a otro Sensei convocado de la misma convocatoria.
 */
export async function getExamCallForEvaluator({ accessToken, evaluatorToken }) {
  try {
    await dbConnect();

    if (!accessToken || typeof accessToken !== 'string' || !evaluatorToken || typeof evaluatorToken !== 'string') {
      return { success: false, authStatus: 'INVALID_LINK', error: 'Enlace de examen inválido o incompleto.' };
    }

    // Búsqueda ESTRICTA por accessToken (sin fallback a convocatorias abiertas)
    const call = await TechnicalExamCall.findOne({ accessToken: accessToken.trim() }).lean();
    if (!call) {
      return { success: false, authStatus: 'INVALID_LINK', error: 'Convocatoria no encontrada o enlace inválido.' };
    }

    // Localizar al evaluador de forma ESTRICTA por token criptográfico (sin fallback a email ni evaluators[0])
    const evaluators = Array.isArray(call.evaluators) ? call.evaluators : [];
    const evaluator = evaluators.find(e => e.token && String(e.token).trim() === evaluatorToken.trim());

    if (!evaluator) {
      return { success: false, authStatus: 'INVALID_LINK', error: 'No se encontró un Sensei Evaluador válido asignado a este enlace.' };
    }

    const callMeta = {
      _id: call._id.toString(),
      title: call.title,
      dojoName: call.dojoName,
      examDate: call.examDate,
      status: call.status,
      isUnlocked: Boolean(call.isUnlocked || call.status === 'en_tatami')
    };

    // Estado de la convocatoria antes de cargar datos sensibles
    if (call.status === 'cerrado') {
      return {
        success: false,
        authStatus: 'CALL_CLOSED',
        callMeta,
        error: 'Esta convocatoria ya ha sido cerrada oficialmente.'
      };
    }

    const isCallUnlocked = Boolean(call.isUnlocked || call.status === 'en_tatami');
    if (!isCallUnlocked) {
      return {
        success: false,
        authStatus: 'CALL_LOCKED',
        callMeta,
        error: 'La convocatoria aún está en configuración de bloques y horarios.'
      };
    }

    // 1 y 2. Verificar sesión Google + usuario registrado y ACTIVO en MongoDB (Users)
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    if (!authCheck.ok) {
      return {
        success: false,
        authStatus: authCheck.code,
        userEmail: authCheck.email || null,
        callMeta,
        expectedEvaluatorName: evaluator.name,
        error: authCheck.error
      };
    }

    const evaluatorCanonicalEmail = getCanonicalEvaluatorEmail(evaluator.email, evaluator.name);
    const evaluatorCanonicalName = getCanonicalEvaluatorName(evaluatorCanonicalEmail, evaluator.name);
    const sessionEmailNorm = authCheck.user.email;

    // 3. Asegurar PIN de 6 dígitos en la convocatoria y verificar cookie firmada HttpOnly (obligatorio para TODOS)
    const callPin = await ensureCallEvaluatorPin(call, TechnicalExamCall);
    const pinValid = await hasValidEvaluatorPinCookie({
      callId: call._id.toString(),
      email: sessionEmailNorm,
      pin: callPin
    });

    if (!pinValid) {
      return {
        success: false,
        authStatus: 'PIN_REQUIRED',
        userEmail: sessionEmailNorm,
        callMeta,
        evaluator: {
          name: evaluatorCanonicalName,
          email: evaluatorCanonicalEmail,
          role: evaluator.role || 'Sinodal'
        },
        error: 'Ingresa el PIN de 6 dígitos de la mesa evaluadora para acceder.'
      };
    }

    // Recolectar todos los IDs de estudiantes de la convocatoria (aspirantes + asignados en tandas)
    const rawStudentIds = [
      ...(call.aspirants || []).map(a => a.studentId.toString()),
      ...(call.schedules || []).flatMap(s => (s.studentIds || []).map(String))
    ];
    const uniqueStudentIds = [...new Set(rawStudentIds)].filter(id => mongoose.Types.ObjectId.isValid(id));

    // Cargar estudiantes
    const students = await Student.find({
      _id: { $in: uniqueStudentIds.map(id => new mongoose.Types.ObjectId(id)) }
    }).lean();

    // Cargar temarios oficiales de la base de datos
    const syllabi = await ExamSyllabus.find({}).sort({ name: 1 }).lean();

    // Cargar evaluaciones ya emitidas previamente por este evaluador para esta convocatoria
    const canonicalEmail = getCanonicalEvaluatorEmail(evaluator.email, evaluator.name);
    const escapedEvalEmail = String(evaluator.email || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const evalQuery = {
      $or: [
        { evaluatorEmail: evaluator.email },
        { evaluatorEmail: canonicalEmail },
        { evaluatorEmail: { $regex: new RegExp(`^${escapedEvalEmail}$`, 'i') } }
      ],
      studentId: { $in: uniqueStudentIds.map(id => new mongoose.Types.ObjectId(id)) }
    };
    if (call._id) {
      evalQuery.$and = [
        { $or: [{ callId: new mongoose.Types.ObjectId(call._id) }, { callId: call._id.toString() }] }
      ];
    }
    let evaluations = await TechnicalExamEvaluation.find(evalQuery).sort({ updatedAt: -1, createdAt: -1 }).lean();

    const evaluatorCallPayload = {
      success: true,
      currentUser: {
        name: authCheck.user.name,
        email: authCheck.user.email,
        role: authCheck.user.role
      },
      call: {
        _id: call._id.toString(),
        id: call._id.toString(),
        title: call.title,
        dojoId: call.dojoId.toString(),
        dojoName: call.dojoName,
        dojoSensei: call.dojoSensei || '',
        examDate: call.examDate,
        isMultiDay: Boolean(call.isMultiDay),
        examEndDate: call.examEndDate || '',
        startTime: call.startTime || '09:00 AM',
        startTimeDay2: call.startTimeDay2 || '09:00 AM',
        location: call.location || '',
        accessToken: call.accessToken,
        status: call.status,
        isUnlocked: Boolean(call.isUnlocked && (call.schedules || []).length > 0),
        maxPerTanda: call.maxPerTanda || 6,
        schedules: (call.schedules || []).map(s => ({
          blockName: s.blockName,
          startTime: s.startTime,
          endTime: s.endTime || '',
          day: Number(s.day) === 2 ? 2 : 1,
          targetRanks: s.targetRanks || [],
          studentIds: (s.studentIds || []).map(id => id.toString())
        })),
        aspirants: (call.aspirants || []).map(a => ({
          studentId: a.studentId.toString(),
          studentName: a.studentName || '',
          currentRank: a.currentRank || '',
          targetRank: a.targetRank || '',
          scheduleBlock: a.scheduleBlock || '',
          examDay: Number(a.examDay) === 2 ? 2 : 1,
          promotedAt: a.promotedAt ? a.promotedAt.toISOString() : null,
        })),
        // NUNCA exponer los tokens privados de los demás sinodales al navegador
        evaluators: evaluators.map(e => {
          const cEmail = getCanonicalEvaluatorEmail(e.email, e.name);
          return {
            name: getCanonicalEvaluatorName(cEmail, e.name),
            email: cEmail,
            role: e.role || 'Sinodal'
          };
        })
      },
      evaluator: {
        name: evaluatorCanonicalName,
        email: evaluatorCanonicalEmail,
        role: evaluator.role || 'Sinodal'
      },
      students: students.map(s => {
        const aspirantInfo = (call.aspirants || []).find(a => a.studentId.toString() === s._id.toString());
        return {
          _id: s._id.toString(),
          id: s._id.toString(),
          name: s.name,
          birthDate: s.birthDate ? s.birthDate.toISOString() : null,
          currentRank: s.currentRank,
          targetRank: aspirantInfo?.targetRank || s.targetRank || s.currentRank,
          photo: s.photo || '',
          dojoId: s.dojoId ? s.dojoId.toString() : '',
          dojoName: s.dojoName || '',
          status: s.status,
          notes: s.notes || '',
          positiveAspects: s.positiveAspects || '',
          hasSpecialCondition: Boolean(s.hasSpecialCondition),
          specialCondition: s.specialCondition || '',
          isPromotedForExam: Boolean(s.isPromotedForExam),
          examDay: Number(aspirantInfo?.examDay) === 2 ? 2 : 1,
          promotedAt: s.promotedAt ? s.promotedAt.toISOString() : null
        };
      }).sort(compareStudentsForExam),
      syllabi: syllabi.map(s => ({
        _id: s._id.toString(),
        id: s._id.toString(),
        name: s.name,
        currentRank: s.currentRank,
        targetRank: s.targetRank,
        targetRanks: [s.targetRank, s.currentRank].filter(Boolean),
        description: s.description || '',
        techniques: (s.techniques || []).map(t => ({
          id: t.id || Math.random().toString(36).substring(2, 9),
          group: t.group,
          phase: t.group,
          name: t.name,
          stance: t.stance || '',
          direction: t.direction || '',
          repetitions: Number(t.repetitions) || 3,
          notes: t.notes || ''
        })),
        technicalAspects: (s.technicalAspects && s.technicalAspects.length > 0) ? s.technicalAspects : []
      })),
      evaluations: evaluations.map(ev => ({
        _id: ev._id.toString(),
        id: ev._id.toString(),
        studentId: ev.studentId.toString(),
        studentName: ev.studentName,
        studentRank: ev.studentRank,
        targetRank: ev.targetRank,
        syllabusId: ev.syllabusId,
        scores: ev.scores || {},
        techniqueAverages: ev.techniqueAverages || {},
        observations: ev.observations || {},
        percentage: ev.percentage || 0,
        pointsEarned: ev.pointsEarned || 0,
        pointsPossible: ev.pointsPossible || 0,
        isPassed: ev.isPassed || false,
        evaluatorEmail: ev.evaluatorEmail,
        evaluatorName: ev.evaluatorName,
        phaseNotes: ev.phaseNotes || {},
        notes: ev.notes || '',
        evaluatedAt: ev.evaluatedAt ? ev.evaluatedAt.toISOString() : null
      }))
    };
    return JSON.parse(JSON.stringify(evaluatorCallPayload));
  } catch (error) {
    console.error('Error al obtener datos para evaluador:', error);
    return { success: false, error: error.message || 'Error al conectar con la convocatoria de examen.' };
  }
}

/**
 * Guardar calificación atómica técnica con estrellas por evaluador (Nube)
 */
export async function saveEvaluatorAtomicGrade({
  callId,
  studentId,
  evaluatorEmail,
  evaluatorName,
  syllabusId,
  syllabusName = 'Temario Oficial ISKF',
  scores = {},
  techniqueAverages = {},
  observations = {},
  phaseNotes = {},
  phaseAverages = {},
  phaseAdjustments = {},
  phaseScores = {},
  percentage = 0,
  pointsEarned = 0,
  pointsPossible = 0,
  isPassed = false,
  finalComments = '',
  notes = ''
}) {
  try {
    // 0. Autenticación estricta: requiere sesión Google + usuario registrado y ACTIVO en Users
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    if (!authCheck.ok) {
      return { success: false, code: authCheck.code, error: authCheck.error };
    }

    await dbConnect();

    // 1. Validación estricta de ID y Email (para no-admin/editor, el correo SIEMPRE proviene de la sesión verificada)
    if (!studentId || typeof studentId !== 'string' || !mongoose.Types.ObjectId.isValid(studentId)) {
      return { success: false, error: 'ID de estudiante inválido.' };
    }

    const isPrivilegedStaff = authCheck.isAdmin || authCheck.isEditor;
    const requestedEmail = String(evaluatorEmail || authCheck.user.email || '').trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(requestedEmail) || requestedEmail.length > 120) {
      return { success: false, error: 'Email del evaluador inválido.' };
    }

    const student = await Student.findById(studentId).lean();
    if (!student) {
      return { success: false, error: 'Estudiante no encontrado.' };
    }

    // 2. Verificar convocatoria, PIN de mesa (obligatorio para TODOS) y correspondencia con Senseis convocados
    if (!isPrivilegedStaff && (!callId || !mongoose.Types.ObjectId.isValid(callId))) {
      return { success: false, error: 'Se requiere una convocatoria técnica válida para registrar calificaciones.' };
    }

    let safeEmail = requestedEmail;
    let resolvedEvaluatorName = String(evaluatorName || 'Sinodal Convocado').replace(/<[^>]*>/g, '').trim().substring(0, 100);
    let evaluatorEmailCandidates = [safeEmail];

    if (callId && mongoose.Types.ObjectId.isValid(callId)) {
      const callRecord = await getCachedCallMeta(callId);
      if (!callRecord) {
        return { success: false, error: 'Convocatoria no encontrada.' };
      }
      if (callRecord.status === 'cerrado') {
        return {
          success: false,
          error: 'La convocatoria ha sido cerrada oficialmente. No se admiten más votaciones o cambios de calificación.'
        };
      }
      if (!isPrivilegedStaff) {
        const isUnlocked = Boolean(callRecord.isUnlocked || callRecord.status === 'en_tatami');
        if (!isUnlocked) {
          return {
            success: false,
            error: 'La mesa de evaluación aún no ha sido desbloqueada por la administración.'
          };
        }
      }

      const expectedPin = await ensureCallEvaluatorPin(callRecord, TechnicalExamCall);
      const pinValid = await hasValidEvaluatorPinCookie({
        callId: String(callId),
        email: authCheck.user.email,
        pin: expectedPin
      });
      if (!pinValid) {
        return {
          success: false,
          code: 'PIN_REQUIRED',
          error: 'Sesión de PIN no verificada o vencida. Ingresa el PIN de mesa de 6 dígitos para guardar calificaciones.'
        };
      }

      const convokedMatch = findConvokedEvaluator(callRecord, requestedEmail);
      if (!convokedMatch) {
        return {
          success: false,
          code: 'EVALUATOR_NOT_CONVOKED',
          error: 'El Sensei seleccionado no coincide con los sinodales convocados oficialmente en esta convocatoria.'
        };
      }
      safeEmail = convokedMatch.email;
      resolvedEvaluatorName = convokedMatch.name;
      evaluatorEmailCandidates = [...new Set([convokedMatch.email, convokedMatch.rawEmail].filter(Boolean))];
    }

    // 2. Sanitización defensiva contra Prototype Pollution y DoS de scores
    const safeScores = {};
    if (scores && typeof scores === 'object' && !Array.isArray(scores)) {
      const entries = Object.entries(scores).slice(0, 150);
      for (const [key, val] of entries) {
        if (
          typeof key === 'string' &&
          key !== '__proto__' &&
          key !== 'constructor' &&
          key !== 'prototype' &&
          /^[a-zA-Z0-9_\-.:]{1,80}$/.test(key)
        ) {
          const num = Number(val);
          if (Number.isFinite(num) && num >= 0 && num <= 10) {
            safeScores[key] = Math.round(num * 10) / 10;
          }
        }
      }
    }

    // 3. Sanitización defensiva de promedios por técnica
    const safeAverages = {};
    if (techniqueAverages && typeof techniqueAverages === 'object' && !Array.isArray(techniqueAverages)) {
      const entries = Object.entries(techniqueAverages).slice(0, 100);
      for (const [key, val] of entries) {
        if (
          typeof key === 'string' &&
          key !== '__proto__' &&
          key !== 'constructor' &&
          key !== 'prototype' &&
          /^[a-zA-Z0-9_\-.:]{1,80}$/.test(key)
        ) {
          const num = Number(val);
          if (Number.isFinite(num) && num >= 0 && num <= 10) {
            safeAverages[key] = Math.round(num * 10) / 10;
          }
        }
      }
    }

    // 4. Sanitización defensiva de tags de observación
    const safeObservations = {};
    if (observations && typeof observations === 'object' && !Array.isArray(observations)) {
      const entries = Object.entries(observations).slice(0, 100);
      for (const [key, tags] of entries) {
        if (
          typeof key === 'string' &&
          key !== '__proto__' &&
          key !== 'constructor' &&
          key !== 'prototype' &&
          /^[a-zA-Z0-9_\-.:]{1,80}$/.test(key) &&
          Array.isArray(tags)
        ) {
          safeObservations[key] = tags
            .slice(0, 20)
            .map(t => (typeof t === 'string' ? t.replace(/<[^>]*>/g, '').trim().substring(0, 60) : ''))
            .filter(Boolean);
        }
      }
    }

    // 5. Sanitización de observaciones condensadas por fase (Kihon, Kata, Kumite, Aspectos)
    const safePhaseNotes = {};
    if (phaseNotes && typeof phaseNotes === 'object' && !Array.isArray(phaseNotes)) {
      for (const [pKey, pVal] of Object.entries(phaseNotes).slice(0, 10)) {
        if (typeof pKey === 'string' && /^[a-zA-Z0-9_-]{1,30}$/.test(pKey)) {
          safePhaseNotes[pKey] = typeof pVal === 'string' ? pVal.replace(/<[^>]*>/g, '').trim().substring(0, 3000) : '';
        }
      }
    }

    let safeNotes = typeof notes === 'string' ? notes.replace(/<[^>]*>/g, '').trim().substring(0, 3000) : '';
    // Si no se pasó string de notas generales pero sí de fases, sintetizar el texto general unificado
    if (!safeNotes) {
      const parts = [];
      if (safePhaseNotes.kihon) parts.push(`[Kihon]:\n${safePhaseNotes.kihon}`);
      if (safePhaseNotes.kata) parts.push(`[Kata]:\n${safePhaseNotes.kata}`);
      if (safePhaseNotes.kumite) parts.push(`[Kumite]:\n${safePhaseNotes.kumite}`);
      if (safePhaseNotes.aspectos) parts.push(`[Aspectos]:\n${safePhaseNotes.aspectos}`);
      safeNotes = parts.join('\n\n');
    }

    const safeEvaluatorName = resolvedEvaluatorName;
    const safeSyllabusId = String(syllabusId || 'general').replace(/[^a-zA-Z0-9_-]/g, '').substring(0, 50);
    const safeSyllabusName = String(syllabusName || 'Temario Oficial ISKF').replace(/<[^>]*>/g, '').trim().substring(0, 150);
    const safeCallId = (callId && mongoose.Types.ObjectId.isValid(callId)) ? new mongoose.Types.ObjectId(callId) : null;

    const updateFilter = {
      studentId: student._id,
      evaluatorEmail: safeEmail
    };
    if (safeCallId) {
      updateFilter.callId = safeCallId;
    } else {
      updateFilter.syllabusId = safeSyllabusId;
    }

    // FUSIÓN DEFENSIVA: Recuperar evaluación existente para no sobreescribir ni perder técnicas previas al cambiar de viñeta o paso
    const existing = await TechnicalExamEvaluation.findOne({
      studentId: student._id,
      evaluatorEmail: { $in: evaluatorEmailCandidates },
      ...(safeCallId ? { callId: safeCallId } : { syllabusId: safeSyllabusId })
    }).lean();

    const mergedScores = {
      ...(existing?.scores || {}),
      ...safeScores
    };

    const mergedTechniqueAverages = {
      ...(existing?.techniqueAverages || {}),
      ...safeAverages
    };

    const mergedObservations = {
      ...(existing?.observations || {}),
      ...safeObservations
    };

    const mergedPhaseNotes = {
      ...(existing?.phaseNotes || {}),
      ...safePhaseNotes
    };

    let effectiveNotes = safeNotes;
    if (!effectiveNotes && existing?.notes) {
      effectiveNotes = existing.notes;
    }

    // Calcular porcentaje balanceado general sobre todas las técnicas evaluadas
    let calculatedPercentage = Number(percentage) || 0;
    let calculatedPhaseAverages = null;
    let safePhaseAdjustments = {
      kihon: Number(phaseAdjustments?.kihon !== undefined ? phaseAdjustments.kihon : (existing?.phaseAdjustments?.kihon || 0)),
      kata: Number(phaseAdjustments?.kata !== undefined ? phaseAdjustments.kata : (existing?.phaseAdjustments?.kata || 0)),
      kumite: Number(phaseAdjustments?.kumite !== undefined ? phaseAdjustments.kumite : (existing?.phaseAdjustments?.kumite || 0))
    };
    let calculatedPhaseScores = null;

    if (Object.keys(mergedTechniqueAverages).length > 0) {
      const resolvePhaseForTech = (tKey) => {
        if (!tKey) return 'kihon';
        const tk = String(tKey).toLowerCase();
        if (tk.includes('-ka') || tk.includes('kata') || tk.includes('heian') || tk.includes('tekki') || tk.includes('bassai') || tk.includes('kanku') || tk.includes('jion') || tk.includes('empi') || tk.includes('hangetsu') || tk.includes('gankaku') || tk.includes('jitte') || tk.includes('sochin')) return 'kata';
        if (tk.includes('-ku') || tk.includes('kumite') || tk.includes('sambon') || tk.includes('gohon') || tk.includes('ippon') || tk.includes('jiyu')) return 'kumite';
        if (tk.startsWith('aspect')) return 'aspectos';
        return 'kihon';
      };

      const phaseSums = { kihon: 0, kata: 0, kumite: 0 };
      const phaseCounts = { kihon: 0, kata: 0, kumite: 0 };

      Object.entries(mergedTechniqueAverages).forEach(([tKey, tAvg]) => {
        if (typeof tAvg !== 'number' || tAvg <= 0) return;
        const ph = resolvePhaseForTech(tKey);
        if (phaseSums[ph] !== undefined) {
          const norm = tAvg <= 10 ? tAvg * 10 : tAvg;
          phaseSums[ph] += norm;
          phaseCounts[ph]++;
        }
      });

      calculatedPhaseAverages = {
        kihon: typeof phaseAverages?.kihon === 'number' && phaseAverages.kihon > 0
          ? Math.round(phaseAverages.kihon)
          : (phaseCounts.kihon > 0 ? Math.round(phaseSums.kihon / phaseCounts.kihon) : (existing?.phaseAverages?.kihon ?? null)),
        kata: typeof phaseAverages?.kata === 'number' && phaseAverages.kata > 0
          ? Math.round(phaseAverages.kata)
          : (phaseCounts.kata > 0 ? Math.round(phaseSums.kata / phaseCounts.kata) : (existing?.phaseAverages?.kata ?? null)),
        kumite: typeof phaseAverages?.kumite === 'number' && phaseAverages.kumite > 0
          ? Math.round(phaseAverages.kumite)
          : (phaseCounts.kumite > 0 ? Math.round(phaseSums.kumite / phaseCounts.kumite) : (existing?.phaseAverages?.kumite ?? null)),
        aspectos: phaseCounts.aspectos > 0 ? Math.round(phaseSums.aspectos / phaseCounts.aspectos) : (phaseAverages?.aspectos ?? existing?.phaseAverages?.aspectos ?? null)
      };

      // Solo derivar ajuste si se proporcionó tanto phaseScores como phaseAverages explícitos de esta fase
      if (typeof phaseScores?.kihon === 'number' && phaseScores.kihon > 0 && typeof phaseAverages?.kihon === 'number' && phaseAdjustments?.kihon === undefined) {
        safePhaseAdjustments.kihon = phaseScores.kihon - Math.round(phaseAverages.kihon);
      }
      if (typeof phaseScores?.kata === 'number' && phaseScores.kata > 0 && typeof phaseAverages?.kata === 'number' && phaseAdjustments?.kata === undefined) {
        safePhaseAdjustments.kata = phaseScores.kata - Math.round(phaseAverages.kata);
      }
      if (typeof phaseScores?.kumite === 'number' && phaseScores.kumite > 0 && typeof phaseAverages?.kumite === 'number' && phaseAdjustments?.kumite === undefined) {
        safePhaseAdjustments.kumite = phaseScores.kumite - Math.round(phaseAverages.kumite);
      }

      calculatedPhaseScores = {
        kihon: typeof phaseScores?.kihon === 'number' && phaseScores.kihon > 0
          ? Math.min(100, Math.max(0, phaseScores.kihon))
          : (calculatedPhaseAverages.kihon !== null ? Math.min(100, Math.max(0, calculatedPhaseAverages.kihon + (safePhaseAdjustments.kihon || 0))) : null),
        kata: typeof phaseScores?.kata === 'number' && phaseScores.kata > 0
          ? Math.min(100, Math.max(0, phaseScores.kata))
          : (calculatedPhaseAverages.kata !== null ? Math.min(100, Math.max(0, calculatedPhaseAverages.kata + (safePhaseAdjustments.kata || 0))) : null),
        kumite: typeof phaseScores?.kumite === 'number' && phaseScores.kumite > 0
          ? Math.min(100, Math.max(0, phaseScores.kumite))
          : (calculatedPhaseAverages.kumite !== null ? Math.min(100, Math.max(0, calculatedPhaseAverages.kumite + (safePhaseAdjustments.kumite || 0))) : null),
      };

      const evaluatedPhases = [
        calculatedPhaseScores.kihon,
        calculatedPhaseScores.kata,
        calculatedPhaseScores.kumite
      ].filter(v => typeof v === 'number');

      if (evaluatedPhases.length > 0) {
        calculatedPercentage = Math.round(evaluatedPhases.reduce((a, b) => a + b, 0) / evaluatedPhases.length);
      } else if (typeof percentage === 'number' && percentage > 0) {
        calculatedPercentage = percentage;
      }
    }

    let minPassingScore = 70;
    try {
      const gConf = await getCachedGradeConfig();
      minPassingScore = getMinPassingScore(student.targetRank || student.currentRank, gConf);
    } catch {
      minPassingScore = 70;
    }

    const payload = {
      ...(safeCallId ? { callId: safeCallId } : {}),
      studentId: student._id,
      studentName: student.name,
      studentRank: student.currentRank || '10° Kyu (Cinta Blanca)',
      targetRank: student.currentRank || '10° Kyu (Cinta Blanca)',
      dojoId: student.dojoId,
      syllabusId: safeSyllabusId,
      syllabusName: safeSyllabusName,
      scores: mergedScores,
      techniqueAverages: mergedTechniqueAverages,
      observations: mergedObservations,
      phaseNotes: mergedPhaseNotes,
      phaseAverages: (phaseAverages && Object.keys(phaseAverages).length > 0) ? phaseAverages : (calculatedPhaseAverages || existing?.phaseAverages || {}),
      phaseAdjustments: safePhaseAdjustments,
      phaseScores: (phaseScores && Object.keys(phaseScores).length > 0) ? phaseScores : (calculatedPhaseScores || existing?.phaseScores || {}),
      percentage: Math.max(0, Math.min(100, Math.round(Number(calculatedPercentage) || 0))),
      pointsEarned: Math.max(0, Math.min(5000, Number(pointsEarned) || 0)),
      pointsPossible: Math.max(0, Math.min(5000, Number(pointsPossible) || 0)),
      isPassed: calculatedPercentage > 0 ? (calculatedPercentage >= minPassingScore) : Boolean(isPassed),
      evaluatorName: safeEvaluatorName,
      evaluatorEmail: safeEmail,
      recordedByEmail: authCheck.user.email,
      recordedByName: authCheck.user.name,
      finalComments: typeof finalComments === 'string' && finalComments.trim() ? finalComments.trim().substring(0, 3000) : (existing?.finalComments || ''),
      notes: effectiveNotes,
      evaluatedAt: new Date()
    };

    const saved = await TechnicalExamEvaluation.findOneAndUpdate(
      updateFilter,
      payload,
      { upsert: true, new: true, setDefaultsOnInsert: true, strict: false }
    );

    // Si Shihan Roy o el evaluador envió finalComments, sincronizar también en TechnicalExamConsolidation
    if (safeCallId && payload.finalComments && (safeEvaluatorName.toLowerCase().includes('roy') || safeEmail.toLowerCase().includes('roy') || Boolean(finalComments))) {
      await TechnicalExamConsolidation.findOneAndUpdate(
        { callId: safeCallId, studentId: student._id },
        { $set: { finalComments: payload.finalComments } }
      );
    }

    if (safeCallId) {
      MEMORY_CACHE.tribunalProgress.delete(String(safeCallId));
    }

    return {
      success: true,
      evaluation: {
        _id: saved._id.toString(),
        id: saved._id.toString(),
        studentId: saved.studentId.toString(),
        studentName: saved.studentName,
        scores: saved.scores,
        percentage: saved.percentage,
        isPassed: saved.isPassed,
        evaluatedAt: saved.evaluatedAt ? saved.evaluatedAt.toISOString() : null
      }
    };
  } catch (error) {
    console.error('Error al guardar calificación atómica:', error);
    return { success: false, error: error.message || 'Error al registrar la calificación.' };
  }
}

/**
 * Guardar en lote (batch) todas las calificaciones de un bloque en un solo request HTTP atómico
 * Optimizado con 1 sola autenticación + 1 sola ronda de lectura + 1 solo bulkWrite en MongoDB
 * (reduce de ~35 queries a 3 queries totales y <400ms de latencia).
 */
export async function saveEvaluatorBlockBatchGrades({
  callId,
  evaluatorEmail,
  evaluatorName,
  grades = [],
  phaseCompleted = false,
  completedPhase = null
}) {
  try {
    // 1. Autenticación única para todo el lote
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    if (!authCheck.ok) {
      return { success: false, code: authCheck.code, error: authCheck.error };
    }

    await dbConnect();
    if (!Array.isArray(grades) || grades.length === 0) {
      return { success: true, count: 0 };
    }

    const safeCallIdStr = (callId && mongoose.Types.ObjectId.isValid(callId)) ? String(callId).trim() : null;
    const safeCallObjId = safeCallIdStr ? new mongoose.Types.ObjectId(safeCallIdStr) : null;
    const isPrivilegedStaff = authCheck.isAdmin || authCheck.isEditor;
    const requestedEmail = String(evaluatorEmail || authCheck.user.email || '').trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(requestedEmail) || requestedEmail.length > 120) {
      return { success: false, error: 'Email del evaluador inválido.' };
    }

    let safeEmail = requestedEmail;
    let safeEvaluatorName = String(evaluatorName || authCheck.user.name || 'Sinodal Convocado')
      .replace(/<[^>]*>/g, '')
      .trim()
      .substring(0, 100);
    let evaluatorEmailCandidates = [safeEmail];

    // 2. Verificación única de convocatoria, PIN de mesa (obligatorio para TODOS) y Sensei convocado oficial
    if (!isPrivilegedStaff && !safeCallIdStr) {
      return { success: false, error: 'Se requiere una convocatoria técnica válida para registrar calificaciones.' };
    }

    if (safeCallIdStr) {
      const callRecord = await getCachedCallMeta(safeCallIdStr);
      if (!callRecord) {
        return { success: false, error: 'Convocatoria no encontrada.' };
      }
      if (callRecord.status === 'cerrado') {
        return {
          success: false,
          error: 'La convocatoria ha sido cerrada oficialmente. No se admiten más votaciones o cambios de calificación.'
        };
      }
      if (!isPrivilegedStaff) {
        const isUnlocked = Boolean(callRecord.isUnlocked || callRecord.status === 'en_tatami');
        if (!isUnlocked) {
          return {
            success: false,
            error: 'La mesa de evaluación aún no ha sido desbloqueada por la administración.'
          };
        }
      }

      const expectedPin = await ensureCallEvaluatorPin(callRecord, TechnicalExamCall);
      const pinValid = await hasValidEvaluatorPinCookie({
        callId: safeCallIdStr,
        email: authCheck.user.email,
        pin: expectedPin
      });
      if (!pinValid) {
        return {
          success: false,
          code: 'PIN_REQUIRED',
          error: 'Sesión de PIN no verificada o vencida. Ingresa el PIN de mesa de 6 dígitos para guardar calificaciones.'
        };
      }

      const convokedMatch = findConvokedEvaluator(callRecord, requestedEmail);
      if (!convokedMatch) {
        return {
          success: false,
          code: 'EVALUATOR_NOT_CONVOKED',
          error: 'El Sensei seleccionado no coincide con los sinodales convocados oficialmente en esta convocatoria.'
        };
      }
      safeEmail = convokedMatch.email;
      safeEvaluatorName = convokedMatch.name;
      evaluatorEmailCandidates = [...new Set([convokedMatch.email, convokedMatch.rawEmail].filter(Boolean))];
    }

    // 3. Una sola ronda paralela de lecturas para todo el lote (Students + Evaluaciones existentes + GradeConfig)
    const validGrades = grades.filter(g => g && typeof g.studentId === 'string' && mongoose.Types.ObjectId.isValid(g.studentId));
    if (validGrades.length === 0) {
      return { success: false, error: 'No se recibieron identificadores de estudiantes válidos.' };
    }

    const uniqueStudentObjIds = [...new Set(validGrades.map(g => g.studentId.trim()))].map(id => new mongoose.Types.ObjectId(id));

    const existingQuery = {
      studentId: { $in: uniqueStudentObjIds },
      evaluatorEmail: { $in: evaluatorEmailCandidates },
      ...(safeCallObjId ? { callId: safeCallObjId } : {})
    };

    const [studentsDocs, existingDocs, gConf] = await Promise.all([
      Student.find({ _id: { $in: uniqueStudentObjIds } })
        .select('name currentRank targetRank dojoId')
        .lean(),
      TechnicalExamEvaluation.find(existingQuery).lean(),
      getCachedGradeConfig().catch(() => null)
    ]);

    const studentMap = new Map();
    studentsDocs.forEach(s => studentMap.set(s._id.toString(), s));

    const existingMap = new Map();
    existingDocs.forEach(e => {
      const k = safeCallObjId
        ? e.studentId.toString()
        : `${e.studentId.toString()}::${e.syllabusId || 'general'}`;
      existingMap.set(k, e);
    });

    const resolvePhaseForTech = (tKey) => {
      if (!tKey) return 'kihon';
      const tk = String(tKey).toLowerCase();
      if (tk.includes('-ka') || tk.includes('kata') || tk.includes('heian') || tk.includes('tekki') || tk.includes('bassai') || tk.includes('kanku') || tk.includes('jion') || tk.includes('empi') || tk.includes('hangetsu') || tk.includes('gankaku') || tk.includes('jitte') || tk.includes('sochin')) return 'kata';
      if (tk.includes('-ku') || tk.includes('kumite') || tk.includes('sambon') || tk.includes('gohon') || tk.includes('ippon') || tk.includes('jiyu')) return 'kumite';
      if (tk.startsWith('aspect')) return 'aspectos';
      return 'kihon';
    };

    const evalBulkOps = [];
    const consolidationCommentOps = [];
    const now = new Date();

    for (const item of validGrades) {
      const sId = item.studentId.trim();
      const student = studentMap.get(sId);
      if (!student) continue;

      const safeSyllabusId = String(item.syllabusId || 'general').replace(/[^a-zA-Z0-9_-]/g, '').substring(0, 50);
      const safeSyllabusName = String(item.syllabusName || 'Temario Oficial ISKF').replace(/<[^>]*>/g, '').trim().substring(0, 150);

      const safeScores = {};
      if (item.scores && typeof item.scores === 'object' && !Array.isArray(item.scores)) {
        for (const [key, val] of Object.entries(item.scores).slice(0, 150)) {
          if (typeof key === 'string' && key !== '__proto__' && key !== 'constructor' && key !== 'prototype' && /^[a-zA-Z0-9_\-.:]{1,80}$/.test(key)) {
            const num = Number(val);
            if (Number.isFinite(num) && num >= 0 && num <= 10) {
              safeScores[key] = Math.round(num * 10) / 10;
            }
          }
        }
      }

      const safeAverages = {};
      if (item.techniqueAverages && typeof item.techniqueAverages === 'object' && !Array.isArray(item.techniqueAverages)) {
        for (const [key, val] of Object.entries(item.techniqueAverages).slice(0, 100)) {
          if (typeof key === 'string' && key !== '__proto__' && key !== 'constructor' && key !== 'prototype' && /^[a-zA-Z0-9_\-.:]{1,80}$/.test(key)) {
            const num = Number(val);
            if (Number.isFinite(num) && num >= 0 && num <= 10) {
              safeAverages[key] = Math.round(num * 10) / 10;
            }
          }
        }
      }

      const safeObservations = {};
      if (item.observations && typeof item.observations === 'object' && !Array.isArray(item.observations)) {
        for (const [key, tags] of Object.entries(item.observations).slice(0, 100)) {
          if (typeof key === 'string' && key !== '__proto__' && key !== 'constructor' && key !== 'prototype' && /^[a-zA-Z0-9_\-.:]{1,80}$/.test(key) && Array.isArray(tags)) {
            safeObservations[key] = tags
              .slice(0, 20)
              .map(t => (typeof t === 'string' ? t.replace(/<[^>]*>/g, '').trim().substring(0, 60) : ''))
              .filter(Boolean);
          }
        }
      }

      const safePhaseNotes = {};
      if (item.phaseNotes && typeof item.phaseNotes === 'object' && !Array.isArray(item.phaseNotes)) {
        for (const [pKey, pVal] of Object.entries(item.phaseNotes).slice(0, 10)) {
          if (typeof pKey === 'string' && /^[a-zA-Z0-9_-]{1,30}$/.test(pKey)) {
            safePhaseNotes[pKey] = typeof pVal === 'string' ? pVal.replace(/<[^>]*>/g, '').trim().substring(0, 3000) : '';
          }
        }
      }

      let safeNotes = typeof item.notes === 'string' ? item.notes.replace(/<[^>]*>/g, '').trim().substring(0, 3000) : '';
      if (!safeNotes) {
        const parts = [];
        if (safePhaseNotes.kihon) parts.push(`[Kihon]:\n${safePhaseNotes.kihon}`);
        if (safePhaseNotes.kata) parts.push(`[Kata]:\n${safePhaseNotes.kata}`);
        if (safePhaseNotes.kumite) parts.push(`[Kumite]:\n${safePhaseNotes.kumite}`);
        if (safePhaseNotes.aspectos) parts.push(`[Aspectos]:\n${safePhaseNotes.aspectos}`);
        safeNotes = parts.join('\n\n');
      }

      const existingKey = safeCallObjId ? sId : `${sId}::${safeSyllabusId}`;
      const existing = existingMap.get(existingKey) || null;

      const mergedScores = { ...(existing?.scores || {}), ...safeScores };
      const mergedTechniqueAverages = { ...(existing?.techniqueAverages || {}), ...safeAverages };
      const mergedObservations = { ...(existing?.observations || {}), ...safeObservations };
      const mergedPhaseNotes = { ...(existing?.phaseNotes || {}), ...safePhaseNotes };
      const effectiveNotes = safeNotes || existing?.notes || '';

      let calculatedPercentage = Number(item.percentage) || 0;
      let calculatedPhaseAverages = null;
      const safePhaseAdjustments = {
        kihon: Number(item.phaseAdjustments?.kihon !== undefined ? item.phaseAdjustments.kihon : (existing?.phaseAdjustments?.kihon || 0)),
        kata: Number(item.phaseAdjustments?.kata !== undefined ? item.phaseAdjustments.kata : (existing?.phaseAdjustments?.kata || 0)),
        kumite: Number(item.phaseAdjustments?.kumite !== undefined ? item.phaseAdjustments.kumite : (existing?.phaseAdjustments?.kumite || 0))
      };
      let calculatedPhaseScores = null;

      if (Object.keys(mergedTechniqueAverages).length > 0) {
        const phaseSums = { kihon: 0, kata: 0, kumite: 0 };
        const phaseCounts = { kihon: 0, kata: 0, kumite: 0 };

        Object.entries(mergedTechniqueAverages).forEach(([tKey, tAvg]) => {
          if (typeof tAvg !== 'number' || tAvg <= 0) return;
          const ph = resolvePhaseForTech(tKey);
          if (phaseSums[ph] !== undefined) {
            const norm = tAvg <= 10 ? tAvg * 10 : tAvg;
            phaseSums[ph] += norm;
            phaseCounts[ph]++;
          }
        });

        calculatedPhaseAverages = {
          kihon: typeof item.phaseAverages?.kihon === 'number' && item.phaseAverages.kihon > 0
            ? Math.round(item.phaseAverages.kihon)
            : (phaseCounts.kihon > 0 ? Math.round(phaseSums.kihon / phaseCounts.kihon) : (existing?.phaseAverages?.kihon ?? null)),
          kata: typeof item.phaseAverages?.kata === 'number' && item.phaseAverages.kata > 0
            ? Math.round(item.phaseAverages.kata)
            : (phaseCounts.kata > 0 ? Math.round(phaseSums.kata / phaseCounts.kata) : (existing?.phaseAverages?.kata ?? null)),
          kumite: typeof item.phaseAverages?.kumite === 'number' && item.phaseAverages.kumite > 0
            ? Math.round(item.phaseAverages.kumite)
            : (phaseCounts.kumite > 0 ? Math.round(phaseSums.kumite / phaseCounts.kumite) : (existing?.phaseAverages?.kumite ?? null)),
          aspectos: item.phaseAverages?.aspectos ?? existing?.phaseAverages?.aspectos ?? null
        };

        if (typeof item.phaseScores?.kihon === 'number' && item.phaseScores.kihon > 0 && typeof item.phaseAverages?.kihon === 'number' && item.phaseAdjustments?.kihon === undefined) {
          safePhaseAdjustments.kihon = item.phaseScores.kihon - Math.round(item.phaseAverages.kihon);
        }
        if (typeof item.phaseScores?.kata === 'number' && item.phaseScores.kata > 0 && typeof item.phaseAverages?.kata === 'number' && item.phaseAdjustments?.kata === undefined) {
          safePhaseAdjustments.kata = item.phaseScores.kata - Math.round(item.phaseAverages.kata);
        }
        if (typeof item.phaseScores?.kumite === 'number' && item.phaseScores.kumite > 0 && typeof item.phaseAverages?.kumite === 'number' && item.phaseAdjustments?.kumite === undefined) {
          safePhaseAdjustments.kumite = item.phaseScores.kumite - Math.round(item.phaseAverages.kumite);
        }

        calculatedPhaseScores = {
          kihon: typeof item.phaseScores?.kihon === 'number' && item.phaseScores.kihon > 0
            ? Math.min(100, Math.max(0, item.phaseScores.kihon))
            : (calculatedPhaseAverages.kihon !== null ? Math.min(100, Math.max(0, calculatedPhaseAverages.kihon + (safePhaseAdjustments.kihon || 0))) : null),
          kata: typeof item.phaseScores?.kata === 'number' && item.phaseScores.kata > 0
            ? Math.min(100, Math.max(0, item.phaseScores.kata))
            : (calculatedPhaseAverages.kata !== null ? Math.min(100, Math.max(0, calculatedPhaseAverages.kata + (safePhaseAdjustments.kata || 0))) : null),
          kumite: typeof item.phaseScores?.kumite === 'number' && item.phaseScores.kumite > 0
            ? Math.min(100, Math.max(0, item.phaseScores.kumite))
            : (calculatedPhaseAverages.kumite !== null ? Math.min(100, Math.max(0, calculatedPhaseAverages.kumite + (safePhaseAdjustments.kumite || 0))) : null)
        };

        const evaluatedPhases = [calculatedPhaseScores.kihon, calculatedPhaseScores.kata, calculatedPhaseScores.kumite]
          .filter(v => typeof v === 'number');
        if (evaluatedPhases.length > 0) {
          calculatedPercentage = Math.round(evaluatedPhases.reduce((a, b) => a + b, 0) / evaluatedPhases.length);
        } else if (typeof item.percentage === 'number' && item.percentage > 0) {
          calculatedPercentage = item.percentage;
        }
      }

      // Fusión defensiva de phaseAverages y phaseScores para nunca perder fases previas (Kihon / Kata / Kumite)
      const mergeNumericPhaseMap = (...sources) => {
        const out = {};
        for (const src of sources) {
          if (!src || typeof src !== 'object') continue;
          for (const [pk, pv] of Object.entries(src)) {
            if (typeof pv === 'number' && Number.isFinite(pv) && pv > 0) {
              out[pk] = Math.min(100, Math.max(0, Math.round(pv)));
            }
          }
        }
        return out;
      };

      const finalPhaseAverages = mergeNumericPhaseMap(existing?.phaseAverages, calculatedPhaseAverages, item.phaseAverages);
      const finalPhaseScores = mergeNumericPhaseMap(existing?.phaseScores, calculatedPhaseScores, item.phaseScores);

      const mergedEvaluatedPhases = [finalPhaseScores.kihon, finalPhaseScores.kata, finalPhaseScores.kumite]
        .filter(v => typeof v === 'number' && v > 0);
      if (mergedEvaluatedPhases.length > 0) {
        calculatedPercentage = Math.round(mergedEvaluatedPhases.reduce((a, b) => a + b, 0) / mergedEvaluatedPhases.length);
      }

      const minPassingScore = gConf ? getMinPassingScore(student.targetRank || student.currentRank, gConf) : 70;
      const resolvedFinalComments = typeof item.finalComments === 'string' && item.finalComments.trim()
        ? item.finalComments.trim().substring(0, 3000)
        : (existing?.finalComments || '');

      const payload = {
        ...(safeCallObjId ? { callId: safeCallObjId } : {}),
        studentId: student._id,
        studentName: student.name,
        studentRank: student.currentRank || '10° Kyu (Cinta Blanca)',
        targetRank: student.targetRank || student.currentRank || '10° Kyu (Cinta Blanca)',
        dojoId: student.dojoId,
        syllabusId: safeSyllabusId,
        syllabusName: safeSyllabusName,
        scores: mergedScores,
        techniqueAverages: mergedTechniqueAverages,
        observations: mergedObservations,
        phaseNotes: mergedPhaseNotes,
        phaseAverages: finalPhaseAverages,
        phaseAdjustments: safePhaseAdjustments,
        phaseScores: finalPhaseScores,
        percentage: Math.max(0, Math.min(100, Math.round(Number(calculatedPercentage) || 0))),
        pointsEarned: Math.max(0, Math.min(5000, Number(item.pointsEarned) || 0)),
        pointsPossible: Math.max(0, Math.min(5000, Number(item.pointsPossible) || 0)),
        isPassed: calculatedPercentage > 0 ? (calculatedPercentage >= minPassingScore) : Boolean(item.isPassed),
        evaluatorName: safeEvaluatorName,
        evaluatorEmail: safeEmail,
        recordedByEmail: authCheck.user.email,
        recordedByName: authCheck.user.name,
        finalComments: resolvedFinalComments,
        notes: effectiveNotes,
        evaluatedAt: now
      };

      const updateFilter = {
        studentId: student._id,
        evaluatorEmail: safeEmail,
        ...(safeCallObjId ? { callId: safeCallObjId } : { syllabusId: safeSyllabusId })
      };

      evalBulkOps.push({
        updateOne: {
          filter: updateFilter,
          update: { $set: payload },
          upsert: true
        }
      });

      if (safeCallObjId && resolvedFinalComments && (safeEvaluatorName.toLowerCase().includes('roy') || safeEmail.toLowerCase().includes('roy') || Boolean(item.finalComments))) {
        consolidationCommentOps.push({
          updateOne: {
            filter: { callId: safeCallObjId, studentId: student._id },
            update: { $set: { finalComments: resolvedFinalComments } }
          }
        });
      }
    }

    // 4. Un único bulkWrite en MongoDB para todo el bloque
    if (evalBulkOps.length > 0) {
      await TechnicalExamEvaluation.bulkWrite(evalBulkOps, { ordered: false });
    }
    if (consolidationCommentOps.length > 0) {
      await TechnicalExamConsolidation.bulkWrite(consolidationCommentOps, { ordered: false }).catch(() => null);
    }

    // 5. Si el Sensei confirmó el cierre de una fase (Kihon / Kata / Kumite), recalcular y sincronizar
    //    de inmediato los promedios colegiados en TechnicalExamConsolidation directo desde MongoDB
    let consolidatedUpdatedCount = 0;
    if (phaseCompleted && safeCallObjId && uniqueStudentObjIds.length > 0) {
      try {
        const [allStudentEvals, existingConsDocs, callMetaDoc] = await Promise.all([
          TechnicalExamEvaluation.find({
            callId: safeCallObjId,
            studentId: { $in: uniqueStudentObjIds }
          })
            .select('studentId evaluatorName evaluatorEmail percentage phaseScores phaseAverages syllabusId syllabusName')
            .lean(),
          TechnicalExamConsolidation.find({
            callId: safeCallObjId,
            studentId: { $in: uniqueStudentObjIds }
          }).lean(),
          getCachedCallMeta(safeCallIdStr)
        ]);

        const evalsByStudentId = new Map();
        allStudentEvals.forEach(ev => {
          const k = ev.studentId.toString();
          if (!evalsByStudentId.has(k)) evalsByStudentId.set(k, []);
          evalsByStudentId.get(k).push(ev);
        });

        const existingConsMap = new Map();
        existingConsDocs.forEach(c => existingConsMap.set(c.studentId.toString(), c));

        const consBulkOps = [];
        for (const sObjId of uniqueStudentObjIds) {
          const sId = sObjId.toString();
          const stEvals = evalsByStudentId.get(sId) || [];
          if (stEvals.length === 0) continue;

          const student = studentMap.get(sId);
          const existingCons = existingConsMap.get(sId) || null;

          const kihonVals = [];
          const kataVals = [];
          const kumiteVals = [];
          const pctVals = [];
          const evalSummaries = [];

          stEvals.forEach(ev => {
            const ps = ev.phaseScores || {};
            const pa = ev.phaseAverages || {};
            const k = typeof ps.kihon === 'number' && ps.kihon > 0 ? ps.kihon : (typeof pa.kihon === 'number' && pa.kihon > 0 ? pa.kihon : null);
            const ka = typeof ps.kata === 'number' && ps.kata > 0 ? ps.kata : (typeof pa.kata === 'number' && pa.kata > 0 ? pa.kata : null);
            const ku = typeof ps.kumite === 'number' && ps.kumite > 0 ? ps.kumite : (typeof pa.kumite === 'number' && pa.kumite > 0 ? pa.kumite : null);
            const pct = typeof ev.percentage === 'number' && ev.percentage > 0 ? ev.percentage : null;

            if (k !== null) kihonVals.push(k);
            if (ka !== null) kataVals.push(ka);
            if (ku !== null) kumiteVals.push(ku);
            if (pct !== null) pctVals.push(pct);

            evalSummaries.push({
              evaluatorName: ev.evaluatorName || 'Sinodal',
              evaluatorEmail: ev.evaluatorEmail || '',
              percentage: pct || 0,
              phaseScores: { kihon: k, kata: ka, kumite: ku }
            });
          });

          const avgKihon = kihonVals.length > 0 ? Math.round(kihonVals.reduce((a, b) => a + b, 0) / kihonVals.length) : null;
          const avgKata = kataVals.length > 0 ? Math.round(kataVals.reduce((a, b) => a + b, 0) / kataVals.length) : null;
          const avgKumite = kumiteVals.length > 0 ? Math.round(kumiteVals.reduce((a, b) => a + b, 0) / kumiteVals.length) : null;

          const activePhases = [avgKihon, avgKata, avgKumite].filter(v => typeof v === 'number' && v > 0);
          const baseTechnical = activePhases.length > 0
            ? Math.round(activePhases.reduce((a, b) => a + b, 0) / activePhases.length)
            : (pctVals.length > 0 ? Math.round(pctVals.reduce((a, b) => a + b, 0) / pctVals.length) : 0);

          const adj = Number(existingCons?.martialAdjustment || 0);
          const finalGrade = Math.min(100, Math.max(0, Math.round(baseTechnical + adj)));
          const aspInfo = (callMetaDoc?.aspirants || []).find(a => String(a.studentId) === sId);
          const targetRankStr = existingCons?.promotedRank || aspInfo?.targetRank || student?.targetRank || student?.currentRank || '9° Kyu (Cinta Amarilla)';
          const minPass = gConf ? getMinPassingScore(targetRankStr, gConf) : 70;
          const isPassed = finalGrade >= minPass;

          const phaseScoresObj = {};
          if (avgKihon !== null) phaseScoresObj.kihon = avgKihon;
          if (avgKata !== null) phaseScoresObj.kata = avgKata;
          if (avgKumite !== null) phaseScoresObj.kumite = avgKumite;

          consBulkOps.push({
            updateOne: {
              filter: existingCons?._id ? { _id: existingCons._id } : { callId: safeCallObjId, studentId: sObjId },
              update: {
                $set: {
                  callId: safeCallObjId,
                  studentId: sObjId,
                  studentName: student?.name || aspInfo?.studentName || 'Estudiante',
                  studentRank: student?.currentRank || aspInfo?.currentRank || '10° Kyu (Cinta Blanca)',
                  targetRank: targetRankStr,
                  promotedRank: targetRankStr,
                  dojoId: student?.dojoId || callMetaDoc?.dojoId,
                  dojoName: callMetaDoc?.dojoName || '',
                  syllabusId: existingCons?.syllabusId || stEvals[0]?.syllabusId || '',
                  syllabusName: existingCons?.syllabusName || stEvals[0]?.syllabusName || 'Temario Oficial ISKF',
                  evaluators: evalSummaries,
                  evaluatorCount: evalSummaries.length,
                  phaseScores: phaseScoresObj,
                  technicalPercentage: baseTechnical,
                  martialAdjustment: adj,
                  martialAdjustmentReason: existingCons?.martialAdjustmentReason || '',
                  finalComments: existingCons?.finalComments || '',
                  overallPercentage: finalGrade,
                  finalGrade,
                  officialVerdict: isPassed ? 'Aprobado' : 'Reprobado',
                  isPassed,
                  consolidatedBy: existingCons?.consolidatedBy || 'Sincronización Automática de Tribunal',
                  status: existingCons?.status || 'expuesto',
                  consolidatedAt: now
                }
              },
              upsert: true
            }
          });
        }

        if (consBulkOps.length > 0) {
          await TechnicalExamConsolidation.bulkWrite(consBulkOps, { ordered: false });
          consolidatedUpdatedCount = consBulkOps.length;
        }
      } catch (consErr) {
        console.warn('Advertencia actualizando consolidación automática de fase:', consErr);
      }
    }

    if (safeCallIdStr) {
      MEMORY_CACHE.tribunalProgress.delete(safeCallIdStr);
      revalidatePath(`/admin/examinations/technical/${safeCallIdStr}/monitor`);
    }

    return {
      success: true,
      count: evalBulkOps.length,
      consolidatedUpdatedCount,
      phaseCompleted: Boolean(phaseCompleted),
      completedPhase: completedPhase || null,
      tribunalUpdatedAt: now.toISOString()
    };
  } catch (error) {
    console.error('Error al guardar bloque de calificaciones en lote:', error);
    return { success: false, error: error.message || 'Error al procesar el guardado por lote del bloque.' };
  }
}

/**
 * Obtener todas las calificaciones emitidas por un evaluador específico en una convocatoria
 */
export async function getEvaluatorGradesForCall({ callId, evaluatorEmail }) {
  try {
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    if (!authCheck.ok) {
      return { success: false, code: authCheck.code, error: authCheck.error, evaluations: [] };
    }

    await dbConnect();
    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, evaluations: [] };
    }

    const isPrivilegedStaff = authCheck.isAdmin || authCheck.isEditor;
    const requestedEmail = String(evaluatorEmail || authCheck.user.email || '').trim().toLowerCase();
    if (!requestedEmail) return { success: false, evaluations: [] };

    const callRecord = await getCachedCallMeta(callId);
    if (!callRecord) return { success: false, evaluations: [] };

    if (!isPrivilegedStaff) {
      const expectedPin = await ensureCallEvaluatorPin(callRecord, TechnicalExamCall);
      const pinValid = await hasValidEvaluatorPinCookie({
        callId: String(callId),
        email: authCheck.user.email,
        pin: expectedPin
      });
      if (!pinValid) {
        return { success: false, code: 'PIN_REQUIRED', error: 'PIN de mesa requerido.', evaluations: [] };
      }
    }

    const convokedMatch = findConvokedEvaluator(callRecord, requestedEmail);
    const emailCandidates = convokedMatch
      ? [...new Set([convokedMatch.email, convokedMatch.rawEmail].filter(Boolean))]
      : [requestedEmail];

    const callObjId = new mongoose.Types.ObjectId(callId);
    const evals = await TechnicalExamEvaluation.find({
      $or: [{ callId: callObjId }, { callId: String(callId) }],
      evaluatorEmail: { $in: emailCandidates }
    }).lean();

    const evalPayload = {
      success: true,
      evaluations: evals.map(ev => ({
        _id: ev._id.toString(),
        id: ev._id.toString(),
        studentId: ev.studentId.toString(),
        studentName: ev.studentName,
        scores: ev.scores || {},
        techniqueAverages: ev.techniqueAverages || {},
        observations: ev.observations || {},
        percentage: ev.percentage || 0,
        isPassed: Boolean(ev.isPassed),
        phaseNotes: ev.phaseNotes || {},
        phaseAverages: ev.phaseAverages || {},
        phaseAdjustments: ev.phaseAdjustments || { kihon: 0, kata: 0, kumite: 0 },
        phaseScores: ev.phaseScores || {},
        notes: ev.notes || '',
        evaluatedAt: ev.evaluatedAt ? ev.evaluatedAt.toISOString() : null
      }))
    };
    return JSON.parse(JSON.stringify(evalPayload));
  } catch (error) {
    console.error('Error al obtener evaluaciones del evaluador:', error);
    return { success: false, evaluations: [] };
  }
}

/**
 * Obtener el progreso en vivo de todos los Senseis del Tribunal para una convocatoria
 */
function getCanonicalEvaluatorEmail(rawEmail, rawName) {
  const email = (rawEmail || '').toLowerCase().trim();
  const name = (rawName || '').toLowerCase().trim();

  if (email.includes('roygatjens') || email === 'roy@iskf.cr' || email.includes('senseiroy') || name.includes('roy gatjens')) {
    return 'roygatjens@iskf.cr';
  }
  if (email.includes('meiyoiskf') || email.includes('delia') || name.includes('delia calder')) {
    return 'meiyoiskf@gmail.com';
  }
  if (email.includes('luis.roman') || name.includes('luis román') || name.includes('luis roman')) {
    return 'luis.roman@sekcostarica.com';
  }
  if (email.includes('andrea.maroto') || email.includes('andreamaroto') || name.includes('andrea maroto')) {
    return 'andrea.maroto@sekcostarica.com';
  }
  return email;
}

function getCanonicalEvaluatorName(canonicalEmail, fallbackName) {
  if (canonicalEmail === 'roygatjens@iskf.cr') return 'Sensei Roy Gatjens';
  if (canonicalEmail === 'meiyoiskf@gmail.com') return 'Sensei Delia Calderón Quirós';
  if (canonicalEmail === 'luis.roman@sekcostarica.com') return 'Sensei Luis Román Navarro';
  if (canonicalEmail === 'andrea.maroto@sekcostarica.com') return 'Sensei Andrea Maroto';
  return fallbackName || 'Sinodal ISKF';
}

export async function getTribunalProgressForCall(params) {
  try {
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    if (!authCheck.ok) {
      return { success: false, code: authCheck.code, error: authCheck.error };
    }

    await dbConnect();

    const callId = typeof params === 'string' ? params : (params?.callId || params?.id);

    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }

    const isPrivilegedStaff = authCheck.isAdmin || authCheck.isEditor;
    const callMeta = await getCachedCallMeta(callId);
    if (!callMeta) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    if (!isPrivilegedStaff) {
      const expectedPin = await ensureCallEvaluatorPin(callMeta, TechnicalExamCall);
      const pinValid = await hasValidEvaluatorPinCookie({
        callId: String(callId),
        email: authCheck.user.email,
        pin: expectedPin
      });
      if (!pinValid) {
        return { success: false, code: 'PIN_REQUIRED', error: 'PIN de mesa requerido.' };
      }
    }

    const stripSecretsForNonAdmin = (payload) => {
      if (isPrivilegedStaff) return payload;
      return {
        ...payload,
        evaluatorPin: undefined,
        progressByEvaluator: (payload.progressByEvaluator || []).map(item => ({
          ...item,
          evaluator: item.evaluator
            ? {
                name: item.evaluator.name,
                email: item.evaluator.email,
                role: item.evaluator.role
              }
            : item.evaluator
        }))
      };
    };

    const cIdStr = String(callId);
    const nowTime = Date.now();
    const cachedEntry = MEMORY_CACHE.tribunalProgress?.get(cIdStr);
    if (!params?.forceRefresh && cachedEntry && cachedEntry.expiresAt > nowTime) {
      return stripSecretsForNonAdmin(cachedEntry.data);
    }

    const call = await TechnicalExamCall.findById(callId).lean();
    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }
    const callEvaluatorPin = await ensureCallEvaluatorPin(call, TechnicalExamCall);

    const dojo = call.dojoId ? await getCachedDojo(call.dojoId) : null;
    const dojoLogo = dojo?.logo || '/images/dojos/default_logo.jpg';
    const dojoName = dojo?.name || call.dojoName || 'Dojo ISKF';

    const rawStudentIds = [
      ...(call.aspirants || []).map(a => a.studentId.toString()),
      ...(call.schedules || []).flatMap(s => (s.studentIds || []).map(String))
    ];
    const uniqueStudentIds = [...new Set(rawStudentIds)].filter(id => mongoose.Types.ObjectId.isValid(id));

    // Helper para generar tokens seguros si faltan
    const generateToken = () => generateSecureEvaluatorToken();

    // 1. Evaluadores oficiales configurados en la convocatoria con canonicalización
    const evaluatorsMap = new Map();
    (call.evaluators || []).forEach(e => {
      const cEmail = getCanonicalEvaluatorEmail(e.email, e.name);
      if (cEmail && !evaluatorsMap.has(cEmail)) {
        evaluatorsMap.set(cEmail, {
          name: getCanonicalEvaluatorName(cEmail, e.name),
          email: cEmail,
          role: e.role || 'Sinodal',
          token: e.token || generateToken(e.name)
        });
      }
    });

    const studentObjIds = uniqueStudentIds.map(id => new mongoose.Types.ObjectId(id));
    const callObjId = new mongoose.Types.ObjectId(call._id);

    // 2. Ejecutar consultas en PARALELO estrictamente para ESTA convocatoria (sin contaminar con exámenes pasados)
    const [allCallEvals, consolidations, dbStudents, gradeConfigDoc, rawDbSyllabi] = await Promise.all([
      TechnicalExamEvaluation.find({
        $or: [
          { callId: callObjId },
          { callId: cIdStr }
        ]
      }).sort({ updatedAt: -1, createdAt: -1 }).lean(),
      TechnicalExamConsolidation.find({
        $or: [
          { callId: callObjId },
          { callId: cIdStr }
        ]
      }).sort({ updatedAt: -1, createdAt: -1 }).lean(),
      studentObjIds.length > 0
        ? Student.find({ _id: { $in: studentObjIds } }).select('name currentRank targetRank positiveAspects birthDate hasSpecialCondition specialCondition').lean()
        : Promise.resolve([]),
      getCachedGradeConfig(),
      getCachedAllSyllabi()
    ]);

    const dbStudentsMap = new Map();
    dbStudents.forEach(st => {
      dbStudentsMap.set(st._id.toString(), st);
    });

    // Mostrar EXCLUSIVAMENTE los Senseis convocados oficialmente en esta evaluación (call.evaluators)
    const configuredEvaluators = Array.from(evaluatorsMap.values());

    // 0. Mapeo estricto de técnicas del temario por fase para reflejar exactamente lo guardado sin adivinanzas
    const techGroupMap = {};
    let expectedKihon = 0;
    let expectedKata = 0;
    let expectedKumite = 0;

    (call.syllabusSnapshots || []).forEach(snap => {
      (snap.techniques || []).forEach(t => {
        if (t.id) {
          const grp = (t.group || t.phase || 'kihon').toLowerCase();
          techGroupMap[t.id] = grp;
          if (grp === 'kihon') expectedKihon++;
          else if (grp === 'kata') expectedKata++;
          else if (grp === 'kumite') expectedKumite++;
        }
      });
    });

    if (expectedKihon === 0) expectedKihon = 6;
    if (expectedKata === 0) expectedKata = 1;
    if (expectedKumite === 0) expectedKumite = 1;
    const totalExpectedTechniques = expectedKihon + expectedKata + expectedKumite;

    const progressByEvaluator = configuredEvaluators.map((ev) => {
      const cleanEmail = String(ev.email || '').trim().toLowerCase();
      const evals = allCallEvals.filter(e => getCanonicalEvaluatorEmail(e.evaluatorEmail, e.evaluatorName) === cleanEmail);

      const evaluationsByStudent = {};
      let totalPercentage = 0;
      let passedCount = 0;
      let lastEvaluatedAt = null;
      let lastEvaluatedStudentName = '';

      let totalScoresCount = 0;
      const evaluatedTechniques = new Set();
      let lastTechnique = '';

      evals.forEach(item => {
        const stId = item.studentId.toString();
        if (evaluationsByStudent[stId]) return; // Conservar la evaluación más reciente del aspirante para este juez

        const scCount = Object.keys(item.scores || {}).length;
        totalScoresCount += scCount;

        Object.keys(item.techniqueAverages || {}).forEach(k => evaluatedTechniques.add(k));

        // Conteo exacto de notas reales por fase
        const phaseScores = { kihon: 0, kata: 0, kumite: 0, aspectos: 0 };
        const phaseTechniques = {
          kihon: new Set(),
          kata: new Set(),
          kumite: new Set(),
          aspectos: new Set()
        };

        Object.entries(item.scores || {}).forEach(([k, val]) => {
          if (typeof val !== 'number' || val <= 0) return;
          const prefix = k.split('_')[0];
          const grpFromMap = techGroupMap[prefix];
          if (grpFromMap && phaseScores[grpFromMap] !== undefined) {
            phaseScores[grpFromMap]++;
          } else if (k.includes('_kata_') || prefix.includes('-ka') || k.startsWith('kata_') || /^kata\d+_/.test(k)) {
            phaseScores.kata++;
          } else if (k.includes('_kumite_') || prefix.includes('-ku') || k.startsWith('kumite_')) {
            phaseScores.kumite++;
          } else if (k.startsWith('aspect_') || k.startsWith('eval_aspect_') || k.includes('_aspectos_')) {
            phaseScores.aspectos++;
          } else {
            phaseScores.kihon++;
          }
        });

        Object.keys(item.techniqueAverages || {}).forEach(techKey => {
          const grp = techGroupMap[techKey] || (techKey.includes('-ka') || /^kata\d*$/.test(techKey) ? 'kata' : techKey.includes('-ku') || techKey === 'kumite' ? 'kumite' : techKey.startsWith('aspect') ? 'aspectos' : 'kihon');
          if (phaseTechniques[grp]) {
            phaseTechniques[grp].add(techKey);
          }
        });

        const pNotes = item.phaseNotes || {};

        const kihonStarted = phaseScores.kihon > 0 || phaseTechniques.kihon.size > 0 || Boolean(pNotes.kihon);
        const kihonDone = kihonStarted && (phaseTechniques.kihon.size >= expectedKihon || phaseScores.kihon >= expectedKihon * 3);

        const kataStarted = phaseScores.kata > 0 || phaseTechniques.kata.size > 0 || Boolean(pNotes.kata);
        const kataDone = kataStarted && (phaseTechniques.kata.size >= expectedKata || phaseScores.kata >= expectedKata * 8);

        const kumiteStarted = phaseScores.kumite > 0 || phaseTechniques.kumite.size > 0 || Boolean(pNotes.kumite);
        const kumiteDone = kumiteStarted && (phaseTechniques.kumite.size >= expectedKumite || phaseScores.kumite >= expectedKumite * 3);

        const totalEvaluatedTechs = phaseTechniques.kihon.size + phaseTechniques.kata.size + phaseTechniques.kumite.size;
        const isFullyDone = (expectedKumite > 0 ? kumiteDone : true) && (expectedKata > 0 ? kataDone : true) && (expectedKihon > 0 ? kihonDone : true);

        // Promedios por fase para este evaluador (normalizados a 0-100%)
        const phaseSums = { kihon: 0, kata: 0, kumite: 0, aspectos: 0 };
        const phaseCounts = { kihon: 0, kata: 0, kumite: 0, aspectos: 0 };

        Object.entries(item.techniqueAverages || {}).forEach(([techId, avgVal]) => {
          if (typeof avgVal !== 'number') return;
          const grp = techGroupMap[techId] || (techId.includes('-ka') ? 'kata' : techId.includes('-ku') ? 'kumite' : (techId.startsWith('aspect') ? 'aspectos' : 'kihon'));
          if (phaseSums[grp] !== undefined) {
            const normalized = avgVal <= 10 ? avgVal * 10 : avgVal;
            phaseSums[grp] += normalized;
            phaseCounts[grp]++;
          }
        });

        const savedPhaseScores = item.phaseScores || {};
        const savedPhaseAverages = item.phaseAverages || {};
        const savedPhaseAdjustments = item.phaseAdjustments || {};

        const rawKihon = phaseCounts.kihon > 0 ? Math.round(phaseSums.kihon / phaseCounts.kihon) : (savedPhaseAverages.kihon ?? null);
        const rawKata = phaseCounts.kata > 0 ? Math.round(phaseSums.kata / phaseCounts.kata) : (savedPhaseAverages.kata ?? null);
        const rawKumite = phaseCounts.kumite > 0 ? Math.round(phaseSums.kumite / phaseCounts.kumite) : (savedPhaseAverages.kumite ?? null);
        const rawAspectos = phaseCounts.aspectos > 0 ? Math.round(phaseSums.aspectos / phaseCounts.aspectos) : (savedPhaseAverages.aspectos ?? null);

        const effectiveKihon = typeof savedPhaseScores.kihon === 'number' && savedPhaseScores.kihon > 0
          ? savedPhaseScores.kihon
          : (rawKihon !== null ? Math.min(100, Math.max(0, rawKihon + Number(savedPhaseAdjustments.kihon || 0))) : null);

        const effectiveKata = typeof savedPhaseScores.kata === 'number' && savedPhaseScores.kata > 0
          ? savedPhaseScores.kata
          : (rawKata !== null ? Math.min(100, Math.max(0, rawKata + Number(savedPhaseAdjustments.kata || 0))) : null);

        const effectiveKumite = typeof savedPhaseScores.kumite === 'number' && savedPhaseScores.kumite > 0
          ? savedPhaseScores.kumite
          : (rawKumite !== null ? Math.min(100, Math.max(0, rawKumite + Number(savedPhaseAdjustments.kumite || 0))) : null);

        const fallbackKihon = (effectiveKihon === null && effectiveKata === null && effectiveKumite === null && typeof item.percentage === 'number' && item.percentage > 0)
          ? item.percentage
          : effectiveKihon;

        const effectivePhaseScores = {
          kihon: fallbackKihon !== null ? Math.min(100, Math.max(0, fallbackKihon)) : null,
          kata: effectiveKata !== null ? Math.min(100, Math.max(0, effectiveKata)) : null,
          kumite: effectiveKumite !== null ? Math.min(100, Math.max(0, effectiveKumite)) : null
        };

        const phaseAverages = {
          kihon: rawKihon ?? effectiveKihon,
          kata: rawKata ?? effectiveKata,
          kumite: rawKumite ?? effectiveKumite,
          aspectos: rawAspectos,
          total: item.percentage || 0
        };

        // El promedio colegiado de este evaluador se equilibra equitativamente entre las fases evaluadas
        const evaluatedPhaseAvgs = [effectivePhaseScores.kihon, effectivePhaseScores.kata, effectivePhaseScores.kumite].filter(v => typeof v === 'number' && v > 0);
        const balancedPercentage = evaluatedPhaseAvgs.length > 0
          ? Math.round(evaluatedPhaseAvgs.reduce((a, b) => a + b, 0) / evaluatedPhaseAvgs.length)
          : (typeof item.percentage === 'number' && item.percentage > 0 ? item.percentage : (item.generalScore || item.overallScore || 0));

        phaseAverages.total = balancedPercentage;

        const studentObj = (call.aspirants || []).find(s => (s.studentId || s._id || s.id)?.toString() === stId);
        const dbSt = dbStudentsMap.get(stId);
        const studentRank = studentObj?.targetRank || dbSt?.targetRank || studentObj?.currentRank || dbSt?.currentRank || item.studentRank || '10° Kyu (Cinta Blanca)';
        const minPassingScore = getMinPassingScore(studentRank, gradeConfigDoc);

        evaluationsByStudent[stId] = {
          id: item._id.toString(),
          studentId: stId,
          studentName: item.studentName,
          percentage: balancedPercentage,
          isPassed: balancedPercentage >= minPassingScore,
          minPassingScore,
          scoresCount: scCount,
          scores: item.scores || {},
          observations: item.observations || {},
          techniqueAverages: item.techniqueAverages || {},
          techniquesCount: Object.keys(item.techniqueAverages || {}).length,
          phaseNotes: item.phaseNotes || {},
          notes: item.notes || '',
          finalComments: item.finalComments || '',
          phaseAverages,
          phaseAdjustments: savedPhaseAdjustments,
          phaseScores: effectivePhaseScores,
          grades: item.grades || [],
          evaluatorName: ev.name,
          evaluatorRole: ev.role || 'Sinodal',
          evaluatedAt: item.evaluatedAt ? item.evaluatedAt.toISOString() : null,
          phaseStats: {
            kihon: {
              started: kihonStarted,
              done: kihonDone,
              scoresCount: phaseScores.kihon,
              techniquesCount: phaseTechniques.kihon.size,
              expectedTechniques: expectedKihon
            },
            kata: {
              started: kataStarted,
              done: kataDone,
              scoresCount: phaseScores.kata,
              techniquesCount: phaseTechniques.kata.size,
              expectedTechniques: expectedKata
            },
            kumite: {
              started: kumiteStarted,
              done: kumiteDone,
              scoresCount: phaseScores.kumite,
              techniquesCount: phaseTechniques.kumite.size,
              expectedTechniques: expectedKumite
            },
            totalEvaluatedTechs,
            totalExpectedTechs: totalExpectedTechniques,
            isFullyDone
          }
        };
        totalPercentage += balancedPercentage;
        if (balancedPercentage >= minPassingScore) passedCount += 1;

        if (!lastEvaluatedAt || new Date(item.evaluatedAt) > new Date(lastEvaluatedAt)) {
          lastEvaluatedAt = item.evaluatedAt ? item.evaluatedAt.toISOString() : null;
          lastEvaluatedStudentName = item.studentName;
          const techKeys = Object.keys(item.techniqueAverages || {});
          if (techKeys.length > 0) {
            lastTechnique = techKeys[techKeys.length - 1];
          }
        }
      });

      const evaluatedCount = evals.length;
      const totalToEvaluate = uniqueStudentIds.length;
      const percentCompleted = totalToEvaluate > 0 ? Math.round((evaluatedCount / totalToEvaluate) * 100) : 0;
      const avgGrade = evaluatedCount > 0 ? Math.round(totalPercentage / evaluatedCount) : 0;

      // Contadores exactos de sincronización confirmada en MongoDB por fase
      let kihonSyncedCount = 0;
      let kataSyncedCount = 0;
      let kumiteSyncedCount = 0;
      let allPhasesSyncedCount = 0;

      Object.values(evaluationsByStudent).forEach(stEv => {
        const ps = stEv?.phaseScores || {};
        const hasK = typeof ps.kihon === 'number' && ps.kihon > 0;
        const hasKa = typeof ps.kata === 'number' && ps.kata > 0;
        const hasKu = typeof ps.kumite === 'number' && ps.kumite > 0;
        if (hasK) kihonSyncedCount += 1;
        if (hasKa) kataSyncedCount += 1;
        if (hasKu) kumiteSyncedCount += 1;
        if (hasK && hasKa && hasKu) allPhasesSyncedCount += 1;
      });

      const isFullySynced = totalToEvaluate > 0 && evaluatedCount >= totalToEvaluate && allPhasesSyncedCount >= totalToEvaluate;

      return {
        evaluator: ev,
        totalToEvaluate,
        evaluatedCount,
        percentCompleted,
        avgGrade,
        passedCount,
        totalScoresCount,
        distinctTechniquesCount: evaluatedTechniques.size,
        lastTechnique,
        lastEvaluatedAt,
        lastEvaluatedStudentName,
        kihonSyncedCount,
        kataSyncedCount,
        kumiteSyncedCount,
        allPhasesSyncedCount,
        isFullySynced,
        evaluationsByStudent
      };
    });

    const consolidationsByStudent = {};
    consolidations.forEach(c => {
      consolidationsByStudent[c.studentId.toString()] = {
        id: c._id.toString(),
        finalGrade: c.finalGrade || c.overallPercentage || 0,
        technicalPercentage: c.technicalPercentage !== undefined ? c.technicalPercentage : (c.overallPercentage || 0),
        phaseScores: c.phaseScores || null,
        phaseAdjustments: c.phaseAdjustments || null,
        writtenScore: typeof c.writtenScore === 'number' && Number.isFinite(c.writtenScore) ? c.writtenScore : null,
        martialAdjustment: c.martialAdjustment || 0,
        martialAdjustmentReason: c.martialAdjustmentReason || '',
        finalComments: c.finalComments || '',
        customPhaseBullets: c.customPhaseBullets || null,
        officialVerdict: c.officialVerdict || (c.isPassed ? 'Aprobado' : 'Reprobado'),
        isPassed: Boolean(c.isPassed),
        promotedRank: c.promotedRank || c.targetRank,
        aiAnalysis: c.aiAnalysis || c.aiConsolidatedSummary || '',
        aiSourceHash: c.aiSourceHash || '',
        observations: c.observations || '',
        rawObservationsByTechnique: c.rawObservationsByTechnique || null,
        certificateIssued: Boolean(c.certificateIssued),
        consolidatedAt: c.consolidatedAt ? c.consolidatedAt.toISOString() : null
      };
    });

    const cleanCallSyllabusSnapshots = (call.syllabusSnapshots || []).map(s => ({
      _id: String(s.syllabusId || s._id || s.id || ''),
      id: String(s.id || s.syllabusId || s._id || ''),
      syllabusId: String(s.syllabusId || s._id || s.id || ''),
      targetRank: String(s.targetRank || ''),
      name: String(s.name || ''),
      version: Number(s.version) || 1,
      techniques: (s.techniques || []).map(t => ({
        id: String(t.id || ''),
        name: String(t.name || ''),
        group: String(t.group || ''),
        stance: String(t.stance || ''),
        direction: String(t.direction || ''),
        repetitions: Number(t.repetitions) || 3,
        tripType: String(t.tripType || ''),
        order: Number(t.order) || 0,
        embusen: String(t.embusen || ''),
        notes: String(t.notes || '')
      })),
      technicalAspects: (s.technicalAspects || []).map(a => ({
        id: String(a.id || ''),
        category: String(a.category || ''),
        categoryLabel: String(a.categoryLabel || ''),
        title: String(a.title || ''),
        subtitle: String(a.subtitle || ''),
        points: serializeAspectPoints(a.points),
        order: Number(a.order) || 0
      }))
    }));

    const cleanAllDbSyllabi = (rawDbSyllabi || []).map(s => ({
      _id: String(s._id || s.id || ''),
      id: String(s.id || s._id || ''),
      name: String(s.name || ''),
      targetRank: String(s.targetRank || ''),
      currentRank: String(s.currentRank || ''),
      version: Number(s.version) || 1,
      techniques: (s.techniques || []).map(t => ({
        id: String(t.id || ''),
        name: String(t.name || ''),
        group: String(t.group || ''),
        stance: String(t.stance || ''),
        direction: String(t.direction || ''),
        repetitions: Number(t.repetitions) || 3,
        tripType: String(t.tripType || ''),
        order: Number(t.order) || 0,
        embusen: String(t.embusen || ''),
        notes: String(t.notes || '')
      })),
      technicalAspects: (s.technicalAspects || []).map(a => ({
        id: String(a.id || ''),
        category: String(a.category || ''),
        categoryLabel: String(a.categoryLabel || ''),
        title: String(a.title || ''),
        subtitle: String(a.subtitle || ''),
        points: serializeAspectPoints(a.points),
        order: Number(a.order) || 0
      }))
    }));

    // Si la convocatoria sigue activa, priorizar los temarios vivos de MongoDB (ExamSyllabi) para evitar snapshots antiguos con points vacíos
    const syllabiSnapshots = call.status === 'cerrado' && cleanCallSyllabusSnapshots.length > 0
      ? [...cleanCallSyllabusSnapshots, ...cleanAllDbSyllabi]
      : [...cleanAllDbSyllabi, ...cleanCallSyllabusSnapshots];

    const aspirantsList = (call.aspirants || []).map(a => {
      const sId = a.studentId.toString();
      const dbSt = dbStudentsMap.get(sId);
      const currentRank = a.currentRank || dbSt?.currentRank || '10° Kyu (Cinta Blanca)';
      const rawTarget = a.targetRank || dbSt?.targetRank;
      const targetRank = rawTarget || currentRank || (call.syllabusSnapshots?.[0]?.targetRank || '9° Kyu (Cinta Amarilla)');
      const positiveAspects = (a.positiveAspects || dbSt?.positiveAspects || '').trim();

      // Resolver temario oficial y Katas exactos de este estudiante según su grado
      const studentSyllabus = findSyllabusForStudent(syllabiSnapshots, { currentRank, targetRank }) || cleanAllDbSyllabi[0];
      const syllabusTechniques = studentSyllabus?.techniques || [];
      const syllabusKatas = getKatasFromSyllabus(studentSyllabus);

      return {
        studentId: sId,
        studentName: a.studentName || dbSt?.name || 'Estudiante',
        currentRank,
        targetRank,
        positiveAspects,
        hasSpecialCondition: Boolean(dbSt?.hasSpecialCondition || (dbSt?.specialCondition && dbSt.specialCondition.trim().length > 0)),
        specialCondition: dbSt?.specialCondition || '',
        birthDate: dbSt?.birthDate ? dbSt.birthDate.toISOString() : null,
        scheduleBlock: a.scheduleBlock,
        syllabusName: studentSyllabus?.name || '',
        syllabusId: studentSyllabus?._id ? studentSyllabus._id.toString() : '',
        syllabusTechniques,
        syllabusKatas
      };
    });

    // Asegurar que si hay estudiantes en horarios (schedules) que no estaban en call.aspirants, se incluyan
    const seenAspirantIds = new Set(aspirantsList.map(a => a.studentId));
    uniqueStudentIds.forEach(stId => {
      if (!seenAspirantIds.has(stId)) {
        const dbSt = dbStudentsMap.get(stId);
        const currentRank = dbSt?.currentRank || '10° Kyu (Cinta Blanca)';
        const rawTarget = dbSt?.targetRank;
        const targetRank = rawTarget || currentRank || (call.syllabusSnapshots?.[0]?.targetRank || '9° Kyu (Cinta Amarilla)');
        const positiveAspects = (dbSt?.positiveAspects || '').trim();

        const studentSyllabus = findSyllabusForStudent(syllabiSnapshots, { currentRank, targetRank }) || cleanAllDbSyllabi[0];
        const syllabusTechniques = studentSyllabus?.techniques || [];
        const syllabusKatas = getKatasFromSyllabus(studentSyllabus);

        aspirantsList.push({
          studentId: stId,
          studentName: dbSt?.name || 'Estudiante',
          currentRank,
          targetRank,
          positiveAspects,
          scheduleBlock: '',
          syllabusName: studentSyllabus?.name || '',
          syllabusId: studentSyllabus?._id ? studentSyllabus._id.toString() : '',
          syllabusTechniques,
          syllabusKatas
        });
        seenAspirantIds.add(stId);
      }
    });

    const totalEvaluatorsCount = progressByEvaluator.length;
    const fullySyncedEvaluatorsCount = progressByEvaluator.filter(p => p.isFullySynced).length;
    const allEvaluatorsSynced = totalEvaluatorsCount > 0 && fullySyncedEvaluatorsCount === totalEvaluatorsCount;
    const savedConsolidationsCount = uniqueStudentIds.filter(stId => Boolean(consolidationsByStudent[stId])).length;

    // Estado de sincronización IA por estudiante (comparación de huella SHA-256 actual vs aiSourceHash en BD)
    const aiSyncStatusByStudent = {};
    let pendingAiCount = 0;
    let syncedAiCount = 0;

    uniqueStudentIds.forEach(stId => {
      const studentConvokedEvals = [];
      progressByEvaluator.forEach(p => {
        const rec = p.evaluationsByStudent?.[stId];
        if (rec) {
          studentConvokedEvals.push({
            evaluatorEmail: p.evaluator?.email || '',
            evaluatorName: p.evaluator?.name || '',
            phaseNotes: rec.phaseNotes || {},
            observations: rec.observations || {},
            scores: rec.scores || {}
          });
        }
      });

      const hasEvals = studentConvokedEvals.length > 0;
      const currentHash = hasEvals ? computeStudentAiSourceHash(studentConvokedEvals) : '';
      const cons = consolidationsByStudent[stId] || null;
      const savedHash = cons?.aiSourceHash || '';
      const hasBullets = hasNonEmptyPhaseBullets(cons?.customPhaseBullets);
      const hasPendingChanges = hasEvals && (!savedHash || savedHash !== currentHash || !hasBullets);

      if (hasEvals) {
        if (hasPendingChanges) pendingAiCount += 1;
        else syncedAiCount += 1;
      }

      aiSyncStatusByStudent[stId] = {
        hasEvals,
        hasBullets,
        hasPendingChanges,
        isUpToDate: hasEvals && !hasPendingChanges
      };
    });

    const progressPayload = {
      success: true,
      callId: call._id.toString(),
      title: call.title,
      status: call.status,
      isUnlocked: Boolean(call.isUnlocked || call.status === 'en_tatami'),
      evaluatorPin: callEvaluatorPin || '',
      dojoName,
      dojoLogo,
      totalAspirants: uniqueStudentIds.length,
      tribunalSyncSummary: {
        totalEvaluators: totalEvaluatorsCount,
        fullySyncedEvaluators: fullySyncedEvaluatorsCount,
        allEvaluatorsSynced,
        savedConsolidationsCount,
        totalAspirants: uniqueStudentIds.length,
        allAveragesPersisted: uniqueStudentIds.length > 0 && savedConsolidationsCount >= uniqueStudentIds.length,
        pendingAiCount,
        syncedAiCount
      },
      aiSyncStatusByStudent,
      syllabusSummary: {
        kihonCount: expectedKihon,
        kataCount: expectedKata,
        kumiteCount: expectedKumite,
        totalTechniques: totalExpectedTechniques
      },
      syllabusTechniques: (cleanCallSyllabusSnapshots?.[0]?.techniques || []),
      syllabusAspects: (cleanCallSyllabusSnapshots?.[0]?.technicalAspects || []),
      syllabiSnapshots,
      allSyllabi: cleanAllDbSyllabi,
      gradeConfig: gradeConfigDoc,
      consolidationsByStudent,
      aspirants: aspirantsList.sort(compareStudentsForExam),
      progressByEvaluator,
      schedules: (call.schedules || []).map((s, idx) => ({
        id: s._id ? s._id.toString() : (s.id || `tanda_${idx}`),
        blockName: s.blockName || `Tanda ${idx + 1}`,
        startTime: s.startTime || '',
        endTime: s.endTime || '',
        day: Number(s.day) === 2 ? 2 : 1,
        studentIds: (s.studentIds || []).map(String)
      }))
    };
    const sanitizedProgress = JSON.parse(JSON.stringify(progressPayload));
    MEMORY_CACHE.tribunalProgress.set(cIdStr, { data: sanitizedProgress, expiresAt: Date.now() + 5000 }); // 5s TTL
    return stripSecretsForNonAdmin(sanitizedProgress);
  } catch (error) {
    console.error('Error al obtener progreso del tribunal:', error);
    return { success: false, error: error.message || 'Error al obtener progreso del tribunal.' };
  }
}

/**
 * Consulta ultraliviana para sincronización periódica de tandas y alumnos en tiempo real
 */
export async function getCallSchedulesLatest({ callId, accessToken }) {
  try {
    if (!callId && !accessToken) {
      return { success: false, error: 'Identificador de convocatoria requerido.' };
    }
    const cacheKey = String(callId || accessToken);
    const now = Date.now();
    const cached = MEMORY_CACHE.schedulesLatest.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }

    await dbConnect();
    let call = null;
    if (callId && mongoose.Types.ObjectId.isValid(callId)) {
      call = await TechnicalExamCall.findById(callId).lean();
    }
    if (!call && accessToken && typeof accessToken === 'string') {
      call = await TechnicalExamCall.findOne({ accessToken: accessToken.trim() }).lean();
    }
    if (!call) return { success: false, error: 'Convocatoria no encontrada' };

    const rawStudentIds = [
      ...(call.aspirants || []).map(a => a.studentId.toString()),
      ...(call.schedules || []).flatMap(s => (s.studentIds || []).map(String))
    ];
    const uniqueStudentIds = [...new Set(rawStudentIds)].filter(id => mongoose.Types.ObjectId.isValid(id));

    const students = await Student.find({
      _id: { $in: uniqueStudentIds.map(id => new mongoose.Types.ObjectId(id)) }
    }).select('name birthDate currentRank targetRank photo dojoId dojoName status notes positiveAspects hasSpecialCondition specialCondition isPromotedForExam promotedAt').lean();

    const aspirantMap = new Map();
    (call.aspirants || []).forEach(a => {
      if (a.studentId) aspirantMap.set(a.studentId.toString(), a);
    });

    const resultPayload = {
      success: true,
      status: call.status,
      isUnlocked: Boolean(call.isUnlocked),
      maxPerTanda: call.maxPerTanda || 6,
      schedules: (call.schedules || []).map((s, idx) => ({
        id: s._id ? s._id.toString() : (s.id || `tanda_${idx}`),
        blockName: s.blockName || `Tanda ${idx + 1}`,
        startTime: s.startTime || '',
        endTime: s.endTime || '',
        day: Number(s.day) === 2 ? 2 : 1,
        targetRanks: s.targetRanks || [],
        studentIds: (s.studentIds || []).map(String)
      })),
      students: students.map(s => {
        const sId = s._id.toString();
        const asp = aspirantMap.get(sId);
        return {
          _id: sId,
          id: sId,
          name: s.name,
          birthDate: s.birthDate ? s.birthDate.toISOString() : null,
          currentRank: s.currentRank,
          targetRank: asp?.targetRank || s.targetRank || s.currentRank,
          photo: s.photo || '',
          dojoId: s.dojoId ? s.dojoId.toString() : '',
          dojoName: s.dojoName || '',
          status: s.status,
          notes: s.notes || '',
          positiveAspects: s.positiveAspects || '',
          hasSpecialCondition: Boolean(s.hasSpecialCondition),
          specialCondition: s.specialCondition || '',
          isPromotedForExam: Boolean(s.isPromotedForExam),
          examDay: Number(asp?.examDay) === 2 ? 2 : 1,
          promotedAt: s.promotedAt ? s.promotedAt.toISOString() : null
        };
      }).sort(compareStudentsForExam)
    };
    MEMORY_CACHE.schedulesLatest.set(cacheKey, { data: resultPayload, expiresAt: Date.now() + 2500 });
    return resultPayload;
  } catch (err) {
    console.error('Error al consultar horarios recientes de convocatoria:', err);
    return { success: false, error: err.message };
  }
}

/**
 * ============================================================================
 * MARCAR O DESMARCAR PAGO DE DERECHO DE EXAMEN DE UN KARATECA
 * Permite registrar y persistir en tiempo real el cobro del arancel de examen.
 * ============================================================================
 */
export async function toggleStudentPaymentForCall({ token, studentId, hasPaid }) {
  try {
    await dbConnect();

    if (!token || !studentId) {
      return { success: false, error: 'Parámetros insuficientes para actualizar pago.' };
    }

    const call = await TechnicalExamCall.findOne({ accessToken: token.trim() });
    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    const sIdStr = String(studentId);
    let updatedPaid = (call.paidStudentIds || []).map(String);

    if (hasPaid) {
      if (!updatedPaid.includes(sIdStr)) {
        updatedPaid.push(sIdStr);
      }
    } else {
      updatedPaid = updatedPaid.filter(id => id !== sIdStr);
    }

    call.paidStudentIds = updatedPaid;
    await call.save();

    revalidatePath(`/tandas/${token}`);
    revalidatePath(`/convocatoria/${token}`);
    revalidatePath('/admin/examinations/technical');

    return {
      success: true,
      paidStudentIds: updatedPaid,
      hasPaid: Boolean(hasPaid),
      studentId: sIdStr,
      message: hasPaid ? '✓ Pago registrado correctamente.' : '○ Pago marcado como pendiente.'
    };
  } catch (error) {
    console.error('Error al actualizar pago de examen:', error);
    return { success: false, error: 'Error de servidor al actualizar estado de pago.' };
  }
}

/**
 * ============================================================================
 * ACTUALIZAR ESTADO DE UNA TANDA EN VIVO (PENDIENTE, EN TATAMI, EVALUADA)
 * ============================================================================
 */
export async function updateTandaStatusByToken({ token, tandaIndex, status }) {
  try {
    await dbConnect();

    if (!token || tandaIndex === undefined) {
      return { success: false, error: 'Parámetros insuficientes.' };
    }

    const validStatuses = ['pendiente', 'en_tatami', 'evaluada'];
    if (!validStatuses.includes(status)) {
      return { success: false, error: 'Estado de tanda inválido.' };
    }

    const call = await TechnicalExamCall.findOne({ accessToken: token.trim() });
    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    const idx = Number(tandaIndex);
    if (!call.schedules || !call.schedules[idx]) {
      return { success: false, error: 'Tanda no encontrada en la convocatoria.' };
    }

    call.schedules[idx].status = status;
    await call.save();

    revalidatePath(`/tandas/${token}`);
    revalidatePath(`/convocatoria/${token}`);
    revalidatePath('/admin/examinations/technical');

    return {
      success: true,
      tandaIndex: idx,
      status,
      message: `Tanda actualizada a "${status}".`
    };
  } catch (error) {
    console.error('Error al actualizar estado de tanda:', error);
    return { success: false, error: 'Error de servidor al actualizar estado de la tanda.' };
  }
}

/**
 * Obtener todos los detalles de una convocatoria técnica para vistas modulares y rutas dedicadas
 */
export async function getTechnicalExamCallDetails(callId) {
  try {
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    if (!authCheck.ok || (!authCheck.isAdmin && !authCheck.isEditor)) {
      return { success: false, error: 'No autorizado.' };
    }

    await dbConnect();
    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }

    const callDoc = await TechnicalExamCall.findById(callId).lean();
    if (!callDoc) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    const expectedPin = await ensureCallEvaluatorPin(callDoc, TechnicalExamCall);
    callDoc.evaluatorPin = expectedPin;
    const pinVerifiedForSession = await hasValidEvaluatorPinCookie({
      callId: callDoc._id.toString(),
      email: authCheck.user.email,
      pin: expectedPin
    });
    const call = JSON.parse(JSON.stringify(callDoc));

    // Identificar aspirantes convocados y alumnos en bloques
    const rawStudentIds = [
      ...(call.aspirants || []).map(a => a.studentId?.toString()),
      ...(call.schedules || []).flatMap(s => (s.studentIds || []).map(String))
    ].filter(Boolean);
    const uniqueStudentIds = [...new Set(rawStudentIds)].filter(id => mongoose.Types.ObjectId.isValid(id));

    let students = [];
    if (uniqueStudentIds.length > 0) {
      const studentDocs = await Student.find({ _id: { $in: uniqueStudentIds } })
        .select('name currentRank targetRank dojoId birthDate photoUrl identityNumber')
        .lean();
      students = JSON.parse(JSON.stringify(studentDocs));
    }

    const studentMap = new Map();
    students.forEach(s => studentMap.set(String(s._id || s.id), s));

    const enrichedStudents = (call.aspirants || []).map(a => {
      const sId = String(a.studentId || a._id || a.id);
      const base = studentMap.get(sId) || {};
      return {
        ...base,
        _id: sId,
        id: sId,
        name: a.studentName || base.name || 'Karateca',
        currentRank: a.currentRank || base.currentRank || '10° Kyu',
        targetRank: a.targetRank || base.targetRank || '9° Kyu',
        examDay: Number(a.examDay) === 2 ? 2 : 1,
        scheduleBlock: a.scheduleBlock || ''
      };
    });

    uniqueStudentIds.forEach(sId => {
      if (!enrichedStudents.some(s => String(s._id || s.id) === String(sId))) {
        const base = studentMap.get(String(sId));
        if (base) {
          enrichedStudents.push({
            ...base,
            _id: String(base._id || base.id),
            id: String(base._id || base.id),
            examDay: 1
          });
        }
      }
    });

    return {
      success: true,
      call,
      students: enrichedStudents,
      pinVerifiedForSession,
      currentUser: {
        name: authCheck.user.name,
        email: authCheck.user.email,
        role: authCheck.user.role
      }
    };
  } catch (error) {
    console.error('Error al obtener detalles de convocatoria técnica:', error);
    return { success: false, error: error.message || 'Error al obtener la convocatoria.' };
  }
}

/**
 * Calcular oficialmente y grabar en MongoDB (TechnicalExamConsolidation) los promedios colegiados
 * de todos los alumnos (o de un bloque) a partir de las evaluaciones sincronizadas por cada Sensei.
 */
export async function batchConsolidateAndSaveAverages({
  callId,
  studentIds = null,
  allowPartial = false
}) {
  try {
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    if (!authCheck.ok || (!authCheck.isAdmin && !authCheck.isEditor)) {
      return { success: false, error: 'Solo administradores o editores pueden oficializar y grabar promedios finales.' };
    }

    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }

    await dbConnect();

    const call = await TechnicalExamCall.findById(callId).lean();
    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    // Leer progreso fresco directamente desde MongoDB (sin caché)
    const progress = await getTribunalProgressForCall({ callId, forceRefresh: true });
    if (!progress?.success) {
      return { success: false, error: progress?.error || 'No se pudo consultar el estado del tribunal.' };
    }

    const evaluatorsList = progress.progressByEvaluator || [];
    const aspirants = progress.aspirants || [];
    const filterSet = Array.isArray(studentIds) && studentIds.length > 0
      ? new Set(studentIds.map(id => String(id).trim()))
      : null;

    const targetAspirants = filterSet
      ? aspirants.filter(a => filterSet.has(String(a.studentId).trim()))
      : aspirants;

    if (targetAspirants.length === 0) {
      return { success: false, error: 'No hay aspirantes seleccionados para calcular y grabar promedios.' };
    }

    // Verificar si faltan Senseis por sincronizar para el conjunto objetivo
    const missingEvaluators = [];
    evaluatorsList.forEach(evItem => {
      const missingForThisSensei = targetAspirants.filter(asp => {
        const rec = evItem.evaluationsByStudent?.[String(asp.studentId).trim()];
        if (!rec) return true;
        const ps = rec.phaseScores || {};
        return !((typeof ps.kihon === 'number' && ps.kihon > 0) || (typeof ps.kata === 'number' && ps.kata > 0) || (typeof ps.kumite === 'number' && ps.kumite > 0) || (typeof rec.percentage === 'number' && rec.percentage > 0));
      }).length;
      if (missingForThisSensei > 0) {
        missingEvaluators.push({
          name: evItem.evaluator?.name || 'Sinodal',
          missingCount: missingForThisSensei
        });
      }
    });

    if (!allowPartial && missingEvaluators.length > 0) {
      return {
        success: false,
        code: 'INCOMPLETE_TRIBUNAL',
        missingEvaluators,
        error: `Aún faltan calificaciones sincronizadas en BD de: ${missingEvaluators.map(m => `${m.name} (${m.missingCount} falt.)`).join(', ')}.`
      };
    }

    const gradeConfigDoc = progress.gradeConfig || (await ExamGradeConfig.findOne().lean());
    const callObjId = new mongoose.Types.ObjectId(call._id);
    const dojoObjId = new mongoose.Types.ObjectId(call.dojoId);
    const now = new Date();
    let savedCount = 0;
    let skippedCount = 0;

    for (const asp of targetAspirants) {
      const sId = String(asp.studentId).trim();
      if (!mongoose.Types.ObjectId.isValid(sId)) {
        skippedCount += 1;
        continue;
      }

      const studentObjId = new mongoose.Types.ObjectId(sId);
      const evalItems = [];
      const kihonVals = [];
      const kataVals = [];
      const kumiteVals = [];
      const percentageVals = [];

      evaluatorsList.forEach(evItem => {
        const rec = evItem.evaluationsByStudent?.[sId];
        if (!rec) return;
        const ps = rec.phaseScores || {};
        const pa = rec.phaseAverages || {};
        const k = typeof ps.kihon === 'number' && ps.kihon > 0 ? ps.kihon : (typeof pa.kihon === 'number' && pa.kihon > 0 ? pa.kihon : null);
        const ka = typeof ps.kata === 'number' && ps.kata > 0 ? ps.kata : (typeof pa.kata === 'number' && pa.kata > 0 ? pa.kata : null);
        const ku = typeof ps.kumite === 'number' && ps.kumite > 0 ? ps.kumite : (typeof pa.kumite === 'number' && pa.kumite > 0 ? pa.kumite : null);
        const pct = typeof rec.percentage === 'number' && rec.percentage > 0 ? rec.percentage : null;

        if (k !== null) kihonVals.push(k);
        if (ka !== null) kataVals.push(ka);
        if (ku !== null) kumiteVals.push(ku);
        if (pct !== null) percentageVals.push(pct);

        if (k !== null || ka !== null || ku !== null || pct !== null) {
          evalItems.push({
            evaluatorName: evItem.evaluator?.name || 'Sinodal',
            evaluatorEmail: evItem.evaluator?.email || '',
            percentage: pct || 0,
            phaseScores: { kihon: k, kata: ka, kumite: ku }
          });
        }
      });

      if (evalItems.length === 0) {
        skippedCount += 1;
        continue;
      }

      const avgKihon = kihonVals.length > 0 ? Math.round(kihonVals.reduce((a, b) => a + b, 0) / kihonVals.length) : null;
      const avgKata = kataVals.length > 0 ? Math.round(kataVals.reduce((a, b) => a + b, 0) / kataVals.length) : null;
      const avgKumite = kumiteVals.length > 0 ? Math.round(kumiteVals.reduce((a, b) => a + b, 0) / kumiteVals.length) : null;

      // Conservar ajustes manuales, nota escrita y observaciones correctivas previas si ya existía consolidación
      const existingCons = await TechnicalExamConsolidation.findOne({
        studentId: studentObjId,
        $or: [
          { callId: callObjId },
          ...(asp.syllabusId ? [{ syllabusId: String(asp.syllabusId) }] : [])
        ]
      }).lean();

      const existingWrittenScore =
        typeof existingCons?.writtenScore === 'number' && Number.isFinite(existingCons.writtenScore)
          ? existingCons.writtenScore
          : null;

      const activePhaseVals = [avgKihon, avgKata, avgKumite].filter(v => typeof v === 'number' && v > 0);
      if (existingWrittenScore !== null) activePhaseVals.push(existingWrittenScore);
      const baseTechnical = activePhaseVals.length > 0
        ? Math.round(activePhaseVals.reduce((a, b) => a + b, 0) / activePhaseVals.length)
        : (percentageVals.length > 0 ? Math.round(percentageVals.reduce((a, b) => a + b, 0) / percentageVals.length) : 0);

      const existingAdjustment = Number(existingCons?.martialAdjustment || 0);
      const finalGrade = Math.min(100, Math.max(0, Math.round(baseTechnical + existingAdjustment)));
      const targetRankStr = existingCons?.promotedRank || asp.targetRank || asp.currentRank || '9° Kyu (Cinta Amarilla)';
      const minPassingScore = getMinPassingScore(targetRankStr, gradeConfigDoc);
      const batchVerdict = evaluateTechnicalExamVerdict({
        kihonScore: avgKihon,
        kataScore: avgKata,
        kumiteScore: avgKumite,
        writtenScore: existingWrittenScore,
        finalScore: finalGrade,
        targetRank: targetRankStr,
        minPassingScore
      });
      const isPassed = batchVerdict.isPassed;

      const phaseScoresObj = {};
      if (avgKihon !== null) phaseScoresObj.kihon = avgKihon;
      if (avgKata !== null) phaseScoresObj.kata = avgKata;
      if (avgKumite !== null) phaseScoresObj.kumite = avgKumite;

      const updateQuery = existingCons?._id
        ? { _id: existingCons._id }
        : { callId: callObjId, studentId: studentObjId };

      await TechnicalExamConsolidation.findOneAndUpdate(
        updateQuery,
        {
          $set: {
            callId: callObjId,
            studentId: studentObjId,
            studentName: asp.studentName || 'Estudiante',
            studentRank: asp.currentRank || '10° Kyu (Cinta Blanca)',
            targetRank: targetRankStr,
            promotedRank: targetRankStr,
            dojoId: dojoObjId,
            dojoName: call.dojoName || '',
            syllabusId: asp.syllabusId ? String(asp.syllabusId) : (existingCons?.syllabusId || ''),
            syllabusName: asp.syllabusName || existingCons?.syllabusName || 'Temario Oficial ISKF',
            evaluators: evalItems,
            evaluatorCount: evalItems.length,
            phaseScores: phaseScoresObj,
            writtenScore: existingWrittenScore,
            technicalPercentage: baseTechnical,
            martialAdjustment: existingAdjustment,
            martialAdjustmentReason: existingCons?.martialAdjustmentReason || '',
            finalComments: existingCons?.finalComments || '',
            overallPercentage: finalGrade,
            finalGrade,
            officialVerdict: batchVerdict.label,
            isPassed,
            consolidatedBy: authCheck.user.name || 'Comisión Técnica ISKF',
            status: 'oficializado',
            consolidatedAt: now
          }
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      savedCount += 1;
    }

    MEMORY_CACHE.tribunalProgress.delete(String(callId));
    revalidatePath('/admin/examinations/technical');
    revalidatePath(`/admin/examinations/technical/${callId}/monitor`);

    return {
      success: true,
      savedCount,
      skippedCount,
      totalStudents: targetAspirants.length,
      verifiedAt: now.toISOString(),
      message: `Se calcularon y grabaron oficialmente ${savedCount} promedio${savedCount === 1 ? '' : 's'} colegiado${savedCount === 1 ? '' : 's'} en MongoDB.`
    };
  } catch (error) {
    console.error('Error en batchConsolidateAndSaveAverages:', error);
    return { success: false, error: error.message || 'Error al calcular y grabar promedios oficiales en BD.' };
  }
}

/**
 * Síntesis masiva inteligente de comentarios (solo Administrador) para toda una convocatoria o bloque.
 * Verifica la huella SHA-256 (`aiSourceHash`) de notas escritas + estrellas de cada aspirante:
 * - Si NO hay comentarios ni estrellas nuevas y ya tiene comentarios guardados -> lo deja intacto (0 llamadas a Gemini).
 * - Si detecta comentarios nuevos, cambios de estrellas o falta resumen IA -> sintetiza con Gemini 3.5 Flash Lite
 *   (respaldo automático Motor Técnico ISKF por estrellas) y guarda `customPhaseBullets` + `aiSourceHash` en MongoDB.
 */
export async function batchSynthesizeCallCommentsWithAI({
  callId,
  studentIds = null,
  starThreshold = 9,
  force = false
}) {
  try {
    const authCheck = await getAuthenticatedActiveEvaluatorUser();
    if (!authCheck.ok || !authCheck.isAdmin) {
      return {
        success: false,
        code: 'FORBIDDEN',
        error: 'Solo un usuario con rol de Administrador puede generar el resumen de comentarios con IA.'
      };
    }

    if (!callId || !mongoose.Types.ObjectId.isValid(callId)) {
      return { success: false, error: 'ID de convocatoria inválido.' };
    }

    await dbConnect();

    const callObjId = new mongoose.Types.ObjectId(callId);
    const [call, allEvals, allConsolidations, rawDbSyllabi, gradeConfigDoc] = await Promise.all([
      TechnicalExamCall.findById(callObjId).lean(),
      TechnicalExamEvaluation.find({
        $or: [{ callId: callObjId }, { callId: String(callId) }]
      }).sort({ updatedAt: -1 }).lean(),
      TechnicalExamConsolidation.find({
        $or: [{ callId: callObjId }, { callId: String(callId) }]
      }).lean(),
      getCachedAllSyllabi(),
      ExamGradeConfig.findOne().lean().catch(() => null)
    ]);

    if (!call) {
      return { success: false, error: 'Convocatoria no encontrada.' };
    }

    const filterSet = Array.isArray(studentIds) && studentIds.length > 0
      ? new Set(studentIds.map(id => String(id).trim()).filter(Boolean))
      : null;

    const allAspirantIds = Array.from(new Set(
      (call.aspirants || [])
        .map(a => String(a.studentId || '').trim())
        .filter(id => mongoose.Types.ObjectId.isValid(id))
    ));

    const targetIds = filterSet
      ? allAspirantIds.filter(id => filterSet.has(id))
      : allAspirantIds;

    if (targetIds.length === 0) {
      return { success: false, error: 'No hay aspirantes seleccionados para resumir comentarios.' };
    }

    const studentDocs = await Student.find({
      _id: { $in: targetIds.map(id => new mongoose.Types.ObjectId(id)) }
    }).select('name currentRank targetRank dojoId').lean();

    const studentById = new Map(studentDocs.map(s => [String(s._id), s]));
    const evalsByStudent = new Map();
    allEvals.forEach(ev => {
      const sKey = String(ev.studentId || '').trim();
      if (!sKey) return;
      if (!evalsByStudent.has(sKey)) evalsByStudent.set(sKey, []);
      evalsByStudent.get(sKey).push(ev);
    });
    const consByStudent = new Map();
    allConsolidations.forEach(c => {
      const sKey = String(c.studentId || '').trim();
      if (sKey && !consByStudent.has(sKey)) consByStudent.set(sKey, c);
    });

    let updatedCount = 0;
    let skippedCount = 0;
    let noEvalsCount = 0;
    let failedCount = 0;
    let geminiCount = 0;
    let fallbackCount = 0;
    let lastModel = null;

    // Procesar en lotes pequeños concurrentes (3 en paralelo) para rapidez y estabilidad con Gemini
    const CONCURRENCY = 3;
    for (let i = 0; i < targetIds.length; i += CONCURRENCY) {
      const chunk = targetIds.slice(i, i + CONCURRENCY);
      const results = await Promise.all(
        chunk.map(async (sId) => {
          const stDoc = studentById.get(sId);
          if (!stDoc) return { status: 'failed' };
          const stEvals = evalsByStudent.get(sId) || [];
          if (stEvals.length === 0) return { status: 'no_evals' };

          try {
            const res = await _synthesizeStudentPhaseBulletsCore({
              call,
              student: stDoc,
              allEvals: stEvals,
              rawDbSyllabi,
              existingCons: consByStudent.get(sId) || null,
              gradeConfigDoc,
              starThreshold,
              persistToDb: true,
              force,
              consolidatedBy: authCheck.user?.name || 'Comisión Técnica ISKF'
            });

            if (!res?.success) {
              return { status: res?.code === 'NO_EVALS' ? 'no_evals' : 'failed' };
            }
            if (res.skipped) {
              return { status: 'skipped' };
            }
            return { status: 'updated', source: res.source, model: res.model };
          } catch (err) {
            console.error(`Error sintetizando estudiante ${sId}:`, err);
            return { status: 'failed' };
          }
        })
      );

      results.forEach(r => {
        if (r.status === 'updated') {
          updatedCount += 1;
          if (r.source === 'gemini') {
            geminiCount += 1;
            if (r.model) lastModel = r.model;
          } else {
            fallbackCount += 1;
          }
        } else if (r.status === 'skipped') {
          skippedCount += 1;
        } else if (r.status === 'no_evals') {
          noEvalsCount += 1;
        } else {
          failedCount += 1;
        }
      });
    }

    MEMORY_CACHE.tribunalProgress.delete(String(callId));
    revalidatePath('/admin/examinations/technical');
    revalidatePath(`/admin/examinations/technical/${callId}/monitor`);

    const summaryParts = [];
    if (updatedCount > 0) {
      const via = geminiCount > 0 ? `Gemini IA (${lastModel || 'gemini-3.5-flash-lite'})` : 'Motor Estrellas ISKF';
      summaryParts.push(`${updatedCount} resumido${updatedCount === 1 ? '' : 's'} con ${via}`);
    }
    if (skippedCount > 0) {
      summaryParts.push(`${skippedCount} sin cambios (conservado${skippedCount === 1 ? '' : 's'} intacto${skippedCount === 1 ? '' : 's'})`);
    }
    if (noEvalsCount > 0) {
      summaryParts.push(`${noEvalsCount} sin evaluaciones`);
    }
    if (failedCount > 0) {
      summaryParts.push(`${failedCount} con error`);
    }

    return {
      success: true,
      totalChecked: targetIds.length,
      updatedCount,
      skippedCount,
      noEvalsCount,
      failedCount,
      geminiCount,
      fallbackCount,
      model: lastModel,
      message: summaryParts.length > 0
        ? `Resumen IA completado: ${summaryParts.join(' • ')}.`
        : 'No se encontraron cambios nuevos para resumir.'
    };
  } catch (error) {
    console.error('Error en batchSynthesizeCallCommentsWithAI:', error);
    return {
      success: false,
      error: error?.message || 'Error al ejecutar el resumen masivo de comentarios con IA.'
    };
  }
}




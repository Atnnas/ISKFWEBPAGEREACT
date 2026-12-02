/**
 * Motor de Inteligencia y Síntesis Marcial Colegiada ISKF Costa Rica
 *
 * Nivel 1 (Determinista instantáneo, 0ms, 100% fiel a MongoDB):
 * - Compara y sintetiza semánticamente los comentarios reales escritos por los Senseis
 *   evaluadores por cada fase (Kihon, Kata, Kumite), deduplicando coincidencias.
 * - Complementa automáticamente con los criterios EXACTOS del temario en MongoDB donde
 *   el promedio colegiado de estrellas quedó por debajo del umbral (< 9★, es decir ≤ 8.5★),
 *   ordenados de menor a mayor puntaje.
 *
 * Reglas de oro (GEMINI.md):
 * 1. 100% CORRECTIVO: Cero felicitaciones, halagos ni adulación.
 * 2. NUNCA inventar criterios ni sobreescribir temarios de MongoDB.
 * 3. Deduplicación semántica estricta entre comentarios de Senseis y criterios por estrellas.
 */

import { getKataForRank } from './shotokanCriteriaFeedback.js';
import { normalizeRankKey } from '../constants/kyuRanks.js';
import {
  DEFAULT_TECHNICAL_ASPECTS,
  DEFAULT_KATA_WKF_POINTS,
  DEFAULT_KUMITE_POINTS
} from '../constants/technicalAspects.js';

const CATEGORY_LABELS = {
  piernas: 'Piernas',
  tronco: 'Tronco',
  brazos: 'Brazos',
  estado_fisico_mental: 'Estado Físico y Mental',
  kata: 'Kata',
  kumite: 'Kumite',
  physical: 'Capacidades Físicas',
  mental: 'Capacidades Mentales',
  do: 'Etiqueta y DO',
  aspectos: 'Aspectos Generales'
};

// Normalizar texto para comparación semántica (sin acentos, minúsculas, sin puntuación)
function normalizeText(str = '') {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPointText(p) {
  if (!p) return '';
  const raw = typeof p === 'object'
    ? String(p.text || p.point || p.rawText || p.label || '').trim()
    : String(p).trim();
  if (!raw || /\[object\s+object\]/i.test(raw)) return '';
  return raw;
}

/**
 * Clasifica la fase ('kihon' | 'kata' | 'kumite' | 'aspectos') a partir del key real guardado en scores
 */
export function resolvePhaseFromScoreKey(criterionKey = '', techniques = []) {
  const lk = String(criterionKey || '').trim().toLowerCase();
  if (!lk) return 'kihon';

  if (lk.startsWith('kata_') || /^kata\d+_/.test(lk)) return 'kata';
  if (lk.startsWith('kumite_')) return 'kumite';
  if (lk.startsWith('kihon_')) return 'kihon';
  if (lk.startsWith('aspect_')) return 'aspectos';

  // Formato por técnica (ej: tech-ka-1_..., heian_shodan_...)
  const techPrefix = lk.split('_')[0];
  const matchedTech = (techniques || []).find(
    (t) => t?.id && (String(t.id).toLowerCase() === techPrefix || lk.startsWith(`${String(t.id).toLowerCase()}_`))
  );
  if (matchedTech) {
    const grp = String(matchedTech.group || matchedTech.phase || 'kihon').toLowerCase();
    if (grp === 'kata' || grp === 'kumite' || grp === 'kihon' || grp === 'aspectos') return grp;
  }

  if (
    lk.includes('-ka') ||
    lk.includes('kata') ||
    lk.includes('heian') ||
    lk.includes('tekki') ||
    lk.includes('bassai') ||
    lk.includes('kanku') ||
    lk.includes('jion') ||
    lk.includes('empi') ||
    lk.includes('hangetsu') ||
    lk.includes('gankaku') ||
    lk.includes('jitte') ||
    lk.includes('sochin')
  ) {
    return 'kata';
  }
  if (
    lk.includes('-ku') ||
    lk.includes('kumite') ||
    lk.includes('sambon') ||
    lk.includes('sanbon') ||
    lk.includes('gohon') ||
    lk.includes('ippon') ||
    lk.includes('jiyu')
  ) {
    return 'kumite';
  }

  return 'kihon';
}

/**
 * Resuelve el texto exacto y categoría de un criterio a partir del key guardado en scores.
 * Prioriza SIEMPRE los criterios reales de MongoDB (`technicalAspects` / `techniques`)
 * y solo usa las tablas oficiales por defecto si esa categoría no existe en el temario recibido.
 */
export function resolveCriterionMetaFromKey(criterionKey = '', technicalAspects = [], techniques = []) {
  if (!criterionKey) {
    return { criterionText: '', categoryKey: '', categoryLabel: '', phase: 'kihon' };
  }

  const rawKey = String(criterionKey).trim();
  const phase = resolvePhaseFromScoreKey(rawKey, techniques);

  let pureKey = rawKey;
  if (pureKey.startsWith('aspect_')) pureKey = pureKey.replace(/^aspect_/, '');
  else if (pureKey.startsWith('kihon_')) pureKey = pureKey.replace(/^kihon_/, '');
  else if (/^kata\d*_kata_/.test(pureKey)) pureKey = pureKey.replace(/^kata\d*_/, '');
  else if (/^kata\d+_/.test(pureKey)) pureKey = pureKey.replace(/^kata\d+_/, 'kata_');
  else if (pureKey.startsWith('kumite_kumite_')) pureKey = pureKey.replace(/^kumite_/, '');

  const pureLower = pureKey.toLowerCase();
  const idxMatch = pureLower.match(/^(.*)_(\d+)$/);
  const rawCategoryToken = idxMatch ? idxMatch[1] : pureLower;
  const pointIndex = idxMatch ? Number(idxMatch[2]) : null;

  // Mapeo de compatibilidad (solo lectura) para llaves legacy por técnica (ej: tech-10-9-k1_dachi_0 -> piernas)
  const LEGACY_TOKEN_TO_CATEGORY = {
    dachi: 'piernas',
    geri: 'piernas',
    postura: 'piernas',
    desplazamiento: 'piernas',
    tsuki: 'brazos',
    uke: 'brazos',
    uchi: 'brazos',
    kime: 'tronco',
    cadera: 'tronco',
    velocidad: 'tronco',
    equilibrio: 'tronco',
    espiritu: 'estado_fisico_mental',
    actitud: 'estado_fisico_mental',
    respiracion: 'estado_fisico_mental',
    ritmo: 'kata',
    enbusen: 'kata'
  };
  const lastSegment = rawCategoryToken.split('_').pop() || rawCategoryToken;
  const categoryToken = LEGACY_TOKEN_TO_CATEGORY[lastSegment] || rawCategoryToken;

  const findInAspects = (aspectsList = []) => {
    if (!Array.isArray(aspectsList) || aspectsList.length === 0) return null;
    for (const asp of aspectsList) {
      const cat = String(asp?.category || asp?.id || '').trim().toLowerCase();
      const titleNorm = normalizeText(asp?.title || '');
      const points = Array.isArray(asp?.points) ? asp.points : [];
      if (points.length === 0) continue;

      const catMatches =
        (cat && (categoryToken === cat || categoryToken.endsWith(`_${cat}`) || cat.includes(categoryToken) || categoryToken.includes(cat))) ||
        (titleNorm && categoryToken && titleNorm.includes(categoryToken.replace(/_/g, ' ')));

      if (catMatches) {
        const safeIdx = pointIndex !== null ? (points[pointIndex] !== undefined ? pointIndex : pointIndex % points.length) : 0;
        const txt = extractPointText(points[safeIdx]);
        if (txt) {
          return {
            criterionText: txt,
            categoryKey: cat || categoryToken,
            categoryLabel: asp.title || CATEGORY_LABELS[cat] || CATEGORY_LABELS[phase] || 'Técnica',
            phase
          };
        }
      }
    }
    return null;
  };

  // 1. Buscar primero en los technicalAspects reales del temario de MongoDB
  const fromMongo = findInAspects(technicalAspects);
  if (fromMongo) return fromMongo;

  // 2. Buscar en criteria de técnicas específicas del temario de MongoDB
  if (Array.isArray(techniques) && techniques.length > 0 && pointIndex !== null) {
    for (const t of techniques) {
      const tId = String(t?.id || '').toLowerCase();
      if (tId && rawKey.toLowerCase().includes(tId) && Array.isArray(t.criteria) && t.criteria[pointIndex] !== undefined) {
        const txt = extractPointText(t.criteria[pointIndex]);
        if (txt) {
          return {
            criterionText: txt,
            categoryKey: tId,
            categoryLabel: t.name || CATEGORY_LABELS[phase] || 'Técnica',
            phase
          };
        }
      }
    }
  }

  // 3. Fallback de solo lectura si el temario usa la rúbrica base estándar (Kihon / Kata WKF / Kumite)
  if (pointIndex !== null) {
    if (phase === 'kata' && (categoryToken === 'kata' || categoryToken.endsWith('kata')) && DEFAULT_KATA_WKF_POINTS[pointIndex]) {
      return {
        criterionText: extractPointText(DEFAULT_KATA_WKF_POINTS[pointIndex]),
        categoryKey: 'kata',
        categoryLabel: 'Kata',
        phase: 'kata'
      };
    }
    if (phase === 'kumite' && (categoryToken === 'kumite' || categoryToken.endsWith('kumite')) && DEFAULT_KUMITE_POINTS[pointIndex]) {
      return {
        criterionText: extractPointText(DEFAULT_KUMITE_POINTS[pointIndex]),
        categoryKey: 'kumite',
        categoryLabel: 'Kumite',
        phase: 'kumite'
      };
    }
    const fromDefaults = findInAspects(DEFAULT_TECHNICAL_ASPECTS);
    if (fromDefaults) return fromDefaults;
  }

  // 4. Llaves textuales de aspectos generales (rei, zanshin, kiai)
  if (pureLower.includes('rei')) {
    return { criterionText: 'Protocolo y Etiqueta (Rei)', categoryKey: 'rei', categoryLabel: 'Etiqueta y DO', phase };
  }
  if (pureLower.includes('zanshin')) {
    return { criterionText: 'Zanshin y Atención Alerta', categoryKey: 'zanshin', categoryLabel: 'Capacidades Mentales', phase };
  }
  if (pureLower.includes('kiai')) {
    return { criterionText: 'Kiai y Determinación', categoryKey: 'kiai', categoryLabel: 'Kiai', phase };
  }

  return { criterionText: '', categoryKey: categoryToken, categoryLabel: CATEGORY_LABELS[phase] || '', phase };
}

// Compatibilidad hacia atrás: devuelve solo el texto del criterio
export function resolveAspectTextFromKey(criterionKey = '', technicalAspects = [], techniques = []) {
  return resolveCriterionMetaFromKey(criterionKey, technicalAspects, techniques).criterionText;
}

/**
 * Extrae y PROMEDIA colegiadamente todos los criterios evaluados por estrellas
 * entre los Senseis convocados cuya nota promedio esté por debajo de `starThreshold` (default: < 9★).
 * Ordena de menor a mayor calificación para priorizar las correcciones más críticas.
 */
export function extractAspectScoresFromEvaluations({
  evaluations = [],
  phase = null,
  techniques = [],
  technicalAspects = [],
  starThreshold = 9
}) {
  const byKey = new Map();

  const isModernRubricKeyForPhase = (key, targetPhase) => {
    const lk = String(key || '').toLowerCase();
    if (targetPhase === 'kihon') {
      return lk.startsWith('kihon_piernas_') || lk.startsWith('kihon_tronco_') || lk.startsWith('kihon_brazos_') || lk.startsWith('kihon_estado_fisico_mental_');
    }
    if (targetPhase === 'kata') {
      return lk.startsWith('kata_kata_') || /^kata\d+_kata_/.test(lk);
    }
    if (targetPhase === 'kumite') {
      return lk.startsWith('kumite_kumite_');
    }
    return false;
  };

  (evaluations || []).forEach((ev) => {
    const rawScores = ev?.scores || ev?.evalRecord?.scores || {};
    if (!rawScores || typeof rawScores !== 'object') return;
    const evalName = ev?.evaluatorName || ev?.evaluator?.name || 'Sensei';

    const scoreEntries = Object.entries(rawScores);
    const hasModernKihon = scoreEntries.some(([k]) => isModernRubricKeyForPhase(k, 'kihon'));
    const hasModernKata = scoreEntries.some(([k]) => isModernRubricKeyForPhase(k, 'kata'));
    const hasModernKumite = scoreEntries.some(([k]) => isModernRubricKeyForPhase(k, 'kumite'));

    scoreEntries.forEach(([key, val]) => {
      const rawNum = Number(val);
      if (!Number.isFinite(rawNum) || rawNum <= 0) return;
      // Normalizar a escala de estrellas (0..10)
      const starsVal = rawNum > 10 ? Math.round((rawNum / 10) * 10) / 10 : Math.round(rawNum * 10) / 10;

      const meta = resolveCriterionMetaFromKey(key, technicalAspects, techniques);
      if (phase && meta.phase !== phase) return;
      // Si existen llaves de la rúbrica oficial vigente en esta fase, ignorar llaves legacy viejas (tech-*)
      if (meta.phase === 'kihon' && hasModernKihon && !isModernRubricKeyForPhase(key, 'kihon')) return;
      if (meta.phase === 'kata' && hasModernKata && !isModernRubricKeyForPhase(key, 'kata')) return;
      if (meta.phase === 'kumite' && hasModernKumite && !isModernRubricKeyForPhase(key, 'kumite')) return;
      if (!meta.criterionText) return;

      const techId = key.split('_')[0];
      const matchedTech = (techniques || []).find((t) => t?.id && (t.id === techId || key.startsWith(`${t.id}_`)));

      if (!byKey.has(key)) {
        byKey.set(key, {
          key,
          phase: meta.phase,
          categoryKey: meta.categoryKey,
          categoryLabel: meta.categoryLabel,
          techniqueId: matchedTech?.id || techId,
          techniqueName: matchedTech?.name || '',
          criterion: meta.criterionText,
          starValues: [],
          evaluators: new Set()
        });
      }

      const bucket = byKey.get(key);
      bucket.starValues.push(starsVal);
      bucket.evaluators.add(evalName);
    });
  });

  const buildListForThreshold = (threshold) => {
    const list = [];
    byKey.forEach((bucket) => {
      if (bucket.starValues.length === 0) return;
      const avgStars = Math.round((bucket.starValues.reduce((a, b) => a + b, 0) / bucket.starValues.length) * 10) / 10;
      const minStars = Math.min(...bucket.starValues);
      if (avgStars >= threshold) return;

      list.push({
        key: bucket.key,
        phase: bucket.phase,
        categoryKey: bucket.categoryKey,
        categoryLabel: bucket.categoryLabel,
        techniqueId: bucket.techniqueId,
        techniqueName: bucket.techniqueName,
        criterion: bucket.criterion,
        stars: avgStars,
        avgStars,
        minStars,
        score: Math.round(avgStars * 10),
        evaluatorCount: bucket.evaluators.size,
        evaluators: Array.from(bucket.evaluators)
      });
    });
    return list.sort((a, b) => a.avgStars - b.avgStars || a.minStars - b.minStars);
  };

  // Primero criterios por debajo del umbral principal (< 9★); si el atleta obtuvo ≥9★ en todos,
  // respaldar con criterios < 10★ (y en última instancia los de menor puntuación) para mantener 100% feedback correctivo.
  let aspectScores = buildListForThreshold(starThreshold);
  if (aspectScores.length === 0 && starThreshold < 10) {
    aspectScores = buildListForThreshold(10);
  }
  if (aspectScores.length === 0 && byKey.size > 0) {
    aspectScores = buildListForThreshold(10.1).slice(0, 2);
  }

  return aspectScores;
}

/**
 * Redacta una viñeta 100% correctiva a partir del texto literal del criterio en MongoDB
 * y el puntaje real de estrellas recibido (sin inventar criterios ni emitir halagos).
 */
export function formatStarCriterionToCorrectiveBullet(item, phase = 'kihon') {
  const rawCriterion = String(item?.criterion || '').trim().replace(/\.$/, '');
  if (!rawCriterion) return '';

  const avgStars = Number(item?.avgStars ?? item?.stars ?? 0);
  const isCritical = avgStars > 0 && avgStars < 7;
  const actionVerb = isCritical ? 'Corregir prioritariamente' : 'Corregir y pulir';

  // Formato Kata WKF / Kumite: "Título (Detalle)" o "Título (Japonés) (Detalle)"
  if (phase === 'kata' || phase === 'kumite') {
    const firstParen = rawCriterion.indexOf('(');
    if (firstParen > 0) {
      // Buscar el último paréntesis explicativo largo si existe
      const lastOpen = rawCriterion.lastIndexOf('(');
      const lastClose = rawCriterion.lastIndexOf(')');
      if (lastOpen > 0 && lastClose > lastOpen + 10) {
        const titlePart = rawCriterion.slice(0, lastOpen).trim();
        const detailPart = rawCriterion.slice(lastOpen + 1, lastClose).trim();
        const lowerDetail = detailPart.charAt(0).toLowerCase() + detailPart.slice(1);
        return `${titlePart}: ${actionVerb} ${lowerDetail}.`;
      }
    }
    return `${CATEGORY_LABELS[phase] || 'Técnica'}: ${actionVerb} — ${rawCriterion}.`;
  }

  // Formato Kihon (Piernas / Tronco / Brazos / Estado Físico y Mental)
  const catLabel =
    CATEGORY_LABELS[String(item?.categoryKey || '').toLowerCase()] ||
    (item?.categoryLabel ? item.categoryLabel.charAt(0).toUpperCase() + item.categoryLabel.slice(1).toLowerCase() : 'Kihon');

  // Convertir verbos en 3ra persona presente del criterio ("Demuestra y ejecuta...", "Mantiene...") a indicación correctiva directa
  let normalizedCriterion = rawCriterion;
  const verbTransforms = [
    [/^Demuestra y ejecuta bien\s+/i, 'la ejecución técnica de '],
    [/^Demuestra\s+/i, ''],
    [/^Distribuye el peso y coloca los pies correctamente\s*/i, 'la distribución del peso y colocación correcta de los pies '],
    [/^Evita mover los pies innecesariamente\s*/i, 'el control de los pies para no moverlos innecesariamente '],
    [/^Mantiene balance y equilibrio;\s*se desplaza con rapidez adecuada/i, 'el balance, equilibrio y rapidez en los desplazamientos'],
    [/^Mantiene\s+/i, ''],
    [/^Aplica la técnica de pateo\s*/i, 'la técnica de pateo '],
    [/^Coloca bien\s+/i, 'la colocación correcta de '],
    [/^Mueve las caderas\s*/i, 'el trabajo y nivelación de las caderas '],
    [/^Sostiene la mirada y dirige la cabeza\s*/i, 'la dirección de la mirada y cabeza '],
    [/^Define\s+/i, 'la definición de '],
    [/^Realiza correctamente\s+/i, ''],
    [/^Realiza\s+/i, '']
  ];

  let transformed = false;
  for (const [pattern, replacement] of verbTransforms) {
    if (pattern.test(normalizedCriterion)) {
      normalizedCriterion = normalizedCriterion.replace(pattern, replacement).trim();
      transformed = true;
      break;
    }
  }

  if (transformed && normalizedCriterion) {
    const body = normalizedCriterion.charAt(0).toLowerCase() + normalizedCriterion.slice(1);
    return `${catLabel}: ${actionVerb} ${body}.`;
  }

  const lowerRaw = rawCriterion.charAt(0).toLowerCase() + rawCriterion.slice(1);
  return `${catLabel}: ${actionVerb} — ${lowerRaw}.`;
}

// Extraer tokens semánticos significativos aplicando stemming ligero en español
function extractSemanticStems(str = '') {
  const norm = normalizeText(str);
  const stopWords = new Set([
    'de', 'la', 'el', 'los', 'las', 'un', 'una', 'unos', 'unas',
    'en', 'para', 'por', 'con', 'sin', 'sobre', 'hacia', 'desde',
    'que', 'se', 'no', 'si', 'muy', 'mas', 'al', 'del', 'su', 'sus',
    'hace', 'hacen', 'hacer', 'haciendo', 'hizo', 'debe', 'deben',
    'evita', 'evitan', 'evitar', 'evitando', 'falta', 'faltan',
    'poco', 'mucho', 'bien', 'mal', 'tener', 'tiene', 'tienen',
    'esta', 'estan', 'queda', 'quedan', 'cada', 'todo', 'toda',
    'todos', 'todas', 'antes', 'despues', 'durante', 'nota', 'noto',
    'corregir', 'pulir', 'prioritariamente', 'aspecto', 'tecnico', 'tecnica'
  ]);

  return norm
    .split(' ')
    .map((w) => w.trim())
    .filter((w) => w.length > 2 && !stopWords.has(w))
    .map((w) =>
      w
        .replace(/(ando|iendo|ar|er|ir|ado|ido)$/, '')
        .replace(/(os|as|es|s)$/, '')
        .replace(/(mente)$/, '')
    );
}

// Calcular coeficiente de similitud de Jaccard entre dos conjuntos de stems
function calculateStemSimilarity(stemsA = [], stemsB = []) {
  if (!stemsA.length || !stemsB.length) return 0;
  const setA = new Set(stemsA);
  const setB = new Set(stemsB);
  let intersection = 0;
  setA.forEach((item) => {
    if (setB.has(item)) intersection++;
  });
  const union = new Set([...stemsA, ...stemsB]).size;
  return union > 0 ? intersection / union : 0;
}

// Extraer oraciones / viñetas atómicas de las notas de un evaluador
export function extractAtomicObservations(rawText = '') {
  if (!rawText || typeof rawText !== 'string') return [];

  return rawText
    .split(/\r?\n|[•*]|(?<=[.!?])\s+/)
    .map((p) => p.replace(/^[•*\-\s]+/, '').replace(/^ajuste t[eé]cnico:?\s*/i, '').trim())
    .filter((p) => p.length > 4);
}

// Diccionario taxonómico de temas biomecánicos del Karate Shotokan
const MARTIAL_TOPICS = [
  {
    key: 'kiai_determination',
    aspect: 'Aspecto Técnico - Kiai (Capacidades Mentales)',
    phase: 'all',
    keywords: ['kiai', 'grito', 'gritar', 'kiai fuerte', 'kiai potente', 'no hace kiai', 'evita hacer kiai', 'sin kiai', 'falta kiai', 'kiai timido', 'kiai debil', 'punto focal'],
    unifiedSynthesis: 'Kiai (Capacidades Mentales): No ejecuta el Kiai con determinación, debe proyectar el grito marcial sincronizado con el Kime.'
  },
  {
    key: 'snap_foot_kick',
    aspect: 'Aspecto Técnico - Patadas (Geri Waza)',
    phase: 'kihon',
    keywords: ['snap', 'hikiashi', 'recoger rapido', 'recoger el pie', 'snap con la punta', 'snap con el pie', 'recogida'],
    unifiedSynthesis: 'Patadas (Geri Waza): Falta snap y recogida del pie, debe elevar la rodilla y recoger rápido con Hikiashi.'
  },
  {
    key: 'foot_opening_anticipation',
    aspect: 'Aspecto Técnico - Desplazamientos (Dachi Waza)',
    phase: 'kihon',
    keywords: [
      'abrir la punta', 'abrir el pie', 'abrir punta', 'movimiento previo',
      'antes de salir', 'antes de abrir', 'pie antes de salir', 'punta del pie antes',
      'anticipar paso', 'paso en falso', 'gira el pie antes', 'desviar el pie'
    ],
    unifiedSynthesis: 'Desplazamientos (Dachi Waza): Abre la punta del pie antes de salir y da pasos en falso, debe avanzar en trayectoria limpia sin reajustar los pies.'
  },
  {
    key: 'hair_distraction',
    aspect: 'Aspecto Técnico - Etiqueta y DO',
    phase: 'all',
    keywords: ['cabello', 'pelo', 'acomoda', 'acomodandose', 'peinar', 'distrae', 'distraerse', 'tocarse la cabeza', 'solapa', 'karategui', 'uniforme', 'vestimenta', 'ropa'],
    unifiedSynthesis: 'Etiqueta y DO: Se acomoda el cabello o el uniforme durante la ejecución, debe mantener inmovilidad corporal y disciplina marcial en tatami.'
  },
  {
    key: 'elbow_block_gedan',
    aspect: 'Aspecto Técnico - Defensas (Uke Waza)',
    phase: 'kihon',
    keywords: ['codo', 'codos', 'gedan barai', 'cubrir el pecho', 'cubrirse el pecho', 'pecho', 'cargar', 'armar'],
    unifiedSynthesis: 'Defensas (Uke Waza): No cierra los codos al armar el bloqueo, debe cubrir adecuadamente el centro del pecho a un puño de distancia.'
  },
  {
    key: 'eyes_chakugan',
    aspect: 'Aspecto Técnico - Kata (Chakugan y Enfoque)',
    phase: 'kata',
    keywords: ['mirada', 'vista', 'ojos', 'chakugan', 'adonde debe ir', 'donde debe ir', 'al frente', 'desviar la vista', 'no dirige la mirada'],
    unifiedSynthesis: 'Kata (Chakugan y Enfoque): No fija la mirada hacia la dirección del ataque antes de girar, debe dirigir la vista al frente y sostenerla en cada pausa.'
  },
  {
    key: 'breathing_control',
    aspect: 'Aspecto Técnico - Capacidades Físicas (Respiración)',
    phase: 'all',
    keywords: ['respiracion', 'respirar', 'inadecuada', 'aire', 'contener', 'exhalar', 'inhalar', 'diafragma'],
    unifiedSynthesis: 'Respiración: No coordina la respiración o contiene el aire, debe sincronizar la exhalación potente en cada técnica.'
  },
  {
    key: 'stance_zenkutsu_heel',
    aspect: 'Aspecto Técnico - Posturas (Dachi Waza)',
    phase: 'kihon',
    keywords: ['talon', 'talon despegado', 'pie posterior', 'pierna trasera', 'pierna de atras', 'zenkutsu', 'dachi', 'bajar cadera', 'estirar rodilla'],
    unifiedSynthesis: 'Posturas (Dachi Waza): Despega el talón y flexiona la pierna posterior en Zenkutsu Dachi, debe mantener la pierna estirada y asentar el talón firme en el suelo.'
  },
  {
    key: 'hikite_placement',
    aspect: 'Aspecto Técnico - Puño y Hikite (Tsuki Waza)',
    phase: 'kihon',
    keywords: ['hikite', 'cintura', 'cadera', 'mano a la cintura', 'puño pegado', 'mano suelta', 'mano descolgada'],
    unifiedSynthesis: 'Puño y Hikite (Tsuki Waza): No ancla la mano de Hikite a la cintura, debe jalar con fuerza el puño pegado sobre el cinturón.'
  },
  {
    key: 'distance_maai',
    aspect: 'Aspecto Técnico - Combate (Distancia Ma-ai)',
    phase: 'kumite',
    keywords: ['distancia', 'ma-ai', 'maai', 'separacion', 'muy cerca', 'muy lejos', 'tercer paso', 'alcance'],
    unifiedSynthesis: 'Combate (Distancia Ma-ai): No controla la distancia reglamentaria de seguridad, debe calcular el Ma-ai sin quedar excesivamente cerca ni lejos.'
  },
  {
    key: 'guard_kamae',
    aspect: 'Aspecto Técnico - Combate (Guardia Kamae)',
    phase: 'kumite',
    keywords: ['guardia', 'kamae', 'bajar la mano', 'bajar los brazos', 'desarmar', 'manos abajo'],
    unifiedSynthesis: 'Combate (Guardia Kamae): Baja los brazos y desarma la guardia tras bloquear, debe sostener la postura de combate (Kamae) y el espíritu alerta (Zanshin).'
  },
  {
    key: 'kata_rhythm_flow',
    aspect: 'Aspecto Técnico - Kata (Ritmo y Sincronización)',
    phase: 'kata',
    keywords: ['ritmo', 'pausa', 'fluidez', 'dudo', 'duda', 'detenerse', 'embusen', 'giro'],
    unifiedSynthesis: 'Kata (Ritmo y Sincronización): Duda en las secuencias del kata y realiza pausas a destiempo, debe mantener el ritmo marcial constante y fluidez en el embusen.'
  },
  {
    key: 'posture_upright_back',
    aspect: 'Aspecto Técnico - Posturas (Dachi Waza)',
    phase: 'all',
    keywords: ['espalda', 'tronco', 'inclinada', 'inclinar', 'balanceo', 'cuerpo erguido', 'postura erguida'],
    unifiedSynthesis: 'Posturas (Dachi Waza): Inclina la espalda y balancea el tronco hacia adelante, debe mantener el cuerpo erguido y el centro de gravedad estable.'
  },
  {
    key: 'shoulder_tension',
    aspect: 'Aspecto Técnico - Coordinación',
    phase: 'all',
    keywords: ['hombro', 'hombros', 'tension', 'tenso', 'relajar', 'relajado', 'subir hombros'],
    unifiedSynthesis: 'Coordinación: Tensa y eleva los hombros al golpear o bloquear, debe relajar los hombros hacia abajo y evitar rigidez.'
  }
];

function toMartialDirectCorrection(rawText = '', phase = 'kihon') {
  let clean = rawText
    .replace(/^ajuste t[eé]cnico:?\s*/i, '')
    .replace(/^correcci[oó]n:?\s*/i, '')
    .replace(/^observaci[oó]n:?\s*/i, '')
    .replace(/^falla:?\s*/i, '')
    .trim();

  if (/^aspecto t[eé]cnico/i.test(clean)) {
    return clean;
  }

  const lower = clean.toLowerCase();
  let aspectLabel = '';
  if (lower.includes('kiai') || lower.includes('grito')) {
    aspectLabel = 'Kiai';
  } else if (lower.includes('dachi') || lower.includes('postura') || lower.includes('talon') || lower.includes('paso') || lower.includes('zenkutsu') || lower.includes('kokutsu') || lower.includes('kiba')) {
    aspectLabel = 'Posturas (Dachi Waza)';
  } else if (lower.includes('hikite') || lower.includes('zuki') || lower.includes('tsuki') || lower.includes('puño') || lower.includes('golpe')) {
    aspectLabel = 'Puño y Hikite';
  } else if (lower.includes('uke') || lower.includes('bloqueo') || lower.includes('codo') || lower.includes('defensa') || lower.includes('barai')) {
    aspectLabel = 'Defensas (Uke Waza)';
  } else if (lower.includes('geri') || lower.includes('patada') || lower.includes('snap') || lower.includes('hikiashi')) {
    aspectLabel = 'Patadas (Geri Waza)';
  } else if (lower.includes('kata') || lower.includes('embusen') || lower.includes('mirada') || lower.includes('chakugan') || phase === 'kata') {
    aspectLabel = 'Kata';
  } else if (lower.includes('kumite') || lower.includes('combate') || lower.includes('distancia') || lower.includes('maai') || lower.includes('guardia') || lower.includes('kamae') || phase === 'kumite') {
    aspectLabel = 'Combate (Kumite)';
  } else if (lower.includes('cabello') || lower.includes('karategui') || lower.includes('uniforme') || phase === 'aspectos') {
    aspectLabel = 'Etiqueta y DO';
  }

  if (/^(no hace|evita hacer|falta|sin|no realiza)\s+kiai/i.test(clean)) {
    return 'Kiai: No ejecuta el Kiai con determinación, debe proyectar el grito marcial sincronizado con el Kime.';
  }
  if (/^no\s+cierra\s+los\s+codos/i.test(clean)) {
    return 'Defensas (Uke Waza): No cierra los codos al armar el bloqueo, debe cubrir el centro del pecho a un puño de distancia.';
  }
  if (/^no\s+(hace\s+snap|recoge)/i.test(clean)) {
    return 'Patadas (Geri Waza): No realiza snap ni recoge el pie, debe elevar la rodilla y recoger rápido con Hikiashi.';
  }
  if (/^no\s+dirige\s+la\s+mirada/i.test(clean)) {
    return 'Kata (Chakugan): No fija la mirada hacia la dirección del ataque, debe dirigir la vista al frente y sostenerla en cada pausa.';
  }
  if (/^(respiraci[oó]n\s+inadecuada|no\s+respira)/i.test(clean)) {
    return 'Respiración: No coordina la respiración o contiene el aire, debe sincronizar la exhalación potente en cada técnica.';
  }

  if (/^no\s+/i.test(clean) && !clean.toLowerCase().includes('debe')) {
    clean = `${clean.trim().replace(/\.$/, '')}, debe coordinar la técnica con mayor precisión y enfoque.`;
  }

  clean = clean.charAt(0).toUpperCase() + clean.slice(1);
  if (!clean.endsWith('.')) clean += '.';

  return aspectLabel ? `${aspectLabel}: ${clean}` : clean;
}

/**
 * Compara y sintetiza las observaciones reales de los evaluadores + los criterios reales
 * del temario con estrellas bajas (< starThreshold, default 9★) para una fase técnica.
 */
export function synthesizePhaseBulletsWithAI({
  phase = 'kihon',
  notesList = [],
  techniqueScores = [],
  phaseAverage = null,
  _phaseAverage = null,
  targetRank = '9° Kyu (Cinta Amarilla)',
  specificKataName = '',
  aspectScores = [],
  _aspectScores = [],
  starThreshold = 9,
  maxStarBullets = 3
}) {
  const effectiveAspectScores =
    Array.isArray(aspectScores) && aspectScores.length > 0
      ? aspectScores
      : (Array.isArray(_aspectScores) ? _aspectScores : []);

  const effectivePhaseAvg = phaseAverage ?? _phaseAverage;

  // 1. Resolver Kata de contexto (evitando cruce de temarios incompatibles)
  const KNOWN_KATAS = [
    'Heian Shodan', 'Heian Nidan', 'Heian Sandan', 'Heian Yondan', 'Heian Godan',
    'Tekki Shodan', 'Tekki Nidan', 'Tekki Sandan',
    'Bassai Dai', 'Bassai Sho', 'Kanku Dai', 'Kanku Sho',
    'Jion', 'Jiin', 'Jitte', 'Enpi', 'Empi', 'Hangetsu',
    'Gankaku', 'Sochin', 'Nijushiho', 'Meikyo', 'Unsu', 'Wankan',
    'Gojushiho Dai', 'Gojushiho Sho', 'Chinte'
  ];

  let detectedKataFromNotes = '';
  if (phase === 'kata') {
    const combinedNotes = (notesList || []).map((nItem) => (typeof nItem === 'string' ? nItem : (nItem.note || ''))).join(' ');
    for (const k of KNOWN_KATAS) {
      const regex = new RegExp(`\\b${k.replace(' ', '\\s+')}\\b`, 'i');
      if (regex.test(combinedNotes)) {
        detectedKataFromNotes = k;
        break;
      }
    }
  }

  const expectedKataForRank = getKataForRank(targetRank);
  const katasFromTech = (techniqueScores || [])
    .filter((t) => (t.group || t.phase || '').toLowerCase() === 'kata' || t.name)
    .map((t) => t.name)
    .filter(Boolean);
  const resolvedKataFromTech = katasFromTech.length > 0 ? katasFromTech.join(' y ') : '';

  let kataName = specificKataName || detectedKataFromNotes;
  if (!kataName) {
    if (resolvedKataFromTech) {
      const rankKey = normalizeRankKey(targetRank);
      const isMismatch =
        (rankKey === '5-kyu' && resolvedKataFromTech.toLowerCase().includes('tekki')) ||
        (rankKey === '6-kyu' && !resolvedKataFromTech.toLowerCase().includes('yondan')) ||
        (rankKey === '7-kyu' && !resolvedKataFromTech.toLowerCase().includes('sandan')) ||
        (rankKey === '8-kyu' && !resolvedKataFromTech.toLowerCase().includes('nidan')) ||
        (rankKey === '9-kyu' && !resolvedKataFromTech.toLowerCase().includes('shodan'));
      kataName = isMismatch ? expectedKataForRank : resolvedKataFromTech;
    } else {
      kataName = expectedKataForRank;
    }
  }

  // 2. Extraer observaciones atómicas escritas por los Senseis
  const allAtomicObs = [];
  (notesList || []).forEach((nItem) => {
    const evalName = nItem.evaluatorName || nItem.evaluator?.name || 'Sensei';
    const rawNote = typeof nItem === 'string' ? nItem : (nItem.note || '');
    const sentences = extractAtomicObservations(rawNote);

    sentences.forEach((sentence) => {
      const cleanSentence = sentence.replace(/^ajuste t[eé]cnico:?\s*/i, '').trim();
      const norm = normalizeText(cleanSentence);
      const stems = extractSemanticStems(cleanSentence);

      let matchedTopic = null;
      for (const topic of MARTIAL_TOPICS) {
        if (topic.phase !== 'all' && topic.phase !== phase) continue;
        const matchesKeyword = topic.keywords.some((kw) => norm.includes(normalizeText(kw)));
        if (matchesKeyword) {
          matchedTopic = topic;
          break;
        }
      }

      allAtomicObs.push({
        evaluatorName: evalName,
        text: cleanSentence,
        norm,
        stems,
        matchedTopic
      });
    });
  });

  // 3. Agrupamiento y deduplicación semántica de notas manuales entre Senseis
  const clusters = [];
  allAtomicObs.forEach((obs) => {
    let foundCluster = null;

    for (const cl of clusters) {
      if (obs.matchedTopic && cl.topicKey === obs.matchedTopic.key) {
        foundCluster = cl;
        break;
      }
      const sim = calculateStemSimilarity(obs.stems, cl.allStems);
      const sharesKeyRoot = obs.stems.some((s) => cl.allStems.includes(s) && s.length >= 4);
      if (sim >= 0.35 || sharesKeyRoot) {
        foundCluster = cl;
        break;
      }
    }

    if (foundCluster) {
      foundCluster.evaluators.add(obs.evaluatorName);
      foundCluster.rawTexts.push(obs.text);
      obs.stems.forEach((s) => {
        if (!foundCluster.allStems.includes(s)) foundCluster.allStems.push(s);
      });
    } else {
      clusters.push({
        topicKey: obs.matchedTopic?.key || obs.stems.slice(0, 3).sort().join('_') || 'general',
        matchedTopic: obs.matchedTopic,
        evaluators: new Set([obs.evaluatorName]),
        rawTexts: [obs.text],
        allStems: [...obs.stems]
      });
    }
  });

  const synthesizedBullets = [];

  clusters.forEach((cluster) => {
    const evalList = Array.from(cluster.evaluators);
    const coincidenceCount = evalList.length;

    let lineText = '';
    if (cluster.matchedTopic && cluster.matchedTopic.unifiedSynthesis) {
      lineText = cluster.matchedTopic.unifiedSynthesis;
    } else {
      const bestRaw = cluster.rawTexts.reduce((prev, curr) => (curr.length > prev.length ? curr : prev), cluster.rawTexts[0]);
      lineText = toMartialDirectCorrection(bestRaw, phase);
    }

    lineText = lineText
      .replace(/^ajuste t[eé]cnico:?\s*/i, '')
      .replace(/^correcci[oó]n:?\s*/i, '')
      .trim();

    const rawCombined = cluster.rawTexts.join(' ').toLowerCase();
    const matchedStarAspect = effectiveAspectScores.find((asp) => {
      const aspStems = extractSemanticStems(asp.criterion || '');
      const sim = calculateStemSimilarity(cluster.allStems, aspStems);
      return sim >= 0.35;
    });

    const hasLowStarsTech = (techniqueScores || []).some((t) => {
      const rawScore = typeof t.score === 'number' ? t.score : null;
      const tScore = rawScore !== null ? (rawScore <= 5 ? rawScore * 20 : (rawScore <= 10 ? rawScore * 10 : rawScore)) : null;
      if (tScore === null || tScore >= 100) return false;
      const tNorm = normalizeText(t.name || t.id);
      const firstWord = tNorm.split(' ')[0];
      return (
        rawCombined.includes(tNorm) ||
        (cluster.topicKey && normalizeText(cluster.topicKey).includes(tNorm)) ||
        (firstWord && firstWord.length > 3 && rawCombined.includes(firstWord))
      );
    });

    const hasLowStarsCoincidence = Boolean(matchedStarAspect || hasLowStarsTech);
    const isMultiSensei = coincidenceCount >= 2;
    let sourceType = 'sensei_only';
    let sourceIcon = '👤';
    let sourceLabel = `Nota de Sensei (${evalList.join(', ')})`;

    if (hasLowStarsCoincidence && isMultiSensei) {
      sourceType = 'hybrid_consensus';
      sourceIcon = '⭐👤👤';
      sourceLabel = `Consenso (${evalList.join(', ')}) + Estrellas`;
    } else if (isMultiSensei) {
      sourceType = 'sensei_consensus';
      sourceIcon = '👤👤';
      sourceLabel = `Coincidencia de ${coincidenceCount} Senseis (${evalList.join(', ')})`;
    } else if (hasLowStarsCoincidence) {
      sourceType = 'hybrid';
      sourceIcon = '⭐👤';
      sourceLabel = matchedStarAspect
        ? `Sensei + Estrellas (${matchedStarAspect.avgStars}★)`
        : `Estrellas + Sensei (${evalList[0] || 'Sensei'})`;
    }

    synthesizedBullets.push({
      text: lineText,
      coincidenceCount,
      isCoincidence: coincidenceCount > 1,
      evaluators: evalList,
      phase,
      sourceType,
      sourceIcon,
      sourceLabel,
      avgStars: matchedStarAspect?.avgStars ?? null,
      kataName: phase === 'kata' ? kataName : undefined
    });
  });

  // 4. Deduplicación secundaria entre viñetas escritas por Senseis
  const uniqueBullets = [];
  synthesizedBullets.forEach((b) => {
    const bStems = extractSemanticStems(b.text);
    const isDuplicate = uniqueBullets.some((u) => {
      const uStems = extractSemanticStems(u.text);
      return calculateStemSimilarity(bStems, uStems) >= 0.65;
    });
    if (!isDuplicate) {
      uniqueBullets.push(b);
    }
  });

  uniqueBullets.sort((a, b) => b.coincidenceCount - a.coincidenceCount);

  // 5. Nivel 1 por Estrellas: Complementar con criterios REALES de MongoDB evaluados < starThreshold (< 9★)
  //    Ordenados de menor a mayor nota y deduplicados contra lo que ya escribieron los Senseis.
  const lowStarCriteria = effectiveAspectScores
    .filter((item) => {
      const s = Number(item?.avgStars ?? item?.stars ?? 0);
      return Number.isFinite(s) && s > 0 && s < starThreshold;
    })
    .sort((a, b) => Number(a.avgStars ?? a.stars) - Number(b.avgStars ?? b.stars));

  let addedFromStars = 0;
  for (const asp of lowStarCriteria) {
    if (addedFromStars >= maxStarBullets) break;
    const formatted = formatStarCriterionToCorrectiveBullet(asp, phase);
    if (!formatted) continue;

    const candStems = extractSemanticStems(asp.criterion || formatted);
    const alreadyCovered = uniqueBullets.some((u) => {
      const uStems = extractSemanticStems(u.text);
      return calculateStemSimilarity(candStems, uStems) >= 0.42;
    });
    if (alreadyCovered) continue;

    const starsVal = Number(asp.avgStars ?? asp.stars);
    uniqueBullets.push({
      text: formatted,
      coincidenceCount: 0,
      isCoincidence: false,
      evaluators: Array.isArray(asp.evaluators) ? asp.evaluators : [],
      phase,
      sourceType: 'stars',
      sourceIcon: '⭐',
      sourceLabel: `Criterio por estrellas (${starsVal}★)`,
      avgStars: starsVal,
      criterionKey: asp.key || '',
      phaseAverage: effectivePhaseAvg
    });
    addedFromStars++;
  }

  return uniqueBullets;
}

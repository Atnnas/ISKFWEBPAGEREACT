/**
 * Definición oficial centralizada de Grados Kyu y Dan ISKF Costa Rica
 * Fuente única de verdad para colores sólidos, nombres de cinturones y opciones de grado.
 */

export const ASPECT_ICONS = {
  // Nueva clasificación biomecánica de Kihon ISKF
  piernas: '🦵',
  tronco: '🥋',
  brazos: '👊',
  estado_fisico_mental: '🧠',
  kata: '📜',
  kumite: '⚔️',
  do: '⛩️',
  // Compatibilidad con registros legados
  tsuki: '👊',
  uke: '🛡️',
  dachi: '🦵',
  geri: '🦶',
  physical: '⚡',
  mental: '🧠'
};

export const KYU_DEFINITIONS = [
  { id: '10-kyu', digit: '10° Kyu', name: 'Cinta Blanca', full: '10° Kyu (Cinta Blanca)', solidClass: 'bg-white border-2 border-slate-300' },
  { id: '9-kyu', digit: '9° Kyu', name: 'Cinta Amarilla', full: '9° Kyu (Cinta Amarilla)', solidClass: 'bg-[#EAB308]' },
  { id: '8-kyu', digit: '8° Kyu', name: 'Cinta Naranja', full: '8° Kyu (Cinta Naranja)', solidClass: 'bg-[#EA580C]' },
  { id: '7-kyu', digit: '7° Kyu', name: 'Cinta Verde', full: '7° Kyu (Cinta Verde)', solidClass: 'bg-[#16A34A]' },
  { id: '6-kyu', digit: '6° Kyu', name: 'Cinta Azul', full: '6° Kyu (Cinta Azul)', solidClass: 'bg-[#2563EB]' },
  { id: '5-kyu', digit: '5° Kyu', name: 'Cinta Morada', full: '5° Kyu (Cinta Morada)', solidClass: 'bg-[#7C3AED]' },
  { id: '4-kyu', digit: '4° Kyu', name: 'Cinta Morada (Línea Blanca)', full: '4° Kyu (Cinta Morada con Línea Blanca)', solidClass: 'bg-[#7C3AED] relative overflow-hidden', hasStripe: true },
  { id: '3-kyu', digit: '3° Kyu', name: 'Cinta Marrón 3', full: '3° Kyu (Cinta Marrón 3)', solidClass: 'bg-[#602D0E]' },
  { id: '2-kyu', digit: '2° Kyu', name: 'Cinta Marrón 2', full: '2° Kyu (Cinta Marrón 2)', solidClass: 'bg-[#602D0E]' },
  { id: '1-kyu', digit: '1° Kyu', name: 'Cinta Marrón 1', full: '1° Kyu (Cinta Marrón 1)', solidClass: 'bg-[#602D0E]' }
];

export const DAN_DEFINITIONS = [
  { id: '1-dan', digit: '1° Dan', name: 'Cinta Negra (Shodan)', full: '1° Dan (Cinta Negra / Shodan)', solidClass: 'bg-black border border-slate-800' },
  { id: '2-dan', digit: '2° Dan', name: 'Cinta Negra (Nidan)', full: '2° Dan (Cinta Negra / Nidan)', solidClass: 'bg-black border border-slate-800' },
  { id: '3-dan', digit: '3° Dan', name: 'Cinta Negra (Sandan)', full: '3° Dan (Cinta Negra / Sandan)', solidClass: 'bg-black border border-slate-800' },
  { id: '4-dan', digit: '4° Dan', name: 'Cinta Negra (Yondan)', full: '4° Dan (Cinta Negra / Yondan)', solidClass: 'bg-black border border-slate-800' }
];

export const ALL_RANKS_DEFINITIONS = [...KYU_DEFINITIONS, ...DAN_DEFINITIONS];

export const KYU_OPTIONS = KYU_DEFINITIONS.map(k => k.full);
export const ALL_RANKS_OPTIONS = ALL_RANKS_DEFINITIONS.map(k => k.full);

export const COMMON_STANCES = [
  'Zenkutsu Dachi',
  'Kokutsu Dachi',
  'Kiba Dachi',
  'Heiko Dachi',
  'Musubi Dachi',
  'Fudo Dachi / Sochin Dachi',
  'Kosa Dachi'
];

export const COMMON_DIRECTIONS = [
  'Adelante (Mae)',
  'Atrás (Ushiro)',
  'En el lugar (Sonoba)',
  'Diagonal',
  'Lateral (Yoko)',
  'Embusen Oficial'
];

/**
 * Normaliza un texto de grado/cinturón para comparaciones flexibles entre
 * variantes como "10° Kyu (Cinta Blanca)" vs "10 Kyu" o "Cinta Amarilla".
 */
export function normalizeRankKey(rankStr = '') {
  const s = String(rankStr || '').toLowerCase().trim();
  const numMatch = s.match(/(\d+)\s*[°º]?\s*(kyu|dan)/i);
  if (numMatch) {
    return `${numMatch[1]}-${numMatch[2].toLowerCase()}`;
  }
  if (s.includes('blanc') || s.includes('white')) return '10-kyu';
  if (s.includes('amarill') || s.includes('yellow')) return '9-kyu';
  if (s.includes('naranj') || s.includes('orange')) return '8-kyu';
  if (s.includes('verde') || s.includes('green')) return '7-kyu';
  if (s.includes('azul') || s.includes('blue')) return '6-kyu';
  if (s.includes('morad') && (s.includes('linea') || s.includes('línea') || s.includes('blanca'))) return '4-kyu';
  if (s.includes('morad') || s.includes('purple')) return '5-kyu';
  if (s.includes('marron 3') || s.includes('marrón 3') || s.includes('cafe 3') || s.includes('café 3')) return '3-kyu';
  if (s.includes('marron 2') || s.includes('marrón 2') || s.includes('cafe 2') || s.includes('café 2')) return '2-kyu';
  if (s.includes('marron') || s.includes('marrón') || s.includes('cafe') || s.includes('café') || s.includes('brown')) return '1-kyu';
  if (s.includes('negr') || s.includes('black') || s.includes('shodan')) return '1-dan';
  return s;
}

/**
 * Determina si dos cadenas de cinturón representan el mismo grado Kyu/Dan
 */
export function isSameRank(rankA, rankB) {
  if (!rankA || !rankB) return false;
  if (String(rankA).trim().toLowerCase() === String(rankB).trim().toLowerCase()) return true;
  const keyA = normalizeRankKey(rankA);
  const keyB = normalizeRankKey(rankB);
  return Boolean(keyA && keyB && keyA === keyB);
}

/**
 * Determina si un grado pertenece al rango de 10° Kyu a 5° Kyu.
 * Por directiva oficial ISKF: De 10° Kyu a 5° Kyu no aplican examen escrito,
 * la casilla muestra un guión '-' y no se computa en el promedio.
 */
export function isKyuExemptFromWrittenExam(rankStr = '') {
  if (!rankStr) return false;
  const key = normalizeRankKey(rankStr);
  return ['10-kyu', '9-kyu', '8-kyu', '7-kyu', '6-kyu', '5-kyu'].includes(key);
}

/**
 * Obtiene el siguiente grado promocionado a partir de un grado Kyu o Dan actual.
 * Por ejemplo: "9° Kyu (Cinta Amarilla)" -> "8° Kyu (Cinta Naranja)"
 */
export function getNextRank(currentRankStr = '') {
  if (!currentRankStr) return null;
  const norm = normalizeRankKey(currentRankStr);
  const kyuIdx = KYU_DEFINITIONS.findIndex(k => k.id === norm || normalizeRankKey(k.full) === norm);
  if (kyuIdx !== -1) {
    if (kyuIdx + 1 < KYU_DEFINITIONS.length) {
      return KYU_DEFINITIONS[kyuIdx + 1].full;
    }
    return DAN_DEFINITIONS[0]?.full || '1° Dan (Cinta Negra / Shodan)';
  }
  const danIdx = DAN_DEFINITIONS.findIndex(d => d.id === norm || normalizeRankKey(d.full) === norm);
  if (danIdx !== -1 && danIdx + 1 < DAN_DEFINITIONS.length) {
    return DAN_DEFINITIONS[danIdx + 1].full;
  }
  return null;
}

/**
 * Obtiene la clase visual de insignia de cinturón según el texto del grado
 */
export function getBeltBadgeClass(rankStr = '') {
  const key = normalizeRankKey(rankStr);
  if (key === '10-kyu') return 'bg-slate-100 text-slate-900 border border-slate-300 shadow-sm';
  if (key === '9-kyu') return 'bg-amber-400 text-slate-950 font-black shadow-sm';
  if (key === '8-kyu') return 'bg-orange-500 text-white font-black shadow-sm';
  if (key === '7-kyu') return 'bg-emerald-600 text-white font-black shadow-sm';
  if (key === '6-kyu') return 'bg-blue-600 text-white font-black shadow-sm';
  if (key === '5-kyu' || key === '4-kyu') return 'bg-purple-600 text-white font-black shadow-sm';
  if (key === '3-kyu' || key === '2-kyu' || key === '1-kyu') return 'bg-amber-900 text-amber-100 border border-amber-700/50 font-black shadow-sm';
  if (key.endsWith('-dan')) return 'bg-black text-amber-300 border border-amber-400/50 font-black shadow-sm';
  return 'bg-indigo-600 text-white font-bold';
}

/**
 * Retorna el peso/orden de un rango marcial para ordenación oficial de exámenes:
 * 10° Kyu (Blanca) -> 9° Kyu (Amarilla) -> 8° Kyu (Naranja) -> ... -> 1° Kyu (Marrón) -> Dan (Negra)
 */
export function getRankSortOrder(rankStr = '') {
  if (!rankStr) return 999;
  const norm = normalizeRankKey(rankStr);
  const kyuIdx = KYU_DEFINITIONS.findIndex(k => k.id === norm || normalizeRankKey(k.full) === norm);
  if (kyuIdx !== -1) return kyuIdx;
  const danIdx = DAN_DEFINITIONS.findIndex(d => d.id === norm || normalizeRankKey(d.full) === norm);
  if (danIdx !== -1) return 10 + danIdx;

  const r = rankStr.toLowerCase();
  if (r.includes('blanca') || r.includes('10')) return 0;
  if (r.includes('amarilla') || r.includes('9')) return 1;
  if (r.includes('naranja') || r.includes('8')) return 2;
  if (r.includes('verde') && !r.includes('azul')) return 3;
  if (r.includes('azul')) return 4;
  if (r.includes('morada') && !r.includes('línea') && !r.includes('linea')) return 5;
  if (r.includes('morada') && (r.includes('línea') || r.includes('linea'))) return 6;
  if (r.includes('marrón') || r.includes('marron')) {
    if (r.includes('3') || r.includes('iii')) return 7;
    if (r.includes('2') || r.includes('ii')) return 8;
    if (r.includes('1') || r.includes('i')) return 9;
    return 7;
  }
  if (r.includes('dan') || r.includes('negra')) return 10;
  return 999;
}

/**
 * Función comparadora oficial ISKF para ordenar estudiantes de examen:
 * 1. Por cinturón descendente en Kyu: 10° Kyu Blanca -> 9° Kyu Amarilla -> 8° Kyu Naranja -> ... -> 1° Kyu Marrón -> Dan
 * 2. Por edad según fecha de nacimiento: menor edad a mayor edad (niños primero -> jóvenes -> adultos)
 * 3. Alfabético por nombre como desempate
 */
export function compareStudentsForExam(a, b) {
  const rankA = getRankSortOrder(a?.currentRank || a?.targetRank || '');
  const rankB = getRankSortOrder(b?.currentRank || b?.targetRank || '');
  if (rankA !== rankB) {
    return rankA - rankB;
  }

  // Menor edad a mayor edad: niños primero (fecha de nacimiento más reciente -> mayor timestamp)
  const timeA = a?.birthDate ? new Date(a.birthDate).getTime() : 0;
  const timeB = b?.birthDate ? new Date(b.birthDate).getTime() : 0;
  if (timeA !== timeB) {
    if (!timeA) return 1;
    if (!timeB) return -1;
    return timeB - timeA;
  }

  return (a?.name || '').localeCompare(b?.name || '', 'es', { sensitivity: 'base' });
}

/**
 * Localiza el temario de examen oficial correspondiente a un estudiante
 * a partir de la lista de temarios (ExamSyllabi) de la base de datos o snapshots.
 * Prioridad marcial:
 * 1. Coincidencia por currentRank (el grado del alumno al presentarse a examen).
 * 2. Coincidencia por targetRank (el grado al que aspira promover).
 * 3. Coincidencia en array targetRanks.
 */
export function findSyllabusForStudent(syllabi = [], student = {}) {
  if (!student || !Array.isArray(syllabi) || syllabi.length === 0) return null;
  const current = student.currentRank || '';
  const target = student.targetRank || '';

  // 1. Coincidencia por currentRank (ej: 6° Kyu Cinta Azul -> Temario 6° a 5°)
  if (current) {
    const match = syllabi.find(s => isSameRank(s.currentRank, current));
    if (match) return match;
  }

  // 2. Coincidencia por targetRank (ej: 5° Kyu Cinta Morada -> Temario 6° a 5°)
  if (target && !isSameRank(target, current)) {
    const match = syllabi.find(s => isSameRank(s.targetRank, target));
    if (match) return match;
  }

  // 3. Coincidencia en lista targetRanks
  const match = syllabi.find(s => {
    const list = Array.isArray(s.targetRanks) ? s.targetRanks : [];
    return list.some(r => (current && isSameRank(r, current)) || (target && isSameRank(r, target)));
  });
  if (match) return match;

  // 4. Si targetRank no estaba definido o coincidía con current, intentar con getNextRank
  const next = getNextRank(current);
  if (next) {
    const matchNext = syllabi.find(s => isSameRank(s.targetRank, next) || isSameRank(s.currentRank, current));
    if (matchNext) return matchNext;
  }

  return syllabi[0] || null;
}

/**
 * Extrae los Katas oficiales definidos en el temario de examen
 */
export function getKatasFromSyllabus(syllabus) {
  if (!syllabus || !Array.isArray(syllabus.techniques)) return [];
  return syllabus.techniques
    .filter(t => (t.group || t.phase || '').toLowerCase() === 'kata')
    .map(t => ({
      id: t.id,
      name: t.name,
      order: t.order,
      embusen: t.embusen
    }));
}

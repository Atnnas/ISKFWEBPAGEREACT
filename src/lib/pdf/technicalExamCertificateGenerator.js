/**
 * Generador Oficial de Certificados / Boletas de Examen Técnico ISKF Costa Rica
 * Diseñado en 2 páginas oficiales con distribución limpia, lenguaje sencillo y claro
 * apto para toda la familia y karatecas de todas las edades.
 * Incluye dimensiones milimétricas exactas, colores institucionales y los 3 activos
 * fotográficos originales (Logo ISKF, firma oficial del Sensei Roy Gatjens y emblema inferior).
 */

import {
  ISKF_CERT_LOGO_BASE64,
  ISKF_CERT_EMBLEM_BASE64,
  ISKF_ROY_SIGNATURE_BASE64,
  ISKF_CERT_BACKGROUND_BASE64
} from './certificateAssets.js';
import { getKataForRank, getKumiteForRank } from '../utils/shotokanCriteriaFeedback.js';
import { formatDateDDMMAAAA } from '../utils/dateFormatter.js';
import { evaluateTechnicalExamVerdict } from '../utils/gradeConfigHelper.js';

export async function generateTechnicalExamCertificatePDF({
  studentName = 'Estudiante',
  dojoName = 'Kuma',
  dojoSensei = 'David Artavia Rodríguez',
  examDate = null,
  targetRank = '9° KYU',
  kihonScore = 80,
  kataScore = 80,
  kumiteScore = 80,
  writtenScore = null,
  finalScore = 80,
  technicalScore = null,
  martialAdjustment = 0,
  martialAdjustmentReason = '',
  isPassed: _isPassed = null,
  kihonText = '',
  kataText = '',
  kumiteText = '',
  // Soporte para dos o más katas en un examen
  katas = [],
  kata1Name = '',
  kata1Score = null,
  kata1Text = '',
  kata2Name = '',
  kata2Score = null,
  kata2Text = '',
  positiveText = '',
  finalComments = '',
  _generalComment = '',
  minPassingScore = 70,
  evaluators = [],
  returnBlob = false
}) {
  const hasRealWrittenScore = typeof writtenScore === 'number' && Number.isFinite(writtenScore) && writtenScore >= 0;
  const resolvedWrittenScore = hasRealWrittenScore ? Math.min(100, Math.max(0, Math.round(writtenScore))) : null;

  // Promedio base: Kihon, Kata y Kumite; si se adjuntó Examen Escrito, se promedia entre los 4 rubros
  const phaseScores = [kihonScore, kataScore, kumiteScore].filter(v => typeof v === 'number' && v > 0);
  if (resolvedWrittenScore !== null) phaseScores.push(resolvedWrittenScore);
  const baseTechnicalScore = technicalScore !== null && typeof technicalScore === 'number'
    ? technicalScore
    : (phaseScores.length > 0
      ? Math.round(phaseScores.reduce((a, b) => a + b, 0) / phaseScores.length)
      : (finalScore || 80));

  const adj = Number(martialAdjustment) || 0;
  const resolvedFinalScore = Math.min(100, Math.max(0, Math.round(baseTechnicalScore + adj)));
  const resolvedMinPassingScore = Number(minPassingScore) || 70;

  // Veredicto oficial según la Tabla de Notas Mínimas por Cinturón:
  // - 0 rubros bajo la nota mínima: APROBADO
  // - 1 rubro bajo la nota mínima: APLAZADO (esa nota en rojo)
  // - 2 o más rubros bajo la nota mínima: REPROBADO (notas reprobadas en rojo)
  const verdict = evaluateTechnicalExamVerdict({
    kihonScore: Math.round(kihonScore || 0),
    kataScore: Math.round(kataScore || 0),
    kumiteScore: Math.round(kumiteScore || 0),
    writtenScore: resolvedWrittenScore,
    finalScore: resolvedFinalScore,
    targetRank,
    minPassingScore: resolvedMinPassingScore
  });

  const jsPdfModule = await import('jspdf');
  const JsPDF = jsPdfModule.jsPDF || jsPdfModule.default?.jsPDF || jsPdfModule.default;

  // Documento A4 Vertical: 210mm x 297mm
  const doc = new JsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  // Paleta de Colores Institucional
  const COLOR_ISKF_RED = [190, 22, 34]; // Rojo oficial institucional ISKF (#BE1622)
  const COLOR_ORANGE_TITLE = COLOR_ISKF_RED;
  const COLOR_ORANGE_FOOTER = COLOR_ISKF_RED;
  const COLOR_GREEN_PASS = [0, 150, 70];    // Verde formal de aprobación
  const COLOR_AMBER_DEFER = [217, 100, 0];  // Ámbar/naranja formal de aplazado (1 fase bajo mínima)
  const COLOR_RED_FAIL = [200, 30, 30];     // Rojo formal de reprobado / fase bajo mínima
  const COLOR_GRAY_BORDER = [200, 205, 212]; // Borde sutil
  const COLOR_GRAY_HEADER = [238, 240, 244]; // Fondo de cabeceras
  const COLOR_DARK = [30, 41, 59];          // Gris oscuro para lectura óptima
  const COLOR_MUTED = [100, 116, 139];      // Gris secundario para metadatos

  // =========================================================================
  // HOJA 1: ENCABEZADO INSTITUCIONAL, CALIFICACIONES Y PUNTOS A MEJORAR
  // =========================================================================

  // 0. Fondo Oficial ISKF (fondoPDF.png)
  try {
    if (ISKF_CERT_BACKGROUND_BASE64) {
      doc.addImage(ISKF_CERT_BACKGROUND_BASE64, 'PNG', 0, 0, 210, 297);
    }
  } catch (err) {
    console.warn('Error al cargar fondo en hoja 1:', err);
  }

  // 1. Logo ISKF Centrado Superior
  try {
    doc.addImage(ISKF_CERT_LOGO_BASE64, 'PNG', 86, 12, 38, 18.6);
  } catch (err) {
    console.warn('Error al cargar logo de encabezado:', err);
  }

  // 2. Títulos Institucionales
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.setTextColor(...COLOR_ORANGE_TITLE);
  doc.text('INTERNATIONAL SHOTOKAN KARATE FEDERATION', 105, 36.5, { align: 'center' });
  doc.setFontSize(11.0);
  doc.text('COSTA RICA', 105, 42.0, { align: 'center' });

  // Línea separadora sutil
  doc.setDrawColor(...COLOR_GRAY_BORDER);
  doc.setLineWidth(0.3);
  doc.line(15, 47, 195, 47);

  // 3. Metadatos: Destinatarios, Asunto, Fecha, Sensei y Dojo
  const formattedDate = formatDateDDMMAAAA(examDate || new Date());
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...COLOR_DARK);

  // Columna Izquierda: Saludo y Asunto en lenguaje claro y cercano
  doc.setFont('helvetica', 'bold');
  doc.text('Sres.', 15, 56);
  doc.setFont('helvetica', 'normal');
  doc.text('Padres de Familia y Alumnos', 15, 59.5);

  doc.setFont('helvetica', 'bold');
  doc.text('Asunto: Resultados Oficiales y Recomendaciones del Examen de Grado', 15, 65);
  doc.setFont('helvetica', 'normal');
  const asuntoText = 'Es un gusto saludarles y entregarles de forma oficial las calificaciones y recomendaciones de los profesores para apoyar el continuo crecimiento y perfeccionamiento marcial del estudiante.';
  const asuntoLines = doc.splitTextToSize(asuntoText, 95);
  doc.text(asuntoLines, 15, 69);

  // Columna Derecha: Metadata de fecha, profesor y dojo
  const rightX = 125;
  doc.setFont('helvetica', 'normal');
  doc.text(`Fecha: ${formattedDate}`, 195, 56, { align: 'right' });

  const cleanDojoSensei = (dojoSensei || 'David Artavia Rodríguez').replace(/^sensei:?\s*/i, 'Sensei ');
  doc.text(`Profesor: ${cleanDojoSensei}`, rightX, 62);
  doc.line(rightX, 63.5, 195, 63.5);

  doc.text(`Dojo: ${dojoName || 'Kuma'}`, rightX, 69);
  doc.line(rightX, 70.5, 195, 70.5);

  // 4. Barra de Identificación del Alumno
  const studentY = 78;
  const studentH = 7.5;
  doc.setFillColor(...COLOR_GRAY_HEADER);
  doc.setDrawColor(...COLOR_GRAY_BORDER);
  doc.setLineWidth(0.35);
  doc.rect(15, studentY, 32, studentH, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...COLOR_DARK);
  doc.text('Aspirante / Alumno:', 31, studentY + 5.2, { align: 'center' });

  doc.setFillColor(255, 255, 255);
  doc.rect(47, studentY, 148, studentH, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(...COLOR_DARK);
  doc.text(String(studentName || 'Estudiante').toUpperCase(), 50, studentY + 5.3);

  // 5. Tabla de Desglose de Calificaciones (Ancho ampliado a 180mm, sin colisiones)
  const tableY = 88.5;
  const headH = 8.0;
  const rowH = 7.5;

  const cols = [
    { label: 'Desglose', w: 20 },
    { label: 'Kihon', w: 22 },
    { label: 'Kata', w: 22 },
    { label: 'Kumite', w: 22 },
    { label: 'Examen\nEscrito', w: 22 },
    { label: 'Nota\nFinal', w: 20 },
    { label: 'Resultado', w: 26 },
    { label: 'Nuevo Grado', w: 26 }
  ];

  let curX = 15;
  cols.forEach(c => {
    c.x = curX;
    curX += c.w;
  });

  // Cabeceras de tabla
  doc.setDrawColor(...COLOR_GRAY_BORDER);
  doc.setLineWidth(0.3);

  cols.forEach(c => {
    doc.setFillColor(...COLOR_GRAY_HEADER);
    doc.rect(c.x, tableY, c.w, headH, 'FD');
  });

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...COLOR_DARK);

  cols.forEach(c => {
    const lines = c.label.split('\n');
    if (lines.length === 1) {
      doc.setFontSize(8.5);
      doc.text(lines[0], c.x + c.w / 2, tableY + 5.2, { align: 'center' });
    } else {
      doc.setFontSize(7.2);
      doc.text(lines[0], c.x + c.w / 2, tableY + 3.4, { align: 'center' });
      doc.text(lines[1], c.x + c.w / 2, tableY + 6.6, { align: 'center' });
    }
  });

  // Fila de Valores de Datos (Fondo blanco garantizado)
  const dataRowY = tableY + headH;
  cols.forEach(c => {
    doc.setFillColor(255, 255, 255);
    doc.rect(c.x, dataRowY, c.w, rowH, 'FD');
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...COLOR_MUTED);
  doc.text('Puntaje', cols[0].x + cols[0].w / 2, dataRowY + 5.0, { align: 'center' });

  const kihonRounded = Math.round(kihonScore || 0);
  const kataRounded = Math.round(kataScore || 0);
  const kumiteRounded = Math.round(kumiteScore || 0);

  doc.setFontSize(10.5);
  // Kihon (en rojo si está por debajo de la nota mínima configurada para el cinturón)
  doc.setTextColor(...(verdict.kihonFailed ? COLOR_RED_FAIL : COLOR_DARK));
  doc.text(kihonRounded > 0 ? String(kihonRounded) : '-', cols[1].x + cols[1].w / 2, dataRowY + 5.2, { align: 'center' });

  // Kata (en rojo si está por debajo de la nota mínima)
  doc.setTextColor(...(verdict.kataFailed ? COLOR_RED_FAIL : COLOR_DARK));
  doc.text(kataRounded > 0 ? String(kataRounded) : '-', cols[2].x + cols[2].w / 2, dataRowY + 5.2, { align: 'center' });

  // Kumite (en rojo si está por debajo de la nota mínima)
  doc.setTextColor(...(verdict.kumiteFailed ? COLOR_RED_FAIL : COLOR_DARK));
  doc.text(kumiteRounded > 0 ? String(kumiteRounded) : '-', cols[3].x + cols[3].w / 2, dataRowY + 5.2, { align: 'center' });

  // Examen Escrito: si no se adjuntó nota -> tachón oficial; si se adjuntó -> puntaje (en rojo si está bajo mínima)
  if (resolvedWrittenScore !== null) {
    doc.setTextColor(...(verdict.writtenFailed ? COLOR_RED_FAIL : COLOR_DARK));
    doc.text(String(resolvedWrittenScore), cols[4].x + cols[4].w / 2, dataRowY + 5.2, { align: 'center' });
  } else {
    // Tachón limpio centrado dentro de la celda de Examen Escrito
    const wCenterX = cols[4].x + cols[4].w / 2;
    const wCenterY = dataRowY + rowH / 2;
    doc.setDrawColor(...COLOR_DARK);
    doc.setLineWidth(0.55);
    doc.line(wCenterX - 5.5, wCenterY, wCenterX + 5.5, wCenterY);
    doc.setLineWidth(0.3);
  }

  // Nota Final (en rojo si es menor a la nota mínima del nivel)
  doc.setFontSize(11.5);
  doc.setTextColor(...(verdict.finalFailed ? COLOR_RED_FAIL : COLOR_DARK));
  doc.text(String(Math.round(resolvedFinalScore)), cols[5].x + cols[5].w / 2, dataRowY + 5.3, { align: 'center' });

  // Resultado Oficial: APROBADO (0 fallos), APLAZADO (1 fase abajo), REPROBADO (2+ fases abajo)
  doc.setFontSize(8.5);
  const verdictColor =
    verdict.status === 'aprobado'
      ? COLOR_GREEN_PASS
      : verdict.status === 'aplazado'
      ? COLOR_AMBER_DEFER
      : COLOR_RED_FAIL;
  doc.setTextColor(...verdictColor);
  doc.text(verdict.pdfLabel, cols[6].x + cols[6].w / 2, dataRowY + 5.1, { align: 'center' });

  // Nuevo Grado (Con espacio generoso de 26mm - cero colisiones)
  doc.setFontSize(8.0);
  const rawRankStr = String(targetRank || '9° KYU');
  const rankMatch = rawRankStr.match(/(\d+[\s°º]*(?:kyu|dan))/i);
  const cleanRank = rankMatch
    ? rankMatch[1].replace(/\s+/g, ' ').toUpperCase()
    : rawRankStr.split(/[()\-:]/)[0].trim().toUpperCase();

  if (verdict.status === 'aprobado') {
    doc.setTextColor(...COLOR_DARK);
    doc.text(cleanRank, cols[7].x + cols[7].w / 2, dataRowY + 5.1, { align: 'center' });
  } else if (verdict.status === 'aplazado') {
    doc.setTextColor(...COLOR_AMBER_DEFER);
    doc.text('PENDIENTE', cols[7].x + cols[7].w / 2, dataRowY + 5.1, { align: 'center' });
  } else {
    const gCenterX = cols[7].x + cols[7].w / 2;
    const gCenterY = dataRowY + rowH / 2;
    doc.setDrawColor(...COLOR_RED_FAIL);
    doc.setLineWidth(0.5);
    doc.line(gCenterX - 5.5, gCenterY, gCenterX + 5.5, gCenterY);
    doc.setLineWidth(0.3);
  }

  // Nota de Ajuste Marcial (si aplica)
  if (adj !== 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(6.8);
    doc.setTextColor(...COLOR_MUTED);
    const sign = adj > 0 ? '+' : '';
    const reasonText = martialAdjustmentReason ? ` (${martialAdjustmentReason})` : '';
    doc.text(`* Dictamen Oficial incluye Ajuste Marcial de ${sign}${adj}% por Espíritu/Actitud${reasonText}. Promedio técnico base: ${baseTechnicalScore}%.`, 15, 106.8);
  }

  // 6. Sección: Puntos a Mejorar por Fase (Tarjetas horizontales de ancho completo)
  const secTitleY = 108.5;
  doc.setFillColor(...COLOR_DARK);
  doc.rect(15, secTitleY, 180, 6.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text('PUNTOS A MEJORAR POR FASE', 105, secTitleY + 4.5, { align: 'center' });

  // Parsear notas en viñetas limpias para cada fase, blindado contra [object Object]
  function parsePhaseBullets(notesInput) {
    let rawLines = [];
    if (Array.isArray(notesInput)) {
      rawLines = notesInput
        .map(item => {
          if (!item) return '';
          if (typeof item === 'string') return item.trim();
          if (typeof item.text === 'string') return item.text.trim();
          if (typeof item.bullet === 'string') return item.bullet.trim();
          if (typeof item.directive === 'string') return item.directive.trim();
          if (typeof item.note === 'string') return item.note.trim();
          if (typeof item.observation === 'string') return item.observation.trim();
          return '';
        })
        .filter(l => l && l !== '[object Object]' && l.length > 0);
    } else if (typeof notesInput === 'object' && notesInput !== null) {
      rawLines = Object.values(notesInput)
        .map(val => (typeof val === 'string' ? val.trim() : (val?.text || val?.observation || '')))
        .filter(l => l && l !== '[object Object]' && l.length > 0);
    } else {
      rawLines = String(notesInput || '')
        .split('\n')
        .map(l => l.trim())
        .filter(l => l.length > 0 && l !== '[object Object]');
    }

    const bulletPoints = [];
    rawLines.forEach(l => {
      const sentences = l.split(/(?<=[.!?])\s+/).filter(s => s.trim().length > 10);
      sentences.forEach(s => {
        const cleanS = s.replace(/^[•\s*-]+/, '').replace(/^ajuste t[eé]cnico:?\s*/i, '').trim();
        if (cleanS && cleanS !== '[object Object]' && !bulletPoints.includes(cleanS)) {
          bulletPoints.push(cleanS);
        }
      });
    });

    if (bulletPoints.length === 0) {
      bulletPoints.push('Para alcanzar el 100%, debe corregir la fijación de las posturas, el anclaje del Hikite y la concentración marcial.');
    }
    return bulletPoints;
  }

  // Medir la altura requerida por las viñetas de una fase para que la tarjeta ajuste su tamaño dinámicamente
  function measurePhaseBulletsHeight(bulletPoints) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.0);
    let totalTextH = 0;
    bulletPoints.forEach(bp => {
      const bpLines = doc.splitTextToSize(`•  ${bp}`, 174);
      totalTextH += bpLines.length * 3.3 + 0.8;
    });
    return Math.max(20.0, 5.5 + 3.7 + totalTextH + 2.5);
  }

  // Función auxiliar para dibujar tarjetas de fase con fondo blanco garantizado y altura ajustada al contenido
  function drawPhaseCard(yPos, height, title, badgeScore, bulletPoints) {
    // Encabezado de la tarjeta
    doc.setFillColor(...COLOR_GRAY_HEADER);
    doc.setDrawColor(...COLOR_GRAY_BORDER);
    doc.setLineWidth(0.3);
    doc.rect(15, yPos, 180, 5.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.0);
    doc.setTextColor(...COLOR_DARK);
    doc.text(title, 18, yPos + 4.0);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    const isCardBelowMin = Number(badgeScore) < resolvedMinPassingScore;
    doc.setTextColor(...(isCardBelowMin ? COLOR_RED_FAIL : COLOR_DARK));
    doc.text(
      isCardBelowMin ? `Nota de Fase: ${badgeScore}% (Bajo mínima ${resolvedMinPassingScore}%)` : `Nota de Fase: ${badgeScore}%`,
      192,
      yPos + 4.0,
      { align: 'right' }
    );

    // Contenedor de contenido blanco ajustable al contenido exacto
    doc.setFillColor(255, 255, 255);
    doc.rect(15, yPos + 5.5, 180, height - 5.5, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.0);
    doc.setTextColor(...COLOR_DARK);

    let textY = yPos + 9.2;
    const maxTextY = yPos + height - 2.5;

    for (let i = 0; i < bulletPoints.length; i++) {
      if (textY >= maxTextY) break;
      const bp = bulletPoints[i];
      const bpLines = doc.splitTextToSize(`•  ${bp}`, 174);

      if (textY + (bpLines.length * 3.3) > maxTextY + 1) {
        const remainingLines = Math.floor((maxTextY - textY) / 3.3);
        if (remainingLines > 0) {
          doc.text(bpLines.slice(0, remainingLines), 18, textY);
        }
        break;
      }
      doc.text(bpLines, 18, textY);
      textY += bpLines.length * 3.3 + 0.8;
    }
  }

  // Resolver Kata y Kumite oficiales según cinturón / grado
  const beltKata = getKataForRank(targetRank);
  const beltKumite = getKumiteForRank(targetRank);

  // Textos por defecto en caso de no haber observaciones personalizadas
  const defaultKihon = 'En la posición adelantada (Zenkutsu Dachi), estirar bien la pierna de atrás con el talón apoyado en el suelo.\nLlevar la mano que no golpea bien pegada a la cintura (Hikite).\nNo subir el cuerpo al avanzar y recoger rápido la pierna al patear.';
  const defaultKumite = `En ${beltKumite}, calcular bien la distancia con su compañero para no quedar muy cerca ni muy lejos.\nNo bajar las manos de defensa después de bloquear.\nGirar la cadera y golpear con fuerza, buena dirección y un kiai fuerte.`;
  const getDefaultKata = (kName) => `Durante ${kName || beltKata}, no tocarse ni acomodarse el uniforme (karategui). Debe mantenerse firme, quieto y con la mirada atenta al frente.\nMantener la vista fija hacia adelante después de cada giro y después del grito (kiai).\nBajar bien las posiciones y no balancear el cuerpo.`;

  // Resolver si hay dos katas en el examen (ej: 9° Kyu: Heian Shodan y Heian Nidan)
  let resolvedKatas = [];
  if (Array.isArray(katas) && katas.length > 0) {
    resolvedKatas = katas.filter(k => k && (k.name || k.text));
  } else if (kata1Name || kata2Name || kata2Text) {
    if (kata1Name || kata1Text) {
      resolvedKatas.push({
        name: kata1Name || beltKata,
        score: typeof kata1Score === 'number' ? kata1Score : kataScore,
        text: kata1Text || kataText
      });
    }
    if (kata2Name || kata2Text) {
      resolvedKatas.push({
        name: kata2Name || 'Segundo Kata',
        score: typeof kata2Score === 'number' ? kata2Score : kataScore,
        text: kata2Text
      });
    }
  }

  if (resolvedKatas.length === 0) {
    resolvedKatas = [{
      name: beltKata,
      score: kataScore,
      text: kataText
    }];
  }

  const cards = [];

  // Tarjeta 1: Kihon
  const kihonBullets = parsePhaseBullets(kihonText || defaultKihon);
  cards.push({
    title: '1. TÉCNICAS BÁSICAS (KIHON) — Indicaciones correctivas para alcanzar el 100%',
    badgeScore: Math.round(kihonScore || 80),
    bullets: kihonBullets,
    height: measurePhaseBulletsHeight(kihonBullets)
  });

  // Tarjeta(s): Kata(s)
  if (resolvedKatas.length > 1) {
    resolvedKatas.forEach((k, idx) => {
      const kBullets = parsePhaseBullets(k.text || getDefaultKata(k.name));
      cards.push({
        title: `${idx + 2}. FORMA (KATA ${idx + 1}) — ${k.name}: correcciones de embusen y postura`,
        badgeScore: Math.round(k.score || kataScore || 80),
        bullets: kBullets,
        height: measurePhaseBulletsHeight(kBullets)
      });
    });

    // Tarjeta Combate
    const kumiteBullets = parsePhaseBullets(kumiteText || defaultKumite);
    cards.push({
      title: `${resolvedKatas.length + 2}. COMBATE (KUMITE) — ${beltKumite}: correcciones de distancia y guardia`,
      badgeScore: Math.round(kumiteScore || 80),
      bullets: kumiteBullets,
      height: measurePhaseBulletsHeight(kumiteBullets)
    });
  } else {
    const k = resolvedKatas[0];
    const kataBullets = parsePhaseBullets(k.text || getDefaultKata(k.name));
    cards.push({
      title: `2. FORMA (KATA) — ${k.name}: correcciones de embusen y postura`,
      badgeScore: Math.round(k.score || kataScore || 80),
      bullets: kataBullets,
      height: measurePhaseBulletsHeight(kataBullets)
    });

    const kumiteBullets = parsePhaseBullets(kumiteText || defaultKumite);
    cards.push({
      title: `3. COMBATE (KUMITE) — ${beltKumite}: correcciones de distancia y guardia`,
      badgeScore: Math.round(kumiteScore || 80),
      bullets: kumiteBullets,
      height: measurePhaseBulletsHeight(kumiteBullets)
    });
  }

  // Medir alturas y escalar dinámicamente si el total excede el espacio vertical en Hoja 1 (155mm)
  const maxAvailableY = 272.0;
  const startCardsY = 117.0;
  const cardGap = cards.length > 3 ? 3.0 : 4.0;
  const totalAvailableH = maxAvailableY - startCardsY - ((cards.length - 1) * cardGap);

  const totalRequestedH = cards.reduce((sum, c) => sum + c.height, 0);
  if (totalRequestedH > totalAvailableH) {
    const scale = totalAvailableH / totalRequestedH;
    let accumulatedH = 0;
    cards.forEach((c, idx) => {
      if (idx === cards.length - 1) {
        c.height = Math.max(16.0, totalAvailableH - accumulatedH);
      } else {
        c.height = Math.max(16.0, Math.floor(c.height * scale));
        accumulatedH += c.height;
      }
    });
  }

  let curCardY = startCardsY;
  cards.forEach(c => {
    drawPhaseCard(curCardY, c.height, c.title, c.badgeScore, c.bullets);
    curCardY += c.height + cardGap;
  });

  // Indicador de Hoja 1
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.0);
  doc.setTextColor(...COLOR_MUTED);
  doc.text('Página 1 de 2  •  Continúa en la siguiente hoja con Aspectos Positivos y Firmas Oficiales ►', 195, 276.5, { align: 'right' });

  // =========================================================================
  // HOJA 2: ASPECTOS POSITIVOS, COMENTARIO, FIRMAS Y EXAMINADORES
  // =========================================================================
  doc.addPage();

  // 0. Fondo Oficial ISKF en Hoja 2 (fondoPDF.png)
  try {
    if (ISKF_CERT_BACKGROUND_BASE64) {
      doc.addImage(ISKF_CERT_BACKGROUND_BASE64, 'PNG', 0, 0, 210, 297);
    }
  } catch (err) {
    console.warn('Error al cargar fondo en hoja 2:', err);
  }

  // 1. Encabezado Hoja 2
  try {
    doc.addImage(ISKF_CERT_LOGO_BASE64, 'PNG', 15, 9.5, 24, 11.8);
  } catch (err) {
    console.warn('Error al cargar logo hoja 2:', err);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.2);
  doc.setTextColor(...COLOR_ORANGE_TITLE);
  doc.text('INTERNATIONAL SHOTOKAN KARATE FEDERATION • COSTA RICA', 43, 14.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...COLOR_MUTED);
  doc.text('Boleta Oficial de Evaluación Técnica — Hoja 2: Aspectos Positivos y Firmas', 43, 19.5);

  // Alumno y fecha a la derecha
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.0);
  doc.setTextColor(...COLOR_DARK);
  doc.text(`Aspirante: ${studentName}`, 195, 16.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.0);
  doc.setTextColor(...COLOR_MUTED);
  doc.text(`Grado: ${cleanRank}  |  Fecha: ${formattedDate}`, 195, 21.0, { align: 'right' });

  doc.setDrawColor(...COLOR_GRAY_BORDER);
  doc.setLineWidth(0.3);
  doc.line(15, 27.5, 195, 27.5);

  // 2. Sección: Aspectos Positivos
  const dictamenY = 32.0;
  doc.setFillColor(...COLOR_DARK);
  doc.rect(15, dictamenY, 180, 6.5, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  doc.text('ASPECTOS POSITIVOS', 105, dictamenY + 4.5, { align: 'center' });

  // Aspectos Positivos: Únicamente lo que el sensei colocó al agregar al atleta uno a uno
  const cleanPositiveText = (positiveText || '').trim();
  const rawBullets = cleanPositiveText
    ? cleanPositiveText
      .split('\n')
      .map(b => b.trim())
      .map(b => b
        .replace(/^[•\s*-]+/, '')
        .replace(/^observaciones directas del [^:]+:?\s*/i, '')
        .replace(/^observaciones directas de [^:]+:?\s*/i, '')
        .replace(/\s*\([^)]*tribunal[^)]*\):?/gi, ':')
        .replace(/\s*\([^)]*profesores[^)]*\):?/gi, ':')
        .trim()
      )
      .filter(b => b.length > 0)
    : [
      'Demuestra disciplina, respeto y actitud positiva constante dentro del dojo.'
    ];

  // Medir altura requerida para que el contenedor de Aspectos Positivos ajuste dinámicamente al contenido
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);

  const processedBullets = rawBullets.map(bullet => {
    const isBulletWithColon = bullet.includes(':');
    let titlePart = '';
    let bodyPart = bullet;

    if (isBulletWithColon) {
      const parts = bullet.split(/:\s*(.+)/);
      titlePart = parts[0].replace(/^[•\s*-]+/, '').trim() + ': ';
      bodyPart = parts[1] || '';
    } else {
      bodyPart = bullet.replace(/^[•\s*-]+/, '').trim();
    }

    const fullStr = (titlePart ? titlePart + ' ' : '') + bodyPart;
    const lines = doc.splitTextToSize(fullStr, 168);
    const itemH = lines.length * 3.8 + 2.0;
    return { titlePart, bodyPart, lines, itemH };
  });

  const totalPositiveTextH = processedBullets.reduce((sum, b) => sum + b.itemH, 0);
  // Altura autoajustable al contenido exacto (sin dejar espacios muertos ni cajas gigantes fijas)
  const dictamenBoxH = Math.max(18.0, totalPositiveTextH + 5.0);

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...COLOR_GRAY_BORDER);
  doc.rect(15, dictamenY + 6.5, 180, dictamenBoxH, 'FD');

  let curDictY = dictamenY + 11.5;
  processedBullets.forEach(item => {
    doc.setFillColor(...COLOR_ORANGE_TITLE);
    doc.circle(18.5, curDictY - 1.0, 0.8, 'F');

    let xOffset = 21.5;
    if (item.titlePart) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(...COLOR_DARK);
      doc.text(item.titlePart, xOffset, curDictY);
      xOffset += doc.getTextWidth(item.titlePart) + 1.0;
    }

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...COLOR_DARK);
    const remainingWidth = 191 - xOffset;

    const restWords = item.bodyPart.split(' ');
    let lineAccum = '';

    while (restWords.length > 0 && doc.getTextWidth(lineAccum + restWords[0] + ' ') < remainingWidth) {
      lineAccum += restWords.shift() + ' ';
    }
    doc.text(lineAccum, xOffset, curDictY);

    if (restWords.length > 0) {
      const remainingText = restWords.join(' ');
      const wrappedLines = doc.splitTextToSize(remainingText, 170);
      curDictY += 3.7;
      doc.text(wrappedLines, 21.5, curDictY);
      curDictY += (wrappedLines.length - 1) * 3.7;
    }

    curDictY += 5.5;
  });

  // 2.5 Sección: Dictamen y Observaciones del Promedio Final (Exclusivo Shihan Roy Gatjens)
  let finalCommentsBoxH = 0;
  const cleanFinalComments = (finalComments || '').trim();
  const finalCommentsSecY = dictamenY + 6.5 + dictamenBoxH + 6.0;

  if (cleanFinalComments) {
    doc.setFillColor(...COLOR_DARK);
    doc.rect(15, finalCommentsSecY, 180, 6.0, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.0);
    doc.setTextColor(255, 255, 255);
    doc.text('DICTAMEN DEL PROMEDIO FINAL — DIRECCIÓN TÉCNICA NACIONAL (SHIHAN ROY GATJENS)', 105, finalCommentsSecY + 4.2, { align: 'center' });

    const royBullets = parsePhaseBullets(cleanFinalComments);
    const measuredRoyH = measurePhaseBulletsHeight(royBullets);
    finalCommentsBoxH = Math.min(65.0, Math.max(16.0, measuredRoyH));

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...COLOR_GRAY_BORDER);
    doc.rect(15, finalCommentsSecY + 6.0, 180, finalCommentsBoxH, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...COLOR_DARK);

    let royTextY = finalCommentsSecY + 10.2;
    const maxRoyY = finalCommentsSecY + 6.0 + finalCommentsBoxH - 2.5;

    for (let i = 0; i < royBullets.length; i++) {
      if (royTextY >= maxRoyY) break;
      const bp = royBullets[i];
      const bpLines = doc.splitTextToSize(`•  ${bp}`, 174);
      if (royTextY + (bpLines.length * 3.4) > maxRoyY + 1) {
        const remaining = Math.floor((maxRoyY - royTextY) / 3.4);
        if (remaining > 0) doc.text(bpLines.slice(0, remaining), 18, royTextY);
        break;
      }
      doc.text(bpLines, 18, royTextY);
      royTextY += bpLines.length * 3.4 + 0.8;
    }
  }

  // 3. Firmas y Examinadores Invitados
  // Se posiciona armónicamente tras Aspectos Positivos o Dictamen del Promedio Final
  const contentBottomY = cleanFinalComments
    ? (finalCommentsSecY + 6.0 + finalCommentsBoxH)
    : (dictamenY + 6.5 + dictamenBoxH);
  const signSecY = Math.max(150.0, contentBottomY + 12.0);

  // Lado Izquierdo: Dirección Técnica Nacional (Firma Oficial Sensei Roy Gatjens)
  const leftSignW = 86;
  doc.setFillColor(...COLOR_GRAY_HEADER);
  doc.rect(15, signSecY, leftSignW, 5.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...COLOR_DARK);
  doc.text('DIRECCIÓN TÉCNICA NACIONAL', 15 + leftSignW / 2, signSecY + 3.8, { align: 'center' });

  doc.setFillColor(255, 255, 255);
  doc.rect(15, signSecY + 5.5, leftSignW, 46, 'FD');

  try {
    doc.addImage(ISKF_ROY_SIGNATURE_BASE64, 'PNG', 32, signSecY + 8, 48, 14);
  } catch (err) {
    console.warn('Error al cargar firma oficial:', err);
  }

  doc.setDrawColor(...COLOR_DARK);
  doc.setLineWidth(0.35);
  doc.line(25, signSecY + 28, 90, signSecY + 28);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...COLOR_DARK);
  doc.text('Sensei Roy Gatjens Barrantes', 15 + leftSignW / 2, signSecY + 33, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.text('Director Técnico ISKF - Costa Rica', 15 + leftSignW / 2, signSecY + 37, { align: 'center' });
  doc.setFontSize(6.8);
  doc.setTextColor(...COLOR_MUTED);
  doc.text('Cinturón Negro 6° Dan ISKF', 15 + leftSignW / 2, signSecY + 41, { align: 'center' });

  // Lado Derecho: Examinadores Invitados (ÚNICAMENTE los nombres de los Senseis)
  const rightSignX = 106;
  const rightSignW = 89;

  doc.setFillColor(...COLOR_GRAY_HEADER);
  doc.setDrawColor(...COLOR_GRAY_BORDER);
  doc.rect(rightSignX, signSecY, rightSignW, 5.5, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...COLOR_DARK);
  doc.text('Examinadores Invitados', rightSignX + rightSignW / 2, signSecY + 3.8, { align: 'center' });

  doc.setFillColor(255, 255, 255);
  doc.rect(rightSignX, signSecY + 5.5, rightSignW, 46, 'FD');

  const finalEvaluators = Array.isArray(evaluators) && evaluators.length > 0
    ? evaluators
    : [
      { name: 'Sensei Roy Gatjens' },
      { name: 'Sensei Andrea Maroto' }
    ];

  let evalTextY = signSecY + 12.0;
  finalEvaluators.slice(0, 5).forEach((ev) => {
    const rawName = ev.name || ev.evaluatorName || 'Sensei Evaluador';
    const cleanName = rawName.replace(/^sensei\s+/i, '');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(...COLOR_DARK);
    doc.text(`Sensei: ${cleanName}`, rightSignX + 6, evalTextY);

    evalTextY += 7.2;
  });

  // 4. Pie de Página Institucional (Hoja 2)
  try {
    doc.addImage(ISKF_CERT_EMBLEM_BASE64, 'PNG', 93, 241, 24, 11.8);
  } catch (err) {
    console.warn('Error al cargar emblema inferior:', err);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...COLOR_ORANGE_FOOTER);
  doc.text('Asociación Internacional Shotokan Karate Do Familia — Costa Rica', 105, 257.5, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.text('Tel: 8395-0741  /  e-mail: iskfcostarica@hotmail.com  /  web: www.iskf-cr.com', 105, 261.5, { align: 'center' });

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(6.2);
  doc.setTextColor(...COLOR_MUTED);
  doc.text('Documento oficial emitido por el Sistema de Evaluaciones Técnicas ISKF Costa Rica  •  Página 2 de 2', 105, 266.5, { align: 'center' });

  // Guardar o retornar documento en memoria (para descarga masiva en ZIP)
  const cleanFileName = String(studentName)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .substring(0, 40) || 'Estudiante';
  const fileName = `Boleta_Examen_ISKF_${cleanFileName}.pdf`;

  if (returnBlob) {
    const arrayBuffer = doc.output('arraybuffer');
    return {
      doc,
      fileName,
      data: new Uint8Array(arrayBuffer),
      blob: new Blob([arrayBuffer], { type: 'application/pdf' })
    };
  }

  if (typeof window !== 'undefined') {
    doc.save(fileName);
  } else {
    try {
      const fs = await import('fs');
      fs.writeFileSync(`scratch/${fileName}`, Buffer.from(doc.output('arraybuffer')));
    } catch {
      doc.save(fileName);
    }
  }

  return doc;
}

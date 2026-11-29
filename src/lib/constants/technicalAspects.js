/**
 * Criterios Oficiales y Rúbrica Técnica ISKF Costa Rica
 * 1. Kihon (4 Pilares Biomecánicos: Piernas, Tronco, Brazos, Estado Físico y Mental)
 * 2. Kata (10 Criterios Oficiales WKF de la Federación Mundial de Karate)
 * 3. Kumite (Criterios Técnicos Oficiales de Combate Tradicional ISKF)
 */

export const DEFAULT_KATA_WKF_POINTS = [
  { text: 'Dachis (Posiciones y bases correctas)', isEvaluable: true, appliesTo: [] },
  { text: 'Técnicas (Ejecución técnica y precisión de trayectoria)', isEvaluable: true, appliesTo: [] },
  { text: 'Transiciones (Desplazamientos y fluidez entre técnicas)', isEvaluable: true, appliesTo: [] },
  { text: 'Timing y sincronización (Ritmo, pausas y coordinación temporal)', isEvaluable: true, appliesTo: [] },
  { text: 'Respiración correcta (Inhalación, exhalación y sonoridad adecuada)', isEvaluable: true, appliesTo: [] },
  { text: 'Concentración (Kime) (Foco de energía, tensión muscular y espíritu)', isEvaluable: true, appliesTo: [] },
  { text: 'Conformidad (Fidelidad a la línea del estilo Shotokan y secuencia oficial)', isEvaluable: true, appliesTo: [] },
  { text: 'Fuerza (Potencia biomecánica)', isEvaluable: true, appliesTo: [] },
  { text: 'Velocidad (Rapidez y aceleración)', isEvaluable: true, appliesTo: [] },
  { text: 'Equilibrio (Estabilidad del centro de gravedad en paradas y giros)', isEvaluable: true, appliesTo: [] }
];

export const DEFAULT_KUMITE_POINTS = [
  { text: 'Distancia (Maai) (Mantenimiento de la distancia adecuada)', isEvaluable: true, appliesTo: [] },
  { text: 'Guardia y postura (Kamae) (Estabilidad, postura y guardia activa)', isEvaluable: true, appliesTo: [] },
  { text: 'Timing y anticipación (Deai) (Tiempo de reacción, iniciativa y oportunidad)', isEvaluable: true, appliesTo: [] },
  { text: 'Control de contacto (Control marcial estricto sin impacto lesivo)', isEvaluable: true, appliesTo: [] },
  { text: 'Precisión y foco del ataque (Definición clara del objetivo y trayectoria)', isEvaluable: true, appliesTo: [] },
  { text: 'Bloqueo y contraataque (Defensa oportuna y respuesta técnica efectiva)', isEvaluable: true, appliesTo: [] },
  { text: 'Kime y Kiai (Foco de potencia y grito marcial sincronizado)', isEvaluable: true, appliesTo: [] },
  { text: 'Zanshin (Alerta y actitud marcial antes y después del intercambio)', isEvaluable: true, appliesTo: [] }
];

export const DEFAULT_TECHNICAL_ASPECTS = [
  {
    id: 'aspect-piernas',
    category: 'piernas',
    categoryLabel: 'Aspectos Técnicos y Rúbrica Oficial (Kihon)',
    title: 'PIERNAS',
    subtitle: 'Posiciones, desplazamientos, balance y técnica de pateo',
    points: [
      { text: 'Demuestra y ejecuta bien las posiciones básicas', isEvaluable: true, appliesTo: [] },
      { text: 'Distribuye el peso y coloca los pies correctamente según la posición', isEvaluable: true, appliesTo: [] },
      { text: 'Evita mover los pies innecesariamente al desplazarse', isEvaluable: true, appliesTo: [] },
      { text: 'Mantiene balance y equilibrio; se desplaza con rapidez adecuada', isEvaluable: true, appliesTo: [] },
      { text: 'Aplica la técnica de pateo (preparación y ejecución) con extensión y contracción', isEvaluable: true, appliesTo: [] },
      { text: 'Coloca bien el pie base y el pie de impacto', isEvaluable: true, appliesTo: [] }
    ],
    order: 1
  },
  {
    id: 'aspect-tronco',
    category: 'tronco',
    categoryLabel: 'Aspectos Técnicos y Rúbrica Oficial (Kihon)',
    title: 'TRONCO',
    subtitle: 'Caderas, postura erguida y enfoque visual',
    points: [
      { text: 'Mueve las caderas según la técnica y las mantiene al mismo nivel', isEvaluable: true, appliesTo: [] },
      { text: 'Mantiene la postura erguida', isEvaluable: true, appliesTo: [] },
      { text: 'Sostiene la mirada y dirige la cabeza hacia el objetivo (real o imaginario)', isEvaluable: true, appliesTo: [] }
    ],
    order: 2
  },
  {
    id: 'aspect-brazos',
    category: 'brazos',
    categoryLabel: 'Aspectos Técnicos y Rúbrica Oficial (Kihon)',
    title: 'BRAZOS',
    subtitle: 'Dirección, preparación, hombros/muñecas y tensión/relajación',
    points: [
      { text: 'Define dirección y nivel de la técnica', isEvaluable: true, appliesTo: [] },
      { text: 'Realiza correctamente la preparación y la acción', isEvaluable: true, appliesTo: [] },
      { text: 'Mantiene hombros y muñecas en posición adecuada', isEvaluable: true, appliesTo: [] },
      { text: 'Demuestra tensión y relajación correctas', isEvaluable: true, appliesTo: [] }
    ],
    order: 3
  },
  {
    id: 'aspect-estado-fisico-mental',
    category: 'estado_fisico_mental',
    categoryLabel: 'Aspectos Técnicos y Rúbrica Oficial (Kihon)',
    title: 'ESTADO FÍSICO Y MENTAL',
    subtitle: 'Fuerza, reacción, carácter marcial, Kime, Kiai y control',
    points: [
      { text: 'Fuerza, rapidez de reacción, potencia, agilidad y equilibrio', isEvaluable: true, appliesTo: [] },
      { text: 'Carácter marcial, concentración, kime, kiai y control', isEvaluable: true, appliesTo: [] }
    ],
    order: 4
  },
  {
    id: 'aspect-kata',
    category: 'kata',
    categoryLabel: 'Reglamentación Oficial WKF',
    title: 'KATA (10 Criterios Oficiales WKF)',
    subtitle: 'Dachis, Técnicas, Transiciones, Timing, Respiración, Kime, Conformidad, Fuerza, Velocidad, Equilibrio',
    points: DEFAULT_KATA_WKF_POINTS,
    order: 5
  },
  {
    id: 'aspect-kumite',
    category: 'kumite',
    categoryLabel: 'Criterios de Evaluación Oficial',
    title: 'KUMITE (Criterios Técnicos Oficiales)',
    subtitle: 'Distancia (Maai), guardia, timing, control, precisión, contraataque, kime y zanshin',
    points: DEFAULT_KUMITE_POINTS,
    order: 6
  }
];

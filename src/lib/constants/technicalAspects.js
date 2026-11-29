export const DEFAULT_TECHNICAL_ASPECTS = [
  {
    id: 'aspect-piernas',
    category: 'piernas',
    categoryLabel: 'Aspectos Técnicos y Rúbrica Oficial',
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
    categoryLabel: 'Aspectos Técnicos y Rúbrica Oficial',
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
    categoryLabel: 'Aspectos Técnicos y Rúbrica Oficial',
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
    categoryLabel: 'Aspectos Técnicos y Rúbrica Oficial',
    title: 'ESTADO FÍSICO Y MENTAL',
    subtitle: 'Fuerza, reacción, carácter marcial, Kime, Kiai y control',
    points: [
      { text: 'Fuerza, rapidez de reacción, potencia, agilidad y equilibrio', isEvaluable: true, appliesTo: [] },
      { text: 'Carácter marcial, concentración, kime, kiai y control', isEvaluable: true, appliesTo: [] }
    ],
    order: 4
  }
];

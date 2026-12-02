"use server";

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import mongoose from 'mongoose';
import dbConnect from '../mongodb';
import WrittenExam from '../../models/WrittenExam';
import Dojo from '../../models/Dojo';
import ExaminationSession from '../../models/ExaminationSession';
import ExamSubmission from '../../models/ExamSubmission';
import ExamDeviceLock from '../../models/ExamDeviceLock';

// Seed data inicial con los 3 exámenes requeridos por el usuario
const DEFAULT_EXAMS_SEED = [
  {
    name: "Examen de 4 a 3 Kyu",
    code: "KYU-4-3",
    targetRanks: "4 a 3 Kyu",
    description: "I Examen Oficial de 4° Kyu a 3er Kyu: Terminología, Complete, Posiciones (Dachi) y Desarrollo.",
    order: 1,
    questions: [
      // --- SECCION 1: ASOCIE TERMINOLOGIA (Selección Única) ---
      {
        id: "q-pdf-1",
        type: "single_choice",
        text: "¿Cuál es el significado del término SHIHAN?",
        options: ["Maestro de un rango superior", "De menor antigüedad", "Ponerse en fila", "Ponerse de pie"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-2",
        type: "single_choice",
        text: "¿Cuál es el significado del término KOHAI?",
        options: ["De menor antigüedad", "Maestro superior", "De mayor antigüedad", "Instructor"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-3",
        type: "single_choice",
        text: "¿Qué significa la orden SEIRETSU?",
        options: ["Ponerse en fila", "Detenerse", "Ponerse de pie", "Sentarse"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-4",
        type: "single_choice",
        text: "¿Qué significa la orden KIRITSU?",
        options: ["Ponerse de pie", "Ponerse en fila", "Detenerse", "Saludo"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-5",
        type: "single_choice",
        text: "¿Qué significa la orden YAME?",
        options: ["Detenerse", "Empezar", "Continuar", "Ponerse de pie"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-6",
        type: "single_choice",
        text: "¿Cuál es el significado del término TE?",
        options: ["Mano", "Pie", "Vacío", "Derecha"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-7",
        type: "single_choice",
        text: "¿Qué significa el término MIGI?",
        options: ["Derecha", "Izquierda", "Adelante", "Forma"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-8",
        type: "single_choice",
        text: "¿Cuál es el significado del término REI?",
        options: ["Saludo", "Mano", "Vacío", "Forma"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-9",
        type: "single_choice",
        text: "¿Cuál es el significado del término KATA?",
        options: ["Forma", "Combate", "Saludo", "Mano"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-10",
        type: "single_choice",
        text: "¿Cuál es el significado del término KARA?",
        options: ["Vacío", "Mano", "Derecha", "Forma"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-11",
        type: "single_choice",
        text: "¿Cuál es el significado del término SHOTOKAN?",
        options: ["Escuela de Shoto", "Lugar de la vía", "Fundamento básico", "Meditación"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-12",
        type: "single_choice",
        text: "¿Cuál es el significado del término DOJO?",
        options: ["Lugar de la vía", "Escuela de Shoto", "Fundamento básico", "Cinturón"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-13",
        type: "single_choice",
        text: "¿Cuál es el significado del término KIHON?",
        options: ["Fundamento básico", "Lugar de la vía", "Escuela de Shoto", "Meditación"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-14",
        type: "single_choice",
        text: "¿Qué significa la orden SEIZA?",
        options: ["Sentarse con la espalda erguida", "Ponerse de pie", "Ponerse en fila", "Detenerse"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-15",
        type: "single_choice",
        text: "¿Cuál es el significado del término MOKUSO?",
        options: ["Meditación", "Sentarse erguido", "Saludo", "Lugar de la vía"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-16",
        type: "single_choice",
        text: "¿Cuál es el significado del concepto DO?",
        options: ["Camino o vía", "Cinturón", "Instructor", "Palabra"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-17",
        type: "single_choice",
        text: "¿Cómo se define tradicionalmente la palabra OSS?",
        options: ["Palabra de palabras", "Instructor", "Cinturón", "De mayor antigüedad"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-18",
        type: "single_choice",
        text: "¿Cuál es el significado del término SENSEI?",
        options: ["Instructor", "De mayor antigüedad", "Cinturón", "Camino o vía"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-19",
        type: "single_choice",
        text: "¿Cuál es el significado del término OBI?",
        options: ["Cinturón", "Instructor", "Uniforme", "Camino o vía"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-20",
        type: "single_choice",
        text: "¿Cuál es el significado del término SEMPAI?",
        options: ["De mayor antigüedad", "Instructor", "De menor antigüedad", "Cinturón"],
        correctOptionIndex: 0
      },
      // --- SECCION 2: COMPLETE (Respuesta Corta) ---
      {
        id: "q-pdf-21",
        type: "short_answer",
        text: "Escriba el significado de: KARATE DO",
        expectedNotes: "Camino de la mano vacía."
      },
      {
        id: "q-pdf-22",
        type: "short_answer",
        text: "Escriba el significado de: BASSAI DAI",
        expectedNotes: "Romper o atravesar la fortaleza (versión mayor)."
      },
      {
        id: "q-pdf-23",
        type: "short_answer",
        text: "Escriba el significado de: KANKU DAI",
        expectedNotes: "Mirar al cielo / contemplar el cielo (versión mayor)."
      },
      {
        id: "q-pdf-24",
        type: "short_answer",
        text: "Escriba una oración del DOJO KUN",
        expectedNotes: "Hitotsu, jinkaku kansei ni tsutomuru koto (o en español: Buscar la perfección del carácter, ser leal, esforzarse, respetar, refrenar la violencia)."
      },
      {
        id: "q-pdf-25",
        type: "short_answer",
        text: "¿Cuántas katas oficiales tiene el estilo Shotokan?",
        expectedNotes: "26 katas oficiales."
      },
      {
        id: "q-pdf-26",
        type: "short_answer",
        text: "Escriba el nombre del padre / fundador del estilo Shotokan",
        expectedNotes: "Gichin Funakoshi."
      },
      {
        id: "q-pdf-27",
        type: "short_answer",
        text: "Escriba el origen del Karate Do Shotokan",
        expectedNotes: "Okinawa, Japón."
      },
      {
        id: "q-pdf-28",
        type: "short_answer",
        text: "Escriba el significado de JIYU IPPON KUMITE",
        expectedNotes: "Combate semi-libre a una técnica / un paso."
      },
      {
        id: "q-pdf-29",
        type: "short_answer",
        text: "Mencione un área en las que se divide el KIHON",
        expectedNotes: "Kihon Ido (desplazamientos), Kihon Waza (técnicas estáticas)."
      },
      {
        id: "q-pdf-30",
        type: "short_answer",
        text: "Escriba el nombre en japonés del uniforme de Karate Do",
        expectedNotes: "Karategi (o Gi / Dogi)."
      },
      // --- SECCION 3: POSICIONES (DACHI) (Selección Única) ---
      {
        id: "q-pdf-31",
        type: "single_choice",
        text: "¿Cuál es la posición de pies juntos completamente pegados (talones y puntas unidos)?",
        options: ["HEISOKU DACHI", "MUSUBI DACHI", "KIBA DACHI", "ZENKUTSU DACHI", "YOI DACHI", "KOKUTSU DACHI"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-32",
        type: "single_choice",
        text: "¿Cuál es la posición de jinete con pies paralelos y peso distribuido al 50/50?",
        options: ["KIBA DACHI", "ZENKUTSU DACHI", "KOKUTSU DACHI", "MUSUBI DACHI", "YOI DACHI", "HEISOKU DACHI"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-33",
        type: "single_choice",
        text: "¿Cuál es la posición con la pierna delantera flexionada y pierna trasera estirada (60% peso adelante, 40% atrás)?",
        options: ["ZENKUTSU DACHI", "KOKUTSU DACHI", "KIBA DACHI", "YOI DACHI", "MUSUBI DACHI", "HEISOKU DACHI"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-34",
        type: "single_choice",
        text: "¿Cuál es la posición de saludo formal en posición erguida con talones juntos y puntas abiertas a 45 grados?",
        options: ["MUSUBI DACHI", "HEISOKU DACHI", "YOI DACHI", "KIBA DACHI", "ZENKUTSU DACHI", "KOKUTSU DACHI"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-35",
        type: "single_choice",
        text: "¿Cuál es la posición defensiva atrasada con 70% del peso en la pierna trasera y 30% en la delantera?",
        options: ["KOKUTSU DACHI", "ZENKUTSU DACHI", "KIBA DACHI", "YOI DACHI", "MUSUBI DACHI", "HEISOKU DACHI"],
        correctOptionIndex: 0
      },
      {
        id: "q-pdf-36",
        type: "single_choice",
        text: "¿Cuál es la posición natural de preparado / listo (Hachiji Dachi) con pies separados al ancho de hombros?",
        options: ["YOI DACHI", "MUSUBI DACHI", "HEISOKU DACHI", "KOKUTSU DACHI", "ZENKUTSU DACHI", "KIBA DACHI"],
        correctOptionIndex: 0
      },
      // --- SECCION 4: DESARROLLO (Respuesta Larga) ---
      {
        id: "q-pdf-37",
        type: "long_answer",
        text: "¿Personalmente en qué le ha beneficiado el Karate Do en su vida diaria, salud y formación de carácter?",
        expectedNotes: "Respuesta reflexiva personal sobre disciplina, respeto, control emocional, salud física y perseverancia."
      },
      {
        id: "q-pdf-38",
        type: "long_answer",
        text: "¿Cite un concepto del Niju Kun y relaciónelo con el vivir diario?",
        expectedNotes: "Citar cualquiera de los 20 preceptos de Funakoshi y su aplicación práctica fuera del dojo."
      }
    ]
  },
  {
    name: "Examen de 3 a 2 Kyu",
    code: "KYU-3-2",
    targetRanks: "3 a 2 Kyu",
    description: "I Examen Oficial de 3° Kyu a 2° Kyu: Terminología, Complete, Posiciones y Desarrollo.",
    order: 2,
    questions: [
      // --- SECCION 1: ASOCIE TERMINOLOGIA (4 preguntas de matriz, 5 puntos c/u) ---
      {
        id: "q-32-match-1",
        type: "matching",
        text: "Asocie la terminología",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: ["BUNKAI", "BUDOKA", "ENBUSEN", "DAI", "SEIKEN"],
        topTerms: ["DESGLOSE DE KATA", "PUÑO", "GRANDE", "REPRESENTACION LINEAL DEL KATA", "PRACTICANTE DE ARTES MARCIALES"],
        correctMatches: [
          { leftIndex: 0, rightIndex: 0 },
          { leftIndex: 1, rightIndex: 4 },
          { leftIndex: 2, rightIndex: 3 },
          { leftIndex: 3, rightIndex: 2 },
          { leftIndex: 4, rightIndex: 1 }
        ],
        expectedNotes: "",
        points: 5
      },
      {
        id: "q-32-match-2",
        type: "matching",
        text: "Asocie la terminología",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: ["SHOMEN NI REI", "KIAI", "HONBU DOJO", "SHOTO", "OTAGAI NI REI"],
        topTerms: ["DOJO CENTRAL", "PINOS ONDULANTES", "SALUDO AL FRENTE", "ESPIRITU Y ARMONIA", "SALUDO ENTRE NOSOTROS"],
        correctMatches: [
          { leftIndex: 0, rightIndex: 2 },
          { leftIndex: 1, rightIndex: 3 },
          { leftIndex: 2, rightIndex: 0 },
          { leftIndex: 3, rightIndex: 1 },
          { leftIndex: 4, rightIndex: 4 }
        ],
        expectedNotes: "",
        points: 5
      },
      {
        id: "q-32-match-3",
        type: "matching",
        text: "Asocie la terminología",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: ["WAZA", "KUN", "HIDARI", "BO", "NAORE"],
        topTerms: ["IZQUIERDA", "RECUPERESE", "TECNICA", "PALO", "LEMA"],
        correctMatches: [
          { leftIndex: 0, rightIndex: 2 },
          { leftIndex: 1, rightIndex: 4 },
          { leftIndex: 2, rightIndex: 0 },
          { leftIndex: 3, rightIndex: 3 },
          { leftIndex: 4, rightIndex: 1 }
        ],
        expectedNotes: "",
        points: 5
      },
      {
        id: "q-32-match-4",
        type: "matching",
        text: "Asocie la terminología",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: ["KAMAE", "HAJIME", "SEIRETSU", "KUMITE", "KYU"],
        topTerms: ["PONERSE EN FILA", "RANGO DE CINTURON", "EMPEZAR", "ENCUENTRO DE MANOS", "POSICION DE COMBATE"],
        correctMatches: [
          { leftIndex: 0, rightIndex: 4 },
          { leftIndex: 1, rightIndex: 2 },
          { leftIndex: 2, rightIndex: 0 },
          { leftIndex: 3, rightIndex: 3 },
          { leftIndex: 4, rightIndex: 1 }
        ],
        expectedNotes: "",
        points: 5
      },

      // --- SECCION 2: COMPLETE (10 preguntas, 1 punto c/u) ---
      {
        id: "q-32-complete-1",
        type: "short_answer",
        text: "SIGNIFICADO DE SHOTOKAN:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "La casa o escuela de Shoto (Shoto: pinos ondulantes; Kan: casa o escuela).",
        points: 1
      },
      {
        id: "q-32-complete-2",
        type: "short_answer",
        text: "SIGNIFICADO DE ENPI:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Vuelo de la golondrina (o codo / técnica de golpe de codo).",
        points: 1
      },
      {
        id: "q-32-complete-3",
        type: "short_answer",
        text: "SIGNIFICADO DE TEKKI NIDAN:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Jinete de hierro nivel 2 (segundo nivel del kata Tekki).",
        points: 1
      },
      {
        id: "q-32-complete-4",
        type: "short_answer",
        text: "SIMILITUD DE LAS KATAS HEIAN:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Inician todas con una técnica de defensa (bloqueo), buscan cultivar la mente en paz / calma, y contienen los fundamentos básicos de Shotokan.",
        points: 1
      },
      {
        id: "q-32-complete-5",
        type: "short_answer",
        text: "SIGLAS DEL REGLAMENTO UTILIZADO INTERNACIONALMENTE PARA CAMPEONATOS DE KARATE DO:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "WKF (World Karate Federation) o ISKF (International Shotokan Karate Federation).",
        points: 1
      },
      {
        id: "q-32-complete-6",
        type: "short_answer",
        text: "NOMBRE DEL JEFE INSTRUCTOR DE ISKF:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Sensei Hiroyoshi Okazaki (Jefe Instructor y Presidente Internacional de ISKF) o Teruyuki Okazaki (fundador).",
        points: 1
      },
      {
        id: "q-32-complete-7",
        type: "short_answer",
        text: "ORIGEN DE LAS ARTES MARCIALES:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "India y China (Templo Shaolin y Bodhidharma / Daruma Taishi), con posterior evolución en Okinawa y Japón.",
        points: 1
      },
      {
        id: "q-32-complete-8",
        type: "short_answer",
        text: "SIGNIFICADO DE JIYU IPPON KUMITE:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Combate semi-libre a una técnica / un paso determinado.",
        points: 1
      },
      {
        id: "q-32-complete-9",
        type: "short_answer",
        text: "SIGNIFICADO DE YAKUSOKU:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Promesa, compromiso o acuerdo (entrenamiento o combate predeterminado / acordado).",
        points: 1
      },
      {
        id: "q-32-complete-10",
        type: "short_answer",
        text: "UN ESTILO PRINCIPAL DEL KARATE DO:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Shotokan (también Goju-Ryu, Shito-Ryu, Wado-Ryu).",
        points: 1
      },

      // --- SECCION 3: SELECCIONE POSICIONES CORRECTAMENTE (6 preguntas, 1 punto c/u) ---
      {
        id: "q-32-pos-1",
        type: "single_choice",
        text: "Cuál es la posición que se muestra en la imagen?",
        imageUrl: "/images/exams/3-2/question_obj19.png",
        options: ["MANJI UKE", "MOROTE UKE", "GYAKU ZUKI", "OI ZUKI", "YAMA ZUKI", "MAWASHI GERI"],
        correctOptionIndex: 3, // OI ZUKI
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "",
        points: 1
      },
      {
        id: "q-32-pos-2",
        type: "single_choice",
        text: "Cuál es la posición que se muestra en la imagen?",
        imageUrl: "/images/exams/3-2/question_obj24.png",
        options: ["MANJI UKE", "MOROTE UKE", "GYAKU ZUKI", "OI ZUKI", "YAMA ZUKI", "MAWASHI GERI"],
        correctOptionIndex: 0, // MANJI UKE
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "",
        points: 1
      },
      {
        id: "q-32-pos-3",
        type: "single_choice",
        text: "Cuál es la posición que se muestra en la imagen?",
        imageUrl: "/images/exams/3-2/question_obj26.jpg",
        options: ["MANJI UKE", "MOROTE UKE", "GYAKU ZUKI", "OI ZUKI", "YAMA ZUKI", "MAWASHI GERI"],
        correctOptionIndex: 4, // YAMA ZUKI
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "",
        points: 1
      },
      {
        id: "q-32-pos-4",
        type: "single_choice",
        text: "Cuál es la posición que se muestra en la imagen?",
        imageUrl: "/images/exams/3-2/question_obj29.png",
        options: ["MANJI UKE", "MOROTE UKE", "GYAKU ZUKI", "OI ZUKI", "YAMA ZUKI", "MAWASHI GERI"],
        correctOptionIndex: 5, // MAWASHI GERI
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "",
        points: 1
      },
      {
        id: "q-32-pos-5",
        type: "single_choice",
        text: "Cuál es la posición que se muestra en la imagen?",
        imageUrl: "/images/exams/3-2/question_obj30.jpg",
        options: ["MANJI UKE", "MOROTE UKE", "GYAKU ZUKI", "OI ZUKI", "YAMA ZUKI", "MAWASHI GERI"],
        correctOptionIndex: 2, // GYAKU ZUKI
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "",
        points: 1
      },
      {
        id: "q-32-pos-6",
        type: "single_choice",
        text: "Cuál es la posición que se muestra en la imagen?",
        imageUrl: "/images/exams/3-2/question_obj33.png",
        options: ["MANJI UKE", "MOROTE UKE", "GYAKU ZUKI", "OI ZUKI", "YAMA ZUKI", "MAWASHI GERI"],
        correctOptionIndex: 1, // MOROTE UKE
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "",
        points: 1
      },

      // --- SECCION 4: DESARROLLO (2 preguntas, 2 puntos c/u) ---
      {
        id: "q-32-des-1",
        type: "long_answer",
        text: "KIME WAZA, EXPLIQUE EN QUE CONSISTE Y ENUMERE DOS CRITERIOS QUE SE UTILIZAN PARA CALIFICARLO.",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Kime waza es la técnica decisiva o de remate (concentración de energía y foco absoluto en el punto de impacto). Criterios de calificación: 1) Foco y penetración controlada en la zona objetivo, 2) Tensión y relajación muscular instantánea (explosión y descontracción rápida), 3) Estabilidad de postura y Zanshin (alerta mental posterior), 4) Distancia (Maai) y sincronización con la respiración.",
        points: 2
      },
      {
        id: "q-32-des-2",
        type: "long_answer",
        text: "DICEN LOS GRANDES MAESTROS QUE EL KARATE DO ES UN ESTILO DE VIDA, ¿CIERTO O FALSO? Y ¿PORQUE?",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Cierto. Porque el Karate Do trasciende las técnicas físicas en el dojo; es una disciplina formativa permanente que forja el carácter, el respeto, la humildad, la constancia y el autocontrol para aplicarlos diariamente en la familia, los estudios, el trabajo y la sociedad.",
        points: 2
      }
    ]
  },
  {
    name: "Examen de 2 a 1 Kyu",
    code: "KYU-2-1",
    targetRanks: "2 a 1 Kyu",
    description: "I Examen Oficial de 2° Kyu a 1er Kyu: Terminología, Complete, Asocie Katas, Asocie WKF y Desarrollo.",
    order: 3,
    questions: [
      // --- SECCION 1: ASOCIE TERMINOLOGIA (Matching - 4 preguntas, 5 puntos cada una) ---
      {
        id: "q-21-match-1",
        type: "matching",
        text: "Asocie la terminología",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [
          "BUSHIDO",
          "SHITEI KATA",
          "KARATE DO",
          "TOKUI KATA",
          "MAKIWARA"
        ],
        topTerms: [
          "CAMINO DE LA MANO VACIA",
          "KATA OBLIGATORIA",
          "KATA FAVORITA",
          "EL CAMINO DEL GUERRERO",
          "TABLA PARA DAR PUÑETASOS"
        ],
        correctMatches: [
          { leftIndex: 0, rightIndex: 3 },
          { leftIndex: 1, rightIndex: 1 },
          { leftIndex: 2, rightIndex: 0 },
          { leftIndex: 3, rightIndex: 2 },
          { leftIndex: 4, rightIndex: 4 }
        ],
        expectedNotes: "",
        points: 5
      },
      {
        id: "q-21-match-2",
        type: "matching",
        text: "Asocie la terminología",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [
          "ZAZEN",
          "IPPON KEN",
          "IKKEN HISSATSU",
          "SEPPUKU",
          "ZEN"
        ],
        topTerms: [
          "ESTADO DE CONCENTRACION",
          "MATAR EN UN SOLO GOLPE",
          "ZEN SENTADO",
          "PUÑO DE UN NUDILLO",
          "CORTAR EL HARA"
        ],
        correctMatches: [
          { leftIndex: 0, rightIndex: 2 },
          { leftIndex: 1, rightIndex: 3 },
          { leftIndex: 2, rightIndex: 1 },
          { leftIndex: 3, rightIndex: 4 },
          { leftIndex: 4, rightIndex: 0 }
        ],
        expectedNotes: "",
        points: 5
      },
      {
        id: "q-21-match-3",
        type: "matching",
        text: "Asocie la terminología",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [
          "MAWATTE",
          "KURO OBI",
          "NEKO",
          "HITOSU",
          "DAN"
        ],
        topTerms: [
          "RANGO DE CINTURON NEGRO",
          "PRIMERO",
          "VUELTA",
          "GATO",
          "CINTA NEGRA"
        ],
        correctMatches: [
          { leftIndex: 0, rightIndex: 2 },
          { leftIndex: 1, rightIndex: 4 },
          { leftIndex: 2, rightIndex: 3 },
          { leftIndex: 3, rightIndex: 1 },
          { leftIndex: 4, rightIndex: 0 }
        ],
        expectedNotes: "",
        points: 5
      },
      {
        id: "q-21-match-4",
        type: "matching",
        text: "Asocie la terminología",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [
          "GASSHUKO",
          "SAMURAI",
          "TETTSUI",
          "KIME WAZA",
          "ZANSHIN"
        ],
        topTerms: [
          "CLASE MILITAR DEL JAPON FEUDAL",
          "ALOJARSE JUNTOS",
          "MARTILLO DE HIERRO",
          "TECNICA DECISIVA",
          "EL ESPIRITU QUE PERDURA"
        ],
        correctMatches: [
          { leftIndex: 0, rightIndex: 1 },
          { leftIndex: 1, rightIndex: 0 },
          { leftIndex: 2, rightIndex: 2 },
          { leftIndex: 3, rightIndex: 3 },
          { leftIndex: 4, rightIndex: 4 }
        ],
        expectedNotes: "",
        points: 5
      },

      // --- SECCION 2: COMPLETE (7 preguntas) ---
      {
        id: "q-21-complete-1",
        type: "short_answer",
        text: "SIGNIFICADO DE KARATE DO SHOTOKAN:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Camino de la mano vacía de la escuela de Shoto (Shoto: pinos ondulantes, seudónimo de Gichin Funakoshi; Kan: casa o escuela).",
        points: 1
      },
      {
        id: "q-21-complete-2",
        type: "short_answer",
        text: "SIGNIFICADO DE HANGETSU:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Media luna (nombre del kata y de la postura Hangetsu Dachi).",
        points: 1
      },
      {
        id: "q-21-complete-3",
        type: "short_answer",
        text: "SIGNIFICADO DE JION:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Amor y bondad / Piedad del templo Jion (kata originario de los templos budistas).",
        points: 1
      },
      {
        id: "q-21-complete-4",
        type: "short_answer",
        text: "NOMBRE DEL JEFE INSTRUCTOR DE ISKF:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Sensei Hiroyoshi Okazaki (Jefe Instructor y Presidente Internacional de ISKF) o Teruyuki Okazaki (fundador).",
        points: 1
      },
      {
        id: "q-21-complete-5",
        type: "short_answer",
        text: "SIGNIFICADO DE JIYU KUMITE:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Combate libre.",
        points: 1
      },
      {
        id: "q-21-complete-6",
        type: "short_answer",
        text: "SIGNIFICADO DE CHAKUGAN:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Punto de vista, contacto visual o dirección de la mirada hacia el adversario.",
        points: 1
      },
      {
        id: "q-21-complete-7",
        type: "short_answer",
        text: "4 ESTILOS OFICIALES DE KARATE DO:",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "1) Shotokan, 2) Goju-Ryu, 3) Shito-Ryu, 4) Wado-Ryu.",
        points: 4
      },

      // --- SECCION 3: ASOCIE KATAS (6 preguntas con imágenes) ---
      {
        id: "q-21-kata-1",
        type: "single_choice",
        text: "En cuál Kata se encuentra la posición que se muestra en la imagen?",
        imageUrl: "/images/exams/2-1/q13_obj19.png",
        options: ["HANGETSU", "JION", "KANKU DAI", "TEKKI NIDAN", "ENPI", "BASSAI DAI"],
        correctOptionIndex: 0, // HANGETSU
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "",
        points: 1
      },
      {
        id: "q-21-kata-2",
        type: "single_choice",
        text: "En cuál Kata se encuentra la posición que se muestra en la imagen?",
        imageUrl: "/images/exams/2-1/q14_obj24.png",
        options: ["ENPI", "HANGETSU", "BASSAI DAI", "JION", "KANKU DAI", "TEKKI NIDAN"],
        correctOptionIndex: 3, // JION
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "",
        points: 1
      },
      {
        id: "q-21-kata-3",
        type: "single_choice",
        text: "En cuál Kata se encuentra la posición que se muestra en la imagen?",
        imageUrl: "/images/exams/2-1/q15_obj25.jpg",
        options: ["JION", "ENPI", "HANGETSU", "BASSAI DAI", "KANKU DAI", "TEKKI NIDAN"],
        correctOptionIndex: 3, // BASSAI DAI
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "",
        points: 1
      },
      {
        id: "q-21-kata-4",
        type: "single_choice",
        text: "En cuál Kata se encuentra la posición que se muestra en la imagen?",
        imageUrl: "/images/exams/2-1/q16_obj28.png",
        options: ["JION", "KANKU DAI", "ENPI", "BASSAI DAI", "TEKKI NIDAN", "HANGETSU"],
        correctOptionIndex: 4, // TEKKI NIDAN
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "",
        points: 1
      },
      {
        id: "q-21-kata-5",
        type: "single_choice",
        text: "En cuál Kata se encuentra la posición que se muestra en la imagen?",
        imageUrl: "/images/exams/2-1/q17_obj30.png",
        options: ["BASSAI DAI", "JION", "TEKKI NIDAN", "HANGETSU", "ENPI", "KANKU DAI"],
        correctOptionIndex: 5, // KANKU DAI
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "",
        points: 1
      },
      {
        id: "q-21-kata-6",
        type: "single_choice",
        text: "En cuál Kata se encuentra la posición que se muestra en la imagen?",
        imageUrl: "/images/exams/2-1/q18_obj34.png",
        options: ["KANKU DAI", "TEKKI NIDAN", "JION", "HANGETSU", "BASSAI DAI", "ENPI"],
        correctOptionIndex: 5, // ENPI
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "",
        points: 1
      },

      // --- SECCION 4: ASOCIE WKF (2 preguntas de matriz) ---
      {
        id: "q-21-wkf-1",
        type: "matching",
        text: "Asocie WKF",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [
          "IPPON",
          "WAZA-RI",
          "YUKO",
          "TATAMI"
        ],
        topTerms: [
          "1 PUNTO",
          "2 PUNTOS",
          "PISO",
          "3 PUNTOS"
        ],
        correctMatches: [
          { leftIndex: 0, rightIndex: 3 }, // IPPON -> 3 PUNTOS
          { leftIndex: 1, rightIndex: 1 }, // WAZA-RI -> 2 PUNTOS
          { leftIndex: 2, rightIndex: 0 }, // YUKO -> 1 PUNTO
          { leftIndex: 3, rightIndex: 2 }  // TATAMI -> PISO
        ],
        expectedNotes: "",
        points: 4
      },
      {
        id: "q-21-wkf-2",
        type: "matching",
        text: "Asocie WKF",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [
          "AKA",
          "AO",
          "TSUZUKETE HAJIME",
          "HANTEI",
          "NO KACHI"
        ],
        topTerms: [
          "EMPEZAR COMBATE",
          "GANADOR",
          "ROJO",
          "DECISION ARBITRAL",
          "AZUL"
        ],
        correctMatches: [
          { leftIndex: 0, rightIndex: 2 }, // AKA -> ROJO
          { leftIndex: 1, rightIndex: 4 }, // AO -> AZUL
          { leftIndex: 2, rightIndex: 0 }, // TSUZUKETE HAJIME -> EMPEZAR COMBATE
          { leftIndex: 3, rightIndex: 3 }, // HANTEI -> DECISION ARBITRAL
          { leftIndex: 4, rightIndex: 1 }  // NO KACHI -> GANADOR
        ],
        expectedNotes: "",
        points: 5
      },

      // --- SECCION 5: DESARROLLO (2 preguntas) ---
      {
        id: "q-21-des-1",
        type: "long_answer",
        text: "EXPLIQUE DOS CRITERIOS RESPECTIVAMENTE PARA CALIFICAR KUMITE Y KATA RESPECTIVAMENTE",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Kumite: 1) Buena forma y técnica limpia con Kime, 2) Distancia adecuada (Maai), actitud deportiva y control (sin contacto excesivo). Kata: 1) Conformidad técnica (precisión en posturas, trayectorias y Enbusen), 2) Rendimiento atlético (potencia, velocidad, ritmo, equilibrio y Kiai).",
        points: 4
      },
      {
        id: "q-21-des-2",
        type: "long_answer",
        text: "¿QUE SIGNIFICA PARA USTED HABER ALCANZADO EL GRADO DE CAFÉ 1 KYU Y ESTAR PRONTO A SU CINTA NEGRA?",
        imageUrl: "",
        options: [],
        correctOptionIndex: 0,
        leftTerms: [],
        topTerms: [],
        correctMatches: [],
        expectedNotes: "Respuesta reflexiva personal sobre la responsabilidad de ser el grado más alto antes de cinta negra (Shodan), servir de ejemplo y guía (Sempai) para los grados menores, demostrar madurez, humildad, constancia y compromiso con los valores del Dojo Kun.",
        points: 1
      }
    ]
  }
];

/**
 * Obtiene todos los exámenes escritos desde MongoDB.
 * Si la colección está vacía, realiza un auto-seed con los 3 exámenes requeridos.
 */
export async function getWrittenExams() {
  try {
    await dbConnect();
    
    let count = await WrittenExam.countDocuments();
    if (count === 0) {
      await WrittenExam.insertMany(DEFAULT_EXAMS_SEED);
    }

    const exams = await WrittenExam.find({}).sort({ order: 1, createdAt: 1 }).lean();

    return exams.map((exam) => ({
      id: exam._id.toString(),
      _id: exam._id.toString(),
      name: exam.name,
      code: exam.code || '',
      targetRanks: exam.targetRanks || '',
      description: exam.description || '',
      order: exam.order || 0,
      passingPercentage: Number(exam.passingPercentage) > 0 ? Number(exam.passingPercentage) : 70,
      weightPercentage: Number(exam.weightPercentage) > 0 ? Number(exam.weightPercentage) : 15,
      questions: (exam.questions || []).map((q) => ({
        id: q.id,
        type: q.type,
        text: q.text,
        imageUrl: q.imageUrl || '',
        options: q.options || [],
        correctOptionIndex: q.correctOptionIndex ?? 0,
        leftTerms: q.leftTerms || [],
        topTerms: q.topTerms || [],
        correctMatches: (q.correctMatches || []).map(m => ({
          leftIndex: m.leftIndex ?? 0,
          rightIndex: m.rightIndex ?? 0
        })),
        expectedNotes: q.expectedNotes || '',
        points: Number(q.points) > 0 ? Number(q.points) : (q.type === 'matching' ? ((q.leftTerms && q.leftTerms.length) || 1) : 1)
      }))
    }));
  } catch (error) {
    console.error('Error en getWrittenExams:', error);
    return [];
  }
}

/**
 * Crea un nuevo examen en la base de datos.
 */
export async function createWrittenExam(data) {
  try {
    await dbConnect();

    const count = await WrittenExam.countDocuments();
    const newExam = new WrittenExam({
      name: data.name,
      description: data.description || '',
      targetRanks: data.targetRanks || '',
      code: data.code || `KYU-CUSTOM-${Date.now().toString().slice(-4)}`,
      order: count + 1,
      passingPercentage: Number(data.passingPercentage) > 0 ? Number(data.passingPercentage) : 70,
      weightPercentage: Number(data.weightPercentage) > 0 ? Number(data.weightPercentage) : 15,
      questions: data.questions || []
    });

    await newExam.save();
    revalidatePath('/admin/examinations/written');

    const plain = newExam.toObject();
    return {
      success: true,
      exam: {
        id: plain._id.toString(),
        _id: plain._id.toString(),
        name: plain.name,
        code: plain.code,
        targetRanks: plain.targetRanks,
        description: plain.description,
        order: plain.order,
        passingPercentage: plain.passingPercentage || 70,
        weightPercentage: plain.weightPercentage || 15,
        questions: plain.questions
      }
    };
  } catch (error) {
    console.error('Error creando examen:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Actualiza nombre, descripción, passingPercentage y weightPercentage de un examen.
 */
export async function updateWrittenExam(id, data) {
  try {
    await dbConnect();

    const updateFields = {
      name: data.name,
      description: data.description || '',
      targetRanks: data.targetRanks || ''
    };
    if (data.passingPercentage !== undefined) {
      updateFields.passingPercentage = Number(data.passingPercentage) > 0 ? Number(data.passingPercentage) : 70;
    }
    if (data.weightPercentage !== undefined) {
      updateFields.weightPercentage = Number(data.weightPercentage) > 0 ? Number(data.weightPercentage) : 15;
    }

    const updated = await WrittenExam.findByIdAndUpdate(
      id,
      updateFields,
      { new: true }
    ).lean();

    revalidatePath('/admin/examinations/written');

    return {
      success: true,
      exam: {
        ...updated,
        id: updated._id.toString(),
        _id: updated._id.toString(),
        passingPercentage: updated.passingPercentage || 70,
        weightPercentage: updated.weightPercentage || 15
      }
    };
  } catch (error) {
    console.error('Error actualizando examen:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Elimina un examen de la base de datos.
 */
export async function deleteWrittenExam(id) {
  try {
    await dbConnect();
    await WrittenExam.findByIdAndDelete(id);

    revalidatePath('/admin/examinations/written');
    return { success: true };
  } catch (error) {
    console.error('Error eliminando examen:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Guarda las preguntas de un examen (agregar, editar o quitar).
 */
export async function saveExamQuestions(examId, questions) {
  try {
    await dbConnect();

    const updated = await WrittenExam.findByIdAndUpdate(
      examId,
      { questions },
      { new: true }
    ).lean();

    revalidatePath('/admin/examinations/written');

    return {
      success: true,
      questions: updated?.questions || []
    };
  } catch (error) {
    console.error('Error guardando preguntas del examen:', error);
    return { success: false, error: error.message };
  }
}

// =========================================================================
// CONVOCATORIAS / SESIONES DE EXAMINACIÓN Y DOJO MANAGEMENT
// =========================================================================

/**
 * Obtiene la lista de Dojos registrados para el selector de convocatorias.
 */
export async function getDojosForExaminations() {
  try {
    await dbConnect();
    const dojos = await Dojo.find({}).sort({ name: 1 }).lean();
    return dojos.map(d => ({
      id: d.idName || d._id.toString(),
      _id: d._id.toString(),
      name: d.name,
      province: d.province || '',
      sensei: d.sensei || '',
      logo: d.logo || '/images/dojos/escudo.jpg'
    }));
  } catch (err) {
    console.error("Error fetching dojos for examinations:", err);
    return [];
  }
}

/**
 * Obtiene todas las convocatorias de examinación con el conteo de entregas.
 */
export async function getExaminationSessions() {
  try {
    await dbConnect();
    const [sessions, allDojos] = await Promise.all([
      ExaminationSession.find({}).sort({ createdAt: -1 }).lean(),
      Dojo.find({}).lean()
    ]);

    const dojoMap = {};
    allDojos.forEach(d => {
      if (d.name) dojoMap[d.name.toLowerCase().trim()] = d.logo || '/images/dojos/escudo.jpg';
      if (d.idName) dojoMap[d.idName.toLowerCase().trim()] = d.logo || '/images/dojos/escudo.jpg';
    });

    const countsMap = {};
    try {
      const submissionCounts = await ExamSubmission.aggregate([
        {
          $group: {
            _id: "$sessionId",
            total: { $sum: 1 },
            pending: { $sum: { $cond: [{ $ne: ["$status", "graded"] }, 1, 0] } },
            graded: { $sum: { $cond: [{ $eq: ["$status", "graded"] }, 1, 0] } },
            approved: { $sum: { $cond: [{ $and: [{ $eq: ["$status", "graded"] }, { $eq: ["$passed", true] }] }, 1, 0] } },
            failed: { $sum: { $cond: [{ $and: [{ $eq: ["$status", "graded"] }, { $eq: ["$passed", false] }] }, 1, 0] } },
            avgPercentage: { $avg: "$percentage" },
            studentNames: { $addToSet: "$studentName" }
          }
        }
      ]);
      submissionCounts.forEach(c => {
        if (c._id) countsMap[String(c._id)] = c;
      });
    } catch (aggErr) {
      console.warn("Aggregation fallback in getExaminationSessions:", aggErr);
    }

    const toIsoSafe = (val) => {
      if (!val) return null;
      if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString();
      const d = new Date(val);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    };

    const results = sessions.map((sess) => {
      const sessionId = String(sess._id);
      const countData = countsMap[sessionId] || {
        total: 0,
        pending: 0,
        graded: 0,
        approved: 0,
        failed: 0,
        avgPercentage: null,
        studentNames: []
      };
      const totalSubmissions = Number(countData.total) || 0;
      const pendingSubmissions = Number(countData.pending) || 0;
      const gradedSubmissions = Number(countData.graded) || 0;
      const approvedSubmissions = Number(countData.approved) || 0;
      const failedSubmissions = Number(countData.failed) || 0;
      const averagePercentage = typeof countData.avgPercentage === 'number' && !Number.isNaN(countData.avgPercentage)
        ? Math.round(countData.avgPercentage)
        : null;
      const studentNames = Array.isArray(countData.studentNames)
        ? countData.studentNames.map(n => String(n || '').trim()).filter(Boolean)
        : [];

      const enrichedAssignedDojos = (sess.assignedDojos || []).map(d => ({
        id: String(d?.id || ''),
        name: String(d?.name || ''),
        logo: String(d?.logo || dojoMap[d?.name?.toLowerCase()?.trim()] || dojoMap[d?.id?.toLowerCase()?.trim()] || '/images/dojos/escudo.jpg')
      }));

      return {
        id: sessionId,
        _id: sessionId,
        title: String(sess.title || ''),
        writtenExamId: sess.writtenExamId ? String(sess.writtenExamId) : '',
        writtenExamName: String(sess.writtenExamName || ''),
        assignedDojos: enrichedAssignedDojos,
        accessCode: String(sess.accessCode || ''),
        status: sess.status || 'active',
        timeLimitMinutes: Number(sess.timeLimitMinutes) || 0,
        securityMode: sess.securityMode || 'audit',
        passingPercentage: Number(sess.passingPercentage) || 70,
        weightPercentage: Number(sess.weightPercentage) || 15,
        notes: String(sess.notes || ''),
        createdAt: toIsoSafe(sess.createdAt),
        updatedAt: toIsoSafe(sess.updatedAt),
        totalSubmissions,
        pendingSubmissions,
        gradedSubmissions,
        approvedSubmissions,
        failedSubmissions,
        averagePercentage,
        studentNames
      };
    });

    return results;
  } catch (err) {
    console.error("Error fetching examination sessions:", err);
    return [];
  }
}

/**
 * Crea una nueva convocatoria de examinación vinculada a Dojos de BD.
 */
export async function createExaminationSession(data) {
  try {
    await dbConnect();

    const writtenExam = await WrittenExam.findById(data.writtenExamId).lean();
    if (!writtenExam) {
      return { success: false, error: "Examen escrito base no encontrado en la base de datos." };
    }

    const randomSuffix = Math.random().toString(36).substring(2, 7);
    const slug = (data.title || 'examen')
      .toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .substring(0, 30);
    const accessCode = `${slug}-${randomSuffix}`;

    const newSession = new ExaminationSession({
      title: data.title.trim(),
      writtenExamId: writtenExam._id,
      writtenExamName: writtenExam.name,
      assignedDojos: data.assignedDojos || [],
      accessCode,
      status: 'active',
      timeLimitMinutes: Math.max(0, parseInt(data.timeLimitMinutes, 10) || 0),
      securityMode: data.securityMode || 'audit',
      passingPercentage: Number(writtenExam.passingPercentage) > 0 ? Number(writtenExam.passingPercentage) : 70,
      weightPercentage: Number(writtenExam.weightPercentage) > 0 ? Number(writtenExam.weightPercentage) : 15,
      notes: data.notes?.trim() || ''
    });

    await newSession.save();
    revalidatePath('/admin/examinations');
    revalidatePath('/admin/examinations/written');
    revalidatePath('/examinations');

    const plain = newSession.toObject();
    const cleanAssignedDojos = (plain.assignedDojos || []).map(d => ({
      id: String(d?.id || ''),
      name: String(d?.name || ''),
      logo: String(d?.logo || '/images/dojos/escudo.jpg')
    }));
    return {
      success: true,
      session: {
        id: plain._id.toString(),
        _id: plain._id.toString(),
        title: plain.title,
        writtenExamId: plain.writtenExamId.toString(),
        writtenExamName: plain.writtenExamName,
        assignedDojos: cleanAssignedDojos,
        accessCode: plain.accessCode,
        status: plain.status,
        timeLimitMinutes: plain.timeLimitMinutes || 0,
        securityMode: plain.securityMode || 'audit',
        passingPercentage: plain.passingPercentage || 70,
        weightPercentage: plain.weightPercentage || 15,
        notes: plain.notes,
        createdAt: plain.createdAt ? plain.createdAt.toISOString() : new Date().toISOString(),
        totalSubmissions: 0,
        pendingSubmissions: 0,
        gradedSubmissions: 0,
        approvedSubmissions: 0,
        failedSubmissions: 0,
        averagePercentage: null,
        studentNames: []
      }
    };
  } catch (err) {
    console.error("Error creating examination session:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Elimina una convocatoria y todas las entregas asociadas a ella.
 */
export async function deleteExaminationSession(sessionId) {
  try {
    await dbConnect();
    await ExaminationSession.findByIdAndDelete(sessionId);
    await ExamSubmission.deleteMany({ sessionId });

    revalidatePath('/admin/examinations');
    return { success: true };
  } catch (err) {
    console.error("Error deleting examination session:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Alterna el estado de una examinación entre Activa y Cerrada.
 */
export async function toggleExaminationSessionStatus(sessionId) {
  try {
    await dbConnect();
    const session = await ExaminationSession.findById(sessionId);
    if (!session) return { success: false, error: "Convocatoria no encontrada." };

    session.status = session.status === 'active' ? 'closed' : 'active';
    await session.save();

    revalidatePath('/admin/examinations');
    revalidatePath('/admin/examinations/written');
    revalidatePath('/examinations');
    return { success: true, status: session.status };
  } catch (err) {
    console.error("Error toggling session status:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Obtiene los datos públicos de una examinación para que el estudiante la resuelva.
 * Protege las respuestas correctas omitiéndolas del payload enviado al cliente.
 */
export async function getPublicExaminationSession(accessCodeOrId, clientDeviceInfo = {}) {
  try {
    await dbConnect();

    if (!accessCodeOrId) {
      return { success: false, error: "No se proporcionó un código de acceso válido." };
    }

    // 1. Limpieza y sanitización del código recibido
    let clean = decodeURIComponent(accessCodeOrId.toString()).trim().replace(/\/+$/, '');

    // 2. Búsqueda por accessCode (exacto o insensible a mayúsculas/minúsculas)
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let session = await ExaminationSession.findOne({
      $or: [
        { accessCode: clean },
        { accessCode: { $regex: new RegExp(`^${escaped}$`, 'i') } }
      ]
    }).lean();

    // 3. Si no se encontró y tiene formato de ObjectId de 24 caracteres hex, buscar por _id
    if (!session && /^[0-9a-fA-F]{24}$/.test(clean)) {
      session = await ExaminationSession.findById(clean).lean();
    }

    // 4. Si aún no se encuentra, intentar buscar por coincidencia en título
    if (!session) {
      session = await ExaminationSession.findOne({
        title: { $regex: new RegExp(`^${escaped}$`, 'i') }
      }).lean();
    }

    if (!session) {
      return { 
        success: false, 
        error: `No se encontró ninguna convocatoria activa con el código "${clean}". Verifica el enlace con tu Sensei.` 
      };
    }

    // 5. Verificar si la convocatoria fue cerrada por el Sensei
    if (session.status === 'closed') {
      return { 
        success: false, 
        isClosed: true, 
        title: session.title,
        error: "Esta convocatoria de examen ha sido cerrada por el Tribunal Examinador. Solicita al Sensei que la active desde el panel de administración." 
      };
    }

    // 6. Verificación de Seguridad y Bloqueo de Dispositivo desde el Servidor (MongoDB)
    // Se verifica por client deviceToken o por Huella Digital de Hardware inmutable
    const { deviceToken, fingerprint } = clientDeviceInfo || {};
    let lockRecord = null;
    if (deviceToken || fingerprint) {
      const orClauses = [];
      if (deviceToken) orClauses.push({ deviceToken });
      if (fingerprint) orClauses.push({ fingerprint });
      if (orClauses.length > 0) {
        lockRecord = await ExamDeviceLock.findOne({
          sessionId: session._id,
          $or: orClauses
        }).sort({ updatedAt: -1 }).lean();
      }
    }

    if (lockRecord) {
      if (lockRecord.status === 'locked_by_security') {
        return {
          success: false,
          isSecurityLocked: true,
          title: session.title,
          error: "Este dispositivo ha sido bloqueado de forma permanente por el servidor debido a reiteradas salidas de la evaluación.",
          report: lockRecord.reason || 'Bloqueo registrado en el servidor backend.'
        };
      }

      if (lockRecord.status === 'submitted') {
        return {
          success: false,
          isAlreadySubmitted: true,
          title: session.title,
          error: "Ya se ha registrado una entrega para esta convocatoria desde este dispositivo."
        };
      }

      if (lockRecord.status === 'time_expired') {
        return {
          success: false,
          isTimeExpired: true,
          title: session.title,
          error: "El tiempo límite asignado para resolver esta prueba ha concluido en este dispositivo."
        };
      }

      // Si el tiempo límite ya transcurrió según el reloj del servidor
      if (session.timeLimitMinutes > 0 && lockRecord.startedAt) {
        const elapsedSec = Math.floor((Date.now() - new Date(lockRecord.startedAt).getTime()) / 1000);
        const remainingSec = (session.timeLimitMinutes * 60) - elapsedSec;
        if (remainingSec <= 0) {
          await ExamDeviceLock.updateOne({ _id: lockRecord._id }, { status: 'time_expired' });
          return {
            success: false,
            isTimeExpired: true,
            title: session.title,
            error: "El tiempo límite asignado para resolver esta prueba ha concluido en este dispositivo."
          };
        }
      }
    }

    // 7. Cargar el examen escrito base con búsquedas de respaldo
    let writtenExam = null;
    if (session.writtenExamId) {
      writtenExam = await WrittenExam.findById(session.writtenExamId).lean();
    }
    if (!writtenExam && session.writtenExamName) {
      writtenExam = await WrittenExam.findOne({ name: session.writtenExamName }).lean();
    }
    if (!writtenExam) {
      writtenExam = await WrittenExam.findOne().lean();
    }

    if (!writtenExam) {
      return { 
        success: false, 
        title: session.title,
        error: "El cuestionario base de este examen no se encuentra disponible." 
      };
    }

    // Calcular segundos restantes respaldados por el servidor
    let serverRemainingSeconds = null;
    if (session.timeLimitMinutes > 0) {
      if (lockRecord?.startedAt) {
        const elapsedSec = Math.floor((Date.now() - new Date(lockRecord.startedAt).getTime()) / 1000);
        serverRemainingSeconds = Math.max(0, (session.timeLimitMinutes * 60) - elapsedSec);
      } else {
        serverRemainingSeconds = session.timeLimitMinutes * 60;
      }
    }

    // Sanitizar preguntas (no exponer respuestas correctas)
    const sanitizedQuestions = (writtenExam.questions || []).map((q) => ({
      id: q.id,
      type: q.type,
      text: q.text,
      imageUrl: q.imageUrl || '',
      options: q.options || [],
      leftTerms: q.leftTerms || [],
      topTerms: q.topTerms || [],
      points: Number(q.points) > 0 ? Number(q.points) : (q.type === 'matching' ? ((q.leftTerms && q.leftTerms.length) || 1) : 1)
    }));

    // Enriquecer o respaldar logos de los Dojos asignados
    const dojoNamesOrIds = (session.assignedDojos || []).map(d => d.name || d.id);
    const dbDojos = await Dojo.find({
      $or: [
        { name: { $in: dojoNamesOrIds } },
        { idName: { $in: dojoNamesOrIds } }
      ]
    }).lean();

    const dojoMap = {};
    dbDojos.forEach(d => {
      if (d.name) dojoMap[d.name.toLowerCase().trim()] = d.logo || '/images/dojos/escudo.jpg';
      if (d.idName) dojoMap[d.idName.toLowerCase().trim()] = d.logo || '/images/dojos/escudo.jpg';
    });

    const enrichedAssignedDojos = (session.assignedDojos || []).map(d => ({
      id: d.id,
      name: d.name,
      logo: d.logo || dojoMap[d.name?.toLowerCase()?.trim()] || dojoMap[d.id?.toLowerCase()?.trim()] || '/images/dojos/escudo.jpg'
    }));

    return {
      success: true,
      session: {
        id: session._id.toString(),
        _id: session._id.toString(),
        title: session.title,
        writtenExamName: session.writtenExamName || writtenExam.name,
        targetRanks: writtenExam.targetRanks || '',
        assignedDojos: enrichedAssignedDojos,
        accessCode: session.accessCode,
        timeLimitMinutes: session.timeLimitMinutes || 0,
        securityMode: session.securityMode || 'audit',
        passingPercentage: Number(session.passingPercentage || writtenExam.passingPercentage || 70),
        weightPercentage: Number(session.weightPercentage || writtenExam.weightPercentage || 15),
        serverRemainingSeconds,
        deviceStatus: lockRecord?.status || 'active'
      },
      exam: {
        id: writtenExam._id.toString(),
        name: writtenExam.name,
        code: writtenExam.code || '',
        targetRanks: writtenExam.targetRanks || '',
        description: writtenExam.description || '',
        passingPercentage: Number(writtenExam.passingPercentage || 70),
        weightPercentage: Number(writtenExam.weightPercentage || 15),
        totalPoints: sanitizedQuestions.reduce((acc, q) => acc + (q.points || 1), 0),
        questions: sanitizedQuestions
      }
    };
  } catch (err) {
    console.error("Error getting public examination session:", err);
    return { success: false, error: "Error de conexión al cargar la examinación." };
  }
}

/**
 * Registra o inicializa la sesión de un dispositivo en el servidor.
 * Garantiza que el tiempo de inicio quede resguardado en MongoDB y el dispositivo quede enlazado
 * mediante Huella Digital de Hardware (resiste borrado de cookies) y Token de Dispositivo.
 */
export async function registerExamDeviceSession(data) {
  try {
    await dbConnect();
    let { sessionId, deviceToken, fingerprint, ip, userAgent, studentName, studentDojo, studentRank, totalQuestionsCount } = data || {};

    // Extracción forzada de headers reales en el servidor si no fueron provistos
    if (!ip || !userAgent) {
      try {
        const headerStore = await headers();
        if (!ip) {
          ip = headerStore.get('x-forwarded-for')?.split(',')[0]?.trim() || headerStore.get('x-real-ip') || '';
        }
        if (!userAgent) {
          userAgent = headerStore.get('user-agent') || '';
        }
      } catch {
        // En caso de que se llame fuera de un contexto de request con headers
      }
    }

    if (!sessionId || !deviceToken) {
      return { success: false, error: "Faltan parámetros requeridos." };
    }

    const session = await ExaminationSession.findById(sessionId).lean();
    if (!session) {
      return { success: false, error: "Convocatoria no encontrada." };
    }

    // 1. Cada dispositivo y cliente se aísla de forma individual por su deviceToken único
    let record = await ExamDeviceLock.findOne({ sessionId, deviceToken });

    // Fallback 1 (Anti-Limpieza de Cookies/Navegador): Si no existe por deviceToken pero hay huella física de hardware
    if (!record && fingerprint) {
      record = await ExamDeviceLock.findOne({ sessionId, fingerprint }).sort({ updatedAt: -1 });
      if (record) {
        // El aspirante borró cookies/navegador en el mismo teléfono/computadora: re-asociar el nuevo deviceToken
        record.deviceToken = deviceToken;
        await record.save();
      }
    }

    // Fallback 2 (Anti-Suplantación): Si se suministró Nombre y Dojo, buscar si ya tenía registro en esta convocatoria
    if (!record && studentName && studentName.trim().length >= 3 && studentDojo) {
      const escapedName = studentName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      record = await ExamDeviceLock.findOne({
        sessionId,
        studentName: { $regex: new RegExp(`^${escapedName}$`, 'i') },
        studentDojo: studentDojo.trim()
      }).sort({ updatedAt: -1 });
      if (record) {
        record.deviceToken = deviceToken;
        if (fingerprint) record.fingerprint = fingerprint;
        await record.save();
      }
    }

    // Verificar si el aspirante ya realizó una entrega oficial en ExamSubmission
    if (studentName && studentName.trim().length >= 3 && studentDojo) {
      const escapedName = studentName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const existingSub = await ExamSubmission.findOne({
        sessionId,
        studentName: { $regex: new RegExp(`^${escapedName}$`, 'i') },
        studentDojo: studentDojo.trim()
      }).lean();
      if (existingSub) {
        return {
          success: true,
          status: 'submitted',
          isAlreadySubmitted: true,
          error: "Este aspirante ya cuenta con un examen oficial entregado en esta convocatoria."
        };
      }
    }

    if (!record) {
      record = new ExamDeviceLock({
        sessionId,
        deviceToken,
        fingerprint: fingerprint || '',
        ip: ip || '',
        userAgent: userAgent || '',
        status: 'active',
        startedAt: new Date(),
        studentName: studentName || '',
        studentDojo: studentDojo || '',
        studentRank: studentRank || '',
        totalQuestionsCount: totalQuestionsCount || 0,
        lastPingAt: new Date()
      });
      await record.save();
    } else {
      let needsSave = false;
      if (fingerprint && !record.fingerprint) {
        record.fingerprint = fingerprint;
        needsSave = true;
      }
      if (ip && !record.ip) {
        record.ip = ip;
        needsSave = true;
      }
      if (userAgent && !record.userAgent) {
        record.userAgent = userAgent;
        needsSave = true;
      }
      if (studentName && record.studentName !== studentName) {
        record.studentName = studentName;
        needsSave = true;
      }
      if (studentDojo && record.studentDojo !== studentDojo) {
        record.studentDojo = studentDojo;
        needsSave = true;
      }
      if (studentRank && record.studentRank !== studentRank) {
        record.studentRank = studentRank;
        needsSave = true;
      }
      if (totalQuestionsCount && record.totalQuestionsCount !== totalQuestionsCount) {
        record.totalQuestionsCount = totalQuestionsCount;
        needsSave = true;
      }
      record.lastPingAt = new Date();
      needsSave = true;
      if (needsSave) {
        await record.save();
      }
    }

    let remainingSeconds = null;
    if (session.timeLimitMinutes > 0 && record.startedAt) {
      const elapsedSec = Math.floor((Date.now() - new Date(record.startedAt).getTime()) / 1000);
      remainingSeconds = Math.max(0, (session.timeLimitMinutes * 60) - elapsedSec);
    }

    return { 
      success: true, 
      status: record.status, 
      startedAt: record.startedAt,
      remainingSeconds,
      securityViolationsCount: record.securityViolationsCount || 0
    };
  } catch (err) {
    console.error("Error registering exam device session:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Emite un latido (heartbeat) periódico desde el dispositivo del aspirante.
 * Actualiza en tiempo real el nombre, dojo, preguntas respondidas y lastPingAt.
 */
export async function pingExamDeviceHeartbeat(data) {
  try {
    await dbConnect();
    const { 
      sessionId, 
      deviceToken, 
      studentName, 
      studentDojo, 
      studentRank, 
      answeredQuestionsCount, 
      totalQuestionsCount,
      fingerprint
    } = data || {};

    if (!sessionId || !deviceToken) {
      return { success: false, error: "Parámetros incompletos." };
    }

    const updateFields = {
      lastPingAt: new Date()
    };
    if (studentName) updateFields.studentName = studentName.trim();
    if (studentDojo) updateFields.studentDojo = studentDojo.trim();
    if (studentRank) updateFields.studentRank = studentRank.trim();
    if (fingerprint) updateFields.fingerprint = fingerprint.trim();
    if (typeof answeredQuestionsCount === 'number') updateFields.answeredQuestionsCount = answeredQuestionsCount;
    if (typeof totalQuestionsCount === 'number') updateFields.totalQuestionsCount = totalQuestionsCount;

    const record = await ExamDeviceLock.findOneAndUpdate(
      { sessionId, deviceToken },
      { $set: updateFields },
      { new: true }
    ).lean();

    return { 
      success: true, 
      status: record?.status || 'active',
      securityViolationsCount: record?.securityViolationsCount || 0
    };
  } catch (err) {
    console.error("Error updating exam device heartbeat:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Valida y sincroniza en tiempo real la identidad del aspirante (Nombre y Dojo)
 * para evitar fraude si el usuario borró cookies, cambió de navegador o intenta reintentar.
 */
export async function verifyAndSyncStudentIdentity(data) {
  try {
    await dbConnect();
    const { sessionId, studentName, studentDojo, deviceToken, fingerprint } = data || {};
    if (!sessionId || !studentName?.trim() || !studentDojo?.trim()) {
      return { success: false, error: "Datos incompletos para verificación." };
    }

    const trimmedName = studentName.trim();
    const trimmedDojo = studentDojo.trim();
    const escapedName = trimmedName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    // 1. Verificar si ya existe una entrega oficial completada por este estudiante
    const existingSub = await ExamSubmission.findOne({
      sessionId,
      studentName: { $regex: new RegExp(`^${escapedName}$`, 'i') },
      studentDojo: trimmedDojo
    }).lean();

    if (existingSub) {
      return {
        success: true,
        allowed: false,
        status: 'submitted',
        isAlreadySubmitted: true,
        message: "Ya se ha registrado una entrega oficial para este aspirante en esta convocatoria."
      };
    }

    // 2. Buscar si ya existe un registro de dispositivo o bloqueo de este estudiante en la sesión
    const orClauses = [
      {
        studentName: { $regex: new RegExp(`^${escapedName}$`, 'i') },
        studentDojo: trimmedDojo
      }
    ];
    if (deviceToken) orClauses.push({ deviceToken });
    if (fingerprint) orClauses.push({ fingerprint });

    const records = await ExamDeviceLock.find({
      sessionId,
      $or: orClauses
    }).sort({ updatedAt: -1 });

    // Verificar si está bloqueado por seguridad
    const lockedRecord = records.find(r => r.status === 'locked_by_security');
    if (lockedRecord) {
      if (deviceToken) {
        await ExamDeviceLock.updateOne(
          { sessionId, deviceToken },
          { 
            status: 'locked_by_security', 
            reason: lockedRecord.reason || 'Bloqueo registrado por reiteradas salidas de ventana',
            studentName: trimmedName,
            studentDojo: trimmedDojo,
            fingerprint: fingerprint || ''
          },
          { upsert: true }
        );
      }
      return {
        success: true,
        allowed: false,
        status: 'locked_by_security',
        isSecurityLocked: true,
        message: "Este aspirante ha sido bloqueado de forma permanente por el servidor debido a reiteradas salidas de la evaluación.",
        violationsCount: lockedRecord.securityViolationsCount || 3
      };
    }

    // Verificar si el tiempo límite expiró
    const expiredRecord = records.find(r => r.status === 'time_expired');
    if (expiredRecord) {
      return {
        success: true,
        allowed: false,
        status: 'time_expired',
        isTimeExpired: true,
        message: "El tiempo límite asignado para resolver esta prueba ha concluido para este aspirante."
      };
    }

    // Recuperar faltas acumuladas y tiempo transcurrido
    const existingActive = records.find(r => r.status === 'active' || !r.status);
    let violationsCount = 0;
    let startedAt = null;

    if (existingActive) {
      violationsCount = existingActive.securityViolationsCount || 0;
      startedAt = existingActive.startedAt || null;

      if (deviceToken) {
        existingActive.deviceToken = deviceToken;
        if (fingerprint) existingActive.fingerprint = fingerprint;
        existingActive.studentName = trimmedName;
        existingActive.studentDojo = trimmedDojo;
        await existingActive.save();
      }
    } else if (deviceToken) {
      await ExamDeviceLock.updateOne(
        { sessionId, deviceToken },
        { studentName: trimmedName, studentDojo: trimmedDojo, fingerprint: fingerprint || '' }
      );
    }

    const session = await ExaminationSession.findById(sessionId).lean();
    let remainingSeconds = null;
    if (session?.timeLimitMinutes > 0 && startedAt) {
      const elapsedSec = Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000);
      remainingSeconds = Math.max(0, (session.timeLimitMinutes * 60) - elapsedSec);
    }

    return {
      success: true,
      allowed: true,
      status: 'active',
      violationsCount,
      remainingSeconds
    };
  } catch (err) {
    console.error("Error verifying student identity:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Obtiene los datos en tiempo real de la sala de examen (Live Proctoring).
 * Combina dispositivos activos (ExamDeviceLock) y entregas finalizadas (ExamSubmission).
 */
export async function getLiveProctoringData(sessionId) {
  try {
    await dbConnect();

    const session = await ExaminationSession.findById(sessionId).lean();
    if (!session) {
      return { success: false, error: "Convocatoria no encontrada." };
    }

    const [deviceLocks, submissions] = await Promise.all([
      ExamDeviceLock.find({ sessionId })
        .select('deviceToken studentName studentDojo studentRank startedAt lastPingAt status securityViolationsCount answeredQuestionsCount totalQuestionsCount ip reason')
        .sort({ startedAt: -1 })
        .lean(),
      ExamSubmission.find({ sessionId })
        .select('studentName studentDojo studentRank percentage passed isAutoSubmitted securityViolationsCount deviceToken answers')
        .sort({ submittedAt: -1 })
        .lean()
    ]);

    const now = Date.now();
    const timeLimitSec = (session.timeLimitMinutes || 0) * 60;

    const candidates = deviceLocks.map(lock => {
      const startedMs = lock.startedAt ? new Date(lock.startedAt).getTime() : now;
      const elapsedSec = Math.floor((now - startedMs) / 1000);
      let remainingSec = null;
      if (timeLimitSec > 0) {
        remainingSec = Math.max(0, timeLimitSec - elapsedSec);
      }

      const lastPingMs = lock.lastPingAt ? new Date(lock.lastPingAt).getTime() : startedMs;
      const isOnline = (now - lastPingMs) < 60000; // Activo en el último minuto

      // Verificar si ya entregó
      const matchingSub = submissions.find(s => 
        (lock.studentName && s.studentName && s.studentName.toLowerCase().trim() === lock.studentName.toLowerCase().trim()) ||
        (s.sessionId?.toString() === lock.sessionId?.toString() && s.deviceToken && s.deviceToken === lock.deviceToken)
      );

      let computedStatus = lock.status; // 'active', 'locked_by_security', 'submitted', 'time_expired'
      if (matchingSub || lock.status === 'submitted') {
        computedStatus = 'submitted';
      } else if (lock.status === 'locked_by_security') {
        computedStatus = 'locked_by_security';
      } else if (remainingSec === 0 && timeLimitSec > 0) {
        computedStatus = 'time_expired';
      } else if (!isOnline) {
        computedStatus = 'idle'; // Desconectado o pestaña en background prolongado
      } else {
        computedStatus = 'in_progress';
      }

      return {
        id: lock._id.toString(),
        deviceToken: lock.deviceToken,
        studentName: lock.studentName || matchingSub?.studentName || 'Aspirante en proceso',
        studentDojo: lock.studentDojo || matchingSub?.studentDojo || 'Por definir',
        studentRank: lock.studentRank || matchingSub?.studentRank || '',
        status: computedStatus,
        isOnline,
        startedAt: lock.startedAt ? lock.startedAt.toISOString() : null,
        lastPingAt: lock.lastPingAt ? lock.lastPingAt.toISOString() : null,
        remainingSec,
        securityViolationsCount: lock.securityViolationsCount || matchingSub?.securityViolationsCount || 0,
        answeredQuestionsCount: matchingSub ? (matchingSub.answers?.length || 0) : (lock.answeredQuestionsCount || 0),
        totalQuestionsCount: lock.totalQuestionsCount || matchingSub?.answers?.length || 0,
        submissionScore: matchingSub?.percentage ?? null,
        submissionPassed: matchingSub?.passed ?? null,
        isAutoSubmitted: Boolean(matchingSub?.isAutoSubmitted),
        ip: lock.ip ? lock.ip.replace(/::ffff:/, '') : '',
        reason: lock.reason || ''
      };
    });

    // Filtrar candidatos activos en la sala: quitar automáticamente las sesiones concluidas / entregadas
    const activeCandidates = candidates.filter(c => c.status !== 'submitted');

    // Resumen de métricas en vivo
    const metrics = {
      totalConnected: activeCandidates.length,
      inProgress: activeCandidates.filter(c => c.status === 'in_progress').length,
      submitted: submissions.length,
      securityAlerts: activeCandidates.filter(c => c.securityViolationsCount > 0 && c.status !== 'locked_by_security').length,
      lockedBySecurity: activeCandidates.filter(c => c.status === 'locked_by_security').length,
      idle: activeCandidates.filter(c => c.status === 'idle').length
    };

    return {
      success: true,
      sessionTitle: session.title,
      timeLimitMinutes: session.timeLimitMinutes || 0,
      securityMode: session.securityMode || 'audit',
      candidates: activeCandidates,
      metrics
    };
  } catch (err) {
    console.error("Error fetching live proctoring data:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Permite al Sensei/Tribunal retirar o purgar una sesión de la sala en vivo/espera.
 */
export async function removeExamDeviceSession(sessionId, deviceToken) {
  try {
    await dbConnect();
    if (!sessionId || !deviceToken) {
      return { success: false, error: "Parámetros requeridos faltantes." };
    }

    await ExamDeviceLock.deleteOne({ sessionId, deviceToken });
    revalidatePath('/admin/examinations');

    return { success: true, message: "Sesión retirada de la sala en vivo con éxito." };
  } catch (err) {
    console.error("Error removing exam device session:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Permite al Sensei/Tribunal perdonar una salida accidental o desbloquear un dispositivo
 * para que el estudiante pueda continuar si el tribunal lo autoriza.
 */
export async function resetStudentDeviceLock(sessionId, deviceToken, unlockReason = '') {
  try {
    await dbConnect();
    const record = await ExamDeviceLock.findOne({ sessionId, deviceToken });
    if (!record) {
      return { success: false, error: "Registro de dispositivo no encontrado." };
    }

    const updateQuery = { sessionId, $or: [{ deviceToken }] };
    if (record.fingerprint) updateQuery.$or.push({ fingerprint: record.fingerprint });
    if (record.studentName && record.studentDojo) {
      updateQuery.$or.push({ studentName: record.studentName, studentDojo: record.studentDojo });
    }

    await ExamDeviceLock.updateMany(
      updateQuery,
      {
        status: 'active',
        lockedAt: null,
        securityViolationsCount: 0,
        reason: unlockReason ? `Desbloqueado por Sensei: ${unlockReason}` : 'Desbloqueado administrativamente',
        lastPingAt: new Date()
      }
    );

    return { success: true, message: "Aspirante desbloqueado con éxito." };
  } catch (err) {
    console.error("Error resetting student device lock:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Reporta en tiempo real una falta o bloqueo de seguridad directamente en MongoDB.
 * Asocia la Huella Digital de Hardware y la IP real del servidor.
 */
export async function reportSecurityViolationAction(data) {
  try {
    await dbConnect();
    let { sessionId, deviceToken, fingerprint, ip, userAgent, reason, isLockout, violationsCount, studentName, studentDojo } = data || {};

    // Extracción forzada de headers reales en el servidor si no fueron provistos
    if (!ip || !userAgent) {
      try {
        const headerStore = await headers();
        if (!ip) {
          ip = headerStore.get('x-forwarded-for')?.split(',')[0]?.trim() || headerStore.get('x-real-ip') || '';
        }
        if (!userAgent) {
          userAgent = headerStore.get('user-agent') || '';
        }
      } catch (err) {
        void err;
      }
    }

    if (!sessionId || (!deviceToken && !fingerprint && !studentName)) {
      return { success: false, error: "Faltan parámetros requeridos." };
    }

    // 1. Buscar primero por deviceToken
    let record = deviceToken ? await ExamDeviceLock.findOne({ sessionId, deviceToken }) : null;

    // 2. Fallback a huella digital física si borró cookies
    if (!record && fingerprint) {
      record = await ExamDeviceLock.findOne({ sessionId, fingerprint });
    }

    // 3. Fallback a identidad del estudiante si ya ingresó nombre y dojo
    if (!record && studentName && studentDojo) {
      const escapedName = studentName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      record = await ExamDeviceLock.findOne({
        sessionId,
        studentName: { $regex: new RegExp(`^${escapedName}$`, 'i') },
        studentDojo: studentDojo.trim()
      });
    }

    if (!record) {
      record = new ExamDeviceLock({
        sessionId,
        deviceToken: deviceToken || 'unknown',
        fingerprint: fingerprint || '',
        ip: ip || '',
        userAgent: userAgent || '',
        status: isLockout ? 'locked_by_security' : 'active',
        securityViolationsCount: violationsCount || 1,
        startedAt: new Date(),
        lockedAt: isLockout ? new Date() : null,
        reason: reason || '',
        studentName: studentName?.trim() || '',
        studentDojo: studentDojo?.trim() || ''
      });
    } else {
      record.securityViolationsCount = violationsCount || (record.securityViolationsCount + 1);
      if (isLockout) {
        record.status = 'locked_by_security';
        record.lockedAt = new Date();
        record.reason = reason || 'Bloqueo registrado en el servidor por infracción del protocolo de seguridad';
      }
      if (fingerprint && !record.fingerprint) record.fingerprint = fingerprint;
      if (deviceToken) record.deviceToken = deviceToken;
      if (ip) record.ip = ip;
      if (userAgent) record.userAgent = userAgent;
      if (studentName) record.studentName = studentName.trim();
      if (studentDojo) record.studentDojo = studentDojo.trim();
    }

    await record.save();

    return { success: true, status: record.status };
  } catch (err) {
    console.error("Error reporting security violation:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Recibe y procesa el examen completado por un estudiante.
 * Autocalifica preguntas de selección única y asociar términos.
 */
export async function submitStudentExam(data) {
  try {
    await dbConnect();

    const { 
      sessionId, 
      studentName, 
      studentDojo, 
      studentRank, 
      answers, 
      timeSpentSeconds, 
      isAutoSubmitted,
      securityViolationsCount,
      closedBySecurity,
      securityReport
    } = data;

    if (!studentName?.trim() || !studentDojo?.trim()) {
      return { success: false, error: "El nombre del alumno y el Dojo son obligatorios." };
    }

    const session = await ExaminationSession.findById(sessionId).lean();
    if (!session || session.status === 'closed') {
      return { success: false, error: "La convocatoria ha cerrado o no está disponible." };
    }

    // Verificar si ya existe una entrega previa de este estudiante en esta misma sesión
    const escapedName = studentName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existingSubmission = await ExamSubmission.findOne({
      sessionId: session._id,
      studentName: { $regex: new RegExp(`^${escapedName}$`, 'i') },
      studentDojo: studentDojo.trim()
    });
    if (existingSubmission) {
      return { 
        success: false, 
        error: "Ya se ha registrado una entrega previa de este aspirante en esta convocatoria. No está permitido enviar más de una vez." 
      };
    }

    const writtenExam = await WrittenExam.findById(session.writtenExamId).lean();
    if (!writtenExam) {
      return { success: false, error: "El examen base no está disponible." };
    }

    const questionsMap = {};
    let totalMaxPossibleScore = 0;
    (writtenExam.questions || []).forEach(q => {
      questionsMap[q.id] = q;
      // Cada término en Asocie vale 1 punto por cada acierto. Demás preguntas: valor configurado por el Sensei.
      let qPoints = 1;
      if (q.type === 'matching') {
        qPoints = (q.leftTerms && q.leftTerms.length > 0) ? q.leftTerms.length : (Number(q.points) > 0 ? Number(q.points) : 1);
      } else {
        qPoints = Number(q.points) > 0 ? Number(q.points) : 1;
      }
      totalMaxPossibleScore += qPoints;
    });

    let autoScore = 0;

    const processedAnswers = (answers || []).map(ans => {
      const q = questionsMap[ans.questionId];
      if (!q) return ans;
      // No duplicar imágenes base64 pesadas en cada entrega (se resuelven desde WrittenExam al abrir el detalle)
      const lightweightImageUrl = (q.imageUrl && !String(q.imageUrl).startsWith('data:')) ? q.imageUrl : '';

      // 1. Selección Única: Autocalificado según los puntos configurados
      if (q.type === 'single_choice') {
        const qPoints = Number(q.points) > 0 ? Number(q.points) : 1;
        const isCorrect = ans.selectedOptionIndex === q.correctOptionIndex;
        const earned = isCorrect ? qPoints : 0;
        autoScore += earned;
        return {
          questionId: ans.questionId,
          questionType: q.type,
          questionText: q.text,
          imageUrl: lightweightImageUrl,
          options: q.options || [],
          correctOptionIndex: q.correctOptionIndex,
          selectedOptionIndex: ans.selectedOptionIndex,
          isCorrect,
          isGraded: true,
          earnedPoints: earned,
          maxPoints: qPoints
        };
      }

      // 2. Asociar Términos: Vale 1 punto cada término que se asocie
      if (q.type === 'matching') {
        const studentMatches = ans.matchingMatches || [];
        const totalTerms = (q.leftTerms && q.leftTerms.length > 0) ? q.leftTerms.length : 1;
        let correctMatchesCount = 0;

        (q.correctMatches || []).forEach(officialMatch => {
          const found = studentMatches.find(sm => sm.leftIndex === officialMatch.leftIndex && sm.rightIndex === officialMatch.rightIndex);
          if (found) correctMatchesCount++;
        });

        // 1 punto por cada término correcto
        autoScore += correctMatchesCount;

        return {
          questionId: ans.questionId,
          questionType: q.type,
          questionText: q.text,
          imageUrl: lightweightImageUrl,
          leftTerms: q.leftTerms || [],
          topTerms: q.topTerms || [],
          correctMatches: q.correctMatches || [],
          matchingMatches: studentMatches,
          isCorrect: correctMatchesCount === totalTerms,
          isGraded: true,
          earnedPoints: correctMatchesCount,
          maxPoints: totalTerms,
          senseiComments: ''
        };
      }

      // 3. Respuesta corta o larga: Se calificará en una cajita con la cantidad de puntos obtenidos
      const qPoints = Number(q.points) > 0 ? Number(q.points) : 1;
      return {
        questionId: ans.questionId,
        questionType: q.type,
        questionText: q.text,
        imageUrl: lightweightImageUrl,
        writtenAnswer: ans.writtenAnswer || '',
        isCorrect: null,
        isGraded: false,
        earnedPoints: 0,
        maxPoints: qPoints,
        senseiComments: ''
      };
    });

    const calculatedPercentage = totalMaxPossibleScore > 0 
      ? Math.min(100, Math.max(0, Math.round((autoScore / totalMaxPossibleScore) * 100))) 
      : 0;

    const minPassing = Number(writtenExam.passingPercentage) > 0 ? Number(writtenExam.passingPercentage) : (Number(session.passingPercentage) > 0 ? Number(session.passingPercentage) : 70);
    const weight = Number(writtenExam.weightPercentage) > 0 ? Number(writtenExam.weightPercentage) : (Number(session.weightPercentage) > 0 ? Number(session.weightPercentage) : 15);
    const weightedScore = Math.round((calculatedPercentage / 100) * weight * 100) / 100;

    const submission = new ExamSubmission({
      sessionId: session._id,
      sessionTitle: session.title,
      writtenExamId: writtenExam._id,
      studentName: studentName.trim(),
      studentDojo: studentDojo.trim(),
      studentRank: (studentRank && studentRank.trim()) || writtenExam.targetRanks || writtenExam.name || session.writtenExamName || '',
      answers: processedAnswers,
      autoScore: Math.round(autoScore * 100) / 100,
      manualScore: 0,
      totalScore: Math.round(autoScore * 100) / 100,
      maxPossibleScore: totalMaxPossibleScore || 1,
      percentage: calculatedPercentage,
      passingPercentage: minPassing,
      weightPercentage: weight,
      weightedScore: weightedScore,
      timeSpentSeconds: Math.max(0, parseInt(timeSpentSeconds, 10) || 0),
      isAutoSubmitted: Boolean(isAutoSubmitted),
      securityViolationsCount: Math.max(0, parseInt(securityViolationsCount, 10) || 0),
      closedBySecurity: Boolean(closedBySecurity),
      securityReport: securityReport?.trim() || '',
      status: 'submitted',
      submittedAt: new Date()
    });

    await submission.save();

    // Actualizar el estado del dispositivo y huella de hardware en el servidor para bloquear reintentos
    const { deviceToken, fingerprint } = data || {};
    const lockFilter = { sessionId: session._id, $or: [] };
    if (deviceToken) lockFilter.$or.push({ deviceToken });
    if (fingerprint) lockFilter.$or.push({ fingerprint });
    if (studentName && studentDojo) {
      const escapedName = studentName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      lockFilter.$or.push({
        studentName: { $regex: new RegExp(`^${escapedName}$`, 'i') },
        studentDojo: studentDojo.trim()
      });
    }

    if (lockFilter.$or.length > 0) {
      await ExamDeviceLock.updateMany(
        lockFilter,
        {
          status: closedBySecurity ? 'locked_by_security' : 'submitted',
          submittedAt: new Date(),
          lockedAt: closedBySecurity ? new Date() : null,
          reason: securityReport || (closedBySecurity ? 'Cerrado por protocolo de seguridad' : 'Entregado con éxito'),
          securityViolationsCount: Math.max(0, parseInt(securityViolationsCount, 10) || 0),
          studentName: studentName.trim(),
          studentDojo: studentDojo.trim(),
          fingerprint: fingerprint || ''
        }
      );
    }

    revalidatePath('/admin/examinations');

    return {
      success: true,
      submissionId: submission._id.toString(),
      studentName: submission.studentName
    };
  } catch (err) {
    console.error("Error submitting student exam:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Versión ligera y ultrarrápida para la Bandeja de Entregas / Resultados:
 * Omite el arreglo pesado `answers` (que puede contener imágenes base64 de cientos de KB por alumno)
 * y aprovecha el índice { sessionId: 1, submittedAt: -1 } para responder en <500ms.
 */
export async function getExamSubmissionsSummary(sessionId) {
  try {
    await dbConnect();
    const rawSessionId = String(sessionId || '').trim();
    if (!rawSessionId) return [];

    const query = /^[0-9a-fA-F]{24}$/.test(rawSessionId)
      ? { sessionId: new mongoose.Types.ObjectId(rawSessionId) }
      : { sessionId: rawSessionId };

    let submissions = await ExamSubmission.find(query)
      .select('-answers')
      .sort({ submittedAt: -1 })
      .lean();

    // Fallback por si algún documento histórico guardó sessionId como string en lugar de ObjectId
    if (submissions.length === 0 && /^[0-9a-fA-F]{24}$/.test(rawSessionId)) {
      submissions = await ExamSubmission.find({ sessionId: rawSessionId })
        .select('-answers')
        .sort({ submittedAt: -1 })
        .lean();
    }

    if (!submissions || submissions.length === 0) return [];

    const writtenExamIds = [...new Set(
      submissions
        .map(s => (s.writtenExamId ? String(s.writtenExamId) : ''))
        .filter(id => /^[0-9a-fA-F]{24}$/.test(id))
    )];
    const writtenExams = writtenExamIds.length > 0
      ? await WrittenExam.find({ _id: { $in: writtenExamIds } })
          .select('passingPercentage weightPercentage')
          .lean()
      : [];
    const examsMap = {};
    writtenExams.forEach(we => {
      examsMap[String(we._id)] = we;
    });

    const toIsoSafe = (val) => {
      if (!val) return null;
      if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString();
      const d = new Date(val);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    };

    return submissions.map(s => {
      const baseExam = s.writtenExamId ? examsMap[String(s.writtenExamId)] : null;
      const effectiveMaxPossible = Number(s.maxPossibleScore) || 100;
      const minPassing = Number(baseExam?.passingPercentage) > 0
        ? Number(baseExam.passingPercentage)
        : (Number(s.passingPercentage) || 70);
      const weight = Number(baseExam?.weightPercentage) > 0
        ? Number(baseExam.weightPercentage)
        : (Number(s.weightPercentage) || 15);
      const totalScoreVal = Number(s.totalScore) || 0;
      const effectivePercentage = effectiveMaxPossible > 0
        ? Math.min(100, Math.max(0, Math.round((totalScoreVal / effectiveMaxPossible) * 100)))
        : (Number(s.percentage) || 0);
      const weightedScore = Math.round((effectivePercentage / 100) * weight * 100) / 100;

      return {
        id: String(s._id),
        _id: String(s._id),
        sessionId: s.sessionId ? String(s.sessionId) : rawSessionId,
        sessionTitle: String(s.sessionTitle || ''),
        writtenExamId: s.writtenExamId ? String(s.writtenExamId) : '',
        studentName: String(s.studentName || 'Aspirante'),
        studentDojo: String(s.studentDojo || ''),
        studentRank: String(s.studentRank || ''),
        answersLoaded: false,
        answers: [],
        autoScore: Number(s.autoScore) || 0,
        manualScore: Number(s.manualScore) || 0,
        totalScore: totalScoreVal,
        maxPossibleScore: effectiveMaxPossible,
        percentage: effectivePercentage,
        passingPercentage: minPassing,
        weightPercentage: weight,
        weightedScore,
        timeSpentSeconds: Number(s.timeSpentSeconds) || 0,
        isAutoSubmitted: Boolean(s.isAutoSubmitted),
        securityViolationsCount: Number(s.securityViolationsCount) || 0,
        closedBySecurity: Boolean(s.closedBySecurity),
        securityReport: String(s.securityReport || ''),
        status: String(s.status || 'submitted'),
        passed: s.passed ?? null,
        senseiFeedback: String(s.senseiFeedback || ''),
        gradedBy: String(s.gradedBy || ''),
        submittedAt: toIsoSafe(s.submittedAt),
        gradedAt: toIsoSafe(s.gradedAt)
      };
    });
  } catch (err) {
    console.error("Error fetching exam submissions summary:", err);
    throw err;
  }
}

/**
 * Obtiene el detalle completo (con todas las respuestas e imágenes) de UNA sola entrega por _id.
 * Búsqueda O(1) por clave primaria para abrir el calificador instantáneamente.
 */
export async function getExamSubmissionById(submissionId) {
  try {
    await dbConnect();
    const rawId = String(submissionId || '').trim();
    if (!/^[0-9a-fA-F]{24}$/.test(rawId)) return null;

    const s = await ExamSubmission.findById(rawId).lean();
    if (!s) return null;

    const baseExam = s.writtenExamId && /^[0-9a-fA-F]{24}$/.test(String(s.writtenExamId))
      ? await WrittenExam.findById(s.writtenExamId).lean()
      : null;

    const baseQuestionsMap = {};
    (baseExam?.questions || []).forEach(q => {
      if (q?.id) baseQuestionsMap[String(q.id)] = q;
    });

    const toIsoSafe = (val) => {
      if (!val) return null;
      if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString();
      const d = new Date(val);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    };

    const sanitizeMatches = (arr) =>
      Array.isArray(arr)
        ? arr
            .filter(m => m && typeof m === 'object')
            .map(m => ({
              leftIndex: Number(m.leftIndex),
              rightIndex: Number(m.rightIndex)
            }))
        : [];

    let calculatedMaxPossible = 0;
    const enrichedAnswers = (s.answers || []).map((ans, ansIdx) => {
      const qId = String(ans?.questionId || `q-${ansIdx}`);
      const baseQ = baseQuestionsMap[qId];
      const qPoints = baseQ
        ? (baseQ.type === 'matching'
            ? ((baseQ.leftTerms && baseQ.leftTerms.length > 0) ? baseQ.leftTerms.length : 1)
            : (Number(baseQ.points) > 0 ? Number(baseQ.points) : 1))
        : (Number(ans?.maxPoints) > 0 ? Number(ans.maxPoints) : 1);
      calculatedMaxPossible += qPoints;

      const rawOptions = (Array.isArray(ans?.options) && ans.options.length > 0) ? ans.options : (baseQ?.options || []);
      const rawLeft = (Array.isArray(ans?.leftTerms) && ans.leftTerms.length > 0) ? ans.leftTerms : (baseQ?.leftTerms || []);
      const rawTop = (Array.isArray(ans?.topTerms) && ans.topTerms.length > 0) ? ans.topTerms : (baseQ?.topTerms || []);
      const rawCorrectMatches = (Array.isArray(ans?.correctMatches) && ans.correctMatches.length > 0)
        ? ans.correctMatches
        : (baseQ?.correctMatches || []);

      return {
        questionId: qId,
        questionType: String(ans?.questionType || baseQ?.type || 'short_answer'),
        questionText: String(ans?.questionText || baseQ?.text || ''),
        imageUrl: String(ans?.imageUrl || baseQ?.imageUrl || ''),
        options: rawOptions.map(o => String(o ?? '')),
        correctOptionIndex: ans?.correctOptionIndex ?? baseQ?.correctOptionIndex ?? null,
        selectedOptionIndex: ans?.selectedOptionIndex ?? null,
        writtenAnswer: String(ans?.writtenAnswer || ''),
        leftTerms: rawLeft.map(t => String(t ?? '')),
        topTerms: rawTop.map(t => String(t ?? '')),
        correctMatches: sanitizeMatches(rawCorrectMatches),
        matchingMatches: sanitizeMatches(ans?.matchingMatches),
        isCorrect: ans?.isCorrect ?? null,
        isGraded: Boolean(
          ans?.isGraded ||
          (typeof ans?.earnedPoints === 'number' && (ans.earnedPoints > 0 || ans.isCorrect !== null || Boolean(ans.senseiComments)))
        ),
        earnedPoints: typeof ans?.earnedPoints === 'number' ? ans.earnedPoints : 0,
        maxPoints: qPoints,
        senseiComments: String(ans?.senseiComments || '')
      };
    });

    const effectiveMaxPossible = calculatedMaxPossible > 0 ? calculatedMaxPossible : (Number(s.maxPossibleScore) || s.answers?.length || 100);
    const minPassing = Number(baseExam?.passingPercentage) > 0
      ? Number(baseExam.passingPercentage)
      : (Number(s.passingPercentage) || 70);
    const weight = Number(baseExam?.weightPercentage) > 0
      ? Number(baseExam.weightPercentage)
      : (Number(s.weightPercentage) || 15);
    const totalScoreVal = Number(s.totalScore) || 0;
    const effectivePercentage = effectiveMaxPossible > 0
      ? Math.min(100, Math.max(0, Math.round((totalScoreVal / effectiveMaxPossible) * 100)))
      : (Number(s.percentage) || 0);
    const weightedScore = Math.round((effectivePercentage / 100) * weight * 100) / 100;

    return {
      id: String(s._id),
      _id: String(s._id),
      sessionId: s.sessionId ? String(s.sessionId) : '',
      sessionTitle: String(s.sessionTitle || ''),
      writtenExamId: s.writtenExamId ? String(s.writtenExamId) : '',
      studentName: String(s.studentName || 'Aspirante'),
      studentDojo: String(s.studentDojo || ''),
      studentRank: String(s.studentRank || ''),
      answersLoaded: true,
      answers: enrichedAnswers,
      autoScore: Number(s.autoScore) || 0,
      manualScore: Number(s.manualScore) || 0,
      totalScore: totalScoreVal,
      maxPossibleScore: effectiveMaxPossible,
      percentage: effectivePercentage,
      passingPercentage: minPassing,
      weightPercentage: weight,
      weightedScore,
      timeSpentSeconds: Number(s.timeSpentSeconds) || 0,
      isAutoSubmitted: Boolean(s.isAutoSubmitted),
      securityViolationsCount: Number(s.securityViolationsCount) || 0,
      closedBySecurity: Boolean(s.closedBySecurity),
      securityReport: String(s.securityReport || ''),
      status: String(s.status || 'submitted'),
      passed: s.passed ?? null,
      senseiFeedback: String(s.senseiFeedback || ''),
      gradedBy: String(s.gradedBy || ''),
      submittedAt: toIsoSafe(s.submittedAt),
      gradedAt: toIsoSafe(s.gradedAt)
    };
  } catch (err) {
    console.error("Error fetching single exam submission:", err);
    throw err;
  }
}

/**
 * Obtiene todas las entregas recibidas para una convocatoria de examinación.
 */
export async function getExamSubmissions(sessionId) {
  try {
    await dbConnect();
    const rawSessionId = String(sessionId || '').trim();
    if (!rawSessionId) return [];

    const orClauses = [{ sessionId: rawSessionId }];
    if (/^[0-9a-fA-F]{24}$/.test(rawSessionId)) {
      orClauses.unshift({ sessionId: new mongoose.Types.ObjectId(rawSessionId) });
    }

    const submissions = await ExamSubmission.find({ $or: orClauses })
      .sort({ submittedAt: -1 })
      .lean();
    if (!submissions || submissions.length === 0) return [];

    // Cargar los exámenes escritos base vinculados (filtrando solo ObjectIds válidos para evitar CastError)
    const writtenExamIds = [...new Set(
      submissions
        .map(s => (s.writtenExamId ? String(s.writtenExamId) : ''))
        .filter(id => /^[0-9a-fA-F]{24}$/.test(id))
    )];
    const writtenExams = writtenExamIds.length > 0
      ? await WrittenExam.find({ _id: { $in: writtenExamIds } }).lean()
      : [];
    const examsMap = {};
    writtenExams.forEach(we => {
      examsMap[String(we._id)] = we;
    });

    const toIsoSafe = (val) => {
      if (!val) return null;
      if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val.toISOString();
      const d = new Date(val);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    };

    const sanitizeMatches = (arr) =>
      Array.isArray(arr)
        ? arr
            .filter(m => m && typeof m === 'object')
            .map(m => ({
              leftIndex: Number(m.leftIndex),
              rightIndex: Number(m.rightIndex)
            }))
        : [];

    return submissions.map(s => {
      const baseExam = s.writtenExamId ? examsMap[String(s.writtenExamId)] : null;
      const baseQuestionsMap = {};
      (baseExam?.questions || []).forEach(q => {
        if (q?.id) baseQuestionsMap[String(q.id)] = q;
      });

      let calculatedMaxPossible = 0;
      const enrichedAnswers = (s.answers || []).map((ans, ansIdx) => {
        const qId = String(ans?.questionId || `q-${ansIdx}`);
        const baseQ = baseQuestionsMap[qId];
        const qPoints = baseQ
          ? (baseQ.type === 'matching'
              ? ((baseQ.leftTerms && baseQ.leftTerms.length > 0) ? baseQ.leftTerms.length : 1)
              : (Number(baseQ.points) > 0 ? Number(baseQ.points) : 1))
          : (Number(ans?.maxPoints) > 0 ? Number(ans.maxPoints) : 1);
        calculatedMaxPossible += qPoints;

        const rawOptions = (Array.isArray(ans?.options) && ans.options.length > 0) ? ans.options : (baseQ?.options || []);
        const rawLeft = (Array.isArray(ans?.leftTerms) && ans.leftTerms.length > 0) ? ans.leftTerms : (baseQ?.leftTerms || []);
        const rawTop = (Array.isArray(ans?.topTerms) && ans.topTerms.length > 0) ? ans.topTerms : (baseQ?.topTerms || []);
        const rawCorrectMatches = (Array.isArray(ans?.correctMatches) && ans.correctMatches.length > 0)
          ? ans.correctMatches
          : (baseQ?.correctMatches || []);

        // Objeto 100% plano (sin ObjectId anidados que rompen la serialización de Next.js)
        return {
          questionId: qId,
          questionType: String(ans?.questionType || baseQ?.type || 'short_answer'),
          questionText: String(ans?.questionText || baseQ?.text || ''),
          imageUrl: String(ans?.imageUrl || baseQ?.imageUrl || ''),
          options: rawOptions.map(o => String(o ?? '')),
          correctOptionIndex: ans?.correctOptionIndex ?? baseQ?.correctOptionIndex ?? null,
          selectedOptionIndex: ans?.selectedOptionIndex ?? null,
          writtenAnswer: String(ans?.writtenAnswer || ''),
          leftTerms: rawLeft.map(t => String(t ?? '')),
          topTerms: rawTop.map(t => String(t ?? '')),
          correctMatches: sanitizeMatches(rawCorrectMatches),
          matchingMatches: sanitizeMatches(ans?.matchingMatches),
          isCorrect: ans?.isCorrect ?? null,
          isGraded: Boolean(
            ans?.isGraded ||
            (typeof ans?.earnedPoints === 'number' && (ans.earnedPoints > 0 || ans.isCorrect !== null || Boolean(ans.senseiComments)))
          ),
          earnedPoints: typeof ans?.earnedPoints === 'number' ? ans.earnedPoints : 0,
          maxPoints: qPoints,
          senseiComments: String(ans?.senseiComments || '')
        };
      });

      const effectiveMaxPossible = calculatedMaxPossible > 0 ? calculatedMaxPossible : (Number(s.maxPossibleScore) || s.answers?.length || 100);
      const minPassing = Number(baseExam?.passingPercentage) > 0
        ? Number(baseExam.passingPercentage)
        : (Number(s.passingPercentage) || 70);
      const weight = Number(baseExam?.weightPercentage) > 0
        ? Number(baseExam.weightPercentage)
        : (Number(s.weightPercentage) || 15);
      const totalScoreVal = Number(s.totalScore) || 0;
      const effectivePercentage = effectiveMaxPossible > 0
        ? Math.min(100, Math.max(0, Math.round((totalScoreVal / effectiveMaxPossible) * 100)))
        : (Number(s.percentage) || 0);
      const weightedScore = Math.round((effectivePercentage / 100) * weight * 100) / 100;

      return {
        id: String(s._id),
        _id: String(s._id),
        sessionId: s.sessionId ? String(s.sessionId) : rawSessionId,
        sessionTitle: String(s.sessionTitle || ''),
        writtenExamId: s.writtenExamId ? String(s.writtenExamId) : '',
        studentName: String(s.studentName || 'Aspirante'),
        studentDojo: String(s.studentDojo || ''),
        studentRank: String(s.studentRank || ''),
        answers: enrichedAnswers,
        autoScore: Number(s.autoScore) || 0,
        manualScore: Number(s.manualScore) || 0,
        totalScore: totalScoreVal,
        maxPossibleScore: effectiveMaxPossible,
        percentage: effectivePercentage,
        passingPercentage: minPassing,
        weightPercentage: weight,
        weightedScore: weightedScore,
        timeSpentSeconds: Number(s.timeSpentSeconds) || 0,
        isAutoSubmitted: Boolean(s.isAutoSubmitted),
        securityViolationsCount: Number(s.securityViolationsCount) || 0,
        closedBySecurity: Boolean(s.closedBySecurity),
        securityReport: String(s.securityReport || ''),
        status: String(s.status || 'submitted'),
        passed: s.passed ?? null,
        senseiFeedback: String(s.senseiFeedback || ''),
        gradedBy: String(s.gradedBy || ''),
        submittedAt: toIsoSafe(s.submittedAt),
        gradedAt: toIsoSafe(s.gradedAt)
      };
    });
  } catch (err) {
    console.error("Error fetching exam submissions:", err);
    return [];
  }
}

/**
 * Guarda la calificación administrativa o el progreso parcial realizado por el Sensei.
 */
export async function gradeExamSubmission(submissionId, gradingData) {
  try {
    await dbConnect();

    const submission = await ExamSubmission.findById(submissionId);
    if (!submission) {
      return { success: false, error: "Entrega no encontrada en la base de datos." };
    }

    const { answersGrading, senseiFeedback, passed, gradedBy, isPartialProgress } = gradingData || {};

    if (Array.isArray(answersGrading)) {
      submission.answers = submission.answers.map(ans => {
        const plainAns = typeof ans?.toObject === 'function' ? ans.toObject() : { ...ans };
        const update = answersGrading.find(g => String(g.questionId) === String(plainAns.questionId));
        if (update) {
          const earned = typeof update.earnedPoints === 'number' && !Number.isNaN(update.earnedPoints)
            ? Math.max(0, update.earnedPoints)
            : (plainAns.earnedPoints || 0);
          return {
            ...plainAns,
            earnedPoints: earned,
            senseiComments: update.senseiComments ?? plainAns.senseiComments ?? '',
            isCorrect: earned > 0,
            isGraded: update.isGraded ?? true
          };
        }
        return plainAns;
      });
    }

    // Sincronizar maxPoints exactos configurados en el examen
    const writtenExam = submission.writtenExamId && /^[0-9a-fA-F]{24}$/.test(String(submission.writtenExamId))
      ? await WrittenExam.findById(submission.writtenExamId).lean()
      : null;
    const examQuestionsMap = {};
    (writtenExam?.questions || []).forEach(q => {
      if (q?.id) examQuestionsMap[String(q.id)] = q;
    });

    let totalScore = 0;
    let totalMaxPossible = 0;
    let manualScore = 0;
    let autoScore = 0;
    submission.answers = submission.answers.map(a => {
      const plainA = typeof a?.toObject === 'function' ? a.toObject() : { ...a };
      const q = examQuestionsMap[String(plainA.questionId)];
      const qPoints = q
        ? (q.type === 'matching'
            ? ((q.leftTerms && q.leftTerms.length > 0) ? q.leftTerms.length : 1)
            : (Number(q.points) > 0 ? Number(q.points) : 1))
        : (Number(plainA.maxPoints) > 0 ? Number(plainA.maxPoints) : 1);

      const earned = Math.min(qPoints, Math.max(0, Number(plainA.earnedPoints) || 0));
      totalScore += earned;
      totalMaxPossible += qPoints;
      if (plainA.questionType === 'single_choice' || plainA.questionType === 'matching') {
        autoScore += earned;
      } else {
        manualScore += earned;
      }

      return {
        ...plainA,
        earnedPoints: earned,
        maxPoints: qPoints
      };
    });

    const max = totalMaxPossible > 0 ? totalMaxPossible : (submission.maxPossibleScore || submission.answers.length || 1);
    const percentage = Math.min(100, Math.max(0, Math.round((totalScore / max) * 100)));

    const minPassing = Number(writtenExam?.passingPercentage) > 0
      ? Number(writtenExam.passingPercentage)
      : (submission.passingPercentage || 70);
    const weight = Number(writtenExam?.weightPercentage) > 0
      ? Number(writtenExam.weightPercentage)
      : (submission.weightPercentage || 15);
    const weightedScore = Math.round((percentage / 100) * weight * 100) / 100;

    submission.autoScore = Math.round(autoScore * 100) / 100;
    submission.manualScore = Math.round(manualScore * 100) / 100;
    submission.totalScore = Math.round(totalScore * 100) / 100;
    submission.maxPossibleScore = max;
    submission.percentage = percentage;
    submission.passingPercentage = minPassing;
    submission.weightPercentage = weight;
    submission.weightedScore = weightedScore;

    if (senseiFeedback !== undefined) {
      submission.senseiFeedback = senseiFeedback?.trim() || '';
    }
    submission.gradedBy = gradedBy?.trim() || submission.gradedBy || 'Tribunal Examinador';

    if (isPartialProgress) {
      // Guardado de progreso parcial: no altera resolución final (aprobado/reprobado) y marca status como partially_graded
      submission.status = 'partially_graded';
    } else {
      // Calificación final asentada
      submission.status = 'graded';
      submission.passed = passed !== undefined && passed !== null ? Boolean(passed) : percentage >= minPassing;
      submission.gradedAt = new Date();
    }

    await submission.save();
    revalidatePath('/admin/examinations');
    revalidatePath('/admin/examinations/written');

    return {
      success: true,
      isPartialProgress: Boolean(isPartialProgress),
      submission: {
        id: submission._id.toString(),
        _id: submission._id.toString(),
        totalScore: submission.totalScore,
        maxPossibleScore: submission.maxPossibleScore,
        percentage: submission.percentage,
        passingPercentage: submission.passingPercentage,
        weightPercentage: submission.weightPercentage,
        weightedScore: submission.weightedScore,
        status: submission.status,
        passed: submission.passed,
        senseiFeedback: submission.senseiFeedback
      }
    };
  } catch (err) {
    console.error("Error grading exam submission:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Elimina una entrega individual de examen de la base de datos.
 */
export async function deleteExamSubmission(submissionId) {
  try {
    await dbConnect();
    const submission = await ExamSubmission.findByIdAndDelete(submissionId);
    if (!submission) {
      return { success: false, error: "La entrega solicitada no existe o ya fue eliminada." };
    }

    revalidatePath('/admin/examinations');
    return { success: true };
  } catch (err) {
    console.error("Error deleting exam submission:", err);
    return { success: false, error: err.message };
  }
}

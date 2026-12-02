'use client';

import { flushUniversalOutbox } from './iskfUniversalDb';
import { flushWrittenGradingOutbox } from './writtenExamsDb';

// Server Actions registradas para reenvío automático desde Dexie Outbox
import {
  createStudent,
  updateStudent,
  deleteStudent,
  toggleStudentExamPromotion,
  toggleAllStudentsExamPromotion
} from '../actions/students';
import {
  submitStudentExam,
  createWrittenExam,
  updateWrittenExam,
  deleteWrittenExam,
  saveExamQuestions
} from '../actions/examinations';
import {
  createExamSyllabus,
  updateExamSyllabus,
  deleteExamSyllabus,
  updateSyllabusTechnicalAspects
} from '../actions/syllabi';
import { saveExamGradeConfig } from '../actions/gradeConfig';
import { saveExamCostConfig, saveSenseiDojoExamCost } from '../actions/examCosts';
import { createEvent, updateEvent, deleteEvent } from '../actions/events';
import { createEntity, updateEntity, deleteEntity } from '../actions/entities';
import {
  createDojo,
  updateDojo,
  deleteDojo,
  createUser,
  updateUserRole,
  updateUserStatus
} from '../../app/admin/actions';
import {
  saveConsolidatedVerdict,
  saveCallSchedules,
  updateExamCallMaxPerTanda
} from '../actions/technicalExams';

function buildFormDataFromObject(obj = {}) {
  const fd = new FormData();
  Object.entries(obj || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null) {
      fd.append(k, String(v));
    }
  });
  return fd;
}

/**
 * Registro central de ejecutores para reproducir cualquier escritura pendiente
 * almacenada en Dexie (`ISKFUniversalSyncDB.writeOutbox`) cuando vuelve la conexión.
 */
export const UNIVERSAL_OUTBOX_EXECUTORS = {
  // Estudiantes
  'students:create': (p) => createStudent(p),
  'students:update': (p) => updateStudent(p.id, p.data),
  'students:delete': (p) => deleteStudent(p.id),
  'students:togglePromotion': (p) => toggleStudentExamPromotion(p.studentId, p.isPromoted),
  'students:toggleAllPromotion': (p) => toggleAllStudentsExamPromotion(p.dojoId, p.isPromoted, p.studentIds),

  // Exámenes Escritos (Alumno + Banco)
  'examinations:submitStudentExam': (p) => submitStudentExam(p),
  'examinations:createWrittenExam': (p) => createWrittenExam(p),
  'examinations:updateWrittenExam': (p) => updateWrittenExam(p.id, p.data),
  'examinations:deleteWrittenExam': (p) => deleteWrittenExam(p.id),
  'examinations:saveExamQuestions': (p) => saveExamQuestions(p.examId, p.questions),

  // Temarios Técnicos (ISKF)
  'syllabi:create': (p) => createExamSyllabus(p),
  'syllabi:update': (p) => updateExamSyllabus(p.id, p.data),
  'syllabi:delete': (p) => deleteExamSyllabus(p.id),
  'syllabi:updateAspects': (p) => updateSyllabusTechnicalAspects(p.syllabusId, p.technicalAspects),

  // Notas Mínimas y Costos de Examen
  'gradeConfig:save': (p) => saveExamGradeConfig(p),
  'examCosts:saveGlobal': (p) => saveExamCostConfig(p.payload, p.userEmail),
  'examCosts:saveSenseiDojo': (p) => saveSenseiDojoExamCost(p),

  // Calendario de Eventos (reconstruye FormData desde JSON plano)
  'events:create': (p) => createEvent(buildFormDataFromObject(p.formFields)),
  'events:update': (p) => updateEvent(p.id, buildFormDataFromObject(p.formFields)),
  'events:delete': (p) => deleteEvent(p.id),

  // Entidades
  'entities:create': (p) => createEntity(p),
  'entities:update': (p) => updateEntity(p.id, p.data),
  'entities:delete': (p) => deleteEntity(p.id),

  // Dojos y Usuarios
  'dojos:create': (p) => createDojo(p),
  'dojos:update': (p) => updateDojo(p.id, p.data),
  'dojos:delete': (p) => deleteDojo(p.id),
  'users:create': (p) => createUser(p),
  'users:updateRole': (p) => updateUserRole(p.userId, p.newRole),
  'users:updateStatus': (p) => updateUserStatus(p.userId, p.isActive),

  // Exámenes Técnicos (Dictámenes y Bloques)
  'technicalExams:saveConsolidatedVerdict': (p) => saveConsolidatedVerdict(p),
  'technicalExams:saveCallSchedules': (p) => saveCallSchedules(p),
  'technicalExams:updateMaxPerTanda': (p) => updateExamCallMaxPerTanda(p)
};

/**
 * Ejecuta una sincronización completa de todas las colas Dexie pendientes (universal + revisiones escritas).
 */
export async function flushAllUniversalOutboxes() {
  const [universalRes, gradingRes] = await Promise.all([
    flushUniversalOutbox(UNIVERSAL_OUTBOX_EXECUTORS),
    flushWrittenGradingOutbox().catch(() => ({ flushedCount: 0, remainingCount: 0 }))
  ]);

  return {
    flushedCount: (universalRes?.flushedCount || 0) + (gradingRes?.flushedCount || 0),
    remainingCount: (universalRes?.remainingCount || 0) + (gradingRes?.remainingCount || 0),
    failedCount: universalRes?.failedCount || 0,
    syncedModules: universalRes?.syncedModules || []
  };
}

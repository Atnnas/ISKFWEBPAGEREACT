'use client';

import Dexie from 'dexie';

/**
 * Base de datos local IndexedDB (Dexie) para el Padrón de Alumnos del Dojo (/admin/students).
 * - `rosters`: lista liviana de estudiantes por dojo (sin base64 pesados) para renderizado instantáneo (0ms).
 * - `photos`: caché individual de fotos por `studentId` + `updatedAt`, evitando re-descargar 2+ MB en cada carga.
 */
class StudentsRosterDexie extends Dexie {
  constructor() {
    super('ISKFStudentsRosterDB');
    this.version(1).stores({
      rosters: 'dojoId, savedAt',
      photos: 'studentId, dojoId, updatedAt'
    });
  }
}

let dbInstance = null;

function getDb() {
  if (typeof window === 'undefined') return null;
  if (!dbInstance) {
    dbInstance = new StudentsRosterDexie();
  }
  return dbInstance;
}

/**
 * Obtiene el padrón liviano en caché para un dojo.
 */
export async function getCachedRosterFromDexie(dojoId) {
  const db = getDb();
  if (!db || !dojoId) return null;
  try {
    const entry = await db.rosters.get(String(dojoId));
    return entry?.students || null;
  } catch (err) {
    console.warn('[Dexie Students] Error leyendo padrón local:', err);
    return null;
  }
}

/**
 * Guarda el padrón liviano en caché para un dojo (siempre sin el blob base64 de `photo`).
 */
export async function saveCachedRosterToDexie(dojoId, students = []) {
  const db = getDb();
  if (!db || !dojoId) return;
  try {
    const lightStudents = (Array.isArray(students) ? students : []).map((s) => {
      const copy = { ...s };
      const hasPhoto = Boolean(copy.hasPhoto || (copy.photo && String(copy.photo).length > 0));
      delete copy.photo;
      copy.hasPhoto = hasPhoto;
      return copy;
    });

    await db.rosters.put({
      dojoId: String(dojoId),
      students: lightStudents,
      savedAt: Date.now()
    });
  } catch (err) {
    console.warn('[Dexie Students] Error guardando padrón local:', err);
  }
}

/**
 * Lee en bloque las fotos cacheadas para un conjunto de studentIds.
 * Retorna un mapa `{ [studentId]: { photo, updatedAt } }`.
 */
export async function getCachedPhotosMapFromDexie(studentIds = []) {
  const db = getDb();
  if (!db || !Array.isArray(studentIds) || studentIds.length === 0) return {};
  try {
    const keys = studentIds.map(String);
    const rows = await db.photos.bulkGet(keys);
    const map = {};
    rows.forEach((row) => {
      if (row && row.studentId && row.photo) {
        map[String(row.studentId)] = {
          photo: row.photo,
          updatedAt: row.updatedAt || ''
        };
      }
    });
    return map;
  } catch (err) {
    console.warn('[Dexie Students] Error leyendo fotos locales:', err);
    return {};
  }
}

/**
 * Guarda en bloque fotos en Dexie.
 * @param {string} dojoId
 * @param {Array<{ studentId: string, photo: string, updatedAt?: string }>} entries
 */
export async function saveCachedPhotosToDexie(dojoId, entries = []) {
  const db = getDb();
  if (!db || !Array.isArray(entries) || entries.length === 0) return;
  try {
    const rows = entries
      .filter((e) => e && e.studentId && e.photo)
      .map((e) => ({
        studentId: String(e.studentId),
        dojoId: String(dojoId || ''),
        photo: String(e.photo),
        updatedAt: String(e.updatedAt || '')
      }));
    if (rows.length > 0) {
      await db.photos.bulkPut(rows);
    }
  } catch (err) {
    console.warn('[Dexie Students] Error guardando fotos locales:', err);
  }
}

/**
 * Elimina la foto cacheada de un estudiante (ej. al borrar alumno o quitar su foto).
 */
export async function deleteCachedPhotoFromDexie(studentId) {
  const db = getDb();
  if (!db || !studentId) return;
  try {
    await db.photos.delete(String(studentId));
  } catch (err) {
    console.warn('[Dexie Students] Error eliminando foto local:', err);
  }
}

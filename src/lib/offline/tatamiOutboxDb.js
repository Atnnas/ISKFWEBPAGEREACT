'use client';

import Dexie from 'dexie';

let dbInstance = null;

function getTatamiDb() {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return null;
  }
  if (!dbInstance) {
    const db = new Dexie('iskf_tatami_outbox_v1');
    db.version(1).stores({
      gradeOutbox: 'key, callId, evaluatorEmail, studentId, [callId+evaluatorEmail], status, updatedAt'
    });
    db.version(2).stores({
      gradeOutbox: 'key, callId, evaluatorEmail, studentId, [callId+evaluatorEmail], status, updatedAt',
      tribunalSnapshots: 'callId, updatedAt'
    });
    dbInstance = db;
  }
  return dbInstance;
}

export function normalizeOutboxScope(callId, evaluatorEmail) {
  return {
    safeCallId: String(callId || 'default').trim(),
    safeEmail: String(evaluatorEmail || 'anonymous').trim().toLowerCase()
  };
}

export function buildOutboxKey(callId, evaluatorEmail, studentId) {
  const { safeCallId, safeEmail } = normalizeOutboxScope(callId, evaluatorEmail);
  return `${safeCallId}::${safeEmail}::${String(studentId || '').trim()}`;
}

function buildSanitizedGradePayload(evalData = {}, meta = {}) {
  return {
    studentId: String(meta.studentId || '').trim(),
    syllabusId: String(meta.syllabusId || evalData.syllabusId || 'general').trim(),
    syllabusName: String(meta.syllabusName || evalData.syllabusName || 'Temario Oficial ISKF').trim(),
    scores: { ...(evalData.scores || {}) },
    techniqueAverages: { ...(evalData.techniqueAverages || {}) },
    observations: { ...(evalData.observations || {}) },
    phaseNotes: { ...(evalData.phaseNotes || {}) },
    phaseAverages: { ...(evalData.phaseAverages || {}) },
    phaseAdjustments: { ...(evalData.phaseAdjustments || {}) },
    phaseScores: { ...(evalData.phaseScores || {}) },
    percentage: Number(evalData.percentage) || 0,
    pointsEarned: Number(evalData.pointsEarned) || 0,
    pointsPossible: Number(evalData.pointsPossible) || 0,
    isPassed: Boolean(evalData.isPassed),
    finalComments: String(evalData.finalComments || evalData.phaseNotes?.promedio_final || ''),
    notes: String(evalData.notes || '')
  };
}

function mergeGradePayloads(prevPayload, nextPayload) {
  if (!prevPayload) return nextPayload;
  return {
    ...prevPayload,
    ...nextPayload,
    scores: { ...(prevPayload.scores || {}), ...(nextPayload.scores || {}) },
    techniqueAverages: { ...(prevPayload.techniqueAverages || {}), ...(nextPayload.techniqueAverages || {}) },
    observations: { ...(prevPayload.observations || {}), ...(nextPayload.observations || {}) },
    phaseNotes: { ...(prevPayload.phaseNotes || {}), ...(nextPayload.phaseNotes || {}) },
    phaseAverages: { ...(prevPayload.phaseAverages || {}), ...(nextPayload.phaseAverages || {}) },
    phaseAdjustments: { ...(prevPayload.phaseAdjustments || {}), ...(nextPayload.phaseAdjustments || {}) },
    phaseScores: { ...(prevPayload.phaseScores || {}), ...(nextPayload.phaseScores || {}) }
  };
}

/**
 * Encola una actualización individual de calificación en IndexedDB con versión monotónica.
 * Nunca bloquea la UI ni pierde cambios si ocurre un envío concurrente.
 */
export async function enqueueGradeUpdate({
  callId,
  evaluatorEmail,
  evaluatorName,
  studentId,
  studentName = '',
  syllabusId = 'general',
  syllabusName = 'Temario Oficial ISKF',
  evalData = {}
}) {
  const db = getTatamiDb();
  if (!db || !studentId) {
    return { ok: false, pendingCount: 0 };
  }

  const { safeCallId, safeEmail } = normalizeOutboxScope(callId, evaluatorEmail);
  const key = buildOutboxKey(safeCallId, safeEmail, studentId);
  const incomingPayload = buildSanitizedGradePayload(evalData, { studentId, syllabusId, syllabusName });

  try {
    const result = await db.transaction('rw', db.gradeOutbox, async () => {
      const existing = await db.gradeOutbox.get(key);
      const nextLocalVersion = (existing?.localVersion || 0) + 1;
      const mergedPayload = mergeGradePayloads(existing?.payload, incomingPayload);

      await db.gradeOutbox.put({
        key,
        callId: safeCallId,
        evaluatorEmail: safeEmail,
        evaluatorName: String(evaluatorName || existing?.evaluatorName || 'Sensei Sinodal'),
        studentId: String(studentId).trim(),
        studentName: String(studentName || existing?.studentName || ''),
        syllabusId: incomingPayload.syllabusId,
        syllabusName: incomingPayload.syllabusName,
        payload: mergedPayload,
        localVersion: nextLocalVersion,
        syncedVersion: existing?.syncedVersion || 0,
        status: 'pending',
        attempts: existing?.attempts || 0,
        lastError: '',
        updatedAt: Date.now(),
        lastSyncedAt: existing?.lastSyncedAt || null
      });

      const allForScope = await db.gradeOutbox
        .where('[callId+evaluatorEmail]')
        .equals([safeCallId, safeEmail])
        .toArray();
      const pendingCount = allForScope.filter(r => r.localVersion > (r.syncedVersion || 0)).length;

      return { ok: true, key, localVersion: nextLocalVersion, pendingCount };
    });

    return result;
  } catch (err) {
    console.warn('Error encolando calificación en Dexie IndexedDB:', err);
    return { ok: false, error: err?.message || 'Error IndexedDB', pendingCount: 0 };
  }
}

/**
 * Encola en una sola transacción IndexedDB las notas de todo un bloque de alumnos.
 */
export async function enqueueBatchGradeUpdates({
  callId,
  evaluatorEmail,
  evaluatorName,
  items = []
}) {
  const db = getTatamiDb();
  if (!db || !Array.isArray(items) || items.length === 0) {
    return { ok: false, pendingCount: 0 };
  }

  const { safeCallId, safeEmail } = normalizeOutboxScope(callId, evaluatorEmail);

  try {
    return await db.transaction('rw', db.gradeOutbox, async () => {
      const now = Date.now();
      for (const item of items) {
        if (!item?.studentId) continue;
        const key = buildOutboxKey(safeCallId, safeEmail, item.studentId);
        const existing = await db.gradeOutbox.get(key);
        const incomingPayload = buildSanitizedGradePayload(item.evalData || item, {
          studentId: item.studentId,
          syllabusId: item.syllabusId,
          syllabusName: item.syllabusName
        });
        const nextLocalVersion = (existing?.localVersion || 0) + 1;
        const mergedPayload = mergeGradePayloads(existing?.payload, incomingPayload);

        await db.gradeOutbox.put({
          key,
          callId: safeCallId,
          evaluatorEmail: safeEmail,
          evaluatorName: String(evaluatorName || existing?.evaluatorName || 'Sensei Sinodal'),
          studentId: String(item.studentId).trim(),
          studentName: String(item.studentName || existing?.studentName || ''),
          syllabusId: incomingPayload.syllabusId,
          syllabusName: incomingPayload.syllabusName,
          payload: mergedPayload,
          localVersion: nextLocalVersion,
          syncedVersion: existing?.syncedVersion || 0,
          status: 'pending',
          attempts: existing?.attempts || 0,
          lastError: '',
          updatedAt: now,
          lastSyncedAt: existing?.lastSyncedAt || null
        });
      }

      const allForScope = await db.gradeOutbox
        .where('[callId+evaluatorEmail]')
        .equals([safeCallId, safeEmail])
        .toArray();
      const pendingCount = allForScope.filter(r => r.localVersion > (r.syncedVersion || 0)).length;

      return { ok: true, pendingCount };
    });
  } catch (err) {
    console.warn('Error encolando lote en Dexie IndexedDB:', err);
    return { ok: false, error: err?.message || 'Error IndexedDB', pendingCount: 0 };
  }
}

/**
 * Obtiene todos los registros guardados en IndexedDB para restaurar estado al abrir/recargar.
 */
export async function getOutboxRecordsForCall({ callId, evaluatorEmail }) {
  const db = getTatamiDb();
  if (!db) return [];
  const { safeCallId, safeEmail } = normalizeOutboxScope(callId, evaluatorEmail);
  try {
    return await db.gradeOutbox
      .where('[callId+evaluatorEmail]')
      .equals([safeCallId, safeEmail])
      .toArray();
  } catch (err) {
    console.warn('Error leyendo Dexie gradeOutbox:', err);
    return [];
  }
}

/**
 * Obtiene el resumen de estado de la cola (pendientes, sincronizados, errores).
 */
export async function getOutboxSummary({ callId, evaluatorEmail }) {
  const records = await getOutboxRecordsForCall({ callId, evaluatorEmail });
  const pendingItems = records.filter(r => r.localVersion > (r.syncedVersion || 0));
  const errorItems = pendingItems.filter(r => r.status === 'error');
  const syncedItems = records.filter(r => r.localVersion <= (r.syncedVersion || 0));
  const latestSyncedMs = records.reduce((max, r) => Math.max(max, Number(r.lastSyncedAt || 0)), 0);
  const latestErr = errorItems.find(r => r.lastError)?.lastError || '';

  return {
    totalCount: records.length,
    pendingCount: pendingItems.length,
    errorCount: errorItems.length,
    syncedCount: syncedItems.length,
    lastSyncedAt: latestSyncedMs > 0 ? new Date(latestSyncedMs) : null,
    lastError: latestErr
  };
}

// Control de concurrencia por convocatoria/evaluador para evitar envíos duplicados simultáneos
const IN_FLIGHT_FLUSHES = new Map();

async function postBatchGradesViaApi(payload, timeoutMs = 20000) {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch('/api/examinations/technical/batch-grades', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      cache: 'no-store',
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const data = await response.json().catch(() => null);
    if (!data || typeof data !== 'object') {
      return {
        success: false,
        error: `Respuesta inesperada del servidor (HTTP ${response.status}).`
      };
    }
    return data;
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(`TIMEOUT: El servidor excedió ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timerId);
  }
}

/**
 * Vacía la cola Outbox pendiente hacia MongoDB usando el endpoint REST dedicado con AbortController
 * (inmune a bloqueos de la cola FIFO de Server Actions de Next.js y con protección contra race conditions).
 */
export async function flushTatamiOutbox({
  callId,
  evaluatorEmail,
  evaluatorName,
  batchSaveFn = null,
  singleSaveFn = null,
  timeoutMs = 20000,
  phaseCompleted = false,
  completedPhase = null
}) {
  const db = getTatamiDb();
  if (!db) {
    return { success: true, syncedCount: 0, pendingCount: 0 };
  }

  const { safeCallId, safeEmail } = normalizeOutboxScope(callId, evaluatorEmail);
  const scopeKey = `${safeCallId}::${safeEmail}`;

  // Si ya hay un envío en vuelo para este evaluador, esperar a que termine y verificar si quedaron nuevos cambios
  if (IN_FLIGHT_FLUSHES.has(scopeKey)) {
    try {
      await IN_FLIGHT_FLUSHES.get(scopeKey);
    } catch {
      // Continuar a nueva pasada
    }
  }

  const runFlush = async () => {
    const records = await db.gradeOutbox
      .where('[callId+evaluatorEmail]')
      .equals([safeCallId, safeEmail])
      .toArray();

    const pendingItems = records.filter(r => r.localVersion > (r.syncedVersion || 0));
    if (pendingItems.length === 0) {
      return { success: true, syncedCount: 0, pendingCount: 0 };
    }

    const sentVersionByKey = new Map();
    pendingItems.forEach(item => {
      sentVersionByKey.set(item.key, item.localVersion);
    });

    // Marcar como 'syncing'
    await db.transaction('rw', db.gradeOutbox, async () => {
      for (const item of pendingItems) {
        await db.gradeOutbox.update(item.key, { status: 'syncing' });
      }
    });

    const batchGrades = pendingItems.map(item => ({
      ...item.payload,
      studentId: item.studentId,
      syllabusId: item.syllabusId,
      syllabusName: item.syllabusName
    }));

    const callIdForServer = safeCallId !== 'default' ? safeCallId : null;
    const effectiveName = String(evaluatorName || pendingItems[0]?.evaluatorName || 'Sensei Sinodal');
    const requestPayload = {
      callId: callIdForServer,
      evaluatorEmail: safeEmail,
      evaluatorName: effectiveName,
      grades: batchGrades,
      phaseCompleted: Boolean(phaseCompleted),
      completedPhase: completedPhase || null
    };

    try {
      let res;
      if (typeof batchSaveFn === 'function') {
        const batchPromise = batchSaveFn(requestPayload);
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`TIMEOUT: El servidor excedió ${Math.round(timeoutMs / 1000)}s.`)), timeoutMs)
        );
        res = await Promise.race([batchPromise, timeoutPromise]);
      } else {
        res = await postBatchGradesViaApi(requestPayload, timeoutMs);
      }

      if (
        res?.code === 'PIN_REQUIRED' ||
        res?.code === 'UNAUTHENTICATED' ||
        res?.code === 'USER_INACTIVE' ||
        res?.code === 'EVALUATOR_NOT_CONVOKED'
      ) {
        await db.transaction('rw', db.gradeOutbox, async () => {
          for (const item of pendingItems) {
            await db.gradeOutbox.update(item.key, {
              status: 'pending',
              lastError: res.error || 'Requiere reautenticación.'
            });
          }
        });
        const summary = await getOutboxSummary({ callId: safeCallId, evaluatorEmail: safeEmail });
        return {
          success: false,
          authRequired: true,
          code: res.code,
          error: res.error,
          syncedCount: 0,
          pendingCount: summary.pendingCount
        };
      }

      if (res?.success) {
        const syncedAt = Date.now();
        await db.transaction('rw', db.gradeOutbox, async () => {
          for (const [key, sentVersion] of sentVersionByKey.entries()) {
            const latest = await db.gradeOutbox.get(key);
            if (!latest) continue;
            const nextSyncedVersion = Math.max(latest.syncedVersion || 0, sentVersion);
            const stillHasNewerChanges = latest.localVersion > nextSyncedVersion;
            await db.gradeOutbox.update(key, {
              syncedVersion: nextSyncedVersion,
              status: stillHasNewerChanges ? 'pending' : 'synced',
              attempts: 0,
              lastError: '',
              lastSyncedAt: syncedAt
            });
          }
        });

        const summary = await getOutboxSummary({ callId: safeCallId, evaluatorEmail: safeEmail });
        return {
          success: true,
          syncedCount: pendingItems.length,
          pendingCount: summary.pendingCount,
          lastSyncedAt: new Date(syncedAt)
        };
      }

      // Si el lote falló parcialmente y tenemos singleSaveFn, intentamos rescatar uno por uno
      if (typeof singleSaveFn === 'function' && pendingItems.length > 1) {
        let individualSynced = 0;
        let lastErrMsg = res?.error || 'Error parcial al guardar lote.';
        const syncedAt = Date.now();

        for (const item of pendingItems) {
          try {
            const singleRes = await singleSaveFn({
              callId: callIdForServer,
              evaluatorEmail: safeEmail,
              evaluatorName: effectiveName,
              ...item.payload,
              studentId: item.studentId,
              syllabusId: item.syllabusId,
              syllabusName: item.syllabusName
            });
            if (singleRes?.success) {
              individualSynced += 1;
              const sentVer = sentVersionByKey.get(item.key) || item.localVersion;
              await db.transaction('rw', db.gradeOutbox, async () => {
                const latest = await db.gradeOutbox.get(item.key);
                if (!latest) return;
                const nextSynced = Math.max(latest.syncedVersion || 0, sentVer);
                await db.gradeOutbox.update(item.key, {
                  syncedVersion: nextSynced,
                  status: latest.localVersion > nextSynced ? 'pending' : 'synced',
                  attempts: 0,
                  lastError: '',
                  lastSyncedAt: syncedAt
                });
              });
            } else {
              lastErrMsg = singleRes?.error || lastErrMsg;
              await db.gradeOutbox.update(item.key, {
                status: 'error',
                attempts: (item.attempts || 0) + 1,
                lastError: lastErrMsg
              });
            }
          } catch (singleErr) {
            lastErrMsg = singleErr?.message || lastErrMsg;
            await db.gradeOutbox.update(item.key, {
              status: 'error',
              attempts: (item.attempts || 0) + 1,
              lastError: lastErrMsg
            });
          }
        }

        const summary = await getOutboxSummary({ callId: safeCallId, evaluatorEmail: safeEmail });
        return {
          success: summary.pendingCount === 0,
          syncedCount: individualSynced,
          pendingCount: summary.pendingCount,
          error: summary.pendingCount > 0 ? lastErrMsg : null,
          lastSyncedAt: individualSynced > 0 ? new Date(syncedAt) : summary.lastSyncedAt
        };
      }

      // Error del servidor sin fallback individual
      const errMsg = res?.error || 'El servidor no confirmó el guardado de las notas.';
      await db.transaction('rw', db.gradeOutbox, async () => {
        for (const item of pendingItems) {
          await db.gradeOutbox.update(item.key, {
            status: 'error',
            attempts: (item.attempts || 0) + 1,
            lastError: errMsg
          });
        }
      });

      const summary = await getOutboxSummary({ callId: safeCallId, evaluatorEmail: safeEmail });
      return {
        success: false,
        syncedCount: 0,
        pendingCount: summary.pendingCount,
        error: errMsg
      };
    } catch (err) {
      const errMsg = err?.message || 'Sin conexión o timeout al sincronizar con el servidor.';
      await db.transaction('rw', db.gradeOutbox, async () => {
        for (const item of pendingItems) {
          await db.gradeOutbox.update(item.key, {
            status: 'error',
            attempts: (item.attempts || 0) + 1,
            lastError: errMsg
          });
        }
      });

      const summary = await getOutboxSummary({ callId: safeCallId, evaluatorEmail: safeEmail });
      return {
        success: false,
        syncedCount: 0,
        pendingCount: summary.pendingCount,
        error: errMsg
      };
    }
  };

  const promise = runFlush();
  IN_FLIGHT_FLUSHES.set(scopeKey, promise);
  try {
    return await promise;
  } finally {
    if (IN_FLIGHT_FLUSHES.get(scopeKey) === promise) {
      IN_FLIGHT_FLUSHES.delete(scopeKey);
    }
  }
}

/**
 * Descarga un archivo JSON de respaldo de emergencia con todas las notas en IndexedDB
 * para contingencia extrema en gimnasios sin internet.
 */
export async function downloadOutboxBackupJson({ callId, evaluatorEmail, callTitle = 'Examen_Tecnico_ISKF' }) {
  const records = await getOutboxRecordsForCall({ callId, evaluatorEmail });
  if (typeof window === 'undefined') return false;

  const backup = {
    exportedAt: new Date().toISOString(),
    callId: String(callId || ''),
    callTitle,
    evaluatorEmail: String(evaluatorEmail || ''),
    totalStudents: records.length,
    pendingStudents: records.filter(r => r.localVersion > (r.syncedVersion || 0)).length,
    records: records.map(r => ({
      studentId: r.studentId,
      studentName: r.studentName,
      syllabusId: r.syllabusId,
      syllabusName: r.syllabusName,
      localVersion: r.localVersion,
      syncedVersion: r.syncedVersion,
      status: r.status,
      updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null,
      payload: r.payload
    }))
  };

  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeSlug = String(callTitle || 'respaldo').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40);
  a.href = url;
  a.download = `respaldo_tatami_${safeSlug}_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return true;
}

/**
 * Guarda en Dexie IndexedDB el último snapshot completo del Monitor del Tribunal
 * para carga instantánea y resiliencia ante cortes de Wi-Fi.
 */
export async function saveTribunalSnapshotToDexie(callId, progressData) {
  const db = getTatamiDb();
  if (!db || !callId || !progressData) return false;
  try {
    await db.tribunalSnapshots.put({
      callId: String(callId).trim(),
      data: progressData,
      updatedAt: Date.now()
    });
    return true;
  } catch (err) {
    console.debug('Error guardando snapshot de tribunal en Dexie:', err);
    return false;
  }
}

/**
 * Recupera desde Dexie IndexedDB el último snapshot guardado del Monitor del Tribunal.
 */
export async function getTribunalSnapshotFromDexie(callId) {
  const db = getTatamiDb();
  if (!db || !callId) return null;
  try {
    const row = await db.tribunalSnapshots.get(String(callId).trim());
    return row?.data || null;
  } catch (err) {
    console.debug('Error leyendo snapshot de tribunal en Dexie:', err);
    return null;
  }
}

/**
 * Busca todas las calificaciones pendientes en Dexie (de cualquier Sensei en este dispositivo)
 * para una convocatoria y las sincroniza hacia MongoDB vía el endpoint REST dedicado.
 */
export async function flushAllPendingOutboxForCall(callId) {
  const db = getTatamiDb();
  if (!db || !callId) return { flushedCount: 0, remainingCount: 0 };
  const safeCallId = String(callId).trim();

  try {
    const allForCall = await db.gradeOutbox
      .where('callId')
      .equals(safeCallId)
      .toArray();

    const pending = allForCall.filter(r => r.localVersion > (r.syncedVersion || 0));
    if (pending.length === 0) {
      return { flushedCount: 0, remainingCount: 0 };
    }

    const emails = [...new Set(pending.map(r => r.evaluatorEmail).filter(Boolean))];
    let flushedCount = 0;
    let remainingCount = 0;

    for (const email of emails) {
      const sample = pending.find(r => r.evaluatorEmail === email);
      const res = await flushTatamiOutbox({
        callId: safeCallId,
        evaluatorEmail: email,
        evaluatorName: sample?.evaluatorName || 'Sensei Sinodal',
        timeoutMs: 20000
      });
      flushedCount += res?.syncedCount || 0;
      remainingCount += res?.pendingCount || 0;
    }

    return { flushedCount, remainingCount };
  } catch (err) {
    console.debug('Error vaciando cola Dexie desde el Monitor:', err);
    return { flushedCount: 0, remainingCount: 0 };
  }
}


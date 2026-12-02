'use client';

import Dexie from 'dexie';

let dbInstance = null;

function getWrittenExamsDb() {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return null;
  }
  if (!dbInstance) {
    const db = new Dexie('iskf_written_exams_v1');
    db.version(1).stores({
      sessionsCache: 'key, updatedAt',
      submissionsCache: 'sessionId, updatedAt',
      gradingOutbox: 'submissionId, sessionId, status, updatedAt',
      uiState: 'key, updatedAt'
    });
    db.version(2).stores({
      sessionsCache: 'key, updatedAt',
      submissionsCache: 'sessionId, updatedAt',
      submissionDetails: 'submissionId, sessionId, updatedAt',
      gradingOutbox: 'submissionId, sessionId, status, updatedAt',
      uiState: 'key, updatedAt'
    });
    dbInstance = db;
  }
  return dbInstance;
}

// =========================================================================
// 1. SNAPSHOTS DE CONVOCATORIAS Y BANDEJA DE ENTREGAS (CACHE OFFLINE)
// =========================================================================

export async function saveSessionsSnapshotToDexie({ sessions, writtenExams, dojos }) {
  const db = getWrittenExamsDb();
  if (!db) return false;
  try {
    const existing = await db.sessionsCache.get('all');
    await db.sessionsCache.put({
      key: 'all',
      sessions: Array.isArray(sessions) ? sessions : (existing?.sessions || []),
      writtenExams: Array.isArray(writtenExams) ? writtenExams : (existing?.writtenExams || []),
      dojos: Array.isArray(dojos) ? dojos : (existing?.dojos || []),
      updatedAt: Date.now()
    });
    return true;
  } catch (err) {
    console.debug('Error guardando cache de examinaciones en Dexie:', err);
    return false;
  }
}

export async function getSessionsSnapshotFromDexie() {
  const db = getWrittenExamsDb();
  if (!db) return null;
  try {
    return (await db.sessionsCache.get('all')) || null;
  } catch (err) {
    console.debug('Error leyendo cache de examinaciones desde Dexie:', err);
    return null;
  }
}

export async function saveSubmissionsSnapshotToDexie(sessionId, submissions) {
  const db = getWrittenExamsDb();
  if (!db || !sessionId) return false;
  try {
    await db.submissionsCache.put({
      sessionId: String(sessionId).trim(),
      submissions: Array.isArray(submissions) ? submissions : [],
      updatedAt: Date.now()
    });
    return true;
  } catch (err) {
    console.debug('Error guardando entregas en Dexie:', err);
    return false;
  }
}

export async function getSubmissionsSnapshotFromDexie(sessionId) {
  const db = getWrittenExamsDb();
  if (!db || !sessionId) return null;
  try {
    const row = await db.submissionsCache.get(String(sessionId).trim());
    return row ? { submissions: row.submissions || [], updatedAt: row.updatedAt || null } : null;
  } catch (err) {
    console.debug('Error leyendo entregas desde Dexie:', err);
    return null;
  }
}

export async function saveSubmissionDetailToDexie(submission) {
  const db = getWrittenExamsDb();
  const safeId = String(submission?.id || submission?._id || '').trim();
  if (!db || !safeId) return false;
  try {
    await db.submissionDetails.put({
      submissionId: safeId,
      sessionId: String(submission.sessionId || '').trim(),
      submission,
      updatedAt: Date.now()
    });
    return true;
  } catch (err) {
    console.debug('Error guardando detalle de entrega en Dexie:', err);
    return false;
  }
}

export async function getSubmissionDetailFromDexie(submissionId) {
  const db = getWrittenExamsDb();
  const safeId = String(submissionId || '').trim();
  if (!db || !safeId) return null;
  try {
    const row = await db.submissionDetails.get(safeId);
    return row?.submission || null;
  } catch (err) {
    console.debug('Error leyendo detalle de entrega desde Dexie:', err);
    return null;
  }
}

// =========================================================================
// 2. OUTBOX DE CALIFICACIONES (AUTOGUARDADO CONTINUO + SINCRONIZACION REST)
// =========================================================================

export async function enqueueWrittenGradeUpdate({
  submissionId,
  sessionId = '',
  studentName = '',
  answersGrading = [],
  senseiFeedback = '',
  passed = null,
  isPartialProgress = true,
  gradedBy = 'Sensei ISKF'
}) {
  const db = getWrittenExamsDb();
  const safeId = String(submissionId || '').trim();
  if (!db || !safeId) {
    return { ok: false, pendingCount: 0 };
  }

  try {
    return await db.transaction('rw', db.gradingOutbox, async () => {
      const existing = await db.gradingOutbox.get(safeId);
      const nextLocalVersion = (existing?.localVersion || 0) + 1;

      await db.gradingOutbox.put({
        submissionId: safeId,
        sessionId: String(sessionId || existing?.sessionId || '').trim(),
        studentName: String(studentName || existing?.studentName || ''),
        answersGrading: Array.isArray(answersGrading) ? answersGrading : (existing?.answersGrading || []),
        senseiFeedback: typeof senseiFeedback === 'string' ? senseiFeedback : (existing?.senseiFeedback || ''),
        passed: passed !== undefined ? passed : (existing?.passed ?? null),
        isPartialProgress: Boolean(isPartialProgress),
        gradedBy: String(gradedBy || existing?.gradedBy || 'Sensei ISKF'),
        localVersion: nextLocalVersion,
        syncedVersion: existing?.syncedVersion || 0,
        status: 'pending',
        attempts: existing?.attempts || 0,
        lastError: '',
        updatedAt: Date.now(),
        lastSyncedAt: existing?.lastSyncedAt || null
      });

      const all = await db.gradingOutbox.toArray();
      const pendingCount = all.filter(r => r.localVersion > (r.syncedVersion || 0)).length;
      return { ok: true, localVersion: nextLocalVersion, pendingCount };
    });
  } catch (err) {
    console.warn('Error encolando calificacion escrita en Dexie:', err);
    return { ok: false, error: err?.message || 'Error IndexedDB', pendingCount: 0 };
  }
}

export async function getGradingDraftFromDexie(submissionId) {
  const db = getWrittenExamsDb();
  const safeId = String(submissionId || '').trim();
  if (!db || !safeId) return null;
  try {
    return (await db.gradingOutbox.get(safeId)) || null;
  } catch (err) {
    console.debug('Error leyendo borrador de calificacion en Dexie:', err);
    return null;
  }
}

export async function getWrittenOutboxSummary() {
  const db = getWrittenExamsDb();
  if (!db) {
    return { totalCount: 0, pendingCount: 0, errorCount: 0, syncedCount: 0, pendingItems: [], lastError: '' };
  }
  try {
    const all = await db.gradingOutbox.toArray();
    const pendingItems = all.filter(r => r.localVersion > (r.syncedVersion || 0));
    const errorItems = pendingItems.filter(r => r.status === 'error');
    const syncedItems = all.filter(r => r.localVersion <= (r.syncedVersion || 0));
    const latestErr = errorItems.find(r => r.lastError)?.lastError || '';
    const latestSyncedMs = all.reduce((max, r) => Math.max(max, Number(r.lastSyncedAt || 0)), 0);
    return {
      totalCount: all.length,
      pendingCount: pendingItems.length,
      errorCount: errorItems.length,
      syncedCount: syncedItems.length,
      pendingItems,
      lastSyncedAt: latestSyncedMs > 0 ? new Date(latestSyncedMs) : null,
      lastError: latestErr
    };
  } catch (err) {
    console.debug('Error leyendo resumen de outbox en Dexie:', err);
    return { totalCount: 0, pendingCount: 0, errorCount: 0, syncedCount: 0, pendingItems: [], lastError: '' };
  }
}

const IN_FLIGHT_WRITTEN_FLUSHES = new Map();

async function postGradeViaRestApi(payload, timeoutMs = 20000) {
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch('/api/examinations/written/grade', {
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
      throw new Error(`TIMEOUT: El servidor excedio ${Math.round(timeoutMs / 1000)}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timerId);
  }
}

export async function flushWrittenGradingOutbox({ submissionId = null, timeoutMs = 20000 } = {}) {
  const db = getWrittenExamsDb();
  if (!db) {
    return { success: true, syncedCount: 0, pendingCount: 0, results: [] };
  }

  const scopeKey = submissionId ? `sub::${String(submissionId).trim()}` : 'all';
  if (IN_FLIGHT_WRITTEN_FLUSHES.has(scopeKey)) {
    try {
      await IN_FLIGHT_WRITTEN_FLUSHES.get(scopeKey);
    } catch {
      // Continuar a siguiente verificacion
    }
  }

  const runFlush = async () => {
    const candidates = submissionId
      ? [await db.gradingOutbox.get(String(submissionId).trim())].filter(Boolean)
      : await db.gradingOutbox.toArray();

    const pendingItems = candidates.filter(r => r.localVersion > (r.syncedVersion || 0));
    if (pendingItems.length === 0) {
      const summary = await getWrittenOutboxSummary();
      return { success: true, syncedCount: 0, pendingCount: summary.pendingCount, results: [] };
    }

    let syncedCount = 0;
    let lastError = '';
    const results = [];

    for (const item of pendingItems) {
      const sentVersion = item.localVersion;
      await db.gradingOutbox.update(item.submissionId, { status: 'syncing' });

      try {
        const res = await postGradeViaRestApi({
          submissionId: item.submissionId,
          answersGrading: item.answersGrading,
          senseiFeedback: item.senseiFeedback,
          passed: item.passed,
          isPartialProgress: item.isPartialProgress,
          gradedBy: item.gradedBy || 'Sensei ISKF'
        }, timeoutMs);

        if (res?.success) {
          const syncedAt = Date.now();
          syncedCount += 1;
          results.push({ submissionId: item.submissionId, success: true, submission: res.submission, isPartialProgress: item.isPartialProgress });

          await db.transaction('rw', db.gradingOutbox, async () => {
            const latest = await db.gradingOutbox.get(item.submissionId);
            if (!latest) return;
            const nextSynced = Math.max(latest.syncedVersion || 0, sentVersion);
            await db.gradingOutbox.update(item.submissionId, {
              syncedVersion: nextSynced,
              status: latest.localVersion > nextSynced ? 'pending' : 'synced',
              attempts: 0,
              lastError: '',
              lastSyncedAt: syncedAt
            });
          });
        } else {
          lastError = res?.error || 'Error guardando calificacion en el servidor.';
          results.push({ submissionId: item.submissionId, success: false, error: lastError });
          await db.gradingOutbox.update(item.submissionId, {
            status: 'error',
            attempts: (item.attempts || 0) + 1,
            lastError
          });
        }
      } catch (err) {
        lastError = err?.message || 'Sin conexion al sincronizar con MongoDB.';
        results.push({ submissionId: item.submissionId, success: false, error: lastError });
        await db.gradingOutbox.update(item.submissionId, {
          status: 'error',
          attempts: (item.attempts || 0) + 1,
          lastError
        });
      }
    }

    const summary = await getWrittenOutboxSummary();
    return {
      success: results.every(r => r.success),
      syncedCount,
      pendingCount: summary.pendingCount,
      lastError,
      results
    };
  };

  const promise = runFlush();
  IN_FLIGHT_WRITTEN_FLUSHES.set(scopeKey, promise);
  try {
    return await promise;
  } finally {
    if (IN_FLIGHT_WRITTEN_FLUSHES.get(scopeKey) === promise) {
      IN_FLIGHT_WRITTEN_FLUSHES.delete(scopeKey);
    }
  }
}

export async function removeGradingDraftFromDexie(submissionId) {
  const db = getWrittenExamsDb();
  const safeId = String(submissionId || '').trim();
  if (!db || !safeId) return;
  try {
    await db.gradingOutbox.delete(safeId);
  } catch {
    // ignore
  }
}

// =========================================================================
// 3. ESTADO DE NAVEGACION UI (RECUPERACION TRAS RECARGA)
// =========================================================================

export async function saveWrittenUiStateToDexie(partialState) {
  const db = getWrittenExamsDb();
  if (!db) return false;
  try {
    const existing = (await db.uiState.get('navigation')) || {};
    await db.uiState.put({
      ...existing,
      ...partialState,
      key: 'navigation',
      updatedAt: Date.now()
    });
    return true;
  } catch {
    return false;
  }
}

export async function getWrittenUiStateFromDexie() {
  const db = getWrittenExamsDb();
  if (!db) return null;
  try {
    return (await db.uiState.get('navigation')) || null;
  } catch {
    return null;
  }
}

// =========================================================================
// 4. RESPALDO DE EMERGENCIA (JSON) Y EXPORTACION DE RESULTADOS (CSV)
// =========================================================================

export async function downloadWrittenExamsBackupJson({ session = null, submissions = [] } = {}) {
  if (typeof window === 'undefined') return false;
  const summary = await getWrittenOutboxSummary();
  const backup = {
    exportedAt: new Date().toISOString(),
    session: session ? { id: session.id || session._id, title: session.title, writtenExamName: session.writtenExamName } : null,
    totalSubmissions: submissions.length,
    submissions,
    pendingOutbox: summary.pendingItems
  };

  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = String(session?.title || 'examinaciones_escritas').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40);
  a.href = url;
  a.download = `respaldo_examinaciones_${slug}_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return true;
}

export function exportSessionResultsCsv({ session, submissions = [] }) {
  if (typeof window === 'undefined') return false;
  const escapeCsv = (val) => {
    const s = String(val ?? '').replace(/\r?\n/g, ' ').trim();
    if (/[",;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };

  const headers = [
    'Aspirante',
    'Dojo',
    'Kyu / Grado',
    'Estado',
    'Puntaje',
    'Puntaje Maximo',
    'Nota (%)',
    'Nota Minima (%)',
    'Aporte Ponderado (%)',
    'Veredicto',
    'Salidas Seguridad',
    'Anulado Seguridad',
    'Fecha Envio',
    'Observaciones Tribunal'
  ];

  const rows = submissions.map(sub => {
    const statusLabel = sub.status === 'graded'
      ? 'Calificado'
      : sub.status === 'partially_graded'
      ? 'En Revision'
      : 'Por Calificar';
    const verdictLabel = sub.status === 'graded'
      ? (sub.passed ? 'Aprobado' : 'Reprobado')
      : 'Pendiente';

    return [
      sub.studentName,
      sub.studentDojo,
      sub.studentRank || '',
      statusLabel,
      sub.totalScore ?? 0,
      sub.maxPossibleScore ?? 0,
      `${sub.percentage ?? 0}%`,
      `${sub.passingPercentage ?? 70}%`,
      `${sub.weightedScore ?? 0}%`,
      verdictLabel,
      sub.securityViolationsCount ?? 0,
      sub.closedBySecurity ? 'Si' : 'No',
      sub.submittedAt ? new Date(sub.submittedAt).toLocaleString('es-CR') : '',
      sub.senseiFeedback || ''
    ].map(escapeCsv).join(',');
  });

  const csvContent = '\uFEFF' + [headers.map(escapeCsv).join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = String(session?.title || 'resultados').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40);
  a.href = url;
  a.download = `resultados_${slug}_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return true;
}

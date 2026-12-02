'use client';

import Dexie from 'dexie';

/**
 * Motor Universal Dexie.js (IndexedDB) para toda la plataforma ISKF Costa Rica.
 * - `readCache`: caché persistente stale-while-revalidate para consultas instantáneas (0 ms).
 * - `writeOutbox`: cola transaccional Write-Ahead Log (WAL) para garantizar CERO pérdida de datos
 *   al escribir en MongoDB ante caídas de red, timeouts o señal inestable.
 */
class ISKFUniversalSyncDB extends Dexie {
  constructor() {
    super('ISKFUniversalSyncDB');
    this.version(1).stores({
      readCache: 'key, namespace, updatedAt',
      writeOutbox: '++id, opKey, module, actionName, status, createdAt, updatedAt, retries'
    });
  }
}

let dbInstance = null;
let flushInFlightPromise = null;
const SYNC_CHANNEL_NAME = 'iskf-universal-sync';
const SYNC_DOM_EVENT = 'iskf-universal-outbox-change';

function getDb() {
  if (typeof window === 'undefined') return null;
  if (!dbInstance) {
    dbInstance = new ISKFUniversalSyncDB();
  }
  return dbInstance;
}

function notifyOutboxChange(detail = {}) {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(SYNC_DOM_EVENT, { detail }));
  } catch {
    // ignorar
  }
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(SYNC_CHANNEL_NAME);
      ch.postMessage({ type: 'outbox_change', ...detail, ts: Date.now() });
      ch.close();
    }
  } catch {
    // ignorar
  }
}

/**
 * Determina si un error o respuesta fallida corresponde a conectividad / caída temporal
 * (debe permanecer en Dexie para reintento) vs error de validación o permisos (debe notificarse al usuario).
 */
export function isLikelyNetworkOrTransientError(errOrRes) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!errOrRes) return false;
  if (errOrRes instanceof Error) {
    const msg = String(errOrRes.message || '').toLowerCase();
    return (
      errOrRes.name === 'TypeError' ||
      errOrRes.name === 'AbortError' ||
      msg.includes('fetch') ||
      msg.includes('network') ||
      msg.includes('failed to fetch') ||
      msg.includes('timeout') ||
      msg.includes('timed out') ||
      msg.includes('econnreset') ||
      msg.includes('socket') ||
      msg.includes('connection') ||
      msg.includes('offline') ||
      msg.includes('unexpected end of json') ||
      msg.includes('server action') ||
      msg.includes('502') ||
      msg.includes('503') ||
      msg.includes('504')
    );
  }
  if (typeof errOrRes === 'object') {
    const code = String(errOrRes.code || '').toUpperCase();
    if (['FORBIDDEN', 'UNAUTHORIZED', 'VALIDATION_ERROR', 'PIN_REQUIRED'].includes(code)) {
      return false;
    }
    const msg = String(errOrRes.error || errOrRes.message || '').toLowerCase();
    if (
      msg.includes('no autorizado') ||
      msg.includes('permiso') ||
      msg.includes('obligatori') ||
      msg.includes('inválid') ||
      msg.includes('invalido') ||
      msg.includes('ya existe') ||
      msg.includes('no encontrado')
    ) {
      return false;
    }
    return (
      msg.includes('timeout') ||
      msg.includes('timed out') ||
      msg.includes('network') ||
      msg.includes('conexión') ||
      msg.includes('conexion') ||
      msg.includes('econn') ||
      msg.includes('mongoserverselectionerror') ||
      msg.includes('pool') ||
      msg.includes('socket')
    );
  }
  return false;
}

// =========================================================================
// 1. CACHÉ UNIVERSAL DE LECTURA (STALE-WHILE-REVALIDATE)
// =========================================================================

export async function readDexieCache(key) {
  const db = getDb();
  if (!db || !key) return null;
  try {
    const entry = await db.readCache.get(String(key));
    return entry ? entry.data : null;
  } catch (err) {
    console.warn('[Dexie Universal] Error leyendo caché:', key, err);
    return null;
  }
}

export async function writeDexieCache(key, namespace, data) {
  const db = getDb();
  if (!db || !key) return;
  try {
    await db.readCache.put({
      key: String(key),
      namespace: String(namespace || 'general'),
      data,
      updatedAt: Date.now()
    });
  } catch (err) {
    console.warn('[Dexie Universal] Error escribiendo caché:', key, err);
  }
}

export async function deleteDexieCache(key) {
  const db = getDb();
  if (!db || !key) return;
  try {
    await db.readCache.delete(String(key));
  } catch {
    // ignorar
  }
}

// =========================================================================
// 2. COLA DE ESCRITURA RESILIENTE (WRITE-AHEAD LOG / OUTBOX)
// =========================================================================

export async function enqueueUniversalWrite({
  opKey,
  module = 'general',
  actionName,
  label = 'Cambio pendiente',
  payload = {}
}) {
  const db = getDb();
  if (!db || !actionName) return null;

  const cleanOpKey = String(opKey || `${module}:${actionName}:${Date.now()}`);
  const now = Date.now();
  try {
    const existing = await db.writeOutbox.where('opKey').equals(cleanOpKey).first();
    if (existing) {
      await db.writeOutbox.update(existing.id, {
        module,
        actionName,
        label,
        payload,
        status: 'pending',
        updatedAt: now
      });
      notifyOutboxChange({ action: 'updated', opKey: cleanOpKey });
      return existing.id;
    }

    const id = await db.writeOutbox.add({
      opKey: cleanOpKey,
      module,
      actionName,
      label,
      payload,
      status: 'pending',
      retries: 0,
      lastError: '',
      createdAt: now,
      updatedAt: now
    });
    notifyOutboxChange({ action: 'enqueued', opKey: cleanOpKey });
    return id;
  } catch (err) {
    console.warn('[Dexie Universal] Error encolando escritura:', err);
    return null;
  }
}

export async function removeUniversalWriteByKey(opKey) {
  const db = getDb();
  if (!db || !opKey) return;
  try {
    const existing = await db.writeOutbox.where('opKey').equals(String(opKey)).toArray();
    if (existing.length > 0) {
      await db.writeOutbox.bulkDelete(existing.map((e) => e.id));
      notifyOutboxChange({ action: 'removed', opKey: String(opKey) });
    }
  } catch (err) {
    console.warn('[Dexie Universal] Error removiendo operación:', err);
  }
}

export async function getPendingUniversalWrites() {
  const db = getDb();
  if (!db) return [];
  try {
    const rows = await db.writeOutbox.where('status').equals('pending').sortBy('createdAt');
    return rows;
  } catch {
    return [];
  }
}

export async function getPendingUniversalCount() {
  const db = getDb();
  if (!db) return 0;
  try {
    return await db.writeOutbox.where('status').equals('pending').count();
  } catch {
    return 0;
  }
}

/**
 * Ejecuta cualquier escritura a MongoDB con protección Write-Ahead Log en Dexie:
 * 1. Guarda primero en Dexie (`writeOutbox`) para garantizar cero pérdida de datos.
 * 2. Intenta enviar inmediatamente a MongoDB si hay conexión.
 * 3. Si MongoDB confirma, elimina de la cola; si falla por red/offline, queda seguro en Dexie
 *    para reenvío automático al reconectar.
 */
export async function executeResilientWrite({
  opKey,
  module = 'general',
  actionName,
  label = 'Cambio pendiente',
  payload = {},
  executor
}) {
  const effectiveOpKey = String(opKey || `${module}:${actionName}:${Date.now()}`);

  // 1. Write-Ahead Log: asegurar en IndexedDB ANTES de llamar a la red
  await enqueueUniversalWrite({
    opKey: effectiveOpKey,
    module,
    actionName,
    label,
    payload
  });

  // 2. Si el navegador está sin conexión, confirmar guardado local inmediato
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      success: true,
      queuedOffline: true,
      message: 'Sin conexión a internet. Guardado de forma segura en Dexie; se sincronizará automáticamente al volver la señal.'
    };
  }

  // 3. Intentar escritura inmediata en MongoDB
  try {
    const res = await executor(payload);

    // Acciones que retornan { success: true, ... } o { ok: true } o un objeto sin error
    const isExplicitFailure = Boolean(res && typeof res === 'object' && (res.success === false || res.error));
    if (!isExplicitFailure) {
      await removeUniversalWriteByKey(effectiveOpKey);
      return res || { success: true };
    }

    // Si es un error de conectividad / timeout de MongoDB -> mantener en Dexie para reintento
    if (isLikelyNetworkOrTransientError(res)) {
      return {
        success: true,
        queuedOffline: true,
        message: 'Conexión inestable con la base de datos. Tu cambio quedó guardado en Dexie y se sincronizará automáticamente.'
      };
    }

    // Error de validación / permisos real -> sacar de la cola y mostrar error al usuario
    await removeUniversalWriteByKey(effectiveOpKey);
    return res;
  } catch (err) {
    if (isLikelyNetworkOrTransientError(err)) {
      return {
        success: true,
        queuedOffline: true,
        message: 'No se pudo contactar al servidor. Tu cambio quedó respaldado en Dexie y se enviará automáticamente al reconectar.'
      };
    }
    await removeUniversalWriteByKey(effectiveOpKey);
    return {
      success: false,
      error: err?.message || 'Error inesperado al guardar en base de datos.'
    };
  }
}

/**
 * Reenvía en orden FIFO todas las escrituras pendientes acumuladas en Dexie `writeOutbox`.
 * Protegido con lock en memoria para evitar envíos duplicados simultáneos.
 */
export async function flushUniversalOutbox(executorsMap = {}) {
  const db = getDb();
  if (!db) return { flushedCount: 0, remainingCount: 0, failedCount: 0 };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const remainingCount = await getPendingUniversalCount();
    return { flushedCount: 0, remainingCount, failedCount: 0, offline: true };
  }

  if (flushInFlightPromise) {
    return flushInFlightPromise;
  }

  flushInFlightPromise = (async () => {
    let flushedCount = 0;
    let failedCount = 0;
    const syncedModules = new Set();

    try {
      const pending = await getPendingUniversalWrites();
      for (const item of pending) {
        const execFn = executorsMap[item.actionName];
        if (typeof execFn !== 'function') {
          continue;
        }

        try {
          const res = await execFn(item.payload);
          const isExplicitFailure = Boolean(res && typeof res === 'object' && (res.success === false || res.error));
          if (!isExplicitFailure) {
            await db.writeOutbox.delete(item.id);
            flushedCount += 1;
            syncedModules.add(item.module);
          } else if (!isLikelyNetworkOrTransientError(res)) {
            // Error permanente de validación/duplicado: marcar para no bloquear la cola indefinidamente
            await db.writeOutbox.update(item.id, {
              status: 'failed',
              lastError: String(res.error || 'Error de validación'),
              updatedAt: Date.now()
            });
            failedCount += 1;
          } else {
            await db.writeOutbox.update(item.id, {
              retries: (item.retries || 0) + 1,
              lastError: String(res.error || 'Error temporal de red'),
              updatedAt: Date.now()
            });
            failedCount += 1;
            break; // Red caída nuevamente; detener lote y reintentar después
          }
        } catch (err) {
          await db.writeOutbox.update(item.id, {
            retries: (item.retries || 0) + 1,
            lastError: String(err?.message || 'Error de conexión'),
            updatedAt: Date.now()
          });
          failedCount += 1;
          if (isLikelyNetworkOrTransientError(err)) {
            break;
          }
        }
      }

      const remainingCount = await getPendingUniversalCount();
      if (flushedCount > 0 || failedCount > 0) {
        notifyOutboxChange({
          action: 'flushed',
          flushedCount,
          remainingCount,
          syncedModules: Array.from(syncedModules)
        });
      }
      return { flushedCount, remainingCount, failedCount, syncedModules: Array.from(syncedModules) };
    } finally {
      flushInFlightPromise = null;
    }
  })();

  return flushInFlightPromise;
}

/**
 * Suscribe un callback a cualquier cambio del outbox universal (misma pestaña o entre pestañas).
 */
export function subscribeUniversalOutbox(callback) {
  if (typeof window === 'undefined' || typeof callback !== 'function') return () => {};

  const onDom = (e) => callback(e?.detail || {});
  window.addEventListener(SYNC_DOM_EVENT, onDom);

  let channel = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      channel.onmessage = (ev) => callback(ev?.data || {});
    } catch {
      channel = null;
    }
  }

  return () => {
    window.removeEventListener(SYNC_DOM_EVENT, onDom);
    if (channel) {
      try { channel.close(); } catch { /* ignore */ }
    }
  };
}

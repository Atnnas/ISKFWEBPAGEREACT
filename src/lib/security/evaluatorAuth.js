import crypto from 'crypto';
import { cookies } from 'next/headers';
import { auth } from '../../auth';
import dbConnect from '../mongodb';
import User from '../../models/User';

const ALLOWED_EVALUATOR_ROLES = new Set(['admin', 'editor', 'sensei']);

// Control de tasa en memoria contra fuerza bruta sobre el PIN de 6 dígitos
const PIN_ATTEMPTS_STORE = new Map();
const PIN_MAX_ATTEMPTS = 5;
const PIN_LOCK_WINDOW_MS = 5 * 60 * 1000; // 5 minutos

// Micro-caché en memoria de 15s para documentos User activos (evita saturar MongoDB en cada toque del tatami)
const ACTIVE_USER_CACHE = new Map();
const ACTIVE_USER_CACHE_TTL_MS = 15000;

export function invalidateEvaluatorUserCache(email = null) {
  if (!email) {
    ACTIVE_USER_CACHE.clear();
  } else {
    ACTIVE_USER_CACHE.delete(String(email).trim().toLowerCase());
  }
}

function getSigningSecret() {
  const base =
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.MONGODB_URI ||
    'iskf-cr-evaluator-pin-fallback-secret';
  return crypto.createHash('sha256').update(`iskf-pin-hmac-v1:${base}`).digest();
}

export function generateEvaluatorPin() {
  return crypto.randomInt(100000, 1000000).toString();
}

export function generateSecureEvaluatorToken() {
  return crypto.randomBytes(16).toString('hex');
}

export function getPinCookieName(callId) {
  const cleanId = String(callId || '').replace(/[^a-zA-Z0-9]/g, '').slice(-16);
  return `iskf_eval_pin_${cleanId || 'call'}`;
}

export function signEvaluatorPinCookie({ callId, email, pin }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const payload = `${String(callId)}|${normalizedEmail}|${String(pin || '').trim()}`;
  return crypto.createHmac('sha256', getSigningSecret()).update(payload).digest('hex');
}

export function verifyEvaluatorPinValue(providedPin, expectedPin) {
  const a = Buffer.from(String(providedPin || '').trim(), 'utf8');
  const b = Buffer.from(String(expectedPin || '').trim(), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyEvaluatorPinCookieSignature({ cookieValue, callId, email, pin }) {
  if (!cookieValue || typeof cookieValue !== 'string' || !callId || !email || !pin) {
    return false;
  }
  const expected = signEvaluatorPinCookie({ callId, email, pin });
  const a = Buffer.from(cookieValue.trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function hasValidEvaluatorPinCookie({ callId, email, pin }) {
  if (!callId || !email || !pin) return false;
  try {
    const cookieStore = await cookies();
    const cookieName = getPinCookieName(callId);
    const rawVal = cookieStore.get(cookieName)?.value;
    return verifyEvaluatorPinCookieSignature({
      cookieValue: rawVal,
      callId,
      email,
      pin
    });
  } catch (err) {
    console.warn('Error leyendo cookie de PIN de evaluador:', err);
    return false;
  }
}

export async function setEvaluatorPinCookie({ callId, email, pin }) {
  const cookieStore = await cookies();
  const cookieName = getPinCookieName(callId);
  const signature = signEvaluatorPinCookie({ callId, email, pin });

  cookieStore.set(cookieName, signature, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 18 // 18 horas (cubre jornada completa de examen)
  });
}

export function checkPinRateLimit(rateKey) {
  const now = Date.now();
  const entry = PIN_ATTEMPTS_STORE.get(rateKey);
  if (!entry) return { allowed: true, remainingAttempts: PIN_MAX_ATTEMPTS };

  if (now - entry.firstAttemptAt > PIN_LOCK_WINDOW_MS) {
    PIN_ATTEMPTS_STORE.delete(rateKey);
    return { allowed: true, remainingAttempts: PIN_MAX_ATTEMPTS };
  }

  if (entry.count >= PIN_MAX_ATTEMPTS) {
    const retryAfterSec = Math.max(1, Math.ceil((PIN_LOCK_WINDOW_MS - (now - entry.firstAttemptAt)) / 1000));
    return { allowed: false, retryAfterSec, remainingAttempts: 0 };
  }

  return { allowed: true, remainingAttempts: PIN_MAX_ATTEMPTS - entry.count };
}

export function recordPinFailure(rateKey) {
  const now = Date.now();
  const entry = PIN_ATTEMPTS_STORE.get(rateKey);
  if (!entry || now - entry.firstAttemptAt > PIN_LOCK_WINDOW_MS) {
    PIN_ATTEMPTS_STORE.set(rateKey, { count: 1, firstAttemptAt: now });
    return PIN_MAX_ATTEMPTS - 1;
  }
  entry.count += 1;
  PIN_ATTEMPTS_STORE.set(rateKey, entry);
  return Math.max(0, PIN_MAX_ATTEMPTS - entry.count);
}

export function clearPinFailures(rateKey) {
  PIN_ATTEMPTS_STORE.delete(rateKey);
}

/**
 * Valida en tiempo real contra MongoDB que exista sesión activa,
 * que el usuario exista en Users, esté activo (isActive: true)
 * y tenga un rol autorizado para evaluar (admin, editor o sensei).
 */
export async function getAuthenticatedActiveEvaluatorUser() {
  const session = await auth();
  const sessionEmail = String(session?.user?.email || '').trim().toLowerCase();

  if (!session?.user || !sessionEmail) {
    return {
      ok: false,
      code: 'UNAUTHENTICATED',
      error: 'Debes iniciar sesión con tu cuenta de Google autorizada para acceder a la mesa de evaluación.'
    };
  }

  let dbUser = null;
  const cachedUser = ACTIVE_USER_CACHE.get(sessionEmail);
  if (cachedUser && cachedUser.expiresAt > Date.now()) {
    dbUser = cachedUser.user;
  } else {
    await dbConnect();
    const escaped = sessionEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    dbUser = await User.findOne({
      email: { $regex: new RegExp(`^${escaped}$`, 'i') }
    })
      .select('name email role isActive dojoId dojoName')
      .lean();
    if (dbUser) {
      ACTIVE_USER_CACHE.set(sessionEmail, {
        user: dbUser,
        expiresAt: Date.now() + ACTIVE_USER_CACHE_TTL_MS
      });
    }
  }

  if (!dbUser) {
    return {
      ok: false,
      code: 'USER_NOT_FOUND',
      email: sessionEmail,
      error: `La cuenta ${sessionEmail} no está registrada como usuario autorizado en la base de datos de ISKF.`
    };
  }

  if (!dbUser.isActive) {
    return {
      ok: false,
      code: 'USER_INACTIVE',
      email: sessionEmail,
      error: `La cuenta ${sessionEmail} se encuentra desactivada. Solicite al administrador activarla en el Panel de Usuarios.`
    };
  }

  if (!ALLOWED_EVALUATOR_ROLES.has(dbUser.role)) {
    return {
      ok: false,
      code: 'ROLE_NOT_ALLOWED',
      email: sessionEmail,
      error: `Tu rol actual (${dbUser.role}) no tiene permisos para participar en la mesa de evaluación técnica.`
    };
  }

  return {
    ok: true,
    session,
    user: {
      id: dbUser._id.toString(),
      name: dbUser.name || session.user.name || 'Sensei ISKF',
      email: dbUser.email.trim().toLowerCase(),
      role: dbUser.role,
      isActive: Boolean(dbUser.isActive),
      dojoId: dbUser.dojoId ? dbUser.dojoId.toString() : null,
      dojoName: dbUser.dojoName || ''
    },
    isAdmin: dbUser.role === 'admin',
    isEditor: dbUser.role === 'editor',
    isSensei: dbUser.role === 'sensei'
  };
}

/**
 * Asegura que una convocatoria tenga un PIN de 6 dígitos persistido en BD
 * (útil para convocatorias creadas antes de esta actualización de seguridad).
 */
export async function ensureCallEvaluatorPin(callDoc, TechnicalExamCallModel) {
  if (!callDoc) return null;
  if (callDoc.evaluatorPin && /^\d{6}$/.test(String(callDoc.evaluatorPin))) {
    return String(callDoc.evaluatorPin);
  }
  const newPin = generateEvaluatorPin();
  if (callDoc._id && TechnicalExamCallModel) {
    await TechnicalExamCallModel.updateOne(
      { _id: callDoc._id },
      { $set: { evaluatorPin: newPin, evaluatorPinUpdatedAt: new Date() } }
    );
  }
  callDoc.evaluatorPin = newPin;
  return newPin;
}

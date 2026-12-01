'use client';

import React, { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { signIn, signOut } from 'next-auth/react';
import Link from 'next/link';
import {
  ShieldCheck,
  ShieldAlert,
  Lock,
  KeyRound,
  LogIn,
  LogOut,
  Loader2,
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  UserCheck
} from 'lucide-react';
import { verifyEvaluatorPinForCall } from '../../lib/actions/technicalExams';

export default function EvaluatorAccessGate({
  authStatus,
  error,
  userEmail,
  expectedEvaluatorName,
  evaluator,
  callMeta,
  callToken,
  senseiToken
}) {
  const router = useRouter();
  const [pinDigits, setPinDigits] = useState(['', '', '', '', '', '']);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isAuthActionLoading, setIsAuthActionLoading] = useState(false);
  const [pinError, setPinError] = useState('');
  const [pinSuccess, setPinSuccess] = useState(false);
  const inputRefs = useRef([]);

  const callbackUrl = `/evaluar/${encodeURIComponent(callToken || '')}/${encodeURIComponent(senseiToken || '')}`;

  useEffect(() => {
    if (authStatus === 'PIN_REQUIRED' && inputRefs.current[0]) {
      inputRefs.current[0].focus();
    }
  }, [authStatus]);

  const handleGoogleSignIn = async () => {
    setIsAuthActionLoading(true);
    try {
      await signIn('google', { callbackUrl });
    } catch {
      setIsAuthActionLoading(false);
    }
  };

  const handleSwitchAccount = async () => {
    setIsAuthActionLoading(true);
    try {
      await signOut({ redirect: false });
      await signIn('google', { callbackUrl });
    } catch {
      setIsAuthActionLoading(false);
    }
  };

  const submitPin = async (pinString) => {
    const clean = String(pinString || '').replace(/\D/g, '');
    if (clean.length !== 6) {
      setPinError('Ingresa los 6 dígitos del PIN de mesa.');
      return;
    }

    setIsVerifying(true);
    setPinError('');

    try {
      const res = await verifyEvaluatorPinForCall({
        accessToken: callToken,
        evaluatorToken: senseiToken,
        pin: clean
      });

      if (res?.success) {
        setPinSuccess(true);
        router.refresh();
      } else {
        setPinError(res?.error || 'PIN incorrecto. Verifica con el Director de Mesa.');
        setPinDigits(['', '', '', '', '', '']);
        setTimeout(() => inputRefs.current[0]?.focus(), 50);
      }
    } catch {
      setPinError('Error de conexión al verificar el PIN. Intenta nuevamente.');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleDigitChange = (index, rawValue) => {
    const digitsOnly = String(rawValue || '').replace(/\D/g, '');
    setPinError('');

    if (digitsOnly.length > 1) {
      // Pegado completo o autocompletado de 6 dígitos
      const next = ['', '', '', '', '', ''];
      for (let i = 0; i < 6 && i < digitsOnly.length; i++) {
        next[i] = digitsOnly[i];
      }
      setPinDigits(next);
      const focusIdx = Math.min(5, digitsOnly.length);
      inputRefs.current[focusIdx]?.focus();
      if (digitsOnly.length >= 6) {
        submitPin(next.join(''));
      }
      return;
    }

    const next = [...pinDigits];
    next[index] = digitsOnly;
    setPinDigits(next);

    if (digitsOnly && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }

    const joined = next.join('');
    if (joined.length === 6) {
      submitPin(joined);
    }
  };

  const handleKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !pinDigits[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      inputRefs.current[index + 1]?.focus();
    } else if (e.key === 'Enter') {
      const joined = pinDigits.join('');
      if (joined.length === 6) {
        submitPin(joined);
      }
    }
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    submitPin(pinDigits.join(''));
  };

  // 1. Pantalla de verificación de PIN (Usuario autenticado y autorizado en BD)
  if (authStatus === 'PIN_REQUIRED') {
    return (
      <div className="min-h-screen bg-linear-to-b from-slate-950 via-slate-900 to-black text-white flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white/8 backdrop-blur-xl border border-white/15 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
          <div className="text-center space-y-3">
            <div className="w-16 h-16 rounded-2xl bg-amber-500/20 text-amber-300 flex items-center justify-center mx-auto border border-amber-400/30 shadow-lg shadow-amber-500/10">
              <KeyRound className="w-8 h-8" />
            </div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-[11px] font-bold">
              <UserCheck className="w-3.5 h-3.5" />
              <span>{evaluator?.name || 'Sinodal'} • {userEmail}</span>
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">
                PIN de Mesa Evaluadora
              </h1>
              <p className="text-xs sm:text-sm text-slate-300 mt-1 leading-relaxed">
                {callMeta?.title ? `${callMeta.title} (${callMeta.dojoName})` : 'Convocatoria Técnica ISKF'}
              </p>
              <p className="text-xs text-slate-400 mt-2">
                Ingresa el código PIN de 6 dígitos provisto por el Director de Mesa para desbloquear tu evaluación.
              </p>
            </div>
          </div>

          <form onSubmit={handleFormSubmit} className="space-y-5">
            <div className="flex items-center justify-center gap-2 sm:gap-2.5">
              {pinDigits.map((digit, idx) => (
                <input
                  key={idx}
                  ref={el => { inputRefs.current[idx] = el; }}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={digit}
                  disabled={isVerifying || pinSuccess}
                  onChange={(e) => handleDigitChange(idx, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(idx, e)}
                  aria-label={`Dígito ${idx + 1} del PIN`}
                  className="w-11 h-14 sm:w-12 sm:h-16 text-center text-2xl font-black font-mono rounded-2xl bg-slate-900/90 border-2 border-slate-700 text-white focus:border-amber-400 focus:ring-4 focus:ring-amber-400/20 focus:outline-none transition-all disabled:opacity-50"
                />
              ))}
            </div>

            {pinError && (
              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs font-semibold">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{pinError}</span>
              </div>
            )}

            {pinSuccess && (
              <div className="flex items-center justify-center gap-2 p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-xs font-bold">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>PIN verificado. Ingresando al tatami...</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isVerifying || pinSuccess || pinDigits.join('').length !== 6}
              className="w-full py-3.5 px-5 rounded-2xl bg-amber-400 hover:bg-amber-300 disabled:bg-slate-700 disabled:text-slate-400 text-slate-950 font-black text-sm tracking-wide transition-all cursor-pointer flex items-center justify-center gap-2 shadow-lg active:scale-[0.98]"
            >
              {isVerifying || pinSuccess ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{pinSuccess ? 'Abriendo Mesa...' : 'Verificando PIN...'}</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>Desbloquear Mesa Técnica</span>
                </>
              )}
            </button>
          </form>

          <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={handleSwitchAccount}
              disabled={isAuthActionLoading}
              className="text-slate-400 hover:text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Cambiar cuenta</span>
            </button>
            <span className="text-[11px] text-slate-500 font-mono">ISKF Seguridad v2</span>
          </div>
        </div>
      </div>
    );
  }

  // 2. Pantalla de inicio de sesión con Google (No autenticado)
  if (authStatus === 'UNAUTHENTICATED') {
    return (
      <div className="min-h-screen bg-linear-to-b from-slate-950 via-slate-900 to-black text-white flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white/8 backdrop-blur-xl border border-white/15 rounded-3xl p-6 sm:p-8 text-center shadow-2xl space-y-6">
          <div className="w-16 h-16 rounded-2xl bg-indigo-500/20 text-indigo-300 flex items-center justify-center mx-auto border border-indigo-400/30">
            <Lock className="w-8 h-8" />
          </div>

          <div className="space-y-2">
            <span className="inline-block text-[10px] font-black uppercase tracking-widest text-amber-300 bg-amber-500/15 px-3 py-1 rounded-full border border-amber-400/25">
              Acceso Restringido — Tribunal ISKF
            </span>
            <h1 className="text-xl sm:text-2xl font-black text-white">
              Identificación de Sinodal
            </h1>
            {callMeta?.title && (
              <p className="text-xs font-bold text-indigo-200">
                {callMeta.title} • {callMeta.dojoName}
              </p>
            )}
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed pt-1">
              Para evaluar en esta mesa debes iniciar sesión con tu cuenta de Google autorizada y activa en ISKF Costa Rica{expectedEvaluatorName ? ` (${expectedEvaluatorName})` : ''}.
            </p>
          </div>

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={isAuthActionLoading}
            className="w-full py-3.5 px-5 rounded-2xl bg-white hover:bg-slate-100 text-slate-900 font-black text-sm transition-all cursor-pointer flex items-center justify-center gap-2.5 shadow-xl active:scale-[0.98] disabled:opacity-60"
          >
            {isAuthActionLoading ? (
              <Loader2 className="w-4 h-4 animate-spin text-slate-700" />
            ) : (
              <LogIn className="w-4 h-4 text-[#2D2E83]" />
            )}
            <span>{isAuthActionLoading ? 'Redirigiendo a Google...' : 'Iniciar sesión con Google'}</span>
          </button>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Después de verificar tu cuenta activa, el sistema te solicitará el PIN de 6 dígitos de la mesa evaluadora.
          </p>
        </div>
      </div>
    );
  }

  // 3. Cuenta no autorizada, inactiva, rol insuficiente o enlace de otro sinodal
  const isAccountIssue = ['USER_NOT_FOUND', 'USER_INACTIVE', 'ROLE_NOT_ALLOWED', 'TOKEN_MISMATCH'].includes(authStatus);

  return (
    <div className="min-h-screen bg-linear-to-b from-slate-950 via-slate-900 to-black text-white flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white/8 backdrop-blur-xl border border-rose-500/30 rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-2xl">
        <div className="w-16 h-16 rounded-2xl bg-rose-500/20 text-rose-400 flex items-center justify-center mx-auto border border-rose-500/30">
          <ShieldAlert className="w-8 h-8" />
        </div>

        <div className="space-y-2">
          <span className="inline-block text-[10px] font-black uppercase tracking-widest text-rose-300 bg-rose-500/15 px-3 py-1 rounded-full border border-rose-400/25">
            Acceso Denegado
          </span>
          <h1 className="text-xl font-black text-white">
            {authStatus === 'TOKEN_MISMATCH'
              ? 'Enlace Asignado a Otro Sensei'
              : authStatus === 'USER_INACTIVE'
              ? 'Cuenta Desactivada'
              : 'No Autorizado para Esta Mesa'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
            {error || 'No fue posible validar tus credenciales de acceso para esta mesa de evaluación.'}
          </p>
          {userEmail && (
            <div className="inline-block px-3 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono text-slate-300 mt-1">
              Sesión actual: {userEmail}
            </div>
          )}
        </div>

        <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-2.5">
          {isAccountIssue && (
            <button
              type="button"
              onClick={handleSwitchAccount}
              disabled={isAuthActionLoading}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-slate-900 text-xs font-black transition-all cursor-pointer"
            >
              {isAuthActionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" />}
              <span>Cambiar de cuenta Google</span>
            </button>
          )}
          <Link
            href="/"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-all border border-white/15"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Ir al Inicio</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

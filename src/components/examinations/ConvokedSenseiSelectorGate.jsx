'use client';

import React, { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  KeyRound,
  ShieldCheck,
  UserCheck,
  Users,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowRightLeft,
  X,
  AlertTriangle
} from 'lucide-react';
import { verifyPinForCallSession } from '../../lib/actions/technicalExams';
import TechnicalExamEvaluatorCore from './TechnicalExamEvaluatorCore';

function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

function getCanonicalEmailClient(rawEmail, rawName) {
  const email = normalizeEmail(rawEmail);
  const name = String(rawName || '').trim().toLowerCase();
  if (email.includes('roygatjens') || email === 'roy@iskf.cr' || email.includes('senseiroy') || name.includes('roy gatjens')) {
    return 'roygatjens@iskf.cr';
  }
  if (email.includes('meiyoiskf') || email.includes('delia') || name.includes('delia calder')) {
    return 'meiyoiskf@gmail.com';
  }
  if (email.includes('luis.roman') || name.includes('luis román') || name.includes('luis roman')) {
    return 'luis.roman@sekcostarica.com';
  }
  if (email.includes('andrea.maroto') || email.includes('andreamaroto') || name.includes('andrea maroto')) {
    return 'andrea.maroto@sekcostarica.com';
  }
  return email;
}

export default function ConvokedSenseiSelectorGate({
  call,
  students = [],
  syllabi = [],
  initialEvaluations = [],
  currentUser = null,
  isAdmin = false,
  gradeConfig = null,
  initialPinVerified = false,
  initialSelectedEvaluator = null,
  autoEnterSelected = false
}) {
  const callId = String(call?._id || call?.id || '');
  const sessionEmail = normalizeEmail(currentUser?.email);
  const sessionCanonicalEmail = getCanonicalEmailClient(sessionEmail, currentUser?.name);

  // Lista estricta de Senseis convocados oficialmente en esta convocatoria (call.evaluators)
  const convokedEvaluators = useMemo(() => {
    const rawList = Array.isArray(call?.evaluators) ? call.evaluators : [];
    const map = new Map();
    rawList.forEach((ev) => {
      const cEmail = getCanonicalEmailClient(ev?.email, ev?.name);
      if (!cEmail || map.has(cEmail)) return;
      map.set(cEmail, {
        name: ev?.name || 'Sensei Convocado',
        email: cEmail,
        role: ev?.role || 'Sinodal'
      });
    });
    return Array.from(map.values());
  }, [call?.evaluators]);

  // Pre-seleccionar el evaluador inicial o el que coincida con la sesión si está convocado
  const resolvedInitialEvaluator = useMemo(() => {
    if (initialSelectedEvaluator?.email) {
      const targetEmail = getCanonicalEmailClient(initialSelectedEvaluator.email, initialSelectedEvaluator.name);
      const found = convokedEvaluators.find((e) => e.email === targetEmail);
      if (found) return found;
    }
    if (sessionCanonicalEmail) {
      const selfFound = convokedEvaluators.find((e) => e.email === sessionCanonicalEmail);
      if (selfFound) return selfFound;
    }
    return convokedEvaluators.length === 1 ? convokedEvaluators[0] : null;
  }, [initialSelectedEvaluator, convokedEvaluators, sessionCanonicalEmail]);

  const [selectedEvaluator, setSelectedEvaluator] = useState(() => resolvedInitialEvaluator);
  const [pinVerified, setPinVerified] = useState(() => Boolean(initialPinVerified));
  const [isEntered, setIsEntered] = useState(
    () => Boolean(autoEnterSelected && initialPinVerified && resolvedInitialEvaluator)
  );
  const [showSwitchModal, setShowSwitchModal] = useState(false);

  const [pinDigits, setPinDigits] = useState(['', '', '', '', '', '']);
  const [isVerifyingPin, setIsVerifyingPin] = useState(false);
  const [pinError, setPinError] = useState('');
  const inputRefs = useRef([]);

  const handleOpenSwitchModal = useCallback(() => {
    setShowSwitchModal(true);
  }, []);

  const handlePinRequired = useCallback((msg) => {
    setPinVerified(false);
    setIsEntered(false);
    setPinError(
      msg || 'El PIN de mesa expiró o fue actualizado. Ingresa el PIN de 6 dígitos vigente para continuar.'
    );
  }, []);

  useEffect(() => {
    if (!isEntered && !pinVerified && inputRefs.current[0]) {
      inputRefs.current[0].focus();
    }
  }, [isEntered, pinVerified]);

  const verifyPinAndProceed = async (pinString, evaluatorOverride = null) => {
    const targetEval = evaluatorOverride || selectedEvaluator;
    const clean = String(pinString || '').replace(/\D/g, '');

    if (clean.length !== 6) {
      setPinError('Ingresa los 6 dígitos del PIN de mesa.');
      return;
    }

    setIsVerifyingPin(true);
    setPinError('');

    try {
      const res = await verifyPinForCallSession({
        callId,
        pin: clean
      });

      if (res?.success) {
        setPinVerified(true);
        setPinDigits(['', '', '', '', '', '']);
        if (targetEval) {
          setIsEntered(true);
        }
      } else {
        setPinError(res?.error || 'PIN incorrecto. Verifica con el Director de Mesa.');
        setPinDigits(['', '', '', '', '', '']);
        setTimeout(() => inputRefs.current[0]?.focus(), 50);
      }
    } catch {
      setPinError('Error de conexión al verificar el PIN. Intenta nuevamente.');
    } finally {
      setIsVerifyingPin(false);
    }
  };

  const handleDigitChange = (index, rawValue) => {
    const digitsOnly = String(rawValue || '').replace(/\D/g, '');
    setPinError('');

    if (digitsOnly.length > 1) {
      const next = ['', '', '', '', '', ''];
      for (let i = 0; i < 6 && i < digitsOnly.length; i++) {
        next[i] = digitsOnly[i];
      }
      setPinDigits(next);
      const focusIdx = Math.min(5, digitsOnly.length);
      inputRefs.current[focusIdx]?.focus();
      if (digitsOnly.length >= 6 && selectedEvaluator) {
        verifyPinAndProceed(next.join(''), selectedEvaluator);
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
    if (joined.length === 6 && selectedEvaluator) {
      verifyPinAndProceed(joined, selectedEvaluator);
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
      e.preventDefault();
      handleSubmitGate();
    }
  };

  const handleSubmitGate = async (e) => {
    if (e) e.preventDefault();
    if (!selectedEvaluator) {
      setPinError('Selecciona primero el Sensei convocado en nombre del cual vas a calificar.');
      return;
    }
    if (pinVerified) {
      setPinError('');
      setIsEntered(true);
      return;
    }
    await verifyPinAndProceed(pinDigits.join(''), selectedEvaluator);
  };

  // Si no hay ningún Sensei configurado en la convocatoria
  if (convokedEvaluators.length === 0) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center p-4">
        <div className="max-w-lg w-full bg-slate-900 text-white border border-amber-500/40 rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-2xl">
          <div className="w-16 h-16 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center mx-auto border border-amber-400/30">
            <AlertTriangle className="w-8 h-8" />
          </div>
          <div className="space-y-2">
            <h2 className="text-xl font-black text-white">
              Sin Senseis Convocados en el Tribunal
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              Esta convocatoria aún no tiene sinodales asignados. Para registrar calificaciones es obligatorio seleccionar un Sensei convocado oficialmente en la convocatoria.
            </p>
          </div>
          {isAdmin && callId && (
            <Link
              href={`/admin/examinations/technical/${callId}/bloques`}
              className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs sm:text-sm transition-all shadow-lg"
            >
              <Users className="w-4 h-4" />
              <span>Configurar Tribunal y Horarios</span>
            </Link>
          )}
        </div>
      </div>
    );
  }

  // Pantalla de selección de Sensei convocado + validación de PIN
  if (!isEntered || !pinVerified || !selectedEvaluator) {
    return (
      <div className="min-h-[82vh] flex items-center justify-center p-3 sm:p-5">
        <div className="max-w-2xl w-full bg-slate-950 text-white border border-slate-800 rounded-3xl p-5 sm:p-8 shadow-2xl space-y-6">
          {/* Cabecera con sesión activa verificada */}
          <div className="text-center space-y-3">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-xs font-bold">
              <UserCheck className="w-4 h-4 shrink-0" />
              <span>
                Sesión validada: {currentUser?.name || 'Sensei'} ({currentUser?.email || ''})
              </span>
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white">
                Seleccionar Sensei del Tribunal
              </h1>
              <p className="text-xs sm:text-sm text-slate-300 mt-1">
                {call?.title || 'Convocatoria Técnica ISKF'} {call?.dojoName ? `• ${call.dojoName}` : ''}
              </p>
              <p className="text-xs text-slate-400 mt-1.5 max-w-lg mx-auto leading-relaxed">
                Elige en nombre de cuál <strong>Sensei convocado</strong> de esta evaluación vas a registrar las notas y valida el acceso con el <strong>PIN de mesa de 6 dígitos</strong>.
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmitGate} className="space-y-6">
            {/* Paso 1: Elegir Sensei Convocado */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-black uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                  <Users className="w-4 h-4" />
                  <span>1. Senseis Convocados en esta Evaluación ({convokedEvaluators.length})</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {convokedEvaluators.map((ev) => {
                  const isSelected = selectedEvaluator?.email === ev.email;
                  const isSelf = sessionCanonicalEmail && ev.email === sessionCanonicalEmail;
                  return (
                    <button
                      key={ev.email}
                      type="button"
                      onClick={() => {
                        setSelectedEvaluator(ev);
                        setPinError('');
                      }}
                      className={`text-left p-3.5 rounded-2xl border-2 transition-all cursor-pointer flex items-start justify-between gap-3 ${
                        isSelected
                          ? 'bg-amber-400/15 border-amber-400 shadow-lg shadow-amber-500/10 ring-2 ring-amber-400/30'
                          : 'bg-slate-900/90 border-slate-800 hover:border-slate-600 hover:bg-slate-900'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`text-sm font-black truncate ${isSelected ? 'text-amber-300' : 'text-white'}`}>
                            {ev.name}
                          </span>
                          {isSelf && (
                            <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/35 text-emerald-300 text-[10px] font-black uppercase">
                              Tu cuenta
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono truncate mt-0.5">
                          {ev.email}
                        </div>
                        <div className="text-[10px] text-slate-400 font-semibold mt-1 uppercase tracking-wider">
                          {ev.role || 'Sinodal Convocado'}
                        </div>
                      </div>
                      <div
                        className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 border ${
                          isSelected
                            ? 'bg-amber-400 border-amber-300 text-slate-950'
                            : 'bg-slate-950 border-slate-700 text-transparent'
                        }`}
                      >
                        <CheckCircle2 className="w-4 h-4" />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Paso 2: Validación de PIN de Mesa (6 dígitos) */}
            <div className="space-y-3 pt-2 border-t border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-black uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4" />
                  <span>2. Validación de PIN de Mesa (6 dígitos)</span>
                </label>
                {pinVerified && (
                  <button
                    type="button"
                    onClick={() => {
                      setPinVerified(false);
                      setPinDigits(['', '', '', '', '', '']);
                    }}
                    className="text-[11px] text-slate-400 hover:text-amber-300 underline cursor-pointer"
                  >
                    Reingresar PIN
                  </button>
                )}
              </div>

              {pinVerified ? (
                <div className="flex items-center gap-2.5 p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-xs font-bold">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                  <span>
                    PIN de mesa verificado para tu sesión actual. Puedes ingresar directamente a evaluar como el Sensei seleccionado.
                  </span>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-slate-400">
                    Digita el código PIN de 6 dígitos de esta convocatoria para habilitar el registro de notas en MongoDB.
                  </p>
                  <div className="flex items-center justify-center gap-2 sm:gap-2.5">
                    {pinDigits.map((digit, idx) => (
                      <input
                        key={idx}
                        ref={(el) => {
                          inputRefs.current[idx] = el;
                        }}
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        value={digit}
                        disabled={isVerifyingPin}
                        onChange={(e) => handleDigitChange(idx, e.target.value)}
                        onKeyDown={(e) => handleKeyDown(idx, e)}
                        aria-label={`Dígito ${idx + 1} del PIN de mesa`}
                        className="w-11 h-14 sm:w-12 sm:h-15 text-center text-2xl font-black font-mono rounded-2xl bg-slate-900 border-2 border-slate-700 text-white focus:border-amber-400 focus:ring-4 focus:ring-amber-400/20 focus:outline-none transition-all disabled:opacity-50"
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>

            {pinError && (
              <div className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs font-semibold">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{pinError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={
                isVerifyingPin ||
                !selectedEvaluator ||
                (!pinVerified && pinDigits.join('').length !== 6)
              }
              className="w-full py-3.5 px-5 rounded-2xl bg-amber-400 hover:bg-amber-300 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-black text-sm tracking-wide transition-all cursor-pointer flex items-center justify-center gap-2 shadow-lg active:scale-[0.98]"
            >
              {isVerifyingPin ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Verificando PIN...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {selectedEvaluator
                      ? `Ingresar a Evaluar como ${selectedEvaluator.name}`
                      : 'Selecciona un Sensei Convocado'}
                  </span>
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Evaluador activo seleccionado + PIN verificado
  const isActingOnBehalf =
    sessionCanonicalEmail && selectedEvaluator.email !== sessionCanonicalEmail;

  const initialMatchesSelected =
    initialSelectedEvaluator?.email &&
    getCanonicalEmailClient(initialSelectedEvaluator.email, initialSelectedEvaluator.name) ===
      selectedEvaluator.email;

  return (
    <div className="w-full space-y-2">
      {/* Cinta superior informativa cuando la sesión está calificando en nombre de otro Sensei convocado */}
      {isActingOnBehalf && (
        <div className="bg-indigo-950 border border-amber-400/40 text-white px-3.5 py-2 rounded-2xl flex flex-wrap items-center justify-between gap-2 text-xs shadow-sm">
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-2 py-0.5 rounded-md bg-amber-400 text-slate-950 font-black text-[10px] uppercase shrink-0">
              En nombre de
            </span>
            <span className="font-black text-amber-300 truncate">{selectedEvaluator.name}</span>
            <span className="text-slate-400 hidden sm:inline">•</span>
            <span className="text-slate-300 text-[11px] truncate hidden sm:inline">
              Sesión validada: {currentUser?.name} ({currentUser?.email})
            </span>
          </div>
          {convokedEvaluators.length > 1 && (
            <button
              type="button"
              onClick={() => setShowSwitchModal(true)}
              className="px-2.5 py-1 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white font-bold text-[11px] flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
            >
              <ArrowRightLeft className="w-3.5 h-3.5 text-amber-300" />
              <span>Cambiar Sensei</span>
            </button>
          )}
        </div>
      )}

      <TechnicalExamEvaluatorCore
        key={`${callId}_${selectedEvaluator.email}`}
        call={call}
        evaluator={selectedEvaluator}
        students={students}
        syllabi={syllabi}
        initialEvaluations={initialMatchesSelected ? initialEvaluations : []}
        isAdmin={isAdmin}
        gradeConfig={gradeConfig}
        onChangeEvaluator={convokedEvaluators.length > 1 ? handleOpenSwitchModal : null}
        onPinRequired={handlePinRequired}
      />

      {/* Modal rápido para cambiar de Sensei convocado */}
      {showSwitchModal && (
        <div className="fixed inset-0 z-[1200] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-lg w-full bg-slate-950 text-white border border-slate-700 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
                  <ArrowRightLeft className="w-5 h-5 text-amber-400" />
                  <span>Cambiar Sensei Convocado</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Las notas que registres se guardarán bajo el Sensei seleccionado en el Tribunal de esta convocatoria.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSwitchModal(false)}
                className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                aria-label="Cerrar selector de Sensei"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-1">
              {convokedEvaluators.map((ev) => {
                const isCurrent = selectedEvaluator?.email === ev.email;
                const isSelf = sessionCanonicalEmail && ev.email === sessionCanonicalEmail;
                return (
                  <button
                    key={ev.email}
                    type="button"
                    onClick={() => {
                      setSelectedEvaluator(ev);
                      setShowSwitchModal(false);
                    }}
                    className={`w-full text-left p-3.5 rounded-2xl border-2 transition-all cursor-pointer flex items-center justify-between gap-3 ${
                      isCurrent
                        ? 'bg-amber-400/15 border-amber-400'
                        : 'bg-slate-900 border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`text-sm font-black ${isCurrent ? 'text-amber-300' : 'text-white'}`}>
                          {ev.name}
                        </span>
                        {isSelf && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 text-[10px] font-black uppercase">
                            Tu cuenta
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono truncate">{ev.email}</div>
                    </div>
                    {isCurrent ? (
                      <span className="px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 text-[10px] font-black uppercase shrink-0">
                        Activo
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 text-[10px] font-bold shrink-0">
                        Elegir
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

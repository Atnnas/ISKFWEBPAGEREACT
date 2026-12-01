'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Clock, Star, Users, ArrowLeft, KeyRound, Copy, Check, RefreshCw } from 'lucide-react';
import { regenerateExamCallPin } from '../../lib/actions/technicalExams';

export default function TechnicalExamTabNav({
  callId,
  callTitle,
  dojoName,
  schedulesCount = 0,
  evaluatorsCount = 0,
  status = 'pendiente',
  evaluatorPin = ''
}) {
  const pathname = usePathname() || '';
  const [currentPin, setCurrentPin] = useState(evaluatorPin);
  const [copiedPin, setCopiedPin] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);

  const isBloques = pathname.includes('/bloques');
  const isEvaluar = pathname.includes('/evaluar');
  const isMonitor = pathname.includes('/monitor');

  const handleCopyPin = () => {
    if (!currentPin) return;
    navigator.clipboard?.writeText(currentPin);
    setCopiedPin(true);
    setTimeout(() => setCopiedPin(false), 2000);
  };

  const handleRegeneratePin = async () => {
    if (isRegenerating || !callId) return;
    const confirmed = window.confirm(
      '¿Regenerar el PIN de mesa de 6 dígitos?\n\nAl generar un nuevo PIN, los sinodales que ya habían ingresado deberán digitar el nuevo código para continuar guardando calificaciones.'
    );
    if (!confirmed) return;

    setIsRegenerating(true);
    try {
      const res = await regenerateExamCallPin({ callId });
      if (res?.success && res.evaluatorPin) {
        setCurrentPin(res.evaluatorPin);
      }
    } catch (err) {
      console.error('Error regenerando PIN de mesa:', err);
    } finally {
      setIsRegenerating(false);
    }
  };

  return (
    <div className="bg-white border-b border-gray-200 sticky top-0 z-40 shadow-xs w-full">
      <div className="w-full px-2 sm:px-4 md:px-5 py-2 flex flex-wrap items-center justify-between gap-3">
        {/* Lado izquierdo: Botón volver + Título de Convocatoria */}
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/admin/examinations/technical"
            className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95 shrink-0"
            title="Volver al listado general de convocatorias"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Volver</span>
          </Link>

          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-sm sm:text-base font-black text-gray-900 truncate">
                {callTitle || 'Convocatoria Técnica'}
              </h1>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                status === 'cerrado'
                  ? 'bg-red-100 text-red-800 border border-red-200'
                  : status === 'en_evaluacion' || status === 'en_tatami'
                  ? 'bg-amber-100 text-amber-800 border border-amber-200 animate-pulse'
                  : 'bg-blue-100 text-blue-800 border border-blue-200'
              }`}>
                {status === 'cerrado' ? 'Cerrada' : (status === 'en_evaluacion' || status === 'en_tatami') ? 'En Curso' : 'Abierta'}
              </span>

              {currentPin && (
                <div
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-bold shadow-2xs"
                  title="PIN de 6 dígitos requerido para que los sinodales ingresen a evaluar"
                >
                  <KeyRound className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span className="text-[10px] uppercase tracking-wider text-amber-700 font-black">PIN Mesa:</span>
                  <span className="font-mono font-black tracking-widest text-sm text-amber-950 select-all">
                    {currentPin}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyPin}
                    className="p-0.5 text-amber-700 hover:text-amber-950 cursor-pointer transition-colors"
                    title="Copiar PIN de mesa"
                  >
                    {copiedPin ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                  {status !== 'cerrado' && (
                    <button
                      type="button"
                      onClick={handleRegeneratePin}
                      disabled={isRegenerating}
                      className="p-0.5 text-amber-700 hover:text-rose-700 cursor-pointer transition-colors disabled:opacity-40"
                      title="Regenerar nuevo PIN de mesa (invalida sesiones anteriores)"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isRegenerating ? 'animate-spin' : ''}`} />
                    </button>
                  )}
                </div>
              )}
            </div>
            {dojoName && (
              <p className="text-xs text-gray-500 font-medium truncate">
                {dojoName}
              </p>
            )}
          </div>
        </div>

        {/* Lado derecho: Selector de Pestañas Dedicadas */}
        <nav aria-label="Navegación de Convocatoria Técnica" className="flex items-center gap-1.5 p-1 bg-gray-100/90 rounded-xl text-xs font-bold overflow-x-auto max-w-full">
          <Link
            href={`/admin/examinations/technical/${callId}/bloques`}
            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              isBloques
                ? 'bg-white text-indigo-950 shadow-2xs font-black'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Clock className="w-3.5 h-3.5 text-indigo-600" />
            <span>📋 Bloques y Horarios</span>
            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-indigo-50 text-indigo-700 font-mono">
              {schedulesCount}
            </span>
          </Link>

          <Link
            href={`/admin/examinations/technical/${callId}/evaluar`}
            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              isEvaluar
                ? 'bg-white text-amber-950 shadow-2xs font-black'
                : 'text-gray-600 hover:text-gray-900'
            }`}
            title="Califica técnica por técnica con estrellas a la par de los otros jueces"
          >
            <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
            <span>⭐ Mi Evaluación</span>
            <span className="text-[9px] px-1.5 py-0.2 rounded-full border bg-amber-50 text-amber-800 border-amber-200">
              Admin Juez
            </span>
          </Link>

          <Link
            href={`/admin/examinations/technical/${callId}/monitor`}
            className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              isMonitor
                ? 'bg-white text-blue-950 shadow-2xs font-black'
                : 'text-gray-600 hover:text-gray-900'
            }`}
            title="Supervisa en vivo el avance de los Senseis evaluadores y envía sus enlaces"
          >
            <Users className="w-3.5 h-3.5 text-blue-600" />
            <span>📡 Monitor del Tribunal</span>
            <span className="text-[10px] px-1.5 py-0.2 rounded-full font-mono bg-blue-50 text-blue-700">
              {evaluatorsCount}
            </span>
          </Link>
        </nav>
      </div>
    </div>
  );
}

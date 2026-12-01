import { NextResponse } from 'next/server';
import { saveEvaluatorBlockBatchGrades } from '../../../../../lib/actions/technicalExams';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * Endpoint REST dedicado para la sincronización en lote de Dexie Outbox -> MongoDB.
 * Evita la serialización FIFO de Server Actions de Next.js y soporta cancelación real vía AbortController.
 */
export async function POST(request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, error: 'Cuerpo JSON inválido.' },
        { status: 400 }
      );
    }

    const { callId, evaluatorEmail, evaluatorName, grades, phaseCompleted, completedPhase } = body;

    const result = await saveEvaluatorBlockBatchGrades({
      callId,
      evaluatorEmail,
      evaluatorName,
      grades: Array.isArray(grades) ? grades : [],
      phaseCompleted: Boolean(phaseCompleted),
      completedPhase: completedPhase || null
    });

    if (!result?.success) {
      const statusCode =
        result?.code === 'UNAUTHENTICATED' || result?.code === 'PIN_REQUIRED'
          ? 401
          : result?.code === 'USER_INACTIVE' || result?.code === 'ROLE_NOT_ALLOWED' || result?.code === 'EVALUATOR_NOT_CONVOKED'
          ? 403
          : 400;
      return NextResponse.json(result || { success: false, error: 'Error al guardar notas.' }, {
        status: statusCode
      });
    }

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    console.error('Error en POST /api/examinations/technical/batch-grades:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Error interno al guardar calificaciones.' },
      { status: 500 }
    );
  }
}

import { NextResponse } from 'next/server';
import { getTribunalProgressForCall } from '../../../../../lib/actions/technicalExams';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * Endpoint REST directo a MongoDB para el Monitor del Tribunal.
 * Lee siempre datos frescos (forceRefresh: true), evita la cola FIFO de Server Actions
 * y deshabilita cualquier caché HTTP en navegador/proxy.
 */
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const callId = searchParams.get('callId');

    if (!callId) {
      return NextResponse.json(
        { success: false, error: 'Se requiere callId.' },
        { status: 400 }
      );
    }

    const result = await getTribunalProgressForCall({
      callId,
      forceRefresh: true
    });

    if (!result?.success) {
      const statusCode =
        result?.code === 'UNAUTHENTICATED' || result?.code === 'PIN_REQUIRED'
          ? 401
          : result?.code === 'USER_INACTIVE' || result?.code === 'ROLE_NOT_ALLOWED'
          ? 403
          : 400;
      return NextResponse.json(result || { success: false, error: 'Error consultando tribunal.' }, {
        status: statusCode,
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate'
        }
      });
    }

    return NextResponse.json(
      {
        ...result,
        serverFetchedAt: new Date().toISOString()
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate'
        }
      }
    );
  } catch (error) {
    console.error('Error en GET /api/examinations/technical/tribunal-progress:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Error consultando progreso del tribunal.' },
      { status: 500 }
    );
  }
}

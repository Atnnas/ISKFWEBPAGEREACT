import { NextResponse } from 'next/server';
import { auth } from '../../../../../auth';
import { getExamSubmissionsSummary } from '../../../../../lib/actions/examinations';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate'
};

export async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user || session.user.role !== 'admin') {
      return NextResponse.json(
        { success: false, code: 'UNAUTHORIZED', error: 'Acceso restringido a administradores.' },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    const { searchParams } = new URL(request.url);
    const sessionId = String(searchParams.get('sessionId') || '').trim();
    if (!sessionId) {
      return NextResponse.json(
        { success: false, error: 'Se requiere sessionId.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const submissions = await getExamSubmissionsSummary(sessionId);

    return NextResponse.json(
      {
        success: true,
        sessionId,
        submissions: Array.isArray(submissions) ? submissions : [],
        serverFetchedAt: new Date().toISOString()
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    console.error('Error en GET /api/examinations/written/submissions:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Error consultando entregas del examen.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

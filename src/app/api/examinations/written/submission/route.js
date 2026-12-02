import { NextResponse } from 'next/server';
import { auth } from '../../../../../auth';
import { getExamSubmissionById } from '../../../../../lib/actions/examinations';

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
    const submissionId = String(searchParams.get('submissionId') || '').trim();
    if (!submissionId) {
      return NextResponse.json(
        { success: false, error: 'Se requiere submissionId.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const submission = await getExamSubmissionById(submissionId);
    if (!submission) {
      return NextResponse.json(
        { success: false, error: 'Entrega no encontrada en la base de datos.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        success: true,
        submission,
        serverFetchedAt: new Date().toISOString()
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    console.error('Error en GET /api/examinations/written/submission:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Error consultando el detalle de la entrega.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

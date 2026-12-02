import { NextResponse } from 'next/server';
import { auth } from '../../../../../auth';
import { gradeExamSubmission } from '../../../../../lib/actions/examinations';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate'
};

export async function POST(request) {
  try {
    const session = await auth();
    if (!session?.user || session.user.role !== 'admin') {
      return NextResponse.json(
        { success: false, code: 'UNAUTHORIZED', error: 'Acceso restringido a administradores.' },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    const body = await request.json().catch(() => null);
    const submissionId = String(body?.submissionId || '').trim();
    if (!submissionId) {
      return NextResponse.json(
        { success: false, error: 'Se requiere submissionId.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const res = await gradeExamSubmission(submissionId, {
      answersGrading: body.answersGrading,
      senseiFeedback: body.senseiFeedback,
      passed: body.passed,
      isPartialProgress: Boolean(body.isPartialProgress),
      gradedBy: body.gradedBy || session.user.name || 'Sensei ISKF'
    });

    if (!res?.success) {
      return NextResponse.json(
        { success: false, error: res?.error || 'No se pudo guardar la calificacion.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        ...res,
        savedAt: new Date().toISOString()
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    console.error('Error en POST /api/examinations/written/grade:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Error guardando calificacion.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

import { NextResponse } from 'next/server';
import { auth } from '../../../../../auth';
import {
  getExaminationSessions,
  getWrittenExams,
  getDojosForExaminations
} from '../../../../../lib/actions/examinations';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate'
};

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user || session.user.role !== 'admin') {
      return NextResponse.json(
        { success: false, code: 'UNAUTHORIZED', error: 'Acceso restringido a administradores.' },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    const [sessions, writtenExams, dojos] = await Promise.all([
      getExaminationSessions(),
      getWrittenExams(),
      getDojosForExaminations()
    ]);

    return NextResponse.json(
      {
        success: true,
        sessions: Array.isArray(sessions) ? sessions : [],
        writtenExams: Array.isArray(writtenExams) ? writtenExams : [],
        dojos: Array.isArray(dojos) ? dojos : [],
        serverFetchedAt: new Date().toISOString()
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    console.error('Error en GET /api/examinations/written/sessions:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Error consultando examinaciones.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

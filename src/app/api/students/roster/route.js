import { NextResponse } from 'next/server';
import { auth } from '../../../../auth';
import { getStudentsByDojoLight } from '../../../../lib/actions/students';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user || !['admin', 'editor', 'sensei'].includes(session.user.role)) {
      return NextResponse.json({ success: false, error: 'No autorizado.' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const dojoId = searchParams.get('dojoId');
    if (!dojoId) {
      return NextResponse.json({ success: false, error: 'dojoId es requerido.' }, { status: 400 });
    }

    const students = await getStudentsByDojoLight(dojoId);
    return NextResponse.json(
      { success: true, students },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('Error en GET /api/students/roster:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Error cargando padrón de estudiantes.' },
      { status: 500 }
    );
  }
}

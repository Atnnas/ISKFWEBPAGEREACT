import { auth } from "../../../../../../auth";
import { redirect } from "next/navigation";
import { getTechnicalExamCallDetails, getTribunalProgressForCall } from "../../../../../../lib/actions/technicalExams";
import { getExamGradeConfig } from "../../../../../../lib/actions/gradeConfig";
import TribunalProgressMonitor from "../../../../../../components/admin/TribunalProgressMonitor";

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export const metadata = {
  title: 'Monitor del Tribunal - ISKF Admin',
  description: 'Supervisión en vivo de calificaciones y progreso del tribunal examinador.',
};

export default async function TechnicalExamMonitorPage({ params }) {
  const session = await auth();

  if (!session?.user || (session.user.role !== 'admin' && session.user.role !== 'editor')) {
    redirect('/');
  }

  const resolvedParams = await params;
  const callId = resolvedParams?.callId;

  if (!callId) {
    redirect('/admin/examinations/technical');
  }

  const [detailsRes, gradeRes, initialProgressRes] = await Promise.all([
    getTechnicalExamCallDetails(callId),
    getExamGradeConfig(),
    getTribunalProgressForCall({ callId, forceRefresh: true }).catch(() => null)
  ]);

  if (!detailsRes?.success || !detailsRes?.call) {
    redirect('/admin/examinations/technical');
  }

  const { call, students } = detailsRes;

  return (
    <div className="w-full">
      <TribunalProgressMonitor
        call={call}
        students={students}
        isAdmin={session.user.role === 'admin'}
        gradeConfig={gradeRes?.config || null}
        initialProgressData={initialProgressRes?.success ? initialProgressRes : null}
      />
    </div>
  );
}

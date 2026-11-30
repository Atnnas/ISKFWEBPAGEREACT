import { auth } from "../../../../../../auth";
import { redirect } from "next/navigation";
import { getTechnicalExamCallDetails } from "../../../../../../lib/actions/technicalExams";
import { getExamSyllabi } from "../../../../../../lib/actions/syllabi";
import { getExamGradeConfig } from "../../../../../../lib/actions/gradeConfig";
import TechnicalExamEvaluatorCore from "../../../../../../components/examinations/TechnicalExamEvaluatorCore";

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export const metadata = {
  title: 'Mi Evaluación - Mesa Técnica ISKF',
  description: 'Evaluación técnica interactiva por estrellas y criterios en tatami.',
};

export default async function TechnicalExamEvaluarPage({ params }) {
  const session = await auth();

  if (!session?.user || (session.user.role !== 'admin' && session.user.role !== 'editor')) {
    redirect('/');
  }

  const resolvedParams = await params;
  const callId = resolvedParams?.callId;

  if (!callId) {
    redirect('/admin/examinations/technical');
  }

  const [detailsRes, syllabi, gradeRes] = await Promise.all([
    getTechnicalExamCallDetails(callId),
    getExamSyllabi(),
    getExamGradeConfig()
  ]);

  if (!detailsRes?.success || !detailsRes?.call) {
    redirect('/admin/examinations/technical');
  }

  const { call, students } = detailsRes;

  const adminEvaluator = {
    name: session.user.name || 'Sensei Sinodal',
    email: session.user.email,
    role: 'Tribunal Examinador'
  };

  const effectiveSyllabi = (call.status === 'cerrado' && Array.isArray(call.syllabusSnapshots) && call.syllabusSnapshots.length > 0)
    ? call.syllabusSnapshots
    : (syllabi || []);

  return (
    <div className="w-full">
      <TechnicalExamEvaluatorCore
        call={call}
        evaluator={adminEvaluator}
        students={students}
        syllabi={effectiveSyllabi}
        isAdmin={true}
        gradeConfig={gradeRes?.config || null}
      />
    </div>
  );
}

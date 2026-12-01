import { auth } from "../../../../../../auth";
import { redirect } from "next/navigation";
import { getTechnicalExamCallDetails } from "../../../../../../lib/actions/technicalExams";
import { getExamSyllabi } from "../../../../../../lib/actions/syllabi";
import { getExamGradeConfig } from "../../../../../../lib/actions/gradeConfig";
import ConvokedSenseiSelectorGate from "../../../../../../components/examinations/ConvokedSenseiSelectorGate";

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

  const { call, students, pinVerifiedForSession = false, currentUser } = detailsRes;

  const effectiveSyllabi = (call.status === 'cerrado' && Array.isArray(call.syllabusSnapshots) && call.syllabusSnapshots.length > 0)
    ? call.syllabusSnapshots
    : (syllabi || []);

  return (
    <div className="w-full">
      <ConvokedSenseiSelectorGate
        call={call}
        students={students}
        syllabi={effectiveSyllabi}
        currentUser={currentUser || {
          name: session.user.name || 'Sensei Sinodal',
          email: session.user.email,
          role: session.user.role
        }}
        isAdmin={session.user.role === 'admin'}
        gradeConfig={gradeRes?.config || null}
        initialPinVerified={Boolean(pinVerifiedForSession)}
        autoEnterSelected={false}
      />
    </div>
  );
}

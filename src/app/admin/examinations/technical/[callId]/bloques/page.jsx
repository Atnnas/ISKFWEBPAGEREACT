import { auth } from "../../../../../../auth";
import { redirect } from "next/navigation";
import TechnicalExamsView from "../../../../../../components/admin/TechnicalExamsView";
import { getDojosForSelector } from "../../../../../../lib/actions/students";
import { getExamSyllabi } from "../../../../../../lib/actions/syllabi";
import { getExamCostConfig } from "../../../../../../lib/actions/examCosts";
import { getExamGradeConfig } from "../../../../../../lib/actions/gradeConfig";

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export const metadata = {
  title: 'Bloques y Horarios - ISKF Admin',
  description: 'Gestión y configuración de bloques, tandas y horarios de examen técnico.',
};

export default async function TechnicalExamBloquesPage({ params }) {
  const session = await auth();

  if (!session?.user || (session.user.role !== 'admin' && session.user.role !== 'editor')) {
    redirect('/');
  }

  const resolvedParams = await params;
  const callId = resolvedParams?.callId;

  if (!callId) {
    redirect('/admin/examinations/technical');
  }

  const [initialDojos, initialSyllabi, costRes, gradeRes] = await Promise.all([
    getDojosForSelector(),
    getExamSyllabi(),
    getExamCostConfig(),
    getExamGradeConfig()
  ]);

  return (
    <div className="w-full pb-12">
      <TechnicalExamsView 
        initialDojos={initialDojos} 
        initialSyllabi={initialSyllabi} 
        currentUser={session.user} 
        initialExamCosts={costRes?.config}
        initialGradeConfig={gradeRes?.config}
        initialSelectedCallId={callId}
      />
    </div>
  );
}

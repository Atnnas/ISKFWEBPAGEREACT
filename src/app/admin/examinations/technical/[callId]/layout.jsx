import { auth } from "../../../../../auth";
import { redirect } from "next/navigation";
import { getTechnicalExamCallDetails } from "../../../../../lib/actions/technicalExams";
import TechnicalExamTabNav from "../../../../../components/admin/TechnicalExamTabNav";

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function TechnicalExamCallLayout({ children, params }) {
  const session = await auth();

  if (!session?.user || (session.user.role !== 'admin' && session.user.role !== 'editor')) {
    redirect('/');
  }

  const resolvedParams = await params;
  const callId = resolvedParams?.callId;

  if (!callId) {
    redirect('/admin/examinations/technical');
  }

  const detailsRes = await getTechnicalExamCallDetails(callId);
  if (!detailsRes?.success || !detailsRes?.call) {
    redirect('/admin/examinations/technical');
  }

  const { call } = detailsRes;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col w-full -mx-1 sm:-mx-1.5 md:-mx-2 -mt-16 md:-mt-2">
      <TechnicalExamTabNav
        callId={callId}
        callTitle={call.title}
        dojoName={call.dojoName}
        schedulesCount={(call.schedules || []).length}
        evaluatorsCount={(call.evaluators || []).length}
        status={call.status}
        evaluatorPin={call.evaluatorPin || ''}
      />
      <main className="flex-1 w-full px-2 sm:px-3 md:px-4 py-2">
        {children}
      </main>
    </div>
  );
}

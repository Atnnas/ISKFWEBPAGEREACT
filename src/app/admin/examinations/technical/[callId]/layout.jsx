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
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <TechnicalExamTabNav
        callId={callId}
        callTitle={call.title}
        dojoName={call.dojoName}
        schedulesCount={(call.schedules || []).length}
        evaluatorsCount={(call.evaluators || []).length}
        status={call.status}
      />
      <main className="flex-1 w-full max-w-7xl mx-auto px-3 sm:px-6 py-4">
        {children}
      </main>
    </div>
  );
}

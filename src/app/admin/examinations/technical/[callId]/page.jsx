import { redirect } from "next/navigation";

export default async function TechnicalExamCallIndexPage({ params }) {
  const resolvedParams = await params;
  const callId = resolvedParams?.callId;
  redirect(`/admin/examinations/technical/${callId}/bloques`);
}

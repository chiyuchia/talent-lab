import { redirect } from "next/navigation";

export default async function Page({ params }: { params: Promise<{ candidateId: string }> }) {
  const { candidateId } = await params;
  redirect(`/resumes/${encodeURIComponent(candidateId)}`);
}

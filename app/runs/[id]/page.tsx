import { RunViewPage } from "@/components/run/run-view";

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RunViewPage id={id} />;
}

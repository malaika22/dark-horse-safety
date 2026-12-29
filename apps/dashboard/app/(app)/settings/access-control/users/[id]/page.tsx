import { LoginDetailPage } from "@/features/settings/login-detail-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LoginDetailPage key={id} id={id} />;
}

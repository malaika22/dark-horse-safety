import { FormPage } from "@/features/forms/form-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  // Next hands the id over as it is in the address; some ids hold spaces ("asset~2022 13000206-EI").
  const id = decodeURIComponent((await params).id);
  return <FormPage key={id} id={id} />;
}

"use client";

import { useParams } from "next/navigation";
import { CalibrationCertificatePage } from "@/features/fleet/calibration-certificate-page";

export default function Page() {
  const params = useParams<{ code: string }>();
  return <CalibrationCertificatePage code={decodeURIComponent(params.code)} />;
}

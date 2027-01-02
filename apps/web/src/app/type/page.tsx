import type { Metadata } from "next";
import { AdultsOnly } from "@/components/type/adults-only";
import { Overview } from "@/components/type/overview";

export const metadata: Metadata = { title: "Type it yourself" };

export default function TypePage() {
  return (
    <AdultsOnly>
      <Overview />
    </AdultsOnly>
  );
}

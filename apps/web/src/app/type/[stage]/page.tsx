import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdultsOnly } from "@/components/type/adults-only";
import { Lesson } from "@/components/type/lesson";
import { TYPE_STAGES } from "@/content/type";

type Props = { params: Promise<{ stage: string }> };

const find = async ({ params }: Props) => {
  const { stage } = await params;
  return TYPE_STAGES.find((s) => String(s.n) === stage) ?? notFound();
};

export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: `Type it yourself: ${(await find(props)).title}` };
}

export default async function TypeStagePage(props: Props) {
  const { n } = await find(props);
  return (
    <AdultsOnly>
      <Link href="/type" className="font-mono text-sm text-a-cap underline-offset-4 hover:underline">
        ← All stages
      </Link>
      <Lesson key={n} n={n} />
    </AdultsOnly>
  );
}

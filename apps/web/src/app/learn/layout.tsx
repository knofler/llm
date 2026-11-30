import { StageNav } from "@/components/stage-nav";

export default function LearnLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <StageNav />
    </>
  );
}

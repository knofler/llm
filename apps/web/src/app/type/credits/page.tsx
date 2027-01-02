import type { Metadata } from "next";
import Link from "next/link";
import corpus from "../../../../public/type/corpus/pages.json";

export const metadata: Metadata = { title: "Credits for the text" };

const link = "text-a-acc underline underline-offset-4";

export default function CreditsPage() {
  return (
    <main className="mx-auto grid max-w-[760px] gap-5 pt-10 pb-24 pl-[max(20px,env(safe-area-inset-left,0px))] pr-[max(20px,env(safe-area-inset-right,0px))]">
      <Link href="/type" className="font-mono text-sm text-a-cap underline-offset-4 hover:underline">
        ← All stages
      </Link>
      <h1 className="font-display text-3xl font-semibold">Credits for the text</h1>
      <p>
        The text in this track is taken from English Wikipedia and reused under the{" "}
        <a className={link} href={corpus.licenceUrl}>
          Creative Commons Attribution-ShareAlike 4.0 licence
        </a>
        . Wikipedia also offers it under the{" "}
        <a className={link} href="https://www.gnu.org/licenses/fdl-1.3.html">
          GNU Free Documentation License
        </a>
        .
      </p>
      <p className="text-a-stand">
        The text is modified: pictures, tables and formatting are left out, and you then lowercase it and remove characters. The saved copy was taken on {corpus.fetched} and stays under the same licence. It is used when Wikipedia cannot be
        reached, or when a page has changed since. Each link below is the exact version saved; its history lists the authors.
      </p>
      <ul className="grid gap-1.5">
        {corpus.pages.map((p) => (
          <li key={p.title}>
            <a className={link} href={p.url}>
              {p.title}
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}

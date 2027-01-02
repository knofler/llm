import type { MetadataRoute } from "next";

const SITE_URL = "https://llm.bluegreyboxes.com";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date("2026-11-27");
  return [
    { url: SITE_URL, lastModified, changeFrequency: "weekly", priority: 1.0 },
    ...[1, 2, 3, 4, 5, 6, 7].map((n) => ({ url: `${SITE_URL}/learn/${n}`, lastModified, changeFrequency: "monthly" as const, priority: 0.8 })),
    ...["", "/0", "/1", "/2", "/credits"].map((p) => ({ url: `${SITE_URL}/type${p}`, lastModified: new Date("2027-01-02"), changeFrequency: "monthly" as const, priority: 0.7 })),
    { url: `${SITE_URL}/lab`, lastModified, changeFrequency: "monthly", priority: 0.7 },
  ];
}

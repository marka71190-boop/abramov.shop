import type { MetadataRoute } from "next";
import { db, schema as s } from "@/db";
import { SITE } from "@/lib/site";
import { publicWhere, retailWhere } from "@/lib/visibility";

export const dynamic = "force-dynamic";

/** В карту сайта попадает только открытое — скрытые страницы, категории и товары не светятся в поиске. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [pages, cats, products, cue, articles, coaches] = await Promise.all([
    db.select({ slug: s.page.slug, updatedAt: s.page.updatedAt }).from(s.page).where(publicWhere(s.page)),
    db.select({ slug: s.category.slug, updatedAt: s.category.updatedAt }).from(s.category).where(publicWhere(s.category)),
    db.select({ slug: s.product.slug, updatedAt: s.product.updatedAt }).from(s.product).where(retailWhere(s.product)),
    import("@/lib/cue").then((m) => m.getCueConfig()),
    db.select({ slug: s.article.slug, updatedAt: s.article.updatedAt }).from(s.article).where(publicWhere(s.article)),
    import("@/lib/trainings").then((m) => m.publicCoaches()),
  ]);
  return [
    { url: SITE.url, changeFrequency: "daily", priority: 1 },
    { url: `${SITE.url}/catalog`, changeFrequency: "daily", priority: 0.9 },
    { url: `${SITE.url}/gift`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${SITE.url}/nabory`, changeFrequency: "weekly", priority: 0.7 },
    { url: `${SITE.url}/service`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${SITE.url}/podbor-kiya`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${SITE.url}/iosif-abramov`, changeFrequency: "weekly", priority: 0.7 },
    { url: `${SITE.url}/opt`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${SITE.url}/klub-pod-klyuch`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${SITE.url}/app`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${SITE.url}/trenirovki`, changeFrequency: "daily", priority: 0.7 },
    ...coaches.map((c) => ({ url: `${SITE.url}/trenirovki/${c.slug}`, lastModified: c.updatedAt, changeFrequency: "weekly" as const, priority: 0.5 })),
    ...(cue.enabled ? [{ url: `${SITE.url}/cue`, changeFrequency: "monthly" as const, priority: 0.7 }] : []),
    ...cats.map((c) => ({ url: `${SITE.url}/catalog/${c.slug}`, lastModified: c.updatedAt })),
    ...products.map((p) => ({ url: `${SITE.url}/product/${p.slug}`, lastModified: p.updatedAt })),
    ...pages.map((p) => ({ url: `${SITE.url}/p/${p.slug}`, lastModified: p.updatedAt })),
    ...(articles.length ? [{ url: `${SITE.url}/zhurnal`, changeFrequency: "weekly" as const, priority: 0.6 }] : []),
    ...articles.map((a) => ({ url: `${SITE.url}/zhurnal/${a.slug}`, lastModified: a.updatedAt })),
  ];
}

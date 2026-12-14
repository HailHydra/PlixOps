export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { ensurePlixCatalogScrapedOnce } = await import("@/lib/catalog/plix-scraper");
    void ensurePlixCatalogScrapedOnce();
  }
}

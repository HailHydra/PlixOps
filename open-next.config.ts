// OpenNext for Cloudflare. Every page here renders per request (live Supabase
// data), so no incremental/ISR cache is configured.
import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default defineCloudflareConfig({});

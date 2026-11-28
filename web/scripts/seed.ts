/**
 * Seeds (or re-seeds) the demo data. Safe to run any number of times.
 *   npm run seed
 */
import { seedDemoData } from "@/lib/seed";
import { getSupabase } from "@/lib/supabase-server";

async function main() {
  const started = Date.now();
  const summary = await seedDemoData(getSupabase());
  console.log("Seeded demo data (all rows marked is_sample = true):");
  console.log(`  Shop:   ${summary.shop_name} (${summary.shop_id})`);
  console.log(`  Items:  ${summary.items} (stale price: ${summary.special.stale_price_item})`);
  console.log(`  Logs:   ${summary.logs} over ${summary.days} days`);
  console.log(`  Waste:  ${summary.waste_percent_of_production}% of production`);
  console.log(`  Cost:   $${(summary.total_cost_cents_known / 100).toFixed(2)} CAD known (duplicates excluded)`);
  console.log(`  Unknown-quantity log: ${summary.special.unknown_quantity_log_id}`);
  console.log(`  Duplicate log:        ${summary.special.duplicate_log_id} -> ${summary.special.duplicate_of_log_id}`);
  if (summary.photos_removed > 0) console.log(`  Removed ${summary.photos_removed} demo photo(s)`);
  console.log(`Done in ${Date.now() - started} ms.`);
}

main().catch((error) => {
  console.error("Seed failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});

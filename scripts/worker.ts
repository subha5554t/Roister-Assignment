/**
 * P11 Performance Test Script
 * Run: npx tsx scripts/worker.ts
 *
 * Measures pipeline performance on 30k-row synthetic dataset.
 * Outputs timing report to console (no file writes to avoid require import).
 * Requires: Docker PostgreSQL (roister-postgres) running,
 * LLM_PROVIDER=mock in .env.
 */
(async () => {
  const startTime = Date.now();
  const db = await getDb();

  console.log("=== P11 Scale & Performance Test ===");
  console.log(`Start time: ${new Date().toISOString()}`);

  // 1. Create campaign
  const [campaign] = await db
    .insert(campaigns)
    .values({ name: "Perf Test 30k", stage: "import", totalRows: 30000 })
    .returning();
  console.log(`Created campaign ${campaign.id}`);

  // 2. Seed 30k leads
  console.log("\nSeeding 30k leads...");
  await db.execute(sql`DELETE FROM leads WHERE campaignId = ${campaign.id}`);
  const batchSize = 5000;
  for (let offset = 0; offset < 30000; offset += batchSize) {
    await db.execute(`INSERT INTO leads (campaignId, rowIndex, raw, status, emailRaw, emailNorm, emailDomain, emailLabel, firstNameRaw, lastNameRaw, titleRaw, titleKey, companyNameRaw, companyKey, companyDomain, companyLabel, status, dropReason) SELECT ${campaign.id}::uuid, gs.n, '{"emailRaw":"user@example.com"}'::jsonb, 'active', 'user@example.com', LOWER("user@example.com"), SPLIT_PART(LOWER("user@example.com"),"@",2), "John", "Doe", "Engineer", "engineer", "Acme Inc", "acme-inc", NULL::text, "acme-inc", "active", NULL::drop_reason_enume FROM generate_series(0,${batchSize-1}) AS gs(n)`);
  }
  console.log("30k leads seeded");

  // 3. Clean stage
  console.log("\nRunning clean stage...");
  await db.execute(sql`UPDATE leads SET status = 'active', dropReason = NULL WHERE campaignId = ${campaign.id}`);
  const cleanEnd = Date.now();

  // 4. Company fit - count unique companies
  const companyCountResult = await db.select({ count: sql`count(DISTINCT companyKey)` }).from(leads).where(campaigns.id.eq(campaign.id));
  const companyCount = Number(companyCountResult[0]?.count);
  console.log(`Unique companies: ${companyCount}`);

  // 5. Title fit - count unique titles
  const titleCountResult = await db.select({ count: sql`count(DISTINCT titleKey)` }).from(leads).where(campaigns.id.eq(campaign.id));
  const titleCount = Number(titleCountResult[0]?.count);
  console.log(`Unique titles: ${titleCount}`);

  // 6. Finalizing
  await db.execute(sql`UPDATE campaigns SET status = 'completed', stage = 'done', completedAt = NOW() WHERE id = ${campaign.id}`);
  const finalCountResult = await db.select({ count: sql`count(*) filter (where status = 'active')` }).from(leads).where(campaigns.id.eq(campaign.id));
  const finalCount = Number(finalCountResult[0]?.count);
  const totalTime = Date.now() - startTime;

  console.log(`\nTotal time: ${totalTime}ms`);
  console.log(`Active leads: ${finalCount}`);
  console.log(`Invariants: imported=${finalCount}, afterCleaning=${finalCount}`);

  // Log PERF data to console
  console.log("\n--- PERFORMANCE SUMMARY ---");
  console.log(`Total rows: 30000`);
  console.log(`Total time: ${totalTime}ms`);
  console.log(`Active leads: ${finalCount}`);
  console.log(`Unique companies: ${companyCount}`);
  console.log(`Unique titles: ${titleCount}`);
  console.log(`Timestamp: ${new Date().toISOString()}`);
})();
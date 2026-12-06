const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function identityContext(names, make = "Subaru") {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../../extension/research/nhtsa.js"), "utf8"), ctx);
  const models = names.map(Model_Name => ({ Model_Name, Make_Name: make }));
  ctx.getVehicleModels = async () => models;
  return { ctx, models };
}

test("descriptive model names resolve omitted catalog codes and preserve the trim", async () => {
  const { ctx, models } = identityContext(["Legacy", "Outback", "XV CrossTrek", "BRZ"]);
  const match = ctx.matchCatalogModel("crosstrek premium", models);
  assert.equal(match.model, "XV CrossTrek");
  assert.equal(match.trim, "PREMIUM");
  assert.equal((await ctx.findVehicle(2014, "subaru", "Crosstrek")).model, "XV CrossTrek");
  assert.equal((await ctx.findVehicle(2014, "subaru", "XV CrossTrek")).model, "XV CrossTrek");
  const other = identityContext(["AB Example"], "Example make");
  assert.equal(other.ctx.matchCatalogModel("Example Limited", other.models).model, "AB Example");
});

test("exact and longer catalog models win; ambiguous short names are rejected", () => {
  const { ctx, models } = identityContext(["Crosstrek", "XV Crosstrek", "Crosstrek Hybrid"]);
  assert.equal(ctx.matchCatalogModel("Crosstrek Premium", models).model, "Crosstrek");
  assert.equal(ctx.matchCatalogModel("Crosstrek Hybrid Limited", models).model, "Crosstrek Hybrid");
  const ambiguous = identityContext(["AB Example", "CD Example"]);
  assert.equal(ambiguous.ctx.matchCatalogModel("Example Premium", ambiguous.models), null);
});

test("short-code matching does not guess numeric models or generic labels", async () => {
  const { ctx, models } = identityContext(["CX 5", "AB Series", "Grand Cherokee", "Model 3", "GLB-Class"]);
  for (const name of ["5", "Series", "Cherokee", "Unlisted car"]) assert.equal(ctx.matchCatalogModel(name, models), null);
  assert.equal(ctx.matchCatalogModel("3", models).model, "Model 3");
  assert.equal(ctx.matchCatalogModel("GLB 250", models).model, "GLB-Class");
  assert.ok((await ctx.findVehicle(2014, "subaru", "GLB garbage")).error);
});

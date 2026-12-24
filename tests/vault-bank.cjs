// v220: a Japanese bank record in the Vault says what it still lacks. Runs the real Vault functions; all values are synthetic.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync("js/weekly-focus-app.js", "utf8");
const part = (a, b) => {
  const start = source.indexOf(a), end = source.indexOf(b, start + a.length);
  assert(start >= 0 && end > start, a); return source.slice(start, end);
};
const c = { VREVEAL: {}, foldHue: () => 0, localStorage: { getItem: () => null } };
vm.createContext(c);
vm.runInContext(part("  function esc(s)", "  function $(id)") + part("  var V_ADDR_OLD =", "  function vMigrate()") + part("  function vfoldOf(", "\n") + ";" +
  part("  function vMask(", "\n") + ";" + part("  function vRowHtml(", "  var VM_OLD =") + part("  function vCopyText(", "  function vCopy(txt"), c);
const bank = c.vcat("bank"), full = { ctry: "JP", t: "Test bank", bank: "Example", bcode: "9999", branch: "Example branch", brcode: "001", acc: "1234567", holder: "テスト" };
const rec = over => ({ id: "x", cat: "bank", f: Object.assign({}, full, over) });
const gaps = over => [...c.vBankGaps(bank, rec(over))];

test("a complete Japanese record shows no warning, and SWIFT and branch address stay optional", () => {
  assert.deepEqual(gaps({}), []);
  assert.doesNotMatch(c.vRowHtml(bank, rec({})), /v-warn/);
});
test("a missing branch name is named on the card with a way to fill it in", () => {
  assert.deepEqual(gaps({ branch: "  " }), ["Branch name 支店名 missing"]);
  assert.match(c.vRowHtml(bank, rec({ branch: "" })), /class="v-warn"><ul><li>Branch name 支店名 missing<\/li><\/ul><button[^>]+data-vact="edit"/);
});
test("a 10-digit number without a branch code gets the hint, and the digits are never shown", () => {
  const f = { branch: "", brcode: "", bcode: "", acc: "0011234567" };
  assert.deepEqual(gaps(f), ["Branch name 支店名 missing", "Branch code missing (3 digits)", "Bank code missing (4 digits)",
    "Account number has 10 digits; transfers use 7. The first 3 may be the branch code"]);
  assert.doesNotMatch(c.vRowHtml(bank, rec(f)), /0011234567/);
  assert.deepEqual(gaps({ acc: "" }), ["Account number missing"]);
});
test("full-width digits and hyphens count as digits", () => {
  assert.deepEqual(gaps({ acc: "１２３-４５６７" }), []);
});
test("Indian accounts and other categories are never checked", () => {
  assert.deepEqual([...c.vBankGaps(bank, { f: { ctry: "IN", acc: "12" } })], []);
  assert.deepEqual([...c.vBankGaps(c.vcat("addr"), { f: { ctry: "JP" } })], []);
});
test("the new fields are on the Japanese form, the card and Copy all; the warning is not copied", () => {
  assert.deepEqual([...c.vfs(bank, rec({}))].map(x => x.k), ["t", "bank", "bcode", "branch", "brcode", "type", "acc", "holder", "swift", "baddr", "note"]);
  const r = rec({ branch: "", swift: "TESTJPJT", baddr: "1 Example St" }), text = c.vCopyText(bank, r, false);
  assert.match(c.vRowHtml(bank, r), /TESTJPJT/);
  assert.match(text, /TESTJPJT/); assert.match(text, /1 Example St/); assert.doesNotMatch(text, /missing/);
});

import { assertEquals } from "jsr:@std/assert@1";
import { findDate, parseReceipt, stripCodes } from "./parse.ts";

const TRADER_JOES = `TRADER JOE'S #552
1 Market St
San Francisco CA 94105
12/03/2026 10:42
MILK  4.00
BANANAS  2.00
5 @ 0.40
SHAMPOO  9.00
CHIPS  5.00
SUBTOTAL  $20.00
TAX  1.60
TOTAL  $21.60
VISA  21.60
CHANGE  0.00`;

Deno.test("parses the design.md Trader Joe's receipt", () => {
  const d = parseReceipt(TRADER_JOES);
  assertEquals(d.merchant_name.value, "TRADER JOE'S #552");
  assertEquals(d.merchant_address.value, "1 Market St, San Francisco CA 94105");
  assertEquals(d.occurred_on.value, "2026-12-03");
  assertEquals(d.subtotal_cents.value, 2000);
  assertEquals(d.tax_cents.value, 160);
  assertEquals(d.tip_cents.value, 0);
  assertEquals(d.total_cents.value, 2160);
  assertEquals(d.items.map((i) => [i.name, i.quantity, i.unit_price_cents, i.line_total_cents]), [
    ["MILK", 1, 400, 400],
    ["BANANAS", 5, 40, 200],
    ["SHAMPOO", 1, 900, 900],
    ["CHIPS", 1, 500, 500],
  ]);
  assertEquals(d.warnings, []);
});

Deno.test("an item read from a separate qty line is less certain", () => {
  const d = parseReceipt(TRADER_JOES);
  const bananas = d.items.find((i) => i.name === "BANANAS")!;
  const milk = d.items.find((i) => i.name === "MILK")!;
  assertEquals(bananas.confidence < milk.confidence, true);
});

Deno.test("inline quantity and tip", () => {
  const d = parseReceipt(`CAFE ROMA
2026-11-30
2 x 3.50 LATTE 7.00
CROISSANT 4.25
Subtotal 11.25
Tax 0.90
Tip 2.00
Total 14.15`);
  // "2 x 3.50 LATTE 7.00" does not match a known quantity layout, so it stays
  // one line for the user to fix in the review table.
  assertEquals(d.total_cents.value, 1415);
  assertEquals(d.tip_cents.value, 200);
  assertEquals(d.items.length, 2);
  assertEquals(d.items[1], { name: "CROISSANT", quantity: 1, unit_price_cents: 425, discount_cents: 0, line_total_cents: 425, confidence: 96 });
});

Deno.test("missing total is computed and flagged", () => {
  const d = parseReceipt(`SHOP\nAPPLE 1.00\nPEAR 2.00\nTAX 0.24`);
  assertEquals(d.subtotal_cents.value, 300);
  assertEquals(d.total_cents.value, 324);
  assertEquals(d.total_cents.confidence < 90, true);
});

Deno.test("items that disagree with the subtotal are flagged", () => {
  const d = parseReceipt(`SHOP\nAPPLE 1.00\nPEAR 2.00\nSUBTOTAL 5.00\nTOTAL 5.00`);
  assertEquals(d.items.every((i) => i.confidence <= 80), true);
  assertEquals(d.warnings.length > 0, true);
});

Deno.test("a discount under an item is folded into that item", () => {
  const d = parseReceipt(`SHOP\n2026-12-01\nAPPLE 3.00\nCOUPON 1.00-\nSUBTOTAL 2.00\nTOTAL 2.00`);
  assertEquals(d.items.map((i) => [i.name, i.unit_price_cents, i.discount_cents, i.line_total_cents]), [["APPLE", 300, 100, 200]]);
  assertEquals(d.warnings, []);
});

const WALMART = `WALMART
Supercenter
1150 Main St
Springfield IL 62701
ST# 05555 OP# 009 TE# 09 TR# 01234
GV MILK 007874235186 F 3.48 N
BANANAS 000000004011 F 1.20 N
OREO 004400003221 F 4.98 N
INSTANT SAVINGS 1.00-
TIDE PODS 003700087654 7.97 X
PRICE CUT 2.00 -
SUBTOTAL 14.63
TAX 1 7.250 % 1.06
TOTAL 15.69
DEBIT TEND 15.69
YOU SAVED 3.00
12/02/2026 14:21:07`;

Deno.test("item codes and tax flags are dropped; discounts attach to their item", () => {
  const d = parseReceipt(WALMART);
  assertEquals(d.items.map((i) => [i.name, i.unit_price_cents, i.discount_cents, i.line_total_cents]), [
    ["GV MILK", 348, 0, 348],
    ["BANANAS", 120, 0, 120],
    ["OREO", 498, 100, 398],
    ["TIDE PODS", 797, 200, 597],
  ]);
  assertEquals(d.subtotal_cents.value, 1463);
  assertEquals(d.tax_cents.value, 106);
  assertEquals(d.total_cents.value, 1569);
  assertEquals(d.occurred_on.value, "2026-12-02");
  assertEquals(d.warnings, []);
  assertEquals(d.items.every((i) => i.confidence >= 90), true);
});

Deno.test("Costco-style leading flags, item numbers and slash discount lines", () => {
  const d = parseReceipt(`COSTCO WHOLESALE
12/01/2026
E 1234567 KS WATER 4.99 A
0000345678 / 1234567 1.50-
E 98765 ROTISSERIE 4.99
SUBTOTAL 8.48
TOTAL 8.48`);
  assertEquals(d.items.map((i) => [i.name, i.unit_price_cents, i.discount_cents, i.line_total_cents]), [
    ["KS WATER", 499, 150, 349],
    ["ROTISSERIE", 499, 0, 499],
  ]);
  assertEquals(d.warnings, []);
});

Deno.test("a discount after the subtotal is a whole-order line", () => {
  const d = parseReceipt(`SHOP\n2026-12-01\nAPPLE 3.00\nPEAR 2.00\nSUBTOTAL 5.00\nCOUPON 1.00-\nTAX 0.40\nTOTAL 4.40`);
  assertEquals(d.items.map((i) => [i.name, i.line_total_cents]), [["APPLE", 300], ["PEAR", 200], ["COUPON", -100]]);
  assertEquals(d.subtotal_cents.value, 400);
  assertEquals(d.warnings, []);
});

Deno.test("savings summaries and payment lines after the total are ignored", () => {
  const d = parseReceipt(`SHOP\nAPPLE 3.00\nTOTAL 3.00\nVISA -3.00\nTOTAL SAVINGS 1.00`);
  assertEquals(d.items.map((i) => i.name), ["APPLE"]);
});

Deno.test("sizes and words with digits are kept", () => {
  assertEquals(stripCodes("COKE 12OZ 6 PK"), "COKE 12OZ 6 PK");
  assertEquals(stripCodes("WATER 1000ML"), "WATER 1000ML");
  assertEquals(stripCodes("VITAMIN C"), "VITAMIN C");
  assertEquals(stripCodes("SKU 12345 PAPER TOWELS"), "PAPER TOWELS");
  assertEquals(stripCodes("CHIPS #4432"), "CHIPS");
});

Deno.test("dates", () => {
  assertEquals(findDate("Dec 3, 2026").value, "2026-12-03");
  assertEquals(findDate("25/12/26").value, "2026-12-25");
  assertEquals(findDate("02/30/2026").value, null);
  assertEquals(findDate("no date").value, null);
});

/**
 * @jest-environment node
 *
 * TVA des rapports assureurs et factures à émettre dans Kolecto.
 */
const { computeAmounts, getCatalogItem } = require("../functions/api/payments-catalog");
const { buildInvoice, invoicesToCsv } = require("../functions/api/invoicing");

describe("TVA des rapports assureurs", () => {
  test("prix affichés HT : l'assureur paie HT + 20 %", () => {
    expect(computeAmounts(getCatalogItem("SIMPLE"))).toEqual({ ht_cents: 4999, vat_cents: 1000, ttc_cents: 5999, vat_rate: 20 });
    expect(computeAmounts(getCatalogItem("INTERMEDIAIRE")).ttc_cents).toBe(10799);
    expect(computeAmounts(getCatalogItem("EXPERT")).ttc_cents).toBe(23999);
  });

  test("produits grand public : le prix affiché est TTC, la TVA est incluse", () => {
    const a = computeAmounts({ price_cents: 1200 });
    expect(a.ttc_cents).toBe(1200);
    expect(a.ht_cents + a.vat_cents).toBe(1200);
  });
});

describe("Factures à émettre (Kolecto)", () => {
  const order = { revolut_order_id: "ord_1", case_id: "LITIGE-ABCD", category: "LITIGATION", report_type: "SIMPLE", amount_cents: 5999, currency: "EUR" };
  const buyer = { type: "ENTREPRISE", name: "AXA FRANCE IARD", siren: "722057460", vatNumber: "FR14722057460",
    address: "313 TERRASSE DE L'ARCHE", postalCode: "92000", city: "NANTERRE", email: "factures@axa.example" };

  test("facture B2B : 49,99 HT + 10,00 TVA = 59,99 TTC, acheteur identifié", () => {
    const inv = buildInvoice(order, getCatalogItem("SIMPLE"), buyer);
    expect(inv.totals).toEqual({ ht_cents: 4999, vat_cents: 1000, ttc_cents: 5999 });
    expect(inv.buyer.siren).toBe("722057460");
    expect(inv.status).toBe("A_EMETTRE");
    expect(inv.lines[0].label).toBe("Rapport Assurance Standard");
  });

  test("export CSV : montants à la française, aucune formule de tableur", () => {
    const inv = { ...buildInvoice(order, getCatalogItem("SIMPLE"), { ...buyer, name: "=HYPERLINK(\"x\")" }), paid_at: "07/11/2026" };
    const csv = invoicesToCsv([inv]);
    const line = csv.split("\r\n")[1];
    expect(line).toContain("49,99;20 %;49,99;10,00;59,99");
    expect(line).toContain("'=HYPERLINK"); // formule neutralisée
  });
});

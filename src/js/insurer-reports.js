/**
 * Code de dossier saisi dans le portail assureur (assureur.html). Les offres, les prix et le rapport
 * scellé de l'ancien portail Firebase ont été retirés le 11/12/2026 (vente des rapports fermée) ;
 * les prix font foi dans functions/api/payments-catalog.js.
 */

/**
 * Code de dossier saisi par l'assureur → forme canonique, ou null s'il est invalide.
 * Tolère minuscules et espaces (code dicté au téléphone). Format actuel : LITIGE-XXXX-XXXX-XXXX-XXXX.
 */
export function normalizeCaseCode(input) {
  if (typeof input !== "string") return null;
  const code = input.replace(/\s+/g, "").toUpperCase();
  return /^LITIGE-[A-Z0-9-]{4,57}$/.test(code) ? code : null;
}

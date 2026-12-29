# GST and TDS in Viking: review pack for the chartered accountant

Prepared 28 December 2026 by the development side, for a CA to confirm.
This is not tax advice. Every rule below is what the software does today; none has been confirmed by a CA.

## 1. GST on freight invoices

Source: `packages/domain/src/billing.ts`, `apps/api/src/routes/invoices.ts`.

| Rule in the software | Detail |
|---|---|
| Service | Goods transport agency. Default SAC 996791; the company can change it (4 to 8 digits). |
| Choice of regime | A company setting, one of three: reverse charge at 5%; forward charge at 5%; forward charge at 18%. The rate can be edited. |
| Reverse charge | The invoice shows the tax the customer must pay, but the invoice total excludes it. |
| Place of supply | The state in the customer's GSTIN (first two digits). If the customer has no GSTIN, the supplier's own state. |
| Inter-state | Supplier state differs from place of supply: IGST at the full rate. |
| Intra-state | CGST and SGST, half each, split in paise so the two always add up to the full tax. |
| Rounding | Tax on each line rounded to the nearest paisa. Invoice total rounded to the nearest rupee, difference shown as round-off. |
| Invoice number | At most 16 characters, unique in the financial year. |
| Credit notes | Reduce the taxable value; GST is reduced in the same proportion as the original invoice. |
| Detention charges | Added as invoice lines and taxed at the same rate as freight. |

### Questions

1. Are the three choices and rates right for a GTA as the law stands today (after the changes of 22 September 2025)? Is anything else needed for forward charge, such as the yearly declaration and its wording on the invoice?
2. What exact words must a reverse-charge invoice carry? Viking prints the tax separately and marks the invoice as reverse charge.
3. Is the place-of-supply rule right for an unregistered customer? Should it be where the goods are handed over for transport rather than the supplier's state?
4. Is 996791 the right default SAC, and should the invoice print 4, 6 or 8 digits?
5. Should detention, loading and unloading charges follow the freight rate, as Viking does?
6. Exempt cases are not handled: for example agricultural produce, milk, and small consignments. Should Viking allow a nil-rated or exempt line?
7. E-invoicing (IRN and QR code) and e-way bills are not built. From what turnover does a customer of Viking need them, and is a plain PDF invoice acceptable below that?
8. Is rounding the invoice total to the nearest rupee acceptable, with tax itself kept to the paisa?
9. Credit notes: is proportional reduction of GST right, and is a time limit needed?
10. TDS under GST (section 51, government customers) is not handled. Does it need to be?

## 2. Income tax deducted by the customer (on receipts)

- When recording a payment, the user can enter TDS the customer deducted. It settles the invoice like money and goes to a "TDS receivable" ledger in the Tally export.
- Viking does not work this amount out or check it.

### Questions

11. Is that treatment right, and should the entry carry the section and the customer's TAN for matching against Form 26AS?

## 3. Income tax deducted on payments to fleet owners

Source: `packages/domain/src/settlement.ts`.

| Rule in the software | Detail |
|---|---|
| Section printed | None since 29 Dec 2026: the line reads "Income tax deducted at source (TDS)". |
| Rate | 20% if the owner has no PAN. Nil if the owner has given a declaration (owns ten trucks or fewer) and a PAN. Otherwise 1% for an individual or an HUF, 2% for everyone else. |
| Limits | No deduction while this settlement's earnings are ₹30,000 or less **and** the year's earnings including this one are ₹1,00,000 or less. |
| Amount it applies to | The owner's gross earnings for the period, before fuel, expenses and advances are taken off. |
| Rounding | To the nearest rupee. |

### Points we doubted, as changed on 29 Dec 2026 (please confirm)

- **HUF.** A fleet owner can now be recorded as an HUF and gets 1%, like an individual.
- **Crossing ₹1,00,000.** The settlement that takes the year's total past the limit now also deducts tax on the earlier settlements of the year, less anything already deducted from them. It shows as a separate line.
- **Section number.** The Income-tax Act 2025 replaced the 1961 Act from 1 April 2026. Viking no longer prints a section number. The rates and limits are unchanged and still need your confirmation under the new Act.

### Questions

12. Please confirm the rates, both limits and the declaration rule under the law in force today, and give the correct section reference to print.
13. On crossing the yearly limit, must tax be deducted on the whole year's payments? If so, in the settlement that crosses it?
14. Is gross earnings the right base when fuel and expenses are recovered in the same settlement?
15. With no PAN and a declaration, is 20% right?
16. Should the limit be tested per trip or per settlement? A settlement can cover a month of trips.
17. Is GST payable by the company under reverse charge on hire paid to fleet owners, and does Viking need to show it?

## 4. Tally export

- Sales invoice: Dr customer; Cr freight income, Cr output CGST/SGST/IGST, round-off.
- Credit note: the reverse.
- Receipt: Dr bank or cash, Dr TDS receivable; Cr customer.
- Settlement: Dr lorry hire; Cr recoveries, Cr TDS payable, Cr fleet owner.

18. Are these entries and ledger groupings what a transport company's books need? Under reverse charge no output GST is posted: is that right?

## What we need back

- A yes, or a correction, against each numbered question.
- Anything a transport company must do outside Viking that the software should at least remind them of (returns, TDS deposit dates, certificates).

# Privacy policy: review pack for the lawyer

Prepared 28 December 2026 by the development side, for a qualified lawyer to review.
This is not legal advice and nobody legally qualified has read the policy yet.

## What to review

- The live policy: https://viking.xolnet.in/privacy (last updated 26 December 2026).
- Its source text: `apps/web/src/pages/Privacy.tsx`.

## The service in five lines

- Viking is transport management software sold by Xolnet Technologies Private Limited, Sambalpur, Odisha, to transport companies.
- The transport company decides who is added and what is recorded. Xolnet stores and processes it for them.
- People whose data is held: office staff, drivers and helpers, fleet owners, and the customers and consignees named on trips.
- Sensitive items: live truck location (GPS trackers and the driver's phone during a trip), photos of delivery notes and bills, PAN and GSTIN of fleet owners and customers, attendance.
- Everything is stored on Amazon Web Services in Mumbai. Other processors: WhatsApp (alerts), the AI assistant (not switched on yet), GPS tracker companies (inbound only).

## What the policy currently says, in short

| Topic | Position taken |
|---|---|
| Roles | The transport company controls its records; Xolnet processes for it. Individuals are told to ask their company first. |
| Location | Phone location only while the driver app is open during a trip, and at trip stages, loading, delivery, SOS. Not when the app is closed. |
| Sharing | No sale, no advertising, no analytics trackers. Customers see only what the company shares by link. |
| Storage | India only (AWS Mumbai), encrypted in transit and at rest, companies kept apart. |
| Retention | GPS trail 90 days; backups 7 days; trips, bills and the activity record for as long as the company uses Viking. |
| Rights | Access, correction, deletion, withdrawal of consent, nomination; complaint to the Data Protection Board of India. |
| Children | Not for under-18s. |
| Grievance officer | Amit Patel, Xolnet Technologies Private Limited, Pragati Vihar, Ainthapali, Sambalpur, Odisha 768004. |
| Breach | The company concerned is told, and the authorities where the law requires. |

## Questions for the lawyer

1. **Fiduciary or processor.** Under the Digital Personal Data Protection Act 2023, is it right to describe the transport company as the party that decides (Data Fiduciary) and Xolnet as its Data Processor for all data? For which data is Xolnet itself a Data Fiduciary (for example the logins of the transport company's own administrators, billing contacts, security logs)?
2. **Basis for employee and driver data.** Can the transport company rely on "purposes of employment" for drivers' location, attendance and photos, or is consent needed? Drivers on hired trucks are often not the company's employees: does that change the answer?
3. **Notice and consent wording.** Does the policy, plus the driver app's permission prompt, meet the notice requirements of the Act and the DPDP Rules 2025? Is a notice in Hindi and Odia required or advisable for drivers?
4. **Consignees and customers' staff.** Names and phone numbers of people receiving goods are entered by the transport company without those people being asked. Is the policy's treatment enough?
5. **Retention.** Is "as long as the company uses Viking" acceptable for trips, bills and the activity record, or must fixed periods be stated? Is 90 days for the GPS trail defensible?
6. **Deletion requests.** The policy says some records cannot be deleted because the company must keep them by law. Is the wording right, and which laws should be named?
7. **Breach notification.** The policy promises to tell the company and "the authorities where the law requires". Should it promise notice to the Data Protection Board and to affected individuals within the periods in the Rules?
8. **Grievance officer and contact.** Are the name, address and email enough? Is a response time needed? Does Xolnet need to name a Data Protection Officer (only if notified as a Significant Data Fiduciary)?
9. **Sub-processors and transfers.** The policy says data stays in India. The AI assistant is described as "Claude, made by Anthropic, run by Amazon Web Services". If a different model or a route outside India is used, what must change? Is a list of sub-processors required?
10. **Tracking links.** A link shared with a customer shows where the truck is while goods are on board, to anyone holding the link. Is that adequately disclosed?
11. **Other laws.** Anything needed under the IT Act 2000 and its rules, the Motor Vehicles Act or AIS-140 rules on vehicle tracking, or labour law on monitoring workers?
12. **App stores.** Does the policy meet Google Play's and Apple's requirements for location and camera use (the same page is the policy link for both stores)?
13. **Contracts.** Xolnet has no written data processing terms with its customer companies yet, and no terms of service. What is the minimum needed before the first paying company?

## What we need back

- A marked-up copy of the policy, or a list of changes.
- A yes or no on whether it can stay published as it is while changes are made.
- Template data processing terms and terms of service, or a quote for them.

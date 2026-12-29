import type { GuideSection } from './types.js';

/** Help: the Payments and Vendors parts of the menu. */
export const moneySections: GuideSection[] = [
  {
    id: 'payments',
    title: 'Payments',
    intro:
      'Billing customers for delivered trips, recording the money that comes in, checking fuel and trip costs, finding revenue that was never billed, and sending the figures to Tally.',
    topics: [
      {
        id: 'billing-settings',
        title: 'Billing settings',
        where: 'Payments → Invoices',
        path: '/invoices',
        who: 'By default the accountant and the company admin. Other staff can see invoices but do not get the Billing settings button.',
        purpose: [
          'Billing settings hold the details that every invoice carries: the legal name of the company, how GST is applied to freight, the prefix of the invoice number, the PAN, the bank account customers should pay into, and the terms printed at the bottom.',
          'They must be saved once before the first invoice can be prepared. Until then the Invoices page shows the notice Billing is not set up yet, with a Set up billing button. After that you come back here only when something changes, for example a new bank account or a different GST option for the new financial year.',
          'Viking only applies the option and rate you choose here. Which GST option is right for the company is a decision for your accountant or CA.',
        ],
        setup: {
          intro: 'Open Invoices and choose Billing settings (or Set up billing the first time). The sheet has these fields.',
          settings: [
            {
              name: 'Legal name on invoices',
              meaning:
                'The registered name of the company, printed at the top of every invoice and credit note and above the signature line. Required, 2 to 160 characters. Use the name exactly as it appears on the GST registration.',
            },
            {
              name: 'GST on freight',
              meaning:
                'One of three options. Reverse charge, 5%: the customer pays the GST to the government, and the invoice states the tax but does not add it to the amount payable. Forward charge, 5%: you charge 5% and pay it. Forward charge, 18%: you charge 18% and pay it. Choosing an option fills in its usual rate. The screen notes that the option is chosen once a year with the GST department, so confirm it with your CA before saving.',
            },
            {
              name: 'Rate (%)',
              meaning:
                'The GST rate applied to every line of an invoice. It is filled in from the option above (5 or 18) and can be changed to any value from 0 to 28 if the law or your CA requires a different rate.',
            },
            {
              name: 'SAC code',
              meaning:
                'The service accounting code printed against each invoice line. It is 4 to 8 digits and starts as 996791, the code for transport of goods by road. Leave it unless your accountant gives you another.',
            },
            {
              name: 'Invoice prefix',
              meaning:
                'The first part of every invoice number: 1 to 5 letters or digits, saved in capitals. Required. The number is built as prefix, financial year, running number, for example a prefix of VK gives VK/2627/0001 in the year 2026-27. The field shows the first number as you type. Credit notes use the same prefix followed by the letter C.',
            },
            {
              name: 'PAN',
              meaning: 'The company PAN, printed beside the GSTIN on invoices. Optional. If entered it must be a valid PAN: five letters, four digits and a letter.',
            },
            {
              name: 'Bank, Account number and IFSC',
              meaning:
                'The account customers should pay into. When an account number is saved, invoices print a Pay to line with the bank, account and IFSC. All three are optional. The account number must be 6 to 20 digits and the IFSC must be a valid 11 character code.',
            },
            {
              name: 'Terms printed on invoices',
              meaning: 'A line of payment terms or conditions printed at the foot of each invoice. Optional, up to 1,000 characters.',
            },
            {
              name: 'Branch GSTINs',
              meaning:
                'At the bottom of the sheet, each branch has its own GSTIN and Address on invoices, saved with Save branch. Invoices are issued from a branch and carry its GSTIN. The first two digits of the GSTIN give the state, which decides whether an invoice shows CGST and SGST or IGST. An invoice cannot be issued until its branch has a GSTIN.',
            },
          ],
        },
        tasks: [
          {
            title: 'Set up billing for the first time',
            steps: [
              'Open Payments, then Invoices.',
              'Choose Set up billing in the notice at the top, or Billing settings.',
              'Enter the Legal name on invoices.',
              'Pick the option under GST on freight that your CA has confirmed.',
              'Check the Rate (%) and SAC code.',
              'Enter an Invoice prefix of up to 5 letters or digits and check the first number shown under the field.',
              'Add the PAN, bank details and terms if you want them printed.',
              'Choose Save settings.',
            ],
            note: 'The New invoice button appears on the Invoices page once the settings are saved.',
          },
          {
            title: 'Add the GSTIN of a branch',
            steps: [
              'Open Billing settings and scroll to Branch GSTINs.',
              'Type the GSTIN of the branch and the Address on invoices.',
              'Choose Save branch under that branch.',
            ],
            note: 'The Save branch button appears only after you change one of the two fields.',
          },
          {
            title: 'Change the bank account or terms',
            steps: ['Open Billing settings.', 'Change the Bank, Account number, IFSC or Terms printed on invoices.', 'Choose Save settings.'],
            note: 'Invoices already issued keep the details they were issued with. Drafts and new invoices use the new details.',
          },
        ],
        goodToKnow: [
          'An issued invoice keeps the legal name, GSTIN, address, PAN, bank details and terms as they were on the day it was issued. Changing the settings later does not alter it.',
          'A draft is worked out again from the current settings when it is issued, so a change of GST option or rate applies to every draft that has not been issued yet.',
          'Invoice numbers restart at 0001 for each financial year (April to March) and for each prefix.',
          'If two people edit the settings at the same time, the second save is refused and asks you to reload, so one person cannot silently overwrite the other.',
          'Every change to the billing settings is recorded in the audit trail.',
        ],
      },
      {
        id: 'invoices',
        title: 'Invoices',
        where: 'Payments → Invoices',
        path: '/invoices',
        images: [
          { file: 'invoices.webp', caption: 'The Invoices page lists each invoice with its number, customer, total, amount still due, due date and status.' },
          { file: 'invoice.webp', caption: 'An invoice opened as a document, ready to print, with the buttons to act on it above.' },
        ],
        who: 'By default the manager, the accountant and the company admin can prepare drafts. Only the accountant and the company admin can issue or cancel an invoice.',
        purpose: [
          'Invoices are the GST tax invoices you send customers for delivered trips. A trip becomes ready to bill once its proof of delivery is verified. You pick one or more of a customer\u2019s ready trips, Viking prepares a draft with one freight line per trip, and an accountant issues it.',
          'A draft has no number and can be discarded freely. Issuing gives the invoice the next number in the series, fixes its details and moves its trips to invoiced. From then on it can only be cancelled with a reason, or reduced with a credit note.',
          'The list shows what is still due on each issued invoice and whether it is unpaid, part paid or paid, so it also works as a quick view of who owes what on which bill.',
        ],
        setup: {
          intro: 'The New invoice sheet has these choices.',
          settings: [
            {
              name: 'Customer',
              meaning: 'The customer to bill. Choosing one lists that customer\u2019s trips that are ready to bill. An invoice is always for one customer.',
            },
            {
              name: 'Trips ready to bill',
              meaning:
                'Tick the trips to put on this invoice, or use Select all. Each trip shows its number, route, truck and freight, with any billable charges and detention. A trip with no freight amount shows a warning; set the freight on the trip first, because a draft cannot be prepared with it.',
            },
            {
              name: 'Invoice date',
              meaning: 'The date printed on the invoice. It starts as today and cannot be in the future. The due date is worked out from it using the customer\u2019s payment terms.',
            },
            {
              name: 'Add approved charges marked as billable to the customer',
              meaning:
                'Ticked by default. When ticked, each approved trip expense marked as billable to the customer becomes its own line on the invoice, and so does any detention due under the rate card. Untick it to bill freight only.',
            },
          ],
        },
        tasks: [
          {
            title: 'Prepare a draft invoice for delivered trips',
            steps: [
              'Open Payments, then Invoices.',
              'Choose New invoice.',
              'Pick the Customer.',
              'Tick the trips under Trips ready to bill, or choose Select all.',
              'Check the Invoice date.',
              'Leave Add approved charges marked as billable to the customer ticked if tolls, loading charges or detention should be billed.',
              'Read the line showing the number of trips and the amount before GST, and any warning about the credit limit or charges still waiting for approval.',
              'Choose Prepare draft.',
            ],
            note: 'The draft opens as a document marked Draft. Check it before it is issued.',
          },
          {
            title: 'Issue an invoice',
            steps: [
              'Open the draft from the Invoices list.',
              'Check the customer, lines, tax and Amount payable.',
              'Choose Issue invoice.',
              'Read the confirmation and choose Issue invoice again.',
            ],
            note: 'The invoice takes the next number, its details are fixed, and its trips move to invoiced. This cannot be undone; the only way back is to cancel the invoice with a reason.',
          },
          {
            title: 'Print an invoice or save it as a PDF',
            steps: ['Open the issued invoice.', 'Choose Print or save as PDF.', 'In the print window of your browser, pick a printer or choose to save as PDF.'],
            note: 'Only the invoice itself is printed; the menu, buttons and payment history are left out. Drafts cannot be printed.',
          },
          {
            title: 'Cancel an issued invoice',
            steps: [
              'Open the issued invoice.',
              'Choose Cancel invoice.',
              'Type the Reason (at least 5 characters).',
              'Choose Cancel invoice.',
            ],
            note: 'The trips become ready to bill again and the cancelled invoice stays on record with its number. If the invoice is already reported in your GST return, the screen advises raising a credit note instead; ask your CA.',
          },
          {
            title: 'Discard a draft',
            steps: ['Open the draft.', 'Choose Discard draft.', 'Choose Discard draft again to confirm.'],
            note: 'Nothing was numbered, so nothing is lost. The trips become ready to bill again.',
          },
          {
            title: 'Find invoices by status',
            steps: ['Open Payments, then Invoices.', 'Use the Show list to choose All invoices, Drafts, Issued or Cancelled.', 'Click a row to open that invoice.'],
          },
        ],
        goodToKnow: [
          'Only trips whose proof of delivery is verified, that have a freight amount and are not already on another invoice can be billed.',
          'Invoice numbers have the form prefix, financial year, running number, such as VK/2627/0001. A number is used once and never reused, even if the invoice is cancelled.',
          'Numbers must follow the order of invoice dates. If a later dated invoice has already been issued in the same series, Viking asks you to date the new one on or after it.',
          'When a draft is issued, its amounts are worked out again from the trips, the approved billable charges and the billing settings as they are at that moment.',
          'An invoice cannot be issued if its branch has no GSTIN, or if its total is not more than zero.',
          'The due date is the invoice date plus the payment terms (in days) set on the customer.',
          'Place of supply is the state in the customer\u2019s GSTIN; for a customer with no GSTIN it is the state of your branch. If that state differs from your branch\u2019s state the invoice shows IGST, otherwise CGST and SGST in equal halves.',
          'Under reverse charge the invoice states the GST the customer must pay to the government, but the Amount payable to you is the freight only.',
          'The total is rounded to the nearest rupee and the difference is shown as Round off.',
          'Cancel invoice is offered only while no payment or credit note has been recorded against the invoice. Otherwise reverse the payment first, or raise a credit note.',
          'When you pick trips, Viking warns if the new invoice would take the customer past their credit limit, and tells you how many billable charges are still waiting for approval and will be left out. Neither warning stops you.',
          'An issued invoice shows Unpaid, Part paid or Paid in the list. When it is fully settled its trips move to paid.',
          'The trips on an invoice are listed as links under the document, so you can open each trip from the invoice.',
        ],
      },
      {
        id: 'credit-notes',
        title: 'Credit notes',
        where: 'Payments → Invoices',
        path: '/invoices',
        who: 'By default the accountant and the company admin. Anyone who can see invoices can open and print a credit note.',
        purpose: [
          'A credit note reduces what a customer owes on an issued invoice without cancelling it. The screen gives the usual reasons: a shortage claim or an agreed discount. It is also the route to use when an invoice can no longer be cancelled, for example because a payment has been recorded against it.',
          'You enter how much to reduce the freight by. Viking reduces the GST in the same proportion and with the same treatment as the invoice, gives the credit note its own number, and takes the credited amount off what is still due.',
        ],
        setup: {
          intro: 'The credit note sheet, opened from an issued invoice, has two fields.',
          settings: [
            {
              name: 'Reduce the freight by (₹)',
              meaning:
                'The reduction in the taxable value, before GST. GST at the invoice\u2019s rate is reduced in proportion. Under reverse charge only the freight is credited, because the customer never paid the tax to you. The sheet shows the credit this comes to against the amount still due; the credit cannot be more than what is still due.',
            },
            {
              name: 'Reason',
              meaning: 'Why the credit is given, at least 5 characters. It is printed on the credit note and shown on the invoice and the customer statement.',
            },
          ],
        },
        tasks: [
          {
            title: 'Raise a credit note on an invoice',
            steps: [
              'Open the issued invoice from Payments, then Invoices.',
              'Choose Credit note.',
              'Enter the amount under Reduce the freight by (₹).',
              'Type the Reason.',
              'Check the line showing the credit against the amount still due.',
              'Choose Issue credit note.',
            ],
            note: 'The credit note takes the next credit note number and cannot be changed later.',
          },
          {
            title: 'Open and print a credit note',
            steps: [
              'Open the invoice it was raised on.',
              'Under Payments on the invoice page, click the credit note number.',
              'Choose Print or save as PDF.',
            ],
            note: 'The printed credit note shows the invoice it is against, the reason, the taxable value, the tax and the amount credited.',
          },
        ],
        goodToKnow: [
          'The Credit note button appears only on an issued invoice that still has an amount due.',
          'Credit notes are numbered in their own series: the invoice prefix followed by C, the financial year and a running number.',
          'A credit note is dated today. It cannot be edited or deleted after it is issued, and there is no cancel for it.',
          'A credit note uses the same GST option, rate and place of supply as its invoice, whatever the billing settings say now.',
          'Once an invoice has a credit note it can no longer be cancelled.',
          'If a credit note brings the amount due to zero, the invoice shows as paid and its trips move to paid.',
          'How a credit note should be reported in your GST return is for your accountant to decide.',
        ],
      },
      {
        id: 'receivables',
        title: 'Receivables',
        where: 'Payments → Receivables',
        path: '/receivables',
        images: [
          { file: 'receivables.webp', caption: 'The Receivables page shows what each customer owes, split by how late it is, with the receipts recorded below.' },
          { file: 'customer-statement.webp', caption: 'A customer statement lists invoices, payments, TDS and credit notes in date order with a running balance.' },
        ],
        who: 'By default the accountant and the company admin record and reverse payments. The manager can view receivables and statements.',
        purpose: [
          'Receivables shows what each customer owes on issued invoices and how late it is. The top of the page gives the total outstanding and how much of it is overdue. Each customer has one row with the amount not yet due and the amounts 1 to 30, 31 to 60, 61 to 90 and over 90 days past the due date.',
          'This is also where money received is recorded. Each payment gets a receipt number and is set against the customer\u2019s invoices, oldest first unless you split it yourself. Tax deducted at source by the customer is entered alongside the money and settles invoices in the same way.',
          'Clicking a customer opens their statement of account: every invoice, payment, TDS entry, credit note and reversal in date order with a running balance, which you can print and send to the customer.',
        ],
        setup: {
          intro: 'The Record payment sheet has these fields.',
          settings: [
            { name: 'Customer', meaning: 'Who paid. Shown when you start from the Receivables page; when you start from a statement or an invoice the customer is already set.' },
            { name: 'Amount received (₹)', meaning: 'The money that actually reached the bank or the cash box.' },
            {
              name: 'TDS deducted (₹)',
              meaning:
                'Income tax the customer deducted before paying. It counts towards settling invoices just like money. The hint on screen says it is usually 1% or 2% of the freight; enter the figure from the customer\u2019s payment advice, and let your accountant decide the tax treatment. Leave it empty if nothing was deducted.',
            },
            { name: 'Received on', meaning: 'The date the money arrived. It starts as today and cannot be in the future.' },
            { name: 'How', meaning: 'The way it was paid: NEFT, RTGS, IMPS, UPI, Cheque, Cash or Other. It starts as NEFT.' },
            {
              name: 'Bank reference (UTR) or Cheque number',
              meaning: 'The bank\u2019s reference for the transfer. When How is Cheque the field becomes Cheque number and must be filled in. Otherwise it is optional, but worth entering so the receipt can be matched to the bank statement.',
            },
            {
              name: 'Settles',
              meaning:
                'The customer\u2019s open invoices, each with a box for the amount to set against it. Viking fills the boxes oldest invoice first. Type in a box to split the payment differently; Oldest first again puts the automatic split back. The line below tells you whether the payment is fully applied, how much stays on account as an advance, or that the split is more than was received.',
            },
          ],
        },
        tasks: [
          {
            title: 'Record a payment from a customer',
            steps: [
              'Open Payments, then Receivables.',
              'Choose Record payment.',
              'Pick the Customer.',
              'Enter the Amount received (₹) and, if the customer deducted tax, the TDS deducted (₹).',
              'Set Received on and How.',
              'Enter the Bank reference (UTR) or the Cheque number.',
              'Check the amounts under Settles and change them if the customer paid specific invoices.',
              'Choose Save payment.',
            ],
            note: 'The payment gets a receipt number and appears under Receipts. Invoices that are fully settled show as paid.',
          },
          {
            title: 'Record a payment against one invoice',
            steps: [
              'Open the issued invoice from Payments, then Invoices.',
              'Choose Record payment.',
              'Enter the amount, date, how it was paid and the reference.',
              'Check Settles: the invoice you started from is filled first.',
              'Choose Save payment.',
            ],
          },
          {
            title: 'Apply an advance to invoices issued later',
            steps: [
              'Open Payments, then Receivables.',
              'Under Receipts, click the receipt that shows an amount in the Not yet applied column.',
              'Choose Apply to invoices.',
              'Enter the amount against each open invoice.',
              'Choose Apply.',
            ],
            note: 'You cannot apply more than the receipt has left, or more than an invoice still owes.',
          },
          {
            title: 'Reverse a bounced cheque or a wrong entry',
            steps: ['Under Receipts, click the receipt.', 'Choose Reverse.', 'Type the Reason (at least 5 characters).', 'Choose Reverse payment.'],
            note: 'The receipt stays on record marked reversed, and the invoices it settled are open again. A reversal cannot be undone; record the payment again if it was reversed by mistake.',
          },
          {
            title: 'See what one customer owes and print their statement',
            steps: [
              'Open Payments, then Receivables.',
              'Click the customer\u2019s name.',
              'Change the From and To dates if you want a different period.',
              'Choose Print statement.',
            ],
            note: 'Without dates the statement runs from 1 April of the current financial year to today. The printed copy contains the statement only; the open invoices and receipts lists below it are for the screen.',
          },
        ],
        goodToKnow: [
          'Only issued invoices count. Drafts and cancelled invoices are not receivables.',
          'Ageing is counted in days past the due date, as of today in India: not yet due, 1 to 30, 31 to 60, 61 to 90 and over 90. Overdue is everything except not yet due.',
          'A payment with no split settles the oldest invoices first, by invoice date. Anything left over stays on account as an advance and shows in the On account column.',
          'If the customer has no open invoices, the whole payment is kept on account as an advance until you apply it.',
          'A payment can only settle open, issued invoices of the same customer, and never more than an invoice still owes.',
          'Either the amount received or the TDS deducted must be more than zero.',
          'Receipt numbers are given automatically in the form RCP, financial year, running number.',
          'A recorded payment cannot be edited. To correct one, reverse it with a reason and record it again.',
          'The Credit limit column shows the limit set on the customer and marks it exceeded when the outstanding amount is above it.',
          'On a statement, a positive balance is owed to you and a negative balance is money received ahead of invoices.',
          'When an invoice becomes fully settled its trips move to paid; if the payment is later reversed they go back to invoiced.',
          'Viking records TDS as the amount you enter. It does not work out the rate or file anything; your accountant decides the treatment.',
        ],
      },
      {
        id: 'fuel-and-expenses',
        title: 'Fuel and expenses',
        where: 'Payments → Fuel and expenses',
        path: '/costs',
        images: [{ file: 'fuel-and-expenses.webp', caption: 'The Fuel and expenses page lists fills and trip costs with their checks and approval status.' }],
        who: 'Drivers and helpers record fills and expenses for the truck on their current trip. Office staff record them for any truck. By default the manager, the accountant and the company admin approve or reject. Fleet owners can view the entries for their own trucks.',
        purpose: [
          'Every fuel fill and every trip cost, such as tolls, parking, loading charges and allowances, is recorded here and then checked by someone other than the person who recorded it. Only approved entries count towards the trip margin, mileage figures, customer invoices and fleet owner settlements.',
          'The page has three tabs. Fuel lists fills with litres, amount, odometer and any checks raised. Trip expenses lists the other costs with who paid and whether they are billable to the customer. Mileage shows, for each truck over a period, the fills, litres, spend, distance, kilometres per litre against the expected figure, and cost per kilometre.',
          'Viking flags unusual fills for a second look, for example a repeated receipt or a fill larger than the tank. These are prompts, not findings: the approver decides, and can note the reason when approving.',
        ],
        setup: {
          intro: 'The Record fuel and Add expense sheets have these fields.',
          settings: [
            { name: 'Truck', meaning: 'The truck the fuel or cost belongs to. When you record from a trip page the truck and trip are already set.' },
            {
              name: 'Litres, Price per litre (₹) and Amount paid (₹)',
              meaning:
                'Record fuel: the quantity, the pump rate and the total paid. The amount is worked out from litres and price as you type and can be corrected. It must agree with litres times price to within ₹5 or 2%, whichever is more.',
            },
            { name: 'Fuel', meaning: 'Record fuel: the fuel type. It starts as diesel.' },
            {
              name: 'Odometer (km)',
              meaning: 'Record fuel: the odometer reading at the fill. Optional, but mileage can only be worked out from fills that have a reading.',
            },
            { name: 'Filled at', meaning: 'Record fuel: the date and time of the fill. It starts as now and cannot be in the future.' },
            { name: 'Pump and Receipt number', meaning: 'Record fuel: where the truck was filled and the number on the slip. Both optional. The receipt number is used to spot the same slip entered twice.' },
            {
              name: 'Tank filled to the top',
              meaning: 'Record fuel: ticked by default. Untick it for a part fill. Mileage is worked out between full tank fills, so tick it only when the tank really was filled.',
            },
            {
              name: 'Kind',
              meaning:
                'Add expense: the category. The choices are Toll, Parking, Loading charges, Unloading charges, Driver allowance, Helper allowance, Repair, Police or RTO, Weighbridge and Other.',
            },
            { name: 'Amount (₹), When and Details', meaning: 'Add expense: how much was paid, the date and time (not in the future), and an optional description.' },
            {
              name: 'Paid by',
              meaning:
                'Add expense: who paid. Driver, in cash; Company; FASTag; or Fleet owner. It starts as Driver, in cash. An expense paid by the fleet owner themselves is never deducted from their settlement.',
            },
            {
              name: 'Bill this to the customer',
              meaning:
                'Add expense: tick it when the customer has agreed to bear this cost. Once approved, the expense is added as its own line when the trip is invoiced with charges included, and it is never deducted from a fleet owner.',
            },
          ],
        },
        tasks: [
          {
            title: 'Record a fuel fill',
            steps: [
              'Open Payments, then Fuel and expenses.',
              'Choose Record fuel.',
              'Pick the Truck.',
              'Enter Litres and Price per litre (₹), and check Amount paid (₹).',
              'Enter the Odometer (km), Filled at, Pump and Receipt number.',
              'Leave Tank filled to the top ticked only if the tank was filled.',
              'Choose Save fill.',
            ],
            note: 'The fill is saved as waiting for approval. To link it to a trip, record it from the Costs section of the trip page instead.',
          },
          {
            title: 'Add a trip expense',
            steps: [
              'Open the trip and find the Costs section, or open Payments, then Fuel and expenses.',
              'Choose Add expense.',
              'Pick the Kind and enter the Amount (₹).',
              'Set Paid by and When.',
              'Add Details if useful.',
              'Tick Bill this to the customer if the customer should pay for it.',
              'Choose Save expense.',
            ],
            note: 'From the Fuel and expenses page the expense is recorded against a truck; from a trip page it is recorded against that trip.',
          },
          {
            title: 'Approve a fill or an expense',
            steps: [
              'Open Payments, then Fuel and expenses.',
              'Pick the Fuel or Trip expenses tab.',
              'Set Show to Waiting for approval.',
              'Click the entry to open it.',
              'Read the details and anything listed under Check before approving.',
              'Add a Note if there is something to explain.',
              'Choose Approve.',
            ],
            note: 'Approving a fill with an odometer reading also moves the truck\u2019s odometer forward to that reading; it never moves it back.',
          },
          {
            title: 'Reject an entry with a reason',
            steps: ['Open the entry waiting for approval.', 'Type the reason in Note (at least 3 characters).', 'Choose Reject.'],
            note: 'A rejected entry stays in the list with the note, and is left out of margins, invoices and settlements.',
          },
          {
            title: 'Check mileage and fuel cost per truck',
            steps: [
              'Open Payments, then Fuel and expenses.',
              'Pick the Mileage tab.',
              'Set the From and To dates.',
              'Read the Mileage column against Expected for each truck.',
            ],
            note: 'The period starts as the last 30 days. A truck needs at least two approved full tank fills with odometer readings in the period before a distance and mileage can be shown.',
          },
        ],
        goodToKnow: [
          'You cannot approve or reject what you recorded yourself. The sheet says so and someone else has to decide it.',
          'A decision is final: an approved or rejected entry cannot be decided again, and entries cannot be edited from this page.',
          'Drivers and helpers can record costs only for the truck of a trip they are currently on, and see only what they recorded themselves.',
          'Fuel checks that can be raised: Duplicate receipt (the same receipt number, or the same amount within 30 minutes, already recorded for the truck); Exceeds tank (more than 5% over the tank size set on the vehicle); Odometer backwards (reading below the previous one); Low mileage (below 75% of the expected mileage set on the vehicle, over more than 50 km since the last full tank); Price out of range (more than 15% away from the average of the truck\u2019s recent fills); Far from truck (filled more than 2 km from where GPS placed the truck).',
          'Mileage is worked out from approved full tank fills: kilometres between the first and last odometer reading, divided by the fuel that refilled the tank in between. A figure more than 10% below the expected mileage is shown in red.',
          'For people who can approve, the page opens showing Waiting for approval; for others it shows Everything.',
          'Recoverable expenses reach the customer only when approved and only when the invoice is prepared with Add approved charges marked as billable to the customer ticked. If one is left off an invoice, Revenue protection reports it.',
          'On a leased truck, approved fuel and the expense categories named in the fleet owner\u2019s lease terms are deducted in their settlement, except expenses billed to the customer or paid by the fleet owner.',
          'The Costs section on a trip page shows freight, approved fuel and expenses and the trip margin, and says how many entries are still waiting for approval.',
        ],
      },
      {
        id: 'revenue-protection',
        title: 'Revenue protection',
        where: 'Payments → Revenue protection',
        path: '/revenue-protection',
        images: [{ file: 'revenue-protection.webp', caption: 'The Revenue protection page totals the cases found, confirmed, recovered and dismissed, and lists the cases under each tab.' }],
        who: 'By default the accountant and the company admin check, confirm, recover and dismiss cases. The manager can view the page.',
        purpose: [
          'Revenue protection looks for money the company has earned but not billed. It checks delivered trips every morning, and again whenever someone who can act on cases opens the page or chooses Check now.',
          'It finds five kinds of case. Delivered, not invoiced: a trip with a freight amount that is still not on an invoice 7 days after its proof of delivery was verified. Closed without an invoice: a trip with freight that was closed without ever being invoiced. No freight amount: goods delivered but no freight entered on the trip, so it cannot be invoiced. Charge left off the invoice: an approved expense marked billable to the customer that is not on the trip\u2019s invoice. Detention not billed: detention due under the rate card with no detention line on the invoice.',
          'Each case moves through three steps: found, confirmed, recovered. A case that turns out not to be a loss is dismissed with a reason. The four figures at the top show the amount and number of cases at each step.',
        ],
        tasks: [
          {
            title: 'Review newly found cases',
            steps: [
              'Open Payments, then Revenue protection.',
              'Choose Check now if you want the list refreshed this minute.',
              'Stay on the Found tab.',
              'Read what each case is, the trip, the customer and the amount.',
              'Click the trip number to open the trip and check the facts.',
            ],
          },
          {
            title: 'Confirm that a case is real',
            steps: ['On the Found tab, choose Confirm on the case.', 'Add a Note (optional) saying what you checked.', 'Choose Confirm.'],
            note: 'The case moves to the Confirmed tab, where it waits until the money is billed.',
          },
          {
            title: 'Bill it and mark it recovered',
            steps: [
              'Bill the money in the usual way, for example by invoicing the trip.',
              'Open the Confirmed tab.',
              'Choose Mark recovered on the case.',
              'Enter the Amount recovered (₹); it can be less than what was found.',
              'Under How was it recovered?, give the invoice or debit note number.',
              'Choose Mark recovered.',
            ],
            note: 'The case moves to the Recovered tab with the amount and the note.',
          },
          {
            title: 'Dismiss a case that is not a loss',
            steps: ['Choose Dismiss on the case, on the Found or Confirmed tab.', 'Under Why is this not a loss?, type the reason (at least 5 characters).', 'Choose Dismiss.'],
            note: 'A dismissed case is kept with its reason and is not raised again.',
          },
        ],
        goodToKnow: [
          'A case must be confirmed before it can be marked recovered. It can be dismissed at either step.',
          'Viking closes cases on its own when the cause is put right. For example, when the trip is invoiced the case is marked recovered, and when a trip is cancelled it is dismissed. These rows are marked Closed by the daily check.',
          'A No freight amount case has no amount (it shows Not known yet). It closes when a freight amount is entered on the trip.',
          'A delivered trip that sits on a draft invoice stays open as a case until the invoice is issued.',
          'The check looks back 180 days.',
          'The Recovered total counts what was actually recovered, which can be less than what was found.',
          'Open cases also appear in the Inbox.',
          'Marking a case recovered only records the outcome. It does not create an invoice; you bill the customer on the Invoices page.',
        ],
      },
      {
        id: 'tally',
        title: 'Tally',
        where: 'Payments → Tally',
        path: '/tally',
        images: [{ file: 'tally.webp', caption: 'The Tally page with the period and voucher types for a new export, a preview of the vouchers, and the list of earlier exports.' }],
        who: 'By default the accountant and the company admin.',
        purpose: [
          'The Tally page sends your invoices, receipts and fleet owner payments to Tally so the accountant does not have to key them in again. Tally runs on a computer in your office, so Viking prepares files in Tally\u2019s own import format; you download them and import them on the computer where Tally runs.',
          'Each export produces two files: one with ledgers for the customers and fleet owners involved, and one with the vouchers. Six kinds of voucher can be exported: Sales invoices, Credit notes, Customer receipts, Advances to fleet owners, Fleet-owner settlements and Settlement payouts.',
          'Viking remembers what has been exported, so the next export contains only what is new. If something is cancelled or reversed in Viking after it was sent, the page lists it so you can undo it in Tally by hand.',
        ],
        setup: {
          intro:
            'Before the first export, choose Check ledger names (later, Ledger names). Vouchers post to ledgers by name, so each name must match your Tally company exactly, including capitals and spaces. Check them once with your accountant. The starting values are shown in brackets.',
          settings: [
            { name: 'Company name in Tally', meaning: 'The name of the company as it is opened in Tally. It starts as the legal name from the billing settings.' },
            {
              name: 'Group for customers and Group for fleet owners',
              meaning: 'The Tally groups under which new customer and fleet owner ledgers are created (Sundry Debtors and Sundry Creditors).',
            },
            { name: 'Freight income', meaning: 'The income ledger credited with the taxable value of each invoice (Freight Income).' },
            {
              name: 'Output CGST, Output SGST and Output IGST',
              meaning: 'The tax ledgers credited with GST charged on invoices (Output CGST, Output SGST, Output IGST). Under reverse charge no GST is posted, because none is billed.',
            },
            { name: 'Round off', meaning: 'The ledger for the rounding difference on invoices and credit notes (Round Off).' },
            {
              name: 'Bank and Cash',
              meaning: 'The ledgers money is received into and paid from (Bank Account and Cash). Payments made in cash post to the cash ledger; every other way of paying posts to the bank ledger.',
            },
            { name: 'TDS deducted by customers', meaning: 'The ledger debited with tax that customers deducted from their payments (TDS Receivable).' },
            { name: 'Lorry hire (fleet-owner earnings)', meaning: 'The expense ledger debited with what fleet owners earned in a settlement (Lorry Hire Charges).' },
            { name: 'Fuel and expenses recovered from owners', meaning: 'The ledger credited with fuel and expenses deducted from fleet owners (Fuel and Expenses Recovered).' },
            { name: 'TDS deducted from owners', meaning: 'The ledger credited with tax deducted from fleet owner settlements (TDS Payable 194C).' },
            {
              name: 'Voucher types: Sales, Credit note, Receipt, Payment, Journal',
              meaning:
                'The Tally voucher type used for each kind of entry (Sales, Credit Note, Receipt, Payment, Journal). Change these only if your Tally company uses its own voucher type names.',
            },
          ],
        },
        tasks: [
          {
            title: 'Match Viking to your Tally ledgers',
            steps: [
              'Open Payments, then Tally.',
              'Choose Check ledger names.',
              'Type each name exactly as it appears in Tally.',
              'Choose Save names.',
            ],
            note: 'The New export section appears once the names are saved. Use Ledger names to change them later.',
          },
          {
            title: 'Export a period to Tally',
            steps: [
              'Under New export, set the From and To dates.',
              'Under Include, tick the kinds of voucher you want.',
              'Check the preview: the count of vouchers and the list with date, number, type, party and amount.',
              'Choose Export and download.',
            ],
            note: 'Two files download, one for ledgers and one for vouchers. The items are marked as sent and left out of the next export.',
          },
          {
            title: 'Import the files into Tally',
            steps: [
              'Open your company in Tally and take a backup.',
              'In Gateway of Tally, choose Import, then Masters, and pick the ledgers file.',
              'In Gateway of Tally, choose Import, then Transactions, and pick the vouchers file.',
              'Check the import summary in Tally.',
              'If a ledger is missing, create it with the name shown in Viking\u2019s ledger names and import the vouchers again.',
            ],
            note: 'New customers and fleet owners are created by the ledgers file; existing ones are left as they are.',
          },
          {
            title: 'Download an earlier export again',
            steps: ['Scroll to Exports.', 'Find the export by its date and period.', 'Choose Files on that row.'],
          },
          {
            title: 'Send items again after a failed import',
            steps: [
              'Under New export, set the same period.',
              'Tick Also include items already sent to Tally (only if an earlier import failed).',
              'Choose Export and download.',
            ],
            note: 'Use this only when an earlier import failed, so the same vouchers are not imported twice.',
          },
        ],
        goodToKnow: [
          'A new export starts with the period from the first of this month to today and all six kinds ticked.',
          'What is exported: issued invoices by invoice date, credit notes by their date, payments that have not been reversed by the date received, advances by the date paid, settlements by the date they were approved, and payouts by the date paid.',
          'A sales invoice debits the customer and credits freight income, output GST and round off. A receipt debits bank or cash and TDS receivable and credits the customer against the invoices it settled, with the rest on account.',
          'A settlement posts as a journal: lorry hire is debited with what the owner earned, and recoveries, TDS payable and the fleet owner are credited. Advances are posted separately when they are paid, so the settlement journal does not repeat them.',
          'A payout voucher is made only when money was actually paid out. A settlement closed with nothing to pay, or with a balance carried forward, has no payout voucher.',
          'Draft and cancelled invoices, reversed payments and draft or cancelled settlements are never exported.',
          'If an invoice or settlement is cancelled, or a receipt reversed, after it was sent, it is listed under Changed after they were sent to Tally. Cancel or reverse those in Tally by hand; Viking does not send a correcting voucher.',
          'Only one export can run at a time for a company, so two people cannot send the same vouchers.',
          'Viking does not connect to Tally directly and does not read anything back from it.',
        ],
      },
    ],
  },
  {
    id: 'vendors',
    title: 'Vendors',
    intro:
      'Fleet owners are the people and firms whose trucks you run on lease. This part covers their records and lease terms, the settlements that work out what they are owed, and what they see when they sign in themselves.',
    topics: [
      {
        id: 'fleet-owners',
        title: 'Fleet owners',
        where: 'Vendors → Fleet owners',
        path: '/fleet-owners',
        images: [
          { file: 'fleet-owners.webp', caption: 'The Fleet owners page lists each owner with their type, phone, PAN, number of trucks and status.' },
          { file: 'fleet-owner.webp', caption: 'A fleet owner\u2019s page shows their details and trucks, with lease terms and advances below.' },
        ],
        who: 'By default the manager and the company admin add fleet owners and give them logins. The manager, the accountant and the company admin set lease terms and record advances. The accountant can view fleet owners.',
        purpose: [
          'A fleet owner is a person or firm who hands their trucks to you to run. Add the fleet owner before registering a leased truck, so the truck, its trips and later its payouts are linked to them.',
          'Each fleet owner\u2019s page shows their details and trucks, and holds two things that settlements depend on. Lease terms say what the owner earns and which costs you paid on their trucks are charged back. Advances are sums paid to the owner ahead of settlement, which are deducted in the next one.',
          'A fleet owner can also be given their own login. They then see only their own record, trucks, trips, costs and settlements.',
        ],
        setup: {
          intro: 'Add fleet owner asks for the owner\u2019s details. Lease terms are set afterwards on the owner\u2019s page with Set lease terms (later, Change terms).',
          settings: [
            { name: 'Name', meaning: 'Add fleet owner: the name of the person or firm, 2 to 160 characters. Required.' },
            {
              name: 'Type',
              meaning: 'Add fleet owner: Individual, Firm or Company. It matters for tax: the TDS rate Viking uses in settlements depends on it.',
            },
            { name: 'Phone and Email', meaning: 'Add fleet owner: contact details. The phone is required (at least 10 characters); the email is optional.' },
            {
              name: 'PAN and GSTIN',
              meaning:
                'Add fleet owner: both optional, but each must be valid if entered. Record the PAN whenever you can: without one, settlements deduct TDS at 20%.',
            },
            { name: 'Address', meaning: 'Add fleet owner: optional, printed on settlement statements.' },
            {
              name: 'The owner earns',
              meaning:
                'Lease terms: the basis of earnings. Share of freight pays a percentage of each trip\u2019s freight. Fixed amount per trip pays the same sum for every delivered trip. Monthly hire per truck pays a monthly sum for each of the owner\u2019s trucks, whatever trips they run.',
            },
            {
              name: 'Owner\u2019s share of freight (%), Amount per trip (₹) or Monthly hire per truck (₹)',
              meaning:
                'Lease terms: the figure for the basis you chose; only the matching field is shown and it is required. The share is from 0 to 100. With monthly hire, part months are paid for the days in the period.',
            },
            {
              name: 'Deduct from the owner, when we paid',
              meaning:
                'Lease terms: tick Fuel and any expense categories (Toll, Parking, Loading charges, Unloading charges, Driver allowance, Helper allowance, Repair, Police or RTO, Weighbridge, Other) that are charged back to the owner when the company paid for them. A new set of terms starts with Fuel and Toll ticked. Expenses billed on to the customer, or paid by the owner themselves, are never deducted.',
            },
            {
              name: 'The owner has declared they own ten trucks or fewer',
              meaning:
                'Lease terms: tick it when you hold the owner\u2019s declaration. With the declaration and a PAN on record, no TDS is deducted in settlements. Confirm with your accountant before ticking it.',
            },
            {
              name: 'Terms apply from',
              meaning:
                'Lease terms: the date the terms start. It begins as the first of the current month. Trips, fuel and expenses before this date are not picked up by settlements, and a settlement period cannot end before it.',
            },
            { name: 'Notes', meaning: 'Lease terms: anything else agreed, up to 500 characters. Optional.' },
          ],
        },
        tasks: [
          {
            title: 'Add a fleet owner',
            steps: [
              'Open Vendors, then Fleet owners.',
              'Choose Add fleet owner.',
              'Enter the Name and pick the Type.',
              'Enter the Phone, and the Email, PAN, GSTIN and Address if you have them.',
              'Choose Add fleet owner.',
            ],
            note: 'Their trucks are linked when you register a vehicle as leased from them on the Vehicles page.',
          },
          {
            title: 'Set or change lease terms',
            steps: [
              'Open the fleet owner from the list.',
              'Under Lease terms, choose Set lease terms (or Change terms).',
              'Pick the basis under The owner earns and enter the share, amount per trip or monthly hire.',
              'Tick what to deduct under Deduct from the owner, when we paid.',
              'Tick the declaration box if it applies.',
              'Set Terms apply from.',
              'Choose Save terms.',
            ],
            note: 'The page then describes the terms in a sentence and shows the TDS rate that will apply.',
          },
          {
            title: 'Record an advance',
            steps: [
              'Open the fleet owner.',
              'Under Advances, choose Record advance.',
              'Enter the Amount (₹) and Paid on.',
              'Pick How it was paid and enter a Reference.',
              'Add Notes if useful.',
              'Choose Save advance.',
            ],
            note: 'The advance is deducted in the owner\u2019s next settlement and cannot be edited afterwards. Viking only records it; the money itself is paid from your bank.',
          },
          {
            title: 'Give the fleet owner a login',
            steps: [
              'Open the fleet owner.',
              'Choose Give them a login.',
              'Enter the person\u2019s Full name and Email, and Phone if you have it.',
              'Choose Send invitation.',
            ],
            note: 'An invitation is sent to that email. The person sees only this fleet owner\u2019s record and trucks, never your customers, staff or other owners.',
          },
          {
            title: 'Mark a fleet owner inactive',
            steps: ['Open the fleet owner.', 'Choose Mark inactive.'],
            note: 'An inactive owner cannot be given a new login and is not offered when preparing a settlement from the Settlements page. Choose Reactivate to bring them back.',
          },
        ],
        goodToKnow: [
          'There is one set of lease terms per fleet owner. Changing them replaces the earlier terms; settlements already approved keep the terms they were approved with.',
          'A settlement cannot be prepared until lease terms are set.',
          'TDS rate shown on the page: 20% when no PAN is recorded; nil when the declaration box is ticked and a PAN is recorded; otherwise 1% for an individual or an HUF and 2% for a firm or company. No TDS is deducted while a settlement\u2019s earnings are ₹30,000 or less and the owner\u2019s earnings for the financial year stay within ₹1,00,000. The settlement that takes the year past ₹1,00,000 also deducts the tax not taken from the owner’s earlier settlements that year, on a line of its own. These are the rules Viking applies; your accountant should confirm they are right for you.',
          'The Advances table shows each advance and, under Deducted in, the settlement that took it. Above the table Viking shows the total that will be deducted in the next settlement.',
          'If a settlement ends with the owner owing money, the balance appears in Advances as Balance owed from that settlement and is deducted next time.',
          'A fleet owner login always has the fleet owner role only. It cannot be given other roles.',
          'Fleet owners cannot be deleted, only marked inactive, so their history is kept.',
          'Every change to a fleet owner, their lease terms, advances and logins is recorded in the audit trail.',
        ],
      },
      {
        id: 'settlements',
        title: 'Settlements',
        where: 'Vendors → Settlements',
        path: '/settlements',
        images: [
          { file: 'settlements.webp', caption: 'The Settlements page lists each settlement with its period, earnings, deductions, TDS, net payable and status.' },
          { file: 'settlement.webp', caption: 'A settlement statement shows what the owner earned, each deduction line by line, and the net payable.' },
        ],
        who: 'By default the manager, the accountant and the company admin prepare settlements. The accountant and the company admin approve, record the payout and cancel. Fleet owners can view their own settlements once they are approved.',
        purpose: [
          'A settlement works out what a fleet owner is owed for a period. Viking adds up what the owner earned under their lease terms, then takes off the fuel you paid for, the expenses charged back to the owner, advances already paid, and TDS. What is left is the net payable.',
          'A settlement goes through stages. It starts as a Draft that can be recalculated or discarded. Someone other than the person who prepared it approves it, which gives it a number and marks it Approved, to pay. Recording the payout marks it Paid. An approved settlement that turns out wrong can be cancelled with a reason, which releases everything in it for a corrected one.',
          'The settlement page is laid out as a statement you can print and give to the owner, with every trip, fill, expense and advance listed.',
        ],
        setup: {
          intro: 'The Prepare settlement sheet has three fields. What the owner earns and what is deducted come from the lease terms on the fleet owner\u2019s page.',
          settings: [
            { name: 'Fleet owner', meaning: 'The owner to settle with. Only active fleet owners are listed. When you start from a fleet owner\u2019s page the owner is already set.' },
            { name: 'From', meaning: 'The start of the period. It begins as the first of this month. For monthly hire, the hire is paid for the days from this date to the end date.' },
            {
              name: 'To',
              meaning:
                'The end of the period; it cannot be in the future. The settlement picks up every delivered trip, approved fuel fill and charged-back expense on the owner\u2019s trucks up to this date that has not been settled before, and every advance not yet deducted.',
            },
          ],
        },
        tasks: [
          {
            title: 'Prepare a settlement',
            steps: [
              'Open Vendors, then Settlements.',
              'Choose Prepare settlement.',
              'Pick the Fleet owner.',
              'Set the From and To dates.',
              'Choose Work it out.',
            ],
            note: 'The draft opens as a statement. If it warns that some trips have no freight amount, add the freight on those trips and choose Recalculate.',
          },
          {
            title: 'Check and recalculate a draft',
            steps: [
              'Open the draft from the Settlements list.',
              'Read the sections Earned, Fuel paid by us, Expenses charged to the owner, Advances and earlier balances, and Tax deducted.',
              'If trips, fuel, expenses or advances have changed since it was prepared, choose Recalculate.',
            ],
            note: 'Recalculating works the draft out again from the current records. The person who recalculates counts as the one who prepared it.',
          },
          {
            title: 'Approve a settlement',
            steps: ['Open the draft.', 'Check the figures and the Net payable.', 'Choose Approve.'],
            note: 'The settlement gets its number and becomes Approved, to pay. If the figures changed since you opened it, Viking refuses and asks you to review it again first.',
          },
          {
            title: 'Record the payout',
            steps: [
              'Pay the owner from your bank.',
              'Open the approved settlement.',
              'Choose Record payout.',
              'Set Paid on and How.',
              'Enter the Bank reference (UTR), or the Cheque number for a cheque.',
              'Choose Record payout.',
            ],
            note: 'This closes the settlement as Paid. Viking does not move any money; it records that you paid.',
          },
          {
            title: 'Cancel an approved settlement',
            steps: ['Open the approved settlement.', 'Choose Cancel settlement.', 'Type the Reason (at least 5 characters).', 'Choose Cancel settlement.'],
            note: 'The settlement stays on record as cancelled. Its trips, fuel, expenses and advances are released so a corrected settlement can include them.',
          },
          {
            title: 'Print a settlement statement',
            steps: ['Open an approved or paid settlement.', 'Choose Print.'],
            note: 'Drafts cannot be printed.',
          },
        ],
        goodToKnow: [
          'The person who prepared a draft cannot approve it. The Approve button is greyed out for them and the page says someone else needs to approve it.',
          'Settlement numbers are given at approval, in the form LS, financial year, running number.',
          'Two settlements for the same owner cannot cover overlapping dates, unless the earlier one was cancelled.',
          'Trips count once their proof of delivery is verified (or they are invoiced, paid or closed) and they ended between the date the lease terms apply from and the end of the period. Each trip, fill, expense and advance is settled only once.',
          'With Share of freight, a trip with no freight amount earns nothing and is named in a warning on the draft. With Monthly hire per truck, trips are not counted; each of the owner\u2019s trucks that is not inactive earns the hire for the days in the period.',
          'Only approved fuel and approved expenses are deducted, and only in the categories ticked in the lease terms. Expenses billed to the customer or paid by the fleet owner are never deducted.',
          'TDS is worked out on the earnings, before deductions, and rounded to the nearest rupee. None is deducted while the earnings in this settlement are ₹30,000 or less and the owner\u2019s earnings for the financial year stay within ₹1,00,000. The settlement that takes the year past ₹1,00,000 also deducts the tax not taken from the owner’s earlier settlements that year, on a line of its own. The printed statement notes that the tax is deposited against the owner\u2019s PAN. Your accountant decides the treatment and makes the deposit; Viking only calculates and records it.',
          'If the net comes to nothing or less, approving closes the settlement straight away with no payout. When the owner ends up owing money, the statement shows Owed by the owner and the balance is carried into the next settlement.',
          'A draft can be discarded with Discard draft; nothing has been numbered or paid, and everything in it becomes available for the next settlement.',
          'A paid settlement cannot be cancelled. Settle any difference in the next one.',
          'Use the buttons All, Drafts, To pay, Paid and Cancelled above the list to filter it.',
        ],
      },
      {
        id: 'fleet-owner-sign-in',
        title: 'What a fleet owner sees',
        images: [
          { file: 'vendor-vehicles.webp', caption: 'A fleet owner signed in sees My trucks: only the trucks they supply to the company.' },
          { file: 'vendor-settlements.webp', caption: 'The fleet owner\u2019s Settlements page lists their own settlements with earnings, deductions and net payable.' },
        ],
        who: 'Fleet owners, and anyone on their staff, who were given a login from the fleet owner\u2019s page.',
        purpose: [
          'A fleet owner who signs in gets a smaller version of Viking that shows only what concerns their own trucks. The heading at the top left shows the fleet owner\u2019s name, with the line Fleet owner with and the name of your company.',
          'They can follow where their trucks are, which trips they ran, what fuel and expenses were recorded against them, and how each settlement was worked out. This lets an owner check a statement line by line without calling your office.',
          'They cannot see your customers, your invoices and receivables, trip margins, your staff, or any other fleet owner. Almost everything is view only.',
        ],
        tasks: [
          {
            title: 'See my trucks',
            steps: ['Sign in with the email the invitation was sent to.', 'Open Vehicles; the page is titled My trucks.', 'Click a truck to see its details and documents.'],
            note: 'This is the page a fleet owner lands on. A truck appears here when the company registers it under the fleet owner\u2019s name.',
          },
          {
            title: 'See trips run on my trucks',
            steps: ['Open Trips.', 'Click a trip number to open the trip.'],
            note: 'The list shows the route in place of the customer\u2019s name. The Costs section with freight and trip margin is not shown to fleet owners.',
          },
          {
            title: 'Check fuel and expenses on my trucks',
            steps: ['Open Fuel and expenses.', 'Use the Fuel, Trip expenses and Mileage tabs.', 'Click an entry to see its details and whether it was approved.'],
            note: 'Fleet owners cannot record, approve or reject entries.',
          },
          {
            title: 'Check a settlement',
            steps: ['Open Settlements.', 'Click a settlement number.', 'Read what was earned and each deduction, then the Net payable.', 'Choose Print for a copy.'],
            note: 'Fleet owners cannot prepare, approve, pay or cancel settlements.',
          },
          {
            title: 'See my details, lease terms and advances',
            steps: ['Open Fleet owners; the page is titled My details.', 'Click your name.', 'Read your details, trucks, Lease terms and Advances.'],
            note: 'To correct a detail, ask the company; fleet owners cannot edit their own record.',
          },
        ],
        goodToKnow: [
          'The fleet owner menu holds Trips, Live fleet, GPS connections, Fuel and expenses, Fleet owners, Settlements and Vehicles. Pages such as Overview, Inbox, Customers, Invoices, Receivables, Revenue protection, Tally and Reports are not available to them.',
          'On Live fleet a fleet owner sees only their own trucks.',
          'GPS connections is the one place a fleet owner can add something: they can connect their GPS provider or truck maker\u2019s telematics so their trucks appear on the company\u2019s live map. Only their own trucks are ever updated.',
          'The limit to their own trucks is enforced by Viking itself, not just by hiding menu entries, so a fleet owner cannot reach another owner\u2019s data by typing an address.',
          'A fleet owner login cannot add vehicles, book or change trips, or record costs.',
          'Each person should have their own login. Create one for each of the fleet owner\u2019s staff from the fleet owner\u2019s page with Give them a login.',
        ],
      },
    ],
  },
];

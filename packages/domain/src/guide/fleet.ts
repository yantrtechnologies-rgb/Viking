import type { GuideSection } from './types.js';

export const fleetSections: GuideSection[] = [
  {
    id: 'fleet',
    title: 'Fleet',
    intro:
      'Your trucks and everything that keeps them running: their papers, services and workshop visits, tyres, and the spare parts in your stores.',
    topics: [
      {
        id: 'vehicles',
        title: 'Vehicles',
        where: 'Fleet → Vehicles',
        path: '/vehicles',
        images: [
          { file: 'vehicles.webp', caption: 'The vehicle list with each truck, its type, owner, odometer and status.' },
          { file: 'vehicle.webp', caption: 'One truck opened, with its details, documents, maintenance and tyres.' },
        ],
        who: 'The company admin and managers add trucks and change their status. Accountants can look but not change. A fleet owner who signs in sees only the trucks they supply, under the name "My trucks", and cannot change them.',
        purpose: [
          'Vehicles is the register of every truck you run, whether the company owns it or it is leased from a fleet owner. A truck has to be here before it can be given a trip, fuelled, serviced or fitted with tyres.',
          'Each truck carries a few figures that the rest of Viking relies on. The expected mileage is what fuel fills and the truck scorecard are compared against, the fuel tank size is used when checking fuel fills, and the odometer is what services and tyre wear are measured from.',
          'Open a truck by clicking its number plate. Its page shows the details, its documents, its service intervals and workshop visits, the tyres fitted to it and its GPS trackers.',
        ],
        setup: {
          intro: 'These are the fields on the "Add vehicle" form.',
          settings: [
            {
              name: 'Registration number',
              meaning:
                'The number on the plate, for example OD 02 AB 1234. Spaces and hyphens are removed and letters are made capitals. It must be a valid Indian registration number (state series or BH series). It cannot be changed after the truck is added, so check it before saving.',
            },
            {
              name: 'Vehicle type',
              meaning: 'What kind of truck it is, in your own words, for example 10-wheeler, container, trailer or LCV. Between 2 and 60 characters.',
            },
            { name: 'Make and Model', meaning: 'Optional. The manufacturer and model, up to 60 characters each. They are shown beside the type in the list.' },
            {
              name: 'Branch',
              meaning: 'The branch the truck belongs to. The list shows your branches and starts on the first one. Choose the branch the truck is based at.',
            },
            {
              name: 'Ownership',
              meaning:
                'Choose "Company-owned" for your own trucks, "Leased from a fleet owner" for trucks supplied under a lease, or "Third-party vehicle". For anything other than company-owned you must also choose the fleet owner.',
            },
            {
              name: 'Fleet owner',
              meaning:
                'Appears when the truck is not company-owned. Only active fleet owners are listed. If the owner is not in the list, add them under Fleet owners first. The trips of this truck then count towards that owner in settlements.',
            },
            { name: 'Capacity (kg)', meaning: 'Optional. How much the truck can carry, up to 100,000 kg.' },
            {
              name: 'Fuel tank (litres)',
              meaning: 'Optional. The size of the tank, up to 2,000 litres. Record it so that a fill larger than the tank can be noticed.',
            },
            {
              name: 'Expected mileage (km/l)',
              meaning:
                'Optional. The mileage you expect from this truck, up to 50 km/l. The truck scorecard compares actual mileage with this figure, so enter a realistic number for a loaded truck rather than the maker’s claim.',
            },
            {
              name: 'Odometer (km)',
              meaning: 'The reading today. Left empty it starts at 0. Later readings from workshop visits and tyre fitting move it forward.',
            },
          ],
        },
        tasks: [
          {
            title: 'Add a company-owned truck',
            steps: [
              'Open Fleet → Vehicles.',
              'Click "Add vehicle".',
              'Enter the Registration number and the Vehicle type.',
              'Choose the Branch.',
              'Leave Ownership on "Company-owned".',
              'Fill in Capacity (kg), Fuel tank (litres), Expected mileage (km/l) and Odometer (km) if you know them.',
              'Click "Add vehicle".',
            ],
            note: 'The truck opens on its own page with the status Available. Add its documents next.',
          },
          {
            title: 'Add a truck leased from a fleet owner',
            steps: [
              'Make sure the fleet owner exists under Vendors → Fleet owners and is active.',
              'Open Fleet → Vehicles and click "Add vehicle".',
              'Enter the Registration number, Vehicle type and Branch.',
              'Set Ownership to "Leased from a fleet owner".',
              'Choose the owner in "Fleet owner".',
              'Click "Add vehicle".',
            ],
            note: 'The fleet owner sees this truck under "My trucks" when they sign in.',
          },
          {
            title: 'Find trucks by status',
            steps: [
              'Open Fleet → Vehicles.',
              'Use the "Show" list above the table to pick a status, for example Available.',
              'Read the count beside it to see how many trucks match.',
              'Click a number plate to open that truck.',
            ],
          },
          {
            title: 'Change the status of a truck',
            steps: [
              'Open the truck from the vehicle list.',
              'Use the "Change status" list at the top right.',
              'Pick the new status. It is saved as soon as you choose it.',
            ],
            note: 'Setting a truck to Inactive is how you retire it. Only people whose role allows deactivating vehicles can do this; by default that is the company admin.',
          },
        ],
        goodToKnow: [
          'The statuses are Available, Assigned, Loading, In transit, Unloading, Under maintenance, Breakdown and Inactive.',
          'You rarely need to set the status by hand. As a trip moves through its stages the truck moves with it: Assigned when the trip is assigned, Loading, In transit, Unloading, and back to Available when the trip is unloaded or cancelled. Sending a truck to the workshop sets it to Under maintenance and bringing it back sets it to Available.',
          'Only a truck that is Available can be given a trip.',
          'Your plan sets how many active trucks you can have. Inactive trucks do not count. When the limit is reached, adding a truck is refused with a message that states the limit.',
          'A truck cannot be added under a fleet owner who is inactive.',
          'After a truck is added, its page lets you change the status, correct its details with Edit details (type, make, model, capacity, tank, expected mileage, odometer, chassis number, engine number and year of manufacture), and add documents, service intervals, workshop visits and tyres. The registration number, owner and branch are fixed.',
          'Record the chassis number (VIN) if the truck is to be matched in a truck maker\u2019s telematics, which usually identify a truck by it.',
          'If two people change the same truck at the same moment, the second is asked to reload and try again.',
        ],
      },
      {
        id: 'vehicle-documents',
        title: 'Vehicle documents',
        where: 'Fleet → Vehicles, then open a truck',
        path: '/vehicles',
        images: [{ file: 'vehicle.webp', caption: 'The Documents table on a truck’s page, with the validity of each paper.' }],
        who: 'The company admin and managers record documents. Anyone who can see vehicles can read them, including the fleet owner for their own trucks.',
        purpose: [
          'Every truck needs valid papers to be on the road. Record each paper with the date it is valid until, and Viking tells you before it runs out and stops a truck with expired papers from being sent on a trip.',
          'The Documents table on the truck’s page lists every paper recorded, with a badge on the right: "Valid", the number of days left once 30 days or fewer remain, or "Expired".',
        ],
        setup: {
          intro: 'These are the fields on the "Add document" form.',
          settings: [
            {
              name: 'Document',
              meaning: 'The kind of paper: Insurance, Registration certificate, Fitness, PUC certificate, Road tax or Permit.',
            },
            { name: 'Number', meaning: 'Optional. The policy or certificate number, up to 60 characters.' },
            { name: 'Valid from', meaning: 'Optional. The start date. It cannot be later than "Valid until".' },
            { name: 'Valid until', meaning: 'Required. The last day the paper is valid. All reminders and the check before a trip use this date.' },
          ],
        },
        tasks: [
          {
            title: 'Record a document',
            steps: [
              'Open Fleet → Vehicles and click the truck’s number plate.',
              'In the Documents section click "Add document".',
              'Choose the Document.',
              'Enter the Number if you have it.',
              'Enter "Valid from" and "Valid until".',
              'Click "Save document".',
            ],
          },
          {
            title: 'Record a renewal',
            steps: [
              'Open the truck.',
              'Click "Add document".',
              'Choose the same Document as the one that is running out.',
              'Enter the new number and the new "Valid until" date.',
              'Click "Save document".',
            ],
            note: 'The earlier entry stays in the table as a record. For reminders and for the check before a trip, Viking uses the latest "Valid until" date of each kind of document.',
          },
          {
            title: 'See which papers are running out',
            steps: [
              'Open Overview and look at "Documents expiring in the next 30 days".',
              'Or open Inbox and look at "Truck papers and services", which lists papers that have expired or run out within 15 days.',
              'Click an entry to open the truck.',
              'Record the renewal once you have the new paper.',
            ],
          },
        ],
        goodToKnow: [
          'A truck cannot be assigned to a trip if its latest Insurance, Fitness, PUC certificate or Permit has expired. The message names the truck and the expired paper. Record the renewal and assign again.',
          'The Registration certificate and Road tax are shown with reminders but do not stop a trip.',
          'The check looks only at papers that are recorded. A truck with no Insurance entry at all is not stopped, so record all four papers for every truck.',
          'On the truck’s page the badge turns to a count of days when 30 days or fewer remain, and to "Expired" the day after the "Valid until" date.',
          'The Inbox list is shown to people who can change vehicles, and leaves out inactive trucks.',
          'A document cannot be edited or removed from this page once saved. Add a new entry to correct or renew it.',
        ],
      },
      {
        id: 'maintenance',
        title: 'Maintenance',
        where: 'Fleet → Maintenance',
        path: '/maintenance',
        images: [{ file: 'maintenance.webp', caption: 'The Maintenance page with the counts at the top and the services due for each truck.' }],
        who: 'The company admin and managers set service intervals and record workshop visits. Anyone in the office who can see vehicles can view the page. Fleet owners do not see it.',
        purpose: [
          'Maintenance does two jobs. It tells you which trucks are due for a service, by distance or by date, and it keeps a record of every workshop visit with what it cost and how many days the truck was off the road.',
          'The four figures at the top show how many trucks are Overdue, how many are Due soon, how many are In the workshop, and what was Spent this month on closed visits. Below them are three views: "Services due", "In the workshop" and "Past visits".',
          'Service intervals are set truck by truck, on the truck’s own page, because trucks of different ages and makes need different intervals. Each truck’s page also shows its last 12 months: number of workshop visits, money spent and days off the road.',
        ],
        setup: {
          intro: 'A service interval is set from a truck’s page with "Set a service interval". These are its fields.',
          settings: [
            {
              name: 'Service',
              meaning:
                'What is being tracked: General service, Engine oil and filters, Brakes, Tyres, Battery, Clutch, Suspension and springs, Electrical, Body and paint, or Other. A truck can have one interval for each service. Once saved, the service cannot be changed; remove it and set another instead.',
            },
            {
              name: 'Every (km)',
              meaning: 'The distance between services, from 500 to 500,000 km. Use the figure from the service book.',
            },
            {
              name: 'Every (days)',
              meaning: 'The number of days between services, from 7 to 1,095. Fill in a distance, a number of days, or both. With both, the service falls due at whichever comes first.',
            },
            {
              name: 'Last done on',
              meaning: 'The date this service was last done. It cannot be in the future. Without it Viking cannot work out the next date and shows "Not recorded".',
            },
            {
              name: 'Odometer then (km)',
              meaning: 'The odometer reading when it was last done. The hint shows the truck’s reading now. Without it Viking cannot work out the next distance.',
            },
          ],
        },
        tasks: [
          {
            title: 'Set how often a truck is serviced',
            steps: [
              'Open Fleet → Vehicles and click the truck’s number plate.',
              'In the Maintenance section click "Set a service interval".',
              'Choose the Service.',
              'Enter "Every (km)", "Every (days)", or both.',
              'Enter "Last done on" and "Odometer then (km)".',
              'Click "Save interval".',
            ],
            note: 'Use "Change" beside an interval to alter it, or "Remove" to stop tracking that service.',
          },
          {
            title: 'See what is due',
            steps: [
              'Open Fleet → Maintenance.',
              'Stay on the "Services due" view. Trucks are listed with the most urgent first.',
              'Read "Most urgent service" and "When" for each truck, for example how many days or kilometres are left, or how far past it is.',
              'Read "Other services" for anything else on that truck that is not yet done.',
              'Click the number plate to open the truck.',
            ],
            note: 'A line above the table tells you how many trucks have no service intervals yet.',
          },
          {
            title: 'Send a truck to the workshop',
            steps: [
              'Open Fleet → Maintenance and click "Send a truck to the workshop". From a truck’s own page the button is "Send to the workshop".',
              'Choose the Truck.',
              'Choose the Work, for example General service or Breakdown repair.',
              'Describe the job in "What is being done".',
              'Enter the Workshop if you want it on record.',
              'Check "Went in on" and enter the Odometer (km).',
              'Under "Can the truck keep running?" choose whether it stays in the workshop or the job is a small one done on the way.',
              'Click "Record workshop visit".',
            ],
            note: 'If the truck stays in the workshop its status becomes Under maintenance and it cannot be given a trip until the visit is closed or cancelled.',
          },
          {
            title: 'Bring a truck back and record the cost',
            steps: [
              'Open Fleet → Maintenance and choose the "In the workshop" view.',
              'Click "Mark as back" on the visit.',
              'Enter "Back on" and the Odometer (km).',
              'Enter "Parts (₹)" and "Labour (₹)". The total is shown below.',
              'Enter the "Workshop bill number" and a Note if you wish.',
              'Click "Save and close the visit".',
            ],
            note: 'Once closed, the visit and its cost cannot be changed. If the truck has a service interval for the same work, its next due date and distance start again from this visit.',
          },
          {
            title: 'Cancel a workshop visit recorded by mistake',
            steps: [
              'Find the visit in the "In the workshop" view.',
              'Click "Cancel".',
              'Enter the reason in "Why".',
              'Click "Cancel the visit".',
            ],
            note: 'The visit stays on record as cancelled, under "Past visits", and the truck can be given trips again.',
          },
        ],
        goodToKnow: [
          'A service is Overdue once its due date has arrived or its due distance has been reached. It is Due soon when 15 days or fewer remain, or when 1,000 km or fewer remain (for short intervals, one tenth of the interval).',
          'The due date is "Last done on" plus the number of days. The due distance is "Odometer then" plus the distance. The truck’s current odometer is compared with the due distance.',
          'A truck can only be sent to stay in the workshop when it is Available, Under maintenance or Breakdown. If it is on a trip, finish or reassign the trip first. A small job done on the way can be recorded for a truck on a trip and does not change its status.',
          'When the last visit that keeps a truck off the road is closed or cancelled, the truck goes back to Available automatically.',
          'Days off the road count the day the truck went in as well as the day it came back, so a same-day job is one day. Jobs done on the way show "Kept running".',
          'Dates cannot be in the future, the truck cannot come back before it went in, and the odometer cannot go backwards. A higher reading entered here brings the truck’s odometer up to date.',
          'Breakdown repair can be chosen as the work for a visit but cannot have a service interval.',
          '"Spent this month" adds parts and labour for visits closed with a "Back on" date in the current month.',
          'Overdue services also appear in Inbox under "Truck papers and services".',
          'The reason for cancelling a visit must be at least 5 characters.',
        ],
      },
      {
        id: 'tyres',
        title: 'Tyres',
        where: 'Fleet → Tyres',
        path: '/tyres',
        images: [{ file: 'tyres.webp', caption: 'The tyre register with each tyre’s serial number, truck and wheel, distance run, condition and cost.' }],
        who: 'The company admin and managers add tyres and record fitting, removal, tread checks, retreading and scrapping. Anyone in the office who can see vehicles can view the register. Fleet owners do not see it.',
        purpose: [
          'Tyres are one of the largest running costs of a truck. The tyre register follows each tyre by its serial number from the day it is bought to the day it is scrapped: which truck and wheel it is on, how far it has run, what has been spent on it and when it is wearing out.',
          'A tyre counts kilometres only while it is fitted to a truck. Viking takes the truck’s odometer when the tyre goes on and again when it comes off, so the distance is worked out for you and carries over when a tyre moves from one truck to another.',
          'The views are "On trucks", "In stock", "Away for retreading", "Scrapped" and "Cost by brand". The last one compares brands by what they cost for each kilometre run, which helps when deciding what to buy next.',
        ],
        setup: {
          intro: 'These are the fields on the "Add a tyre" form.',
          settings: [
            {
              name: 'Serial number',
              meaning: 'The number moulded on the side wall. Between 3 and 40 characters; spaces are removed and letters are made capitals. Two tyres cannot share a serial number.',
            },
            { name: 'Brand', meaning: 'The maker, for example MRF. Brands are compared in "Cost by brand", so spell a brand the same way each time.' },
            { name: 'Model', meaning: 'Optional. The pattern or model name.' },
            { name: 'Size', meaning: 'The size as printed on the tyre, for example 10.00R20.' },
            { name: 'New or retreaded', meaning: 'Choose "New", or "Bought retreaded" for a tyre that was already retreaded when you bought it.' },
            { name: 'Bought on', meaning: 'The purchase date. It cannot be in the future, and the tyre cannot be fitted on an earlier date.' },
            { name: 'Price (₹)', meaning: 'What the tyre cost, up to 10 lakh rupees. This starts the "Spent so far" figure.' },
            { name: 'Bought from', meaning: 'Optional. The supplier.' },
            {
              name: 'Expected life (km)',
              meaning:
                'How far you expect the tyre to run before it is replaced or retreaded, from 5,000 to 500,000 km. The form starts at 60,000. You are warned when the tyre has run 90% of this figure.',
            },
          ],
        },
        tasks: [
          {
            title: 'Add a tyre to the register',
            steps: [
              'Open Fleet → Tyres.',
              'Click "Add a tyre".',
              'Enter the Serial number, Brand and Size.',
              'Choose "New or retreaded".',
              'Enter "Bought on", "Price (₹)" and "Expected life (km)".',
              'Click "Add tyre".',
            ],
            note: 'The tyre appears under "In stock" until it is fitted.',
          },
          {
            title: 'Fit a tyre to a truck',
            steps: [
              'Open Fleet → Tyres and choose the "In stock" view.',
              'Click "Open" on the tyre.',
              'Click "Fit to a truck".',
              'Choose the Truck.',
              'Choose the Wheel. Wheels that already have a tyre are marked and cannot be chosen.',
              'Check "Fitted on" and enter the truck’s odometer, or leave it empty to use the truck’s current reading.',
              'Click "Fit tyre".',
            ],
            note: 'You can also do this from the truck’s page: in the Tyres section click "Fit a tyre from stock" and choose the tyre.',
          },
          {
            title: 'Take a tyre off a truck',
            steps: [
              'Open the tyre from the "On trucks" view.',
              'Click "Take off the truck".',
              'Enter "Taken off on" and the truck’s odometer, or leave the odometer empty to use the current reading.',
              'Choose the reason under "Why is it coming off?": Rotation or moving to another truck, Puncture, Worn out, Damaged or Other.',
              'Choose "Where does it go?": Back into stock, To the retreader, or Scrap.',
              'Click "Take off".',
            ],
            note: 'To move a tyre to another wheel or truck, take it off into stock and then fit it again. Choosing Scrap here cannot be undone.',
          },
          {
            title: 'Record a tread check',
            steps: [
              'Open the tyre.',
              'Click "Record a tread check".',
              'Enter "Checked on" and the "Tread depth (mm)".',
              'Enter the "Pressure (psi)" if you measured it.',
              'Click "Save tread check".',
            ],
            note: 'A tread depth of 3 mm or less marks the tyre as "Low tread".',
          },
          {
            title: 'Send a tyre for retreading and take it back',
            steps: [
              'Take the tyre off its truck first, if it is fitted. Choosing "To the retreader" when taking it off sends it in one step.',
              'For a tyre in stock, open it and click "Send for retreading", enter "Sent on" and the Retreader, then click "Send for retreading".',
              'When it returns, open it from the "Away for retreading" view and click "Back from retreading".',
              'Enter "Came back on", the "Retreading cost (₹)" and the "Expected life now (km)".',
              'Click "Put back in stock".',
            ],
            note: 'A retread starts a new life for the tyre: the distance counted towards wear starts again from zero and the last tread reading is cleared. The retreading cost is added to what has been spent on the tyre.',
          },
          {
            title: 'Scrap a tyre',
            steps: [
              'Open a tyre that is in stock or away for retreading.',
              'Click "Scrap".',
              'Enter "Scrapped on" and the reason under "Why is it being scrapped?".',
              'Click "Scrap this tyre".',
            ],
            note: 'A scrapped tyre is kept with its full history and cost but cannot be used or changed again.',
          },
        ],
        goodToKnow: [
          'The wheels you can choose are Front left, Front right, the outer and inner tyres on each side of axles 2 to 5, and Spare. Axle 1 is the front. A truck with single rear tyres uses the outer ones.',
          'One wheel holds one tyre. Take the old tyre off before fitting another in its place.',
          'Condition is shown as "Low tread" when the last reading is 3 mm or less, "Past its expected life" when it has run its full expected life, "Wearing out" from 90% of its expected life, and "Good" otherwise.',
          '"Need attention" at the top counts fitted tyres whose condition is anything other than Good. The same tyres are listed in Inbox under "Tyres to change".',
          'Distance run is the truck’s odometer at removal less the odometer at fitting, added to what the tyre ran before. For a fitted tyre the truck’s current odometer is used, so the figure moves as the truck does.',
          '"Cost for each km" is everything spent on the tyre, purchase and retreads together, divided by everything it has run since it was bought. It shows "Not run yet" until the tyre has covered some distance.',
          '"Cost by brand" adds up all tyres of a brand, scrapped ones included, and lists the cheapest brand to run first. A brand needs a fair distance behind it before the figure means much.',
          'A fitted tyre cannot be scrapped or sent for retreading directly; take it off first. A tyre cannot be fitted to an inactive truck.',
          'No date can be in the future, a tyre cannot come off before it was fitted, and the odometer at removal cannot be lower than at fitting.',
          'Each tyre’s History lists every event with its date: bought, fitted, taken off, tread checked, sent for retreading, back from retreading and scrapped.',
        ],
      },
      {
        id: 'stock',
        title: 'Stock',
        where: 'Fleet → Stock',
        path: '/stock',
        images: [{ file: 'stock.webp', caption: 'Stock in hand, with the quantity, average cost and value of each item.' }],
        who: 'The company admin and managers set up stores and items, record receipts, issues, moves and counts, and approve counts. Accountants can view stock and its value but not change it. Fleet owners do not see it.',
        purpose: [
          'Stock keeps track of the spare parts and consumables in your stores, such as engine oil, filters and brake pads, and of goods you are holding for customers. Every receipt, issue and move is recorded against the person who made it, and the quantity in a store can never go below zero.',
          'The page has three parts. "Stock in hand" shows what you have, what it is worth and what is running low. "Counts" is where a physical count that differs from the books waits for approval. "Items and stores" is where you set up what you keep and where you keep it.',
          'Your own stock has a value, worked out from the average cost of what you bought. Goods held for a customer are counted in the same way but have no value in your books, because they are not yours.',
        ],
        setup: {
          intro: 'Set up at least one store and your items under "Items and stores" before recording any stock.',
          settings: [
            {
              name: 'Store: Name',
              meaning: 'Any place you keep stock, such as a workshop store room, a depot or a godown. Between 2 and 80 characters. Two stores cannot have the same name.',
            },
            { name: 'Store: Branch', meaning: 'The branch the store belongs to.' },
            {
              name: 'Store: This store is open',
              meaning: 'Shown when changing a store. Untick it to close the store. A closed store cannot receive, issue, move or count stock.',
            },
            { name: 'Item: Name', meaning: 'What the item is called, for example "Engine oil 15W40". Between 2 and 120 characters.' },
            {
              name: 'Item: Code',
              meaning: 'Your own short code or the part number, up to 40 characters. It is stored in capitals and two items cannot share a code.',
            },
            {
              name: 'Item: Counted in',
              meaning: 'The unit: pieces, litres, kg, metres, sets, boxes or tonnes. Quantities can have up to three decimal places.',
            },
            {
              name: 'Item: Warn me when stock falls to',
              meaning:
                'The reorder level. When your own stock of the item, across all stores together, is at or below this figure the item is marked low. Leave it empty for no warning. A sensible figure is what you use while waiting for a new delivery.',
            },
            {
              name: 'Item: We still use this item',
              meaning: 'Shown when changing an item. Untick it for an item you no longer keep. It can no longer be received or issued, and it drops off "Stock in hand" once none is left.',
            },
          ],
        },
        tasks: [
          {
            title: 'Set up a store and an item',
            steps: [
              'Open Fleet → Stock and choose "Items and stores".',
              'Click "Add a store", enter the Name, choose the Branch and click "Save store".',
              'Click "Add an item".',
              'Enter the Name and the Code.',
              'Choose the unit in "Counted in".',
              'Enter a figure in "Warn me when stock falls to" if you want a low-stock warning.',
              'Click "Save item".',
            ],
          },
          {
            title: 'Receive stock',
            steps: [
              'On "Stock in hand" click "Receive".',
              'Choose the Item and the Store.',
              'Under "Whose stock" choose "Your company’s", or "A customer’s, held by you".',
              'Enter the Quantity.',
              'For your own stock enter the "Cost of each unit (₹)", before GST credit, as on the bill.',
              'Enter the "Bill or challan number" and a Note if you wish.',
              'Click "Record the receipt".',
            ],
            note: 'Receiving your own stock updates the item’s average cost.',
          },
          {
            title: 'Issue stock to a truck',
            steps: [
              'On "Stock in hand" click "Issue".',
              'Choose the Item and the Store it is taken from.',
              'Enter the Quantity.',
              'Choose the truck in "For which truck", or leave it on "Not for a truck".',
              'Add a Note if you wish.',
              'Click "Record the issue".',
            ],
            note: 'You cannot issue more than that store holds; the message tells you how many are there.',
          },
          {
            title: 'Move stock between stores',
            steps: [
              'On "Stock in hand" click "Move". The button appears when you have more than one open store.',
              'Choose the Item.',
              'Choose "From store" and "To store".',
              'Enter the Quantity.',
              'Click "Move the stock".',
            ],
            note: 'The stock leaves one store and reaches the other in a single step, so nothing can be lost in between.',
          },
          {
            title: 'Count stock and correct the books',
            steps: [
              'Count what is really on the shelf.',
              'On "Stock in hand" click "Count".',
              'Choose the Item and the Store, and whose stock it is.',
              'Enter the "Quantity counted".',
              'Click "Save the count".',
              'If the count matches the books you are told "The count agrees" and nothing changes.',
              'If it differs, ask another person to open "Counts" and click "Approve" or "Reject".',
            ],
            note: 'When a count is approved, the books are set to the counted quantity and the correction appears in the item’s history as "Corrected after a count".',
          },
          {
            title: 'See the history of an item',
            steps: [
              'On "Stock in hand" find the item.',
              'Click "History".',
              'Read each movement: what happened, how much, in which store, how many were left there, the cost, the truck, and who recorded it.',
            ],
          },
        ],
        goodToKnow: [
          'Average cost is a weighted average. After a receipt it becomes the value of what you already held plus the value of what you received, divided by the total quantity. If you held none, it is simply the cost of the new receipt. It covers your own stock in all stores together.',
          'The Value of an item is the quantity of your own stock multiplied by its average cost. "Your stock is worth" above the table adds these up. Goods held for customers are not included.',
          'An item is marked "Low" when your own stock across all stores is at or below its reorder level. The mark looks at all stores together even when you are viewing one store.',
          'Use the store list above the table to see one store or "All stores".',
          'A count that differs from the books must be decided by someone other than the person who counted. The person who counted sees "Someone else must decide". By default managers and the company admin can approve.',
          'Rejecting a count needs a reason, which the person who counted sees. A rejected count changes nothing.',
          'Only one count of the same item in the same store can wait for approval at a time.',
          'If stock moved between the count and its approval, approving still sets the books to the counted quantity.',
          'Pressing the save button twice records the movement once.',
          'A movement cannot be edited or deleted on this page once recorded. To put a wrong quantity right, record a count.',
          'The Counts view can show counts "Waiting for approval", "Approved" or "Rejected". The number beside the "Counts" heading is how many are waiting.',
        ],
      },
    ],
  },
  {
    id: 'reports',
    title: 'Reports',
    intro:
      'What your trips earn and cost, how drivers and trucks are doing, and what Viking has saved you. Reports read the records already in Viking; nothing is entered twice.',
    topics: [
      {
        id: 'profitability',
        title: 'Profitability',
        where: 'Reports → Profitability',
        path: '/profitability',
        images: [{ file: 'profitability.webp', caption: 'The profitability report with revenue, costs, contribution and margin for each row and a total.' }],
        who: 'The company admin, managers and accountants. Fleet owners do not see it.',
        purpose: [
          'Profitability shows what delivered trips earned less what they cost directly. You can look at it trip by trip, or added up by truck, customer, lane or fleet owner, for any period you choose.',
          'Use it to find the trips and lanes that lose money, the customers who are worth the most, and the trucks that earn their keep. Rows are listed with the highest contribution first, so the weakest are at the bottom.',
          'The result is called contribution, not profit. Drivers’ wages, EMIs, insurance and office costs are not held in Viking, so they are not taken off. Figures are before GST.',
        ],
        setup: {
          intro: 'There is nothing to set up, but the report can only be as complete as the records behind it. These are the choices on the page.',
          settings: [
            {
              name: 'Period',
              meaning:
                'Click "This month", "Last month" or "This financial year" (from 1 April to today), or set your own "From" and "To" dates. "To" cannot be later than today. A trip belongs to the period in which it ended.',
            },
            {
              name: 'Trips, Trucks, Customers, Lanes, Fleet owners',
              meaning:
                'How the trips are grouped. "Trips" gives one row for each trip. A lane is the first pickup place to the last delivery place. Under "Fleet owners", trips on your own trucks are grouped as "Own trucks".',
            },
            { name: 'Download CSV', meaning: 'Saves the table on screen, with its total, as a file you can open in a spreadsheet.' },
          ],
        },
        tasks: [
          {
            title: 'See what last month’s trips earned',
            steps: [
              'Open Reports → Profitability.',
              'Click "Last month".',
              'Leave the grouping on "Trips".',
              'Read the line above the table for the total contribution, revenue, number of trips and margin.',
              'Scroll to the bottom of the table for the trips with the lowest contribution.',
              'Click a trip number to open that trip.',
            ],
          },
          {
            title: 'Compare customers, lanes or trucks',
            steps: [
              'Choose the period.',
              'Click "Customers", "Lanes" or "Trucks".',
              'Compare the Margin column. Margins below 10% and losses are shown in a warning colour.',
              'Click a truck to open its page, or a customer to open what they owe.',
            ],
          },
          {
            title: 'Take the figures into a spreadsheet',
            steps: ['Choose the period and the grouping.', 'Click "Download CSV".', 'Open the downloaded file in your spreadsheet program.'],
          },
        ],
        goodToKnow: [
          'A trip is counted once its delivery has been verified. Trips that are still running, or delivered but not yet verified, are left out.',
          'Revenue is the freight on the trip, plus approved expenses marked as billed on to the customer, plus detention the customer owes.',
          'Fuel is the approved fuel recorded on the trip. Expenses are the approved trip expenses, leaving out any the fleet owner paid themselves. Fuel and expenses still waiting for approval, or rejected, are not counted.',
          'Owner hire applies to trucks from a fleet owner. Once the trip is in an approved or paid settlement, the owner’s earning from that settlement is used. Until then it is estimated from the lease terms, as a share of the freight or a fixed amount for each trip, and marked with a star.',
          'Recovered is what the lease lets you charge back to the fleet owner: the trip’s fuel if the lease deducts fuel, and expenses in the categories the lease deducts.',
          'Contribution is revenue less fuel, expenses and owner hire, plus what is recovered. Margin is contribution as a percentage of revenue, and shows a dash when there is no revenue.',
          'Monthly hire for leased trucks belongs to the truck, not to any one trip. It is charged in the "Trucks" and "Fleet owners" views, in proportion to the days of the period, and left out of the other views with a note saying how much.',
          'A trip with no freight amount shows "Freight not recorded" and only its costs, which drags the margin down. Enter the freight on the trip to put it right.',
        ],
      },
      {
        id: 'scorecards',
        title: 'Scorecards',
        where: 'Reports → Scorecards',
        path: '/scorecards',
        images: [{ file: 'scorecards.webp', caption: 'Scorecards with a score out of 100 for each driver or truck and the factors behind one of them.' }],
        who: 'The company admin, managers and accountants. Fleet owners do not see it.',
        purpose: [
          'Scorecards give each driver and each truck a score out of 100 for a period, built from records Viking already holds: trips, fuel fills, expense claims and goods discrepancies.',
          'Every score can be opened to see what it is made of. Each factor shows what was measured, its own score out of 100, the rule used and its weight. This makes a score something you can explain to a driver rather than a figure to be taken on trust.',
          'Use it to decide who to reward, who needs a word, and which trucks are sitting idle or drinking fuel.',
        ],
        setup: {
          intro: 'The factors and their weights are fixed. Two things you record elsewhere decide how complete the scores are.',
          settings: [
            { name: 'Drivers or Trucks', meaning: 'Choose which scorecards to show.' },
            {
              name: 'Period',
              meaning: 'Click "This month", "Last month" or "This financial year", or set "From" and "To" dates. Only activity in the period is scored.',
            },
            {
              name: 'Planned delivery time on trips',
              meaning: 'On-time delivery can only be scored for trips that were given a planned end time. Set it when booking the trip.',
            },
            {
              name: 'Expected mileage (km/l) on the truck',
              meaning: 'The truck’s Mileage factor compares actual mileage with this figure. Without it, the factor shows "No data". Set it when adding the vehicle.',
            },
          ],
        },
        tasks: [
          {
            title: 'See how a driver is scored',
            steps: [
              'Open Reports → Scorecards.',
              'Click "Drivers".',
              'Choose the period.',
              'Click the driver’s row, where it says "How it is scored".',
              'Read each factor: the measurement, the score out of 100, the rule and the weight.',
              'Click the row again to hide the detail.',
            ],
          },
          {
            title: 'Find trucks that are under-used or costly',
            steps: [
              'Click "Trucks" and choose the period.',
              'Scroll to the bottom of the list, where the lowest scores are.',
              'Open a truck’s row and look at "Time on trips", "Mileage" and "Contribution margin" to see which one is pulling the score down.',
            ],
          },
        ],
        goodToKnow: [
          'The overall score is the weighted average of the factors that have data. A factor with no data in the period is left out and the others carry its weight, so nobody is marked down for something Viking did not see.',
          'Driver factor, weight 30%: On-time delivery. The share of their delivered trips with a planned time that were delivered within 2 hours of it.',
          'Driver factor, weight 25%: Fuel and expense claims accepted. Of the claims they recorded in the period that have been decided, the share approved rather than rejected.',
          'Driver factor, weight 25%: Goods delivered without a discrepancy. The share of their delivered trips with no shortage, excess or damage reported.',
          'Driver factor, weight 20%: Fuel fills without warnings. The share of their fills not flagged for low mileage, overfilling, odometer or location problems.',
          'Truck factor, weight 30%: Time on trips. The share of the period the truck spent on trips. 80% or more scores full marks, and less scores in proportion.',
          'Truck factor, weight 25%: Mileage. Mileage worked out from approved full-tank fills, as a share of the truck’s expected mileage, up to full marks. It needs at least two full-tank fills with odometer readings in the period.',
          'Truck factor, weight 30%: Contribution margin. The truck’s margin from the profitability report. A 20% margin or more scores full marks, and a loss scores nothing.',
          'Truck factor, weight 15%: Goods delivered without a discrepancy, worked out as for drivers.',
          'Scores of 80 and above are shown in green, 60 to 79 in amber and below 60 in red. The list is ordered with the highest score first.',
          'Every truck that is not inactive is listed. A driver is listed when they have a delivered trip or some other scored activity in the period.',
        ],
      },
      {
        id: 'savings',
        title: 'Savings',
        where: 'Reports → Savings',
        path: '/savings',
        images: [{ file: 'savings.webp', caption: 'The Savings page with the baseline, the totals by status, savings found in the records and savings already counted.' }],
        who: 'Managers and accountants record savings and validate them. The company admin approves the baseline and verifies savings. Anyone who can see reports can view the page. Fleet owners do not see it.',
        purpose: [
          'Savings is a careful record of the money Viking has helped you keep: fuel saved through better mileage, false or inflated claims that were stopped, and goods that were recovered. Each saving is tied to one record in Viking, so nothing can be counted twice.',
          'A saving passes through three hands before it counts. It is Estimated when first counted, Validated when someone in the office has checked it, and Verified when the company admin confirms it. This makes the verified total a figure you can show to a partner or a bank.',
          'Mileage savings need a yardstick: your fleet’s mileage before you started using Viking. That figure is the baseline. Until a baseline is approved, mileage savings cannot be measured.',
        ],
        setup: {
          intro: 'Propose a baseline first, with "Propose a new baseline". These are its fields.',
          settings: [
            {
              name: 'Applies from',
              meaning: 'The date the baseline starts to apply. The form starts on the first day of the current month. A month is measured against the latest approved baseline that had started by the end of that month.',
            },
            {
              name: 'Fleet mileage (km per litre)',
              meaning:
                'Your fleet’s average before Viking: total kilometres driven divided by total litres bought. It can be up to 50. Use real figures from your books, for example the average of the last six months, because every mileage saving is measured against it.',
            },
            { name: 'Fuel spend a month (₹)', meaning: 'Optional. What you spent on fuel in a typical month before Viking. It is shown with the baseline for reference.' },
            { name: 'Trip expense claims a month (₹)', meaning: 'Optional. Typical monthly trip expense claims before Viking.' },
            { name: 'Goods lost or damaged a month (₹)', meaning: 'Optional. Typical monthly value of goods lost or damaged before Viking.' },
            { name: 'Where the figures come from', meaning: 'Optional. A short note, such as the books and months used, so the admin can check the figures before approving.' },
          ],
        },
        tasks: [
          {
            title: 'Propose and approve the baseline',
            steps: [
              'Open Reports → Savings.',
              'In the Baseline box click "Propose a new baseline".',
              'Enter "Applies from" and "Fleet mileage (km per litre)", and the optional figures if you have them.',
              'Click "Propose baseline". It shows as a proposed version, "Awaiting the company admin".',
              'The company admin opens the same page and clicks "Approve", or "Withdraw" to turn it down.',
            ],
            note: 'An approved baseline cannot be changed. To use different figures, propose a new version; once approved it replaces the old one from its start date.',
          },
          {
            title: 'Count a saving Viking has found',
            steps: [
              'Choose the period. The page starts on this financial year.',
              'Look at "Found in your records".',
              'Read "How it is worked out" for each line.',
              'Click "Count it" on the ones you accept.',
            ],
            note: 'The saving moves to "Counted savings" with the status Estimated.',
          },
          {
            title: 'Validate and verify a saving',
            steps: [
              'Under "Counted savings" find a saving marked Estimated.',
              'Check it against its record, then click "Validate".',
              'The company admin then opens the page and clicks "Verify" on the validated saving.',
            ],
            note: 'The person who verifies must be different from the person who validated.',
          },
          {
            title: 'Reject a saving',
            steps: [
              'Under "Counted savings" click "Reject" on an Estimated or Validated saving.',
              'Enter the reason in "Why it is not a saving".',
              'Click "Reject saving".',
            ],
            note: 'A rejected saving stays on record and its source cannot be counted again.',
          },
          {
            title: 'Record a saving Viking cannot see',
            steps: [
              'Click "Record another saving".',
              'Enter the "Amount (₹)" and the Date.',
              'Explain the sum in "How it is worked out", for example a better diesel rate agreed with a pump and the litres bought.',
              'Click "Record saving".',
            ],
            note: 'It is listed as "Other" and goes through the same validation and verification.',
          },
        ],
        goodToKnow: [
          'Viking looks for four kinds of saving in your records. "Fuel claim stopped" is a fuel claim that was rejected. "Expense claim stopped" is a trip expense claim that was rejected. "Goods recovered" is a goods discrepancy that was resolved and had a value. "Better mileage" is a truck that ran further on its fuel in a month than the baseline would allow.',
          'Better mileage is measured for each truck for each completed month, from approved fills. The distance is the odometer difference between the first and last full-tank fills of the month, and the fuel is the litres filled after the first of them. The litres the baseline mileage would have needed for that distance, less the litres actually used, are the litres saved. They are valued at the average price paid per litre. If the truck did worse than the baseline, no saving is shown; it is never negative.',
          'A month can be measured only if there is an approved baseline for it and the truck has at least two full-tank fills with odometer readings. The current month is measured after it ends.',
          'If some months in the period have no approved baseline, a note says their mileage savings cannot be measured.',
          'A saving cannot be more than the amount on the record it comes from.',
          'One record backs one saving. Once a rejected claim, a recovered discrepancy or a truck’s month has been counted, it does not appear under "Found in your records" again.',
          'A saving can only move forward: Estimated to Validated to Verified. It can be rejected while Estimated or Validated, and a reason of at least 3 characters is required. A verified saving cannot be rejected.',
          'The four totals at the top are for the chosen period: Verified; Validated, awaiting verification; Estimated, to check; and Rejected. The line below splits verified and pending amounts by kind of saving.',
          'Proposed baselines and validated savings waiting for the company admin appear in their Inbox under "Savings to verify".',
        ],
      },
      {
        id: 'roi',
        title: 'ROI',
        where: 'Reports → ROI',
        path: '/roi',
        images: [{ file: 'roi.webp', caption: 'The return on investment calculator with your figures, the assumptions and the result for three cases.' }],
        who: 'The company admin, managers and accountants can use the calculator and save scenarios. Anyone else who can see reports can open saved scenarios but not save or delete them. Fleet owners do not see it.',
        purpose: [
          'The page titled "Return on investment" is a calculator. It sets what Viking and its GPS trackers cost you against what they can save, and shows the answer for three cases: Cautious, Expected and Strong.',
          'Use it before a spending decision, such as fitting trackers to more trucks, or to review after some months whether the system is paying for itself. The box at the top shows your own last three complete months and the savings verified so far, so you can compare the assumptions with what has really happened.',
          'A set of figures can be saved as a scenario, loaded again later, and printed or saved as a PDF.',
        ],
        setup: {
          intro: 'Enter your figures on the left and adjust the assumptions on the right. Every field can be changed and the result updates as you type.',
          settings: [
            { name: 'Trucks', meaning: 'The number of trucks covered. At least 1.' },
            { name: 'Over (months)', meaning: 'The period the result is worked out over, from 3 to 60 months. It starts at 24.' },
            { name: 'One-time cost (₹)', meaning: 'Money spent once at the start: trackers, fitting and training.' },
            { name: 'Monthly cost per truck (₹)', meaning: 'What each truck costs every month: Viking, GPS and SIM.' },
            { name: 'Other monthly cost (₹)', meaning: 'Any monthly cost that does not depend on the number of trucks.' },
            { name: 'Fuel spend a month (₹)', meaning: 'What you spend on fuel in a month. The fuel saving is a percentage of this.' },
            { name: 'Trip expense claims a month (₹)', meaning: 'What is claimed for trip expenses in a month. The saving on claims is a percentage of this.' },
            { name: 'Goods lost or damaged a month (₹)', meaning: 'The monthly value of goods lost or damaged. The saving on losses is a percentage of this.' },
            { name: 'Freight billed a month (₹)', meaning: 'Your monthly freight. The saving from billing that is no longer missed is a percentage of this.' },
            {
              name: 'Assumptions, % of each figure',
              meaning:
                'For each case, the percentage of each figure you expect to save, from 0 to 100. The starting values are: Fuel saved 3, 6 and 10; Claims stopped 15, 30 and 50; Goods losses avoided 20, 40 and 60; Freight no longer missed in billing 0.5, 1 and 2, for Cautious, Expected and Strong in that order. They are assumptions, not promises. When unsure, rely on the Cautious column.',
            },
          ],
        },
        tasks: [
          {
            title: 'Work out the return from your own figures',
            steps: [
              'Open Reports → ROI.',
              'Click "Use our figures". The number of trucks, fuel spend, expense claims, goods lost and freight are filled in from your last three complete months.',
              'Enter the "One-time cost (₹)", "Monthly cost per truck (₹)" and "Other monthly cost (₹)".',
              'Set "Over (months)".',
              'Change any percentage under "Assumptions, % of each figure" that you think is too high or too low.',
              'Read the Result table for the three cases.',
            ],
          },
          {
            title: 'Save a scenario',
            steps: ['Enter a name in "Scenario name", for example "Board review, March".', 'Click "Save as new scenario".'],
            note: 'The scenario appears under "Saved scenarios" with its number of trucks and months.',
          },
          {
            title: 'Open, change or delete a saved scenario',
            steps: [
              'Under "Saved scenarios" click "Load" on the scenario.',
              'Change the figures or assumptions.',
              'Click "Save changes" to update it, or "Save as new scenario" to keep both.',
              'Click "Delete" beside a scenario to remove it.',
            ],
          },
          {
            title: 'Print the result or save it as a PDF',
            steps: ['Set up the figures or load a scenario.', 'Click "Print or save as PDF".', 'Choose your printer, or choose to save as a PDF, in the print window.'],
            note: 'Buttons and the list of saved scenarios are left off the printed page.',
          },
        ],
        goodToKnow: [
          '"Saved a month" is the fuel spend, expense claims, goods lost and freight, each multiplied by its percentage for that case, added together.',
          '"Cost a month" is the number of trucks multiplied by the monthly cost per truck, plus the other monthly cost. It is the same in all three cases.',
          '"Net a month" is what is saved a month less what it costs a month.',
          '"Net over" the chosen months is the monthly saving for that many months, less the monthly cost for that many months and the one-time cost.',
          '"Pays back in" is the one-time cost divided by the net a month, in months. It shows "Straight away" when there is no one-time cost and the monthly net is not negative, and "Does not pay back" when the saving each month does not cover the cost each month.',
          '"Return" is the net over the period as a percentage of everything spent over the period.',
          'The figures filled in by "Use our figures" are monthly averages of the last three complete months: approved fuel, approved trip expenses, the value of goods discrepancies that are still open, being investigated or written off, and the freight of delivered trips. The number of trucks leaves out inactive ones.',
          'The box at the top also shows your verified savings a month and those still being checked, taken from the Savings page for the same three months.',
          'If the number of trucks is below 1 or the period is outside 3 to 60 months, the result is replaced by a message asking you to check the figures.',
          'If someone else changed a scenario while you had it open, saving is refused and you are asked to reload it.',
        ],
      },
    ],
  },
];

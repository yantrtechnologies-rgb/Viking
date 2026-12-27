import type { GuideSection } from './types.js';

export const tripSections: GuideSection[] = [
  {
    id: 'trips',
    title: 'Trips',
    intro:
      'A trip is one job for a truck: where it loads, where it delivers, what it carries and what the customer pays. This part covers booking a trip, running it stage by stage, recording the goods and the proof of delivery, and handling anything that arrives short or damaged.',
    topics: [
      {
        id: 'booking-and-running-a-trip',
        title: 'Booking and running a trip',
        where: 'Trips → Trips',
        path: '/trips',
        images: [
          { file: 'trips.webp', caption: 'The Trips page, listing each trip with its customer, truck, planned start, freight and stage.' },
          { file: 'trip-detail.webp', caption: 'One trip opened, with its route, goods, history and the truck and crew at the side.' },
          { file: 'trip-on-road.webp', caption: 'A trip that is on the road, with the button for its next stage at the top.' },
        ],
        who: 'Office staff who may create trips book, assign and cancel them. Drivers and helpers see only the trips they are assigned to and record the stages from reaching the pickup to finishing unloading. Fleet owners see the trips run on their own trucks.',
        purpose: [
          'The Trips page is where every job starts and where you follow it to the end. You book a trip with its pickup and delivery points, give it a truck, a driver and, if you wish, a helper, and then the trip moves through its stages until the delivery is proved and it can be invoiced.',
          'A trip can have several pickups and several deliveries, and places the truck only passes through. Each trip gets its own number, such as TRP-2612-0007, where the middle part is the year and month and the last part counts from 1 again every month.',
          'Opening a trip shows everything about it in one place: the route, the goods and delivery records, costs, detention, the link shared with the customer, and a history of every stage with its date and time.',
        ],
        setup: {
          intro: 'These are the fields on the Book a trip form and the Assign form.',
          settings: [
            {
              name: 'Trip type',
              meaning:
                'What kind of run this is: "Delivery for a customer", "Return load" or "Empty movement". Choose "Delivery for a customer" for ordinary paid work. Only this type takes its freight from a rate card automatically. "Empty movement" is for moving a truck without goods and does not need a customer.',
            },
            {
              name: 'Customer',
              meaning: 'Who the trip is for. Required for every type except "Empty movement". Only active customers are listed, so add the customer under Customers first.',
            },
            {
              name: 'Goods',
              meaning: 'A short description of the load in your own words, for example "iron ore, 18 tonnes". Up to 500 characters. Optional. The detailed list of goods is added later on the trip itself.',
            },
            {
              name: 'Freight (₹)',
              meaning:
                'What the customer pays for the trip. Leave it empty to use the price from the customer\'s rate card: once you have chosen the customer, a pickup and a delivery, the form tells you the amount and the card it comes from. If the lane is charged by weight, the form says so and the trip is priced later, once the goods are recorded. Type an amount to override the rate card.',
            },
            {
              name: 'Planned start',
              meaning: 'The date and time the truck should set off. Optional, but a trip without it does not appear on the Calendar view, so it is worth filling in.',
            },
            {
              name: 'Route',
              meaning:
                'The stops in the order the truck visits them. Each stop has a type ("Pickup", "Delivery" or "Via"), a place name of 2 to 160 characters and an optional address. A trip needs at least one pickup and one delivery, and can have up to 30 stops. Use "Add stop" for extra pickups or deliveries, and "Via" for a place the truck passes through without loading or unloading. Use the same place names as on your rate cards so the price is found.',
            },
            {
              name: 'Truck',
              meaning: 'On the Assign form. Only trucks that are available are listed. A truck whose insurance, fitness, PUC or permit has expired cannot be dispatched.',
            },
            {
              name: 'Driver',
              meaning: 'On the Assign form. Lists active people who have the Driver role. If nobody is listed, invite your drivers under People first. A driver is required.',
            },
            {
              name: 'Helper',
              meaning: 'On the Assign form. Optional: leave it as "No helper", or choose someone with the Helper role. The helper must be a different person from the driver.',
            },
          ],
        },
        tasks: [
          {
            title: 'Book a trip',
            steps: [
              'Open Trips and click "Book a trip".',
              'Choose the "Trip type" and the "Customer".',
              'Describe the load under "Goods".',
              'Enter the "Freight (₹)", or leave it empty to use the rate card price shown under the field.',
              'Set the "Planned start".',
              'Under "Route", choose the type of each stop and type its place name. Add the address if you have it.',
              'Click "Add stop" for each further pickup, delivery or place on the way.',
              'Click "Book trip".',
            ],
            note: 'The trip opens straight away at the stage Booked, ready for a truck and driver.',
          },
          {
            title: 'Assign a truck, driver and helper',
            steps: [
              'Open the trip from the Trips page.',
              'Click "Assign truck and driver".',
              'Choose the "Truck".',
              'Choose the "Driver".',
              'Choose a "Helper" if one is going.',
              'Click "Assign".',
            ],
            note: 'The trip moves to Assigned and the truck is marked as assigned, so it cannot be given to another trip. The trip now appears in the driver\'s and helper\'s own list.',
          },
          {
            title: 'Change the truck or crew',
            steps: [
              'Open the trip while it is still Booked or Assigned.',
              'Click "Change truck or crew".',
              'Choose the new truck, driver or helper.',
              'Click "Assign".',
            ],
            note: 'If you change the truck, the earlier truck becomes available again. Once the truck has reached the pickup, the truck and crew can no longer be changed.',
          },
          {
            title: 'Move a trip to its next stage',
            steps: [
              'Open the trip.',
              'Click the button for the next stage at the top, for example "Mark truck arrived", "Mark loading", "Mark loaded", "Mark in transit", "Mark arrived", "Mark unloading" or "Mark unloaded".',
              'Check the new stage beside the trip number and in the History list at the bottom.',
            ],
            note: 'Only the next stage in order is offered. The driver or helper on the trip can record these same stages from their own sign-in.',
          },
          {
            title: 'Cancel a trip',
            steps: [
              'Open the trip. It must be at Booked, Assigned or Truck arrived.',
              'Click "Cancel trip".',
              'Confirm when asked.',
            ],
            note: 'The truck is released and becomes available. A cancelled trip cannot be reopened, and a trip cannot be cancelled once loading has started.',
          },
          {
            title: 'Find trips at a particular stage',
            steps: [
              'Open Trips and stay on the "List" view.',
              'Under "Show", choose the stage you want, or "All stages".',
              'Click a trip number to open it.',
            ],
          },
        ],
        goodToKnow: [
          'A trip moves through these stages in order: Booked, Assigned, Truck arrived, Loading, Loaded, In transit, Arrived, Unloading, Unloaded, Pod verified, Invoiced, Paid and Closed. Cancelled sits outside this order.',
          'Invoiced and Paid are never set by hand. They are set when the trip is invoiced and when the invoice is paid.',
          'A trip cannot move past Booked until it has a truck. Use "Assign truck and driver" to do this.',
          'A driver or helper cannot be assigned while they are on another trip that is under way. Viking names the trip they are on.',
          'The truck\'s own status follows the trip: it shows as loading, in transit or unloading as the trip moves, and becomes available again when the trip is marked unloaded or is cancelled.',
          'The time the trip is marked In transit is kept as its departure and shown as "Departed" on the trip.',
          'A stage recorded on a phone without signal keeps the time it really happened when it is sent later, as long as that is not in the future and not more than a week old.',
          'If two people change the same trip at once, the second is asked to reload and try again, so nobody\'s change is silently lost.',
          'The list shows the 300 most recent trips.',
        ],
      },
      {
        id: 'trip-list-board-and-calendar',
        title: 'List, Board and Calendar views',
        where: 'Trips → Trips',
        path: '/trips',
        images: [
          { file: 'trips-board.webp', caption: 'The Board view, with trips as cards in columns from needing a truck to ready to invoice.' },
          { file: 'trips-calendar.webp', caption: 'The Calendar view, showing one week of trips under the day of their planned start.' },
        ],
        who: 'Office staff who can see all trips. Drivers, helpers and fleet owners see the list only.',
        purpose: [
          'The same trips can be shown three ways. "List" is a table you can filter by stage, and is best for looking up a particular trip. "Board" groups trips by where they are in the day\'s work, so you can see at a glance what needs a truck, what is loading and what is waiting to be invoiced. "Calendar" lays trips out by the day they are planned to start, so you can plan trucks for the week.',
          'On the Board and the Calendar each trip is a card showing its number, the truck, the customer, the route, the planned start and the freight. Clicking a card opens the trip.',
        ],
        setup: {
          intro: 'There is nothing to configure. These are the choices on the page.',
          settings: [
            { name: 'List, Board, Calendar', meaning: 'The three buttons above the trips switch between the views. The page opens on "List".' },
            { name: 'Show', meaning: 'Only on the List view. Filters the table to one stage, or "All stages". The Board and the Calendar always show every stage they cover.' },
            {
              name: 'Board columns',
              meaning:
                'Six fixed columns: "Needs a truck" (Booked), "Truck assigned" (Assigned and Truck arrived), "Loading" (Loading and Loaded), "On the road" (In transit), "Unloading" (Arrived, Unloading and Unloaded) and "To invoice" (Pod verified). Each heading shows how many trips are in it.',
            },
            { name: 'Earlier week, This week, Later week', meaning: 'On the Calendar, these move the week shown. A week runs from Monday to Sunday and today is highlighted.' },
          ],
        },
        tasks: [
          {
            title: 'See what needs attention today',
            steps: [
              'Open Trips and click "Board".',
              'Look at "Needs a truck" for bookings with nothing assigned.',
              'Look at "To invoice" for trips whose delivery proof has been checked.',
              'Click any card to open that trip and act on it.',
            ],
          },
          {
            title: 'Plan the week',
            steps: [
              'Open Trips and click "Calendar".',
              'Use "Later week" or "Earlier week" to move to the week you are planning.',
              'Read each day\'s column: trips are in order of their planned start time, with a count beside the day.',
              'Check the line under the calendar for booked trips that have no planned start, and open them to set one.',
            ],
          },
        ],
        goodToKnow: [
          'Within each Board column the trips are in order of planned start, earliest first, with trips that have no start time last.',
          'The Board does not show trips that are Invoiced, Paid, Closed or Cancelled. Use the List view with the "Show" filter to find those.',
          'The Calendar places each trip by its planned start in India time and leaves out cancelled trips.',
          'A booked trip with no planned start cannot be placed on the Calendar. Up to eight of them are named in a line below it, with links.',
          'Trips cannot be dragged between columns or days. To change a stage, open the trip and use its stage button.',
        ],
      },
      {
        id: 'goods-loading-delivery-and-proof-of-delivery',
        title: 'Goods, loading, delivery and proof of delivery',
        where: 'Trips → Trips, then open a trip and go to "Goods and delivery"',
        path: '/trips',
        who: 'Office staff who may create trips add the goods. Loading and delivery are recorded by people who may record goods: office staff, or the driver and helper on that trip. Verifying or disputing a proof of delivery is for people who may verify deliveries, usually a manager.',
        purpose: [
          'The "Goods and delivery" section of a trip records what the truck is meant to carry, what actually went on at each pickup, and what the receiver accepted at each delivery. Because all three are written down, Viking can compare them and tell you straight away if something is short, extra, damaged or refused.',
          'Every delivery record becomes a proof of delivery that waits for a manager to check it. When every delivery on the trip is verified and nothing is in dispute, the trip moves to Pod verified by itself and is ready to invoice.',
          'It works for trips with several stops: goods can be tied to a particular pickup and a particular delivery, loaded at more than one place and dropped in parts at more than one place.',
        ],
        setup: {
          intro: 'These are the fields on the "Add goods", "Record loading" and "Record delivery" forms.',
          settings: [
            { name: 'Description', meaning: 'On "Add goods". What the item is, 2 to 200 characters, for example "Cement bags".' },
            { name: 'Quantity', meaning: 'On "Add goods". How much is booked, in the unit beside it. Must be more than zero. Decimals are allowed.' },
            { name: 'Unit', meaning: 'On "Add goods". The unit the quantity is counted in, up to 12 characters, such as NOS, TONNE, KG, BAG, BOX or LITRE. It starts as NOS (numbers).' },
            { name: 'HSN', meaning: 'On "Add goods". The HSN code of the goods, 4 to 8 digits. Optional.' },
            {
              name: 'Picked up at',
              meaning: 'On "Add goods". The stop where this item is loaded. Leave as "Any pickup" if it can be loaded anywhere. When the trip has only one pickup it is filled in for you.',
            },
            {
              name: 'Delivered at',
              meaning:
                'On "Add goods". The stop where this item is delivered. Leave as "Any drop" if it is split across drops. Choosing a stop matters: a shortage on that item is then raised as soon as its own delivery is recorded, instead of at the end of the trip.',
            },
            { name: 'Total weight (tonnes)', meaning: 'On "Add goods". The weight of the whole quantity, in tonnes, for example 22.5. Optional, but needed when the customer\'s rate is per tonne: the trip is priced on the total weight of all its goods.' },
            { name: 'Declared value (₹)', meaning: 'On "Add goods". The value of the whole quantity. Optional. It is used to estimate the value of any shortage or damage.' },
            { name: 'Fragile', meaning: 'On "Add goods". Tick it to mark the item as fragile in the goods list.' },
            {
              name: 'Good, Damaged, Refused',
              meaning:
                'On the loading and delivery forms, for each item. "Good" is the quantity in sound condition, "Damaged" the quantity that is damaged, and "Refused" (delivery only) the quantity the receiver would not take. The form starts with everything still to load, or everything on the truck, entered as good.',
            },
            { name: 'Condition notes (optional)', meaning: 'On the loading and delivery forms, for each item. A few words on its condition, up to 500 characters.' },
            { name: 'Add photos', meaning: 'On the loading and delivery forms. Attach photos of the load or the delivery. Up to 10 can be added at a time and up to 30 on one record. On a phone it opens the camera.' },
            { name: 'The driver has checked and accepts these goods on the truck', meaning: 'On "Record loading". Must be ticked before the loading can be saved.' },
            { name: 'Received by', meaning: 'On "Record delivery". The name of the person who signed for the goods. Required.' },
          ],
        },
        tasks: [
          {
            title: 'Add the goods a trip carries',
            steps: [
              'Open the trip while it is Booked, Assigned or Truck arrived.',
              'In "Goods and delivery", click "Add goods".',
              'Enter the "Description", "Quantity" and "Unit".',
              'Choose "Picked up at" and "Delivered at" if the trip has more than one pickup or delivery.',
              'Enter the "Total weight (tonnes)" if the rate is per tonne, and the "Declared value (₹)". Tick "Fragile" if it applies.',
              'Click "Add another line" for each further item.',
              'Click "Save goods".',
            ],
            note: 'Goods can only be added before loading starts.',
          },
          {
            title: 'Record loading',
            steps: [
              'Open the trip once the truck has arrived at the pickup.',
              'Click "Record loading".',
              'If the trip has more than one pickup, choose the "Pickup stop".',
              'For each item, enter what actually went on the truck under "Good" and "Damaged". Untick an item that was not loaded here.',
              'Click "Add photos" and take photos of the load.',
              'Tick "The driver has checked and accepts these goods on the truck."',
              'Click "Save loading".',
            ],
            note: 'On a trip with several pickups, record a loading at each one. Loading can be recorded until unloading has finished.',
          },
          {
            title: 'Record a delivery',
            steps: [
              'Open the trip once it is In transit or later.',
              'Click "Record delivery".',
              'If the trip has more than one delivery, choose the "Delivery stop".',
              'For each item, enter what the receiver accepted under "Good", what was "Damaged" and what was "Refused".',
              'Click "Add photos" and take photos of the delivery or the signed papers.',
              'Enter the receiver\'s name under "Received by".',
              'Click "Save delivery".',
            ],
            note: 'You do not enter what is missing. Viking works it out from what was loaded and opens a case for it.',
          },
          {
            title: 'Verify or dispute a proof of delivery',
            steps: [
              'Open the trip and find the "Proof of delivery" line under the goods.',
              'Check the delivery record, its photos and any discrepancies listed above it.',
              'Click "Verify delivery" if the delivery is in order.',
              'Click "Dispute" if it is not.',
            ],
            note: 'A delivery cannot be verified while a discrepancy case on it is still open or being investigated. Settle the case under Discrepancies first.',
          },
        ],
        goodToKnow: [
          'A delivery can only be recorded for items that have a loading recorded first.',
          'Damaged and refused quantities open a case as soon as the delivery is saved. Excess is raised as soon as more has been handed over than was loaded.',
          'A shortage is raised when an item\'s deliveries are complete: at its own delivery stop if you chose one, otherwise when the trip is marked unloaded.',
          'A delivery saved without any problem shows "Waiting for verification". One that opened a case shows "Disputed" until the case is settled and the delivery is verified.',
          'The trip moves to Pod verified automatically when it is Unloaded, every delivery on it is verified and no case is open.',
          'Where an item has a declared value, the estimated value of a case is worked out in proportion to the quantity affected.',
          'Photos are made smaller on the device before they are sent, and the time and, where the device allows it, the place they were taken are kept with them.',
          'A loading or delivery sent twice because of a poor connection is saved only once.',
          'A verified proof of delivery cannot be changed back.',
        ],
      },
      {
        id: 'pricing-a-trip-and-detention',
        title: 'Pricing a trip from a rate card, and detention',
        where: 'Trips → Trips, then open a trip',
        path: '/trips',
        who: 'Office staff who may create trips price a trip. The Detention section is shown to people who can view invoices, and waiving it is for people who may prepare invoices. Fleet owners and crew do not see how the freight was worked out.',
        purpose: [
          'Instead of typing the freight on every trip, you can let Viking take it from your rate cards. It looks for a lane from the trip\'s first pickup to its last delivery, on a card that is in force on the trip\'s date, and works out the price from that lane. The working is shown on the trip, line by line, under "Freight from" with the name of the card.',
          'Detention is the charge to the customer when a truck is kept waiting at loading or unloading beyond the free time agreed on the rate card. Viking measures the waiting from the trip\'s own stage times and works out the charge, which is then added to the trip\'s invoice. You can waive it on a trip when the delay was not the customer\'s fault.',
        ],
        setup: {
          intro: 'Prices and detention terms are set on rate cards (see Rate cards). On the trip itself there are only these controls.',
          settings: [
            {
              name: 'Price from rate card',
              meaning:
                'A button at the side of the trip, shown for a trip that has a customer and has not yet been invoiced. It prices the trip using what is now known: the truck type of the assigned truck, the number of deliveries and the weight of the goods. Once a trip has been priced this way the button reads "Price again from rate card".',
            },
            {
              name: 'Waive detention',
              meaning: 'A button in the Detention section, shown when there is detention to charge. It asks for a "Reason" of at least 5 characters, which is kept in the trip\'s record.',
            },
            { name: 'Charge detention again', meaning: 'Replaces "Waive detention" once detention has been waived, and puts the charge back.' },
          ],
        },
        tasks: [
          {
            title: 'Let the rate card set the freight when booking',
            steps: [
              'Click "Book a trip" and choose "Delivery for a customer".',
              'Choose the customer and type the pickup and delivery places, spelt as on the rate card.',
              'Leave "Freight (₹)" empty and read the note under it, which gives the amount and the card it comes from.',
              'Click "Book trip".',
            ],
          },
          {
            title: 'Price or re-price a trip later',
            steps: [
              'Open the trip.',
              'Assign the truck first if the rate depends on the truck type.',
              'Click "Price from rate card" or "Price again from rate card" at the side.',
              'Check the new freight and the lines under "Freight from".',
            ],
            note: 'If no lane fits, or the lane needs something the trip does not have yet, a message says what is missing and the freight is left as it was.',
          },
          {
            title: 'Check the detention on a trip',
            steps: [
              'Open the trip and go to "Detention".',
              'Read the first line for the free hours, the charge per day and the rate card they come from.',
              'Read "Waited at loading" and "Waited at unloading" for the hours waited and the days charged at each.',
              'Read "To invoice" for the amount that will go on the invoice.',
            ],
          },
          {
            title: 'Waive detention on a trip',
            steps: [
              'Open the trip and go to "Detention".',
              'Click "Waive detention".',
              'Type the "Reason", for example "delay was our own".',
              'Click the "Waive" button showing the amount.',
            ],
            note: 'The detention will not go on this trip\'s invoice. You can click "Charge detention again" until the trip is invoiced.',
          },
        ],
        goodToKnow: [
          'A customer\'s own rate card is used before the standard card, and a lane for the trip\'s truck type is used before a lane for any truck. Between cards of the same kind, the one that came into force most recently is used.',
          'The trip is priced on the rates in force on its planned start date, or the date it was booked if it has no planned start.',
          'A trip can be priced from a rate card at any stage up to Pod verified. It cannot be re-priced once it is invoiced, or while it sits on a draft invoice: remove it from the invoice first.',
          'A lane charged per tonne needs the weight of the goods, which you enter as "Total weight (tonnes)" on "Add goods". A lane set for a particular truck type needs a truck to be assigned.',
          'Removing or changing a lane does not change trips already priced. They keep their freight until you price them again.',
          'Waiting at loading is counted from Truck arrived to Loaded, and waiting at unloading from Arrived to Unloaded. The free hours apply separately at each place.',
          'Beyond the free hours, each day or part of a day is charged at the full daily rate.',
          'The detention terms come from the rate card the trip was priced from. If the trip was priced by hand, they come from the customer\'s own card in force when the trip was booked, or else the standard card.',
          'If no rate card sets detention for the customer, the waiting is still shown but nothing is charged.',
          'Detention cannot be waived or restored after the trip is invoiced. Issue a credit note instead.',
        ],
      },
      {
        id: 'sharing-a-tracking-link',
        title: 'Sharing a tracking link with a customer',
        where: 'Trips → Trips, then open a trip and go to "Share with the customer"',
        path: '/trips',
        images: [{ file: 'tracking-link.webp', caption: 'The page a customer sees from a tracking link, with the stage of the consignment, the truck and its route.' }],
        who: 'Office staff who may create trips create and withdraw links. Anyone who can view trips can see which links exist and whether they have been opened. The customer needs no account.',
        purpose: [
          'A tracking link lets a customer follow one consignment without phoning your office and without signing in. You create it on the trip and send it by WhatsApp or any other way.',
          'The customer\'s page shows your company name, the consignment number, a plain headline such as "On the way", a progress bar, the truck number, the stops with the times they were reached, and the goods. While the goods are with the truck it also shows where the truck was last seen, on a map. It never shows the freight, your costs or the crew.',
        ],
        setup: {
          settings: [
            {
              name: 'Link works for',
              meaning: 'How long the link can be opened: 1, 3, 7, 14 or 30 days. It starts at 7 days. Choose a period that comfortably covers the journey; you can always create another link later.',
            },
          ],
        },
        tasks: [
          {
            title: 'Create a link and send it',
            steps: [
              'Open the trip and go to "Share with the customer".',
              'Choose how long the link should work under "Link works for".',
              'Click "Create tracking link".',
              'Click "Copy link" to paste it into a message, or "Send on WhatsApp" to open WhatsApp with the message ready.',
            ],
            note: 'For safety the link is shown only once. If you lose it, create another.',
          },
          {
            title: 'See whether the customer has opened it',
            steps: [
              'Open the trip and go to "Share with the customer".',
              'Find the link in the table by the date it was created.',
              'Read the "Opened" column for how many times it was opened and when it was last opened.',
            ],
          },
          {
            title: 'Withdraw a link',
            steps: ['Open the trip and go to "Share with the customer".', 'Click "Withdraw" beside the link.', 'Confirm when asked.'],
            note: 'Anyone who has the link can no longer open it. A withdrawn link cannot be brought back; create a new one instead.',
          },
        ],
        goodToKnow: [
          'Anyone who has the link can open it until it expires or is withdrawn, so send it only to the people who should follow the consignment.',
          'Each link in the table shows as "Working", "Expired" or "Withdrawn". A trip can have several links at once.',
          'The customer sees five steps: Truck assigned, Loading, On the way, At the delivery point and Delivered. Your finer office stages are not shown.',
          'The truck\'s position is shown only from loading until the delivery point is finished, and only if it was reported within the last 6 hours.',
          'The customer\'s page refreshes by itself every minute.',
          'A link cannot be created for a cancelled trip. If a trip is cancelled after a link was sent, the page says the consignment was cancelled.',
          'An expired or withdrawn link shows a message asking the customer to request a new one from the transporter.',
        ],
      },
      {
        id: 'regular-bookings',
        title: 'Regular bookings',
        where: 'Trips → Regular bookings',
        path: '/regular-bookings',
        images: [{ file: 'regular-bookings.webp', caption: 'The Regular bookings page, listing each repeating job with its customer, days, freight and next trip.' }],
        who: 'Office staff. People who can view trips can see the list; people who may create trips can add, change and book from it.',
        purpose: [
          'A regular booking is for a job that repeats on the same days every week, such as coal to the same plant every Monday and Thursday. You describe the job once, and Viking books the trip on each of those days, so you only have to give it a truck and a driver.',
          'Each trip it makes is an ordinary trip at the stage Booked, with the customer, goods, freight, places and planned start time copied from the regular booking. From there it is run like any other trip.',
        ],
        setup: {
          intro: 'These are the fields on the "Add a regular booking" form.',
          settings: [
            { name: 'Name', meaning: 'What you call this job, for example "Coal to NALCO". 2 to 80 characters.' },
            { name: 'Customer', meaning: 'Who the trips are for. Only active customers are listed.' },
            { name: 'Goods', meaning: 'Optional description of the load, up to 500 characters. It is copied to each trip.' },
            { name: 'Freight for each trip (₹)', meaning: 'The freight put on every trip made from this booking. Required. Regular bookings do not take their price from a rate card.' },
            {
              name: 'Places, in order',
              meaning:
                'The stops of the trip. For each one choose "Loading", "Unloading" or "Stop on the way" and type the place name. At least one loading and one unloading place are needed, and there can be up to 10 places. Use "Add a place" and "Remove" to change the list.',
            },
            { name: 'Days of the week', meaning: 'Tick the days a trip is needed. At least one day must be ticked. A new booking starts with Monday to Saturday ticked.' },
            { name: 'Time the truck should start', meaning: 'The planned start time of each trip, in India time. It starts at 06:00.' },
            { name: 'First day', meaning: 'The first date a trip may be booked. It starts as today.' },
            { name: 'Last day', meaning: 'The last date a trip may be booked. Leave empty to keep going with no end.' },
            { name: 'Keep booking these trips', meaning: 'Ticked means the booking is running. Untick it to pause the booking without losing its details; it then shows as "Switched off" in the list.' },
          ],
        },
        tasks: [
          {
            title: 'Add a regular booking',
            steps: [
              'Open Regular bookings and click "Add a regular booking".',
              'Enter the "Name" and choose the "Customer".',
              'Enter the "Freight for each trip (₹)".',
              'Under "Places, in order", set the loading and unloading places.',
              'Tick the "Days of the week".',
              'Set the "Time the truck should start", the "First day" and, if the job has an end, the "Last day".',
              'Click "Save regular booking".',
            ],
            note: 'The "Next trip" column shows the next date a trip will be booked.',
          },
          {
            title: 'Book an extra day, or a coming day early',
            steps: [
              'Open Regular bookings and click "Book a day" on the booking.',
              'Choose the "Day", from today to 14 days ahead.',
              'Click "Book the trip".',
              'Click "Open the trip" to assign a truck and driver.',
            ],
            note: 'Each day is booked once. If that day already has its trip, Viking tells you the trip number instead of making a second one.',
          },
          {
            title: 'Change or pause a regular booking',
            steps: [
              'Open Regular bookings and click "Change" on the booking.',
              'Change the freight, places, days, time or dates as needed.',
              'To pause it, untick "Keep booking these trips".',
              'Click "Save regular booking".',
            ],
            note: 'Changes apply to trips booked from now on. Trips already booked are not altered.',
          },
        ],
        goodToKnow: [
          'Viking books each day\'s trip on that day. It checks every quarter of an hour, so a booking added or switched on during the day still gets its trip for today.',
          'Trips are not booked days in advance by themselves. Use "Book a day" if you want a coming day\'s trip early to plan the truck.',
          'A trip made from a regular booking carries the note "Regular booking:" followed by the booking\'s name in its history.',
          'No trip is booked while the customer is inactive.',
          'The "Booked so far" column counts the trips made from the booking. "Next trip" shows "Finished" once the last day has passed.',
          'Regular bookings are always of the type "Delivery for a customer".',
        ],
      },
      {
        id: 'discrepancies',
        title: 'Discrepancies',
        where: 'Trips → Discrepancies',
        path: '/discrepancies',
        images: [{ file: 'discrepancies.webp', caption: 'The Goods discrepancies page, listing each case with its trip, goods, issue, quantity, estimated value and status.' }],
        who: 'People who may verify deliveries and settle goods discrepancies, usually managers.',
        purpose: [
          'A discrepancy case is opened automatically whenever a delivery does not match what was loaded. There are four kinds: Shortage (less arrived than was loaded), Excess (more was handed over than was loaded), Damage and Rejection (the receiver refused goods).',
          'This page is the list of those cases across all trips. For each one you write down what you find as you investigate, and finally record how it was settled. The delivery it belongs to cannot be verified, and so the trip cannot go on to invoicing, until its cases are closed.',
        ],
        setup: {
          intro: 'There is nothing to configure. These are the choices on the page and on a case.',
          settings: [
            { name: 'Show', meaning: 'Filters the list by status: "All cases", "Open", "Investigating", "Resolved" or "Written off". The page opens on "Open".' },
            { name: 'Note', meaning: 'On a case. What you found or did. At least 2 characters; required every time you add to a case.' },
            {
              name: 'Move to',
              meaning: 'On a case. Leave it as it is to only add a note, or choose "Investigating", "Resolved" or "Written off". Choose "Resolved" when the matter is settled, for example recovered or agreed with the customer, and "Written off" when the loss is accepted.',
            },
            { name: 'How it was settled', meaning: 'On a case. Appears when you choose "Resolved" or "Written off", and is required. It is shown at the top of the case afterwards as the resolution.' },
          ],
        },
        tasks: [
          {
            title: 'Review the open cases',
            steps: [
              'Open Discrepancies. The list shows open cases.',
              'Read the trip, goods, issue, quantity and estimated value of each.',
              'Click the trip number to open the trip and see its loading and delivery records.',
            ],
          },
          {
            title: 'Add a note to a case, or start investigating it',
            steps: [
              'Click the case\'s row to open it.',
              'Type what you have found under "Note".',
              'Under "Move to", choose "Investigating" if you are taking it up.',
              'Click "Add to case".',
            ],
          },
          {
            title: 'Close a case',
            steps: [
              'Click the case\'s row to open it.',
              'Type a closing "Note".',
              'Under "Move to", choose "Resolved" or "Written off".',
              'Fill in "How it was settled".',
              'Click "Add to case".',
              'Open the trip and click "Verify delivery" on its proof of delivery.',
            ],
            note: 'A closed case cannot be changed or reopened.',
          },
        ],
        goodToKnow: [
          'Cases cannot be created by hand. They open only from a delivery record, or when a trip is marked unloaded with goods unaccounted for.',
          'A case can also be opened from the trip: in "Goods and delivery", click its status in the Discrepancies table.',
          'The estimated value is shown only when the item has a declared value.',
          'Every note is kept in order with its date and time, and shows the status the case was moved to.',
          'A proof of delivery cannot be verified while any case on that delivery is Open or Investigating.',
          'The list shows the 300 most recent cases.',
        ],
      },
    ],
  },
  {
    id: 'customers',
    title: 'Customers',
    intro:
      'The companies you carry goods for, the prices you have agreed with them, and the quotations you give them. This part also covers the private page a customer can open to see their own consignments and dues.',
    topics: [
      {
        id: 'customer-list',
        title: 'Customers',
        where: 'Customers → Customers',
        path: '/customers',
        images: [{ file: 'customers.webp', caption: 'The Customers page, listing each customer with GSTIN, phone, payment terms and credit limit.' }],
        who: 'Office staff and accountants. People who can view customers see the list; people who may create and edit customers can add and change them.',
        purpose: [
          'Customers are the companies you carry goods for. A customer has to be on this list before you can book a trip, give a quotation, set up a rate card or raise an invoice for them.',
          'The details kept here feed the rest of Viking. The GSTIN and billing address go on invoices, the payment terms set each invoice\'s due date, and the credit limit is what quotations check before you take on more work.',
        ],
        setup: {
          intro: 'These are the fields on the "Add customer" form.',
          settings: [
            { name: 'Name', meaning: 'The customer\'s name as it should appear on trips and invoices. Required, 2 to 160 characters.' },
            { name: 'GSTIN', meaning: 'The customer\'s 15-character GST number, for example 21AAACO1234F1Z5. Optional, but it is checked for the correct pattern if entered. Leave it empty for an unregistered customer.' },
            { name: 'Billing address', meaning: 'The address for invoices. Optional, up to 500 characters.' },
            { name: 'Phone', meaning: 'A contact number. Optional.' },
            { name: 'Email', meaning: 'A contact email address. Optional, but must be a valid address if entered.' },
            {
              name: 'Payment terms (days)',
              meaning: 'How many days the customer has to pay an invoice, from 0 to 365. It starts at 30. An invoice\'s due date is its date plus this number of days. Use 0 for payment on the invoice date.',
            },
            {
              name: 'Credit limit (₹)',
              meaning: 'The most you are willing to have owed by this customer, counting unpaid invoices and work not yet invoiced. Optional. Leave it empty for no limit. Quotations warn you when a job would take the customer over it.',
            },
          ],
        },
        tasks: [
          {
            title: 'Add a customer',
            steps: [
              'Open Customers and click "Add customer".',
              'Enter the "Name".',
              'Enter the "GSTIN" and "Billing address" if you will invoice this customer with GST.',
              'Enter the "Phone" and "Email".',
              'Set the "Payment terms (days)" and, if you give this customer a limit, the "Credit limit (₹)".',
              'Click "Add customer".',
            ],
          },
          {
            title: 'Find a customer',
            steps: ['Open Customers.', 'Type part of the name in "Search by name".', 'Read the matching rows.'],
          },
          {
            title: 'Change a customer\'s details',
            steps: ['Open Customers and click "Edit" on the customer\'s row.', 'Change the fields you need.', 'Click "Save changes".'],
            note: 'A change to the payment terms applies to invoices prepared from then on.',
          },
        ],
        goodToKnow: [
          'The GSTIN is stored in capital letters whatever way you type it.',
          'The credit limit does not stop a booking. It produces a warning on quotations, and you can still go ahead.',
          'If two people edit the same customer at once, the second is asked to reload and try again.',
          'The list shows up to 200 customers in name order. Use the search to narrow it.',
          'There is no button on this page to delete a customer.',
        ],
      },
      {
        id: 'customer-page',
        title: 'Customer page',
        where: 'Customers → Customers, then "Customer page" on the customer\'s row',
        path: '/customers',
        images: [{ file: 'customer-page.webp', caption: 'The page a customer sees from their link, with consignments under way, invoices to pay and recent deliveries.' }],
        who: 'Office staff who may create and edit customers create and withdraw links. Anyone who can view customers can see which links exist. The customer needs no account.',
        purpose: [
          'The customer page is a private link you give to one customer. Opening it shows them all of their own consignments with you and what they owe, without an account and without calling your office.',
          'It has three parts: "Under way", with the stage, route, truck number and goods of each consignment in progress; "Invoices to pay", with each unpaid invoice, its date, due date and the amount still to pay; and what was delivered in the last 60 days. The top line sums up how many consignments are under way, how much is to pay and how much of that is past its due date.',
          'The freight for each trip, your costs, the crew and other customers are never shown.',
        ],
        setup: {
          settings: [
            {
              name: 'Link works for',
              meaning: 'How long the link can be opened: 7, 30, 60 or 90 days. It starts at 30 days. Choose a longer period for a customer who will keep the page bookmarked, and create a fresh link when it runs out.',
            },
          ],
        },
        tasks: [
          {
            title: 'Create a customer page link and send it',
            steps: [
              'Open Customers and click "Customer page" on the customer\'s row.',
              'Choose how long the link should work under "Link works for".',
              'Click "Create link".',
              'Click "Copy link" to paste it into a message, or "Send on WhatsApp" to open WhatsApp with the message ready.',
            ],
            note: 'For safety the link is shown only once. If you lose it, create another.',
          },
          {
            title: 'See whether the customer has opened it',
            steps: [
              'Open Customers and click "Customer page" on the customer\'s row.',
              'Find the link in the list by the date it was created.',
              'Read the line under it for how many times it was opened and when it was last opened.',
            ],
          },
          {
            title: 'Withdraw a link',
            steps: ['Open Customers and click "Customer page" on the customer\'s row.', 'Click "Withdraw" beside the link.', 'Confirm when asked.'],
            note: 'Use this when the person you sent it to has left the customer, or the link went to the wrong person. A withdrawn link cannot be brought back.',
          },
        ],
        goodToKnow: [
          'Anyone who has the link can open it, so send it only to the person at the customer who should see their invoices.',
          'Each link shows as "Working", "Expired" or "Withdrawn". A customer can have several links at once, for example one for each person.',
          'Only issued invoices with something still to pay are listed. An invoice past its due date is marked as overdue.',
          'Each list on the page shows at most 50 consignments.',
          'Cancelled trips are not shown.',
          'The page refreshes by itself every 5 minutes.',
          'A link cannot be created for an inactive customer.',
          'This is different from a tracking link: a tracking link covers one trip and shows the truck on a map, while the customer page covers all of the customer\'s trips and their dues.',
        ],
      },
      {
        id: 'quotations',
        title: 'Quotations',
        where: 'Customers → Quotations',
        path: '/quotations',
        images: [{ file: 'quotations.webp', caption: 'The Quotations page, with tabs for quotations that are waiting, accepted, booked and declined.' }],
        who: 'Office staff who may prepare quotations. Turning an accepted quotation into a trip also needs someone who may create trips. People who can only view quotations see the list and each customer\'s credit position.',
        purpose: [
          'A quotation is a price you offer a customer for a job before it is booked. You record the job and the price, note the customer\'s answer, and when they say yes you turn the quotation into a trip at exactly the quoted price.',
          'The price can come from the customer\'s rate card or be typed by hand. While you prepare the quotation Viking shows the customer\'s credit position: their credit limit, their unpaid invoices and the work not yet invoiced, and warns you if this job would take them over the limit.',
          'Declined quotations are kept with the reason, so you can look back at why work was lost.',
        ],
        setup: {
          intro: 'These are the fields on the "New quotation" form.',
          settings: [
            { name: 'Customer', meaning: 'Who the quotation is for. Only active customers are listed. Their credit position appears under the field as soon as you choose.' },
            { name: 'From and To', meaning: 'The pickup place and the delivery place, 2 to 120 characters each. Spell them as on your rate cards if the price is to come from one.' },
            { name: 'Goods', meaning: 'A short description of the load, for example "20 tonnes of cement bags". Optional.' },
            { name: 'Truck type', meaning: 'The kind of truck the job needs. Optional. Fill it in if your rate card has a separate rate for that truck type.' },
            { name: 'Weight (kg)', meaning: 'The weight of the goods in kilograms. Optional, but needed if the rate card charges the lane per tonne.' },
            {
              name: 'Price (₹)',
              meaning: 'The price you are offering. Leave it empty to take it from the customer\'s rate card. If no rate fits, or the rate needs the weight, you are asked to add what is missing or to type the price.',
            },
            { name: 'Valid until', meaning: 'The last day the offer stands. It starts at 7 days from today and cannot be in the past.' },
            { name: 'Notes for your team', meaning: 'Anything your colleagues should know. Optional, and shown when the quotation is opened. It is not shown to the customer.' },
          ],
        },
        tasks: [
          {
            title: 'Prepare a quotation',
            steps: [
              'Open Quotations and click "New quotation".',
              'Choose the "Customer" and read the credit position shown under it.',
              'Enter "From" and "To".',
              'Enter the "Goods", "Truck type" and "Weight (kg)" as far as you know them.',
              'Enter the "Price (₹)", or leave it empty to use the rate card.',
              'Set "Valid until".',
              'Click "Save quotation".',
            ],
            note: 'The quotation gets a number such as QTN-2612-0003 and appears under "Waiting" as "Not sent yet".',
          },
          {
            title: 'Record that you have sent it',
            steps: ['Open Quotations and click "Open" on the quotation.', 'Click "Mark as sent".'],
            note: 'Viking does not send the quotation to the customer for you. This only records that you have given them the price, and the status becomes "Sent, waiting for an answer".',
          },
          {
            title: 'Record the customer\'s answer',
            steps: [
              'Open Quotations and click "Open" on the quotation.',
              'If they said yes, click "Customer accepted".',
              'If they said no, click "Customer declined", type why under "Why did the customer say no?" and click "Mark as declined".',
            ],
            note: 'An accepted quotation moves to the "Accepted" tab and a declined one to the "Declined" tab with its reason.',
          },
          {
            title: 'Turn an accepted quotation into a trip',
            steps: [
              'Open Quotations, go to the "Accepted" tab and click "Open" on the quotation.',
              'Click "Make the trip".',
              'Read the summary and any credit warning.',
              'Set the "Planned start (optional)".',
              'Click "Book the trip".',
              'Open the trip from the "Booked" tab and assign the truck and driver.',
            ],
            note: 'The trip is booked from the quotation\'s From place to its To place at the quoted price. A quotation can become only one trip.',
          },
          {
            title: 'Change the price or extend the date',
            steps: [
              'Open Quotations and click "Open" on a quotation that is still waiting.',
              'Click "Change price or date".',
              'Change the "Price (₹)" or "Valid until".',
              'Click "Save changes".',
            ],
          },
        ],
        goodToKnow: [
          'A quotation moves through these statuses: "Not sent yet", "Sent, waiting for an answer", "Accepted, to be booked", then "Booked as a trip". "Declined" can be recorded at any point before it is booked.',
          'A quotation past its "Valid until" date is marked "(ran out)". It cannot be sent or accepted until you extend the date with "Change price or date".',
          'Only a quotation that is still waiting can be changed. Once it is accepted, declined or booked, the price and date are fixed.',
          'A price taken from the rate card is marked "(from the rate card)". Typing a different price replaces the rate card price.',
          'The credit limit never blocks a quotation or the booking. The warning tells you how far over the limit the customer would be, and you can still book it.',
          'The credit position counts unpaid issued invoices, plus the freight of trips booked or delivered but not yet invoiced.',
          'The trip made from a quotation is of the type "Delivery for a customer" with one pickup and one delivery, and its history notes the quotation number.',
          'Quotation numbers count from 1 again every month.',
        ],
      },
      {
        id: 'rate-cards',
        title: 'Rate cards',
        where: 'Customers → Rate cards',
        path: '/rates',
        images: [
          { file: 'rate-cards.webp', caption: 'The Rate cards page, listing each card with who it is for, its dates, number of lanes and whether it is in force.' },
          { file: 'rate-card.webp', caption: 'One rate card opened, with its lanes: from, to, truck type, rate, minimum and charge for each extra drop.' },
        ],
        who: 'Office staff and accountants. People who can view rate cards see them; people who may create and change rate cards can edit them.',
        purpose: [
          'A rate card holds the freight you have agreed, lane by lane. A lane is a route with its price, for example Paradip to Raipur at ₹1,850 a tonne. New trips and quotations take their price from these cards, so the office does not have to remember or type each rate.',
          'There are two kinds of card. A standard card is for all customers. A customer\'s own card holds the contract rates agreed with that one customer. When a trip is priced, the customer\'s own card is used if it has the lane, and the standard card otherwise.',
          'A rate card also carries the detention terms: how many hours a truck may wait free at loading and at unloading, and the charge for each day beyond that.',
        ],
        setup: {
          intro: 'A card has its own details, then a list of lanes. These are the fields on the "New rate card" and "Add lane" forms.',
          settings: [
            {
              name: 'For',
              meaning: 'On the card. "All customers (standard rates)" makes a standard card; choosing a customer makes that customer\'s own card. This is chosen when the card is created and cannot be changed afterwards.',
            },
            { name: 'Name', meaning: 'On the card. What you call it, for example "Standard rates 2026–27". 2 to 120 characters.' },
            { name: 'Valid from', meaning: 'On the card. The first date the card prices trips. It starts as today.' },
            { name: 'Valid until', meaning: 'On the card. The last date the card prices trips. Leave empty for no end date.' },
            { name: 'Notes', meaning: 'On the card. Optional remarks, shown under the card\'s name.' },
            {
              name: 'Free hours',
              meaning: 'On the card, under Detention. The waiting time allowed without charge at loading, and again at unloading. A whole number from 0 to 720. A common choice is 24. Leave both detention fields empty for no detention.',
            },
            { name: 'Charge per day (₹)', meaning: 'On the card, under Detention. What is charged for each day or part of a day beyond the free hours. Enter both this and the free hours, or neither.' },
            { name: 'From and To', meaning: 'On a lane. The pickup place and the delivery place, 2 to 120 characters each. They must be different places. Use the same names as on your trips.' },
            {
              name: 'Truck type',
              meaning: 'On a lane. Leave empty for any truck. Fill it in to give a separate rate for one kind of truck; it must match the vehicle type on the truck, for example "14 Wheeler".',
            },
            {
              name: 'Charged',
              meaning:
                'On a lane. How the price is worked out: "Per trip" is a fixed amount for the trip, "Per tonne of goods" multiplies the rate by the weight of the goods, and "Per kilometre" multiplies the rate by the agreed distance. Choose "Per trip" when unsure.',
            },
            { name: 'Rate (₹)', meaning: 'On a lane. The amount per trip, per tonne or per kilometre. Must be more than zero.' },
            { name: 'Agreed distance (km)', meaning: 'On a lane. Appears only for "Per kilometre" and is required then. The distance you and the customer have agreed for the lane.' },
            { name: 'Minimum charge (₹)', meaning: 'On a lane. Optional. If the worked-out price is lower than this, the price is raised to it.' },
            { name: 'Each extra delivery (₹)', meaning: 'On a lane. Optional. Added for every delivery stop on the trip beyond the first.' },
          ],
        },
        tasks: [
          {
            title: 'Create a rate card',
            steps: [
              'Open Rate cards and click "New rate card".',
              'Under "For", leave "All customers (standard rates)" or choose a customer.',
              'Enter the "Name".',
              'Set "Valid from" and, if the rates end on a known date, "Valid until".',
              'Under "Detention", enter the "Free hours" and "Charge per day (₹)" if detention applies.',
              'Click "Create card".',
            ],
            note: 'The new card opens, ready for its lanes. Start with a standard card for all customers, then add cards for customers who have contract rates.',
          },
          {
            title: 'Add a lane',
            steps: [
              'Open the rate card and click "Add lane".',
              'Enter "From" and "To".',
              'Enter the "Truck type", or leave it empty for any truck.',
              'Choose how it is "Charged" and enter the "Rate (₹)".',
              'For a per kilometre rate, enter the "Agreed distance (km)".',
              'Enter the "Minimum charge (₹)" and "Each extra delivery (₹)" if they apply.',
              'Click "Save lane".',
            ],
          },
          {
            title: 'Import many lanes from a spreadsheet',
            steps: [
              'Open the rate card and click "Import lanes".',
              'Click "Download a sample sheet" to see the column names: From, To, Truck type, Charged, Rate, Minimum charge, Distance (km), Extra delivery charge.',
              'Save your rate sheet as CSV and choose it under "Rate sheet file (CSV)", or copy the cells and paste them into the box.',
              'Read the list of lanes that will be imported. Each line is marked as a new lane or shows the price it replaces.',
              'Correct any row shown with a problem and load the sheet again.',
              'Click the "Import" button showing the number of lanes.',
            ],
            note: 'Nothing is saved until every row reads cleanly. Lanes already on the card get the new price; lanes not in the sheet are left as they are.',
          },
          {
            title: 'Change or remove a lane',
            steps: [
              'Open the rate card.',
              'Click the pencil at the end of the lane\'s row to change it, then click "Save lane".',
              'Click the bin at the end of the row to remove it, and confirm.',
            ],
            note: 'Trips already priced keep their freight.',
          },
          {
            title: 'Change a card\'s dates or detention terms',
            steps: [
              'Open the rate card and click "Change details".',
              'Change the name, dates, notes or detention fields. Clear both detention fields to switch detention off for the card.',
              'Click "Save".',
            ],
          },
          {
            title: 'Archive a card you no longer use',
            steps: ['Open the rate card.', 'Click "Archive".'],
            note: 'An archived card no longer prices trips. Click "Restore" to bring it back.',
          },
        ],
        goodToKnow: [
          'The list shows each card as "In force", "Not yet in force", "Expired" or "Archived". Only a card that is in force on the trip\'s date prices it.',
          'A customer\'s own card wins over the standard card, and a lane for the trip\'s truck type wins over a lane for any truck. If two cards of the same kind both fit, the one with the later "Valid from" date is used.',
          'Places match regardless of capitals and punctuation, so "Kolkata" and "KOLKATA." are the same lane.',
          'A card can hold only one rate for the same From, To and truck type.',
          'A trip is matched to a lane by its first pickup and its last delivery.',
          'A per tonne lane cannot price a trip until the weight of the goods is known.',
          'In an import, only From, To and Rate are needed. "Charged" is taken as per trip unless it says per tonne or per km, and at most 500 lanes can be imported at a time.',
          'Lanes cannot be added to an archived card. Restore it first.',
          'Changing a card or a lane affects trips priced from then on. Trips already priced keep their freight until someone prices them again.',
        ],
      },
    ],
  },
];

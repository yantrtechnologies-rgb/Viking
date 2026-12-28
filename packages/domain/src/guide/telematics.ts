import type { GuideTopic } from './types.js';

/** Topics added with the telematics work; index.ts places them at the end of Tracking. */
export const telematicsTopics: GuideTopic[] = [
  {
    id: 'trackers',
    title: 'Trackers',
    where: 'Tracking → Trackers',
    path: '/trackers',
    who: 'By default the company admin and the manager.',
    purpose: [
      'Trackers lists every GPS tracker registered on a truck, in one place, with whether it is reporting. Use it to spot a tracker that has gone quiet before a trip is affected, and to keep a record of what is fitted where: the maker, model, SIM and fitting date.',
      'Only trackers registered on a truck\u2019s own page appear here. Trucks fed by a GPS provider connection or by the driver\u2019s phone have no tracker of their own in Viking, so they are not listed.',
    ],
    setup: {
      intro: 'Click Quiet and offline times to set how long a tracker may go without a position.',
      settings: [
        { name: 'Quiet after', meaning: 'Minutes without a position before a tracker is shown as Quiet. 1 to 1,440; starts at 15. Set it a little above how often your trackers report.' },
        { name: 'Offline after', meaning: 'Minutes without a position before a tracker is shown as Offline. Must be more than the quiet time; starts at 60.' },
        { name: 'Label', meaning: 'On Edit details. A name for your own use, for example "dashboard unit".' },
        { name: 'Maker, Model, Serial number, Firmware version', meaning: 'On Edit details. What the tracker is. For your records only.' },
        { name: 'SIM provider, SIM number (ICCID)', meaning: 'On Edit details. The SIM in the tracker. The SIM number is the 18 to 22 digits printed on the SIM.' },
        { name: 'Fitted on', meaning: 'On Edit details. The date the tracker was fitted to the truck.' },
        { name: 'Reports every (seconds)', meaning: 'On Edit details. How often the tracker is set to report, 5 to 3,600 seconds. This records the setting; it does not change the tracker.' },
      ],
    },
    tasks: [
      {
        title: 'See which trackers have stopped reporting',
        steps: ['Open Tracking → Trackers.', 'Click Quiet or Offline above the list to show only those.', 'Click the truck\u2019s number plate to open the truck.'],
      },
      {
        title: 'Record what a tracker is',
        steps: ['Click Edit details on the tracker\u2019s row.', 'Fill in the maker, model, SIM and fitting date.', 'Click Save details.'],
        note: 'Emptying a box clears what was recorded there.',
      },
      {
        title: 'Change the quiet and offline times',
        steps: ['Click Quiet and offline times.', 'Enter the two times in minutes.', 'Click Save.'],
      },
    ],
    goodToKnow: [
      'The statuses are: Waiting for its first position, Reporting, Quiet, Offline and Retired.',
      '"Last heard" is filled in when the truck\u2019s latest position came from this tracker. If the driver\u2019s phone or a provider reported more recently, the tracker shows as waiting until it reports again.',
      'A tracker\u2019s ID and truck cannot be changed. Retire it on the truck\u2019s page and register it again.',
      'A tracker is registered and retired on the truck\u2019s own page, under GPS tracker.',
    ],
  },
  {
    id: 'position-sharing-consent',
    title: 'Consent to share a fleet owner\u2019s truck position',
    where: 'Fleet → Vehicles, on the truck\u2019s page',
    who: 'By default the company admin, the manager, and the fleet owner for their own trucks.',
    purpose: [
      'A truck that belongs to a fleet owner is fed by a GPS connection for the whole company only once its owner has agreed. The section "Sharing this truck\u2019s position" on the truck\u2019s page shows whether the owner has agreed, who recorded it and when.',
      'The owner can agree in their own login. Or the company can record how the owner agreed, for example a clause in the lease. Either can withdraw it later.',
    ],
    tasks: [
      {
        title: 'Record that the owner agreed (company)',
        steps: [
          'Open the truck from Fleet → Vehicles.',
          'Under Sharing this truck\u2019s position, click Record the owner\u2019s consent.',
          'In How the owner agreed, say where the agreement is written down, for example "Clause 9 of the lease dated 1 April 2026".',
          'Click Record consent.',
        ],
        note: 'It is recorded with your name and the time, and written to the audit trail.',
      },
      {
        title: 'Agree to share your truck\u2019s position (fleet owner)',
        steps: ['Open your truck from Vehicles.', 'Under Sharing this truck\u2019s position, click Agree to share.', 'Click I agree.'],
      },
      {
        title: 'Withdraw consent',
        steps: ['On the truck\u2019s page, click Withdraw consent.', 'Give the reason.', 'Click Withdraw consent.'],
        note: 'Company-wide GPS connections stop feeding the truck at once. Positions already stored are kept.',
      },
    ],
    goodToKnow: [
      'The company\u2019s own trucks need nobody else\u2019s agreement, so the section does not appear on them.',
      'The fleet owner\u2019s own GPS connection, a tracker registered on the truck and the driver\u2019s phone are not affected by this.',
      'If the truck changes owner, the old owner\u2019s consent ends and the new owner must agree.',
      'This applies to trucks added or changed after the feature was switched on. A truck added earlier keeps being fed until its record is next saved.',
    ],
  },
  {
    id: 'trip-journey',
    title: 'A trip\u2019s journey from GPS',
    where: 'Trips → Trips, on the trip\u2019s page',
    who: 'By default the company admin, the manager, and the fleet owner for their own trucks. Drivers and helpers do not see it.',
    purpose: [
      'Once a truck reaches the pickup point, the trip\u2019s page shows what the truck did, worked out from its GPS positions: how far it went, how long it was driving and standing, its speed, and where it stopped. A map shows the road it took beside the planned route, and you can play the journey back.',
      'Use it to check a trip before billing or settling it: whether the distance matches what was planned, how long the truck stood, and which road it took. The figures are for checking. They do not change the trip, the freight or any charge, and a position by itself is not proof that goods were loaded or delivered.',
    ],
    tasks: [
      {
        title: 'Check the distance and time of a trip',
        steps: [
          'Open the trip from Trips → Trips.',
          'Scroll to Journey from GPS.',
          'Read Distance travelled, Driving and Standing. If a route is set on the trip, Planned route and Against the plan show the difference once the trip has unloaded.',
        ],
      },
      {
        title: 'See which road the truck took and play it back',
        steps: [
          'On the map, the green line is the road taken and the blue line is the planned route.',
          'Click Play to watch the truck move along it. The time and speed at each point are shown beside the slider.',
          'Drag the slider to jump to any point. Numbered dots mark stops of 5 minutes or more, listed under the map.',
        ],
      },
    ],
    goodToKnow: [
      'The journey runs from when the truck reaches the pickup point until the goods are unloaded. Positions before and after that are not counted.',
      'Stops of 5 minutes or more are listed. Shorter pauses still count as standing time.',
      '"Standing with engine on" appears only when the truck\u2019s source reports ignition; otherwise it says so.',
      'If GPS was silent for more than 15 minutes, the page says for how long. Across such a gap only the straight line is counted, so the real distance is at least what is shown.',
      'Rough positions (worse than 200 metres) and impossible jumps (faster than 160 km/h between two points) are left out, and the page says how many.',
      'While a trip is on the road with a route set, a rough arrival time is shown. It assumes the truck keeps to the planned route at the speed it has been making, with no long stops.',
      'A trip left open for a long time is read from its last 10 days only. GPS history is kept for 90 days, so older trips show no journey.',
      'Every time someone opens a trip\u2019s journey, it is written to the audit trail.',
    ],
  },
  {
    id: 'place-visits',
    title: 'Visits to marked places, idling and urgency',
    where: 'Tracking → Geofences (Visits) and Tracking → Alerts',
    who: 'Visits: by default the company admin, the manager, and the fleet owner for their own trucks. Alerts: anyone who can see alerts; changing the settings needs the right to manage alerts.',
    purpose: [
      'Viking keeps a record of every time a truck with GPS arrives at a marked place and leaves it, with how long it stayed. This happens for every marked place, whether or not that place raises alerts. Use it to answer questions such as how long trucks wait at a customer\u2019s gate.',
      'Two more things help you sort alerts. Each alert now carries how urgent it is, so the ones that cannot wait stand out. And a new alert tells you when a truck stands with its engine running for too long, which burns diesel for nothing.',
    ],
    tasks: [
      {
        title: 'See who visited a place and for how long',
        steps: [
          'Open Tracking → Geofences.',
          'Click Visits on the place\u2019s row.',
          'Each visit shows the truck, when it arrived, when it left and how long it stayed. "Still here" means the truck has not left yet.',
        ],
      },
      {
        title: 'Show only the alerts that cannot wait',
        steps: [
          'Open Tracking → Alerts.',
          'In the box that says Any urgency, choose Act now.',
          'You see SOS, breakdowns and trucks that entered a no-go area. Choose Needs a look for speeding, off route, long stops and lost signal.',
        ],
      },
      {
        title: 'Set the idling alert',
        steps: [
          'Open Tracking → Alerts and click Alert settings.',
          'In "Engine running while standing for (minutes)", enter the limit. New companies start at 15 minutes.',
          'Leave the box empty to switch the alert off, then save.',
        ],
      },
    ],
    goodToKnow: [
      'Visits are recorded from the day this feature was switched on. Earlier visits are not filled in.',
      'A visit shows the truck was at the place. It does not show that goods were loaded or delivered; that still comes from the trip\u2019s stages and the proof of delivery.',
      'A truck counts as having left only when it is 50 metres beyond the edge, so GPS wobble at the gate does not split one visit into several.',
      'A visit made during a trip carries that trip\u2019s number.',
      'The idling alert needs a GPS source that reports ignition. Trucks whose source does not report it never raise this alert.',
      'One spell of idling raises one alert. Switching the engine off, or moving, ends the spell.',
      'The idling alert can also be sent on WhatsApp: add "Engine running while standing" to a rule under Tracking → WhatsApp alerts.',
      'Urgency is fixed by the kind of alert: Act now, Needs a look, or For information. It cannot be changed per alert.',
    ],
  },
  {
    id: 'late-and-unplanned',
    title: 'Late deliveries, trucks driven without a trip, and a truck\u2019s own speed limit',
    where: 'Trips → Trips (New trip), Tracking → Alerts (Alert settings), and Fleet → Trucks (Edit details)',
    who: 'Setting an expected time: anyone who can create trips. Alert settings: anyone who can manage alerts. A truck\u2019s speed limit: anyone who can edit trucks.',
    purpose: [
      'Three ways to make alerts fit how you actually work. A trip can carry the time the customer expects the goods, and Viking tells you when that time has passed and the truck has not arrived. You can be told when a truck is driven although it is not on any trip. And a truck can have a speed limit of its own, so a loaded tanker is not held to the same limit as a light pickup.',
    ],
    tasks: [
      {
        title: 'Set when a delivery is expected',
        steps: [
          'Open Trips → Trips and click New trip.',
          'Under Route, on each Delivery stop, fill in "Expected by" with the date and time promised to the customer.',
          'Save the trip. The expected time shows under the stop on the trip\u2019s page and on the customer\u2019s tracking link.',
        ],
      },
      {
        title: 'Choose how late counts as late',
        steps: [
          'Open Tracking → Alerts and click Alert settings.',
          'In "Late for delivery by (minutes)", enter the allowance. New companies start at 60 minutes.',
          'Leave the box empty to switch the alert off, then save.',
        ],
      },
      {
        title: 'Be told when a truck is driven without a trip',
        steps: [
          'Open Tracking → Alerts and click Alert settings.',
          'Tick "Alert when a truck is driven without a trip" and save.',
        ],
      },
      {
        title: 'Give one truck its own speed limit',
        steps: [
          'Open Fleet → Trucks, open the truck and click Edit details.',
          'Fill in "Speed limit for this truck (km/h)" and save.',
          'Empty the box to go back to the company\u2019s limit.',
        ],
      },
    ],
    goodToKnow: [
      'A trip is late against the time you entered, whatever the GPS says, so this alert works even for a truck with no tracker.',
      'One late alert is raised per delivery stop. It stops being checked once the trip is marked as arrived.',
      'The expected time can be entered when the trip is created. It cannot be changed afterwards yet.',
      'The alert for driving without a trip is off until you tick it, because many fleets move trucks to the workshop or the fuel pump without a trip.',
      'It is raised after 5 minutes of steady driving above 10 km/h, so moving a truck around the yard does not set it off. A truck assigned to a trip, even one that has not started, does not raise it.',
      'After one such alert, the truck must stand for 30 minutes before another can be raised.',
      'A truck\u2019s own speed limit applies even when the company\u2019s speeding alert is switched off.',
      'All three alerts can be sent on WhatsApp by adding them to a rule under Tracking → WhatsApp alerts.',
    ],
  },
  {
    id: 'fuel-from-tracker',
    title: 'Fuel from the tracker',
    where: 'Fleet → Trucks, on the truck\u2019s page; and on a trip\u2019s page under Journey from GPS',
    who: 'By default the company admin, the manager, and the fleet owner for their own trucks. The comparison with recorded fuel entries is shown only to people who can see expenses.',
    purpose: [
      'Some trackers have a fuel sensor and report how much is in the tank. From those readings Viking shows the tank level over time, when the tank was filled, when the level fell suddenly while the truck stood still, how much fuel the engine used, and the mileage.',
      'Use it to check fuel bills against what actually went into the tank, to spot fuel that may have been taken out, and to see which trucks burn more than they should. These are figures to check. Nothing here changes a fuel entry, an expense or a settlement.',
    ],
    tasks: [
      {
        title: 'Check a truck\u2019s fuel',
        steps: [
          'Open Fleet → Trucks and open the truck.',
          'Scroll to Fuel from the tracker and choose the period: 24 hours, 3 days or 7 days.',
          'Read the figures: what is in the tank now, how much was filled, how much the engine used, the distance and the mileage beside the mileage you expect of this truck.',
          'On the chart, blue dots are fills and red dots are sudden drops.',
        ],
      },
      {
        title: 'Check a fuel bill against the tank',
        steps: [
          'Under "Fills seen by the sensor", each fill shows how many litres went in.',
          'Beside it is the fuel entry recorded within an hour and a half of that time, if there is one, and how far apart the two figures are.',
          '"No fuel entry recorded near this time" means fuel went in but nobody recorded it. "Fuel entries the sensor did not see" lists entries with no matching rise in the tank.',
        ],
      },
      {
        title: 'Let Viking read the fuel level',
        steps: [
          'Open Tracking → GPS connections and edit the connection.',
          'Under "Vehicle data, if the provider sends it", fill in where the fuel level (percent) or fuel in litres appears in the provider\u2019s answer.',
          'Open Fleet → Trucks → Edit details and enter the tank size, so that a percentage can be turned into litres.',
        ],
      },
    ],
    goodToKnow: [
      'Only trackers with a fuel sensor send tank readings. Without them this section says so and shows nothing else.',
      'A tank sensor swings on slopes and under braking. One wild reading is ignored, and a change smaller than 15 litres (or 8 percent of the tank, if that is more) is treated as noise.',
      'A sudden drop is a fall of that size within half an hour while the truck has not moved. It may be a sensor swing or fuel taken out. Ask the driver before deciding.',
      'Fuel burnt on the road is never flagged as a drop, however fast the level falls.',
      'Fuel used by the engine is the level at the start, plus fills, minus sudden drops, minus the level at the end.',
      'Distance comes from the odometer when the tracker sends it, and from GPS otherwise. Mileage is shown only over at least 5 litres and 20 kilometres.',
      'If readings are percentages and the truck has no tank size, levels are shown in percent and no litres or mileage are claimed.',
      'A fuel entry within 10 litres of what the sensor saw counts as matching.',
      'On a trip\u2019s page, fuel used and mileage for that trip appear with the other journey figures when the truck\u2019s tracker sends tank readings.',
      'The longest period is 7 days. Every look is written to the audit trail.',
    ],
  },
  {
    id: 'close-alerts-email',
    title: 'Closing alerts, and alerts by email',
    where: 'Tracking → Alerts, and Tracking → WhatsApp alerts',
    who: 'Closing alerts: anyone who can manage alerts. Notification rules: the company admin.',
    purpose: [
      'An alert now has three stages. Open means nobody has looked. Acknowledged means someone has taken it up. Closed means it is finished, with how it ended: dealt with, a false alarm, or nothing needed doing. Closing gives you a clean list and a record of how many alerts were real.',
      'Alert messages can also go by email. A person in a notification rule can have a WhatsApp number, an email address, or both. Email suits people who sit at a desk, such as accounts or a customer\u2019s dispatcher.',
    ],
    tasks: [
      {
        title: 'Close alerts',
        steps: [
          'Open Tracking → Alerts.',
          'On the Open or Acknowledged tab, tick the alerts and click Close.',
          'Choose how it ended, add a note if it helps, and click Close.',
          'Closed alerts are listed on the Closed tab with how they ended.',
        ],
      },
      {
        title: 'Send an alert by email',
        steps: [
          'Open Tracking → WhatsApp alerts and add or change a rule.',
          'Under "Who gets the message", type the person\u2019s email address. Leave the mobile number empty if they should only get email.',
          'Save. The messages sent are listed lower on the same page, each marked with what happened to it.',
        ],
      },
    ],
    goodToKnow: [
      'An open alert can be closed in one step; it is then also recorded as acknowledged by you.',
      'A closed alert cannot be reopened or changed. What was written when it was acknowledged stays as it was.',
      'A person who has both a number and an address gets both messages.',
      'Emails come from viking@xolnet.in and carry a link to the Alerts page.',
      'WhatsApp and email messages count together towards the limit of 200 messages a day.',
      'Add only people who have agreed to get these messages.',
    ],
  },
  {
    id: 'drawn-geofences',
    title: 'Drawing a place\u2019s boundary',
    where: 'Tracking → Geofences',
    who: 'Anyone who can create and change geofences: by default the company admin and the manager.',
    purpose: [
      'A marked place is a circle by default: you pick the middle and a size. A circle is quick, but a long yard, a plant with a road beside it, or a port gate is rarely round, and a circle big enough to cover it also covers the road outside. For those, draw the boundary instead by clicking each corner on the map.',
    ],
    tasks: [
      {
        title: 'Draw a boundary',
        steps: [
          'Open Tracking → Geofences and click Add geofence.',
          'Give it a name and a kind, and search for the place so the map moves there.',
          'Under Shape, choose "Draw the boundary".',
          'Click the map at each corner of the place, going round its edge. From the third corner on, the area is filled in.',
          'Use "Undo last corner" for a wrong click, or "Start again" to clear all corners. Then save.',
        ],
      },
      {
        title: 'Change a circle into a drawn boundary, or back',
        steps: [
          'Open Tracking → Geofences and click Edit on the place.',
          'Under Shape, choose the other option, place the corners or the middle, and save.',
        ],
      },
    ],
    goodToKnow: [
      'A boundary needs at least 3 corners and can have up to 50.',
      'A drawn place can be at most 100 km across.',
      'Zoom in before you click: the closer you are, the more exact the corner.',
      'Arrivals, departures, visits and alerts work the same for a drawn boundary as for a circle. A truck still counts as having left only when it is 50 metres beyond the edge.',
      'Changing a place\u2019s shape applies from then on. Visits already recorded are not changed.',
    ],
  },
  {
    id: 'gps-billing-check',
    title: 'GPS check before billing',
    where: 'Trips → Trips, on the trip\u2019s page, under Detention',
    who: 'People who can see invoices and location history: by default the company admin and the manager. It is not shown in the vendor portal.',
    purpose: [
      'Detention is charged on the stage times people record on a trip, and a per-kilometre freight on the distance in the rate card. Before the invoice goes out, this section sets the GPS record beside both: how long the truck was actually at the loading and unloading places, and how far it actually drove.',
      'Use it to catch a stage marked late or early before a customer disputes the detention, and to see when a trip ran much longer or shorter than it was priced for. It only informs. It never changes a charge, an invoice or a settlement.',
    ],
    tasks: [
      {
        title: 'Check the waiting time before charging detention',
        steps: [
          'Open the trip from Trips → Trips and scroll to "GPS check before billing".',
          'For loading and for unloading, read the waiting time by the stage times, and under it what GPS shows.',
          '"GPS agrees" means the truck was at a marked place for about that long. "GPS shows less" means it was there for a shorter time: check the stage times before charging. "GPS shows more" means it waited longer than the stages say.',
        ],
      },
      {
        title: 'Check the distance',
        steps: [
          'In the same section, read Distance by GPS beside the distance the freight is priced on and the planned route.',
          'Result says whether GPS agrees, or by how many kilometres it differs. The comparison is made once the trip has unloaded.',
        ],
      },
    ],
    goodToKnow: [
      'The waiting check works only where the loading or unloading site is a marked place under Tracking → Geofences. Without one, the section says GPS cannot confirm the wait.',
      'Waiting counts as agreeing when GPS and the stage times are within 1 hour of each other.',
      'Distance counts as agreeing within 10 percent, or 5 kilometres on a short run.',
      'GPS distance is compared with the priced distance when the freight is per kilometre, and otherwise with the planned route.',
      'GPS can be missing or wrong. The stage times remain what detention is charged on; change them, or waive the detention, if the check shows they are wrong.',
      'Every look is written to the audit trail.',
    ],
  },
  {
    id: 'plan-features',
    title: 'What a plan includes',
    where: 'For Xolnet: Platform → Plans and usage. For a company: shown as a note where an extra is not included.',
    who: 'Only the platform admin at Xolnet sets what a plan includes.',
    purpose: [
      'Viking is sold as three plans priced for each truck a month: Starter, Professional and Expert. Each has a yearly price, a one-time set-up fee and a smallest number of trucks.',
      'Trips, the driver app, proof of delivery, invoices and receipts, fuel and expense entry, the live map, marked places, trucks and their documents, and people are part of every plan. Everything else is a switch a plan turns on: for example quotations, rate cards, routes, detention, Tally files, fleet owners and settlements, maintenance and attendance from Professional, and revenue protection, tyres, stock, custom roles, the audit trail, scorecards, savings and the assistant on Expert.',
      'When a switch is off, the company does not see that page in its menu, and the server refuses it even if someone asks for it directly. A company that is on no plan sees everything.',
    ],
    tasks: [
      {
        title: 'Choose what a plan includes (Xolnet)',
        steps: [
          'Open Platform → Plans and usage.',
          'Click Add a plan, or Change on an existing plan.',
          'Tick "Priced per truck" for a plan sold by the truck, and fill in the monthly price, the yearly price, the set-up fee and the fewest trucks.',
          'Under "What the plan includes", tick the switches and save.',
          'The change applies at once to every company on that plan.',
        ],
      },
    ],
    goodToKnow: [
      'Location history covers a truck\u2019s trail, a trip\u2019s journey and playback, and visits to marked places.',
      'GPS connections covers adding, changing and testing connections to GPS providers. A connection already set up keeps working and can still be disconnected.',
      'Alert messages covers WhatsApp and email. Without it no message is sent, even from rules made earlier; alerts still show in the app.',
      'Fuel from the tracker covers the fuel section on a truck\u2019s page and the fuel figures on a trip\u2019s journey.',
      'GPS check before billing covers that section on a trip\u2019s page.',
      'Taking a company off its plan gives it every extra again.',
      'Nothing recorded is deleted when an extra is taken away: history, visits and rules are kept and reappear if the extra is added back.',
    ],
  },
  {
    id: 'platform-health',
    title: 'Platform health and alarms',
    where: 'For Xolnet: Platform → Platform health',
    who: 'Only the platform admin at Xolnet.',
    purpose: [
      'One screen that says whether Viking is working right now: whether the database answers, whether events such as invitations and alert messages are being passed on, when the alert checker last recorded something, and how many trucks each company has reporting. It shows counts only; no company\u2019s trips, customers or money appear here.',
      'Separately, alarms email viking@xolnet.in when something breaks: errors in the app, the minute checker failing, trackers being refused, messages failing to send, or the database running short of power or space.',
    ],
    tasks: [
      {
        title: 'Check the platform',
        steps: [
          'Sign in as the platform admin and open Platform → Platform health.',
          'Read the box at the top. "Nothing needs a look" means all is well. Otherwise each line says what is wrong.',
          'Under By company, see how many of each company\u2019s trucks reported in the last hour and whether an SOS or breakdown is waiting.',
        ],
      },
      {
        title: 'Start getting alarm emails',
        steps: [
          'Open the viking@xolnet.in mailbox.',
          'Find the email from AWS Notifications with the subject "AWS Notification - Subscription Confirmation".',
          'Click "Confirm subscription" in it. Until this is done, no alarm email arrives.',
        ],
      },
    ],
    goodToKnow: [
      'The page refreshes every minute.',
      'A truck counts as reporting if its last position is less than an hour old.',
      'An SOS or breakdown open for more than 30 minutes is listed at the top, with the company\u2019s name.',
      'Events waiting for more than 10 minutes are listed at the top; they are retried every minute by themselves.',
      'Each alarm also emails when the problem clears.',
      'What each alarm means and what to do about it is written in docs/runbooks/operations.md in the code repository.',
    ],
  },
  {
    id: 'live-map-tools',
    title: 'Live map: filters, grouped trucks and playback',
    where: 'Tracking → Live fleet',
    who: 'Anyone who can see trucks. Playback needs the right to see location history.',
    purpose: [
      'Three tools for a fleet too large to read at a glance. Filters narrow the page to one branch or one kind of position source. When you zoom out, trucks that would sit on top of each other are shown as one circle with a count, so the map stays readable. And you can play back where any one truck has been over the last 24 hours without leaving the map.',
    ],
    tasks: [
      {
        title: 'Show one branch, or one source',
        steps: [
          'Open Tracking → Live fleet.',
          'Under the count tiles, choose a branch, or choose where the position comes from: GPS tracker, driver\u2019s phone or simulated.',
          'The counts, the map and the list all change to match. Click "Clear filters" to see everything again.',
        ],
      },
      {
        title: 'Open a group of trucks',
        steps: [
          'A dark circle with a number means that many trucks are close together at this zoom.',
          'Click the circle. The map zooms in until each truck has its own number plate.',
        ],
      },
      {
        title: 'Play back a truck\u2019s last 24 hours',
        steps: [
          'Click the truck on the map or in the list.',
          'In its panel, click "Play back the last 24 hours".',
          'A panel shows the distance, driving time and stops, with the road taken on a map. Click Play, or drag the slider.',
        ],
      },
    ],
    goodToKnow: [
      'The branch box appears only when the company has more than one branch.',
      'A truck that has never sent a position has no source, so choosing a source leaves it out.',
      'Trucks are grouped only when zoomed out. The truck you have selected always keeps its own plate.',
      'Playback covers the last 24 hours. For a whole trip, open the trip and use Journey from GPS.',
      'Each playback is written to the audit trail.',
    ],
  },
  {
    id: 'gps-stage-help',
    title: 'GPS help with trip stages, and changing an expected time',
    where: 'Trips → Trips, on the trip\u2019s page',
    who: 'People who can change trips and see location history: by default the company admin and the manager.',
    purpose: [
      'When a truck on a trip reaches a marked place, or drives away from one, Viking offers the trip\u2019s next stage with the time GPS saw it. You confirm with one click, and the stage gets the real time instead of the time someone remembered to press the button. You can also now set or change when a delivery is expected after the trip has been created.',
    ],
    tasks: [
      {
        title: 'Confirm a stage GPS offers',
        steps: [
          'Open the trip. If GPS has something to offer, a blue box near the top says where the truck arrived or left, and when.',
          'If that place is this trip\u2019s loading or delivery point, click the "Mark ... at ..." button. The stage is recorded at that time.',
          'If it is some other place, click "Not this trip\u2019s place". Nothing changes.',
        ],
      },
      {
        title: 'Set or change when a delivery is expected',
        steps: [
          'Open the trip and find the delivery stop under Route.',
          'Click "Set expected time" or "Change", pick the date and time, and save. "Clear" removes it.',
        ],
      },
    ],
    goodToKnow: [
      'GPS offers three stages: truck arrived (an assigned truck reaches a place), in transit (a loaded truck leaves the place), and arrived (a truck on the road reaches a place).',
      'Only depots, customer sites and places marked "other" count. Fuel stations, checkpoints and no-go areas never produce an offer.',
      'Nothing is changed until a person confirms. A truck being at a place is not proof that goods were loaded or delivered.',
      'The offer works only for places marked under Tracking → Geofences.',
      'An expected time can be changed until the goods are unloaded. Changing it restarts the late-delivery check for that stop.',
      'When a trip unloads, its GPS distance is kept on the trip. Reports → Profitability, by trip, shows GPS kilometres and revenue per GPS kilometre.',
    ],
  },
  {
    id: 'fuel-power-alerts',
    title: 'Alerts for a sudden fuel drop and a tracker losing power',
    where: 'Tracking → Alerts (Alert settings)',
    who: 'Anyone who can manage alerts.',
    purpose: [
      'Two alerts that catch what people do to a parked truck. A sudden fuel drop means the tank level fell sharply within half an hour while the truck did not move. A tracker losing its power feed means someone has unplugged the tracker or taken the battery off. Both are on for every company unless switched off.',
    ],
    tasks: [
      {
        title: 'Switch either alert on or off',
        steps: [
          'Open Tracking → Alerts and click Alert settings.',
          'Tick or untick "Alert on a sudden fuel drop" and "Alert when a tracker loses its power feed".',
          'Save.',
        ],
      },
    ],
    goodToKnow: [
      'The fuel alert needs a tracker with a fuel sensor and the "Fuel from the tracker" extra on your plan. A fall counts when it is at least 15 litres, or 8 percent of the tank if that is more.',
      'A tank sensor swings on slopes. Treat a fuel alert as a reason to ask the driver, not as proof.',
      'One fall raises one alert, however long the truck then stands.',
      'The power alert needs a tracker that reports battery voltage. It is raised at 5 volts or less and can be raised again only after the reading is back to 9 volts or more.',
      'A weak battery (for example 10 volts on a 12 volt truck) does not raise the power alert.',
      'Both can be sent by WhatsApp or email: add them to a rule under Tracking → WhatsApp alerts.',
    ],
  },
  {
    id: 'signed-webhooks-plan-limits',
    title: 'Signed webhook calls, and limits a plan can set',
    where: 'Tracking → GPS connections; for Xolnet, Platform → Plans and usage',
    who: 'Signed calls: whoever sets up GPS connections. Plan limits: the platform admin at Xolnet.',
    purpose: [
      'A provider that pushes positions to Viking can sign each call. A signed call proves the sender knows the connection\u2019s token without sending it, and cannot be copied and sent again later. Once the provider signs, you can tell the connection to accept signed calls only.',
      'Separately, a plan can now limit two things: how many days back a company can look at location history, and how many marked places it can keep.',
    ],
    tasks: [
      {
        title: 'Turn on signed calls for a webhook connection',
        steps: [
          'Give your provider the signing rule: header x-viking-timestamp with the current time in seconds since 1970, and header x-viking-signature with the hex HMAC-SHA256 of "timestamp.body", keyed with the SHA-256 (hex) of the token.',
          'Once their signed calls are arriving, open Tracking → GPS connections, edit the connection, and tick "Accept signed calls only".',
          'Save. Unsigned calls are now refused, even with the right token.',
        ],
      },
      {
        title: 'Set a plan\u2019s limits (Xolnet)',
        steps: [
          'Open Platform → Plans and usage and add or change a plan.',
          'Fill in "Days of location history" (7 to 90) and "Marked places allowed". Leave either empty for no limit.',
          'Save. The limits apply at once to every company on the plan.',
        ],
      },
    ],
    goodToKnow: [
      'A signed call more than five minutes off Viking\u2019s clock is refused, so the sender\u2019s clock must be right.',
      'Do not tick "signed calls only" before the provider signs, or every position will be refused.',
      'Viking keeps positions for 90 days whatever the plan says. A shorter limit only narrows how far back a company can look; nothing is deleted early.',
      'When a company is at its limit of marked places, archiving one makes room for another. Archived places do not count.',
      'Taking a company off its plan removes both limits.',
      'The full guide for a provider\u2019s engineer is docs/telematics/02-adapter-guide.md in the code repository.',
    ],
  },
  {
    id: 'tracker-stock-usage',
    title: 'Trackers in stock, and what a connection is doing',
    where: 'Tracking → Trackers, and Tracking → GPS connections (History)',
    who: 'Anyone who can manage trackers and GPS connections: by default the company admin and the manager.',
    purpose: [
      'You can now record a tracker the day you buy it, before it goes on a truck. It sits in stock with its maker, model and SIM, and you fit it to a truck when it is installed. That keeps count of spares and of units sent for repair.',
      'For each GPS connection you can also see which trucks it is feeding right now, and how many times Viking has called the provider. Many providers charge by the call, so this is the number to compare with their bill.',
    ],
    tasks: [
      {
        title: 'Add a tracker to stock',
        steps: [
          'Open Tracking → Trackers and click "Add to stock".',
          'Enter the tracker ID (usually the IMEI printed on it), how it sends positions, and what you know of its maker, model and SIM.',
          'Save. It appears in the list as "In stock, not fitted".',
        ],
      },
      {
        title: 'Fit a tracker from stock to a truck',
        steps: [
          'In Tracking → Trackers, click "Fit to a truck" on the tracker\u2019s row.',
          'Choose the truck and click "Fit tracker".',
          'Copy the token shown and enter it in the tracker. It is shown only once.',
        ],
      },
      {
        title: 'See what a connection is doing',
        steps: [
          'Open Tracking → GPS connections and click History on the connection.',
          'The top of the panel shows the trucks it is feeding now, and for a fetched connection the calls made in the last 24 hours and 14 days.',
        ],
      },
    ],
    goodToKnow: [
      'A tracker in stock cannot report. It has no token until it is fitted.',
      'A truck takes one working tracker at a time. Retire the old one on the truck\u2019s page before fitting another.',
      '"Remove" on a stock tracker lists it as retired; nothing is deleted.',
      'You can still register a tracker straight on a truck\u2019s page, without going through stock.',
      'A truck counts as fed by a connection when its latest position came from that connection. If the driver\u2019s phone reported more recently, the truck is not listed.',
      'Calls are counted only for connections Viking fetches from. When the provider pushes to Viking, Viking does not count the calls.',
      'The counts cover the 14 days the history is kept.',
    ],
  },
];

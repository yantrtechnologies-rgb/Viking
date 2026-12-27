import type { GuideTopic } from './types';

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
];

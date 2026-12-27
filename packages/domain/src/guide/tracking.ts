import type { GuideSection } from './types.js';

export const trackingSections: GuideSection[] = [
  {
    id: 'tracking',
    title: 'Tracking',
    intro:
      'Tracking shows where your trucks are and tells you when something needs attention: speeding, a long stop, a truck that has gone quiet, a truck off its route, or a driver asking for help. It also covers how positions get into Viking in the first place.',
    topics: [
      {
        id: 'live-fleet',
        title: 'Live fleet',
        where: 'Tracking → Live fleet',
        path: '/map',
        images: [{ file: 'live-fleet.webp', caption: 'The live map with each truck shown by its registration number, and the list of trucks beside it.' }],
        who: 'Anyone who can see vehicles: the owner, managers and accountants. A fleet owner who signs in sees only their own trucks.',
        purpose: [
          'Live fleet is a map of every truck that has reported a position. Each truck is a small label carrying its registration number, and the same trucks are listed beside the map in registration order. Use it to answer "where is this truck now?" without phoning the driver.',
          'Viking never shows an old position as if it were current. Every truck carries one of three labels. Live means the position is at most 2 minutes old. Delayed means it is between 2 and 15 minutes old. Last known means it is older than 15 minutes, so the truck may have moved since. Next to the label you see how long ago the position was taken.',
          'The places you have saved as geofences are drawn on the same map, so you can see at a glance whether a truck is at the depot, at a customer site or on the road.',
        ],
        tasks: [
          {
            title: 'Find a truck on the map',
            steps: [
              'Open Tracking → Live fleet.',
              'Find the registration number in the list beside the map. The list is in registration order.',
              'Click the truck in the list. The map moves to it and the truck is highlighted.',
            ],
            note: 'You can also click a truck label on the map to select it.',
          },
          {
            title: 'See the details of a truck',
            steps: [
              'Select the truck from the list or on the map.',
              'Read the panel that opens above the list: the label (Live, Delayed or Last known) and how long ago, Speed, Accuracy, Status and Source.',
              'Click Open vehicle to go to the truck\u2019s own page.',
            ],
            note: 'Source says GPS tracker when the position came from the tracker fitted to the truck, and Driver phone when it came from the driver app.',
          },
          {
            title: 'Deal with trucks that are not on the map',
            steps: [
              'Scroll to the bottom of the list and look for the heading No position yet.',
              'Click a registration number there to open that truck\u2019s page.',
              'Register a GPS tracker on that page, or add a GPS connection that covers the truck (see GPS connections).',
            ],
          },
          {
            title: 'Check that the map is up to date',
            steps: [
              'Look at the top right of the page.',
              'Receiving updates means new positions arrive as they are reported.',
              'Reconnecting means the live link has dropped for a moment. The page keeps trying on its own and still refreshes in the background.',
              'Updating every 20 seconds means the page asks for fresh positions every 20 seconds instead of receiving them as they happen.',
            ],
          },
        ],
        goodToKnow: [
          'The tiles above the map count the fleet: Moving, Idling, Parked, Offline and No position yet. Click a tile to show only those trucks on the map and in the list; click All trucks to show everything.',
          'Moving means faster than 3 km/h. Idling means standing with the ignition on. Parked means standing with the ignition off, or standing when the source does not report ignition: Viking never guesses that a truck is idling.',
          'Offline means no position for the company\u2019s offline time, which is set under Tracking → Trackers, Quiet and offline times. It starts at 60 minutes.',
          'On the map, the thick lower edge of a truck\u2019s label shows what it is doing (green moving, amber idling, blue parked, grey offline), and a small arrow shows which way a moving truck is heading. The fill of the label still shows how old the position is.',
          'When a truck\u2019s source supplies them, the panel also shows odometer, fuel level, engine speed, engine temperature, battery voltage, engine hours and fault codes, with how old they are. If the source supplies none of them, the panel says so; a missing value is never shown as zero.',
          'Fuel level as a percentage of the tank and fuel in litres are shown separately, exactly as the source reports them. Viking does not convert one into the other.',
          'Live is up to 2 minutes old, Delayed is up to 15 minutes old, Last known is anything older. The labels are recalculated while the page is open, so a truck that stops reporting moves from Live to Delayed to Last known by itself.',
          'When a position is accurate only to more than 200 metres, the Accuracy line adds "rough fix". Treat such a position as approximate.',
          'Speed and Accuracy show "Not reported" when the tracker does not send them.',
          'The map opens zoomed to fit all trucks that have a position. Until a truck reports, the map is centred on Odisha.',
          'Trucks marked inactive are not listed under No position yet.',
          'The page shows where each truck is now. It does not draw the road a truck has travelled.',
        ],
      },
      {
        id: 'alerts',
        title: 'Alerts',
        where: 'Tracking → Alerts',
        path: '/alerts',
        images: [{ file: 'alerts.webp', caption: 'The list of open alerts with the truck, what happened, the trip and a link to the place on a map.' }],
        who: 'The owner and managers see alerts, acknowledge them and change the alert settings. Other roles see the page only if their role has been given the right to view alerts.',
        purpose: [
          'Alerts is the list of things that happened to your trucks and may need someone to act. Viking checks the GPS positions of every truck once a minute and raises an alert when a rule is broken. Drivers can also raise two kinds of alert themselves from the driver app.',
          'There are eight kinds. Arrival and Departure are raised when a truck enters or leaves a geofence that asks for it. Speeding is raised when a truck goes above your speed limit. Long stop is raised when a truck stands still for too long away from any known place. No signal is raised when a truck on a trip stops reporting. Off route is raised when a truck on the road leaves the route set on its trip. SOS and Breakdown come from the driver.',
          'Each alert stays under Open until someone acknowledges it, optionally with a note on what was done. Acknowledged alerts are kept with the name of the person and the note, so you have a record of how each event was handled.',
        ],
        setup: {
          intro:
            'Click Alert settings at the top of the page. These three settings apply to the whole company. Leave a box empty to switch that alert off. A new company starts with 80 km/h, 30 minutes and 60 minutes.',
          settings: [
            {
              name: 'Speeding above (km/h)',
              meaning:
                'The speed above which a Speeding alert is raised. A whole number between 20 and 150. A truck that stays above the limit raises one alert, not one per minute; a new alert is possible only after it has slowed to at least 5 km/h below the limit. Most companies keep 80, or set the limit they give their drivers.',
            },
            {
              name: 'Long stop after (minutes)',
              meaning:
                'How long a truck may stand still before a Long stop alert is raised. A whole number between 5 and 1440 (24 hours). A truck counts as standing still below 3 km/h. Stops inside a geofence are never flagged, so a truck waiting at a depot, customer site or fuel station does not raise this alert. 30 minutes suits most highway work; raise it if your drivers take long meal or rest halts at places you have not saved as geofences.',
            },
            {
              name: 'No signal after (minutes)',
              meaning:
                'How long a truck may go without reporting before a No signal alert is raised. A whole number between 10 and 1440. It applies only to trucks that are on a trip (loaded or on the road), and is raised once per silence. 60 minutes is a sensible start; lower it for high-value loads, raise it for routes with long stretches without mobile coverage.',
            },
          ],
        },
        tasks: [
          {
            title: 'Review what needs attention',
            steps: [
              'Open Tracking → Alerts. The Open tab shows the number of open alerts in brackets.',
              'To see one kind only, choose it in the list that says All kinds.',
              'Read What happened for each row. It gives the detail, for example the speed and the limit, or how many minutes the truck stood still.',
              'Click Open in maps to see the exact place, the truck number to open the truck, or the trip number to open the trip.',
            ],
            note: 'A No signal alert has no place of its own; it says "Last known position on the live map".',
          },
          {
            title: 'Acknowledge one or more alerts',
            steps: [
              'On the Open tab, tick the box at the start of each alert you have dealt with. The box in the heading row selects all of them.',
              'Click Acknowledge followed by the number selected.',
              'In What was done, type a short note if you want, for example "called the driver, traffic jam".',
              'Click Acknowledge.',
            ],
            note: 'Acknowledged alerts are kept with your name and note, and cannot be reopened.',
          },
          {
            title: 'Look up how an alert was handled',
            steps: ['Click the Acknowledged tab.', 'Choose a kind if you want to narrow the list.', 'Read the Note column for what was written when it was acknowledged.'],
          },
          {
            title: 'Change the speed limit or the waiting times',
            steps: [
              'Click Alert settings.',
              'Change Speeding above (km/h), Long stop after (minutes) or No signal after (minutes). Empty a box to switch that alert off.',
              'Click Save settings.',
            ],
          },
          {
            title: 'Respond to an SOS',
            steps: [
              'When a driver raises an SOS, a red bar appears at the top of every office page with the driver\u2019s message, the truck and the trip.',
              'Click Open alerts on that bar.',
              'Call the driver. The alert shows the driver\u2019s name and, when the office has it, the phone number.',
              'Click Open in maps to see where the driver was when the SOS was sent.',
              'Acknowledge the alert once someone has taken charge. The red bar stays until every open SOS is acknowledged.',
            ],
          },
        ],
        goodToKnow: [
          'Alerts are raised from GPS once a minute, so a new alert appears within about a minute of the position that caused it. The page refreshes itself every minute.',
          'The page lists the most recent 100 alerts for the tab and kind you have chosen.',
          'Arrival and Departure alerts need a geofence; see Geofences. A truck entering a No-go area always raises an alert, worded "Entered a no-go area".',
          'Off route alerts need a route set on the trip; see Routes.',
          'Geofence and route checks use only positions accurate to 200 metres or better, so a rough position does not raise a false alert.',
          'SOS and Breakdown do not wait for the one-minute check. They appear as soon as the driver sends them.',
          'Acknowledging an alert also stops any WhatsApp message that was waiting to go to the second group of people; see WhatsApp alerts.',
          'Changes to the alert settings are recorded in the audit trail.',
        ],
      },
      {
        id: 'whatsapp-alerts',
        title: 'WhatsApp alerts',
        where: 'Tracking → WhatsApp alerts',
        path: '/whatsapp-alerts',
        images: [{ file: 'whatsapp-alerts.webp', caption: 'The rules that decide who is told about which alerts, and the list of recent messages below them.' }],
        who: 'The owner sets up the rules. People who can view alerts, such as managers, can see the rules and the messages but cannot change them unless their role has been given that right.',
        purpose: [
          'An alert on a screen helps only if someone is looking at the screen. WhatsApp alerts sends a WhatsApp message to the people you choose the moment an alert is raised, so an SOS at night or a truck off its route reaches a phone, not only the office computer.',
          'You decide this with rules. A rule says which kinds of alert it covers and who is told. People in a rule are in one of two groups. Those marked Told at once get the message straight away. Those marked Told only if nobody responds get it only if the alert is still open after the waiting time you set. This lets you tell the dispatcher first and the owner only when nobody has reacted.',
          'Every message uses the same fixed wording: it names your company, says what happened and which truck, and asks the reader to open Viking to respond. Messages to the second group start with "Not answered yet."',
        ],
        setup: {
          intro: 'Click Add a rule, or Change on an existing rule. You can have several rules, for example one for emergencies and one for speeding.',
          settings: [
            { name: 'Name of the rule', meaning: 'A name for your own use, 2 to 80 characters, for example "Emergencies".' },
            {
              name: 'Send a message for',
              meaning:
                'The kinds of alert this rule covers. Tick at least one of: SOS from a driver, Breakdown, Off the planned route, Speeding, Long stop, No GPS signal, Arrival at a geofence, Departure from a geofence. A new rule starts with SOS from a driver and Breakdown ticked, which is the right place to begin. Arrival and Departure can produce many messages a day, so tick them only when you need them.',
            },
            {
              name: 'Who gets the message',
              meaning:
                'Up to 10 people per rule. For each person give a name (at least 2 characters) and a 10-digit Indian mobile number that is on WhatsApp. A leading 0 or 91, spaces and dashes are accepted. Add only people who have agreed to get these messages. Click Add a person for another line and Remove to take one out.',
            },
            {
              name: 'Told at once / Told only if nobody responds',
              meaning:
                'Chosen for each person. Every rule needs at least one person who is Told at once. People set to Told only if nobody responds form the second group. The same number cannot be listed twice in the same group.',
            },
            {
              name: 'Minutes to wait before telling the second group',
              meaning:
                'Appears once at least one person is in the second group. A whole number between 5 and 720 (12 hours); the form suggests 15. If the alert is still open after this many minutes, the second group is told. Acknowledging the alert before then stops it.',
            },
            { name: 'This rule is switched on', meaning: 'Untick to pause a rule without deleting it. A paused rule shows Switched off in the list and sends nothing.' },
          ],
        },
        tasks: [
          {
            title: 'Set up a rule for emergencies',
            steps: [
              'Open Tracking → WhatsApp alerts and click Add a rule.',
              'Type a name in Name of the rule, for example Emergencies.',
              'Under Send a message for, leave SOS from a driver and Breakdown ticked.',
              'Under Who gets the message, type the name and mobile number of the person who should know first and leave them as Told at once.',
              'Click Add a person, type the name and number of the person to tell next, and choose Told only if nobody responds.',
              'Set Minutes to wait before telling the second group.',
              'Click Save rule.',
            ],
          },
          {
            title: 'Change or pause a rule',
            steps: ['Click Change on the rule.', 'Edit the alerts, the people or the waiting time, or untick This rule is switched on to pause it.', 'Click Save rule.'],
            note: 'A rule covers only alerts raised after it was last saved. Changing a rule never sends messages for older alerts.',
          },
          {
            title: 'Delete a rule',
            steps: ['Click Change on the rule.', 'Click Delete rule.', 'Confirm the question that appears.'],
            note: 'The rule\u2019s message history is deleted with it and cannot be brought back.',
          },
          {
            title: 'Check whether a message went out',
            steps: [
              'Scroll to Recent messages below the rules.',
              'Find the message by its time and the person it was for.',
              'Read the Result column. Sent means it was handed to WhatsApp. Sending means it is on its way. Not delivered means WhatsApp refused it, and the reason is shown underneath. Not sent means WhatsApp is not connected.',
            ],
          },
        ],
        goodToKnow: [
          'Messages go out only once your company\u2019s WhatsApp number is connected. Until then the page says "WhatsApp is not connected yet, so no messages go out" and every message is listed as Not sent. You can set up your rules in advance; they start working as soon as the number is registered with WhatsApp.',
          'At most 200 messages are sent for one company in a day, counted by the India calendar day. Once the limit is reached, no more messages go out until the next day, so keep the busy kinds of alert out of your rules unless you need them.',
          'The first group is told only about alerts that are less than 60 minutes old. Switching a rule on can therefore never flood anyone with old alerts.',
          'The second group is told only while the alert is still open. Alerts left open for more than 24 hours are no longer passed on.',
          'Each person gets a given alert at most once from a rule.',
          'SOS and Breakdown messages are queued the moment the driver sends them. Other kinds follow the one-minute alert check.',
          'A rule sends messages; it does not acknowledge anything. Someone still has to open Tracking → Alerts and acknowledge the alert.',
        ],
      },
      {
        id: 'routes',
        title: 'Routes',
        where: 'Tracking → Routes',
        path: '/routes',
        images: [{ file: 'routes.webp', caption: 'The list of saved routes with distance and the off-route distance, and a route drawn on the map.' }],
        who: 'The owner and managers plan and archive routes. Other office staff who can see vehicles, such as accountants, can view them. People who can change trips choose the route on a trip.',
        purpose: [
          'A route is the road you want a truck to take between two places. You pick where the run starts and ends, Viking shows the possible roads on a map with their distance and driving time, and you save the one your drivers should follow.',
          'A saved route does nothing until it is set on a trip. Once a trip has a route, Viking compares the truck\u2019s GPS positions with that road while the truck is on the road, and raises an Off route alert when the truck is further from it than the distance you allowed. Use this for runs where a detour costs fuel or time, or where a particular road must be avoided.',
          'Routes are reusable. Plan each regular run once, for example depot to your biggest customer, and choose it on every trip that makes that run.',
        ],
        setup: {
          intro: 'Click Plan a route. The planner opens above the list, with the form on the left and a map on the right.',
          settings: [
            { name: 'From', meaning: 'Where the truck starts: a depot, a factory or a town. Type a name and pick the place from the suggestions.' },
            {
              name: 'Going through',
              meaning:
                'Optional towns the route must pass. Click Add a town on the way to add one; up to 3 can be added. Use it to force a particular road when the planner would otherwise choose a different one. Click Remove to take a town out.',
            },
            { name: 'To', meaning: 'Where the goods are delivered. Type a name and pick the place from the suggestions.' },
            {
              name: 'Choose the route the driver should follow',
              meaning:
                'Appears after you click Show routes. Each road found is listed with the highway it uses when known, its distance in km and the approximate driving time, and is drawn on the map in its own colour. When there is more than one, the first is marked Fastest. Pick one from the list or click its line on the map.',
            },
            { name: 'Name for this route', meaning: 'Filled in for you from the two places and the highway, for example "Cuttack to Bhubaneswar via NH16". You can change it. 2 to 120 characters.' },
            {
              name: 'Alert me when a truck goes off this route by more than',
              meaning:
                'How far from the road the truck may be before it counts as off the route. Four choices: 500 m (city roads), 1 km (most highway routes), 2 km (allows short detours), 5 km (only big departures). The form starts at 1 km, which suits most highway runs. Choose a larger distance if drivers regularly leave the highway for fuel or food at places you have not saved as geofences.',
            },
          ],
        },
        tasks: [
          {
            title: 'Plan and save a route',
            steps: [
              'Open Tracking → Routes and click Plan a route.',
              'In From, type the starting place and pick it from the suggestions.',
              'In To, type the delivery place and pick it from the suggestions.',
              'If the truck must pass a particular town, click Add a town on the way and pick that town.',
              'Click Show routes.',
              'Choose one of the routes in the list, or click its line on the map.',
              'Check Name for this route and choose the distance under Alert me when a truck goes off this route by more than.',
              'Click Save route.',
            ],
            note: 'If no road is found, the planner says so. Try a nearby town instead.',
          },
          {
            title: 'Set a route on a trip',
            steps: [
              'Open the trip.',
              'Find the section Route to follow.',
              'Under Choose a route, pick the route. Routes whose start and end match the trip\u2019s first pickup and last delivery are listed first and marked "matches this trip".',
              'Click Save route.',
            ],
            note: 'The section then shows the route on a small map with its distance, time and the off-route distance. To remove the route, choose No route and save.',
          },
          {
            title: 'Look at a saved route on the map',
            steps: ['Open Tracking → Routes.', 'Click Show on map on the route\u2019s row.', 'Click Hide map when you are done.'],
          },
          {
            title: 'Stop using a route',
            steps: ['Click Archive on the route\u2019s row.', 'To see archived routes again, tick Show archived.', 'Click Restore on an archived route to bring it back.'],
          },
        ],
        goodToKnow: [
          'A trip without a route is still tracked, but nobody is told if the truck takes a different road. The trip page says so.',
          'An Off route alert is raised only after two positions in a row are outside the allowed distance, so a single stray GPS reading does not raise one.',
          'A truck that is inside one of your geofences is not counted as off the route. A detour to an approved fuel station or a customer site is expected.',
          'One departure raises one alert. A new alert is possible only after the truck is back well inside the allowed distance.',
          'Only positions accurate to 200 metres or better are used for this check.',
          'The page offers no way to edit a saved route. To change the road or the off-route distance, plan a new route and archive the old one.',
          'The message on an Off route alert names the route and says how many kilometres away the truck was.',
        ],
      },
      {
        id: 'geofences',
        title: 'Geofences',
        where: 'Tracking → Geofences',
        path: '/geofences',
        images: [{ file: 'geofences.webp', caption: 'The list of saved places with their kind, size and which alerts each one raises.' }],
        who: 'The owner and managers add, change and archive geofences. Other office staff who can see vehicles, such as accountants, can view the list.',
        purpose: [
          'A geofence is a place that matters to your trucks, saved as a circle on the map: a depot or yard, a customer site, a fuel station, a checkpoint such as a toll plaza, or an area trucks must not enter. Once a place is saved, Viking knows when a truck is there.',
          'Geofences do three jobs. They can raise an Arrival alert when a truck enters and a Departure alert when it leaves, so the office knows a truck has reached the customer without phoning. They stop false alarms, because a truck standing inside a geofence never raises a Long stop alert and is never counted as off its route. And they appear on the Live fleet map, so you can see which trucks are at which place.',
          'Start with your own depot and your busiest customer sites, then add fuel stations you approve of and any areas that are out of bounds.',
        ],
        setup: {
          intro: 'Click Add geofence, or Edit on an existing one.',
          settings: [
            { name: 'Name', meaning: 'What you call the place, up to 120 characters, for example "Cuttack depot". If you leave it empty and search for a place, the name of that place is filled in.' },
            {
              name: 'Kind',
              meaning:
                'One of: Depot or yard (where trucks park and start trips), Customer site (loading or delivery point), Fuel station (approved pumps), Checkpoint (toll plaza, border or weighbridge), No-go area (always alerts when a truck enters), Other.',
            },
            { name: 'Customer', meaning: 'Shown only when Kind is Customer site. Optional: links the place to one of your customers. Leave it as Not linked if the site serves several.' },
            {
              name: 'Where is it?',
              meaning:
                'Search for the place by name and pick it from the suggestions, then click on the small map to move the centre to the exact spot, for example the gate. The circle is drawn on the map as you go, together with your other geofences.',
            },
            {
              name: 'How big is the place?',
              meaning:
                'The radius of the circle. Small is 200 m (a yard, fuel pump or toll plaza). Medium is 500 m (a factory, warehouse or depot) and is what a new geofence starts with. Large is 2 km (a port, mine or industrial area). Custom lets you type an exact radius in metres, from 50 to 50,000. Make it big enough to cover the whole site including the parking area, or trucks waiting outside the gate will count as having left.',
            },
            { name: 'Enter coordinates instead', meaning: 'Opens Latitude and Longitude boxes for when you have the exact coordinates and do not want to search or click.' },
            {
              name: 'When a truck arrives',
              meaning: 'Under Alerts. Ticked: an Arrival alert is raised each time a truck enters. For a No-go area this is always on and cannot be unticked.',
            },
            { name: 'When a truck leaves', meaning: 'Under Alerts. Ticked: a Departure alert is raised each time a truck leaves. Untick both boxes for places such as fuel stations where you only want to prevent Long stop alerts.' },
          ],
        },
        tasks: [
          {
            title: 'Add a geofence',
            steps: [
              'Open Tracking → Geofences and click Add geofence.',
              'Type a Name and choose the Kind.',
              'In Where is it?, search for the place and pick it from the suggestions.',
              'Click on the map to move the centre to the exact spot if needed.',
              'Choose a size under How big is the place?.',
              'Under Alerts, tick or untick When a truck arrives and When a truck leaves.',
              'Click Add geofence.',
            ],
            note: 'The button stays greyed out until the place has a position.',
          },
          {
            title: 'Change a geofence',
            steps: ['Click Edit on its row.', 'Change the name, kind, position, size or alerts.', 'Click Save changes.'],
            note: 'If someone else changed the same geofence while you had it open, Viking asks you to reload and try again.',
          },
          {
            title: 'Mark an area trucks must not enter',
            steps: ['Click Add geofence.', 'Choose No-go area as the Kind.', 'Set the position and a size that covers the whole area.', 'Click Add geofence.'],
            note: 'Every entry raises an alert worded "Entered a no-go area", whatever the tick boxes say.',
          },
          {
            title: 'Archive or restore a geofence',
            steps: ['Click Archive on its row. It stops raising alerts and disappears from the list.', 'To see it again, tick Show archived.', 'Click Restore to bring it back into use.'],
          },
        ],
        goodToKnow: [
          'The Alerts column in the list says arrival, departure, both or None for each place.',
          'A truck counts as having left only when it is 50 metres beyond the edge of the circle, so GPS wobble at the boundary does not produce a string of arrivals and departures.',
          'Only positions accurate to 200 metres or better are used to decide whether a truck is inside a geofence.',
          'A stop inside any geofence is never flagged as a Long stop, even when its own alerts are switched off.',
          'An archived geofence can be restored but not edited; restore it first.',
          'Your geofences are offered as places when you plan a route.',
          'Adding, changing, archiving and restoring geofences are recorded in the audit trail.',
        ],
      },
      {
        id: 'gps-connections',
        title: 'GPS connections',
        where: 'Tracking → GPS connections',
        path: '/connections',
        images: [{ file: 'gps-connections.webp', caption: 'The list of GPS connections with how the data arrives, the last result and whether each is active.' }],
        who: 'The owner and managers. A fleet owner who signs in can add connections too, and those only ever update that fleet owner\u2019s own trucks.',
        purpose: [
          'Before a truck can appear on the map, its positions have to reach Viking. There are two ways. The first is a tracker that sends its positions straight to Viking; that is registered on the truck\u2019s own page under GPS tracker. The second is a GPS connection, which brings in positions from a service that already collects them: a truck maker\u2019s system such as Tata Motors Fleet Edge, a GPS vendor\u2019s platform, or a gateway for the government-mandated AIS-140 trackers.',
          'A connection works in one of two directions. Either Viking fetches the latest positions from the provider every minute, using an address and key the provider gives you. Or the provider sends each position to an address Viking gives you. Which one applies depends on the provider you choose.',
          'Because every provider names its fields differently, you tell Viking where the truck number, latitude, longitude and time are in the provider\u2019s data. You can paste a sample from the provider and check that Viking reads it correctly and matches it to your trucks before the connection goes live.',
        ],
        setup: {
          intro: 'Click Add connection. The form has up to four parts: the provider, the provider\u2019s address and key (only when Viking fetches the data), where the values are in the provider\u2019s data, and a check against a sample.',
          settings: [
            {
              name: 'Provider',
              meaning:
                'The truck maker or tracking company the positions come from. Tata Motors Fleet Edge, Ashok Leyland i-Alert, BharatBenz, Eicher, Fleetx and WheelsEye each need the provider to give you API access first; the form says so. "Another GPS provider with an API" is for any provider Viking fetches from with your key. "Another GPS provider that can send to a web address" and "AIS-140 tracker, through your vendor\u2019s platform" are for providers that send each position to Viking. "Simulated provider" invents positions so you can try Viking before a real provider is connected. Under the box, Viking lists what it reads from that provider and what is not available through it.',
            },
            { name: 'Name', meaning: 'A name for your own use, 2 to 80 characters. Filled in from the provider and can be changed.' },
            {
              name: 'Whose trucks',
              meaning:
                'Shown to company staff when the company has fleet owners. Choose a fleet owner to limit the connection to that owner\u2019s trucks, or leave All company trucks. Choose the fleet owner when the provider account belongs to them.',
            },
            {
              name: 'Live locations address',
              meaning: 'Only when Viking fetches the data. The address the provider gives you that returns your trucks\u2019 current positions. It must start with https:// and must be reachable on the public internet.',
            },
            { name: 'Method', meaning: 'Only when Viking fetches the data. GET or POST, as the provider\u2019s documentation says. GET is the usual choice.' },
            {
              name: 'Key header and Prefix',
              meaning:
                'Only when Viking fetches the data. How the key is presented to the provider. They start as Authorization and "Bearer ", which is the most common arrangement. Change them only if the provider\u2019s documentation names a different header, such as x-api-key, in which case the prefix is usually left empty.',
            },
            { name: 'API key', meaning: 'Only when Viking fetches the data. The key or token the provider issued to you. It is encrypted before it is stored and nobody can read it back, including administrators.' },
            {
              name: 'List of positions',
              meaning:
                'Where the list of trucks sits inside the provider\u2019s data, for example data.vehicles. Use dots for fields inside other fields. Leave it empty if each message is a single position.',
            },
            {
              name: 'Truck identifier and Identifier is the',
              meaning:
                'The field that says which truck a position belongs to, and what that value is: Registration number, Chassis / VIN, or Device ID (IMEI). Registration number is the simplest because Viking already has it for every truck; spaces, dashes and capital letters are ignored when matching. Device ID matches the trackers registered on your trucks.',
            },
            { name: 'Latitude and Longitude', meaning: 'The fields that hold the position, for example location.latitude and location.longitude. Both are required.' },
            {
              name: 'Time of the fix and Time is given as',
              meaning:
                'The field that says when the position was taken, and its form: Date-time text (ISO 8601), Seconds since 1970, or Milliseconds since 1970. If the sample check shows the wrong date, this is the setting to change.',
            },
            { name: 'Speed (optional) and Speed unit', meaning: 'The field that holds the speed, and whether it is in km/h, knots or metres per second. Viking converts it to km/h. Without speed, Speeding and Long stop alerts cannot be raised for these trucks.' },
            { name: 'Heading (optional) and Ignition (optional)', meaning: 'The fields for the direction of travel and whether the engine is on, if the provider sends them. Leave empty otherwise.' },
            {
              name: 'Sample from the provider',
              meaning: 'Paste one response or message exactly as the provider sends it, then click Check mapping. The sample is used only for this check and is not stored.',
            },
          ],
        },
        tasks: [
          {
            title: 'Connect Tata Fleet Edge or another provider that Viking reads from',
            steps: [
              'Get the live locations address, the key and the field names from the provider.',
              'Open Tracking → GPS connections and click Add connection.',
              'Choose the provider, for example Tata Motors Fleet Edge.',
              'Under Provider API, fill in Live locations address and API key, and adjust Method, Key header and Prefix if the provider\u2019s documentation says so.',
              'Under Where the values are in the provider\u2019s data, fill in the field names.',
              'Paste a sample under Check with a sample and click Check mapping.',
              'When the check reads the positions and matches your trucks, click Add connection.',
            ],
            note: 'Viking then fetches positions every minute. The result appears in the list within two minutes.',
          },
          {
            title: 'Connect a provider that sends positions to Viking',
            steps: [
              'Click Add connection and choose AIS-140 tracker through a gateway or GPS vendor platform that can send webhooks.',
              'Fill in the field names and check them with a sample.',
              'Click Add connection.',
              'On the Connection added screen, click Copy next to the address, or next to the header line if your provider sends the token in a header.',
              'Paste it into your provider\u2019s settings so that it sends each position to that address.',
              'Click Done.',
            ],
            note: 'The token is shown only once. If it is lost, pause this connection and add a new one.',
          },
          {
            title: 'Check the field names against a sample',
            steps: [
              'In the Add GPS connection form, paste one response or message from the provider into Sample from the provider.',
              'Click Check mapping.',
              'Read the result: how many positions were read and how many matched a truck.',
              'Look at the list below. Each line shows the truck identifier, "matched" or "no matching truck", the position and the time.',
              'Fix any line shown in red, for example "latitude or longitude missing" or an unreadable time, by correcting the field names or the time setting, and check again.',
            ],
            note: '"No matching truck" means the identifier does not belong to any truck in Viking. Add the truck, or correct its registration or chassis number.',
          },
          {
            title: 'See whether a connection is healthy',
            steps: [
              'Open Tracking → GPS connections.',
              'Read the Last result column. "No data received yet" means nothing has arrived. A number of positions stored with a time means the last run worked. A message in red is the reason the last run failed.',
              'If a line starts "Not matched to a truck", it lists identifiers the provider sent that Viking could not match (the first five).',
            ],
            note: 'The column refreshes every minute.',
          },
          {
            title: 'Pause or resume a connection',
            steps: ['Click Pause on the connection\u2019s row. Its status changes to Paused and no more positions are taken from it.', 'Click Resume to start it again.'],
          },
          {
            title: 'Bring in odometer, fuel and engine data',
            steps: [
              'Click Edit on the connection\u2019s row (or fill this in while adding it).',
              'Under Vehicle data, if the provider sends it, type the field name for each value your provider really supplies: Odometer, Fuel level as a percentage, Fuel in litres, Engine speed, Engine temperature, Battery voltage, Engine hours.',
              'If the odometer is in metres, choose metres.',
              'Click Save changes.',
            ],
            note: 'Leave a box empty if the provider does not send that value. It then shows as not supplied on the live map, never as zero.',
          },
          {
            title: 'Test a connection',
            steps: [
              'Click Test now on the connection\u2019s row. This is offered for connections Viking fetches from, and for the simulated provider.',
              'Wait up to a minute. Last result shows "Testing now" and then the outcome.',
              'Click History to see what the provider returned: how many positions arrived, how many were for your trucks and how many were stored.',
            ],
            note: 'Testing a paused connection calls the provider but stores nothing, so you can check a key before switching the connection on.',
          },
          {
            title: 'Change a connection or replace its key',
            steps: [
              'Click Edit on the connection\u2019s row.',
              'Change the Name, the address, the field names or How often Viking asks.',
              'To replace the key, type it in New API key. Leave that box empty to keep the current key.',
              'Click Save changes.',
            ],
            note: 'Saving clears any wait after earlier failures, so Viking tries the provider again on its next round.',
          },
          {
            title: 'Disconnect a provider',
            steps: ['Click Disconnect on the connection\u2019s row and confirm.'],
            note: 'Viking stops collecting from that provider at once. Positions already stored are kept. This cannot be undone; add the connection again if you need it back.',
          },
          {
            title: 'Try Viking with the simulated provider',
            steps: [
              'Click Add connection and choose Simulated provider.',
              'Click Add connection. There is nothing else to fill in.',
              'Open Tracking → Live fleet after a minute or two. Trucks with no real tracker reporting start to move.',
              'Disconnect it when a real provider is connected.',
            ],
            note: 'Simulated positions are made up. They are marked "Simulated data" on the connection and "Simulated, not a real position" on the map, and they never replace a position from a real tracker or phone that reported in the last 30 minutes. Alerts are raised from them like any other position.',
          },
          {
            title: 'Register a tracker that sends straight to Viking',
            steps: [
              'Open the truck\u2019s page from the vehicle list and find the section GPS tracker.',
              'Click Register tracker.',
              'In Device ID, type the tracker\u2019s ID, usually the 15-digit IMEI on its label.',
              'In How it connects, choose Sends HTTP (OsmAnd protocol), Through a Traccar server (GT06, Teltonika and other TCP trackers), or Custom integration (Viking JSON).',
              'Add a Label if you want, for example "dashboard unit".',
              'Click Register tracker.',
              'Copy each setting shown on the Connect the tracker screen into the tracker or the Traccar server, then click I have copied the settings.',
            ],
            note: 'The token in those settings is shown only once. If it is lost, retire the tracker and register it again.',
          },
        ],
        goodToKnow: [
          'When a provider fails, Viking waits longer before each new try: 1, 2, 4 minutes and so on, up to an hour. If the provider refuses the key, Viking checks again every 15 minutes until the key is replaced. If the provider says Viking is asking too often, Viking waits as long as the provider asks.',
          'How often Viking asks can be set from every minute to every hour. Choose a longer interval if your provider limits requests.',
          'History keeps 14 days. For a provider that sends to Viking, only batches with a problem are listed.',
          'Viking accepts trackers and providers over HTTPS only. A tracker that speaks only TCP or UDP has to go through its vendor\u2019s platform.',
          'A fleet owner\u2019s connection only ever updates that fleet owner\u2019s trucks, whatever the provider sends.',
          'A truck has one active tracker at a time. Register tracker appears only when the truck has none; click Retire on the old one first. A retired tracker stops being accepted immediately.',
          'A Device ID is 4 to 40 letters, digits, dashes or underscores.',
          'Positions with a time more than 7 days in the past or more than 5 minutes in the future are not accepted, and neither is a position of exactly 0, 0, which trackers send when they have no fix.',
          'At most 2,000 positions are read from one response or message.',
          'Adding, pausing and resuming a connection are recorded in the audit trail.',
        ],
      },
      {
        id: 'phone-tracking',
        title: 'Tracking by the driver\u2019s phone',
        where: 'Driver app',
        who: 'Drivers and helpers on a trip, using the driver app. The office sees the result on Live fleet.',
        purpose: [
          'Not every truck has a working tracker, and hired trucks often have none. So that such a truck still appears on the map, the driver app can share the phone\u2019s location with the office while a trip is under way.',
          'Nothing has to be switched on in the office. As soon as a driver or helper has a trip that is under way, from Assigned until unloading is finished, the app starts collecting the phone\u2019s location and sends it every 30 seconds. On Live fleet the truck\u2019s Source then reads Driver phone.',
          'The truck\u2019s own tracker always comes first. If the tracker has reported in the last 10 minutes, the phone\u2019s positions are not used and the app tells the driver that the phone\u2019s location is not needed.',
        ],
        tasks: [
          {
            title: 'Share location during a trip (driver)',
            steps: [
              'Open the driver app while you have a trip under way.',
              'When the phone asks whether Viking may use your location, allow it.',
              'Check the bar under your name. "Sharing your location with the office while this trip is under way" means it is working, and the time it was last sent is shown.',
              'Tick Keep the screen on while driving so the location keeps updating. This box appears on phones that support it.',
              'Keep the app open on the screen while driving.',
            ],
          },
          {
            title: 'Fix a location problem on the phone',
            steps: [
              'If the bar says "Location is blocked", tap the lock icon next to the address in Chrome and allow Location.',
              'If the bar says "Your location is not available", turn on Location in the phone settings.',
              'If the bar says the truck\u2019s own GPS tracker is reporting, nothing needs to be done.',
            ],
          },
          {
            title: 'Check from the office that a phone is reporting',
            steps: ['Open Tracking → Live fleet.', 'Select the truck.', 'Look at Source. It reads Driver phone when the position came from the driver app.'],
          },
        ],
        goodToKnow: [
          'The app can read the location only while it is open on the screen. Location stops when the screen turns off, which is why the app offers to keep the screen on.',
          'A position is kept at least every 20 seconds, or sooner when the truck has moved 100 metres.',
          'Without signal the positions wait on the phone, up to the newest 1,000, and are sent when signal returns. When more than 5 are waiting the bar shows how many.',
          'Sharing stops by itself when unloading is finished, when the trip no longer has a truck, or when the tracker starts reporting again.',
          'Only the crew of the trip can send positions, and only for the truck on that trip.',
          'Phone positions are often less exact than a tracker\u2019s. Positions accurate only to more than 200 metres are shown as a rough fix and are not used for geofence or off-route alerts.',
        ],
      },
    ],
  },
  {
    id: 'driver-app',
    title: 'Driver app',
    intro:
      'The driver app is the part of Viking that drivers and helpers use on their own phones. It shows their trips, lets them record each stage, the goods, fuel and money spent, mark attendance, and call for help.',
    topics: [
      {
        id: 'driver-sign-in',
        title: 'Installing and signing in',
        where: 'Driver app',
        path: '/driver',
        images: [{ file: 'driver-sign-in.webp', caption: 'The sign-in screen of the driver app with Company code, Employee ID and PIN.' }],
        who: 'Drivers and helpers sign in. The owner or whoever manages People in the office creates their login and gives them the PIN.',
        purpose: [
          'The driver app runs in the phone\u2019s browser at your Viking address followed by /driver. It needs no app store. Once opened, it can be added to the home screen so that it opens like any other app.',
          'Drivers do not need an email address. They sign in with three things the office gives them: the Company code, their Employee ID and a 6-digit PIN. After the first sign-in they stay signed in on that phone.',
          'A login belongs to one phone. The first phone that signs in with the PIN becomes that driver\u2019s phone, and the same PIN is then refused on any other phone. This stops a PIN that has been overheard from being used by someone else.',
        ],
        setup: {
          intro: 'The login is created in the office under Team → People, with the Add driver button.',
          settings: [
            { name: 'Full name', meaning: 'The driver\u2019s or helper\u2019s name as it should appear on trips.' },
            { name: 'Employee ID', meaning: 'As on their ID card, for example D-0042. 2 to 20 letters, digits or hyphens. This is what they type when signing in.' },
            { name: 'Works as', meaning: 'Driver or Helper.' },
            { name: 'Mobile number', meaning: 'Optional 10-digit number. It is shown to the office on trips and on SOS and breakdown alerts, so it is worth filling in.' },
            { name: 'Branch', meaning: 'Shown when the company has branches. Optional.' },
          ],
        },
        tasks: [
          {
            title: 'Create a login for a driver or helper (office)',
            steps: [
              'Open Team → People and click Add driver. The form Add driver or helper opens.',
              'Fill in Full name and Employee ID, and choose Driver or Helper under Works as.',
              'Click Add and show PIN.',
              'Note the Company code, the Employee ID and the PIN from the card that appears, and give them to the person.',
              'Click I have noted the PIN.',
            ],
            note: 'The PIN is shown only at this moment. Viking keeps no readable copy, so if it is lost you give a new one.',
          },
          {
            title: 'Sign in for the first time (driver)',
            steps: [
              'On the phone, open the address the office gave you, ending in /driver.',
              'Type the Company code.',
              'Type your Employee ID.',
              'Type the 6-digit PIN.',
              'Tap Sign in.',
            ],
            note: 'The phone remembers the Company code and Employee ID for next time, and you stay signed in for up to 90 days.',
          },
          {
            title: 'Add the app to the home screen',
            steps: ['Open the driver app and sign in.', 'When the green bar "Add Viking to your home screen, so it opens like an app" appears, tap it.', 'Confirm when the phone asks.'],
            note: 'The bar appears only when the phone\u2019s browser offers to install the app.',
          },
          {
            title: 'Give a new PIN (office)',
            steps: ['Open Team → People.', 'Click New PIN on the driver\u2019s row.', 'Click Give a new PIN.', 'Give the new PIN to the driver and click I have noted the PIN.'],
            note: 'Use this when the driver forgot the PIN, changed or lost the phone, or the login is locked. The old PIN stops working at once, and the next phone that signs in with the new PIN becomes theirs.',
          },
          {
            title: 'Sign out',
            steps: ['Tap Sign out at the top right of the driver app.'],
          },
        ],
        goodToKnow: [
          'After 5 wrong PINs in a row the login is locked for 30 minutes. A correct PIN during that time is refused as well. The office can end the wait by giving a new PIN.',
          'A correct PIN typed on a different phone is refused but does not count as a wrong attempt.',
          'For any failed sign-in the app shows the same message, whether the company code, the Employee ID or the PIN was wrong.',
          'PINs are generated by Viking and are never easy ones such as 111111 or 123456.',
          'The Sign in button stays greyed out until all three boxes are filled and the PIN has 6 digits.',
          'Signing in needs an internet connection.',
          'Office staff do not use this screen. The link "Office staff sign in here" at the bottom leads to the office sign-in.',
        ],
      },
      {
        id: 'driver-trips',
        title: 'A driver\u2019s trips',
        where: 'Driver app',
        images: [
          { file: 'driver-home.webp', caption: 'The driver\u2019s home screen with today\u2019s attendance and the trips assigned to them.' },
          { file: 'driver-trip.webp', caption: 'One trip in the driver app, with the large button for the next stage, the stops and the goods.' },
        ],
        who: 'Drivers and helpers who are on the crew of a trip. Supervisors should know these steps so they can talk a driver through them.',
        purpose: [
          'The home screen, Your trips, lists the trips assigned to the driver that are under way, each with its trip number, the truck, the current stage and one line saying what to do now. Below it, Finished lists up to ten earlier trips.',
          'Opening a trip shows one large button for the next stage. The driver presses it as the work progresses: I have reached the pickup, Start loading, Loading is finished, Start the journey, I have reached the delivery point, Start unloading, Unloading is finished. Each press updates the trip in the office at once and saves the driver\u2019s location with it, so the office can see where each step was taken.',
          'The same screen is where the driver records what was loaded and what was delivered, with photos. The delivery record, with the receiver\u2019s name and photos, is what the office checks as proof of delivery before the trip is billed.',
        ],
        tasks: [
          {
            title: 'Open a trip and see what to do',
            steps: [
              'Open the driver app. Your trips lists the trips under way.',
              'Tap Refresh if a trip the office has just assigned is not there yet.',
              'Tap the trip.',
              'Read the customer, the goods and any note from the office at the top.',
              'Under Stops, tap Directions next to a pickup or delivery to open it in Google Maps.',
            ],
          },
          {
            title: 'Move the trip to the next stage',
            steps: ['Open the trip.', 'Read the line above the button; it says what to do now.', 'Tap the large button, for example I have reached the pickup.', 'Wait for the stage shown at the top to change.'],
            note: 'There is only ever one button, for the next stage, so stages cannot be skipped. The button appears only for people on the crew of that trip.',
          },
          {
            title: 'Record loading',
            steps: [
              'Open the trip and scroll to Goods and delivery.',
              'Tap Record loading.',
              'If the trip has more than one pickup, choose the Pickup stop.',
              'For each of the goods, enter the quantity that went on the truck under Good, and any under Damaged. Untick goods that were not loaded here.',
              'Tap Add photos and take photos of the load.',
              'Tick "The driver has checked and accepts these goods on the truck."',
              'Tap Save loading.',
            ],
            note: 'Record loading appears from the time the truck has reached the pickup, and only when the office has entered the goods for the trip.',
          },
          {
            title: 'Record delivery',
            steps: [
              'Open the trip and tap Record delivery under Goods and delivery.',
              'If the trip has more than one delivery, choose the Delivery stop.',
              'For each of the goods, enter what the receiver accepted under Good, what was Damaged and what they Refused.',
              'Add a condition note where something was wrong.',
              'Tap Add photos and take photos of the delivered goods and the signed paper.',
              'In Received by, type the name of the person who signed for the goods.',
              'Tap Save delivery.',
            ],
            note: 'Anything missing between what was loaded and what was delivered is worked out automatically and opens a case for the office under Discrepancies.',
          },
          {
            title: 'Finish the trip',
            steps: ['After the delivery is recorded, tap Unloading is finished.', 'The trip shows "Trip done. The office will check the delivery." and moves to Finished on the home screen.'],
            note: 'The proof of delivery line on the trip reads Waiting for verification until the office verifies or disputes it.',
          },
        ],
        goodToKnow: [
          'A driver sees only their own trips. When none is assigned, the screen says so and the trip appears once the office assigns one.',
          'The driver cannot add or change the list of goods on a trip; the office does that. The driver records quantities against it.',
          'Record delivery appears only after a loading has been recorded, and from the time the journey has started.',
          'Up to 10 photos can be added at a time. Photos are made smaller on the phone before they are sent, and the place and time they were taken are saved with them.',
          'Save loading stays greyed out until the driver ticks the acceptance box. Save delivery stays greyed out until Received by is filled in.',
          'If the office changes the trip at the same moment the driver presses a stage button, the app shows a message and reloads the trip. Press the button again.',
          'Fuel filled, Money spent and the Trouble on the road section are on the same trip screen; see the next topics.',
        ],
      },
      {
        id: 'driver-fuel-expenses',
        title: 'Fuel and expenses from the road',
        where: 'Driver app',
        who: 'Drivers and helpers on the crew of a trip. The office approves what they record.',
        purpose: [
          'Drivers pay for diesel, tolls, parking and loading charges on the road. Recording each one on the phone when it happens means the office sees the cost against the right trip straight away, without waiting for a bundle of slips at the end of the month.',
          'The trip screen has two buttons for this while the trip is under way and after unloading is finished: Fuel filled and Money spent. Everything recorded here goes to the office, which approves or rejects it under Payments → Fuel and expenses.',
        ],
        setup: {
          intro: 'The fields on the two forms.',
          settings: [
            { name: 'Litres, Price per litre (₹) and Amount paid (₹)', meaning: 'On Record fuel. Amount paid is worked out from the other two and can be corrected. It must agree with litres times price to within ₹5 or 2 percent, whichever is larger, or the fill is not accepted.' },
            { name: 'Fuel', meaning: 'Diesel, Petrol, CNG, LNG or AdBlue. Starts as Diesel.' },
            { name: 'Odometer (km)', meaning: 'The reading on the truck\u2019s meter at the pump. Optional, but it is what lets the office work out mileage, so ask drivers to fill it in.' },
            { name: 'Filled at', meaning: 'Date and time of the fill. Starts as now and cannot be in the future.' },
            { name: 'Pump and Receipt number', meaning: 'Optional. The name of the fuel station and the number on the slip.' },
            { name: 'Tank filled to the top', meaning: 'Ticked by default. Untick when only part of the tank was filled.' },
            {
              name: 'Kind',
              meaning: 'On Add expense. One of: Toll, Parking, Loading charges, Unloading charges, Driver allowance, Helper allowance, Repair, Police or RTO, Weighbridge, Other.',
            },
            { name: 'Amount (₹), When and Details', meaning: 'The amount spent, when it was spent (not in the future) and an optional description.' },
            { name: 'Paid by', meaning: 'Driver, in cash; Company; FASTag; or Fleet owner. Starts as Driver, in cash.' },
            { name: 'Bill this to the customer', meaning: 'Tick when the charge is to be recovered from the customer. Leave unticked if unsure; the office decides.' },
          ],
        },
        tasks: [
          {
            title: 'Record a fuel fill',
            steps: [
              'Open the trip in the driver app.',
              'Tap Fuel filled.',
              'Enter Litres and Price per litre (₹). Amount paid (₹) fills in by itself; correct it if the slip says otherwise.',
              'Enter the Odometer (km) reading.',
              'Fill in Pump and Receipt number if you have them.',
              'Tap Save fill.',
            ],
            note: 'Fuel filled appears only when the trip has a truck.',
          },
          {
            title: 'Record money spent',
            steps: ['Open the trip in the driver app.', 'Tap Money spent.', 'Choose the Kind, for example Toll.', 'Enter the Amount (₹).', 'Choose who paid under Paid by.', 'Add Details if useful.', 'Tap Save expense.'],
          },
        ],
        goodToKnow: [
          'Both buttons appear only for the crew of the trip, from the time the trip is assigned until after unloading is finished.',
          'Fuel and expenses need signal. They cannot be saved for sending later.',
          'What the driver records waits for approval in the office. Only approved amounts count towards the cost of the trip.',
          'The person who recorded a fill cannot approve it themselves.',
          'A fill is limited to 2,000 litres and ₹500 per litre.',
        ],
      },
      {
        id: 'driver-attendance',
        title: 'Attendance from the phone',
        where: 'Driver app',
        who: 'Drivers and helpers. The office sees the result under Team → Attendance and decides leave requests.',
        purpose: [
          'The top of the driver\u2019s home screen has a card called Attendance today with one large button. The driver taps Check in at the start of the day and Check out at the end. The times go straight to the office attendance record, so nobody has to mark the driver present by hand.',
          'From the same card the driver can open Leave, see how many days of each kind of leave are left this year, ask for leave and follow what the office decided.',
        ],
        tasks: [
          {
            title: 'Check in and check out',
            steps: ['Open the driver app.', 'On the Attendance today card, tap Check in.', 'At the end of the day, open the app again and tap Check out.'],
            note: 'The card then shows the time of each. Each can be done once a day.',
          },
          {
            title: 'Ask for leave',
            steps: [
              'Tap Leave on the Attendance today card.',
              'Choose the Kind of leave: Casual leave, Sick leave, Earned leave or Unpaid leave.',
              'Choose the First day and, for more than one day, the Last day.',
              'Read the line that says how many days this uses.',
              'Type the Reason.',
              'Tap Send to the office.',
            ],
            note: 'The request appears under Your requests as Waiting for the office until someone in the office approves it or turns it down.',
          },
          {
            title: 'Follow or cancel a request',
            steps: ['Tap Leave on the Attendance today card.', 'Look under Your requests for the status: Waiting for the office, Approved, Turned down or Cancelled.', 'Tap Cancel this request to withdraw one.'],
            note: 'A request can be cancelled while it is waiting, or after approval as long as the leave has not started.',
          },
        ],
        goodToKnow: [
          'When the office has already marked the day, the card says so, for example "The office marked you absent". On a day of approved leave it says "You are on approved leave today" and there is no Check in button.',
          'Sundays are not counted as leave days.',
          'A request can cover at most 60 days, cannot overlap leave already asked for, and cannot use more days than are left for that kind of leave.',
          'Attendance needs signal. Without it the card is not shown, so that it does not get in the way of the trips.',
          'Leave that has already started cannot be cancelled from the phone; the office corrects the attendance instead.',
        ],
      },
      {
        id: 'driver-sos-breakdown',
        title: 'SOS and breakdown',
        where: 'Driver app',
        who: 'Drivers and helpers on the crew of a trip. The office receives the alert.',
        purpose: [
          'At the bottom of the trip screen is a section called Trouble on the road with two controls. Report a breakdown tells the office that the truck cannot go on and lets the driver say what is wrong. SOS is for danger: an accident, a threat or a medical emergency.',
          'Both reach the office immediately as an alert under Tracking → Alerts, with the driver\u2019s name, phone number when the office has it, the truck, the trip and the driver\u2019s location. An SOS also puts a red bar across the top of every office page until someone acknowledges it. If you have set up WhatsApp alerts for these kinds, the people on the rule are messaged straight away.',
        ],
        tasks: [
          {
            title: 'Report a breakdown',
            steps: [
              'Open the trip in the driver app and scroll to Trouble on the road.',
              'Tap Report a breakdown.',
              'Under What is wrong?, type a few words, for example "tyre burst" or "engine overheating".',
              'Tap Tell the office.',
            ],
            note: 'The app confirms with "Breakdown reported to your office" and says whether the location was sent with it.',
          },
          {
            title: 'Send an SOS',
            steps: [
              'Open the trip in the driver app and scroll to Trouble on the road.',
              'Press the red button SOS: press and hold, and keep it pressed for two seconds. It shows Keep holding while it fills.',
              'Wait for the message "SOS sent to your office".',
              'If you are in danger, also call 112.',
            ],
            note: 'Letting go before two seconds cancels it. This is deliberate, so that a phone in a pocket cannot raise an SOS.',
          },
          {
            title: 'Handle it in the office',
            steps: ['Click Open alerts on the red bar, or open Tracking → Alerts.', 'Call the driver using the number in the alert.', 'Click Open in maps to see where the driver is.', 'Acknowledge the alert with a note once help is arranged.'],
          },
        ],
        goodToKnow: [
          'The section appears only for the crew of the trip, when the trip has a truck, from the time the trip is assigned until after unloading is finished.',
          'Both need signal. If the message cannot be sent, the app says "It was not sent. If there is no signal, call your office."',
          'If the phone cannot read its location, the alert is still sent, and the app tells the driver to call the office and say where they are.',
          'Pressing again within five minutes counts as the same alarm, so the office does not receive duplicates.',
          'A breakdown note can be up to 500 characters.',
          'Every SOS and breakdown is recorded in the audit trail with the driver\u2019s name.',
        ],
      },
      {
        id: 'driver-offline',
        title: 'Working without signal',
        where: 'Driver app',
        who: 'Drivers and helpers. Supervisors should know what does and does not work without signal.',
        purpose: [
          'Trucks spend a lot of time where there is no mobile signal. The driver app is built so that the most important action, moving a trip to its next stage, still works there. The step is saved on the phone with the time and place it was pressed, and sent to the office by itself when signal returns.',
          'The app also keeps the last copy it loaded of the trip list and of each trip the driver has opened, so the driver can still read the stops, the goods and the office\u2019s note without signal.',
          'Other actions do need signal: photos, loading and delivery records, fuel, expenses, attendance, SOS and breakdown reports. The app says so in a yellow bar when the phone is offline.',
        ],
        tasks: [
          {
            title: 'Record a stage without signal',
            steps: [
              'Open the trip. The yellow bar at the top says No signal.',
              'Tap the stage button as usual, for example Start the journey.',
              'The stage changes on the screen straight away and the message "Saved on this phone. It will be sent when there is signal." appears.',
              'Carry on. The yellow bar shows how many steps are saved on the phone.',
            ],
            note: 'Nothing more is needed. When signal returns, the saved steps are sent in the order they were pressed and the bar disappears.',
          },
          {
            title: 'When a saved step is not accepted',
            steps: [
              'A red box appears: "Some saved steps were not accepted. Call your office", followed by the trip number and the reason.',
              'Call the office and tell them which step it was.',
              'Tap Close to dismiss the box.',
            ],
            note: 'This happens when the trip was changed in the office in the meantime, for example cancelled, so the step no longer fits.',
          },
          {
            title: 'See in the office that a step was recorded without signal',
            steps: ['Open the trip in the office.', 'Look at the note on that step. It reads "Recorded on the phone at" followed by the date and time, and "without signal".'],
            note: 'The step carries the time the driver pressed the button, not the time it reached the office.',
          },
        ],
        goodToKnow: [
          'Saved steps are sent as soon as the phone is back online, and the app also tries every 30 seconds while it is open. The app has to be opened for them to go.',
          'The office still checks every saved step when it arrives. A step that is no longer possible is reported to the driver, never forced through.',
          'A saved step that reaches the office more than a week after it was pressed is not accepted.',
          'Location points collected for tracking also wait on the phone without signal, up to the newest 1,000.',
          'A trip the driver has never opened with signal cannot be opened without it; there is no saved copy yet.',
          'Signing in for the first time needs signal.',
          'For an emergency without signal, the driver should phone the office, and 112 if in danger.',
        ],
      },
    ],
  },
];

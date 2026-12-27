import type { GuideSection } from './types.js';

export const startSections: GuideSection[] = [
  {
    id: 'getting-started',
    title: 'Getting started',
    intro:
      'How to sign in, how the menu is laid out, and the two pages most office users open first: the Overview and the Inbox.',
    topics: [
      {
        id: 'signing-in',
        title: 'Signing in',
        who: 'Everyone who works in the office: the company administrator, managers, accountants, and fleet owners who have been given a login. Drivers and helpers do not use this page; they use the driver app.',
        purpose: [
          'Office users sign in with their email address and a password. You cannot register yourself. Your company administrator invites you, and Viking sends an invitation email with a temporary password.',
          'The first time you sign in with the temporary password, Viking asks you to choose your own password before it lets you in. After that you sign in with your email and the password you chose.',
          'If you forget your password you can set a new one yourself from the sign-in page. Viking emails a code to your address and you use that code to choose a new password.',
        ],
        setup: {
          intro: 'There is only one thing to choose here: your own password.',
          settings: [
            {
              name: 'New password',
              meaning:
                'The password you will use from now on. It must have at least 10 characters, with upper and lower case letters and a number. Choose something you do not use on any other website.',
            },
          ],
        },
        tasks: [
          {
            title: 'Sign in for the first time',
            steps: [
              'Open the invitation email from Viking and note the temporary password.',
              'Open Viking in your browser. You see the "Sign in" page.',
              'Type your email address in "Email" and the temporary password in "Password".',
              'Press "Sign in".',
              'On the "Choose your password" page, type your own password in "New password".',
              'Press "Save password and continue".',
            ],
            note: 'If your account handles money or manages users, Viking next asks you to set up two-step sign-in. See the next topic.',
          },
          {
            title: 'Sign in on any other day',
            steps: [
              'Open Viking in your browser.',
              'Type your email address and your password.',
              'Press "Sign in".',
              'If you are asked for a code, open your authenticator app, type the 6-digit code it shows for Viking in "Code", and press "Verify".',
            ],
          },
          {
            title: 'Set a new password when you have forgotten it',
            steps: [
              'On the "Sign in" page, press "Forgot your password?".',
              'Type your email address and press "Email me a code".',
              'Open the email from Viking and note the code.',
              'On the "Set a new password" page, type the code in "Code".',
              'Type your new password in "New password".',
              'Press "Change password".',
              'Sign in with your email and the new password.',
            ],
            note: 'After the change you see the message "Password changed. Sign in with your new password."',
          },
          {
            title: 'Sign out',
            steps: [
              'On a computer, look at the bottom of the side menu, under your email address.',
              'Press "Sign out". On a phone, "Sign out" is at the top right of the screen.',
            ],
          },
        ],
        goodToKnow: [
          'If the email or the password is wrong, Viking says "The email or password is not correct." It does not say which of the two is wrong.',
          'After too many wrong attempts Viking asks you to wait a few minutes before trying again.',
          'A code sent by email expires. If Viking says the code has expired, press "Forgot your password?" again to get a new one.',
          'If you were invited but never signed in and the temporary password no longer works, ask your company administrator to press "Resend invitation" on the People page. You receive a new temporary password.',
          'Drivers and helpers sign in on the driver app with a company code, an Employee ID and a PIN. The sign-in page has a link, "Open the driver app", for them.',
          'A login that has been disabled on the People page cannot be used until it is enabled again.',
        ],
      },
      {
        id: 'two-step-sign-in',
        title: 'Two-step sign-in with an authenticator app',
        who: 'Anyone whose account can issue or cancel invoices, record customer payments, approve fleet-owner settlements, export to Tally, verify savings, invite users or change roles. With the built-in roles this means the company administrator and accountants. The Viking platform administrator is also asked.',
        purpose: [
          'Two-step sign-in adds a second check after your password: a 6-digit code from an authenticator app on your phone. Even if someone learns your password, they cannot sign in without your phone.',
          'Viking asks for it only on accounts that handle money, accounts or who can do what. The page explains it this way: your account can issue invoices, record payments, approve settlements or manage users, so it needs a second step at sign-in.',
          'You set it up once. From then on every sign-in asks for the code the app shows for Viking.',
        ],
        setup: {
          intro:
            'You need an authenticator app on your phone, such as Google Authenticator or Microsoft Authenticator. Install it before you start.',
          settings: [
            {
              name: 'QR code',
              meaning:
                'The square code shown on the "Set up two-step sign-in" page. Scanning it with the authenticator app adds an entry for Viking to the app.',
            },
            {
              name: "Can't scan? Enter this key instead",
              meaning:
                'A long key shown under the QR code. Use it when your phone cannot scan: in the authenticator app choose to enter a key by hand and type this key.',
            },
            {
              name: 'Code',
              meaning:
                'The 6-digit code the app shows for Viking. The code changes every short while, so type the one on the screen at that moment.',
            },
          ],
        },
        tasks: [
          {
            title: 'Set up two-step sign-in',
            steps: [
              'Sign in with your email and password. If your account needs it, Viking shows the "Set up two-step sign-in" page.',
              'Open the authenticator app on your phone and choose to add an account.',
              'Scan the QR code on the screen, or type the key shown under it.',
              'Type the 6-digit code the app now shows for Viking in "Code".',
              'Press "Turn on two-step sign-in".',
            ],
            note: 'Viking opens straight away. At your next sign-in you will be asked for a code after your password.',
          },
          {
            title: 'Sign in with a code',
            steps: [
              'Type your email and password and press "Sign in".',
              'On the "Enter your code" page, open your authenticator app.',
              'Type the 6-digit code shown for Viking in "Code".',
              'Press "Verify".',
            ],
          },
        ],
        goodToKnow: [
          'Until the setup is finished, such an account cannot open any page in Viking. The only other choice on the setup page is "Sign out".',
          'If Viking says "That code is not correct. Check the time on your phone and try the newest code.", make sure your phone sets its time automatically and type the latest code.',
          'The rule follows what the account may do, not the name of the role. If you give a role such as Manager the right to issue invoices or invite users on the Roles page, people with that role will be asked to set up two-step sign-in too.',
          'Drivers and helpers sign in with a PIN and are never asked for a code. For that reason they cannot be given roles that handle money or users.',
        ],
      },
      {
        id: 'finding-your-way',
        title: 'Finding your way around',
        images: [
          {
            file: 'menu.webp',
            caption: 'The side menu, with Overview and Inbox at the top and the other pages grouped under headings.',
          },
        ],
        who: 'Everyone who signs in on the website.',
        purpose: [
          'Every page in Viking is reached from the menu. On a computer the menu is the dark panel on the left. At its top you see the name of your company and your own name. At its bottom you see your email address and "Sign out".',
          '"Overview" and "Inbox" sit at the top of the menu without a heading. The rest of the pages are grouped under eight headings: Trips, Tracking, Customers, Payments, Vendors, Fleet, Reports and Team.',
          'You only see the pages you are allowed to use. An accountant, a manager and a fleet owner each see a different, shorter menu. A heading with no pages for you is not shown at all.',
        ],
        setup: {
          intro: 'The headings and the pages under each of them, for someone who may see everything.',
          settings: [
            { name: 'Trips', meaning: 'Trips, Regular bookings and Discrepancies.' },
            { name: 'Tracking', meaning: 'Live fleet, Alerts, WhatsApp alerts, Routes, Geofences and GPS connections.' },
            { name: 'Customers', meaning: 'Customers, Quotations and Rate cards.' },
            { name: 'Payments', meaning: 'Invoices, Receivables, Fuel and expenses, Revenue protection and Tally.' },
            { name: 'Vendors', meaning: 'Fleet owners and Settlements.' },
            { name: 'Fleet', meaning: 'Vehicles, Maintenance, Tyres and Stock.' },
            { name: 'Reports', meaning: 'Profitability, Scorecards, Savings and ROI.' },
            { name: 'Team', meaning: 'My attendance, Attendance, People, Roles and Audit trail.' },
          ],
        },
        tasks: [
          {
            title: 'Open a page on a computer',
            steps: [
              'Press a heading in the side menu, for example "Payments". The heading opens and shows its pages.',
              'Press the page you want, for example "Invoices".',
              'Press the heading again when you want to close it.',
            ],
            note: 'You can keep several headings open at the same time. The page you are on is marked with a coloured bar on its left.',
          },
          {
            title: 'Open a page on a phone',
            steps: [
              'Look at the row under the Viking bar at the top. It shows Overview, Inbox and the headings. Slide the row sideways to see them all.',
              'Tap a heading. A second row appears with the pages under that heading.',
              'Tap the page you want.',
            ],
            note: 'A phone shows the pages of one heading at a time. Tap the same heading again to hide its pages.',
          },
          {
            title: 'See how much is waiting for you',
            steps: [
              'Look at "Inbox" in the menu.',
              'Read the number beside it. It is the count of items waiting for you. On a phone it is shown in brackets after the word Inbox.',
            ],
            note: 'When more than 99 items are waiting the menu shows "99+". When nothing is waiting there is no number.',
          },
        ],
        goodToKnow: [
          'Help, at the bottom of the menu, opens this guide. Use the search box to find a word such as invoice, PIN or geofence, and Print or save as PDF to keep a copy.',
          'Viking remembers which headings you left open, on that browser. On another computer or browser the menu starts closed.',
          'When you reach a page from a link, for example from the Inbox, the heading it belongs to opens by itself so you can see where the page sits.',
          'If the menu is longer than your screen, it scrolls inside the dark panel.',
          'People who may use six pages or fewer see them as one plain list without headings.',
          'Fleet owners see their own name at the top of the menu with the line "Fleet owner with" and the name of the transport company. They do not see Overview or Inbox.',
          'The menu is not printed. When you print a page, only the page itself appears on paper.',
        ],
      },
      {
        id: 'overview',
        title: 'Overview',
        where: 'Overview',
        path: '/',
        images: [
          {
            file: 'overview.webp',
            caption: 'The Overview page with the fleet counts, the business figures for the period, and the documents that expire soon.',
          },
        ],
        who: 'Office staff of the transport company. The fleet counts and expiring documents are shown to people who may view vehicles. The "Business" part is shown only to people who may view reports, which with the built-in roles means the company administrator, managers and accountants. Fleet owners do not have this page.',
        purpose: [
          'The Overview is the first page after signing in. It greets you by name and answers three questions: how many trucks are available today, how the business is doing in the chosen period, and which vehicle documents are about to expire.',
          'The four large numbers at the top count your fleet as it stands now: "Vehicles in the fleet", "Available now", "On a trip" and "Off the road". "Off the road" counts trucks under maintenance or broken down, and turns red when it is not zero.',
          'The "Business" part shows money for a period you choose, compares it with the period just before, lists what needs your attention, and shows the trips that lost money and your top customers. Each line under "Needs your attention" is a link to the page where you deal with it.',
        ],
        setup: {
          intro: 'The only thing to choose is the period for the "Business" figures. The page opens on "This month".',
          settings: [
            { name: 'This month', meaning: 'From the first day of the current month up to today. This is what the page shows when you open it.' },
            { name: 'Last month', meaning: 'The whole of the previous calendar month.' },
            { name: 'This financial year', meaning: 'From 1 April up to today.' },
            { name: 'From', meaning: 'The first day of a period of your own choice. It cannot be later than the "To" date.' },
            { name: 'To', meaning: 'The last day of a period of your own choice. It cannot be earlier than "From" or later than today.' },
          ],
        },
        tasks: [
          {
            title: 'Check the fleet at the start of the day',
            steps: [
              'Open "Overview" from the menu.',
              'Read "Available now" to see how many trucks can take a trip.',
              'Read "On a trip" to see how many are assigned, loading, on the road or unloading.',
              'If "Off the road" is red, open Fleet → Vehicles to see which trucks are under maintenance or broken down.',
            ],
          },
          {
            title: 'See how the business did in a period',
            steps: [
              'Under "Business", press "This month", "Last month" or "This financial year", or set your own "From" and "To" dates.',
              'Read the four figures: revenue from delivered trips, contribution with its margin, the amount invoiced with the number of invoices, and "Collected".',
              'Read the small line under each figure. It shows the change in percent "on the period before".',
              'Read the sentence below the figures for what customers owe today and the fuel bought in the period.',
              'Press "See profitability" for the full report.',
            ],
          },
          {
            title: 'Act on what needs your attention',
            steps: [
              'Look at the list under "Needs your attention".',
              'Press a line, for example the one about delivered trips to invoice. Viking opens the page where that work is done.',
              'Finish the work there and come back to the Overview.',
            ],
            note: 'The list can show delivered trips to invoice, money overdue from customers, fuel and expense entries to approve, fleet-owner settlements to pay, settlement drafts to approve and open goods discrepancies. When none of these apply it says "Nothing waiting."',
          },
          {
            title: 'Find trips that lost money',
            steps: [
              'Choose the period under "Business".',
              'Look at "Trips that lost money". Each line shows the trip number, the lane and the loss in red.',
              'Press a trip to open it and see its costs.',
            ],
            note: 'This list appears only when at least one trip in the period lost money.',
          },
          {
            title: 'Renew documents before they expire',
            steps: [
              'Scroll to "Documents expiring in the next 30 days".',
              'Read the last column. It shows how many days are left, or "Expired".',
              'Press the number plate to open that vehicle and record the renewed document.',
            ],
          },
        ],
        goodToKnow: [
          'The fleet numbers are counted from your vehicle list at that moment. Inactive vehicles are left out of "Vehicles in the fleet".',
          'The percentage under a figure is shown only when the period before has a figure to compare with.',
          '"Top customers" shows the customer, the number of trips, the revenue and the margin for the chosen period. A negative margin is shown in red.',
          'If you have not added any vehicle yet, the page shows "Start by adding your fleet" with a link to the Vehicles page.',
          'The Overview only shows information. Nothing can be changed on this page.',
        ],
      },
      {
        id: 'inbox',
        title: 'Inbox',
        where: 'Inbox',
        path: '/inbox',
        images: [
          {
            file: 'inbox.webp',
            caption: 'The Inbox, with the waiting work grouped by kind and a "See all" link on each group.',
          },
        ],
        who: 'Office staff of the transport company. Each person sees only the groups they are allowed to act on. Fleet owners and the platform administrator do not have an inbox.',
        purpose: [
          'The Inbox collects everything that is waiting on you, across trips, costs, billing and the fleet, on one page. Instead of opening each page to look for pending work, you start here and open an item to act on it.',
          'The work is grouped by kind. Each group has a title with the number of items in brackets, one line that says what you are expected to do, the total amount where money is involved, and a "See all" link to the page where the work is done.',
          'The number beside "Inbox" in the menu is the total of all groups, so you can see from any page whether something new has arrived.',
        ],
        setup: {
          intro:
            'There is nothing to configure. Which groups you see depends on what your role allows. These are the groups Viking can show.',
          settings: [
            {
              name: 'Fuel and expenses to approve',
              meaning: 'Fuel bills and expenses waiting for approval. Shown to people who may approve fuel and expenses. Entries you recorded yourself are not listed for you.',
            },
            {
              name: 'Deliveries to verify',
              meaning: 'Trips that have been unloaded and need their proof of delivery checked so that they can be invoiced. Shown to people who may verify proof of delivery.',
            },
            {
              name: 'Goods discrepancies to settle',
              meaning: 'Shortages, damage and excess that are open or being investigated. Shown to people who may verify proof of delivery.',
            },
            {
              name: 'Delivered trips not yet invoiced',
              meaning: 'Verified deliveries that are not yet on a draft invoice. Shown to people who may prepare invoices.',
            },
            {
              name: 'Draft invoices to issue',
              meaning: 'Draft invoices waiting to be checked and issued. Shown to people who may issue invoices.',
            },
            {
              name: 'Fleet-owner settlements',
              meaning: 'Settlement drafts prepared by someone else that wait for approval, and approved settlements that are not yet paid. Shown to people who may approve settlements.',
            },
            {
              name: 'Savings to verify',
              meaning: 'Savings baselines to approve and savings that someone else validated. Shown to people who may verify savings.',
            },
            {
              name: 'Alerts to acknowledge',
              meaning: 'Open alerts from tracking, such as speeding, a long stop, no signal, leaving the planned route, SOS or a breakdown. Shown to people who may acknowledge alerts.',
            },
            {
              name: 'Tyres to change',
              meaning: 'Fitted tyres with low tread, or that are wearing out or past their expected life. Shown to people who may record maintenance.',
            },
            {
              name: 'Unbilled money to check',
              meaning: 'Cases of money earned but not billed that nobody has confirmed or dismissed yet. Shown to people who may act on revenue protection.',
            },
            {
              name: 'Leave to decide',
              meaning: 'Leave requests from your staff that wait for an answer. Your own request is not listed for you. Shown to people who may decide leave.',
            },
            {
              name: 'Truck papers and services',
              meaning: 'Vehicle documents that have expired or run out within 15 days, and services that are overdue. Shown to people who may edit vehicles.',
            },
          ],
        },
        tasks: [
          {
            title: 'Work through your inbox',
            steps: [
              'Open "Inbox" from the menu.',
              'Read the title of the first group and the line under it. The line tells you what to do.',
              'Press an item. Viking opens the page, trip, invoice, settlement or vehicle it belongs to.',
              'Do the work there, for example approve the fuel bill or issue the invoice.',
              'Come back to the Inbox and take the next item.',
            ],
            note: 'An item leaves the Inbox once the work is done.',
          },
          {
            title: 'See every item of one kind',
            steps: [
              'Find the group you want.',
              'Press "See all" at the top right of the group, or "See them all" at its bottom.',
            ],
            note: 'A group lists up to 8 items. When there are more, the last line says how many more there are.',
          },
        ],
        goodToKnow: [
          'Nobody is asked to approve their own work. Fuel and expenses you recorded, settlements you prepared, savings you validated and your own leave request are left out of your inbox, and Viking also refuses the approval if you try it on the page itself.',
          'The Inbox refreshes by itself every two minutes while it is open, and so does the number in the menu.',
          'The amount shown at the top of a group is the total of all its items, not only the ones listed.',
          'When there is nothing to do the page says "Nothing is waiting on you".',
        ],
      },
    ],
  },
  {
    id: 'team',
    title: 'Team',
    intro:
      'Attendance and leave for your staff, the logins of everyone who signs in for your company, what each role may do, and the record of every change.',
    topics: [
      {
        id: 'my-attendance',
        title: 'My attendance',
        where: 'Team → My attendance',
        path: '/my-attendance',
        images: [
          {
            file: 'my-attendance.webp',
            caption: 'My attendance, with the check-in box for today, the leave left for the year, your leave requests and this month day by day.',
          },
        ],
        who: 'The company’s own office staff: with the built-in roles, the company administrator, managers and accountants. Fleet owners do not have this page.',
        purpose: [
          'This page is your own attendance record. You check in when you start work and check out when you finish, and Viking keeps the times.',
          'It is also where you ask for leave. You see how many days of casual, sick and earned leave you have left this year, every request you have made, and the answer your manager gave.',
          'The table "This month" lists each recorded day with its status, your check-in and check-out time and any note, newest first.',
        ],
        setup: {
          intro: 'The form "Ask for leave" has four fields.',
          settings: [
            {
              name: 'Kind of leave',
              meaning:
                'Casual leave, Sick leave, Earned leave or Unpaid leave. The line under the field shows how many days of that kind you have left this year. Unpaid leave does not use your leave balance.',
            },
            {
              name: 'First day',
              meaning: 'The first day you will be away. It cannot be more than 45 days in the past.',
            },
            {
              name: 'Last day',
              meaning:
                'The last day you will be away. It cannot be before the first day, and it must be in the same calendar year. For one day of leave, choose the same date in both fields.',
            },
            {
              name: 'Reason',
              meaning: 'A short reason, at least 3 characters. The person who decides your leave reads it.',
            },
          ],
        },
        tasks: [
          {
            title: 'Check in and check out',
            steps: [
              'Open Team → My attendance when you start work.',
              'In the box "Today", press "Check in". The box now shows the time you checked in.',
              'When you finish work, open the page again and press "Check out".',
            ],
            note: 'Checking in marks you "Present" for the day. You can check in once and check out once in a day.',
          },
          {
            title: 'Ask for leave',
            steps: [
              'Press "Ask for leave" at the top of the page.',
              'Choose the "Kind of leave".',
              'Set the "First day" and the "Last day".',
              'Read the line that says how many days the request uses.',
              'Type the "Reason".',
              'Press "Send request".',
            ],
            note: 'The request appears under "My leave" as "Waiting for a decision". Those days are held back from your balance until it is answered.',
          },
          {
            title: 'See the answer to a request',
            steps: [
              'Look at the table "My leave".',
              'Read the column "Answer": "Waiting for a decision", "Approved", "Turned down" or "Cancelled".',
              'Read the note under the answer, if the person who decided left one.',
            ],
          },
          {
            title: 'Cancel a leave request',
            steps: [
              'Find the request in the table "My leave".',
              'Press "Cancel" at the end of its row.',
            ],
            note: 'You can cancel a request that is still waiting, or an approved one that has not started yet. Once approved leave has started, ask the office to correct your attendance instead.',
          },
        ],
        goodToKnow: [
          'Sundays are the weekly off and are not counted as leave days. A request that covers only a Sunday is refused.',
          'You can ask for at most 60 days in one request, and each request must stay within one calendar year. Ask separately for each year.',
          'A request for casual, sick or earned leave is refused if it needs more days than you have left. Days that are waiting for a decision count as used.',
          'You cannot ask for leave on days that overlap another request of yours that is waiting or approved.',
          'On a day of approved leave the page says you are on leave and there is no "Check in" button. If you are at work after all, ask the office to correct the day.',
          'When the office marks your day for you, the page shows "Marked by the office".',
          'Until your company sets its own figures, everyone gets 12 days of casual leave, 12 days of sick leave and 15 days of earned leave in a calendar year.',
        ],
      },
      {
        id: 'attendance',
        title: 'Attendance',
        where: 'Team → Attendance',
        path: '/attendance',
        images: [
          {
            file: 'attendance.webp',
            caption: 'The Attendance page showing everyone for one day, with the tabs "By day", "Leave requests" and "Month summary".',
          },
        ],
        who: 'People who may view everyone’s attendance: with the built-in roles, the company administrator, managers and accountants. Correcting a day, deciding leave and setting the leave days are for people who may correct attendance: the company administrator and managers.',
        purpose: [
          'This page shows who is at work, who is on leave, and which leave requests wait for your decision. People mark their own day on My attendance; here the office sees everyone together and can correct a day when someone forgot or could not check in.',
          'The page has three tabs. "By day" lists every person for one day with their status and their check-in and check-out time. "Leave requests" lists what people have asked for, with the waiting ones first. "Month summary" counts each person’s days for a month, which is what you need when preparing salaries.',
          'The list covers the company’s own people whose login is not disabled, including drivers and helpers. Logins of fleet owners are not part of attendance.',
        ],
        setup: {
          intro:
            'The button "Leave days a year" sets how many paid leave days each person gets in a calendar year. It applies to everyone from the moment you save. Leave that is already approved stays.',
          settings: [
            {
              name: 'Casual leave',
              meaning: 'Days of casual leave a year, a whole number from 0 to 60. Viking starts with 12.',
            },
            {
              name: 'Sick leave',
              meaning: 'Days of sick leave a year, a whole number from 0 to 60. Viking starts with 12.',
            },
            {
              name: 'Earned leave',
              meaning: 'Days of earned leave a year, a whole number from 0 to 60. Viking starts with 15.',
            },
          ],
        },
        tasks: [
          {
            title: 'See who is at work on a day',
            steps: [
              'Open Team → Attendance. The tab "By day" shows today.',
              'To see another day, choose it in the field "Day".',
              'Read the line beside the date. It counts how many are at work, on leave, absent and not marked, out of the total.',
              'Read each row for the person’s status and the times in the columns "In" and "Out".',
            ],
            note: 'People on a half day are counted as at work in that line.',
          },
          {
            title: 'Correct someone’s attendance',
            steps: [
              'On the tab "By day", choose the day in the field "Day".',
              'Find the person.',
              'In the column "Correct it", open the list "Mark as".',
              'Choose "Present", "Half day", "Absent", "Weekly off" or "Holiday".',
            ],
            note: 'The change is saved at once and the row shows "Marked by the office". The column "Correct it" appears only for today and the 45 days before it.',
          },
          {
            title: 'Approve or turn down a leave request',
            steps: [
              'Open the tab "Leave requests". Requests that wait for a decision are at the top.',
              'Read the person, the days, the kind of leave and the reason.',
              'Press "Approve" or "Turn down".',
              'When approving, add a note if you wish. When turning down, type the reason in "Why is it turned down?".',
              'Press "Approve leave" or "Turn down leave".',
            ],
            note: 'Approved days show as "On leave" on the person’s attendance straight away, including days still to come. The person sees your note or reason on My attendance.',
          },
          {
            title: 'See the totals for a month',
            steps: [
              'Open the tab "Month summary".',
              'Choose the month in the field "Month".',
              'Read each person’s "Days worked", "Present", "Half days", "On leave", "Absent" and "Offs and holidays".',
            ],
            note: '"Days worked" counts a half day as half a day.',
          },
          {
            title: 'Set the leave days a year',
            steps: [
              'Press "Leave days a year" at the top of the page.',
              'Type the number of days for "Casual leave", "Sick leave" and "Earned leave".',
              'Press "Save leave days".',
            ],
          },
        ],
        goodToKnow: [
          'Attendance can be corrected for the last 45 days only, and never for a day that has not come.',
          'Leave cannot be marked by hand. A day becomes "On leave" only by approving a leave request.',
          'You cannot decide your own leave request. On your own request the page says "Someone else decides your own leave".',
          'A reason is required to turn a request down. A note is optional when approving.',
          'A request that has been approved, turned down or cancelled cannot be decided a second time.',
          'People who may only view attendance see the three tabs but not the "Correct it" column, the "Approve" and "Turn down" buttons or the "Leave days a year" button.',
          'Every correction, decision and change to the leave days is written to the audit trail.',
        ],
      },
      {
        id: 'people',
        title: 'People',
        where: 'Team → People',
        path: '/people',
        images: [
          {
            file: 'people.webp',
            caption: 'The People page listing everyone who signs in, how they sign in, their roles and their status.',
          },
        ],
        who: 'People who may view users: with the built-in roles, the company administrator and managers. Inviting, adding drivers, giving a new PIN, changing roles and disabling a login are for people who may invite users, which is the company administrator unless you change the roles.',
        purpose: [
          'People is the list of everyone who signs in for your company. Office staff and fleet owners sign in with an email address and a password. Drivers and helpers sign in on the driver app with an Employee ID and a PIN, and need no email address.',
          'Use this page when someone joins: invite an office user by email, or add a driver or helper and hand over their PIN. Use it again when someone changes job (change their roles), forgets their PIN or changes phone (give a new PIN), or leaves (disable the login).',
          'For each person the table shows the name, what they sign in with, their roles and their status: "Invited" until they sign in for the first time, "Active" after that, and "Disabled" when the login has been switched off.',
        ],
        setup: {
          intro:
            'There are two forms. "Invite someone" is for office users. "Add driver or helper" is for the people who use the driver app.',
          settings: [
            {
              name: 'Full name',
              meaning: 'In both forms. The person’s name as it should appear in Viking, 2 to 120 characters.',
            },
            {
              name: 'Email',
              meaning:
                'In "Invite someone". The address the invitation is sent to, and what the person signs in with. Use an address the person reads themselves.',
            },
            {
              name: 'Phone',
              meaning: 'In "Invite someone". Optional.',
            },
            {
              name: 'Branch',
              meaning:
                'The branch the person belongs to. Leave it on "No specific branch" (or "No branch" for a driver) when the person works across branches.',
            },
            {
              name: 'Roles',
              meaning:
                'In "Invite someone". Tick one or more roles; at least one is required. The roles decide which pages the person sees and what they may do. When unsure, start with the role that has fewer rights and add another later. The Fleet owner role is not offered here.',
            },
            {
              name: 'Employee ID',
              meaning:
                'In "Add driver or helper". The number on the person’s ID card, for example D-0042. It takes 2 to 20 letters, digits or hyphens, and must be different for every driver and helper in your company.',
            },
            {
              name: 'Works as',
              meaning: 'In "Add driver or helper". "Driver" or "Helper". This becomes the person’s role.',
            },
            {
              name: 'Mobile number',
              meaning: 'In "Add driver or helper". Optional. A 10-digit mobile number. It is shown to the office on trips.',
            },
          ],
        },
        tasks: [
          {
            title: 'Invite an office user',
            steps: [
              'Open Team → People.',
              'Press "Invite someone".',
              'Type the "Full name" and the "Email".',
              'Add the "Phone" and choose the "Branch" if you wish.',
              'Tick the roles under "Roles".',
              'Press "Send invitation".',
            ],
            note: 'The person receives an email with a temporary password and shows in the list as "Invited". They become "Active" when they sign in for the first time.',
          },
          {
            title: 'Add a driver or helper',
            steps: [
              'Press "Add driver".',
              'Type the "Full name" and the "Employee ID".',
              'Choose "Driver" or "Helper" in "Works as".',
              'Add the "Mobile number" and the "Branch" if you wish.',
              'Press "Add and show PIN".',
              'Write down the "Company code", the "Employee ID" and the "PIN" from the card that appears, and give them to the person.',
              'Press "I have noted the PIN".',
            ],
            note: 'The PIN is shown only this once. Viking keeps no readable copy. The card also shows the address of the driver app to open on the phone.',
          },
          {
            title: 'Give a driver or helper a new PIN',
            steps: [
              'Find the person in the list.',
              'Press "New PIN" in their row.',
              'Press "Give a new PIN".',
              'Note the new PIN from the card and give it to the person.',
              'Press "I have noted the PIN".',
            ],
            note: 'Use this when they forgot the PIN, changed or lost their phone, or the login is locked after wrong PINs. The old PIN stops working at once, and the next phone that signs in with the new PIN becomes theirs.',
          },
          {
            title: 'Send an invitation again',
            steps: [
              'Find the person whose status is "Invited".',
              'Press "Resend invitation" in their row.',
            ],
            note: 'They receive a new email with a new temporary password. The button is shown only for people who have never signed in.',
          },
          {
            title: 'Change someone’s roles',
            steps: [
              'Press "Change roles" in the person’s row.',
              'Tick or untick the roles.',
              'Press "Save roles".',
            ],
          },
          {
            title: 'Switch a login off or on again',
            steps: [
              'Find the person in the list.',
              'Press "Disable" in their row. The status changes to "Disabled".',
              'To give access back later, press "Enable".',
            ],
            note: 'A disabled person cannot use Viking until the login is enabled again. Disabled people are also left out of the Attendance page.',
          },
        ],
        goodToKnow: [
          'You cannot change your own roles or disable yourself. Your own row is marked "you" and has no buttons.',
          'A login for a fleet owner is not created here. Use the fleet owner’s own page under Vendors → Fleet owners. The roles of a fleet owner login are fixed, so its row has no "Change roles" button.',
          'A driver or helper login works only on the first phone that signs in with it. To move it to another phone, give a new PIN.',
          'After 5 wrong PINs in a row the login is locked for 30 minutes. Giving a new PIN lifts the lock.',
          'A new PIN cannot be given to a disabled login. Enable the login first.',
          'Drivers and helpers sign in with a PIN, so they cannot be given roles that handle money or users. If the Driver or Helper role itself has been given such rights on the Roles page, Viking refuses to add drivers until those rights are removed.',
          'Someone who has already signed in and forgot their password does not need a new invitation. They use "Forgot your password?" on the sign-in page.',
          'Inviting, adding a driver, giving a new PIN, changing roles and disabling or enabling a login are all written to the audit trail.',
        ],
      },
      {
        id: 'roles',
        title: 'Roles',
        where: 'Team → Roles',
        path: '/roles',
        images: [
          {
            file: 'roles.webp',
            caption: 'The Roles page: one row for each thing a person may do and one column for each role, with a tick where the role allows it.',
          },
        ],
        who: 'People who may view roles and permissions. Changing the ticks is for people who may edit roles. With the built-in roles both mean the company administrator.',
        purpose: [
          'A role is a named set of rights, such as Manager or Accountant. You give people one or more roles on the People page, and the roles decide which pages they see in the menu and what they may do there.',
          'The Roles page shows this as one table. Each row is one thing a person may do, written in plain words, for example "Issue and cancel invoices, and change billing settings". Each column is a role. A tick means the role allows it.',
          'Every company starts with seven roles. You can change what Manager, Accountant, Driver, Helper and Customer may do by ticking and unticking boxes. Company admin and Fleet owner are built in and cannot be changed.',
        ],
        setup: {
          intro: 'The roles every company starts with, and what each may do before you change anything.',
          settings: [
            {
              name: 'Company admin',
              meaning:
                'The business owner or company administrator. May do everything, including inviting users, changing roles and reading the audit trail. Built in; its ticks cannot be changed.',
            },
            {
              name: 'Manager',
              meaning:
                'The operations manager. May create, plan and run trips, record goods, verify proof of delivery and settle discrepancies; add and edit vehicles, fleet owners and their logins, GPS trackers and GPS connections; record and approve fuel and expenses; prepare draft invoices and settlements; keep rate cards, quotations and customers; record maintenance and tyres; manage stock and approve stock counts; handle alerts and geofences; view reports; correct attendance and decide leave; and view the list of people. May not issue invoices, record customer payments, approve or pay settlements, export to Tally, invite users, change roles or read the audit trail.',
            },
            {
              name: 'Accountant',
              meaning:
                'Accounts and invoicing. May prepare, issue and cancel invoices; record and reverse customer payments; approve fuel and expenses; prepare, approve and pay fleet-owner settlements; keep rate cards and customers; set up and download exports to Tally; view reports and record savings; and check, confirm or dismiss unbilled money. May view trips, vehicles, fleet owners, quotations, stock and everyone’s attendance, but not change them.',
            },
            {
              name: 'Fleet owner',
              meaning:
                'A vendor who supplies trucks. May view their own trucks, the trips, fuel and expenses of those trucks and their settlements, and connect a GPS provider. Viking confines these logins to their own trucks whatever else is ticked. Built in; its ticks cannot be changed.',
            },
            {
              name: 'Driver',
              meaning:
                'Uses the driver app. May see vehicles, move their own assigned trips through their stages, record goods, loading and unloading, record fuel and trip expenses, and mark their own attendance.',
            },
            {
              name: 'Helper',
              meaning: 'Uses the driver app. Starts with the same rights as Driver.',
            },
            {
              name: 'Customer',
              meaning: 'Starts with no rights ticked.',
            },
          ],
        },
        tasks: [
          {
            title: 'See what a role may do',
            steps: [
              'Open Team → Roles.',
              'Find the column of the role, for example "Manager".',
              'Read down the column. Each ticked row is something that role may do.',
            ],
          },
          {
            title: 'Give a role a new right, or take one away',
            steps: [
              'Find the row of the right, for example "Create and change freight rate cards".',
              'Tick or untick the box in the column of the role.',
              'Repeat for any other boxes. A bar at the bottom lists the roles with unsaved changes.',
              'Press "Save changes" in that bar.',
            ],
            note: 'Nothing changes until you press "Save changes". Press "Discard" to drop every change you have not saved.',
          },
          {
            title: 'Let one person do more than their role allows',
            steps: [
              'Decide which other role already has the right you need.',
              'Open Team → People.',
              'Press "Change roles" for the person and tick that role as well.',
              'Press "Save roles".',
            ],
            note: 'A person with two roles may do everything either role allows. This is often simpler than changing a role for everybody who has it.',
          },
        ],
        goodToKnow: [
          'A change to a role applies to everyone who has that role.',
          'This page changes what the existing roles may do. It has no button to add a new role or to delete one.',
          'Seven rights make an account handle money, accounts or user access: issuing invoices, recording payments, approving settlements, exporting to Tally, verifying savings, inviting users and editing roles. Everyone whose roles include any of them must set up two-step sign-in.',
          'Do not give the Driver or Helper role any of those seven rights. Their logins use a PIN, and Viking will then refuse to add new drivers or helpers.',
          'Some rights carry a rule that a tick cannot switch off: nobody approves their own fuel or expenses, nobody approves a settlement they prepared, nobody verifies savings they validated, and nobody approves a stock count they made themselves.',
          'People who may view roles but not edit them see the table with every box greyed out.',
          'Every change to a role is written to the audit trail with the rights before and after.',
        ],
      },
      {
        id: 'audit-trail',
        title: 'Audit trail',
        where: 'Team → Audit trail',
        path: '/audit',
        images: [
          {
            file: 'audit-trail.webp',
            caption: 'The Audit trail, with the integrity check at the top and the list of changes, newest first.',
          },
        ],
        who: 'People who may read the audit log. With the built-in roles this is the company administrator only.',
        purpose: [
          'The audit trail is the record of every change made in your company, newest first. Entries cannot be edited or deleted, by anyone.',
          'Use it when you need to know what happened and when: when a login was disabled, when a role was changed, when attendance was corrected, when a driver was given a new PIN. It is the page to open when a figure looks wrong and you want to trace the change behind it.',
          'At the top of the page Viking reports an integrity check. It confirms that no entry has been altered or removed since it was written.',
        ],
        tasks: [
          {
            title: 'Look up a recent change',
            steps: [
              'Open Team → Audit trail.',
              'Read down the column "When" to the date and time you are interested in.',
              'Read "What happened" for the kind of change, for example a user being invited or a role’s rights being changed.',
              'Read "Details" for the values that were recorded with the change.',
            ],
          },
          {
            title: 'Check that the record is intact',
            steps: [
              'Open Team → Audit trail.',
              'Read the message above the table.',
              'If it says "Integrity check passed: no entry has been altered or removed.", the record is complete.',
              'If it says the integrity check failed, note the entry number in the message and contact support.',
            ],
          },
        ],
        goodToKnow: [
          'The page shows the 100 most recent entries.',
          'The column "Details" shows the recorded values in a compact technical form, and long values are cut short on screen.',
          'Entries are written by Viking itself at the moment of the change. There is no way to add, correct or remove one.',
          'A failed integrity check means an entry was altered or removed outside Viking. It does not happen through normal use.',
          'Actions taken by the Viking platform administrator on your company, such as changing your plan or suspending the account, are recorded here too.',
        ],
      },
    ],
  },
  {
    id: 'platform',
    title: 'For the Viking platform administrator',
    intro:
      'These pages are for the people who run Viking itself, not for a transport company. They are used to bring a new company onto Viking, to suspend one, and to keep plans and see what each company uses.',
    topics: [
      {
        id: 'platform-companies',
        title: 'Companies',
        where: 'Companies',
        path: '/platform',
        images: [
          {
            file: 'platform-companies.webp',
            caption: 'The Companies page listing each transport company with its fleet limit, the date it joined and its status.',
          },
        ],
        who: 'The Viking platform administrator only. A platform administrator signs in on the same sign-in page, always with two-step sign-in, and sees a menu with just "Companies" and "Plans and usage".',
        purpose: [
          'Companies lists the transport companies that use Viking. Each company has its own data, people and fleet owners, and no company can see another company’s records.',
          'Use this page to onboard a new company. Onboarding creates the company, its head office branch and the standard roles, and invites the company’s administrator by email. From that point the administrator sets up everything else themselves: vehicles, people, customers and so on.',
          'Use it also to suspend a company, for example when its subscription has lapsed, and to reactivate it later.',
        ],
        setup: {
          intro: 'The form "Onboard a company" has two parts: the company, and the person who will administer it.',
          settings: [
            {
              name: 'Company name',
              meaning: 'The name of the transport company as its staff will see it at the top of the menu, 2 to 120 characters.',
            },
            {
              name: 'Short name',
              meaning:
                'A short form of the name, 3 to 40 characters, in lowercase letters, digits and single hyphens, for example mahanadi-logistics. It is shown in the list under "Address in Viking", and it is the company code that drivers and helpers type when they sign in on the driver app. Choose something short and easy to say over the phone.',
            },
            {
              name: 'Fleet limit',
              meaning:
                'The most vehicles the company can run on its plan, from 1 upwards. The form starts with 50. When the company reaches the limit it cannot add another vehicle. Putting the company on a plan later replaces this number with the plan’s.',
            },
            {
              name: 'Full name',
              meaning: 'The name of the company administrator, 2 to 120 characters.',
            },
            {
              name: 'Email',
              meaning:
                'The administrator’s email address. The invitation with the temporary password goes here, and it must not already be used for another Viking login.',
            },
            {
              name: 'Phone',
              meaning: 'The administrator’s phone number. Optional.',
            },
          ],
        },
        tasks: [
          {
            title: 'Onboard a new transport company',
            steps: [
              'Open "Companies".',
              'Press "Onboard a company".',
              'Type the "Company name" and the "Short name".',
              'Set the "Fleet limit".',
              'Under "Company administrator", type the "Full name" and the "Email", and the "Phone" if you have it.',
              'Press "Onboard company".',
            ],
            note: 'The company appears in the list as "Active" and its administrator receives an email with a temporary password. The administrator is given the Company admin role and placed in the branch "Head office".',
          },
          {
            title: 'Send the administrator’s invitation again',
            steps: [
              'Find the company in the list.',
              'Press "Resend admin invitation" in its row.',
              'Read the message under the table. It names the addresses the invitation was sent to.',
            ],
            note: 'Only administrators who have not signed in yet receive it, with a new temporary password. If all of them have already signed in, the message says so; they can reset a forgotten password on the sign-in page.',
          },
          {
            title: 'Suspend a company',
            steps: [
              'Find the company in the list.',
              'Press "Suspend" in its row.',
              'Confirm when Viking asks. The status changes to "Suspended".',
            ],
            note: 'Everyone at this company loses access until you reactivate it. The company’s data is kept.',
          },
          {
            title: 'Reactivate a suspended company',
            steps: [
              'Find the company with the status "Suspended".',
              'Press "Reactivate" in its row.',
            ],
            note: 'The company’s people can use Viking again straight away.',
          },
        ],
        goodToKnow: [
          'Every new company starts with the same seven roles: Company admin, Manager, Accountant, Fleet owner, Driver, Helper and Customer.',
          'This page has no way to change a company’s name, short name or fleet limit after onboarding. The fleet limit changes when you put the company on a plan on the "Plans and usage" page.',
          'The fleet limit counts vehicles that are not inactive.',
          'Onboarding, resending invitations, suspending and reactivating are written to that company’s own audit trail, where its administrator can read them.',
          'The platform administrator sees the list of companies and their usage counts, not the companies’ trips, invoices or other records.',
        ],
      },
      {
        id: 'platform-usage',
        title: 'Plans and usage',
        where: 'Plans and usage',
        path: '/platform/usage',
        images: [
          {
            file: 'platform-usage.webp',
            caption: 'Plans and usage, with one row of counts for each company for the chosen month and the list of plans below.',
          },
        ],
        who: 'The Viking platform administrator only.',
        purpose: [
          'This page answers two questions: what has each company bought, and what did it use in a month. A plan sets how many trucks a company may run and what it pays each month.',
          'The "Usage" table has one row for each company. It shows the plan, the trucks in use against the number allowed, the number of people, and for the chosen month the trips, the invoices with their value, the WhatsApp messages and the map lookups. Use it to see who is close to their truck limit and what each company costs to serve.',
          'Only counts are shown. A company’s own records stay with the company.',
        ],
        setup: {
          intro: 'A plan is added with "Add a plan" and edited with "Change". The form has these fields.',
          settings: [
            {
              name: 'Name',
              meaning: 'The name of the plan, for example Starter. 2 to 60 characters. Two plans cannot have the same name.',
            },
            {
              name: 'Trucks allowed',
              meaning:
                'The most active trucks a company on this plan can have, from 1 upwards. Changing it on an existing plan changes the limit for every company on that plan. Trucks they already have stay.',
            },
            {
              name: 'Price a month (₹)',
              meaning:
                'The monthly price in rupees, before GST. It may be 0. Viking records this figure; it does not bill the company.',
            },
            {
              name: 'Still offered to companies',
              meaning:
                'Shown when changing a plan. Untick it to stop offering the plan. Companies already on it stay on it, and the plan is marked "No longer offered".',
            },
          ],
        },
        tasks: [
          {
            title: 'Add a plan',
            steps: [
              'Open "Plans and usage".',
              'Press "Add a plan".',
              'Type the "Name".',
              'Type the number of "Trucks allowed".',
              'Type the "Price a month (₹)".',
              'Press "Save plan".',
            ],
          },
          {
            title: 'Put a company on a plan',
            steps: [
              'Find the company in the "Usage" table.',
              'Open the list in the column "Plan".',
              'Choose the plan. Choose "No plan" to take the company off its plan.',
            ],
            note: 'The change is saved at once. The plan’s number of trucks becomes the company’s limit. Choosing "No plan" leaves the limit as it was.',
          },
          {
            title: 'See what companies used in a month',
            steps: [
              'Choose the month in the field beside the heading "Usage". You cannot choose a month in the future.',
              'Read the line under the heading for the number of active companies, the total a month from plans, how many are not on a plan and how many are at or near the truck limit.',
              'Read each company’s row for its counts.',
            ],
            note: 'Trucks and people are as of now. Trips, invoices, WhatsApp messages and map lookups are for the chosen month, in India time.',
          },
          {
            title: 'Find companies that are running out of trucks',
            steps: [
              'Look at the column "Trucks" in the "Usage" table. It shows trucks in use "of" the number allowed.',
              'Look for the label "Nearly full" or "At the limit" under the numbers.',
              'Move such a company to a larger plan in the column "Plan" once it has agreed to it.',
            ],
            note: '"Nearly full" appears when a company uses 90% or more of its trucks. "At the limit" appears when it has used them all and cannot add another vehicle.',
          },
          {
            title: 'Change a plan or stop offering it',
            steps: [
              'Find the plan in the table "Plans".',
              'Press "Change" in its row.',
              'Change the name, the trucks allowed or the price, or untick "Still offered to companies".',
              'Press "Save plan".',
            ],
          },
        ],
        goodToKnow: [
          'The summary line counts active companies only. Suspended companies stay in the table, marked "Suspended", but their plan price is not added to the monthly total.',
          'A plan that is no longer offered cannot be given to a company. It stays in the list of a company that is already on it.',
          'Lowering "Trucks allowed" never removes trucks. It only stops the company from adding new ones while it is at or over the limit.',
          'The invoice count leaves out drafts and goes by the invoice date.',
          'The column "People" counts logins that are not disabled.',
          'The table "Plans" shows how many companies are on each plan. There is no button to delete a plan; untick "Still offered to companies" instead.',
          'A change of plan is written to that company’s audit trail.',
        ],
      },
    ],
  },
];

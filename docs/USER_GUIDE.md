# User guide

Every officer has the same access. The portal records who did what and when. Corrections need a reason, and no record is silently overwritten.

## Signing in

1. Enter your registered mobile number and select **Send login code**.
2. Enter the 6-digit code from the SMS.

Rules for codes:
- A code is valid for 5 minutes and works once.
- You can request a new code after 45 seconds.
- After 5 wrong attempts the code is cancelled; request a new one.

Sessions end after 12 hours, or when you choose **Sign out** from the profile menu.

**New officers** are registered by any active officer through **Officer directory → Register officer**. The account stays *Pending verification* until the new officer signs in with an OTP for the first time.

## Layout

- **Six tabs:** Dashboard, Assets, Drone Updates, Battery Charging, Bookings & Requests, Reports & History.
- **Top bar:**
  - Search: drones, batteries, chargers, bookings, flights and officers.
  - **Quick action:** report a flight, add a charging entry, report an issue, or start a new booking.
  - **Live / Offline** indicator.
  - Notification bell.
  - Profile menu: officer directory, settings, sign out.
- **Phones** show a bottom bar with Home, Bookings, Assets, Reports and More.

If the connection drops, the indicator turns *Offline*. Nothing is saved until you are back online, and the portal tells you so. Long forms such as flight reports and bookings keep a draft on your device.

## Assets

- **Drones.** Register with a unique Drone ID, category, model, serial number, specifications and compatible battery types. The profile shows:
  - a condition summary: latest flight report, latest inspection, latest maintenance and open issues;
  - usage and upcoming bookings;
  - full history.

  If nothing has been recorded, it says *No recent report recorded*.
- **Battery types.** Enter the manufacturer specification once per type: chemistry, cells, nominal and maximum voltage, rated capacity and rated cycle life.
- **Batteries.** Each battery is linked to a type and shows:
  - last voltage and SOC;
  - charging sessions;
  - equivalent full cycles (EFC);
  - measured SOH;
  - inspections and custody.
- **Chargers.** Record which battery types each charger can charge.
- **Status changes** (Under maintenance, Restricted, Retired, etc.) need a reason. Restricted, retired or grounded equipment cannot be booked.

## Drone Updates

- **Report flight:**
  - drone and start/end time (duration is calculated automatically);
  - crew with roles: exactly one *Responsible officer*, plus pilot, observers and others;
  - each battery used, with start/end voltage and SOC, or consumed mAh;
  - outcome, and an optional issue.

  The responsible officer is asked to verify the report. You cannot verify your own report.
- **Corrections:** open the flight, select **Correct**, and give a reason. The previous values stay in the history.
- **Issues:** severity, and *grounding* (blocks bookings). Status moves Open → In progress → Resolved → Closed. Closing must be done by someone other than the officer who resolved it.
- **Inspections and maintenance** can set the asset status at the same time.

## Battery Charging

- **Quick charging entry:**
  - Pick the battery, start time and start voltage.
  - Leave the end time empty for a charge that is still in progress, then select **Record completion** later.
  - Voltages are checked against the battery type's limits.
- **Charging sessions are not cycles.** A 20-minute top-up is one session but only a fraction of a cycle. EFC comes only from:
  - a BMS cycle reading, or
  - measured discharge (consumed mAh, or SOC drop × rated capacity).
- **SOH** appears only after a **capacity test** or BMS reading. Otherwise it shows *Not measured*.

## Bookings & Requests

1. **New booking** guides you through seven steps:
   1. date and time;
   2. category;
   3. drone (unavailable ones show why);
   4. condition check;
   5. compatible batteries;
   6. personnel;
   7. purpose and review.
2. The request goes to the **shared queue**, which every officer sees.
3. **Any officer** can assign a reviewer, but not the requester.
4. Only the **assigned reviewer** can approve or reject. Rejection needs a reason.
5. On approval, the portal re-checks availability, including the handover buffer before and the return buffer after the booking (15 minutes each by default). It then reserves the drone and batteries.
6. If another approval reserved them first, you see exactly which booking conflicts.
7. After approval:
   - **Check out** records the equipment handover.
   - **Mark in progress** is optional.
   - **Record return** captures the equipment condition. *Unserviceable* creates a grounding issue.
8. **Completion:** a booking becomes *Completed* only when an actual flight report is linked. You can link one at return or later with **Link flight report**.
9. The requester or responsible officer can **cancel**. This releases the reservation immediately.

The **Calendar & Availability** view shows reservations and pending requests per drone.

## Reports & History

- **Fleet summary** for daily, weekly, monthly, quarterly, yearly or a custom range.
- **Drone and battery analytics.**
- **Reports & export:** flight log, drone usage, battery charging, battery health, officer activity, booking utilisation, maintenance and inspection, unresolved issues. Each can be downloaded as CSV or PDF, stamped with who generated it and when.
- **Audit history:** every create, update, correction, approval, export and login, searchable by officer and record.
- **Ask the records:** questions such as "Which batteries have the highest EFC?".
  - With local AI enabled, a model writes the answer from the records shown.
  - Without it, the matching records are shown directly.
  - It cannot change anything.

## Notifications

Notifications are always stored, so you can open the bell or the Notifications page at any time. They are also delivered live while the portal is open.

You receive them for:
- new requests in the queue;
- reviews assigned to you;
- crew assignments;
- approvals and rejections;
- handover reminders;
- overdue returns;
- reports you need to verify;
- issues affecting your bookings;
- inspections due.

To get alerts when the portal is closed, go to **Settings → Enable push on this device**. On iPhone, add the portal to the Home Screen first (iOS 16.4+). You can mute push per category.

## Settings

- Your profile.
- Device push.
- Shared operating settings that apply to everyone: buffers, inspection intervals, purpose and issue categories, and self-approval (off by default).

Every settings change needs a reason and is audited.

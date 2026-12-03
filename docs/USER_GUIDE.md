# Breen Cafe till: quick guide

**Sign in** with your own email and password. Change your password under *Settings*. Never share it.

## Start of shift (cashier / manager)
1. Open **Cash drawer**. Count the cash in the till.
2. Enter it as the *opening float* and tap **Open drawer**.

## Taking an order
1. **Sell**: tap items to add them, use − to remove. Pick *Dine-in*, *Takeaway* or *Delivery*.
2. **Review and pay**. Choose cash, MTN MoMo, Airtel Money or card. For mobile money, type the transaction reference.
3. If the customer gives more cash than the bill, the app shows the change to hand back.
4. The kitchen sees the order straight away. You get an alert when it is ready.

## Money in or out of the drawer
- Bought ice or milk from the till? **Cash drawer → Pay out**, with the reason.
- Added money to the till? **Pay in**.
- Never take cash without recording it.

## End of shift
1. **Cash drawer → Close shift**. Count every note and coin.
2. If the count is different from what the app expects, write a short reason. The difference is recorded against your name.
3. Share or print the **end of day report**.

## Your branch
The sidebar shows your branch (Naalya, Gayaza or Jinja). You only see orders, the till and school meals for your own branch.

## School meals with meal cards
Every student and staff member has a card with a unique number, for example **NAA-S0007** (S = student, T = staff).
1. **School meals → Serve**. Choose **Breakfast** or **Lunch**.
2. Scan the card, or type the number, or type the name and tap the right person.
3. A green tick means served. An amber message means that person **already had that meal today**: do not serve again.
4. Red means the card is not valid (wrong branch, switched off, or meal not included). Send them to the manager.
5. Served the wrong person? Tap **Undo** within 15 minutes.
6. Lost card: the manager issues a new number and the old one stops working.

**Daily count** is only for anyone you served *without* a card. Do not count card meals again; they are added for you.

## If the internet drops
A red bar says **You are offline**. Orders and payments pause. Wait for the green **Back online**, then continue. Do not enter the same order twice.

## If something looks wrong
Tell the manager. Do not delete or change things to "fix" them. Every change is recorded in the activity log.


## New in v3.0
**If the internet drops:** keep taking orders. At checkout tap **Save order offline**. A yellow strip shows how many orders are saved on the phone, and they go to the kitchen by themselves when the internet returns. Tell the kitchen out loud about saved orders. You cannot close the cash drawer until they are sent.

**New customer orders:** a banner (and a phone alert, if switched on in *Settings → New customer order alerts*) tells you when a customer places an order. Open **Orders** and start it.

**Looks:** *Settings → Appearance* lets you choose Light, Dark or Automatic.

---

# Breen Cafe — Process Flow & User Usage Guide

## 1. User Roles & Access Overview
- **Owner / CEO**: Full access across all branches (`Naalya`, `Gayaza`, `Jinja`), staff account creation, Finance & Accounting CEO approvals, and **Finance > Access** to assign branch employee rights.
- **Accountant**: Full Finance & Accounting access across the **entire cafe (all branches)** — verifies requisitions, registers supplier invoices, prepares payment vouchers, posts journals, reconciles banks, posts till sales/stock to ledger, and closes accounting periods.
- **Branch Employees (with Finance Rights)**: Assigned by the Owner in **Finance > Access** for specific branches (`Raise requisitions`, `Operations reviewer`, `Procurement officer`, `Payment operator`, `Finance viewer`).
- **Manager (Below CEO, Above Accountant)**: Oversees **all cafe branches** and operations, onboards new employees in **Settings > Staff accounts**, gives **final requisition approval** across all branches, and manages School Meals, Stock, Menu, and Dashboard.
- **Cashier**: POS sales, Orders, Cash Drawer (open shift, pay-in/pay-out, close shift), School Meals Serving Desk & Daily Count.
- **Waiter**: POS order taking and Order Ready alerts.
- **Kitchen**: Kitchen Display System (preparing/ready status) and School Meals Serving Desk & Daily Count.
- **Customer (Client)**: Online Shop, Cart & Checkout, My Orders tracking, Account.

## 2. Core Process Flows
1. **Cafe Order & Cash Flow**: Customer/Waiter/Cashier creates order in POS or Shop → Kitchen prepares order and marks Ready → Cashier collects payment → Cash Drawer shift reconciled at close.
2. **Finance & Procurement Flow**: Branch Requester submits requisition → Accountant verifies budget & details → Manager (below CEO) gives final requisition approval → Procurement Officer records quotes, issues PO & receives goods → Accountant registers invoice & prepares payment voucher → CEO approves payment & disbursement → Payment Operator executes payment with receipt → Ledger updated.
3. **School Meals Flow**: Manager/Owner configures classes, departments & programmes → Registers students/staff individually or via Bulk Import (`.xlsx`/`.csv`) with duplicate review → Issues/prints meal cards → Serving staff search & record meals on Serving Desk (with duplicate prevention & supervisor reversals) → Management views Daily/Weekly/Monthly/YTD/Academic YTD reports and exports PDF or Excel workbooks.

---

# Breen Cafe — Finance Integration & School Meals Management System

## 1. Overview
This release integrates the complete **Finance & Accounting Module** (`app/(app)/finance/*`, migrations `0013`–`0022`) and the **School Meals Management, Bulk Import, Reporting & Excel Automation System** (`app/(app)/meals/*`, migrations `0023`–`0025`) into the existing Breen Cafe v3.0.0 codebase.

## 2. Database Migrations (Run in Order)
Apply all migrations in `supabase/migrations/` in numeric order:
1. Existing base & finance migrations: `0001_schema.sql` through `0022_finance_posting.sql`
2. `0023_school_meals_core.sql` — Schools, branches timezone/academic year, classes, streams, departments, meal programmes, serving periods, extended `meal_members`, `meal_member_cards` history, indexes, and RLS.
3. `0024_school_meals_import_serving.sql` — `meal_import_batches`, `meal_import_rows`, `meal_serving_reversals`, `meal_member_upsert`, `meal_members_search`, `meal_bulk_check_duplicates`, `meal_bulk_import`, `meal_serve_v2`, `meal_reverse_serve`.
4. `0025_school_meals_reports.sql` — `meal_comprehensive_report` (Daily, Weekly, Monthly, Calendar YTD, Academic YTD, Branch, Class, Department, Unserved, Reversed, Transactions) and `meal_member_report`.

## 3. Installation & Deployment Commands
```bash
# 1. Install dependencies (includes expo-document-picker)
npm install

# 2. Type-check & run automated unit tests
npm run typecheck
npm test

# 3. Push Supabase migrations & deploy Edge Function
supabase db push
supabase functions deploy create-staff

# 4. Run Expo app (Web / Android / iOS)
npx expo start
```

## 4. Excel Automation Templates (`excel/`)
- `excel/Breen_School_Meals_Template.xlsx` — Formula-driven workbook with Data Validation dropdowns, Conditional Formatting, Summary Dashboard & Chart (LibreOffice & Excel compatible).
- `excel/Breen_School_Meals_Template.xlsm` — Macro-enabled workbook format.
- `excel/Breen_School_Meals_Macros.bas` — VBA module containing all 10 automation procedures (`ValidateAllRecords`, `HighlightDuplicateRecords`, `HighlightMissingInformation`, `ClearSampleData`, `RefreshSummaryStatistics`, `PrepareRecordsForImport`, `ExportStudentRecordsToCSV`, `ExportTeacherRecordsToCSV`, `ExportAllValidRecordsToCSV`, `GenerateImportReadyReport`).
- **Security**: Macros never connect directly to Supabase or store API keys/service-role credentials. Always import via **Breen Cafe → School Meals → Bulk Import**.
- **Testing Note**: Formulas, validations, and recalculation were verified in LibreOffice Calc (`validate_excel.py` passed with 0 errors). The VBA `.bas` macros have not been executed inside desktop Microsoft Excel in this Linux environment; import `Breen_School_Meals_Macros.bas` into the VBA Editor (`Alt+F11`) on desktop Excel if needed.


## 5. Finance Access Update (`0026_finance_accountant_all_branches.sql`)
- **Accountant role**: Covers the entire cafe (all active branches automatically, no per-branch assignment required).
- **Branch employee finance rights**: Owner can filter employees by branch in **Finance > Access** and assign **Raise requisitions**, **Operations reviewer**, **Procurement officer**, **Payment operator**, and **Finance viewer** rights; granting a right automatically links the employee's home branch if they have no branch access yet.

---

# Breen Cafe: order notifications

Two kinds of phone alert:
1. **Customers** are told when their order is ready.
2. **Staff** are told when a customer places a new order.

# Part 1: "your order is ready" (customers)

When the kitchen marks a customer's order **Ready** (or **Out for delivery**), the customer's phone buzzes with a notification, even if the app is closed.
If the app is open, a green banner appears instead and the phone vibrates. Tapping a notification opens **My orders**.

## How it works (so you can trust it)
1. A customer taps **Turn on** on the Menu or My orders screen and allows notifications. Their phone gets a private address (a "push token") that is saved against their account.
2. When anyone changes an order's status to Ready or Out for delivery, the **database itself** sends the message to Expo's free push service, which delivers it to that customer's phones. No extra server and no secret key.
3. Orders rung up at the counter (no customer account) send nothing.
4. Signing out removes that phone from the account, so the next person using the phone is not alerted about someone else's order.

## Setup
1. Run `supabase/migrations/0008_order_ready_notifications.sql` and then `0009_new_order_notifications.sql` in the Supabase SQL editor.
   It uses the extension **pg_net**. If the file complains about it, open *Database → Extensions*, switch **pg_net** on, and run the file again.
2. Copy the changed files over your project (the patch zip lists them) and restart with `npx expo start -c`.
3. **Alerts with the app closed need the installed app, not Expo Go.** Expo Go on Android no longer supports push notifications.
   Build with EAS: `eas init` (once), then `eas build --profile preview --platform android`.
   Android also needs Firebase credentials once: `eas credentials` > Android > set up FCM / Google Service Account. iOS uses Apple push through EAS automatically.
4. Alerts **while the app is open** (banner and buzz) work in every build, including Expo Go on iPhone and on the web version the banner works too.
   In Expo Go on Android the banner and buzz work, but no system notification is shown.

## Test it (use an installed build and two devices or a phone plus the web admin)
- [ ] Sign in as a **client**, tap **Turn on**, allow notifications. Place an order.
- [ ] Close the client app completely. As staff, move the order to **Preparing** and then **Ready**. Within a few seconds the client phone shows **"Your order is ready 🎉"** with the order number.
- [ ] Tap the notification: the app opens on **My orders**.
- [ ] With the client app **open**, mark another order Ready: a green banner appears and the phone buzzes, with no second notification.
- [ ] A **delivery** order: Ready says it will be on its way shortly; **Out for delivery** sends a second alert.
- [ ] Client taps **Sign out**: marking their next order Ready sends nothing to that phone.
- [ ] A client who refused notifications sees "Notifications are off" with a **Settings** button, and nothing breaks.
- [ ] On Android, *Phone Settings → Apps → Breen Cafe → Notifications* shows an **Order updates** channel set to high importance.

## Good to know
- Only customers who tapped **Turn on** and allowed notifications get phone alerts.
- If push is not possible on a device (for example Expo Go on Android), the card is hidden and the in-app banner still works.
- Expo's push service is free. Tokens of uninstalled apps are not cleaned up automatically, which is harmless.
- The message text is written in `supabase/migrations/0008_order_ready_notifications.sql` (phone alerts) and `src/lib/orderAlerts.ts` (in-app banner). Edit both if you want different wording.
- A natural next step with the same mechanism: alert the staff phones when a **new customer order** arrives.


---

# Part 2: "new customer order" alerts (staff)

When a **customer** places an order in the app, staff phones buzz with **"New order BC-… · Aisha · Pickup · UGX 25,000"**.

## Who is alerted
- **Owners:** every branch.
- **Managers, cashiers and kitchen staff:** only orders for the branch they are working at (the branch shown in the sidebar).
- Waiters are not alerted. Orders rung up at the counter by staff alert nobody. Switched-off accounts get nothing.

## How staff switch it on
*Settings → New customer order alerts → **Turn on*** (each person, on their own phone), then allow notifications.

## What they see
- **App closed:** a notification with sound and vibration (Android channel **New customer orders**). Tapping it opens **Orders**.
- **App open:** a dark banner with an amber edge: **New order … · tap to open Orders**. It **stays on screen until someone starts the order** (moves it past Pending) or dismisses it, so a new customer order cannot be missed. Up to three show at once, with "+N more waiting".
- Opening the app does not replay old orders as new ones, but any customer order still waiting in Pending shows a reminder banner.

## Setup
Run `0009_new_order_notifications.sql` (after `0008`). Phone alerts with the app closed need the **installed app, not Expo Go on Android**, exactly as in Part 1. The in-app banner works everywhere.

## Test it
- [ ] Sign in as the **owner** and as a **cashier** (or kitchen) on two installed phones. On each: *Settings → New customer order alerts → Turn on*.
- [ ] Close both staff apps. From a **client** account, place an order. Both phones show **New order …** within a few seconds.
- [ ] Switch the cashier phone to a different branch (or use a cashier assigned to another branch) and place another client order for the first branch: the **owner** is alerted, the other-branch cashier is **not**.
- [ ] Open the staff app while a client order is still Pending: the banner is there. Start the order (Preparing): the banner disappears.
- [ ] Tap a notification: the app opens on **Orders**.
- [ ] Ring up an order at the till as staff: **no** alert is sent.
- [ ] Place an order that fails (for example an item that is sold out): **no** alert is sent.
- [ ] Switch off a cashier's account (*Settings → Staff accounts*): they no longer get alerts.

---

# Breen Cafe: privacy policy (TEMPLATE)

> **This is a starting draft, not legal advice.** Fill in the [BRACKETS], check it matches what you really do, and have a lawyer
> review it against Uganda's **Data Protection and Privacy Act, 2019** before publishing. Then put the web address in
> `src/lib/branding.ts` (`PRIVACY_URL`) so the "Privacy policy" link appears in the app.

**Who we are.** Breen Cafe, run by Worship Harvest Ministries, [address], Kampala, Uganda. Contact for privacy questions: [name, email, phone].

## What we collect and why
| What | Why | Who sees it |
|---|---|---|
| Name, email, password (stored scrambled, never readable) | To create your account and sign you in | You and cafe managers |
| Phone number and delivery address (only if you give them) | To reach you about an order or deliver it | Cafe staff handling the order |
| Your orders, what you paid and how | To prepare and serve your order, take payment, keep accounts, and handle refunds | Cafe staff; summarised in reports |
| Notification token (an anonymous address for your phone) | To tell you when your order is ready | The cafe system and Expo's notification service |
| Meal card holders' names and class [only if you use meal cards] | To record school meals served | Authorised managers and staff at that branch |
| Crash reports (error messages, app version, phone type) | To fix problems | The owner |
| Activity log (who changed prices, discounts, refunds, cash counts) | To keep the cafe's money and records honest | Owners and managers |

We do **not** sell your information, and we do not show advertising.

## Children
Meal cards record a child's name and class so the school meals programme can be run. We collect only what is needed, only managers and the staff at the child's branch can see it, and [parents/guardians: how they can ask to see, correct or remove it].

## Where it is kept
In a cloud database hosted by Supabase [region: ___]. Notifications are delivered through Expo's push service. Payments by Mobile Money or card are handled by [the providers you use]; we do not store card numbers.

## How long we keep it
Orders and accounting records for [number] years, as accounts require. Accounts you ask us to close are removed or anonymised within [number] days, except records we must keep by law. Notification tokens are removed when you sign out or after 90 days of the app not being opened.

## Your rights
You may ask to see, correct or delete your information, to stop notifications (switch them off in your phone settings or sign out), and to complain to the Personal Data Protection Office if you are unhappy. Contact [name, email].

## Security
Passwords are hashed. Access to data is limited by role and branch. Every price, discount, refund and cash count change is recorded in a log that cannot be edited.

## Changes
We will update this page if we change how we use data. Last updated: [date].

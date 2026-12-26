# Decisions to review

You asked me to make the remaining choices and record them for review. Each one can be changed. Items marked ⚠ deserve your attention first.

## Product

| # | Decision | Why | Alternative |
|---|---|---|---|
| 1 | **French interface**, including the default targets (Homme, Femme, Enfant, Unisexe) and types (Médical, Solaire). | You asked for French. | — |
| 2 | **One inventory open at a time.** Starting a new one closes the current one, with a warning if it is incomplete. A closed inventory is read-only. | Prevents counting into the wrong inventory. | Allow several open inventories (more complex). |
| 3 | ⚠ **Closed inventories cannot be reopened.** | History stays trustworthy. | Add a "reopen inventory" button if corrections after closing are needed. |
| 4 | **Entries are saved instantly.** *Terminer et enregistrer la zone* marks the location completed. | Nothing is lost if the phone dies mid-count. The button still finishes the whole zone, as required. | — |
| 5 | **A reopened location leaves the confirmed totals** until it is finished again. | Your rule: partially counted locations are not confirmed. | — |
| 6 | **The same brand, target and type twice in one location** asks to merge the quantities into one line. In different locations they stay separate and are summed in the totals. | Avoids duplicate lines without losing any quantity. | — |
| 7 | **Quantity: whole number from 0 to 999,999.** Capacity is informative only and never limits the quantity. | Your rules, plus a protection against typos. | — |
| 8 | **Brands and locations that were already counted are archived, not deleted**, so they stay in history. A location that has lines in the current inventory cannot be removed. | Configuration changes must never erase history. | — |
| 9 | **Renaming a brand or location also renames it in past reports.** | Usually wanted (fixing a typo). | Freeze names in each closed inventory (more data). |
| 10 | **Five tabs:** Accueil, Comptage, Calcul, Historique, Paramètres. "Nouvel inventaire" is on Accueil, and reports are inside Historique. | Seven tabs do not fit on a phone. | — |
| 11 | **Duplicate brand names** are detected ignoring case, accents, spaces, dashes and dots ("Ray-Ban" = "ray ban" = "RAYBAN"). | Prevents accidental duplicates. | ⚠ Two genuinely different brands that differ only by punctuation would be refused. Rename one slightly. |
| 11b | **Shop layout chosen when starting an inventory** (v1.1): numbers of zones (E), drawers (D) and sections per drawer (S). The app creates the missing standard locations, restores archived ones, and removes the extra ones: archived if they have history, deleted if not. Hand-made locations (for example V1) are kept and listed last. Every drawer has the same number of sections; for a drawer with a different count, add or remove its sections in Paramètres › Emplacements. | Your request: the real number of locations varies. Old reports stay complete. | Per-drawer section counts (a longer form). |
| 11c | **Calculator export + "Fichier prêt" window** (v1.2): the calculator exports the current result to Excel (7 sheets: result and filters, by brand, by target, by type, by location, detailed lines, not included). Every export now opens a window with **Enregistrer** (Downloads) and, where the phone supports it, **Partager…**. The file is only sent somewhere if the user picks an app in Partager. | Your report that exporting gave no file. Saving on a direct tap is more reliable on phones, and Partager is an alternative if Downloads is hard to find. | — |
| 12 | **Backup reminder** on Accueil if there has been no backup for 7 days. | Losing the phone means losing the data otherwise. | Change the delay. |

## Restore

| # | Decision | Why |
|---|---|---|
| 13 | ⚠ **Restore replaces all data** (it does not merge). If the phone already has data, you must type `REMPLACER`, and a safety backup of the current data is downloaded first. | Merging two databases (two open inventories, duplicate brands) is error-prone. Replacing, with a safety copy, is simple and never silent. |
| 14 | A backup is **checked completely before restoring**: format, SHA-256 integrity checksum, every reference and quantity, at most one open inventory. A failed restore changes nothing, because everything is written in one transaction. | Your requirement: validate first, never silently overwrite. |

## Technical

| # | Decision | Why |
|---|---|---|
| 15 | **Vanilla JavaScript, no framework, no build, no npm dependencies.** Excel, PDF and ZIP writers are small and built in (about 600 lines in total). | Smallest and longest-lasting option. Nothing to update for security. |
| 16 | **The PDF uses the built-in Helvetica font.** French accents work, but Arabic or Asian characters would print as "?". | No 100 KB+ embedded font. |
| 17 | **Excel import of brands** reads the first column of the first sheet (.xlsx). `.xls` (old format) is refused with a message to save as .xlsx or .csv. | Covers files from Excel and LibreOffice (tested). |
| 18 | **Hosting: public repository + free GitHub Pages** (your choice). App address: `https://manarbnc-coder.github.io/optical-inventory-calculator/`. Keep this address, because changing host later means moving the data with a backup. | No server. The repository holds only code, never data. |

## Security

| # | Decision |
|---|---|
| 19 | A strict **Content-Security-Policy**: only the app's own scripts, and network connections only to its own address (plus, once store accounts are configured, your Supabase project only). Even a bug could not send data elsewhere. |
| 20 | **No HTML injection:** all text (brand names and so on) is inserted as plain text. There is no `innerHTML` or `eval` anywhere. |
| 21 | **Encrypted backup:** AES-256-GCM, PBKDF2-SHA-256 with 600,000 iterations, random salt and IV, password of at least 8 characters. The password is never stored. |
| 22 | The app **refuses to run inside a frame**, to protect against another site embedding it. |
| 23 | Names are limited to 80 characters, and control characters are removed. |
| 24 | ⚠ **No app password, by your choice.** Anyone with the unlocked phone can read or change the inventory, and the browser storage is not encrypted by the app. Use a phone screen lock. |
| 25 | ⚠ **Shared origin on github.io.** Browser storage belongs to `https://<user>.github.io`. Any other site you publish on the same GitHub account could technically read this app's data. Do not publish untrusted pages on the same account, or use a separate GitHub account or custom domain for this app. |

## Store accounts (v1.3.0, at your request)

These change the original brief: a store's data now also goes online. Your answers: visible from any phone or computer; anyone can create an account; one account per store; existing data moves into a store; Supabase; offline counting that syncs later; recovery email; name + city.

| # | Decision | Why |
|---|---|---|
| 26 | **Off by default.** With no Supabase address in `js/config.js`, the app is the same local-only app as v1.2. Without logging in, the app also stays usable in local-only mode. | Nothing goes online until you configure it and someone logs in. |
| 27 | **One store = one account**, identified by name + city. Capitals, accents, spaces and punctuation are ignored ("optissimo / TUNIS" = "Optissimo / Tunis"). The database enforces uniqueness, not just the app. | Your rule, and it holds even with two phones signing up at once. |
| 28 | **Access control in the database (Row Level Security).** A store can read and write only its own rows; nobody can delete rows; anonymous visitors can only check if a name is taken and look up the login email. Tested on a real PostgreSQL 16. | Safe even if someone modifies the app. |
| 29 | **Keys** have 8–72 characters, are stored hashed by Supabase, and travel only over HTTPS. The app only ever holds the public key; the configuration tool refuses the secret key. | Standard Supabase security. |
| 30 | **Sync:** every change is noted on the phone in the same save as the change itself, then sent in a batch (2 s later, when Internet returns, every minute, and when the app is reopened). Then changes from other phones are received. | Counting never waits for the network, and nothing is lost offline. |
| 31 | ⚠ **Conflicts:** different lines from two phones add up normally. If two phones change the **same line**, the last one **sent** wins. | Simple and predictable. Merging the same line automatically could double-count. |
| 32 | ⚠ **Two inventories started on two phones without Internet** both become "in progress". The home screen shows a warning and History lets you close one. | Nothing is closed or deleted automatically. |
| 33 | **Logging in on a phone that already has its own data:** if the store is empty online, the phone's data moves into it (after confirmation). If the store already has data, a backup file is required first, then you type REMPLACER. Data is never merged or overwritten silently. | Your "never silently overwrite" rule. |
| 34 | **Logging out** removes the store's data from that phone. It stays online. If changes are not yet sent, you are warned that they would be lost. | A phone handed to someone else shows nothing. |
| 35 | ⚠ **Recovery email is visible** to anyone who knows the store's name and city. It is needed to log in with name + city + key without a server of our own. Use the shop's professional email. | The alternative was an extra paid server. |
| 36 | ⚠ **Emails need a sending service.** Supabase's built-in email only reaches your own Supabase team (2 per hour). Until custom SMTP is set up, "Clé oubliée ?" shows a clear message, and "Confirm email" should stay off. See `docs/SUPABASE-SETUP.md`. | Supabase rule since September 2024. |
| 37 | ⚠ **Free plan pause** after a week with too little activity. Data is kept, and the project is restored from the dashboard. | Supabase free-tier rule. |
| 37b | **"Confirm email" is off** (your choice). A store can be created without checking its email. Turn it back on once an email-sending service (custom SMTP) is set up in Supabase; the app already handles confirmation. | Supabase's built-in email can't reach other shops. |
| 38 | A new key does not disconnect phones that are already connected. A phone that loses its connection asks for the key again, without losing pending changes. | Supabase behaviour. Log out a lost phone by changing the key, then it has to log in again once its session expires. |

## OptiStock — shop management, Phase 2: data preparation (branch `phase2-data`)

Your answers: prices in dinar with 1 decimal; name OptiStock; stock products = inventory groups first, references added later; the latest closed inventory becomes the starting stock; prescriptions stay on one shop computer; no sale without stock (the product page helps to order it); order number format to be decided (default `2026-0001`).

| # | Decision | Why |
|---|---|---|
| 39 | **Additions only.** The phone database goes from version 2 to 3 by ADDING storage for products, stock movements, customers, orders, payments and prescriptions. The inventory storage is not touched. Tested: 301 inventory lines plus settings stay byte-for-byte identical (SHA-256) after the upgrade. | Your priority: never lose or change inventory data. |
| 40 | **Online database: one rule widened** (`supabase/migrations/2026-12-24-gestion-magasin.sql`). No row is changed; tested on PostgreSQL by comparing every existing row before and after. The server refuses `prescriptions`. | Safe migration. Prescriptions can never be sent, even by a bug. |
| 41 | **One full re-download per phone after the update.** v1.3 skipped data types it didn't know; a v1.4 phone asks the server for everything once. | No customer, product or sale is missed. |
| 42 | **Inventory changes are sent separately from shop data.** If a phone gets the new version before the SQL script has been run, the inventory still syncs, and the rest waits with a clear message. | Your inventory sync can never be blocked by the upgrade. |
| 43 | **Money is stored in millimes (whole numbers)**, typed and shown with 1 decimal (125,5 DT). | Exact sums; no rounding errors such as 0,1 + 0,2 ≠ 0,3. |
| 44 | **Stock = sum of movements** (starting stock, purchases, sales, returns, losses, adjustments, splits, cancellations). A quantity is never edited directly; corrections are new movements. | Two phones can never overwrite each other's stock changes, and the history is complete. |
| 45 | **Starting stock from the latest closed inventory:** one product per brand + target + type, quantity from finished locations only. Its records have fixed identifiers, so doing it twice or on two phones never doubles the stock. Médical → medical frames, Solaire → sunglasses. | Your answer 4. |
| 46 | **References later:** a group's stock is split into references; the total can't exceed the group's stock. | Your answer 3. |
| 47 | **A sale's stock exit has a fixed identifier** (order + line). Double tap, two phones, or sending twice: still one exit. | Your requirement: no duplicate stock deduction. |
| 48 | **Payments and balances:** the remaining balance is always calculated (total − payments not cancelled), never stored. Instalments are separate payments. A cancelled payment stays in the history. | Accurate balances, full history. |
| 49 | **Prescriptions stay on the device** where they are entered: never sent, not erased by logout. Restoring a backup that contains none keeps this computer's prescriptions (the restore message says so). Backups made on that computer include them. | Your answer 5. ⚠ If that computer is lost without a backup, its prescriptions are lost. |
| 50 | **Backup format 2** includes the shop data and checks its consistency (payment → order, movement → product, prescription → customer). Version 1 files (all your current backups) are still accepted. | Old backups stay usable. |
| 51 | A restore now asks for REMPLACER whenever the device has ANY data (inventory, customers, products, orders or prescriptions). | Before, only inventory data triggered it. |

## OptiStock — Phase 3: screens (branch `phase3-screens`, v1.4.0)

| # | Decision | Why |
|---|---|---|
| 52 | **Menu: Inventaire, Ventes, Clients, Stock, Plus** (Plus = counting, calculator, inventory history, settings). Bottom bar on phones, left menu on computers (1100 px and wider). The inventory screens themselves are unchanged. | Five buttons fit on a phone; daily work comes first. |
| 53 | **Starting stock is a button in Stock**, offered once, with a preview (pieces and products) before anything is written. Only finished locations count. Another device can't create it a second time. | Your answer 4, with a check before saving. |
| 54 | **Products are never deleted, only archived** (hidden, history kept, can be reactivated). The same for customers. | History and reports stay complete. |
| 55 | **Direct sale: only products in stock are offered; the sale is refused if stock is short** (checked again at save time, not just on screen). A product at 0 shows "Commander ce produit pour un client". | Your answer 6. |
| 56 | **Custom order lines:** "taken from stock now" or "to order" (leaves stock on delivery). Free lines (lenses, labour) have no stock. Delivery is refused if the stock isn't there yet. | No stock exit before the product arrives; never negative by mistake. |
| 57 | **Cancelling a sale or order puts the stock back, once.** The cancelled sale stays in the history; any money paid shows as "à rembourser". A cancelled order can't be changed. | Your rule: no data loss, no double movement. |
| 58 | **A payment can't exceed the remaining balance.** A mistaken payment is cancelled (shown crossed out), never deleted. | Accurate balances and history. |
| 59 | **Order numbers: 2026-0001, restarting each year.** If two phones offline both use the same number, the later one shows as 2026-0001-B on every device. | Your answer 7 (default proposed). |
| 60 | **Prescriptions: one device is the "ordinateur des ordonnances"** (switch in Settings). Only there can they be entered and viewed; elsewhere the customer page says where they are. Values are checked (SPH/CYL/ADD in 0,25 steps, AXE 0–180, AXE required when CYL is not 0). The app records the values only and calculates nothing. | Your answer 5; prevents typing errors. |
| 61 | **Customers with the same phone number** (comparing the last 8 digits, so "+216 98 123 456" = "98123456"): the app asks before creating a duplicate. | Avoids two records for one person. |
| 62 | **Texts are in one place per language** (`js/i18n.js`, French by default) for the new screens' lists (categories, statuses, payment methods, movements). | Ready for another language later. |

## OptiStock — Phase 4: dashboard and reports (branch `phase4-reports`, v1.5.0)

| # | Decision | Why |
|---|---|---|
| 63 | **Accueil (dashboard) is the first button and opens by default.** Inventaire moves into Plus (still one tap away). | Daily work first; counting is occasional. |
| 64 | **A sale counts on its order date, a payment on its payment date.** So "Chiffre d’affaires" (sales) and "Encaissé" (money received) can differ, for example with a deposit now and the balance next month. | Standard and predictable; both figures are shown. |
| 65 | **Cancelled sales are not counted** in sales or categories; they are listed separately. Money actually received for a cancelled sale stays in "Encaissé" and appears under "À rembourser" until refunded. Cancelled payments are never counted. | Reports match the till. |
| 66 | **"Reste à payer" is always today's situation for ALL sales**, whatever period is chosen. | That's the money the shop is owed now. |
| 67 | **Free lines (custom lenses, services) are reported under "Autres"** in the category report; best sellers list stock products only. | Every dinar appears in exactly one category, and the totals match. |
| 68 | **Exports: Excel (6 sheets: summary, by day/month, categories, best sellers, balances, cancelled) and PDF**, created on the device. Amounts in dinars with 1 decimal. | Your requirement; nothing is sent anywhere. |
| 69 | **No shortage alerts** on the dashboard (it shows only the number of pieces in stock). | You asked for none. |

## OptiStock — simple stock version (branch `simple-stock`, v1.6.0)

Your request: for now, only stock management, i.e. the flow of products (how many glasses, type, target). Hide the rest, don't delete it.

| # | Decision | Why |
|---|---|---|
| 70 | **Menu: Accueil, Stock, Inventaire, Ventes, Clients, Plus.** Ventes and Clients (customers, prescriptions, custom orders, payments) open a page "En cours de mise à jour". | Your answer: keep the buttons, say the part is being updated. |
| 71 | **Nothing is deleted.** Customers, orders, payments and prescriptions already entered stay stored, backed up and synced. The full version is switched by one setting in `js/features.js` (`FULL_SHOP`). | Hiding only, reversible. |
| 72 | **A sale = "Vente" in a product's Sortie screen: quantity only**, no price, no customer. Refused if the stock is short. Recorded as a stock movement "Vente" (same type as before, so old v1.5 devices accept it). | Your answer "A Sortie line". |
| 73 | **Stock shows how many glasses by type × target** (table at the top of Stock and on Accueil). | "it include just how many glasses, type, target". |
| 74 | **Accueil: pieces in stock, type × target table, today and this month (entries, sold, losses).** | Flow of products. |
| 75 | **Stock reports (day/month/year): start stock, entries, sold, losses, adjustments, end stock** (the sum is checked), by type, by target, best sold, by day/month; Excel and PDF. A cancelled sale reduces "sold". Splits into references don't change totals. | Quantities only, no money. |
| 76 | The prescriptions setting is hidden while customers are hidden. | Belongs to the hidden part. |

## OptiStock — inventory → stock (branch `step1-inventory-stock`, v1.7.0, step 1 of the update)

Your request: when an inventory is closed, its counted quantities must become the stock automatically, with no duplicates, and the stock must stay right after every operation. Your answers: S1 comparison screen, S2 "déjà compté ?" question, uncounted products keep their stock with a "non trouvé" mark (Q1), references hidden.

| # | Decision | Why |
|---|---|---|
| 77 | **Closing an inventory opens a comparison screen** (Compté / En stock / Nouveau / Écart, plus "Non trouvés"). Confirming closes the inventory AND updates the stock in one transaction. | S1. You see the numbers before anything changes; all or nothing. |
| 78 | **One correction line per inventory and product, with a fixed identifier** (`open:<inventaire>:<produit>` for the first one = stock de départ, `inv:…` afterwards = "Correction d'inventaire"). It is **recalculated, never added**, every time the inventory is closed. | Closing twice, on two devices, or after a reopen (step 2) can never double the stock. Tested on two devices closing offline. |
| 79 | **Calculation: new stock = counted + movements the count did not see**: sales/entries made during the inventory after their location was counted, and anything recorded after the inventory was closed. | Sales, entries and losses stay in the history; the stock equals the count. |
| 80 | **During an open inventory, every Entrée / Vente / Perte / Ajustement asks "l'emplacement a-t-il déjà été compté ?"** (required). Stored on the movement (`duringSession`, `afterCount`). | S2: a long inventory stays exact even if you sell while counting. |
| 81 | **Products in stock but found nowhere keep their stock**, marked "N non trouvé(s)". The mark goes down with each sale and disappears with "Retrouvé" or when a later inventory counts them. | Your answer Q1 / S3. |
| 82 | **An inventory closed with the old version is offered once on the Stock page ("Mettre à jour le stock")**, through the same comparison screen. Only the latest closed one; never if it already has stock lines. It is not done silently in the background. | Your first inventory (you never pressed "Créer le stock de départ"). A phone not yet synced must not add stock a second time. |
| 83 | **A closed inventory record is never modified** when it is reported to the stock: the trace goes in the settings (`stockFromSession`). Inventories closed from now on get `closedAt` (first close, kept), `lastClosedAt`, `stockAt`. | "Preserve the previous inventory without modifying its historical records." Tested byte for byte. |
| 84 | **New products in the simple version = brand + target + type**, like the inventory; an existing one is reopened instead of duplicated. "Répartir en références" and "Modifier" are hidden for these products (existing data kept). | Your answer 13: references cancelled for now. Avoids two products for the same glasses. |
| 85 | **"Nouvel inventaire" while one is open**: first "Clôturer l'inventaire en cours" (comparison), then back to the form. | Closing now updates the stock, so it must go through the comparison screen. |
| 86 | No server change: new optional fields only, and the existing movement reasons (`opening`, `adjustment`) so v1.6 devices still accept the records. | Safe update; no SQL needed for this step. |

## OptiStock — reopen an inventory (same branch, v1.7.0, step 2 of the update)

| # | Decision | Why |
|---|---|---|
| 87 | **"Rouvrir l'inventaire"** on the inventory's page, after a confirmation message. Only the **most recent** inventory, only when **no inventory is open**, and never once a **newer inventory has been started** (the reason is shown instead of the button). | Your answers 7 and 8. |
| 88 | **Nothing is deleted on reopening**: lines, locations and progress stay. The **first closing date (`closedAt`) is kept**; each reopening is dated (`reopens`), and the last close is `lastClosedAt`. The page shows "Clôturé le … · rouvert le … · clôturé de nouveau le …". | Keep the history and the original closing information. |
| 89 | While reopened, the normal inventory screens work again: add, correct, delete lines, reopen a location. The "déjà compté ?" question applies to sales and entries again. | Same rules as any open inventory; no second editing system. |
| 90 | **The stock does not change when reopening.** At the new close, the same correction line is **recalculated** (counted − what the count had seen at the FIRST close). Sales made between the two closes and during the reopen stay counted. | Answer to "what happens to the stock after a reopen": no duplicates, nothing overwritten. Tested on one and two devices. |

## OptiStock — welcome page and sign-in (branch `step3-welcome`, v1.8.0, step 3 of the update)

| # | Decision | Why |
|---|---|---|
| 91 | **Replaces the old rule "no login when opening the app"**: when nobody is signed in on a device, the app opens on a **welcome page** (OptiStock, "Bienvenue sur OptiStock – Votre magasin d’optique, organisé en un seul endroit.", Se connecter / Créer un compte). Every internal page redirects there; the menu is hidden. | Your request (welcome page, protected pages) and your answer 1. Text in French (default language). |
| 92 | **Same account system as before** (Supabase): sign in with shop name + city + password; sign up adds a recovery email; "Mot de passe oublié ?" sends a link to that email. No second system, nothing stored in plain text, no fake login. "Clé" is now called "Mot de passe" everywhere. | Your answers 2–4. |
| 93 | **You stay signed in** until "Se déconnecter"; a signed-in device opens directly on Accueil, also without Internet. After signing in, the app opens the dashboard. Signing out returns to the welcome page. | Your answer 5; counting must keep working offline. |
| 94 | **A device with data that is not signed in keeps its data.** It shows the welcome page; signing in then follows the existing protections: empty shop → the device's data moves to the shop; shop with data → a backup is required and "REMPLACER" must be typed before anything is replaced. Tested with an inventory created by version 1.2. | "My existing inventory data must not disappear." |
| 95 | **Restoring a backup now requires being signed in** (Paramètres is an internal page). | Consequence of protecting all internal pages. |
| 96 | Installations without a configured account server (development copies only; the live app always has one) run locally without the welcome page. Tests of the inventory and stock run that way; tests of accounts run against a fake server. Never against the real shop data. | The guard needs an account server to sign in to; tests must not touch real data. |

## OptiStock — dashboard (branch `step4-dashboard`, v1.8.0, step 4 of the update)

| # | Decision | Why |
|---|---|---|
| 97 | **Dashboard order**: 1 shop information, 2 important figures, 3 Travail en attente, 4 recent activities. | Section 6 of your request. |
| 98 | **Shop information** (shop name and owner/manager required; email, phone, address optional) is saved in the shop's own settings, synced to its devices, editable in Paramètres › Informations du magasin. Nothing is hardcoded. Shown right after creating an account. The dashboard name is **separate** from the sign-in name; the email is prefilled with the recovery email but changing it does not change the recovery email. The old "Nom du magasin" field in Paramètres is replaced by this form (no duplicate). | Your request and answer Q5. |
| 99 | **Simple custom orders are back** (tab "Commandes"): customer name (+ phone), description, order date, expected delivery date, status. **No prices or payments** (still hidden, data kept). A customer with the same name (and phone) is reused. Direct sales with prices and the Clients pages stay "en cours de mise à jour". | Answer Q2 = a. |
| 100 | **Statuses**: En attente, En préparation, Prête (ready in the shop), **À livrer** (to bring to the client, new), Livrée, Annulée. Each change is recorded with its time (status history on the order). Livrée/Annulée leave Travail en attente and stay in the order history. Cancelling asks for confirmation. | Your list of statuses and answer Q3. |
| 101 | **Manual tasks**: title, optional note, optional date, optional linked order. "Fait" moves a task to "Tâches terminées" (can be put back); delete asks for confirmation and reaches every device. Late tasks and orders are marked in red. | Answer Q4. |
| 102 | **Recent activities**: the last 10 events with date and time — sales, entries, losses, returns, inventory closed / reopened / closed again, stock updated by an inventory (one line per inventory, not one per product), order created and each status change, task done. | Answer Q6. |
| 103 | **Figures**: pieces in stock, sold today, sold this month, entries this month, pending orders, tasks to do, and entries/sales/losses since the last closed inventory. | Answer Q7. |
| 104 | **Tasks need a one-time SQL script** in Supabase (`supabase/migrations/2026-12-26-taches.sql`): it only widens the list of allowed data types — no row is deleted or changed (tested on PostgreSQL 16 from the live schema with existing rows). Until it is run, tasks stay on the device that created them with a clear message; everything else keeps syncing. A device still on v1.7 simply ignores tasks and "À livrer" orders until it updates (nothing is lost). | Safe migration; no data loss if steps are done in a different order. |
| 105 | The local database goes to version 4: it **only adds** an empty "tasks" table. Backups now include tasks. | Never touch existing inventory data. |

## OptiStock — Clients and glasses references (branch `step5-clients`, v1.9.0, step 5 of the update)

| # | Decision | Why |
|---|---|---|
| 106 | **Clients tab reopened as in v1.4, without money**: list with search (name or phone), add/edit (name, phone, address, birth date), archive. The client page shows the client's orders (description, status) and glasses references. No prices, payments or direct-sale buttons. | Your answer "As in v1.4, no money". |
| 107 | **Glasses reference** = brand chosen from your brand list (or "sans marque / autre") + free text (model, color, size), date (today by default), optional note, optional link to one of **that client's** orders. Several per client, newest first. The order page shows its linked references and links to the client. | Your answers: brand + free text, several with history, optional order link. |
| 108 | A reference can be corrected, or deleted after a confirmation (for one entered by mistake). | Typing errors must be fixable; deletion asks first and reaches every device. |
| 109 | References are **separate synced records** (new kind "glasses"), not a list inside the client: two devices adding references to the same client offline both keep theirs. | Data integrity. |
| 110 | **One SQL script** (`supabase/migrations/2026-12-27-taches-et-references.sql`) allows tasks and references; it replaces the tasks script (run this one only). It changes no row; tested from the v1.7 and v1.8 server schemas with existing rows. Until it is run, tasks and references stay on the device that created them, with a message; the rest keeps syncing. | Safe migration. |
| 111 | **Prescriptions stay hidden** (data kept on the prescription computer). New order from a client page uses that client directly (no duplicate client). Local database version 5 only adds an empty "glasses" table; backups include references. | Your answer "Keep hidden for now"; never touch existing data. |

## OptiStock — shop account deleted online (branch `fix-recreate-account`, v1.9.1)

| # | Decision | Why |
|---|---|---|
| 112 | When a device waiting to reconnect finds that its shop **no longer exists online** (account deleted in Supabase), the "Reconnexion nécessaire" card says so and offers **"Créer un nouveau compte avec les données de cet appareil"**. After a confirmation, the device is detached from the deleted account **without erasing anything**, then "Créer un compte" moves all its data into the new shop (existing "Déplacer les données" path). | Your shop account was deleted by mistake; the only way out was "Se déconnecter", which erases the device. |
| 113 | If the new shop is created with the **same name and city**, a second device that signs in with the new password is detached the same way (a name + city belongs to only one shop, so the old one is gone), then the usual protections apply: forced backup, then typing REMPLACER, before its data is replaced by the shop's. | No device loses data silently. |
| 114 | Detaching is refused when the device is not waiting for a reconnection, and when the old shop still exists online. | Never detach a working account by mistake. |

## Verified by tests

Calculations:
- 9 unit tests.
- A randomized check of 300 random inventories × 75 filter combinations, compared against an independent count.

Report, backup and encryption unit tests: 8.

Browser tests: 29, covering all 14 scenarios from your brief:
- entries, empty location, reopening, the same brand in several locations, filters and exclusions;
- restart, offline mode, Excel and PDF content (read back with independent readers), backup and restore including the encrypted case and a wrong password;
- invalid quantities and duplicate brands, a simulated full storage, and corrupted or modified backup files.

Simple stock version: 6 unit tests on the stock flow with hand-checked quantities (`tests/stock-reports.test.mjs`) and a browser test (`tests/e2e-simple.mjs`, 10 steps). The full-version tests still pass (they switch the full version on in the test browser only).

Phase 4 (reports): 7 unit tests with figures checked by hand (`tests/shop-reports.test.mjs`: periods incl. leap year, sales vs received, cancellations, categories, balances, refunds, dashboard, valid Excel/PDF) plus 2 browser steps (dashboard figures, reports and both exports).

Phase 3 (screens): browser test of a full shop day (`tests/e2e-shop.mjs`, 24 steps: starting stock, references, deliveries, losses, customers, prescriptions, sales, instalments, cancellations, custom order to delivery, backup, inventory unchanged, phone and computer layout) and two-device test (`tests/e2e-shop-sync.mjs`, 8 steps: offline sales on both phones, duplicate numbers, payments, cancellation, prescription never sent, starting stock once).

Phase 2 (shop data): 11 more unit tests (money, stock, starting stock, splits, sales, balances, order numbers, backups v1/v2); migration test on PostgreSQL (`tests/sql/run-migration.sh`); browser upgrade test from a real v1.3 state (`tests/e2e-upgrade.mjs`, 11 steps).

Store accounts (v1.3.0): 5 sync unit tests; 6 security tests of `supabase/schema.sql` on a real PostgreSQL 16 (`tests/sql/run.sh`); 16 browser steps with several simulated phones and a simulated Supabase (`tests/e2e-accounts.mjs`): moving existing data, duplicate store, wrong key, offline counting, deletions, same-line conflict, another store's isolation, logout, lost key, expired connection, a phone with its own data, and email confirmation.

Not tested here: installation on a real Android phone, 

Dashboard (v1.8, step 4): 6 unit tests (`tests/dashboard.test.mjs`: pending work, sorting and lateness, activities limited to 10 with one line per inventory, figures since the last inventory, record checks) and a browser test (`tests/e2e-dashboard.mjs`, 20 steps: shop information and its checks, Paramètres, dashboard order, orders and every status, tasks done/undone/deleted, cancelled order kept in history, activities, phone and computer layout, backup). Two-device test extended: server without the tasks script, then tasks, shop information and status changes reach the other device, deletion too.\n\nClients (v1.9, step 5): 1 unit test (reference records) and a browser test (`tests/e2e-clients.mjs`, 15 steps: list and search, new client and known phone, page without prices or prescriptions, references added/sorted/linked/corrected/deleted, link refused to another client's order, order from the client page without duplicate client, archive, old prescription and payment kept, backup, phone and computer). Two-device test: references added offline on both devices for the same client are both kept.\n\nDeleted account (v1.9.1): `tests/e2e-recreate.mjs`, 9 steps with two devices: account deleted online, data intact, old password refused clearly, cancel changes nothing, new account receives every record identical (including a sale made after the deletion), second device joins with backup + REMPLACER, detach refused on a working account.\n\nReal Supabase project (`tests/live-check.mjs`, 8 checks, all passing on 2026-12-23): store creation, sync between two phones including offline counting, another store blocked from reading, writing, changing or deleting, a duplicate store refused by the server, a wrong key, and logout then login again. That is the first thing to do once the app is online.

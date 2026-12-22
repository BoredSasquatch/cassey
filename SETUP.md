# Cassey setup guide

Cassey is Kehelmala Productions' casting database. It runs as a website on **GitHub Pages**, keeps its data in its own **Supabase** project, and the team signs in with their **Kehelmala Microsoft 365 accounts**.

This guide does two jobs:

- **Finishing the setup.** The Supabase project already exists, and database files 001 to 007 have all been run. Start at step 4.
- **Rebuilding from scratch,** if the project is ever lost. Follow every step in order, then restore the latest backup (see "Restoring a backup" at the end).

Keep a notes file open: you'll copy a few values from one site to another.

> **Keys, the short rule.** The only key that ever goes into a file is the **publishable** key, in `config.js`. Never put the **service_role** (secret) key, the **Vault data key**, the database password or the Microsoft client secret into a file, an email or a chat. Keep them in your password manager.

> **Try it first.** With `config.js` left blank, Cassey opens in **demo mode** with invented people. Nothing is saved or shared in demo mode.

---

## 1. The Supabase project

**Already done.** The project is:

- Name: `cassey`
- Organisation: **Kehelmala Productions**
- Region: **Southeast Asia (Singapore)** (`ap-southeast-1`)
- Project URL: `https://yzlzhwrmgdqjxypghkti.supabase.co`
- Plan: Free. It is Cassey's own project, separate from Gear Cage and the art store.

**Rebuilding only:**

1. Go to **supabase.com** and sign in.
2. Click **New project**.
   - Organisation: **Kehelmala Productions**
   - Project name: `cassey`
   - Database password: click **Generate a password** and save it in your password manager.
   - Region: **Southeast Asia (Singapore)**
3. Click **Create new project** and wait until it says the project is ready.
4. Go to **Project Settings**, then **API Keys**. Copy the **Project URL** and the **publishable** key (it starts `sb_publishable_`) into your notes. Don't copy the secret key.

## 2. The data key in Vault

Bank account and NIC numbers are encrypted with a key kept in Supabase **Vault**. It is made once, inside Supabase, and never shown to anyone. Skip this step if the project already has it (it was made with files 001 to 004).

1. Open **SQL Editor** in the left menu, then **New query**.
2. Paste this one line and click **Run**:

   ```sql
   select vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'cassey_data_key');
   ```

   You should see one row with a long id. That's the key's id, not the key.

Run it **once only**. Running it a second time makes Supabase refuse, because the name is taken. That's fine and changes nothing.

> When rebuilding to restore a backup, you can skip this step: restoring puts the old key back. If you've already run it, that's fine too.

## 3. The database files

The files are in the `supabase` folder, numbered 001 to 007. Run them **in order**, each one once.

| File | What it does | Status |
|---|---|---|
| `001-schema.sql` | the tables | run 14 Dec 2026 |
| `002-security.sql` | who may see and change what, the starting roles | run 14 Dec 2026 |
| `003-storage.sql` | the private headshot storage | run 14 Dec 2026 |
| `004-hardening.sql` | fixes after the first review | run 14 Dec 2026 |
| `005-backup.sql` | backup and restore | run 15 Dec 2026 |
| `006-people-and-privacy.sql` | Team screen and privacy fixes, the keep-alive check | run 15 Dec 2026 |
| `007-final-review.sql` | Microsoft sign-ins only, only the author edits a note or grade, stricter backups | run 21 Dec 2026 |

Don't run a file again if its status says it has been run (when rebuilding, run them all). For each file:

1. Open the file on your Mac (in TextEdit or any text editor), select everything and copy it. Copy the **text**, not the file or its name.
2. In Supabase, open **SQL Editor**, then **New query**.
3. Paste the text and click **Run**.
4. You should see "Success. No rows returned". If you see an error, stop and send the error message (not the data) to whoever is helping you.

If Supabase shows a warning about "destructive operations" or "row level security", read it, then click **Run this query** to go ahead. The files are written to be safe to run on Cassey.

## 4. Microsoft sign-in

You need to be a Microsoft 365 admin for Kehelmala, or ask whoever is.

1. Go to **entra.microsoft.com** and sign in with your work account.
2. Open **Applications**, then **App registrations**, then **New registration**.
   - Name: `Cassey`
   - Supported account types: **Accounts in this organizational directory only** (single tenant).
   - Redirect URI: choose **Web** and enter `https://yzlzhwrmgdqjxypghkti.supabase.co/auth/v1/callback` (use your new Project URL if you are rebuilding).
   - Click **Register**.
3. On the app's **Overview** page, copy the **Application (client) ID** and the **Directory (tenant) ID** into your notes.
4. Open **Certificates & secrets**, then **New client secret**.
   - Description: `Supabase`. Expires: **24 months**.
   - Copy the secret's **Value** straight away: it is shown only once. You don't need the Secret ID.
   - Put a reminder in your calendar for 23 months from now. When the secret expires, sign-in stops until you make a new one and paste it into Supabase.
5. Open **Token configuration**, then **Add optional claim**. Choose **ID**, tick **email** and **xms_edov**, and click **Add**. If Microsoft asks about Graph permissions, accept.
6. In **Supabase**, go to **Authentication**, then **Sign In / Providers**, then **Azure**.
   - Turn **Enable Sign in with Azure** on.
   - **Application (client) ID**: from step 4.3.
   - **Secret Value**: from step 4.4.
   - **Azure Tenant URL**: `https://login.microsoftonline.com/` followed by the Directory (tenant) ID from step 4.3. This keeps sign-in to Kehelmala accounts only.
   - Click **Save**.
7. On the same **Sign In / Providers** page, open **Email**, turn it **off** and click **Save**. Supabase has it on by default, and while it is on, anyone could make an account with an email and password.
   - Leave **Allow new users to sign up** **on**: your team's first Microsoft sign-in needs it.
   - Then open **Authentication**, **Users**. Before anyone signs in for the first time, this list should be empty. If someone is listed whose provider is **Email**, delete that user.

## 5. Where sign-in sends people back to

1. In **Supabase**, go to **Authentication**, then **URL Configuration**.
2. **Site URL**: `https://boredsasquatch.github.io/cassey/`. Click **Save**.
3. Under **Redirect URLs**, click **Add URL** and add `https://boredsasquatch.github.io/cassey/**` (the two stars at the end matter). Click **Save URLs**.

## 6. The GitHub repository

1. Fill in `config.js` first, on your Mac. Open `cassey-app/config.js` in a text editor and put in the Project URL and the **publishable** key:

   ```js
   supabaseUrl: "https://yzlzhwrmgdqjxypghkti.supabase.co",
   supabaseKey: "sb_publishable_...",
   ```

   Save it. The publishable key is safe to publish: the database rules decide what anyone can see.
2. Go to **github.com**, signed in as `boredsasquatch`, and click **New repository**.
   - Repository name: `cassey`
   - Visibility: **Public** (free GitHub Pages needs it). Only the app's code is public. Actor data stays in Supabase behind sign-in.
   - Click **Create repository**.
3. On the new repository page, click **uploading an existing file**.
4. In Finder, open the `cassey-app` folder. Select **everything inside it** (`index.html`, `config.js`, `sw.js`, `manifest.webmanifest`, `SETUP.md` and the `css`, `js`, `img` and `supabase` folders) and drag it onto the GitHub page. The empty `assets` folder won't upload, and that's fine. Upload the **contents** of `cassey-app`, not the folder itself, and nothing from outside it.
5. Choose **Commit directly to the main branch** and click **Commit changes**.

Never upload anything from `Context`, `cassey-import`, `cassey-tests` or `docs`, and never a backup file or a CSV.

## 7. Turn on GitHub Pages

1. In the repository, open **Settings**, then **Pages**.
2. Under **Build and deployment**, Source: **Deploy from a branch**. Branch: **main**, folder **/ (root)**. Click **Save**.
3. After a minute or two the page shows `https://boredsasquatch.github.io/cassey/`. Open it: you should see **Sign in with Microsoft**.

## 8. The keep-alive job

Free Supabase projects pause after a week with no activity, and a paused project would make actors' form and signing links fail. A small job on GitHub calls a harmless check (`ping`, added by file 006, which reads no data) once a day so Cassey never sits idle. Run file 006 before this step, or the job fails.

Hidden folders (their names start with a dot) don't upload by drag and drop, so this file is made by hand:

1. In the repository, click **Add file**, then **Create new file**.
2. In the name box type `.github/workflows/keep-alive.yml` (typing the `/` makes the folders).
3. Open `cassey-app/.github/workflows/keep-alive.yml` on your Mac (in Finder press **Cmd + Shift + .** to see hidden folders), copy all its text and paste it into the big box.
4. Click **Commit changes**, then **Commit changes** again.
5. Open **Settings**, then **Secrets and variables**, then **Actions**, then the **Variables** tab. Click **New repository variable** twice:
   - Name `URL`, value `https://yzlzhwrmgdqjxypghkti.supabase.co`
   - Name `KEY`, value the **publishable** key (the same one as in `config.js`)

   Use **Variables**, not Secrets: both values are already public in `config.js`. Never put the secret key here.
6. To check it, open the **Actions** tab, click **Keep Cassey awake**, then **Run workflow**. A green tick means it worked.

GitHub turns scheduled jobs off in a repository with no changes for 60 days. If the **Actions** tab ever shows the job as disabled, click **Enable workflow**.

## 9. The first sign-in and the admin

1. Open `https://boredsasquatch.github.io/cassey/` and click **Sign in with Microsoft**. Sign in with your Kehelmala account. You'll be signed in but see nothing yet: new people wait for approval.
2. In **Supabase**, open **SQL Editor**, then **New query**. Paste this line, put your own sign-in email in place of the example, and click **Run**:

   ```sql
   update public.profiles set role = 'admin', active = true where email = 'first.admin@example.com';
   ```

   You should see "Success. 1 row affected". If it says 0 rows, check the email matches the one you signed in with.
3. Reload Cassey. You're the admin.

From now on, approve everyone else on the **Team** screen: they sign in once, then appear under **Waiting for approval**. Pick their role and click **Approve**.

---

## Live smoke test before the real import

Do this once, after steps 1 to 9 and **before** importing any real actor. So far Cassey has only been tested with pretend data on one computer. This checks the real one, and takes about half an hour. Use only invented details. If a check fails, stop and don't import: note which one and what the message said.

You need two Kehelmala Microsoft accounts: yours (the admin) and a **test casting account** (a spare account, or a colleague's). Sign in with the second one in a private browser window.

**Sign-in**

1. Sign in with the test account. You should see **Waiting for approval**, and nothing else.
2. As admin, open **Team**, give the test account the **Casting** role and click **Approve**. Reload the private window: the Actors screen opens.

**As admin**

3. Add an actor called `Smoke Test Person`, with an invented phone number and a guardian.
4. Add a headshot, then replace it with another picture. The new one should show.
5. Add a note and an audition grade. Both should show your name.
6. Set the actor to **Do not cast** with an invented reason.

**As a producer** (on **Team**, change the test account's role to **Producer** and reload the private window)

7. Under **Bank and ID**, click **Edit**, type an invented account number and NIC, and save. Click **Show**: both should be exactly what you typed.

**As casting** (change the test account back to **Casting** and reload the private window)

8. Open the actor. There should be no **Bank and ID** section, and the Do not cast reason should not show.
9. Add a note and a grade. Both should show the test account's name.

**The audit log and backup, as admin**

10. Open **Audit log**. The test account should be listed for showing the bank details, with its email beside the name.
11. Click **Export my data** on the actor and check that a file is saved. Delete the file afterwards.
12. Open **Backup** and click **Back up now**. Then choose the saved file under **Restore or check a backup**, type the passphrase and click **Check a backup file**: it should open and count 1 actor.

**Restore on an empty Cassey**

13. Click **Erase** on the test actor. The Actors screen should now show 0 actors. Restore refuses unless Cassey is completely empty. **Never empty a Cassey that holds real actors to try this.**
14. On **Backup**, choose the file from check 12 and click **Restore**. The actor should come back with the notes, grades and headshot. Click **Show** under **Bank and ID**: the number should be the same as before.

**Finish**

15. In GitHub, run **Keep Cassey awake** (step 8). It should show a green tick.
16. **Erase** the test actor again, delete the test backup file, and deactivate the test account on **Team** if nobody will use it.

When every check passes, Cassey is ready for the real import.

---

## Using the Team screen

- **Waiting for approval:** people who have signed in once. Choose a role and click **Approve**.
- **People:** change someone's role with the drop-down, or click **Deactivate** when they leave (they can no longer see anything; **Reactivate** undoes it).
- **Roles and permissions:** tick a box to let everyone with that role do that thing. Cassey always keeps at least one active person who can **Manage people**, so it refuses a change that would leave nobody.
- **Back up and restore** gives a role everything: a backup file holds every bank and ID number, gender identity and Do not cast reason. It works only for a role that also has **See bank and ID**, **See gender identity** and **Read Do not cast reasons**.
- Every change here is recorded in the **Audit log**. So is any change to a person's name. The log shows each person's sign-in email beside their name.

## Privacy requests

On an actor's profile, under **Privacy**:

- **Export my data** (needs the Export permission) saves one file with everything Cassey holds about that actor: their details, guardians, notes, grades, productions and headshot. Bank and ID details, gender identity and Do not cast reasons are included only if you are allowed to see them. The file is named with the actor's id, not their name. Send it to them through a private channel, then delete your copy.
- **Erase** (needs the Delete permission) asks you to type the actor's full name, then deletes their headshot files and everything else about them. If they have worked on a production, a record with only their name stays, so Kehelmala keeps the documentation.
- **What Erase does not reach:** backup files made before the erase still hold the actor's details, and the audit log keeps their name beside the erase entry. If someone asks to be forgotten, erase them, make a new backup, then delete the older backup files. Until those are gone, don't tell the person that everything has been deleted. If you ever restore an older backup, erase them again.

## Backups

Go to **Backup** and click **Back up now** at least once a week. The admin sees a reminder on the Actors screen when the last backup is more than 7 days old. Store the file in the restricted Kehelmala OneDrive folder and keep the passphrase in your password manager: without it the file can't be opened.

**Restoring a backup** (after a rebuild): do steps 1 and 3 to 9, sign in as admin, open **Backup**, choose the file, type its passphrase and click **Restore**. Restore only works on an empty Cassey. Afterwards, everyone signs in again and you approve them on the Team screen.

## Updating the app later

Upload changed files to the repository the same way (they replace the old ones). Also change `VERSION` in `sw.js` (for example `cassey-v13` to `cassey-v14`) so browsers pick up the update.

## If something goes wrong

- **Sign-in goes to `localhost` or loops back:** check step 5. The Site URL and the redirect URL must match the Pages address exactly.
- **Microsoft says the redirect URI doesn't match:** the redirect URI in step 4.2 must be exactly the Project URL followed by `/auth/v1/callback`.
- **"Waiting for approval" after signing in:** the admin hasn't approved you yet, or your account was deactivated.
- **Someone signed in but isn't on the Team screen:** Cassey lists only people whose account was made by a Microsoft sign-in. In Supabase, open **Authentication**, **Users**, and delete their user there if its provider is **Email**. Then ask them to sign in with Microsoft again.
- **The project is paused:** open the Supabase dashboard and click **Restore project**. Nothing is lost. Then check the keep-alive job in step 8.

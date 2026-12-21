# Backup and restore

Applies to the live Supabase project "Construction" (`oeadisqfuyhelppinaxw`). Updated 2026-12-21.

## Where things stand

- **Supabase makes no backups of this project.** It is on the Free plan, and Supabase only backs up Pro, Team and Enterprise projects ([Supabase docs](https://supabase.com/docs/guides/platform/backups)).
- The one export ever made (2026-11-17) lived in a temporary workspace, left out sign-in accounts, and was never restored.
- `.github/workflows/backup.yml` replaces it. Once the setup below is done, it runs every day: it backs up the database, restores the backup into a throwaway server on the runner, and compares the two.
- The check has passed on a stand-in database built from this repo's migrations. It has **not yet run against the live database**, because it needs the connection string.

## Setup (once, by the owner)

1. In Supabase, open **Project settings → Database** and reset the database password. The app does not use this password, so nothing stops working.
2. Press **Connect** at the top of the project and copy the **Session pooler** address (port 5432). Put the new password into it. The direct address does not work from GitHub, and neither does the transaction pooler (port 6543).
3. In GitHub, open **Settings → Secrets and variables → Actions** and add:
   - `SUPABASE_DB_URL`: the address from step 2.
   - `BACKUP_PASSPHRASE`: a long random passphrase. Save it in a password manager too. **Without it the backups cannot be opened.**
4. Make the repository private (**Settings → General → Change visibility**). Until then the check runs but no backup is kept, because anyone can download files from a public repository's runs.
5. Open **Actions → Backup and restore check → Run workflow**.

If a run fails, GitHub opens an issue assigned to the repository owner.

## What is checked

`scripts/backup/backup-restore-check.sh` reads the live database in one read-only transaction. It can only restore to a temporary server that it creates and deletes; there is no option to restore anywhere else. It then compares:

- every row of every table, including sign-in accounts
- number sequences
- access rules, row level security, and what each role may read, write or run
- functions, triggers, constraints, indexes and views

`scripts/backup/self-test.sh` proves the check works: it damages a restored copy in five ways and expects each one to be caught. It runs on every pull request that touches migrations or the backup.

## Not covered

- **Uploaded files.** The database holds only their details. There were no uploaded files on 2026-12-21. Before customers start uploading, add a copy of the `buildops-documents` bucket.
- **Supabase and Vercel settings**, such as sign-in options, email settings and secrets.
- **More than one backup a day.** Up to 24 hours of work could be lost. Supabase Pro adds its own daily backups, and point-in-time recovery is a paid extra.

## Opening a backup

Download the newest `database-backup` file from **Actions → Backup and restore check**, unzip it, then:

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -in myla-<date>.tar.enc -out backup.tar
mkdir restored && tar -C restored -xf backup.tar
pg_restore --list restored/database.dump | head
```

## Recovering for real

This path has not been rehearsed on Supabase itself. Rehearse it on a spare project before relying on it.

1. Set maintenance mode on, so nobody adds work that would be lost.
2. Create a **new** Supabase project in the same region. Never restore over the live one.
3. Build the schema from `supabase/migrations`, leaving out `20261203000000` and `20261222000000` (see `SUPABASE.md`).
4. Clear the rows the migrations added, then load `auth` data, then `public` data, with `pg_restore --data-only`.
5. Run `scripts/backup/fingerprint.sql` on the new project and compare it with `fingerprint.txt` from the backup.
6. Point the Vercel environment variables at the new project, redeploy, and check sign-in, one invoice and `/api/health`.

## Older scripts

`export-logical-backup.mjs`, `verify-logical-backup.mjs` and `restore-logical-backup.mjs` are superseded. Their table list is from November and misses eight newer tables.

# TokenStore license server (for the seller)

**This folder is for you, the seller. Never put it in the zip you give to buyers** (`make-release.bat` / `.sh` in the project folder leaves it out for you).

What it does: buyers' websites ask this service "is key X valid?". It answers with a message **signed with your private key**; their website checks the signature with your public key (built into the website). You make keys on a **web admin page**, with a **Discord command**, or with `make-license.bat` / `.sh`, and a **Discord webhook** tells you about every key made, every new website activated and every refused attempt.

Two ways to run it. **Option A is recommended**: no server to look after, keys live in a Neon database, and it is free for this size.

| | A: Vercel + Neon (recommended) | B: your own machine / VPS |
| --- | --- | --- |
| Needs | free Vercel + Neon accounts | Node.js 20+, a public address with HTTPS |
| Keys stored in | Neon Postgres | Neon, or a JSON file |
| Admin page | `https://your-license-site.vercel.app/` | `http://localhost:8787/` (or your domain) |

## 1. Make your signing key (once)

Windows: `setup.bat https://your-license-site.vercel.app`   Linux/Mac: `./setup.sh https://your-license-site.vercel.app`
(use the address the site will have; you can run setup again later, it keeps your key.)

It makes `data/private.pem` (**your signing key: back it up, keep it secret**; losing it means a new build for every buyer, leaking it means anyone can make valid licenses), a `.env` with a random admin token, and writes your **public** key and the address into `../web/src/services/license-config.ts`. **Do this before you build the website for buyers, and for your own site too.** At the end it prints the three values Vercel needs.

## 2A. Vercel + Neon

1. **Neon** (https://neon.tech): New project > copy the **pooled** connection string (the one with `-pooler` in the host). That is your `DATABASE_URL`. The table is created automatically on first use.
2. **Vercel**: Add New > Project > import this repo/folder, set **Root Directory** to `license-server`. (Or from this folder: `npx vercel`.) Framework preset: Other.
3. Project > Settings > Environment Variables, add (setup printed the first two):
   `ADMIN_TOKEN`, `LICENSE_PRIVATE_KEY` (one line, `\n` for line breaks, exactly as printed), `DATABASE_URL`, and the Discord ones below if you want them. Redeploy.
4. Open `https://your-license-site.vercel.app/`, enter the admin token, make a license. Check `/health` says `{"ok":true}`.
5. If the address differs from what you gave setup, run `setup` again with the real address (it rewrites `license-config.ts`).

Scripts from your PC against the hosted site: `set LICENSE_URL=https://your-license-site.vercel.app` (Linux: `export LICENSE_URL=...`), then `make-license.bat "Cool Server" 30 2`. The admin token comes from your local `.env`.

## 2B. Your own machine or VPS

`start.bat` / `./start.sh` (keep it running with pm2, systemd or a Pterodactyl egg; put Caddy/nginx/Cloudflare Tunnel in front for HTTPS; set `TRUST_PROXY=1` behind a proxy). Admin page at `http://localhost:8787/`. Without `DATABASE_URL` in `.env` keys are kept in `data/licenses.json` (back it up). With `DATABASE_URL` (Neon) they live in the database. Run `npm install` once in this folder if you use a database.

## 3. Make a key

- **Web page**: open the site root, sign in with the admin token, fill in name / days / websites, Create. Revoke, restore and reset sites with the buttons.
- **Script**: `make-license.bat "Cool Server" 30 2` (30 days, 2 websites; leave days out for no expiry). Linux: `./make-license.sh ...`
- **Discord**: see below.

## 4. Discord bot + webhook

1. https://discord.com/developers/applications > New Application. Copy **Application ID** → `DISCORD_APP_ID`, **Public Key** → `DISCORD_PUBLIC_KEY`.
2. Bot tab > Reset Token → `DISCORD_BOT_TOKEN` (only used once by step 6; delete it from `.env` afterwards).
3. General Information > **Interactions Endpoint URL** = `https://your-license-site.vercel.app/discord`. Discord tests it, so the site must already be running with `DISCORD_PUBLIC_KEY` set.
4. Invite the app: OAuth2 > URL Generator > scope `applications.commands`.
5. `DISCORD_ALLOWED_USERS` = your Discord user id (Settings > Advanced > Developer Mode, right-click yourself > Copy User ID); roles in `DISCORD_ALLOWED_ROLES`.
6. Webhook: channel > Edit > Integrations > Webhooks > New > copy URL → `DISCORD_WEBHOOK_URL`.
7. Register the command from your PC: `node tools/register-commands.mjs` (set `DISCORD_GUILD_ID` first for instant appearance).

Commands (only people you allowed; answers visible only to you): `/license create name days instances note`, `revoke`, `restore`, `reset`, `info`, `list`. The webhook never shows a full key, only `TSL-ABCD-••••-••••-WXYZ`.

## What buyers do

Open **Admin > License** on their website, paste the key, press Save and check. See `web/content/dev-docs/license.md`.

## Honest limits

- Buyers get source code. A developer can remove the check. This stops casual sharing and lets you switch keys off, nothing more.
- A revoked key stops working at the buyer's next check: usually within 12 hours, at the latest when their saved answer (72 hours) runs out.
- Only the website is licensed; the plugin works through the website.
- The admin page is protected by the admin token only (plus a per-instance request brake). Use a long random token and HTTPS.
- Tested: the logic, the Neon/Postgres storage (including two sites activating at the same instant), the admin page in a real browser, the Vercel-style entry point called directly, and Discord signature checking with a stand-in key. **Not tested against the real services:** Vercel's routing (`vercel.json` rewrite), real Neon, real Discord (registering the command, the endpoint check, the webhook).

## Tests

`npm test` in this folder (9 tests; set `TEST_DATABASE_URL` to a Postgres to include the database test).

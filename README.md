# TaCL Discord Bot

Single-server Discord bot for **The Awesome Challenge List (TaCL)**, built with Node.js and `discord.js` v14 (pure JS, JSON storage — deploys cleanly on [bot-hosting.net](https://bot-hosting.net/dash) and self-hosts easily).

## Features
- **3-Step Verification:** Captcha modal → Rules acceptance → Account age check (`minAccountAgeDays` in `config.json`). Accounts that are too new notify the **Server Owner** via DM + logs with Approve/Deny buttons and `/allow <uid>`.
- **Moderation & AutoMod:** `/warn`, `/warnings`, `/clearwarnings`, `/timeout`, `/untimeout`, `/kick`, `/ban`, `/unban`, `/purge`, `/slowmode`, `/case`, `/automod`. Blocks invites, custom banned words, mass mentions, and message flood spam, with escalation timeouts and `modlogs`.
- **Sticky Messages:** `/sticky set`, `/sticky remove`, `/sticky list` with automatic debouncing and persistence.
- **Announcements & GitHub Watcher:**
  - `/announce <preset>` opens an embed builder modal for **Announcements**, **Sub-Announcements**, **Site Changes**, **List Updates / Reorders**, **Approved Records**, and **Submission Changes**.
  - Polls `Rexzy67/The-Awesome-Challenge-List` on `main` and automatically posts commits to **site-changes**, **reorders-and-approved**, or **approved-records**.
- **Giveaways:** `/giveaway start`, `/giveaway end`, `/giveaway reroll`, `/giveaway list` with Join/Leave buttons and restart-safe timers.
- **Ticket System:** `/ticket setup`, `/ticket add`, `/ticket remove`, `/ticket close` with category dropdown, Claim/Close buttons, and `.txt` transcripts saved to logs and DM'd to the opener.
- **Auto Run & Level Submission Review:**
  - Watches your **`run-submission`** and **`level-submission`** forum channels (ignoring template/guideline posts).
  - Parses your exact templates and runs automated checks based on **Run Guidelines v1.01** and **Challenge Guidelines v1.1** (FPS ≤ 720, length 10–45s, qualify %, enjoyment rating 1–100 max 1 decimal, YouTube URL, duplicate checks).
  - Posts review cards to **`run-review`** / **`level-review`** with **Accept & Commit** and **Deny (with reason)** buttons.
  - On **Accept:** commits directly to GitHub (or opens a PR if `commitMode` is set to `"pr"`), DMs the submitter, and auto-posts in **`approved-records`** (for runs) or **`reorders-and-approved`** (for levels).

---

## Setup Instructions

### 1. Discord Developer Portal
1. Create an application at [discord.com/developers](https://discord.com/developers/applications).
2. Under **Bot**:
   - Turn **Public Bot** **OFF** (so only you can invite it).
   - Enable **Server Members Intent** and **Message Content Intent**.
   - Copy your **Bot Token**.
3. Under **OAuth2 → URL Generator**:
   - Scopes: `bot`, `applications.commands`
   - Permissions: `Administrator` (or Manage Roles, Channels, Messages, Kick, Ban, Moderate Members, Send Messages, Manage Threads, Embed Links, Attach Files).
4. Invite the bot to your TaCL server.

### 2. GitHub Token (for Auto-Committing Approved Runs/Levels)
1. Go to GitHub → **Settings → Developer Settings → Fine-grained tokens**.
2. Grant access **only** to `Rexzy67/The-Awesome-Challenge-List`.
3. Under **Repository permissions**, set **Contents** to **Read and write** (and **Pull requests: Read and write** if you switch `commitMode` to `"pr"`).

### 3. Configure `.env` and `config.json`
1. Copy `.env.example` to `.env` and fill in:
   - `DISCORD_TOKEN`
   - `CLIENT_ID` (Application ID)
   - `GUILD_ID` (your TaCL Server ID — enable Developer Mode in Discord to copy it)
   - `GITHUB_TOKEN`
2. Review `config.json`:
   - Make sure you create **`run-review`** and **`level-review`** channels in Discord (and optionally a **`Tickets`** category / **`tickets`** channel).
   - Channel names are matched **ignoring emojis and `|` separators**, so `verifiy` matches `✅ | verifiy` and `reorders-and-approved` matches `🆕 | reorders-and-approved-levels`.
   - Adjust `roles` to match your exact staff/reviewer/verified/unverified role names.

### 4. Run Locally or on bot-hosting.net
```bash
npm install
npm start
```
On startup, the bot automatically registers all slash commands to your `GUILD_ID`, enforces the single-server lock, restores active giveaways, and starts watching GitHub.

### 5. First Commands to Run in Discord
- `/verify setup` — posts the 3-step verification panel in `verifiy`
- `/ticket setup` — posts the ticket panel dropdown
- `/automod addword <word>` — add any words/slurs you want AutoMod to block

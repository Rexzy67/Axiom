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


```bash
npm install
npm start
```

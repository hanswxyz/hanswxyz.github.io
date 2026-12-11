# Setup: notes, visitor countries, heart rate, Substack

The site itself is static (GitHub Pages). These four features need a small backend in `api/`. It's a Cloudflare Worker with a D1 database, and the free plan covers it.

Until you finish step 6, the site works as before and the new sections stay hidden.

Everything below runs on your Mac from the repo folder. Total time is about 20 minutes.

---

## 1. Create a Cloudflare account

Sign up at https://dash.cloudflare.com/sign-up (free). No domain is needed; the Worker gets a `*.workers.dev` address.

## 2. Install and log in

```sh
cd api
npm install
npx wrangler login        # opens the browser to approve
```

## 3. Create the database

```sh
npx wrangler d1 create hanswxyz-site
```

The output includes a `database_id`. Paste it into `api/wrangler.toml` in place of `REPLACE_WITH_ID_FROM_wrangler_d1_create`. Then create the tables:

```sh
npm run db:remote
```

## 4. Set the secrets

Generate three random values, one per secret. Keep the first two somewhere safe, like a password manager.

```sh
openssl rand -base64 24   # run once for each secret
```

```sh
npx wrangler secret put ADMIN_TOKEN   # password for the admin page
npx wrangler secret put HEART_TOKEN   # used by the iPhone Shortcut
npx wrangler secret put HASH_SALT     # used only to count visitors without storing IPs
```

Secrets are stored in Cloudflare, not in the repo. `api/.dev.vars` (for local testing) is gitignored.

## 5. Check the settings and deploy

In `api/wrangler.toml`:

- `TIMEZONE`: where your days start and end, for the daily heart rate average. It's set to `America/New_York`.
- `SUBSTACK_FEED`: see step 9.

```sh
npm run deploy
```

Wrangler prints the address, for example `https://hanswxyz-api.YOURNAME.workers.dev`. Check it:

```sh
curl https://hanswxyz-api.YOURNAME.workers.dev/      # prints "ok"
```

## 6. Point the site at the Worker

In `index.html`, set the address in this line, with no trailing slash:

```html
<meta name="api-base" content="https://hanswxyz-api.YOURNAME.workers.dev">
```

Preview locally before pushing:

```sh
cd ..
python3 -m http.server 8000
# open http://localhost:8000
```

`http://localhost:8000` and `https://hanswxyz.github.io` are the only sites allowed to call the API (`ALLOWED_ORIGINS` in `wrangler.toml`). If you add a custom domain later, add it there and redeploy.

Commit and push the `redesign` branch when it looks right.

## 7. Admin page

Open `https://hanswxyz-api.YOURNAME.workers.dev/admin` and sign in with your `ADMIN_TOKEN`. From there you can:

- **Notes**: approve, reject, or delete them. Nothing appears on the site until you approve it, and approved notes appear only if the sender ticked "You can post this on the site". Notes the filter thinks are spam go under **Spam** instead of **Waiting**.
- **Visitors**: countries and a daily count for the last 30 days.
- **Heart rate**: daily averages, plus a switch to hide it from the site.

The token stays in that browser tab only and is cleared when you close it.

## 8. Heart rate Shortcut (iPhone)

The site shows one number: the average of your most recent **finished** day, usually yesterday. The Worker stores only daily totals, so it never knows or shows when you were asleep or active.

Pick one of these two Shortcuts.

### Option A (recommended): one daily summary

This runs once a day and sends yesterday's full average.

1. Open **Shortcuts** and create a new shortcut called **Post heart rate**.
2. Add **Adjust Date**: Subtract `1` day from Current Date.
3. Add **Format Date**: Date Format **Custom**, format string `yyyy-MM-dd`, using the adjusted date.
4. Add **Find Health Samples**: Type **Heart Rate**, add the filter **Start Date is yesterday**, Limit off.
5. Add **Get Details of Health Sample**: Detail **Value**. This gives a list of numbers.
6. Add **Calculate Statistics** four times on that list: **Average**, **Count**, **Minimum**, **Maximum**.
7. Add **Get Contents of URL**:
   - URL: `https://hanswxyz-api.YOURNAME.workers.dev/api/heart`
   - Method: **POST**
   - Headers: `Authorization` = `Bearer YOUR_HEART_TOKEN`
   - Request Body: **JSON**, with these fields:
     - `day` (Text) = Formatted Date
     - `avg` (Number) = Average
     - `n` (Number) = Count
     - `min` (Number) = Minimum
     - `max` (Number) = Maximum
8. Go to **Automation**, tap **+**, choose **Time of Day** (for example 10:00 AM, Daily), pick **Post heart rate**, and set it to **Run Immediately**.

### Option B: single readings

This sends the latest reading several times a day, and the Worker averages them per day.

1. **Find Health Samples**: Type **Heart Rate**, Sort by **Start Date**, Order **Latest First**, Limit **1**.
2. **Get Details of Health Sample**: **Value**. Do it again for **Start Date**, then **Format Date** that date as **ISO 8601**.
3. **Get Contents of URL**: POST to the same URL with the same header and a JSON body of `bpm` (Number) = Value and `at` (Text) = the formatted date.
4. Add three or more **Time of Day** automations. A day is shown only once it has at least `HEART_MIN_READINGS` (3) readings.

**Things to know:**

- Apple keeps Health data locked while the iPhone is locked. Schedule the automation for a time you're usually using your phone, or it may send nothing.
- To test, run the shortcut by hand, then open the admin page. The number shows on the site the next day.
- To pause it, turn off the switch on the admin page or disable the automation.

## 9. Substack posts

Your Substack profile (`substack.com/@hanswxyz`) doesn't have a publication yet, so there's no feed to read. When you start one:

- If its address is `hanswxyz.substack.com`, nothing to do. The default `SUBSTACK_FEED` already points there.
- If it has a different subdomain or a custom domain, set `SUBSTACK_FEED` in `api/wrangler.toml` to `https://THAT-ADDRESS/feed` and run `npm run deploy`.

The Writing section and its menu link appear on their own once the feed has posts. The Worker re-reads the feed at most once an hour. It shows the 8 most recent posts with title, date, and Substack's subtitle as the excerpt.

## 10. Private analytics with GoatCounter (optional)

The Worker's country counts feed the "visitors from" line on the chart. For a fuller private dashboard with pages, referrers, browsers, and screen sizes, GoatCounter is free for personal sites and doesn't use cookies:

1. Sign up at https://www.goatcounter.com and pick a code, for example `hanswxyz`.
2. In `index.html`, uncomment the GoatCounter `<script>` line near the top and replace `YOUR-CODE`.

## 11. Stronger spam protection (optional)

The note form already uses a hidden bot-trap field, a minimum time to fill the form, a limit of 5 notes per hour per connection, link and keyword filters, and your approval. If spam still gets through:

1. In the Cloudflare dashboard, go to **Turnstile** and add a widget for `hanswxyz.github.io`.
2. Put the site key in `index.html` (`<meta name="turnstile-sitekey" content="...">`).
3. Run `npx wrangler secret put TURNSTILE_SECRET` with the secret key.

## 12. Make the redesign live

GitHub Pages currently serves the old site from the `gh-pages` branch. To switch, go to **Settings → Pages → Build and deployment**, set the branch to `redesign` with folder `/ (root)`, and save. To roll back, set it back to `gh-pages`.

---

## Testing locally without deploying

```sh
cd api
cp .dev.vars.example .dev.vars           # then edit the values
npx wrangler d1 migrations apply hanswxyz-site --local
npx wrangler dev --port 8787             # in one terminal
cd .. && python3 -m http.server 8000     # in another
# open http://localhost:8000/?api=http://localhost:8787
```

The local database lives in `api/.wrangler/` (gitignored) and is separate from the real one.

## What gets stored

| Data | Stored | Not stored |
|---|---|---|
| Notes | message, drawing, time, country code, whether it may be posted | IP address, browser, anything identifying |
| Visits | count per day per country | IP addresses (a salted hash is kept for two days only to avoid double counting) |
| Heart rate | per-day sum, count, min, max | individual readings or their times |
| Substack | cached list of post titles, dates, excerpts | |

Browsers that send Global Privacy Control or Do Not Track aren't counted.

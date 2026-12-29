# Phase 0: what to do by hand

The tests are in the app under Menu, Settings, or at `/ink.html` and `/google.html`. Write every result in [RESULTS.md](RESULTS.md). The ink test needs only step 1.

## 1. Put it online (once)

1. In Netlify: **Add new project**, import from GitHub, choose `plainpage`. The build settings are read from `netlify.toml`. Deploy.
2. Note the address, such as `https://plain-page.netlify.app`. Change the name now if you want to: Google needs the final one.

## 2. Surface: ink test

1. Open the address in Edge and install it (menu, Apps, Install). Open **Ink test**. Wait until **Flight mode** says ready.
2. Write a little with light and heavy pressure, tilt the pen, flip it over. Tap **Copy readings** and save them with the results.
3. **Clear page**, **Reset counts**, then make 200 short tally marks. Compare the marks you can see with the number finished. Note any cancelled.
4. Write for 5 minutes with your hand resting on the glass. Count stray marks. "Finger draws" must be off.
5. Film pen and screen at 240 frames a second, writing normally, with **Hide controls** on. Do it for each way of drawing, then in OneNote. Count frames for 20 samples each.
6. Load 2,000 strokes and write again. Does it feel any slower?
7. Turn on flight mode, write a line, close the app fully, reopen it. Is everything there?
8. Write a full page. Would you use this every day?

## 3. Phone: ink test

1. Open the address in Chrome and install it (menu, Add to Home screen). Open **Ink test**. Wait until **Flight mode** says ready.
2. Write a five-line note and a rough sketch. **Copy readings**.
3. **Clear page**, **Reset counts**, then make 100 tally marks and compare as above.
4. Scroll with two fingers ten times, and undo with a two-finger tap ten times. Look for stray dots.
5. Flight mode, write a line, close fully, reopen.

## 4. Google (once, on a computer)

1. Make a **new** Google Cloud project, signed in as the account whose Drive and Calendar you will use.
2. Enable the **Google Drive API**, **Google Calendar API**, **Google Docs API** and **Google Picker API**.
3. In the Google Auth Platform, choose **Personal** as the audience. The choice is permanent. If it is not offered, stop and tell Claude what you see.
4. Under Data access, add `openid`, `drive.file`, `calendar.events` and `calendar.calendarlist.readonly`.
5. Create a client of type **Web application**. Add this authorised redirect address, with your own site name:
   `https://plain-page.netlify.app/api/auth-callback`
6. In Netlify, under environment variables, add these. Never paste them into a chat or a file in this repo.

   | Name | Value |
   |---|---|
   | `GOOGLE_CLIENT_ID` | From Google |
   | `GOOGLE_CLIENT_SECRET` | From Google |
   | `TOKEN_KEY` | 32 random bytes, base64 |
   | `SESSION_KEY` | A different 32 random bytes, base64 |
   | `GOOGLE_PICKER_KEY` | An API key from Google, for choosing files in Drive. Limit it to the Google Picker API, and to the website `https://plain-page.netlify.app/*` |

   To make each key, run this in PowerShell, once per key:
   `[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))`
   If that gives an error, use:
   `$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)`
7. Deploy again. Open **Google test** and sign in. It shows your Google account ID. Add that in Netlify as `OWNER_GOOGLE_SUB` and deploy once more.
8. Sign in on the Surface, then on the phone. On each, tap **Run the test**.
9. Eight days later, tap **Run the test** on each device **without signing in again**. Do not tap Disconnect before then.

## Handwriting to text (Phase 5, once, on a computer)

Do the Google steps above first. Reading works only when you are signed in.

1. In the Claude Console, platform.claude.com, set a monthly spending limit, then create an API key.
2. In Netlify, add `ANTHROPIC_API_KEY` as a secret, and `MONTHLY_CAP_USD` with a number such as `5`. Never paste the key into a chat.
3. Deploy again.
4. In a note, tap More, then Convert to text. Correct the words and keep them. After 20 pages, copy the score from Settings into [the results](RESULTS.md).

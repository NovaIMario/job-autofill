# Job Autofill

A Chrome/Edge extension for applying to UK jobs faster, without handing over the Submit button.

- It **remembers what you type into job application forms** and **fills it back in** on the next application, even when the next site words its questions differently.
- An **apply queue** lists UK roles (internships and placements, graduate and entry-level, and experienced roles) from 100+ employers' public job boards. Each role opens with the form already filled in.
- On each application, a **review panel** lists the required questions it couldn't answer. It can also **draft written answers and cover letters with Gemini**, on your own API key, for you to edit.

**It never submits anything.** You check each application and press the site's own Submit button.

## Install (2 minutes)

1. Open `edge://extensions` (or `chrome://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick this `job-autofill` folder.
4. Pin the extension to the toolbar.
5. Click it, then **Saved answers, CV & Gemini key**. Fill in your profile, upload your CV, and (for drafts) paste a Gemini API key and an "About you" note.

## The apply queue

Click the extension, then **Apply queue: UK roles**.

- **Where the roles come from:**
  - the public Greenhouse, Lever and Ashby job boards of the 104 employers the [UK early-careers tracker](https://novaimario.github.io/uk-tech-tracker/) follows (quant firms, banks, tech, AI labs, start-ups);
  - the tracker's own list, which adds Workday employers, Amazon, Microsoft and Arm.
- **UK only.** It uses the tracker's location rules, so London, Ontario and Cambridge, MA are left out.
- **Refreshing.** The list refreshes when it is over 12 hours old, or when you press **Refresh roles**. That takes about 45 seconds, because it reads each board in turn with a pause between requests.
- **Filters:**
  - level: Internships & placements, Graduate & entry level, Experienced;
  - hide senior, lead and manager roles;
  - keywords to include or leave out;
  - places;
  - how recently the role was posted.
- **Open & fill** opens the application form in a new tab and fills it in.
  - Lever and Ashby links go straight to the form. Greenhouse shows the form below the description.
  - **Open next 5** opens the next five roles, one tab each.
- **Status:**
  - each role is marked *Opened* when you open it;
  - it becomes *Applied* when you submit the form yourself (or press **Applied**);
  - **Skip** hides roles you don't want.

## The review panel

The panel appears on applications opened from the queue. On any other page, click the extension and choose **Review this page**.

- **Needs you** lists required fields that are still empty: questions it had no answer for, the CV if the site blocked the upload, and so on. Click one to jump to it.
- **Written answers** offers **Draft with Gemini** for questions like "Why do you want to work here?", "Tell us about a project" and cover letters:
  - It sends Gemini the question, the job description on the page, your profile and your "About you" note.
  - Drafts use only facts you gave it. Where something is missing, it leaves a note in [square brackets] for you to fill.
  - It keeps to word limits stated in the question ("max 150 words") and to the field's character limit.
  - Edit the draft, then press **Put in form**. For a cover-letter upload, use **Copy**.

Saved answers to "why this company" questions are never pasted into another employer's form, because they'd name the wrong company. These questions get a fresh draft instead.

### Cost

Gemini is called only when you press **Draft**, once per press, and the button is locked while a draft is in progress.

- The button shows an estimate, and each draft shows what it cost. A typical draft costs about $0.003–0.005 with Gemini 3.8 Flash at paid rates.
- If 3.8 Flash is busy, the draft falls back to 3.5 Flash-Lite.
- Keys on Google's free tier aren't charged.
- The options page shows the running total.

## How matching works

1. **Exact question**: same label as one seen before.
2. **Profile fields**: first/last/full name, email, phone, LinkedIn, GitHub, website, address, city, postcode, country, location, company, title, university, degree, pronouns.
   - These are recognised whatever the site calls them (`autocomplete`, input type, label or field name).
   - Full name and first + last name are worked out from each other.
3. **Similar questions**: word-overlap matching, e.g. *"Will you now or in the future require visa sponsorship?"* ↔ *"Do you require visa sponsorship?"*.
4. Dropdowns and radio buttons pick the option whose text best matches the saved answer.

Fields that already have a value are left alone. Use **Fill & overwrite** to replace them.

## Privacy

- Answers, CV, roles and your Gemini key are stored in this browser only (`chrome.storage.local`). **Export** leaves the key out.
- The only data that leaves the browser:
  - **Role refresh:** requests to the job boards' public APIs and to the tracker's public data file.
  - **Draft:** your profile, your note, the question and the job description go to Google's Gemini API. The key goes in a request header.
- Password, card, bank, SSN and National Insurance fields are never saved. Email, phone and address aren't sent to Gemini.

## Limits

- **Custom dropdowns.** Fully custom dropdowns (Workday's button-style pickers, some React selects) are not native `<select>`s, so they may need a manual click. The panel's empty-field check can miss them too, so read over each form.
- **CV uploads.** Some sites block scripted file uploads. If so, upload the CV by hand; the panel flags it.
- **Applied status.** A role is marked Applied when the form's submit event fires. Some single-page forms submit without one, so press **Applied** for those.
- **Auto-fill on load** only runs on pages that look like job applications (known ATS domains, or URLs containing apply, careers, jobs and similar), plus every tab opened from the queue. The button and shortcut work on any page.

## Development

`npm test` runs the Node tests for the role logic (UK check, levels, feeds, filters, links) and the drafting logic (brief, request, fallback, costs).

# Job Autofill

A Chrome/Edge extension that **remembers what you type into job application forms** and **fills it back in** on the next application, even when the next site words its questions differently.

## Install (2 minutes)

1. Open `edge://extensions` (or `chrome://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick this `job-autofill` folder.
4. Pin the extension to the toolbar.

## Use

- **Just apply as normal.** Every answer you type, select or tick is saved (it learns on change and on submit).
- **Next application:** empty fields are filled automatically when the form loads (on job/ATS sites), and filled fields flash green. Or click the extension → **Fill this page**, or press **Alt+Shift+F**.
- **Already filled an application before installing?** Open it and click **Remember page**.
- **Manage saved answers & résumé:** edit or delete answers, fill in profile basics, upload your CV (attached to "Resume/CV" upload fields automatically), and export or import a backup.

It never submits anything. Always review before you hit submit.

## How matching works

1. **Exact question**: same label as one seen before.
2. **Profile fields**: first/last/full name, email, phone, LinkedIn, GitHub, website, address, city, postcode, country, location, company, title, university, degree, pronouns. These are recognised whatever the site calls them (`autocomplete`, input type, label or field name). Full name ↔ first + last are derived from each other.
3. **Similar questions**: word-overlap matching, e.g. *"Will you now or in the future require visa sponsorship?"* ↔ *"Do you require visa sponsorship?"*.
4. Dropdowns and radio buttons pick the option whose text best matches the saved answer.

Fields that already have a value are left alone. Use **Fill & overwrite** to replace them.

## Privacy

Everything is stored locally in the browser (`chrome.storage.local`). Nothing is sent anywhere. Password, card, bank, SSN and National Insurance fields are never saved.

## Limits

- Fully custom dropdowns (Workday's button-style pickers, some React selects) are not native `<select>`s, so these may need a manual click.
- Some sites block scripted file uploads. If so, upload the CV by hand.
- Auto-fill-on-load only runs on pages that look like job applications (known ATS domains, or URLs/titles containing apply, careers, jobs and similar). The button and shortcut work on any page.

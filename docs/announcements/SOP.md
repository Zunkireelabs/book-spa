# SOP: announcing a user-visible release (WhatsApp kit)

Owner: the lead (checks) · Posted by: Sadin · Ticket: ZNLY-640 (first kit: `2026-12-11-line-edit/`)

## When
Any release staff or managers will *see*: a new button, screen, rule or changed wording. Not for invisible fixes.

## Who does what
1. **Builder** makes the kit from the *live* app (local or staging data), fake data only: "Asha Demo", never a real customer, phone number or staff name from any tenant. Names on screen are replaced with a made-up one.
2. **Lead** checks every image and line against the live app: nothing promised that the app refuses.
3. **Sadin** posts it in the WhatsApp groups **before the spas open**: images (album), the PDF as a *document* (so it isn't compressed), then the message text.
4. **PM** notes on the ticket that it was posted, and when.
5. **Questions** staff ask go into `docs/announcements/FAQ.md` (create it with the first question) and feed the next kit.
6. Later: the same content moves into the in-app "What's new" (own ticket, id from PM).

## Rules for a kit
- [ ] English, plain words, the app's **own words** exactly (button and field names as the screen shows them).
- [ ] 4 to 5 images, one idea and one numbered pointer per image; caption max ~12 words, type at least 44 px.
- [ ] Two sets: **tablet** (1024×768 shot, framed in a 1080×1350 card) and **phone** (390×844, 1080×1920 card). No desktop.
- [ ] One set per business type when the screens differ (spa, beauty): same captions, that business's own data.
- [ ] PNG, 1080 px wide, under ~400 KB each; footer "Zennly update · <date>"; house colours (green #2D5A27, gold #DAA520), Inter.
- [ ] **No limit numbers** (discount limits change). Say "Over your limit? Ask a manager."
- [ ] Only what is true for every business and role. If it differs by role or industry, leave it out or label it.
- [ ] PDF: A4, 1 to 2 pages, same steps plus a "Good to know" box.
- [ ] WhatsApp text: max 4 lines. Starts by naming what they may have seen; ends "Reply ✅ when you've read this."
- [ ] Anything not checked in the live app is listed as "not verified" in the hand-off.

## Files
- In git: `<date>-<feature>/source.html` (one page draws all images + the PDF) and `message.txt`.
- Not in git (`temp_ss/announce-<date>-<feature>/`): raw captures, the PNGs and the PDF.

## How (short)
1. Capture each step with **agent-browser** on local data, at both sizes (dpr 2 tablet, dpr 3 phone). Per image save `raw/<set>-<device>-<n>.png` and `.json` (x, y, w, h of the things to point at, from `getBoundingClientRect`; keys are read in `source.html`).
2. Serve the folder holding `source.html` + `raw/` (`python3 -m http.server`) and open `source.html?set=spa&device=phone&n=1`. Screenshot at 1080 × 1920 (phone) or 1080 × 1350 (tablet), scale 1.
3. PDF: `source.html?guide=1&set=spa`, printed to A4 (Chrome headless `--print-to-pdf --no-pdf-header-footer`; agent-browser's `pdf` gives Letter).
4. Check the file sizes, then hand to the lead.

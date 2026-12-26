# NexgenAI Search Engine

A public search engine for Nexgen and Corverxis products, with agents behind it that find leads, follow up, close and collect payment.

- `backend/` Express API, agent scheduler, PostgreSQL
- `frontend/` static site: search, product pages, quotes, invoices and the dashboard at `/app`
- `render.yaml` creates the API, the site and the database

## Deploy on Render

1. Push this folder to a GitHub repository.
2. In Render choose **New > Blueprint** and pick the repository.
3. Enter `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12+ characters). Every other key can be added later.
4. When both services are live, copy the address of **nexgenai-search** into `APP_URL` on **nexgenai-search-api**. Until then, links in emails open the copy of the site that the API serves.
5. Open the site, sign in, and fill in **Settings > Postal address**. Sales emails wait until it is there.

If the site build says it needs `API_URL`, set `API_URL` on **nexgenai-search** to the API's address and deploy again.

## Turn on each part

| Key on nexgenai-search-api | What it turns on |
|---|---|
| `NEXGEN_API_KEY` (create it at nexgenaiconsole.com) | Search answers, written emails, articles, the agent builder. `ANTHROPIC_API_KEY` works instead. |
| `RUNWAY_API_KEY` (optional) | AI footage and voice-overs in Studio. About $0.10 a second at 720p; `DAILY_VIDEO_CLIPS` caps clips a day. |
| `BRAVE_SEARCH_API_KEY` | The Web tab and the Scout agent. Paid per search; `DAILY_WEB_SEARCHES` caps it. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Sending email. Verify your domain in Resend first. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Card payments. Point a Stripe webhook at `<API address>/api/hooks/stripe` for `checkout.session.completed` and `checkout.session.async_payment_succeeded`. |

Google Ads lead forms, Zapier and email replies connect through the addresses in **Settings**.

## What agents do without asking

| Agent | On its own | Waits for you |
|---|---|---|
| Scout, Qualifier, Indexer | Everything | |
| Outreach, Closer | Nothing by default. Set to automatic, they email people who contacted you first. | Emails to companies Scout found or you imported, always. Quotes, always. |
| Collector | Issues monthly invoices, sends reminders, confirms Stripe payments | Phone calls for long-overdue invoices |
| Ad Manager | Drafts ads. Set to automatic, it publishes and pauses them in this search engine. | Google Ads budget and publishing |
| Content Writer | Drafts | Publishing |

Rules for unsolicited business email differ by country. Check the ones for the places you sell to before approving cold email.

## Finding the buyer

Scout looks for the people who decide on a purchase, not just the company. Set them in **Settings > Buyers to look for**, most important first (default: CEO, CFO, Director, Administrator), or per Scout agent.

- Scout reads each company's own team or leadership page and picks the person whose title best matches your list. Others it finds are kept in the lead's notes.
- It uses that person's email only when the company publishes it on its own site. Otherwise it uses the shared inbox (info@, contact@) addressed to them. It never guesses an address or takes one from other sites.
- Qualifier adds 20 points for a role you target, and 5 more when the person's own email is published.
- Cold emails to people who never contacted you always wait for your approval, and every email carries an unsubscribe link.

## Pipeline and forecast

**Pipeline** in the dashboard shows what open deals are worth and what you can expect to win.

| Stage | Chance of winning (default) | How a lead gets there |
|---|---|---|
| New | 5% | It arrives from search, a form, an ad, an import or Scout |
| Qualified | 10% | Qualifier scores it above your threshold |
| Contacted | 20% | The first email is sent |
| Engaged | 40% | They reply |
| Proposal | 60% | A quote is sent |
| Won | 100% | They accept a quote |
| Lost | 0% | They decline, unsubscribe, or you mark it lost |

- Change the chances with **Stage probabilities**. A chance typed on a single deal overrides its stage.
- A deal's value is what you type on the lead. Without one, it uses the latest quote, else the product's most popular plan. Monthly prices count as twelve months.
- **Weighted forecast** is each open deal's value times its chance. The chart spreads it by expected close date.
- Conversion shows the share of leads from the last 180 days that moved from each stage to the next. **Stalled** lists open deals that have not moved for 14 days (changeable).

## Studio: landing pages, ads and videos

**Studio** in the dashboard makes marketing for your own products, from the product facts only: no invented numbers, reviews or claims. The **Studio** agent drafts one of each for the product with the least marketing every week; nothing goes live until you publish it.

- **Landing pages**: headline, sections and a button. **Save and publish** puts it live at `/l/<name>`, in the sitemap and search engines; its form sends leads (source **landing**) with the product attached.
- **Pages and videos for all products**: one button (admins) drafts a landing page and a video plan for every product that has none yet, in the background. Products that are not on sale yet get drafts that say so and invite people to get updates.
- **Videos on landing pages**: record a video in Studio and **save it to Studio**, or upload an MP4, MOV or WebM (up to 80 MB), then pick it in the page's **Video** box. It shows under the headline once the page is live; drafts keep it private.
- **Ad copy** for Google search ads, Meta and LinkedIn, kept within each platform's character limits. **Copy all** for pasting into the ad platforms, or **Use as an ad in our search** to add it to Ads here.
- **Sound**: a **voice-over** that reads each scene's narration in one of Runway's preset voices (scenes stretch to fit their line), and **background music** from tracks you upload. Upload only music you own or have a licence to use in ads; the upload asks you to confirm. Music loops to fit, dips under the voice and fades out at the end. Both are mixed into the preview and the recorded file.
- **Videos**: a script and storyboard (scenes with words on screen, narration and what we see), downloadable as text; an **animated video** made in the browser from the scenes, with captions, in the brand colours, with the voice-over and music (MP4 in Safari and recent Chrome, WebM elsewhere); and **AI footage**, a filmed-style clip from a written description through Runway's video API.

Voice-overs and AI footage need `RUNWAY_API_KEY` from https://dev.runwayml.com (add credits under Billing; $10 minimum). Voice-overs use Eleven v4 Turbo (`RUNWAY_VOICE_MODEL`) at about $0.03 per 1,000 characters, roughly a cent a video; `DAILY_VOICEOVERS` (default 30) caps them a day. OpenAI's speech API is not used because it shuts down on January 6, 2027. Runway charges about $0.10 a second at 720p, so an 8-second clip is about $0.80; the button shows the estimate and asks first. Only admins can start a clip, `DAILY_VIDEO_CLIPS` (default 5) caps clips a day, and finished clips are downloaded and kept, because Runway's links expire. The model is set by `RUNWAY_VIDEO_MODEL` (default `gemini_omni_flash_1.1`). Without an AI key, drafts are plain templates made from the product facts.

## Free tools that bring in leads

Two free tools on the public site, at `/tools`, useful on their own and a source of leads:

- **Which app fits my business?** (`/tools/app-finder`): a visitor describes their business, goal and team size and gets up to three matching apps with prices. The match comes from the search index; with an AI key, a one-line reason per app is written from the product facts only.
- **Website and AI visibility check** (`/tools/site-check`): scores any public site for AI search readiness (ChatGPT, Claude, Perplexity, Google and Bing crawlers, llms.txt, structured data, sitemap) and search engine basics, with a fix for every gap. It reads only the home page, robots.txt, llms.txt and the sitemap, and follows robots.txt.

Each result offers a short form ("Ask for advice", "Ask for help"). Those leads arrive with source **tool**, the tool's result in the details and consent given, and go straight to Qualifier and Outreach. Both pages are in the sitemap and llms.txt.

## Found by AI search

ChatGPT, Claude, Perplexity and Copilot can read and cite the public pages; the dashboard, quotes and payments stay private.

- **robots.txt** names the AI search crawlers (OAI-SearchBot, Claude-SearchBot, Claude-User, PerplexityBot and others) and welcomes them on public pages. Training crawlers (GPTBot, ClaudeBot, Google-Extended and others) are allowed unless you switch them off in **Settings > AI search**; search answers are unaffected either way.
- **/llms.txt** is a plain summary of the company and every product, with links, for AI tools that read it.
- **IndexNow**: when products or articles change, the site tells Bing, Copilot and other IndexNow engines straight away (after the site rebuilds). **Settings > Tell search engines now** sends a notice by hand. It needs `APP_URL` to be the public https address.
- Product pages carry a short Questions section with matching FAQ structured data, so answers can be quoted.

## Get found on Google and Bing

Every public page reaches search engines and link previews with its own title, description, social image and structured data (company, products with prices, articles). `/sitemap.xml` and `/robots.txt` are made for you, and the dashboard, quotes and invoices are kept out of search.

1. Set `APP_URL` on **nexgenai-search-api** to your site's address. Titles, sitemaps and share links use it.
2. On **nexgenai-search**, open **Settings > Deploy Hook**, copy the address, and save it as `SITE_DEPLOY_HOOK` on **nexgenai-search-api**. The site then rebuilds its pages a couple of minutes after you change a product or publish an article.
3. Add the site to [Google Search Console](https://search.google.com/search-console) and [Bing Webmaster Tools](https://www.bing.com/webmasters). Choose the HTML tag check, put the code in `GOOGLE_SITE_VERIFICATION` or `BING_SITE_VERIFICATION`, wait for the redeploy, then verify and submit `<your site>/sitemap.xml`.
4. Link to the site from corverxis.com and each product site. Links from sites you already own are the quickest way to get it noticed.

## Let the search engine read your own sites

`nexgenlegal.org` and `www.nexgensense.com` turn away automated readers in their `robots.txt`. To have their pages in search, add this there:

```
User-agent: NexgenAISearchBot
Allow: /
```

## Run locally

```bash
cd backend && npm install && node ../frontend/build.js
DATABASE_URL=postgres://localhost/nexgen ADMIN_EMAIL=you@example.com ADMIN_PASSWORD=at-least-12-chars npm start
# http://localhost:4000

TEST_DATABASE_URL=postgres://localhost/empty_test_db npm test   # wipes that database
```

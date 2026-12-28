import { q, one } from './db.js';
const m = (name, usd, popular) => ({ name, amount_cents: usd * 100, interval: 'month', ...(popular && { popular: true }) });
// Taken from the product sites and repositories. Edit them in the app under Products.
const PRODUCTS = [
  ['nexgen-ai', 'NexgenAI', 'Four AI agents that turn a task into a checked, finished result', 'Every task goes through a team of specialist agents: Research, Analysis, Action and Quality. You get a reviewed deliverable instead of a first draft.',
    ['Research, Analysis, Action and Quality agents', 'More than 40 ready-made agents', 'Attach documents to a task', 'Watch each agent work live'], 'nexgen ai, ai agents, agent, automation, workflow, business, multi-agent, assistant, productivity, nexagent', 'consulting firms, marketing agencies, operations teams, small businesses',
    'https://nexgen-ai-9wlr.onrender.com', [m('Starter', 99), m('Professional', 299, true)]],
  ['nexgen-console', 'NexGen Console', 'Build with the NexGen Flash and Pro models by chat, code or API', 'A workbench for developers. Try the NexGen models, generate code, create agents with memory and documents, and manage your API keys.',
    ['Chat and code playground', 'API keys and usage credits', 'Agents, memory and document upload', 'Team seats with shared credit'], 'llm, api, api key, model, models, developer, console, tokens, code, coding, inference, frontier lab', 'software companies, startups building with AI, developers, IT service providers',
    'https://www.nexgenaiconsole.com', [m('Pro', 20, true), m('Max', 100), m('Ultra', 200)]],
  ['nexgen-study', 'NexGen Study', 'Your AI study partner for notes, essays, flashcards and research', 'One calm workspace for students and researchers. Turn lectures and readings into notes, flashcards and slide decks, draft essays, format citations and get nursing exam support.',
    ['Study notes and lecture summaries', 'Essay writer and research assistant', 'Flashcards, citations and slide decks', 'Nursing, medicine and STEM tools', '7-day free trial'], 'study, student, students, essay, notes, flashcards, citations, nursing, exam, university, college, research, tutor', 'universities, nursing schools, tutoring centers, students, graduate researchers',
    'https://nexgenaistudy.com', [m('Scholar', 29, true), m('Researcher', 59)]],
  ['nexgen-chat', 'NexGen Chat', 'AI chat that also makes slides, documents and graphics', 'Chat with the NexGen models and turn the answer into a slide deck, a Word document, a graphic or a knowledge base.',
    ['Answers, writing and image analysis', 'PowerPoint and Word files', 'Graphics and social media visuals', 'Knowledge bases and FAQs', 'Free plan with 5 prompts a month'], 'chat, chatbot, ai chat, slides, powerpoint, word, documents, graphics, design, images, writing', 'small businesses, marketing teams, freelancers, professionals',
    'https://nexgenchatt.com', [m('Flash', 9), m('Pro', 15, true), m('Ultra', 25)]],
  ['nexgen-legal', 'NexGen Legal', 'AI drafting for legal and government documents', 'Draft contracts, court filings, legislation and government documents with formats for many jurisdictions. Every draft is ready for a lawyer to review.',
    ['Court and litigation documents', 'Contracts and agreements', 'Government and legislative drafting', 'International law module'], 'legal, law, contract, contracts, nda, litigation, court, lawyer, government, legislation, agreement', 'law firms, solo attorneys, corporate legal departments, government agencies',
    'https://nexgenlegal.org', [m('Solo Practitioner', 49), m('Law Firm', 149, true), m('Government', 499)]],
  ['nexgen-life', 'NexGen Life', 'AI documentation for medical devices, drugs and clinical trials', 'Prepare regulatory and quality documents across the life sciences journey, from device files and FDA submission drafts to clinical trial and quality management records.',
    ['Medical device documentation', 'FDA submission drafts, including 510(k) and eCTD', 'Clinical trial and drug development documents', 'Quality management documents'], 'life sciences, fda, 510(k), medical device, clinical trials, regulatory, biotech, pharma, drug, quality', 'medical device manufacturers, biotech startups, clinical research organizations, regulatory consultants',
    'https://nesgenlife.studio', [m('Starter', 99), m('Professional', 499, true)]],
  ['nexgen-finance', 'NexGen Finance', 'AI financial statements, accounting, audit and market analysis', 'Prepare income statements, balance sheets, ledgers and audit papers from your own figures, and study companies and markets with ratio analysis and forecasts.',
    ['Income statement, balance sheet and cash flow', 'Journal entries, ledger and bank reconciliation', 'Audit planning and findings reports', 'Company valuation and ratio analysis', 'Free plan available'], 'finance, accounting, audit, bookkeeping, ledger, financial statements, tax, valuation, market analysis, payroll', 'accounting firms, bookkeeping services, finance teams, auditors',
    'https://nexgen-finance.onrender.com', [m('Starter', 29), m('Professional', 79, true)]],
  ['medcrm', 'MedCRM', 'A CRM for medical practices, with scheduling and telehealth', 'Keep patients, appointments, telehealth visits and reports in one workspace built for cardiology and specialty care.',
    ['Patient records and care pipeline', 'Scheduling and telehealth', 'AI agents for admin work and reports', 'FHIR, HL7 and PACS connections'], 'medical crm, crm, patients, clinic, hospital, cardiology, telehealth, scheduling, healthcare, practice', 'cardiology practices, specialty clinics, medical groups',
    'https://cardioaimed.com', []],
  ['nexgen-sense', 'NexGen Sense', 'Sensor AI that spots equipment trouble early', 'Sensor monitoring and predictive maintenance for industrial systems.',
    ['Sensor monitoring', 'Predictive maintenance'], 'sensor, sensors, iot, predictive maintenance, equipment, industrial, monitoring, machines', 'manufacturers, mining companies, utilities, plant operators',
    'https://www.nexgensense.com', []],
  ['ghana-digital-health', 'Ghana Digital Health', 'A health AI platform for Ghana and West Africa', 'Digital health tools for care providers in Ghana and across West Africa.',
    ['Built for Ghana and West Africa'], 'ghana, africa, west africa, digital health, healthcare, hospital, clinic', 'hospitals in Ghana, clinics in West Africa, health ministries, health NGOs',
    'https://digitalhealthgh.com', []],
  ['corverxis-one', 'CorverxisONE', 'One platform for running a manufacturing operation', 'Production, quality, supply chain, maintenance and ERP connections in one place for automotive, aerospace and other manufacturers.',
    ['Production and scheduling', 'Quality control, PPAP and FMEA', 'Supply chain and inventory', 'Sensors and predictive maintenance'], 'manufacturing, mes, production, quality, factory, supply chain, erp, maintenance, automotive, aerospace, oee', 'automotive parts manufacturers, aerospace suppliers, machine shops, contract manufacturers', '', []],
  ['corverxis-vision', 'Corverxis Vision', 'Machine vision for inspecting parts on the line', 'Inspect parts with cameras: find defects, measure dimensions, read codes and check colors and assembly.',
    ['Defect detection', 'Measurement and pattern matching', 'Barcode and text reading', 'Color and presence checks'], 'machine vision, inspection, camera, defect, defects, barcode, ocr, measurement, quality', 'electronics manufacturers, metal fabrication shops, packaging plants', '', []],
  ['nexgen-social', 'NexgenSocial', 'A social network for communities, groups and live video', 'Profiles, friends, threads, photo and video posts, groups and live streams, with a Premium tier for the marketplace and advertising.',
    ['Friends, follows and groups', 'Threads, photos and video', 'Live streams', 'Premium marketplace'], 'social, community, network, groups, video, livestream, friends, creators', 'community organizations, creators, local clubs', 'https://nexgensocialnet.com', []],
];
const AGENTS = [ // name, skill, every N minutes, config, instructions
  ['Scout', 'scout', 360, { max_per_run: 8 }, ''], ['Qualifier', 'qualify', 10, {}, ''],
  ['Outreach', 'outreach', 60, { followup_days: 4, max_followups: 2 }, ''], ['Closer', 'closer', 30, {}, ''],
  ['Collector', 'collect', 180, {}, ''], ['Ad Manager', 'ads', 1440, {}, ''], ['Indexer', 'index', 720, { refresh_hours: 24 }, ''],
  ['Content Writer', 'content', 10080, {}, 'An article that answers a question the ideal customer would search for.'],
];
/** Agents added after launch: created once on sites seeded before they existed, so a later deletion sticks. */
// The NexGen models, from the NexGen product page. Base model names stay out of public copy; status is stated plainly.
const MODEL_PAGE = 'https://corverxis.com/product'; // the main NexGen product page
const OLD_MODEL_PAGE = 'https://nexgenaiconsole.com/product';
const LATER_PRODUCTS = [
  ['nexgen-models', 'NexGen models', 'Fine-tuned models and the Axiom series, safety built in', 'NexGen is Corverxis\'s family of fine-tuned models, Flash, Pro and Ultra, plus Axiom, our own multimodal mixture-of-experts series built from scratch. Every request passes a safety layer, and the PROOF suite checks models before they serve anyone. Status is stated plainly on every model.',
    ['NexGen Flash and Pro: available in the Console and the API', 'NexGen Ultra: hosting soon', 'Axiom series: in research, with Seed as a proof and Core, Apex and the 1.8T design target as designs', 'Screening on every request, Standard or Strict, that cannot be turned off', 'PROOF safety and quality suite gates fine-tuned endpoints', 'Fine-tuning with LoRA, knowledge bases, agents, batch jobs and evaluations in the Console'], 'nexgen, nexgen models, corverxis models, llm, language models, ai models, fine-tuned models, axiom, mixture of experts, ai safety, guardrails, model api', 'developers, software companies, enterprises building AI features, AI researchers', MODEL_PAGE, [], 'available'],
  ['nexgen-flash', 'NexGen Flash', 'A fast, low-cost language model for high-volume work', 'A fine-tuned 9B dense model from Corverxis, with a safety layer that screens every request. Call it in the NexGen Console or through the NexGen API as nexgen-flash-v1.',
    ['Available now in the Console and the API', 'Fine-tuned 9B dense model', 'Takes in text', 'Screening on every request, Standard or Strict', 'Fine-tune it further with LoRA in the Console'], 'nexgen flash, nexgen-flash-v1, llm, language model, fast model, low cost model, api, fine-tuned model, 9b, text model, chat completions', 'developers, startups building with AI, software companies, teams with high-volume text work', MODEL_PAGE, [], 'available'],
  ['nexgen-pro', 'NexGen Pro', 'The balanced production model, with vision', 'A fine-tuned 27B dense model from Corverxis that reads text and images, with a safety layer that screens every request. Call it in the NexGen Console or through the NexGen API as nexgen-pro-v1.',
    ['Available now in the Console and the API', 'Fine-tuned 27B dense model', 'Takes in text and images', 'Screening on every request, Standard or Strict', 'Dedicated endpoints with up to 131,072 tokens of context, where the GPU allows'], 'nexgen pro, nexgen-pro-v1, llm, vision model, multimodal, image understanding, api, fine-tuned model, 27b, production model', 'software companies, enterprises building AI features, developers, IT service providers', MODEL_PAGE, [], 'available'],
  ['nexgen-ultra', 'NexGen Ultra', 'Our multimodal model for text, images and voice, hosting soon', 'A fine-tuned sparse mixture-of-experts model of about 30B parameters, with about 3B active, built to take in text, images and voice. Its fine-tuning is built, but the hosted endpoint is not switched on yet, so it cannot be called today.',
    ['Hosting soon: not callable yet', 'Fine-tuned sparse mixture-of-experts, about 3B active', 'Takes in text, images and voice', 'Will be screened like every NexGen model'], 'nexgen ultra, nexgen-ultra-v1, multimodal model, voice model, speech, audio, mixture of experts, moe, coming soon', 'developers and companies planning voice and multimodal features', MODEL_PAGE, [], 'soon'],
  ['axiom-series', 'Axiom series', 'Our own multimodal mixture-of-experts models, built from scratch', 'Axiom is our own model series: our own architecture and training data, with no borrowed weights. Axiom Seed, about 1B parameters, proves the code on one GPU with synthetic data. Axiom Core and Axiom Apex are designs whose training has not started, and the 1.8T sparse model is our featured design target. No Axiom model is released yet.',
    ['Axiom Seed, about 1B: a proof of the code, not a general-purpose model', 'Axiom Core, 102.8B total and 5.3B active: a design, training not started', 'Axiom Apex, about 702B: a design, training not started', 'The 1.8T design target: 512 experts per layer, 8 active per token, about 47B active. A design only, with no compute committed to it', 'Every Axiom model must pass the PROOF safety suite before it serves anyone'], 'axiom, axiom seed, axiom core, axiom apex, 1.8t, 1.8 trillion parameters, mixture of experts, moe, multimodal, built from scratch, foundation model, research, corverxis models', 'AI researchers and research partners', MODEL_PAGE, [], 'research'],
];
/** Adds products that came after the first setup, once each, so a deleted product stays deleted. */
async function laterProducts() {
  // The models moved to the main product page; only links nobody has changed are moved.
  await q('UPDATE products SET url=$1 WHERE url=$2', [MODEL_PAGE, OLD_MODEL_PAGE]);
  for (const [slug, name, tagline, description, features, keywords, ideal, url, plans, status] of LATER_PRODUCTS) {
    const key = `product_added_${slug}`; if (await one('SELECT 1 FROM settings WHERE key=$1', [key])) continue;
    await q('INSERT INTO products (slug,name,tagline,description,features,keywords,ideal_customer,url,plans,status,sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,2) ON CONFLICT (slug) DO NOTHING',
      [slug, name, tagline, description, JSON.stringify(features), keywords, ideal, url, JSON.stringify(plans), status]);
    await q("INSERT INTO settings VALUES ($1,'true') ON CONFLICT DO NOTHING", [key]);
    // The search engine reads the main product page for the family product.
    if (slug === 'nexgen-models') { const p = await one('SELECT id FROM products WHERE slug=$1', [slug]); if (p) await q('INSERT INTO sources (url,product_id,max_pages) VALUES ($1,$2,5) ON CONFLICT DO NOTHING', [MODEL_PAGE, p.id]); }
  }
}
const LATER_AGENTS = [['Studio', 'studio', 10080, { kinds: ['page', 'ad', 'video'] }, 'A landing page, ad copy and a short video for the product with the least marketing so far.']];
async function laterAgents() {
  for (const [name, skill, mins, config, ins] of LATER_AGENTS) {
    const key = `agent_added_${skill}`; if (await one('SELECT 1 FROM settings WHERE key=$1', [key])) continue;
    if (!await one('SELECT 1 FROM agents WHERE skill=$1', [skill])) await q('INSERT INTO agents (name,skill,interval_minutes,config,instructions) VALUES ($1,$2,$3,$4,$5)', [name, skill, mins, JSON.stringify(config), ins]);
    await q("INSERT INTO settings VALUES ($1,'true') ON CONFLICT DO NOTHING", [key]);
  }
}
export async function seed() {
  if (await one("SELECT 1 FROM settings WHERE key='seeded'")) { await laterProducts(); return laterAgents(); } // only ever once, so deletions stick
  for (const [i, [slug, name, tagline, description, features, keywords, ideal, url, plans]] of PRODUCTS.entries()) {
    const p = await one(`INSERT INTO products (slug,name,tagline,description,features,keywords,ideal_customer,url,plans,sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (slug) DO NOTHING RETURNING id`,
      [slug, name, tagline, description, JSON.stringify(features), keywords, ideal, url, JSON.stringify(plans), i + 1]);
    if (p && url) await q('INSERT INTO sources (url,product_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [url, p.id]);
  }
  await q("INSERT INTO sources (url,max_pages) VALUES ('https://www.corverxis.com',40) ON CONFLICT DO NOTHING");
  for (const [name, skill, mins, config, ins] of AGENTS) await q('INSERT INTO agents (name,skill,interval_minutes,config,instructions) VALUES ($1,$2,$3,$4,$5)', [name, skill, mins, JSON.stringify(config), ins]);
  await q("INSERT INTO settings VALUES ('seeded','true') ON CONFLICT DO NOTHING");
  await laterProducts(); await laterAgents();
}

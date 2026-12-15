# Adding developers

There are two ways to add a developer, and both keep the team's work (stages, owners, next steps, notes, logged contacts) untouched.

## 1. By hand, in the app

**Add developer** (top bar) creates the company and opens it. Then use its tabs to add people (name, title, office, source), projects (capacity with its power basis), software evidence and sources. Use this for one company, or when a teammate hears of a developer at an event.

## 2. From a research file

For one or many developers with full research, produce a research file in the format below and load it on **Import / export**. The app recognises the format and:

- creates each new company with the next unused id, in Need to contact;
- recognises a company already on the dashboard by its name (ignoring case, accents and legal suffixes such as SAS or Ltd) or by its website, and then only adds the people, projects, tools and sources it does not have yet (a source by its link or, without one, by its title and publisher);
- leaves out a person who was deleted at that developer earlier, under any id;
- sets each person's role group from the title and maps each power basis to the six values the dashboard uses, keeping the original wording in "basis as stated";
- refuses the whole file if any personal email address, phone number or personal profile link is in it.

Any Claude session (or a person) can produce the file by following the brief below. Ask, for example: "Research these developers for the outreach dashboard following docs/research.md in CAT-DEVELOPMENT-SERVICES/outreach-dashboard: <names>. Write the JSON file to <path>." Keep the file in the restricted Drive folder, never in a repository. If it must sit in a checkout of this repository while you work, put it in `private/`, the place meant for such files (`.gitignore` also blocks `research/` and every JSON file in any folder except the project's configuration and synthetic fixtures, as a safety net); name `private/<file>.json` as the path.

The initial load of 14 Dec 2026 (the developers in Cat Development's market model) was produced the same way: every operator and planning applicant in the model's ten markets was screened, the new developers were researched with this brief, and a skeptic checked a sample of each batch.

## 3. Topping up developers already on the dashboard

Because an import only adds, a top-up pass works in two parts (first run 15 Dec 2026, with Firecrawl search and scrape as the only web tools):

- **Research file of additions.** For each developer, give the researcher what the dashboard already holds (people, projects, tools, recorded gaps) and ask only for what is missing: senior people up to six, software evidence, projects from the last two years, and gaps that can now be closed. "company" and "website" stay exactly as on the dashboard so the import matches them. Load it like any research file; it should report 0 developers created.
- **Corrections list for a person.** Anything that changes a held record (a person who has left, a new title, ownership, a project's status, capacity or date, a renamed or bankrupt company) goes in a separate list with the held value, the new value, the source and its date. The import cannot apply these; a teammate enters them by hand in the developer's drawer, starting with company status and people who have left.

Before loading either file, check it against the dashboard copy it was built from: a developer renamed on the dashboard since then will not match by name, and a website field holding two addresses matches by name only.

Developers outside Cat Development's modelled markets can be added too: set `"markets"` to, for example, `"UAE (not modelled)"`, so the team can see the dashboard holds no market data behind them.

## Research brief

Collect evidenced facts for the internal outreach dashboard of Cat Development, a company that sells data centre market intelligence (site, land, grid and permitting intelligence) to data centre developers. If Cat Development's market model holds facilities or planning records for the company, use them as leads and as evidence, and check them against public sources where you can.

## What to collect per company
1. Identity: trading name, legal/parent company, ownership (listed / PE-owned / family / state etc., with owner name if public), segment (wholesale-hyperscale developer, colocation and interconnection, edge, AI/HPC or neocloud, real-estate or logistics developer with a data centre arm, powered-land or energy developer, hyperscaler self-build, managed hosting with own facilities), HQ city and country, website, European offices (cities).
2. Leadership: up to 6 senior people: CEO/MD, CFO, COO, CTO, heads of development, real estate, site acquisition or expansion, and country heads for France, UK, Portugal, Austria, Sweden where they exist. For each: full name, exact title, the company office or city they are listed at (never a home town), source URL, date seen. Prefer the company's own leadership page, annual report or registry filing (Companies House officers, recherche-entreprises.api.gouv.fr, Firmenbuch via evi.gv.at, Allabolag) over press.
3. Completed projects (operating data centres they built or run): name, city, country, capacity WITH basis exactly as the source states (IT MW, facility MW, MVA, or "not public"), year opened, source URL.
4. Pipeline: projects under construction, permitted, applied for, announced or land bought: name, city, country, capacity with basis, status (announced / land acquired / permit filed / permitted / under construction), expected date, source URL.
5. Software and tools: only from public evidence: the company's own pages, its careers pages or job adverts (tools named in requirements), vendor case studies or press releases naming the company (DCIM such as Schneider EcoStruxure, Sunbird, Nlyte; BMS; ERP such as SAP, Oracle; CRM such as Salesforce, HubSpot; GIS such as Esri ArcGIS; BIM such as Autodesk Revit; project tools such as Procore, Aconex; customer portals). For each: tool, category, evidence (short quote or description), source URL. If none found, leave the list empty and say so in gaps. Do NOT use paid technology-lookup services.
6. Fit notes: one or two sentences on why they might need site, land, grid or permitting intelligence (for example active expansion in Paris, Lisbon, Vienna, Stockholm or UK regions), evidenced.

## Rules (strict)
- Public web only. Never log in, register, pay or pass a CAPTCHA. Skip LinkedIn, ZoomInfo, Apollo, RocketReach, Crunchbase Pro, Lusha and similar.
- NEVER record personal contact details: no email addresses, no phone numbers, no personal social media URLs, no home addresses or home towns, no photos, ages or birth dates. Names, titles and company office city only.
- Do not cite X, Twitter, Facebook, Instagram, TikTok, Threads, Bluesky or Medium accounts, YouTube channels or about.me pages, not even the company's own: the import refuses every link to them. Cite the company's site, a press release or the video's own link instead.
- Do not cite LinkedIn post links (`linkedin.com/posts/...`): they carry the author's profile name, so the import refuses them, a company's own posts included. Cite the company page (`linkedin.com/company/...`), the post's `linkedin.com/feed/update/urn:li:activity:...` link, or the company's own announcement.
- A person deleted from the dashboard is not added back by a research file at the same developer; the import counts them as "deleted here earlier".
- Companies and public bodies only. If a "company" turns out to be a private individual trading in their own name, do not research the person: return the company with a gap note.
- Never invent anything. If a fact is not found, write "not public". Do not guess capacities; never convert or mix IT MW, facility MW and MVA. Copy the basis the source uses; if the source just says "MW" record "MW (basis not stated)".
- Primary sources first (company site, annual report, regulator or registry). Press only for leads and dates, and say so in source_type.
- Visit only pages that answer these questions. About 6 to 10 fetches per company is enough; stop when the core facts are in.
- Every fact carries a source URL. Record the publication date of the source if visible.
- British English, no em or en dashes, no emojis.

## Output
Write ONE JSON file: a JSON list of company objects in exactly this shape:
{
 "company": "", "legal_or_parent": "", "ownership": "", "segment": "", "hq_city": "", "hq_country": "", "website": "",
 "european_offices": "", "fit_notes": "",
 "leadership": [{"name":"","title":"","office":"","source_url":"","source_type":"company site|annual report|registry|press","seen":"2026-12-14"}],
 "completed": [{"project":"","city":"","country":"","capacity":"","basis":"IT MW|facility MW|MVA|MW (basis not stated)|several bases (see note)|not public","year":"","source_url":""}],
 "pipeline": [{"project":"","city":"","country":"","capacity":"","basis":"","status":"","expected":"","source_url":"","source_type":""}],
 "software": [{"tool":"","category":"","evidence":"","source_url":""}],
 "sources": [{"url":"","title":"","publisher":"","date":"","type":""}],
 "gaps": "what could not be found"
}
Keep completed and pipeline lists to the most relevant 10 each for big operators, favouring Europe and specifically France, UK, Portugal, Austria, Sweden. Make sure every URL you cite also appears in "sources".

Optional: add `"markets": "Paris; Thames Valley"` to a company to fill its Markets field.

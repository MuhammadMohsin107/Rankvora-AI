/**
 * ─── The how-to guides ───────────────────────────────────────────────
 * What the Help page shows. Each guide describes a screen as it is built: the names in quotes are
 * the labels on that screen, so a change to a label is a change here too. Guides promise nothing the
 * app does not do, and name no support channel, because there is none to name.
 */
export interface HelpGuide {
  /** Used in the address: /help?guide=<id>. */
  id: string;
  title: string;
  summary: string;
  /** What has to be in place first. Empty when nothing is. */
  needs: string[];
  steps: string[];
  /** Limits, and what the screen does not do. */
  notes?: string[];
  link?: { label: string; to: string };
  /** Other words a merchant might search for. */
  keywords?: string[];
}

export interface HelpSection {
  id: string;
  title: string;
  guides: HelpGuide[];
}

const STORE = 'Your Shopify store is connected.';
const AI_SERVER = 'AI drafting is set up on the server. Without it you can still write every value yourself.';
const WRITE_ALLOWED = 'Guided setup does not say “Never publish — recommendations only” under “Change approval”.';

export const HELP_SECTIONS: HelpSection[] = [
  {
    id: 'setup',
    title: 'Set up',
    guides: [
      {
        id: 'connect-shopify',
        title: 'Connect your Shopify store',
        summary: 'The store is where every score, issue and fix comes from.',
        needs: ['Rankvora AI is opened from your Shopify admin.'],
        steps: [
          'Open Rankvora AI from your Shopify admin and approve the permissions Shopify lists.',
          'Open Integrations. The Shopify panel shows your store, when it was last read and what was found.',
          'Select “Sync now” to read the store again.',
        ],
        notes: [
          'If a page says it needs a Shopify permission, select “Grant access in Shopify” there and approve it.',
          'If the panel says Shopify authorization expired, no analysis can run until the store is connected again.',
        ],
        link: { label: 'Open Integrations', to: '/integrations' },
        keywords: ['install', 'permission', 'reconnect', 'sync'],
      },
      {
        id: 'guided-setup',
        title: 'Answer guided setup',
        summary: 'Tells Rankvora AI about your business and what it may change.',
        needs: [STORE],
        steps: [
          'Open guided setup and go through “Confirm your store”, “Your business”, “Priorities” and “Permissions & monitoring”.',
          'Under “Change approval”, choose “Review every change before publishing” or “Never publish — recommendations only”.',
          'Optionally add “Pages to leave alone”: addresses that fixes and publishing must not change.',
          'Optionally switch on “Re-analyze my store automatically” and choose how often.',
        ],
        notes: [
          'With “Never publish — recommendations only”, Rankvora AI saves no fixes, publishes no drafts and adds no product images.',
          'Target keywords are used in AI drafts only where one truthfully fits the item.',
        ],
        link: { label: 'Open guided setup', to: '/onboarding' },
        keywords: ['onboarding', 'approval', 'protected pages', 'schedule'],
      },
      {
        id: 'first-analysis',
        title: 'Run an analysis and read the scores',
        summary: 'An analysis reads your store and scores it. It changes nothing.',
        needs: [STORE],
        steps: [
          'On the Dashboard, select “Start first analysis”. Later, use “Re-analyze” on any area page or “Create report” on Reports.',
          'You can leave the page. A banner shows how far it has got and says when it finishes.',
          'Start with the priority issues on the Dashboard. “How scoring works” explains the numbers.',
          'Select “Export report” to download the latest analysis as a CSV file.',
        ],
        notes: [
          '“Not measured” means an area could not be checked, often because a connection or permission is missing. It is not counted as zero. Open the area to read the reason.',
        ],
        link: { label: 'Open the Dashboard', to: '/' },
        keywords: ['audit', 'score', 'health', 'scan'],
      },
      {
        id: 'google',
        title: 'Connect Google Search Console and Google Analytics',
        summary: 'Adds your real search queries, positions and visits.',
        needs: [
          'A Google account with access to your Search Console property, and to your Google Analytics 4 property for traffic figures.',
          'Google sign-in is set up on the server.',
        ],
        steps: [
          'Open Integrations. In the Google Search Console card, select “Connect Google Search Console” and sign in.',
          'Choose the property for this store with “Use this property”.',
          'In the Google Analytics card, connect Google if asked, then choose your property.',
        ],
        notes: [
          'Access is read only: Rankvora AI cannot change anything in either service.',
          'If Search Console lists no property, verify your domain in Search Console first, then select “check again”.',
        ],
        link: { label: 'Open Integrations', to: '/integrations' },
        keywords: ['gsc', 'ga4', 'property', 'traffic'],
      },
      {
        id: 'pagespeed',
        title: 'Measure speed with PageSpeed Insights',
        summary: 'Google’s speed measurements of your public pages.',
        needs: [STORE],
        steps: [
          'Open Integrations and find the PageSpeed Insights card.',
          'Select “Run measurement” or “Measure again”. It can take about a minute.',
          'Under “Product and collection pages”, paste one address of each and measure them too.',
          'Re-analyze so the Speed scores use the new figures.',
        ],
        notes: [
          'Real-visitor figures appear only where Google has enough visits. Otherwise the results are lab tests, and say so.',
          'An analysis also measures again when a stored measurement has grown old.',
        ],
        link: { label: 'Open Integrations', to: '/integrations' },
        keywords: ['core web vitals', 'lcp', 'cls', 'inp', 'lighthouse'],
      },
    ],
  },
  {
    id: 'fix',
    title: 'Find and fix',
    guides: [
      {
        id: 'areas',
        title: 'Work through a score area',
        summary: 'Each area lists what was found, the evidence, and what to do.',
        needs: ['At least one finished analysis.'],
        steps: [
          'Open SEO, Content, Speed or AI Discovery, then choose an area.',
          'Read the findings. “Review evidence” takes you to the items behind the recommendation.',
          'Where Rankvora AI can write the fix (SEO titles, meta descriptions and image alt text), select items and choose “Generate fixes”.',
          'Draft or fill the values, check and edit each one, then select “Save … to Shopify”.',
          'To change one item, open the finding and apply the value there.',
        ],
        notes: [
          'Nothing is saved to your store until you select the save or apply button.',
          'Where a page has a “Settings” button, saved settings apply from the next analysis.',
          'Up to 1,000 values can be saved every 15 minutes.',
        ],
        link: { label: 'Open SEO', to: '/seo' },
        keywords: ['title tags', 'meta description', 'bulk fix', 'evidence', 'settings'],
      },
      {
        id: 'catalog',
        title: 'Check one product, collection or article',
        summary: 'Everything the latest analysis found about a single item.',
        needs: ['At least one finished analysis.'],
        steps: [
          'Open Products, Collections or Blog articles.',
          'Search, sort, or filter by “Critical issues”, “Warnings” or “Passing”.',
          'Open an item to see each check. Edit an SEO title, meta description or alt text and apply it to your store.',
        ],
        notes: ['Checks Rankvora AI cannot change say so; edit those in your Shopify admin.'],
        link: { label: 'Open Products', to: '/products' },
        keywords: ['collections', 'blog articles', 'winning moves'],
      },
      {
        id: 'product-images',
        title: 'Add images to products that have none',
        summary: 'Upload an image, or generate one, and add it to the product.',
        needs: [STORE, 'Permission to edit products.', WRITE_ALLOWED],
        steps: [
          'Open Content, then Media richness, and select “Add product images”.',
          'Choose a product from the list.',
          'Choose “Upload from computer” or “Generate with AI”, check the image, then add it.',
        ],
        notes: [
          'A new image is added beside the ones a product already has; none is removed.',
          'A generated image is not a photograph of your product. Check that it shows what you actually sell.',
        ],
        link: { label: 'Open Media richness', to: '/content/media-richness' },
        keywords: ['missing images', 'upload', 'photo'],
      },
      {
        id: 'alt-text',
        title: 'Write image alt text from a template',
        summary: 'One pattern, filled in with each product’s own details.',
        needs: [STORE, 'Permission to edit products.', WRITE_ALLOWED],
        steps: [
          'Open SEO, then Image alt text.',
          'In “Alt-text template for product images”, build the pattern with the available fields and select “Save template”.',
          'Select images in the evidence table, choose “Generate fixes”, then “Fill from template”.',
          'Check the values and save them to Shopify.',
        ],
        notes: [
          'Saving the template does not change your store.',
          'New uploads are not described automatically.',
        ],
        link: { label: 'Open Image alt text', to: '/seo/image-alt-text' },
        keywords: ['accessibility', 'placeholders'],
      },
      {
        id: 'fix-center',
        title: 'Track issues and undo changes',
        summary: 'One list of every issue, and a history of what was saved to your store.',
        needs: ['At least one finished analysis.'],
        steps: [
          'Open Fix Center. On “Issues”, search or filter, then mark issues reviewed, resolve, ignore or reopen them.',
          'On “History”, see each value Rankvora AI saved, before and after.',
          'Select “Undo” on an entry to put the earlier value back.',
        ],
        notes: [
          'Marking an issue changes only your list here, not your store. The next analysis checks resolved issues again.',
          'Nothing is undone if the text has been edited in Shopify since Rankvora AI saved it.',
        ],
        link: { label: 'Open Fix Center', to: '/fix-center' },
        keywords: ['history', 'revert', 'ignore'],
      },
      {
        id: 'link-scan',
        title: 'Find broken and redirected links',
        summary: 'Loads your pages and checks every link on them.',
        needs: [STORE],
        steps: [
          'Open SEO, then Internal links & 404s.',
          'Select “Scan every link” and wait for it to finish.',
          'Filter to “Broken”, “Redirected” or “Could not check”, and open a link to see which pages hold it.',
          'Select “Download spreadsheet” to work through the list, and fix the links in Shopify.',
        ],
        notes: ['Rankvora AI does not edit links or create redirects.'],
        link: { label: 'Open Internal links', to: '/seo/internal-links' },
        keywords: ['404', 'redirect', 'dead links'],
      },
      {
        id: 'oversized-images',
        title: 'Replace oversized images',
        summary: 'Get a smaller copy of each very large product image, with the steps to swap it in.',
        needs: [STORE],
        steps: [
          'Open Speed, then Image Optimization.',
          'Select “Find oversized images”.',
          'Download the smaller copy, then select “Edit in Shopify” and add it under Media.',
          'Move it to the old image’s place, give it the same alt text, reassign it to any variant, then remove the old image.',
        ],
        notes: ['Rankvora AI does not replace or delete images.'],
        link: { label: 'Open Image Optimization', to: '/speed/image-weight' },
        keywords: ['heavy images', 'resize', 'compress'],
      },
      {
        id: 'apps-theme',
        title: 'Lighten apps, scripts and theme files',
        summary: 'Names the heaviest items and says how to remove them.',
        needs: [STORE, 'Permission to read your theme.', 'A PageSpeed measurement, for the list of what your storefront downloaded.'],
        steps: [
          'Open Speed, then “App & script bloat” for app embeds and outside scripts, or “Theme weight / fonts / lazy-load” for theme files.',
          'Duplicate your theme before editing it.',
          'Follow the steps beside each list, then check your store still works.',
        ],
        notes: ['Rankvora AI does not edit your theme or uninstall apps.'],
        link: { label: 'Open App & script bloat', to: '/speed/app-bloat' },
        keywords: ['javascript', 'css', 'fonts', 'app embeds', 'slow'],
      },
    ],
  },
  {
    id: 'content',
    title: 'Content and search',
    guides: [
      {
        id: 'content-studio',
        title: 'Write and publish in Content studio',
        summary: 'Blog posts, pages, and product or collection descriptions.',
        needs: [STORE, 'Permission to edit your content or products.', WRITE_ALLOWED, AI_SERVER],
        steps: [
          'Open Content studio and choose what to write under “Write something new”.',
          'Write it, or select “Draft with AI”. For a description, choose the product or collection first.',
          'Select “Save draft”. A draft stays in Rankvora AI until you publish it.',
          'Select “Review and publish” and compare what is in your store with the new version.',
          'For a post or page, choose “Save to Shopify as hidden” or “Publish now”. For a description, choose “Replace description”.',
        ],
        notes: [
          'Check every claim in an AI draft before publishing it.',
          'The current description is not kept after you replace it. The review warns about videos, frames and styling that would be lost.',
          'If Shopify does not confirm a publish, the draft is locked until you select “Check Shopify”.',
        ],
        link: { label: 'Open Content studio', to: '/content-studio' },
        keywords: ['blog', 'faq', 'about', 'comparison', 'description'],
      },
      {
        id: 'product-qa',
        title: 'Add questions and answers to a product',
        summary: 'A short Q&A section answered only from what the product’s record holds.',
        needs: [STORE, 'The product has options, a brand, a type or fact fields filled in.', WRITE_ALLOWED],
        steps: [
          'Open Product readiness, select “Check my products”, and choose “Add Q&A” beside a product.',
          'In Content studio, select “Add Q&A from product facts”. With AI drafting, you can tick the questions and answers option instead.',
          'Check the text, then select “Review and publish” and “Replace description”.',
        ],
        link: { label: 'Open Product readiness', to: '/product-readiness' },
        keywords: ['faq', 'answerable', 'questions'],
      },
      {
        id: 'keywords',
        title: 'Follow search queries and keywords',
        summary: 'What shoppers searched, where you ranked, and what to improve.',
        needs: ['Google Search Console is connected and a property chosen, for queries and positions.', 'AI is set up on the server, for keyword ideas.'],
        steps: [
          'Open Research, then “Keywords”.',
          '“Search queries” lists real searches; “Opportunities” picks out the ones worth working on.',
          'Add keywords under “Tracked” to follow their position over time.',
          'Under “Ideas”, select “Suggest ideas”.',
        ],
        notes: [
          'Search Console figures run about three days behind.',
          'Ideas are AI suggestions, not search data: nothing says how often they are searched.',
        ],
        link: { label: 'Open Research', to: '/research' },
        keywords: ['rank', 'position', 'ctr', 'queries'],
      },
      {
        id: 'competitors',
        title: 'Compare with competitors',
        summary: 'Their public pages beside yours, and who AI answers name.',
        needs: ['For the answer comparison: questions tracked under AI visibility.'],
        steps: [
          'Open Research, then “Competitors”, and add each competitor’s website.',
          'Under “Compare public sites”, select “Compare with …” to see what anyone can read on your site and theirs.',
          'Read “Standing in assistant answers” to see who the answers to your questions named.',
        ],
        link: { label: 'Open Competitors', to: '/research?view=competitors' },
        keywords: ['rivals', 'compare'],
      },
      {
        id: 'index-coverage',
        title: 'See which pages Google has indexed',
        summary: 'Asks Google about every page in your sitemap and keeps the answers.',
        needs: [STORE, 'Google Search Console is connected, with a property that covers your store.'],
        steps: [
          'Open Index coverage and select “Check all pages”.',
          'Keep the screen open while it works. “Pause” or leaving keeps what has been checked, and “Continue” picks it up.',
          'Filter by “Indexed” or “Not indexed”, or choose one of Google’s reasons.',
          'After fixing a page, check it again. “Export CSV” downloads the list.',
        ],
        notes: [
          'Google allows about 2,000 checks a day for one property, so a large store takes more than one day.',
          'This reads Google’s answer. It does not ask Google to index anything.',
        ],
        link: { label: 'Open Index coverage', to: '/index-coverage' },
        keywords: ['indexed', 'url inspection', 'sitemap', 'google'],
      },
    ],
  },
  {
    id: 'ai',
    title: 'AI discovery',
    guides: [
      {
        id: 'prompt-tracking',
        title: 'Track whether AI assistants name your store',
        summary: 'Asks assistants the questions your shoppers would, and records the answers.',
        needs: ['At least one assistant is set up on the server (ChatGPT, Gemini, Claude or Perplexity).'],
        steps: [
          'Open AI visibility, then “Prompt tracking”.',
          'Switch on the assistants to ask, and add questions the way a shopper would type them.',
          'Select “Check now” and keep the page open.',
          'Open a question to read the answers. Each analysis also asks some of them.',
        ],
        notes: [
          'Every question asked of every assistant is a paid call.',
          'An assistant can answer differently each time, so rates need several answers before they mean much.',
        ],
        link: { label: 'Open AI visibility', to: '/ai-visibility' },
        keywords: ['chatgpt', 'mentions', 'prompts'],
      },
      {
        id: 'sentiment-fanout',
        title: 'Read what assistants say and search for',
        summary: 'Brand sentiment, and the web searches behind an answer.',
        needs: ['At least one assistant is set up on the server.'],
        steps: [
          'In AI visibility, open “Brand sentiment” and select “Ask now” to see what is praised, what raises concern and what to fact-check.',
          'Open “Query fan-out”, type a shopper question and run it to see the searches the assistant made and the pages it read.',
        ],
        notes: ['Both use paid calls. Query fan-out needs an assistant that can search the web.'],
        link: { label: 'Open Brand sentiment', to: '/ai-visibility?view=sentiment' },
        keywords: ['reputation', 'searches', 'citations'],
      },
      {
        id: 'product-readiness',
        title: 'Get products ready for AI shopping',
        summary: 'Shows what each product is missing, and gives you a product data file.',
        needs: [STORE],
        steps: [
          'Open Product readiness. On “Readiness”, select “Check my products”.',
          'On “Missing fields”, select “Read my products”, then fill the gaps with “Edit in Shopify” or “Write description”.',
          'Select “Export CSV” for the list, or open “Product data file” to download your catalogue as a CSV.',
        ],
        notes: [
          'Shopify adds eligible products to Shopify Catalog by itself. Nothing is submitted from here, and Rankvora AI cannot see whether a product is in it.',
        ],
        link: { label: 'Open Product readiness', to: '/product-readiness' },
        keywords: ['feed', 'gtin', 'barcode', 'catalog'],
      },
      {
        id: 'ai-traffic',
        title: 'See AI referral traffic and test a crawler',
        summary: 'Visits that arrived from assistants, and what a crawler receives from your store.',
        needs: ['Google Analytics is connected and a property chosen, for the traffic figures.'],
        steps: [
          'Open AI Discovery. “AI referral traffic” shows sessions by assistant for the period you choose.',
          'Under “Test as a bot”, choose a crawler and a path, then select “Run test” to see the response and whether robots.txt allows it.',
        ],
        notes: ['Referral figures are a minimum: an answer read without clicking a link leaves no visit.'],
        link: { label: 'Open AI Discovery', to: '/ai-discovery' },
        keywords: ['robots', 'crawler', 'sessions'],
      },
    ],
  },
  {
    id: 'publishing',
    title: 'Publishing',
    guides: [
      {
        id: 'indexnow',
        title: 'Tell search engines what changed with IndexNow',
        summary: 'Sends changed pages to Bing, Yandex, Naver, Seznam and Yep. Google does not take part.',
        needs: [STORE],
        steps: [
          'Open Publishing, then “IndexNow”. Select “Generate key”, or save the key your store already uses.',
          'Download the key file, upload it in your Shopify admin under Content, Files, and copy its link.',
          'In URL redirects, redirect /your-key.txt to that link, then select “Check key file”.',
          'Select “Submit all pages” once, then “Submit changed pages” after that, or switch on automatic submission after each analysis.',
        ],
        notes: [
          'Shopify cannot host a file at your store’s root, so the key file is reached by a redirect. IndexNow does not promise to follow one; the log shows what it answers.',
        ],
        link: { label: 'Open IndexNow', to: '/publishing?tab=indexnow' },
        keywords: ['bing', 'indexing', 'submit'],
      },
      {
        id: 'agent-files',
        title: 'Publish your own llms.txt or agents.md',
        summary: 'Shopify serves these files already; replace them only to change what they say.',
        needs: [STORE],
        steps: [
          'Open Publishing, then “llms.txt and agents.md”, and read what your storefront serves now.',
          'Select “Build templates”, then copy or download the one you want.',
          'In Shopify admin, open Online Store, Themes. On your published theme choose Edit code.',
          'In Templates, add a new file with the exact name shown, paste the contents and save.',
          'Come back and select “Check again”.',
        ],
        notes: [
          'The lists are written into the template: paste a new copy after your catalogue changes or when you publish another theme.',
          'Delete the file to return to Shopify’s default.',
        ],
        link: { label: 'Open agent files', to: '/publishing?tab=agent-files' },
        keywords: ['llms', 'agents', 'templates'],
      },
      {
        id: 'schema',
        title: 'Add structured data (schema) to your storefront',
        summary: 'Choose which data to describe, publish it, and switch on the app embed.',
        needs: [STORE, 'The app’s theme extension has been released by whoever runs the app.'],
        steps: [
          'To change which store field fills each property, open SEO, then Schema / JSON-LD.',
          'Open Publishing, then “Schema”. Switch on the types your theme does not already print.',
          'Select “Publish”, then “Switch on in theme editor”, turn on “Rankvora AI schema” under App embeds and save.',
          'Under “Check my storefront”, select “Check page”. If something is described twice, switch one source off.',
        ],
        notes: ['Publish again after changing any type or field.'],
        link: { label: 'Open Schema publishing', to: '/publishing?tab=schema' },
        keywords: ['json-ld', 'rich results', 'structured data'],
      },
    ],
  },
  {
    id: 'reports',
    title: 'Reports and alerts',
    guides: [
      {
        id: 'reports',
        title: 'Compare and export analyses',
        summary: 'What changed between two analyses, and any past one in full.',
        needs: ['At least one finished analysis; two to compare.'],
        steps: [
          'Open Reports. “Compare” shows the score and issue changes between two analyses you pick.',
          '“Summary” opens one analysis, and “All analyses” lists them.',
          'Select “Export CSV”, or “Print or save as PDF” to use your browser’s print window.',
          '“Create report” analyzes your store again.',
        ],
        link: { label: 'Open Reports', to: '/reports' },
        keywords: ['pdf', 'csv', 'history'],
      },
      {
        id: 'notifications',
        title: 'Choose your alerts',
        summary: 'Alerts appear inside the app. Rankvora AI does not send email.',
        needs: [],
        steps: [
          'Open Notifications to read what changed.',
          'Under “Alert preferences”, switch each kind on or off.',
          'Use “Mark all as read” or “Clear read” to tidy the list.',
        ],
        link: { label: 'Open Notifications', to: '/notifications' },
        keywords: ['alerts', 'weekly summary'],
      },
    ],
  },
  {
    id: 'problems',
    title: 'If something does not work',
    guides: [
      {
        id: 'cannot-save',
        title: 'Nothing can be saved to my store',
        summary: 'Fixes, drafts or images are refused.',
        needs: [],
        steps: [
          'Open guided setup and check “Change approval” is “Review every change before publishing”.',
          'Check the address is not listed under “Pages to leave alone”.',
          'If the message asks for a permission, select “Grant access in Shopify” beside it, or reconnect from Integrations.',
        ],
        link: { label: 'Open guided setup', to: '/onboarding' },
        keywords: ['permission', 'refused', 'read only'],
      },
      {
        id: 'not-set-up',
        title: 'A feature says it is not set up on this server',
        summary: 'AI drafting, an AI assistant or Google sign-in is unavailable.',
        needs: [],
        steps: [
          'These need a key or credentials that whoever runs the app adds on the server.',
          'Everything that does not use that service keeps working. Drafts and values can be written by hand.',
        ],
        keywords: ['api key', 'ai not configured'],
      },
      {
        id: 'analysis-failed',
        title: 'An analysis did not finish',
        summary: 'Your previous results are kept.',
        needs: [],
        steps: [
          'Read the reason in the banner and select “Try again”.',
          'If it asks you to connect your store, open Integrations first.',
        ],
        link: { label: 'Open Integrations', to: '/integrations' },
        keywords: ['error', 'stuck', 'failed'],
      },
    ],
  },
];

/** Every guide holding all the words typed, with the sections that still have one. */
export function searchHelp(query: string, sections: HelpSection[] = HELP_SECTIONS): HelpSection[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return sections;
  return sections
    .map((section) => ({
      ...section,
      guides: section.guides.filter((guide) => {
        const text = [guide.title, guide.summary, ...guide.needs, ...guide.steps, ...(guide.notes ?? []), ...(guide.keywords ?? [])].join(' ').toLowerCase();
        return words.every((word) => text.includes(word));
      }),
    }))
    .filter((section) => section.guides.length > 0);
}

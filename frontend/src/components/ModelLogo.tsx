/**
 * Mark for an AI company. By default this is a lettermark in the company's colour, not the official logo.
 * To show official logos, add the files to `public/logos/` and list them in LOGO_FILES (company name to file name).
 */
const LOGO_FILES: Record<string, string> = {};
const MARKS: Record<string, [string, string, string]> = {
  OpenAI: ['O', '#0d0d0d', '#fff'], Anthropic: ['A', '#d97757', '#fff'], Google: ['G', '#4285f4', '#fff'], Microsoft: ['M', '#0078d4', '#fff'], Perplexity: ['P', '#20808d', '#fff'],
  Apple: ['A', '#555555', '#fff'], Meta: ['M', '#0866ff', '#fff'], Amazon: ['a', '#ff9900', '#1a1a1a'], DuckDuckGo: ['D', '#de5833', '#fff'], Mistral: ['M', '#fa520f', '#fff'],
  'You.com': ['Y', '#5b4bdb', '#fff'],
  // Integrations
  Shopify: ['S', '#5e8e3e', '#fff'], 'Google Search Console': ['SC', '#4285f4', '#fff'], 'Google Analytics 4': ['GA', '#e37400', '#fff'], 'Google Merchant Center': ['MC', '#1a73e8', '#fff'], 'Google Business Profile': ['BP', '#34a853', '#fff'],
  'Bing Webmaster Tools': ['B', '#008373', '#fff'], 'Microsoft Clarity': ['C', '#3b5bdb', '#fff'], 'PageSpeed Insights': ['PS', '#0f9d58', '#fff'], 'AI assistants': ['AI', '#1a1a1a', '#fff'], 'Keyword and backlink data': ['KW', '#7c3aed', '#fff'], Cohere: ['C', '#39594d', '#fff'], ByteDance: ['B', '#325ab4', '#fff'], 'Common Crawl': ['CC', '#6b7280', '#fff'],
};
export function ModelLogo({ company, size = 32 }: { company: string; size?: number }) {
  const file = LOGO_FILES[company]; const [letter, bg, fg] = MARKS[company] ?? [company.slice(0, 1) || '?', '#8a8a8a', '#fff'];
  if (file) return <img src={`/logos/${file}`} alt="" width={size} height={size} style={{ borderRadius: size * 0.25, flex: 'none' }} />;
  return <span aria-hidden="true" className="rv-model" style={{ width: size, height: size, background: bg, color: fg, borderRadius: size * 0.25, fontSize: letter.length > 1 ? size * 0.36 : size * 0.48 }}>{letter}</span>;
}

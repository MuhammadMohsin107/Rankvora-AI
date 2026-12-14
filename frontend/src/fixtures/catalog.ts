import type { Product, Collection, InfoPage, Article, Variant } from '../state/types';
import { rng, daysAgo, slug } from './util';

// ---------- Collections (12) ----------
const collectionSeeds: [string, string, string][] = [
  ['Living room', 'Sofas, accent chairs, coffee tables and shelving for the main room of the home. Every piece lists exact dimensions and the wood or fibre it is made from, so you can plan a room before you order.', '#5b6b7a'],
  ['Dining', 'Solid-wood dining tables, benches and chairs built for everyday meals. Oak and walnut tops are finished with hardwax oil and can be refreshed at home.', '#7a5b4a'],
  ['Bedroom', 'Bed frames, nightstands and dressers in oak, walnut and ash, made in our Pennsylvania workshop.', '#6b5b7a'],
  ['Lighting', 'Table lamps, floor lamps and pendants with hand-finished ceramic and brass bases.', '#8a7a3a'],
  ['Textiles', 'Throws, cushions and rugs woven from long-staple cotton, wool and Belgian linen.', '#4a7a6a'],
  ['Storage', 'Bookshelves, consoles and cabinets.', '#5a6a4a'],
  ['Home office', 'Desks and chairs.', '#3a5a7a'],
  ['Small spaces', '', '#7a4a5a'],
  ['New arrivals', '', '#4a5a7a'],
  ['Made in USA', 'Pieces produced in our Pennsylvania and North Carolina workshops.', '#6a4a3a'],
  ['Outdoor', '', '#3a6a5a'],
  ['Sale', '', '#7a3a3a'],
];

const prefixes = ['Hudson', 'Mercer', 'Ridge', 'Cove', 'Harbor', 'Fulton', 'Aspen', 'Beacon', 'Clinton', 'Delancey', 'Essex', 'Grand', 'Lenox', 'Morgan', 'Nolan', 'Orchard', 'Prospect', 'Reade', 'Spring', 'Sullivan', 'Thompson', 'Union', 'Varick', 'Wythe', 'Bedford', 'Carroll', 'Degraw', 'Henry', 'Kent', 'Jay'];
const materials: [string, string][] = [['Oak', '#8a6a3a'], ['Walnut', '#5a3a2a'], ['Linen', '#9a9a8a'], ['Ceramic', '#6a8a9a'], ['Cotton', '#8a9a7a'], ['Ash', '#a09070'], ['Marble', '#8a8a9a'], ['Rattan', '#a08a5a'], ['Velvet', '#6a4a6a'], ['Brass', '#9a8a4a'], ['Wool', '#7a7a6a'], ['Teak', '#7a5a3a']];
type TypeSeed = { type: string; shape: 'table' | 'sofa' | 'shelf' | 'lamp' | 'throw' | 'chair' | 'box'; base: number; collections: string[]; category: string; options: string[] };
const types: TypeSeed[] = [
  { type: 'Dining Table', shape: 'table', base: 1290, collections: ['dining', 'made-in-usa'], category: 'Furniture > Tables > Kitchen & Dining Room Tables', options: ['72 in', '84 in', '96 in'] },
  { type: 'Sofa', shape: 'sofa', base: 1890, collections: ['living-room'], category: 'Furniture > Sofas', options: ['Two-seat', 'Three-seat'] },
  { type: 'Bookshelf', shape: 'shelf', base: 790, collections: ['storage', 'living-room'], category: 'Furniture > Shelving > Bookcases', options: ['Short', 'Tall'] },
  { type: 'Table Lamp', shape: 'lamp', base: 189, collections: ['lighting'], category: 'Home & Garden > Lighting > Lamps', options: ['Standard'] },
  { type: 'Throw', shape: 'throw', base: 98, collections: ['textiles'], category: 'Home & Garden > Linens & Bedding > Blankets', options: ['50 × 70 in'] },
  { type: 'Accent Chair', shape: 'chair', base: 640, collections: ['living-room'], category: 'Furniture > Chairs > Arm Chairs & Accent Chairs', options: ['Standard'] },
  { type: 'Side Table', shape: 'table', base: 320, collections: ['living-room', 'small-spaces'], category: 'Furniture > Tables > End Tables', options: ['Standard'] },
  { type: 'Coffee Table', shape: 'table', base: 560, collections: ['living-room'], category: 'Furniture > Tables > Coffee Tables', options: ['42 in', '48 in'] },
  { type: 'Bed Frame', shape: 'box', base: 1150, collections: ['bedroom'], category: 'Furniture > Beds & Accessories > Bed Frames', options: ['Queen', 'King'] },
  { type: 'Nightstand', shape: 'box', base: 390, collections: ['bedroom', 'small-spaces'], category: 'Furniture > Tables > Nightstands', options: ['Standard'] },
  { type: 'Floor Lamp', shape: 'lamp', base: 290, collections: ['lighting'], category: 'Home & Garden > Lighting > Lamps', options: ['Standard'] },
  { type: 'Rug', shape: 'throw', base: 420, collections: ['textiles'], category: 'Home & Garden > Decor > Rugs', options: ['5 × 8 ft', '8 × 10 ft'] },
  { type: 'Cushion', shape: 'throw', base: 58, collections: ['textiles', 'sale'], category: 'Home & Garden > Decor > Throw Pillows', options: ['18 in', '22 in'] },
  { type: 'Bench', shape: 'table', base: 480, collections: ['dining', 'outdoor'], category: 'Furniture > Benches', options: ['60 in', '72 in'] },
  { type: 'Console', shape: 'table', base: 690, collections: ['storage', 'small-spaces'], category: 'Furniture > Tables > Console Tables', options: ['Standard'] },
  { type: 'Dresser', shape: 'box', base: 1290, collections: ['bedroom', 'storage'], category: 'Furniture > Dressers', options: ['Six-drawer'] },
  { type: 'Mirror', shape: 'box', base: 240, collections: ['bedroom', 'new-arrivals'], category: 'Home & Garden > Decor > Mirrors', options: ['Standard'] },
  { type: 'Stool', shape: 'chair', base: 160, collections: ['dining', 'small-spaces'], category: 'Furniture > Chairs > Bar Stools', options: ['Counter', 'Bar'] },
  { type: 'Desk', shape: 'table', base: 780, collections: ['home-office'], category: 'Furniture > Office Furniture > Desks', options: ['48 in', '60 in'] },
  { type: 'Armchair', shape: 'chair', base: 720, collections: ['living-room', 'home-office'], category: 'Furniture > Chairs > Arm Chairs & Accent Chairs', options: ['Standard'] },
];

interface HeroSeed { title: string; material: string; type: string; price: number; description: string; attrs: Record<string, string>; gtin?: string; variants: [string, number][] }
const heroes: HeroSeed[] = [
  { title: 'Hudson Oak Dining Table', material: 'Oak', type: 'Dining Table', price: 1490, description: 'A solid white-oak dining table with a 1.5 in top, tapered legs and a hand-rubbed oil finish. Seats six at 72 in and eight at 84 in. Made in our Pennsylvania workshop and assembled with four bolts. Ships by white-glove carrier in 7–14 business days.', attrs: { Material: 'Solid white oak', Finish: 'Natural oil', Seats: '6–8', 'Top thickness': '1.5 in', Origin: 'Pennsylvania, USA', Assembly: 'Legs attach with 4 bolts' }, gtin: '0860003456781', variants: [['72 in', 1490], ['84 in', 1690], ['96 in', 1890]] },
  { title: 'Mercer Linen Sofa', material: 'Linen', type: 'Sofa', price: 2190, description: 'A deep-seat sofa with kiln-dried hardwood frame, sinuous springs and feather-wrapped foam cushions. Covers are removable and machine washable on cold. Three-seat version is 86 in wide and fits through a 30 in door with the legs removed.', attrs: { Material: 'Belgian linen, hardwood frame', 'Removable covers': 'Yes, machine washable', Width: '68 in / 86 in', 'Seat depth': '24 in', Origin: 'North Carolina, USA' }, variants: [['Two-seat, Oat', 2190], ['Three-seat, Oat', 2590], ['Three-seat, Slate', 2590]] },
  { title: 'Ridge Walnut Bookshelf', material: 'Walnut', type: 'Bookshelf', price: 890, description: 'Five fixed shelves of walnut veneer on an engineered core, with a solid-walnut frame and anti-tip wall bracket included. 32 in wide and 72 in tall; each shelf holds 40 lb.', attrs: { Material: 'Walnut veneer, solid walnut frame', Shelves: '5 fixed', Dimensions: '32 × 14 × 72 in', 'Anti-tip bracket': 'Included', Origin: 'Vietnam' }, gtin: '0860003456798', variants: [['Tall', 890], ['Short', 640]] },
  { title: 'Cove Ceramic Table Lamp', material: 'Ceramic', type: 'Table Lamp', price: 210, description: 'A hand-glazed stoneware base with a linen drum shade and an inline dimmer. 24 in tall; takes one E26 bulb up to 60 W (bulb not included).', attrs: { Material: 'Glazed stoneware, linen shade', Height: '24 in', Bulb: 'E26, max 60 W (not included)', Dimmer: 'Inline, full range', Origin: 'Portugal' }, variants: [['Sand', 210], ['Moss', 210]] },
  { title: 'Harbor Cotton Throw', material: 'Cotton', type: 'Throw', price: 110, description: 'A 50 × 70 in throw woven from long-staple cotton with a twisted fringe. Machine wash cold, tumble dry low. Oeko-Tex Standard 100 certified.', attrs: { Material: '100% long-staple cotton', Size: '50 × 70 in', Care: 'Machine wash cold, tumble dry low', Certification: 'Oeko-Tex Standard 100', Origin: 'Portugal' }, gtin: '0860003456804', variants: [['Natural', 110], ['Indigo', 110], ['Clay', 110]] },
  { title: 'Fulton Accent Chair', material: 'Velvet', type: 'Accent Chair', price: 690, description: 'A barrel-back accent chair with a solid-beech frame, high-resilience foam and a performance velvet cover rated at 50,000 double rubs. 30 in wide; ships fully assembled.', attrs: { Material: 'Performance velvet, solid beech', Width: '30 in', 'Abrasion rating': '50,000 double rubs', Assembly: 'Ships assembled', Origin: 'North Carolina, USA' }, variants: [['Forest', 690], ['Rust', 690]] },
];

function buildVariants(id: string, titles: string[] | [string, number][], base: number, r: () => number): Variant[] {
  return titles.map((t, i) => {
    const [title, price] = Array.isArray(t) ? t : [t, Math.round(base * (1 + i * 0.12))];
    return { id: `${id}-v${i + 1}`, title, sku: `${id.toUpperCase()}-${String(i + 1).padStart(2, '0')}`, price, available: Math.floor(r() * 40) };
  });
}

const boilerplate = (title: string, material: string, type: string) => `${title}: a ${material.toLowerCase()} ${type.toLowerCase()} built for daily use. Finished by hand, shipped flat-packed with tools included, and covered by our five-year structural warranty. Designed in Brooklyn and made to be repaired rather than replaced, it suits homes that want furniture to last.`;
const vague = (title: string) => `${title} is a quietly confident piece that brings warmth and character to any room. Thoughtfully designed and beautifully finished, it is the kind of furniture that becomes part of daily life, pairing effortlessly with what you already own. Timeless, versatile and made with care, it is an easy choice for a home that values both comfort and style.`;
const specific = (title: string, material: string, type: string, i: number) => `${title} is a ${type.toLowerCase()} in ${material.toLowerCase()}, sized for ${['a studio apartment', 'a family dining room', 'a reading corner', 'a hallway', 'a home office'][i % 5]}. The ${material.toLowerCase()} ${['is sealed with hardwax oil and can be refreshed at home', 'is woven in Portugal and washes cold', 'is hand-glazed and wipes clean', 'comes from certified forests', 'takes a soft wax finish'][i % 5]}. Measures ${28 + (i % 7) * 6 + (i % 17 === 5 ? 6 : 0)} in wide, ${14 + (i % 4) * 4} in deep and ${18 + (i % 9) * 6} in high; ships ${i % 3 ? 'flat-packed with tools included' : 'fully assembled'} and is covered by a five-year structural warranty.`;

export function buildProducts(): Product[] {
  const r = rng(42);
  const products: Product[] = [];
  const used = new Set<string>();
  const push = (title: string, material: string, color: string, t: TypeSeed, price: number, i: number, hero?: HeroSeed, dupOf?: Product) => {
    const id = `p${String(i + 1).padStart(3, '0')}`;
    const handle = dupOf ? `${dupOf.handle}-1` : slug(title);
    const missingDesc = hero ? true : (i % 3 === 0 && i < 230);           // ~80 products without meta description
    const draft = !hero && i % 23 === 11;                                   // 10 drafts
    const altMissing = !hero && i % 2 === 0;                                // ~115 without alt text
    const noImages = !hero && i % 27 === 13;                                // 9 with no image
    const thinGallery = !hero && !noImages && i % 4 === 1;                  // ~58 with 1–2 images
    const emptyDescription = !hero && [40, 97, 171].includes(i);            // 3 with no description
    const shortDescription = !hero && [23, 58, 112, 150, 201].includes(i);  // 5 under 40 words
    const nearIdentical = !hero && !emptyDescription && !shortDescription && i % 3 === 1; // ~78 boilerplate
    const longTitle = !hero && [31, 77, 123, 199].includes(i);
    const collectionIds = [...t.collections];
    if (i % 9 === 0) collectionIds.push('new-arrivals');
    if (i % 11 === 5) collectionIds.push('sale');
    const variants = buildVariants(id, hero ? hero.variants : t.options, price, r);
    const description = hero ? hero.description : emptyDescription ? '' : shortDescription ? `${title}, ${material.toLowerCase()}. Ships flat-packed.` : nearIdentical || dupOf ? boilerplate(title, material, t.type) : i % 5 === 3 ? vague(title) : specific(title, material, t.type, i);
    products.push({
      id, handle, title, type: t.type, material, color,
      collectionIds: Array.from(new Set(collectionIds)), price, variants, description,
      seoTitle: hero ? `${title} | Northline Home` : longTitle ? `${title} – Solid ${material} ${t.type} Handmade in the USA | Northline Home` : (i % 13 === 4 ? `${t.type} | Northline Home` : `${title} | Northline Home`),
      seoDescription: missingDesc ? '' : `Shop the ${title}, a ${material.toLowerCase()} ${t.type.toLowerCase()} from Northline Home. Free shipping on orders over $99 in the US.`,
      imageAlt: altMissing || noImages ? '' : `${title} in ${material.toLowerCase()}, front view`,
      imageCount: hero ? 5 : noImages ? 0 : thinGallery ? 1 + (i % 2) : 3 + (i % 4),
      status: draft ? 'draft' : 'active', locale: 'en', updatedAt: daysAgo(Math.floor(r() * 120)),
      category: !hero && i % 4 === 1 ? '' : t.category,
      attributes: hero ? hero.attrs : { Material: material, Finish: 'Natural', Origin: i % 4 === 0 ? 'USA' : 'Imported' },
      gtin: hero ? hero.gtin : (i % 3 === 0 ? `08600034${String(60000 + i).padStart(5, '0')}` : undefined),
      inventory: variants.reduce((a, v) => a + v.available, 0),
      metafields: { 'specs.material': material, 'specs.dimensions': hero || i % 2 === 0 ? `${28 + (i % 7) * 6} × ${14 + (i % 4) * 4} × ${18 + (i % 9) * 6} in` : null, 'specs.care': hero || i % 3 === 0 ? 'Wipe with a damp cloth' : null, 'specs.origin': hero || i % 4 === 0 ? 'USA' : null, 'specs.warranty': i % 5 === 0 ? '5 years' : null, 'specs.assembly': hero ? 'Required' : null },
    });
  };
  heroes.forEach((h, i) => { const t = types.find((x) => x.type === h.type)!; const color = materials.find((m) => m[0] === h.material)![1]; used.add(h.title); push(h.title, h.material, color, t, h.price, i, h); });
  let i = heroes.length; let guard = 0;
  while (products.length < 234 && guard < 10000) {
    guard++;
    const p = prefixes[Math.floor(r() * prefixes.length)]; const [m, color] = materials[Math.floor(r() * materials.length)]; const t = types[Math.floor(r() * types.length)];
    const title = `${p} ${m} ${t.type}`; if (used.has(title)) continue; used.add(title);
    const price = Math.round(t.base * (0.85 + r() * 0.4) / 10) * 10;
    push(title, m, color, t, price, i++);
  }
  // 6 duplicated products under suffixed handles (the pattern Shopify creates when a product is duplicated)
  [12, 33, 54, 75, 96, 117].forEach((src) => { const o = products[src]; const t = types.find((x) => x.type === o.type)!; push(`${o.title} 1`, o.material, o.color, t, o.price, i++, undefined, o); });
  return products;
}

export function buildCollections(products: Product[]): Collection[] {
  const r = rng(7);
  return collectionSeeds.map(([title, description, color], i) => {
    const id = slug(title);
    const productIds = products.filter((p) => p.collectionIds.includes(id)).map((p) => p.id);
    return { id, handle: id, title, description, seoTitle: `${title} | Northline Home`, seoDescription: description.length > 80 ? `${title} from Northline Home. ${description.split('. ')[0]}.` : '', productIds, status: 'active', locale: 'en', updatedAt: daysAgo(Math.floor(r() * 90) + i), color, imageAlt: i % 2 === 0 ? '' : `${title} collection at Northline Home` };
  });
}

export const pagesFixture: InfoPage[] = [
  { id: 'pg-about', imageAlt: '', handle: 'about', title: 'About Northline Home', kind: 'info', body: 'Northline Home started in 2016 in a Brooklyn workshop. We design furniture that is built to be repaired, not replaced. Most wood pieces are made in Pennsylvania and North Carolina; textiles are woven in Portugal.', seoTitle: 'About | Northline Home', seoDescription: 'Northline Home designs furniture built to be repaired, not replaced. Workshops in Pennsylvania and North Carolina.', status: 'active', locale: 'en', updatedAt: daysAgo(200) },
  { id: 'pg-shipping', handle: 'shipping', title: 'Shipping', kind: 'policy', body: 'Free standard shipping on orders over $99 in the contiguous United States. Furniture ships by white-glove carrier in 7–14 business days. Canadian orders ship from our Toronto partner warehouse; duties are included at checkout.', seoTitle: 'Shipping policy | Northline Home', seoDescription: 'Free US shipping over $99. White-glove furniture delivery in 7–14 business days. Canada duties included.', status: 'active', locale: 'en', updatedAt: daysAgo(45) },
  { id: 'pg-returns', handle: 'returns', title: 'Returns and exchanges', kind: 'policy', body: 'Return any item within 30 days of delivery for a refund to the original payment method. Furniture returns carry a $99 pickup fee. Final-sale floor models cannot be returned.', seoTitle: 'Returns | Northline Home', seoDescription: '30-day returns. Furniture pickup fee $99. Floor models are final sale.', status: 'active', locale: 'en', updatedAt: daysAgo(45) },
  { id: 'pg-returns-1', handle: 'returns-1', title: 'Returns and exchanges', kind: 'policy', body: 'Return any item within 30 days of delivery for a refund to the original payment method. Furniture returns carry a $99 pickup fee. Final-sale floor models cannot be returned.', seoTitle: 'Returns | Northline Home', seoDescription: '', status: 'active', locale: 'en', updatedAt: daysAgo(400) },
  { id: 'pg-contact', imageAlt: 'Northline Home showroom in Brooklyn', handle: 'contact', title: 'Contact', kind: 'info', body: 'Email hello@northline.example or call (212) 555-0148, Monday to Friday 9am–6pm Eastern.', seoTitle: 'Contact | Northline Home', seoDescription: '', status: 'active', locale: 'en', updatedAt: daysAgo(300) },
  { id: 'pg-faq', handle: 'faq', title: 'Frequently asked questions', kind: 'info', body: 'Answers about lead times, assembly, wood finishes, fabric samples and trade pricing.', seoTitle: 'FAQ | Northline Home', seoDescription: 'Lead times, assembly, finishes, fabric samples and trade pricing.', status: 'active', locale: 'en', updatedAt: daysAgo(80) },
  { id: 'pg-care', imageAlt: 'Oiling a walnut table top with a soft cloth', handle: 'care-guide', title: 'Care guide', kind: 'info', body: 'Oiled wood: wipe with a damp cloth and re-oil once a year. Linen: machine wash cold, line dry. Velvet: vacuum with a soft brush; blot spills.', seoTitle: 'Care guide | Northline Home', seoDescription: '', status: 'active', locale: 'en', updatedAt: daysAgo(120) },
  { id: 'pg-trade', imageAlt: '', handle: 'trade', title: 'Trade program', kind: 'info', body: 'Interior designers and architects receive 15% off and dedicated support. Apply with a business license.', seoTitle: 'Trade program | Northline Home', seoDescription: 'Designers and architects: 15% off and dedicated support.', status: 'active', locale: 'en', updatedAt: daysAgo(150) },
];

const articleSeeds: [string, Article['topic'], Article['status'], number][] = [
  ['How to choose a dining table for a small apartment', 'product-guide', 'published', 180],
  ['Oak vs walnut: which wood is right for your home', 'comparison', 'published', 165],
  ['Caring for oiled wood furniture', 'product-care', 'published', 150],
  ['Our living room collection, explained', 'collection-guide', 'published', 140],
  ['What white-glove delivery includes', 'policy-explanation', 'published', 130],
  ['Linen sofa care: washing removable covers', 'product-care', 'published', 120],
  ['Sofa sizes compared: two-seat vs three-seat', 'comparison', 'published', 110],
  ['Lighting a reading corner', 'product-guide', 'published', 100],
  ['Choosing a rug size for your living room', 'product-guide', 'published', 92],
  ['Our returns policy in plain language', 'policy-explanation', 'published', 85],
  ['Bedroom collection buying guide', 'collection-guide', 'published', 78],
  ['How to anchor a bookshelf', 'product-care', 'published', 70],
  ['Performance velvet vs cotton velvet', 'comparison', 'published', 63],
  ['Setting up a home office in a studio', 'product-guide', 'published', 56],
  ['Textiles collection: fibers and finishes', 'collection-guide', 'published', 49],
  ['Lamp bulb guide: E26, lumens and dimmers', 'product-guide', 'published', 42],
  ['Caring for wool throws', 'product-care', 'published', 35],
  ['Trade program: how it works', 'policy-explanation', 'published', 28],
  ['Coffee table heights compared', 'comparison', 'published', 21],
  ['Storage collection: shelving for every room', 'collection-guide', 'published', 14],
  ['Teak outdoor furniture through the winter', 'product-care', 'draft', 5],
  ['Nightstand buying guide', 'product-guide', 'awaiting-approval', 3],
  ['Mirror placement for small rooms', 'product-guide', 'scheduled', 0],
  ['Dining chairs vs benches', 'comparison', 'planned', 0],
];

export function buildArticles(): Article[] {
  return articleSeeds.map(([title, topic, status, age], i) => {
    const id = `a${String(i + 1).padStart(2, '0')}`;
    const outline = [`Why ${title.toLowerCase().split(':')[0]} matters`, 'What to measure first', 'Materials and finishes we use', 'How Northline products fit', 'Care and warranty'];
    const body = status === 'planned' ? '' : `${title}. ${outline.map((o) => `${o}: practical guidance drawn from our product specifications and policies.`).join(' ')}`;
    return { id, handle: slug(title), title, topic, status, publishedAt: status === 'published' ? daysAgo(age) : undefined, scheduledFor: status === 'scheduled' ? daysAgo(-7) : undefined, outline, body, imageAlt: i % 2 === 0 ? '' : title, seoTitle: `${title} | Northline Home`, seoDescription: i % 4 === 1 ? '' : `${title}. Practical guidance from Northline Home.`, locale: 'en', updatedAt: daysAgo(age + 1), sources: ['Product specifications', 'Shipping policy page', 'Care guide page'], approvalId: status === 'awaiting-approval' ? 'ap-article-a22' : undefined, wordCount: status === 'planned' ? 0 : 640 + (i * 37) % 400 };
  });
}

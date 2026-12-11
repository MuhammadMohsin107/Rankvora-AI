import { findField } from './fields.js';
import { findSchemaType } from './library.js';
import type { SchemaContextKind, SchemaTemplate, SchemaTypeName, ValueSource } from './types.js';

/**
 * ─── The schema templates as the storefront reads them ───────────────
 *
 * The theme app extension (extensions/rankvora-schema) prints JSON-LD with Liquid. Liquid has no
 * recursion and no access to the Admin API, so the merchant's templates are compiled here into a
 * flat shape that its snippets can walk, and everything Liquid cannot do is found NOW and reported,
 * rather than showing up as a property missing from a live page.
 *
 * Node keys are short because the whole configuration is one metafield:
 *   k  property name            s  storefront field          v  fixed value
 *   m  metafield {on,ns,key}    o  nested type name          p  nested properties
 *   a  list items               b  built-in breadcrumb trail
 */

export interface CompiledNode {
  k?: string;
  s?: string;
  v?: string | number | boolean;
  m?: { on: SchemaContextKind; ns: string; key: string };
  o?: string;
  p?: CompiledNode[];
  a?: CompiledNode[];
  b?: true;
}

export interface CompiledTemplate {
  type: SchemaTypeName;
  context: SchemaContextKind;
  props: CompiledNode[];
}

export interface TemplateReport {
  type: SchemaTypeName;
  context: SchemaContextKind;
  /** Dotted names of the properties the storefront will be asked to print. */
  publishes: string[];
  /** Mapped properties the storefront cannot print, and why. */
  cannot: Array<{ property: string; reason: string }>;
  /** Properties Google requires for a rich result that nothing is mapped to. */
  missingRequired: string[];
  /** Where the storefront's value differs from the preview's. */
  notes: string[];
  /** False when no property can be printed, so the type is left out entirely. */
  willOutput: boolean;
}

/** Nested objects deeper than this cannot be printed: Liquid snippets do not recurse. */
export const MAX_OBJECT_DEPTH = 2;

/** Shopify fields the theme has no equivalent for. */
export const UNSUPPORTED_ON_STOREFRONT: Record<string, string> = {
  'product.updated_at': 'The theme cannot read when a product was last updated.',
  'page.updated_at': 'The theme cannot read when a page was last updated.',
};

/** Storefront field names the snippets handle. `offer.currency` is shop.currency inside an offer. */
export const STOREFRONT_FIELDS = [
  'shop.name', 'shop.url', 'shop.domain', 'shop.email', 'shop.currency', 'shop.country', 'offer.currency',
  'product.title', 'product.description', 'product.url', 'product.handle', 'product.vendor', 'product.type',
  'product.tags', 'product.featured_image', 'product.images', 'product.seo_title', 'product.seo_description',
  'product.published_at',
  'variant.sku', 'variant.barcode', 'variant.price', 'variant.availability',
  'collection.title', 'collection.description', 'collection.url',
  'page.title', 'page.description', 'page.url', 'page.published_at',
  'article.title', 'article.description', 'article.url', 'article.image', 'article.published_at', 'article.updated_at',
];

const MONEY_TYPES = new Set(['Offer', 'AggregateOffer', 'MonetaryAmount']);

const FIELD_NOTES: Array<[RegExp, string]> = [
  [/^variant\./, 'Variant values come from the variant shown on the page (the first one in stock), where the preview shows the first variant.'],
  [/^product\.seo_title$/, 'SEO title is printed as the page title the theme uses, which falls back to the product title.'],
  [/^product\.seo_description$/, 'SEO description is printed as the page description the theme uses.'],
  [/^shop\.email$/, 'Store contact email is printed as the store’s sender email, the one the theme can read.'],
  [/^offer\.currency$/, 'Currency follows what the visitor is shown, so it matches the price on the page.'],
];

const METAFIELD_NOTE = 'Metafields are printed from the live record, although the preview cannot show their values. Reference, rating, money, measurement, rich text and JSON metafields are not printed.';

interface Compiling {
  context: SchemaContextKind;
  publishes: string[];
  cannot: TemplateReport['cannot'];
  notes: Set<string>;
}

function compileSource(source: ValueSource, name: string, path: string, parentType: string, depth: number, state: Compiling): CompiledNode | null {
  const refuse = (reason: string) => {
    state.cannot.push({ property: path, reason });
    return null;
  };

  switch (source.kind) {
    case 'none':
      return null;

    case 'static':
      if (typeof source.value === 'string' && source.value.trim() === '') return refuse('The fixed value is blank.');
      state.publishes.push(path);
      return { k: name, v: source.value };

    case 'shopify': {
      const field = findField(source.path);
      if (!field) return refuse(`“${source.path}” is not a field Rankvora AI knows.`);
      if (!field.contexts.includes(state.context)) return refuse(`${field.label} does not exist on a ${state.context} page.`);
      const unsupported = UNSUPPORTED_ON_STOREFRONT[source.path];
      if (unsupported) return refuse(unsupported);
      const storefrontField = source.path === 'shop.currency' && MONEY_TYPES.has(parentType) ? 'offer.currency' : source.path;
      for (const [pattern, note] of FIELD_NOTES) if (pattern.test(storefrontField)) state.notes.add(note);
      state.publishes.push(path);
      return { k: name, s: storefrontField };
    }

    case 'metafield':
      state.notes.add(METAFIELD_NOTE);
      state.publishes.push(path);
      return { k: name, m: { on: state.context, ns: source.namespace, key: source.key } };

    case 'object': {
      if (depth >= MAX_OBJECT_DEPTH) return refuse('This is nested deeper than the theme code can print.');
      const children = Object.entries(source.properties)
        .map(([childName, child]) => compileSource(child, childName, `${path}.${childName}`, source.type, depth + 1, state))
        .filter((node): node is CompiledNode => node !== null);
      return children.length > 0 ? { k: name, o: source.type, p: children } : null;
    }

    case 'array': {
      // Lists are printed only directly on the type itself, not inside a nested object.
      if (depth > 0) return refuse('A list inside a nested object cannot be printed by the theme code.');
      const items: CompiledNode[] = [];
      source.items.forEach((item, index) => {
        if (item.kind === 'array') {
          refuse('A list inside a list cannot be printed by the theme code.');
          return;
        }
        const node = compileSource(item, '', `${path}[${index}]`, parentType, depth, state);
        if (node) {
          delete node.k;
          items.push(node);
        }
      });
      return items.length > 0 ? { k: name, a: items } : null;
    }

    default:
      return null;
  }
}

/** Required properties of a type, and of the nested objects it has, that nothing prints. */
function missingRequired(type: SchemaTypeName, nodes: CompiledNode[], prefix = ''): string[] {
  const definition = findSchemaType(type);
  if (!definition) return [];
  const missing = definition.properties
    .filter((property) => property.requirement === 'required' && !nodes.some((node) => node.k === property.name))
    .map((property) => `${prefix}${property.name}`);
  for (const node of nodes) {
    if (node.o && node.p) missing.push(...missingRequired(node.o, node.p, `${prefix}${node.k}.`));
  }
  return missing;
}

export function compileStorefrontSchema(templates: SchemaTemplate[]): { templates: CompiledTemplate[]; report: TemplateReport[] } {
  const compiled: CompiledTemplate[] = [];
  const report: TemplateReport[] = [];
  // A stable order, so an unchanged configuration compiles to the same text.
  const ordered = [...templates]
    .filter((template) => template.enabled)
    .sort((a, b) => `${a.context}:${a.type}`.localeCompare(`${b.context}:${b.type}`));

  for (const template of ordered) {
    const state: Compiling = { context: template.context, publishes: [], cannot: [], notes: new Set() };
    // The library's order of properties, then any others, so the output does not depend on how the
    // stored object happens to be keyed.
    const known = findSchemaType(template.type)?.properties.map((property) => property.name) ?? [];
    const names = [
      ...known.filter((name) => name in template.properties),
      ...Object.keys(template.properties).filter((name) => !known.includes(name)).sort(),
    ];
    const props = names
      .map((name) => compileSource(template.properties[name] as ValueSource, name, name, template.type, 0, state))
      .filter((node): node is CompiledNode => node !== null);

    // A trail needs one entry per step, which a field mapping cannot express, so the theme code
    // builds it from the page being viewed.
    if (template.type === 'BreadcrumbList' && !props.some((node) => node.k === 'itemListElement')) {
      props.push({ k: 'itemListElement', b: true });
      state.publishes.push('itemListElement');
      state.notes.add('The trail is built from the page being viewed: your store, then its collection or blog, then the page.');
    }

    if (props.length > 0) compiled.push({ type: template.type, context: template.context, props });
    report.push({
      type: template.type,
      context: template.context,
      publishes: state.publishes,
      cannot: state.cannot,
      missingRequired: missingRequired(template.type, props),
      notes: [...state.notes],
      willOutput: props.length > 0,
    });
  }

  return { templates: compiled, report };
}

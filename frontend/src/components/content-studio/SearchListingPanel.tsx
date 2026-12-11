import type { Capabilities } from '../../data/contentStudio.repository';
import { FIELD_LENGTHS, valueProblem, type LengthBounds } from '../../data/fixBounds';
import Panel from '../dashboard/Panel';
import { TextAreaField, TextField } from '../polaris/fields';
import SerpPreview from '../ui/SerpPreview';
import { hintClass, type DraftForm } from './studio';

const count = (value: string) => value.replace(/\s+/g, ' ').trim().length;

/** The title and description search results show, held to the same lengths an applied fix is. */
export default function SearchListingPanel({
  form,
  capabilities,
  locked,
  onChange,
}: {
  form: DraftForm;
  capabilities: Capabilities | null;
  locked: boolean;
  onChange: (changes: Partial<DraftForm>) => void;
}) {
  const bounds = {
    title: capabilities?.seo.title ?? FIELD_LENGTHS['title-tags']!,
    description: capabilities?.seo.description ?? FIELD_LENGTHS['meta-descriptions']!,
  };
  const problemWith = (value: string, rule: LengthBounds) => (!locked && value.trim() ? valueProblem(value, '', rule) ?? undefined : undefined);
  const range = (value: string, rule: LengthBounds) => `${count(value)} characters. Use ${rule.minLength}–${rule.maxLength}, or leave empty.`;
  const suffix = capabilities?.seo.suffixLength ?? 0;

  return (
    <Panel title="Search listing" subtitle="How it can read in Google. Empty keeps Shopify’s default.">
      <div className="flex flex-col gap-2.5 px-4 pb-3.5 pt-3">
        <TextField
          label="SEO title"
          value={form.seoTitle}
          onChange={(value) => onChange({ seoTitle: value.slice(0, capabilities?.limits.seoTitle ?? 200) })}
          details={range(form.seoTitle, bounds.title)}
          error={problemWith(form.seoTitle, bounds.title)}
          disabled={locked}
        />
        {suffix > 0 && <p className={hintClass}>Your theme adds {suffix} characters after every title, so the title has less room.</p>}
        <TextAreaField
          label="SEO description"
          rows={3}
          value={form.seoDescription}
          onChange={(value) => onChange({ seoDescription: value.slice(0, capabilities?.limits.seoDescription ?? 500) })}
          details={range(form.seoDescription, bounds.description)}
          error={problemWith(form.seoDescription, bounds.description)}
          disabled={locked}
        />
        <SerpPreview title={form.seoTitle || form.title || undefined} description={form.seoDescription || undefined} />
      </div>
    </Panel>
  );
}

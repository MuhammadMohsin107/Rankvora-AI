import { useState } from 'react';
import Panel from '../dashboard/Panel';
import Badge, { type BadgeTone } from '../polaris/Badge';
import Banner from '../polaris/Banner';
import Button from '../polaris/Button';
import { useLoad } from '../reports/useLoad';
import {
  fetchAgentFileStatus,
  fetchAgentTemplates,
  type AgentFileState,
  type AgentTemplate,
  type AgentTemplateSet,
  type LiveAgentFile,
} from '../../data/publishing.repository';
import { ActionError, code, CopyButton, downloadText, LoadFailed, Loading, messageOf, Steps, when } from './shared';

const STATES: Record<AgentFileState, { label: string; tone: BadgeTone }> = {
  'shopify-default': { label: 'Shopify’s default', tone: 'info' },
  generated: { label: 'Your template', tone: 'success' },
  customised: { label: 'Customised', tone: 'neutral' },
  missing: { label: 'Missing', tone: 'critical' },
  password: { label: 'Password protected', tone: 'warning' },
  html: { label: 'Not a text file', tone: 'critical' },
  unreadable: { label: 'Not readable', tone: 'warning' },
};

/** What each file name controls, in Shopify's order of precedence. */
const CONTROLS: Record<string, string> = {
  'llms.txt.liquid': 'Replaces /llms.txt only.',
  'llms-full.txt.liquid': 'Replaces /llms-full.txt only.',
  'agents.md.liquid':
    'Replaces /agents.md, and also /llms.txt and /llms-full.txt where they have no template of their own. It removes Shopify’s own guidance for agents, which Shopify keeps up to date, so add it only if you need to change what /agents.md says.',
};

function FileRow({ file }: { file: LiveAgentFile }) {
  return (
    <li className="space-y-1 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <a href={file.url} target="_blank" rel="noreferrer noopener" className="font-mono text-[12px] font-semibold text-brand-700 hover:underline">
          {file.path}
        </a>
        <Badge tone={STATES[file.state].tone}>{STATES[file.state].label}</Badge>
        {file.upToDate === false && <Badge tone="warning">Differs from template</Badge>}
        {file.bytes !== null && <span className="text-[11px] tabular-nums text-surface-500">{file.bytes.toLocaleString()} bytes</span>}
      </div>
      <p className="text-[11.5px] leading-[1.5] text-surface-600">
        {file.detail}
        {file.upToDate === false && ' It differs from the template as built now: your store has changed since it was pasted, or the file was edited in the theme.'}
        {file.upToDate === true && ' It matches your catalogue as it is now.'}
      </p>
    </li>
  );
}

function TemplateCard({ template }: { template: AgentTemplate }) {
  return (
    <div className="rounded-lg border border-surface-200">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-surface-200 px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="font-mono text-[12px] font-semibold text-surface-900">templates/{template.filename}</p>
          <p className="mt-0.5 text-[11px] leading-[1.45] text-surface-500">
            {CONTROLS[template.filename]} {template.bytes.toLocaleString()} bytes.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <CopyButton value={template.content} label={template.filename} />
          <Button variant="secondary" onClick={() => downloadText(template.filename, template.content)}>
            Download
          </Button>
        </div>
      </div>
      <textarea
        readOnly
        value={template.content}
        rows={8}
        spellCheck={false}
        aria-label={`${template.filename} contents`}
        className="w-full resize-y border-0 bg-surface-50/50 p-3 font-mono text-[11px] leading-[1.5] text-surface-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
      />
      <div className="space-y-1 border-t border-surface-200 px-3 py-2 text-[11px] leading-[1.45]">
        <p className="text-surface-600">
          <span className="font-semibold text-surface-800">Contains:</span> {template.includes.join(' · ')}
        </p>
        {template.omitted.map((reason) => (
          <p key={reason} className="text-warning-700">
            <span className="font-semibold">Note:</span> {reason}
          </p>
        ))}
      </div>
    </div>
  );
}

function InstallSteps({ shopDomain }: { shopDomain: string | null }) {
  return (
    <Panel
      title="Install a template"
      subtitle="Rankvora AI does not edit your theme, so this part is done by you."
      actions={
        shopDomain && (
          <Button variant="secondary" href={`https://${shopDomain}/admin/themes`} newTab>
            Open themes
          </Button>
        )
      }
    >
      <div className="space-y-2 px-4 pb-4 pt-3">
        <Steps>
          <li>In Shopify admin, open Online Store → Themes.</li>
          <li>On your published theme, press ··· and choose Edit code.</li>
          <li>Right-click the Templates folder, choose New file, and name it exactly as shown above, for example <code className={code}>llms.txt.liquid</code>. It must not be a JSON template.</li>
          <li>Paste the contents, replacing anything there, and press Save.</li>
          <li>Come back and press Check again. Shopify can take a few minutes to serve the new file.</li>
        </Steps>
        <p className="text-[11.5px] leading-[1.5] text-surface-500">
          The product and collection lists are written into the template, so paste a new copy after your catalogue changes, and again
          after you publish a different theme. To go back to Shopify&rsquo;s default, delete the file.
        </p>
      </div>
    </Panel>
  );
}

export default function AgentFilesPanel() {
  const status = useLoad('agent-files', fetchAgentFileStatus);
  const [set, setSet] = useState<AgentTemplateSet | null>(null);
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const build = async () => {
    setBuilding(true);
    setError(null);
    try {
      setSet(await fetchAgentTemplates());
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBuilding(false);
    }
  };

  const recheck = () => {
    setSet((current) => (current ? { ...current, files: [] } : current));
    status.reload();
  };

  if (status.error) return <LoadFailed heading="Your storefront files could not be checked" error={status.error} onRetry={status.reload} />;
  if (!status.data) return <Loading label="Requesting your storefront files…" />;

  // The comparison with today's catalogue is only known once the templates have been built.
  const files = set && set.files.length > 0 ? set.files : status.data.files;
  const shopDomain = set?.shopDomain ?? status.data.shopDomain;

  return (
    <div className="space-y-3">
      <Panel
        title="What your storefront serves now"
        subtitle={`Shopify serves these three files for every store. Checked ${when(status.data.checkedAt)}.`}
        actions={
          <Button variant="secondary" loading={status.loading} onClick={recheck}>
            Check again
          </Button>
        }
      >
        <ul className="divide-y divide-surface-200/60 px-4 pb-2 pt-1">
          {files.map((file) => (
            <FileRow key={file.path} file={file} />
          ))}
        </ul>
      </Panel>

      <Panel title="Your own versions" subtitle="Templates built from your catalogue as it is now, ready to paste into your theme.">
        <div className="space-y-3 px-4 pb-4 pt-3">
          <div>
            <Button loading={building} disabled={building} onClick={() => void build()}>
              {set ? 'Build again' : 'Build templates'}
            </Button>
          </div>
          <ActionError message={error} />
          {set && (
            <>
              <p className="text-[11.5px] text-surface-500">
                Built from {set.source.products.toLocaleString()} products{set.source.productsTruncated && ' (your catalogue has more)'},{' '}
                {set.source.collections.toLocaleString()} collections, {set.source.pages.toLocaleString()} pages and{' '}
                {set.source.policies.toLocaleString()} policies, read {when(set.capturedAt)}.
              </p>
              {set.warnings.length > 0 && (
                <div><Banner tone="warning" heading="Some of your store could not be read">{set.warnings.join(' ')}</Banner></div>
              )}
              {set.templates.map((template) => (
                <TemplateCard key={template.filename} template={template} />
              ))}
            </>
          )}
        </div>
      </Panel>

      <InstallSteps shopDomain={shopDomain} />
    </div>
  );
}

import { ExternalLink } from 'lucide-react';
import Badge from '../polaris/Badge';
import Button from '../polaris/Button';
import Panel from '../dashboard/Panel';
import { formatDateTime } from '../dashboard/format';
import { Loading, LoadFailed, Steps, code } from '../publishing/shared';
import { useLoad } from '../reports/useLoad';
import { fetchThemeHelp, type Measured, type ThemeHelp } from '../../data/speedHelp.repository';
import { ApiError } from '../../lib/api';

/**
 * Which apps and theme files are the heaviest, and how to remove or shrink each. Read live from the
 * published theme and from the latest PageSpeed run; the app edits nothing.
 */

const size = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`);
const plain = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

const KIND = { js: 'JavaScript', css: 'CSS', font: 'Font' } as const;
const SOURCE = { app: 'App', theme: 'Theme', shopify: 'Shopify', store: 'Your store', 'third-party': 'Outside service' } as const;

const link = 'inline-flex items-center gap-1 text-[12px] font-medium text-brand-700 hover:underline';

function External({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={link}>
      {children}
      <ExternalLink size={12} aria-hidden="true" />
    </a>
  );
}

export default function ThemeLoadHelp({ area }: { area: 'app-bloat' | 'theme-weight' }) {
  const { data, error, loading, reload } = useLoad('theme-help', fetchThemeHelp);
  const title = area === 'app-bloat' ? 'The heaviest apps and scripts' : 'The heaviest theme files';

  if (loading && !data) return <Loading label="Reading your published theme…" />;
  if (error || !data) {
    if (error instanceof ApiError && error.code === 'SHOPIFY_NOT_CONNECTED') {
      return (
        <Panel title={title} subtitle="Connect your Shopify store to see them." actions={<Button variant="secondary" to="/integrations">Open Integrations</Button>}>
          <div className="h-3.5" />
        </Panel>
      );
    }
    return <LoadFailed heading="The theme could not be read" error={error ?? new Error('Please try again.')} onRetry={reload} />;
  }
  return area === 'app-bloat' ? <Apps help={data} /> : <Files help={data} />;
}

function Apps({ help }: { help: ThemeHelp }) {
  const { appEmbeds, layoutScripts, measured } = help;
  const embeds = [...(appEmbeds ?? [])].sort((a, b) => Number(a.disabled) - Number(b.disabled));
  const bytesFor = (app: string) => (measured.state === 'measured'
    ? measured.owners.find((entry) => entry.source === 'app' && plain(entry.owner) === plain(app))?.bytes
    : undefined);

  return (
    <Panel title="The heaviest apps and scripts" subtitle={`From your published theme${help.theme.name ? `, ${help.theme.name}` : ''}. Nothing is changed for you.`}>
      <div className="space-y-4 px-4 pb-4 pt-3">
        <section>
          <h3 className="text-[12px] font-semibold text-surface-900">App embeds</h3>
          {appEmbeds === null ? (
            <p className="mt-1 text-[12px] text-surface-600">The theme’s settings file could not be read, so its app embeds are unknown.</p>
          ) : embeds.length === 0 ? (
            <p className="mt-1 text-[12px] text-surface-600">The published theme has no app embeds.</p>
          ) : (
            <>
              <ul className="mt-1 divide-y divide-surface-200/60">
                {embeds.map((embed) => {
                  const bytes = bytesFor(embed.app);
                  return (
                    <li key={`${embed.app}:${embed.block}`} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-[12px]">
                      <span className="min-w-0 text-surface-900">{embed.app}{embed.block ? <span className="text-surface-500"> · {embed.block}</span> : null}</span>
                      <span className="flex items-center gap-2">
                        {bytes !== undefined && <span className="tabular-nums text-surface-600">{size(bytes)} measured</span>}
                        <Badge tone={embed.disabled ? 'neutral' : 'attention'}>{embed.disabled ? 'Off' : 'On'}</Badge>
                      </span>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-2 rounded-lg border border-surface-200 px-3 py-2.5">
                <Steps>
                  <li>Open <External href={help.theme.appEmbedsUrl}>App embeds in the theme editor</External>.</li>
                  <li>Switch off any app whose feature you do not use, then select Save.</li>
                  <li>Check your store still works. If you no longer want the app at all, uninstall it from your Shopify admin’s apps settings so it is not billed.</li>
                </Steps>
              </div>
            </>
          )}
        </section>

        <section>
          <h3 className="text-[12px] font-semibold text-surface-900">Scripts written into layout/theme.liquid</h3>
          {layoutScripts === null ? (
            <p className="mt-1 text-[12px] text-surface-600">The layout file could not be read.</p>
          ) : layoutScripts.length === 0 ? (
            <p className="mt-1 text-[12px] text-surface-600">No outside scripts are written into the layout.</p>
          ) : (
            <>
              <ul className="mt-1 divide-y divide-surface-200/60">
                {layoutScripts.map((script) => (
                  <li key={script.src} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-[12px]">
                    <span className="min-w-0 break-all text-surface-900">{script.src}</span>
                    <span className="tabular-nums text-surface-600">{script.bytes === null ? 'size not read' : size(script.bytes)}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-2 rounded-lg border border-surface-200 px-3 py-2.5">
                <Steps>
                  <li>Duplicate your theme first (<External href={help.theme.themesUrl}>Themes</External>), so you can go back.</li>
                  <li>Open <External href={help.theme.layoutUrl}>layout/theme.liquid</External> and find the line with the script’s address.</li>
                  <li>Remove it only if you no longer use that service, then save and check your store.</li>
                </Steps>
              </div>
            </>
          )}
        </section>

        <Measurement measured={measured} only={['app', 'third-party']} heading="What apps and outside services downloaded" />
      </div>
    </Panel>
  );
}

function Files({ help }: { help: ThemeHelp }) {
  const { totals } = help;
  return (
    <Panel
      title="The heaviest theme files"
      subtitle={`${help.theme.name ? `${help.theme.name}: ` : ''}JavaScript ${size(totals.js)}, CSS ${size(totals.css)}, fonts ${size(totals.font)} across ${totals.files.toLocaleString()} files, as stored. Browsers receive them compressed.`}
    >
      <div className="space-y-4 px-4 pb-4 pt-3">
        {help.heaviest.length === 0 ? (
          <p className="text-[12px] text-surface-600">The theme has no JavaScript, CSS or font files.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="border-b border-surface-200 text-[11px] text-surface-500">
                  <th className="py-1.5 pr-2 font-medium">File</th>
                  <th className="px-2 py-1.5 font-medium">Kind</th>
                  <th className="px-2 py-1.5 text-right font-medium">Size</th>
                  <th className="py-1.5 pl-2"><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody>
                {help.heaviest.map((file) => (
                  <tr key={file.filename} className="border-b border-surface-200/60 last:border-0">
                    <td className="break-all py-1.5 pr-2 text-surface-900">{file.filename}</td>
                    <td className="px-2 py-1.5 text-surface-600">{KIND[file.kind]}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 tabular-nums">
                      <span className="flex items-center justify-end gap-1.5">
                        {file.heavy && <Badge tone="attention">Heavy</Badge>}
                        {size(file.bytes)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap py-1.5 pl-2 text-right"><External href={file.editUrl}>Open code</External></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {help.assetsTruncated && <p className="text-[11.5px] text-surface-500">The theme has more files than were listed, so there may be others.</p>}
        <div className="rounded-lg border border-surface-200 px-3 py-2.5">
          <p className="mb-1 text-[12px] font-semibold text-surface-900">To make the theme lighter</p>
          <Steps>
            <li>Duplicate your theme first (<External href={help.theme.themesUrl}>Themes</External>) and make changes on the copy.</li>
            <li>Before deleting a file, search the theme’s code for its name. Delete it only if nothing refers to it.</li>
            <li>Replace large hand-added libraries and fonts with smaller ones: load only the font weights and characters you use.</li>
            <li>Load images below the first screen with <code className={code}>loading="lazy"</code>.</li>
            <li>For files that belong to a bought theme, ask its developer before editing; a theme update can overwrite your changes.</li>
          </Steps>
        </div>
        <Measurement measured={help.measured} heading="What your storefront actually downloaded" />
      </div>
    </Panel>
  );
}

function Measurement({ measured, only, heading }: { measured: Measured; only?: string[]; heading: string }) {
  if (measured.state !== 'measured') {
    return (
      <section>
        <h3 className="text-[12px] font-semibold text-surface-900">{heading}</h3>
        <p className="mt-1 text-[12px] text-surface-600">
          {measured.state === 'not-measured'
            ? 'Your storefront has not been measured yet. Run PageSpeed on the Integrations page, then come back.'
            : 'The stored PageSpeed result has no list of files. Run PageSpeed again on the Integrations page.'}
        </p>
        <div className="mt-2"><Button variant="secondary" to="/integrations">Open Integrations</Button></div>
      </section>
    );
  }
  const resources = measured.resources.filter((resource) => !only || only.includes(resource.source)).slice(0, 10);
  return (
    <section>
      <h3 className="text-[12px] font-semibold text-surface-900">{heading}</h3>
      <p className="mt-0.5 text-[11.5px] text-surface-500">
        Heaviest files in the {measured.strategy} PageSpeed run of {formatDateTime(measured.measuredAt)}, as transferred.
      </p>
      {resources.length === 0 ? (
        <p className="mt-1 text-[12px] text-surface-600">None among the largest files it downloaded.</p>
      ) : (
        <ul className="mt-1 divide-y divide-surface-200/60">
          {resources.map((resource) => (
            <li key={resource.url} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-[12px]">
              <span className="min-w-0 flex-1 truncate text-surface-900" title={resource.url}>{resource.name}</span>
              <span className="text-surface-500">{resource.owner ?? SOURCE[resource.source]}</span>
              <span className="w-16 text-right tabular-nums text-surface-700">{size(resource.bytes)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

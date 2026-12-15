import { Route, Navigate } from 'react-router-dom';
import { Dashboard } from './sections/Dashboard';
import { Seo } from './sections/Seo';
import { Studio } from './sections/Studio';
import { Keywords } from './sections/Keywords';
import { ContentOpt } from './sections/ContentOpt';
import { Speed } from './sections/Speed';
import { AiDiscovery, PromptDetail } from './sections/AiDiscovery';
import { Integrations } from './sections/Integrations';
import { Billing } from './sections/Billing';
import { Support } from './sections/Support';
import { Onboarding } from './sections/Onboarding';
import { AuditStore } from './sections/AuditStore';
import { AreaDetail } from './sections/shared';
import { ScoreExplanation } from './home/ScoreExplanation';
import { ScanDetail } from './home/ScanDetail';
import { IssueDetail } from './audits/IssueDetail';
import { UrlDetail } from './audits/UrlDetail';
import { ProductDetail, CollectionDetail, PageDetail, ArticleDetail } from './catalog/ResourceEditor';
import { Approvals, ApprovalDetail } from './automation/Approvals';
import { History, BatchDetail } from './automation/History';

/** Ten top-level sections; sub-areas are tabs on /section/:tab. Detail pages sit under the section they belong to. */
export function routeElements() {
  return [
    <Route key="audit-store" path="/audit-store" element={<AuditStore />} />,
    <Route key="onboarding" path="/onboarding/:tab?" element={<Onboarding />} />,
    <Route key="dashboard" path="/dashboard" element={<Dashboard />} />,
    <Route key="scores" path="/dashboard/scores" element={<ScoreExplanation />} />,
    <Route key="audit" path="/dashboard/audits/:scanId" element={<ScanDetail />} />,
    <Route key="seo-url" path="/seo/url/*" element={<UrlDetail />} />,
    <Route key="seo" path="/seo/:tab?" element={<Seo />} />,
    <Route key="keywords" path="/keywords/:tab?" element={<Keywords />} />,
    <Route key="studio" path="/studio/:tab?" element={<Studio />} />,
    <Route key="content-approvals" path="/content/approvals" element={<Approvals />} />,
    <Route key="content-approval" path="/content/approvals/:id" element={<ApprovalDetail />} />,
    <Route key="content-history" path="/content/history" element={<History />} />,
    <Route key="content-batch" path="/content/history/:id" element={<BatchDetail />} />,
    <Route key="content-product" path="/content/products/:id" element={<ProductDetail />} />,
    <Route key="content-collection" path="/content/collections/:id" element={<CollectionDetail />} />,
    <Route key="content-page" path="/content/pages/:id" element={<PageDetail />} />,
    <Route key="content-article" path="/content/articles/:id" element={<ArticleDetail />} />,
    <Route key="studio-article" path="/studio/articles/:id" element={<ArticleDetail />} />,
    <Route key="content" path="/content/:tab?" element={<ContentOpt />} />,
    <Route key="speed" path="/speed/:tab?" element={<Speed />} />,
    <Route key="ai-prompt" path="/ai/prompts/:id" element={<PromptDetail />} />,
    <Route key="ai" path="/ai/:tab?" element={<AiDiscovery />} />,
    <Route key="integrations" path="/integrations/:tab?" element={<Integrations />} />,
    <Route key="billing" path="/billing" element={<Billing />} />,
    <Route key="support" path="/support" element={<Support />} />,
    <Route key="issue" path="/issue/:issueId" element={<IssueDetail />} />,
    <Route key="area" path="/area/:areaId" element={<AreaDetail />} />,
    <Route key="fallback" path="*" element={<Navigate to="/dashboard" replace />} />,
  ];
}

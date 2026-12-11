import { Sparkles } from 'lucide-react';
import PillarDashboard from '../../components/pillars/PillarDashboard';
import AiReferralsPanel from '../../components/ai-discovery/AiReferralsPanel';
import IndexCoverageLink from '../../components/ai-discovery/IndexCoverageLink';
import BotTestPanel from '../../components/ai-discovery/BotTestPanel';
import PromptTrendPanel from '../../components/ai-discovery/PromptTrendPanel';
import ProductReadinessLink from '../../components/ai-discovery/ProductReadinessLink';
import AiDiscoverySetupPanel from '../../components/ai-discovery/AiDiscoverySetupPanel';
import AiVisibilityLink from '../../components/ai-discovery/AiVisibilityLink';

/**
 * /ai-discovery — the AI Discovery pillar dashboard.
 *
 * Layout comes from components/pillars/PillarDashboard, shared by all five pillars; this file is
 * AI Discovery's name and mark, and the panels only it has. All numbers come from the audit the shared
 * component fetches.
 */

export default function AiDiscoveryDashboard() {
  return (
    <PillarDashboard
      pillar="ai-discovery"
      title="AI Discovery"
      icon={Sparkles}
      /**
       * Live reads that do not come from the audit: did AI send anyone (outcome) → are assistants
       * naming us (trend) → the pages where the work is done → the diagnostic for when something is
       * wrong → what the merchant supplies.
       *
       * They render in the audit-empty state too, because none of them depends on an audit.
       */
      extraPanels={
        <div className="space-y-3">
          <AiReferralsPanel />
          <PromptTrendPanel />
          {/* The three ways on to a page of its own: one row, equal in height. */}
          <div className="grid grid-cols-1 gap-3 @3xl:grid-cols-3">
            <ProductReadinessLink />
            <IndexCoverageLink />
            <AiVisibilityLink />
          </div>
          <BotTestPanel />
          {/* What the merchant supplies: the tracked questions, the IndexNow key, the agent files. */}
          <AiDiscoverySetupPanel />
        </div>
      }
    />
  );
}

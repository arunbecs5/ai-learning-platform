import { Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { ALL_NAV_ITEMS } from './lib/nav';
import { AgentBuilderPage } from './pages/AgentBuilder';
import { AgentEvaluationPage } from './pages/AgentEvaluation';
import { AgentExecutionsPage } from './pages/AgentExecutions';
import { AgentsPage } from './pages/Agents';
import { AgentWorkflowsPage } from './pages/AgentWorkflows';
import { AskAgentPage } from './pages/AskAgent';
import { HrmsDataPage } from './pages/HrmsData';
import { ChunkExplorerPage } from './pages/ChunkExplorer';
import { CostAnalyticsPage } from './pages/CostAnalytics';
import { DashboardPage } from './pages/Dashboard';
import { DocumentsPage } from './pages/Documents';
import { EmbeddingExplorerPage } from './pages/EmbeddingExplorer';
import { ExecutionTracesPage } from './pages/ExecutionTraces';
import { ExternalConnectionsPage } from './pages/ExternalConnections';
import { KnowledgeBaseDetailPage } from './pages/KnowledgeBaseDetail';
import { KnowledgeBasesPage } from './pages/KnowledgeBases';
import { LearningCenterPage } from './pages/LearningCenter';
import { LlmProvidersPage } from './pages/LlmProviders';
import { LlmUsagePage } from './pages/LlmUsage';
import { McpServersPage } from './pages/McpServers';
import { ModelConfigurationPage } from './pages/ModelConfiguration';
import { ModelPerformancePage } from './pages/ModelPerformance';
import { PipelinesPage } from './pages/Pipelines';
import { PromptTemplatesPage } from './pages/PromptTemplates';
import { RetrievalPlaygroundPage } from './pages/RetrievalPlayground';
import { NotFoundPage, ScaffoldPage } from './pages/Scaffold';
import { SystemSettingsPage } from './pages/SystemSettings';
import { TokenAnalyticsPage } from './pages/TokenAnalytics';
import { ToolsRegistryPage } from './pages/ToolsRegistry';
import { VectorExplorerPage } from './pages/VectorExplorer';

/** Routes with a real implementation; every other nav item renders a scaffold page. */
const IMPLEMENTED: Record<string, JSX.Element> = {
  '/': <DashboardPage />,
  '/agents/ask': <AskAgentPage />,
  '/hrms/data': <HrmsDataPage />,
  // Knowledge
  '/knowledge/bases': <KnowledgeBasesPage />,
  '/knowledge/documents': <DocumentsPage />,
  '/knowledge/pipelines': <PipelinesPage />,
  '/knowledge/chunks': <ChunkExplorerPage />,
  '/knowledge/embeddings': <EmbeddingExplorerPage />,
  '/knowledge/vectors': <VectorExplorerPage />,
  '/knowledge/retrieval': <RetrievalPlaygroundPage />,
  // Agents
  '/agents': <AgentsPage />,
  '/agents/builder': <AgentBuilderPage />,
  '/agents/workflows': <AgentWorkflowsPage />,
  '/agents/executions': <AgentExecutionsPage />,
  '/agents/evaluation': <AgentEvaluationPage />,
  // Integrations
  '/integrations/mcp': <McpServersPage />,
  '/integrations/tools': <ToolsRegistryPage />,
  '/integrations/connections': <ExternalConnectionsPage />,
  // Observability
  '/observability/usage': <LlmUsagePage />,
  '/observability/tokens': <TokenAnalyticsPage />,
  '/observability/cost': <CostAnalyticsPage />,
  '/observability/traces': <ExecutionTracesPage />,
  '/observability/performance': <ModelPerformancePage />,
  // Configuration
  '/config/providers': <LlmProvidersPage />,
  '/config/models': <ModelConfigurationPage />,
  '/config/prompts': <PromptTemplatesPage />,
  '/config/settings': <SystemSettingsPage />,
  // Learning
  '/learn/ai-concepts': <LearningCenterPage topic="ai-concepts" />,
  '/learn/rag': <LearningCenterPage topic="rag" />,
  '/learn/agents': <LearningCenterPage topic="agents" />,
  '/learn/embeddings': <LearningCenterPage topic="embeddings" />,
  '/learn/mcp': <LearningCenterPage topic="mcp" />,
  '/learn/lifecycle': <LearningCenterPage topic="lifecycle" />,
};

export default function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        {ALL_NAV_ITEMS.map((item) => (
          <Route
            key={item.path}
            index={item.path === '/'}
            path={item.path === '/' ? undefined : item.path}
            element={IMPLEMENTED[item.path] ?? <ScaffoldPage item={item} />}
          />
        ))}
        {/* Detail routes that are not in the sidebar */}
        <Route path="/knowledge/bases/:id" element={<KnowledgeBaseDetailPage />} />
        <Route path="/agents/executions/:id" element={<AgentExecutionsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

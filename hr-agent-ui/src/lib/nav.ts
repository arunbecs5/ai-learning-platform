import {
  BookOpen,
  BrainCircuit,
  Boxes,
  Bot,
  Cable,
  Coins,
  Cpu,
  Database,
  FileText,
  FlaskConical,
  GitBranch,
  GraduationCap,
  Layers,
  LayoutDashboard,
  Library,
  MessageSquareText,
  Network,
  Gauge,
  PlayCircle,
  Plug,
  Route,
  ScrollText,
  Search,
  Server,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Telescope,
  Users,
  Waypoints,
  Workflow,
  Wrench,
  Activity,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  description: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      { path: '/', label: 'Dashboard', icon: LayoutDashboard, description: 'Platform health, usage and activity at a glance.' },
      { path: '/agents/ask', label: 'Ask Agent', icon: MessageSquareText, description: 'General PDF summarize/Q&A, or HRMS/policy agents with combined prompts.' },
      { path: '/hrms/data', label: 'HRMS Data', icon: Users, description: 'Browse seeded employees, leave balances and attendance.' },
    ],
  },
  {
    label: 'Knowledge Management',
    items: [
      { path: '/knowledge/bases', label: 'Knowledge Bases', icon: Library, description: 'Manage collections of HR knowledge used for retrieval.' },
      { path: '/knowledge/documents', label: 'Documents', icon: FileText, description: 'Browse and manage source documents ingested into knowledge bases.' },
      { path: '/knowledge/pipelines', label: 'Ingestion Pipelines', icon: Workflow, description: 'Configure and monitor document ingestion, parsing and chunking pipelines.' },
      { path: '/knowledge/chunks', label: 'Chunk Explorer', icon: Layers, description: 'Inspect how documents are split into chunks.' },
      { path: '/knowledge/embeddings', label: 'Embedding Explorer', icon: Sparkles, description: 'Inspect embeddings generated for chunks.' },
      { path: '/knowledge/vectors', label: 'Vector Explorer', icon: Database, description: 'Explore vector collections and payloads stored in the vector database.' },
      { path: '/knowledge/retrieval', label: 'Retrieval Playground', icon: Search, description: 'Test semantic retrieval queries and inspect ranked results.' },
    ],
  },
  {
    label: 'Agent Management',
    items: [
      { path: '/agents', label: 'Agents', icon: Bot, description: 'Agents configured on the platform.' },
      { path: '/agents/builder', label: 'Agent Builder', icon: Boxes, description: 'Visually compose agents, tools and knowledge sources.' },
      { path: '/agents/workflows', label: 'Agent Workflows', icon: GitBranch, description: 'Design multi-step agent workflows.' },
      { path: '/agents/executions', label: 'Agent Executions', icon: PlayCircle, description: 'Review agent runs, steps and outcomes.' },
      { path: '/agents/evaluation', label: 'Agent Evaluation', icon: FlaskConical, description: 'Evaluate agent quality with test sets and metrics.' },
    ],
  },
  {
    label: 'Integrations',
    items: [
      { path: '/integrations/mcp', label: 'MCP Servers', icon: Server, description: 'Register and monitor Model Context Protocol servers.' },
      { path: '/integrations/tools', label: 'Tools Registry', icon: Wrench, description: 'Catalog of tools available to agents.' },
      { path: '/integrations/connections', label: 'External Connections', icon: Cable, description: 'Connections to HRMS and other external systems.' },
    ],
  },
  {
    label: 'AI Observability',
    items: [
      { path: '/observability/usage', label: 'LLM Usage', icon: Activity, description: 'Requests, tokens and cost grouped by agent, provider and model.' },
      { path: '/observability/tokens', label: 'Token Analytics', icon: Coins, description: 'Token consumption trends and breakdowns.' },
      { path: '/observability/cost', label: 'Cost Analytics', icon: Gauge, description: 'Spend trends and cost attribution.' },
      { path: '/observability/traces', label: 'Execution Traces', icon: Route, description: 'End-to-end traces of agent executions.' },
      { path: '/observability/performance', label: 'Model Performance', icon: Telescope, description: 'Latency, quality and reliability per model.' },
    ],
  },
  {
    label: 'Platform Configuration',
    items: [
      { path: '/config/providers', label: 'LLM Providers', icon: Plug, description: 'Configure LLM providers and credentials.' },
      { path: '/config/models', label: 'Model Configuration', icon: Cpu, description: 'Configure models, parameters and routing.' },
      { path: '/config/prompts', label: 'Prompt Templates', icon: ScrollText, description: 'Versioned prompt templates used by agents.' },
      { path: '/config/settings', label: 'System Settings', icon: Settings, description: 'Platform-wide settings.' },
    ],
  },
  {
    label: 'Learning Center',
    items: [
      { path: '/learn/ai-concepts', label: 'AI Concepts', icon: GraduationCap, description: 'Foundational AI concepts used on this platform.' },
      { path: '/learn/rag', label: 'RAG Architecture', icon: Network, description: 'How retrieval-augmented generation works end to end.' },
      { path: '/learn/agents', label: 'Agent Architecture', icon: BrainCircuit, description: 'How agents plan, call tools and respond.' },
      { path: '/learn/embeddings', label: 'Embeddings Explained', icon: SlidersHorizontal, description: 'What embeddings are and how similarity search uses them.' },
      { path: '/learn/mcp', label: 'MCP Explained', icon: Waypoints, description: 'The Model Context Protocol and how tools are exposed.' },
      { path: '/learn/lifecycle', label: 'Execution Lifecycle', icon: BookOpen, description: 'The lifecycle of a request from question to answer.' },
    ],
  },
];

export const ALL_NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

/** Resolve the nav group + item for a pathname (longest-prefix match, ignoring trailing slash). */
export function resolveNav(pathname: string): { group?: NavGroup; item?: NavItem } {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  let best: { group: NavGroup; item: NavItem } | undefined;
  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      if (item.path === clean) return { group, item };
      if (item.path !== '/' && clean.startsWith(item.path + '/') && (!best || item.path.length > best.item.path.length)) {
        best = { group, item };
      }
    }
  }
  return best ?? {};
}

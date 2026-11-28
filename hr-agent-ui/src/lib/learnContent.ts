export interface Diagram {
  caption: string;
  nodes: string[];
}

export interface LearnSection {
  heading: string;
  paragraphs?: string[];
  steps?: string[];
  bullets?: string[];
  diagram?: Diagram;
  callout?: string;
}

export interface LearnTopic {
  slug: string;
  path: string;
  title: string;
  intro: string;
  sections: LearnSection[];
  tryIt: Array<{ label: string; to: string; why: string }>;
}

export const LEARN_TOPICS: LearnTopic[] = [
  {
    slug: 'ai-concepts',
    path: '/learn/ai-concepts',
    title: 'AI Concepts',
    intro: 'The handful of ideas you need before anything else on this platform makes sense: models, tokens, prompts, and why grounding matters.',
    sections: [
      {
        heading: 'Large language models (LLMs)',
        paragraphs: [
          'An LLM is a neural network trained to predict the next piece of text given the text so far. Chat assistants are LLMs wrapped in an interface and a system prompt. The model has no live access to your HR data: it only knows what was in its training data plus whatever you put in the prompt.',
        ],
      },
      {
        heading: 'Tokens and context windows',
        paragraphs: [
          'Models read and write tokens, which are chunks of text roughly 3-4 characters long in English. Every request is limited by a context window: prompt tokens plus answer tokens must fit inside it. Providers bill per token, and latency grows with output length.',
        ],
        bullets: ['Input tokens: your prompt, instructions and retrieved context.', 'Output tokens: the generated answer.', 'You can see real token counts per request on the LLM Usage and Token Analytics pages.'],
      },
      {
        heading: 'Prompts and grounding',
        paragraphs: ['A prompt combines instructions, the user question and (for HR use cases) evidence retrieved from company documents. Giving the model evidence and telling it to answer only from that evidence is called grounding. It is the main defence against hallucination, where a model produces a confident but unsupported answer.'],
        diagram: { caption: 'A grounded prompt', nodes: ['Instructions', 'Retrieved evidence', 'User question', 'LLM', 'Answer + sources'] },
      },
      {
        heading: 'Real model vs demo fallback',
        paragraphs: ['When no OpenAI key is configured, this platform runs in demo-fallback mode: answers and embeddings are generated deterministically so the whole pipeline still works. The UI flags this clearly because fallback output has no real semantic quality.'],
        callout: 'If you see a yellow "demo-fallback" badge, treat the content as a pipeline demonstration, not a model result.',
      },
    ],
    tryIt: [
      { label: 'LLM Providers', to: '/config/providers', why: 'See whether a real model is configured.' },
      { label: 'Token Analytics', to: '/observability/tokens', why: 'Watch real token consumption.' },
      { label: 'Embedding Explorer', to: '/knowledge/embeddings', why: 'Turn text into numbers yourself.' },
    ],
  },
  {
    slug: 'rag',
    path: '/learn/rag',
    title: 'RAG Architecture',
    intro: 'Retrieval-augmented generation lets a model answer from your documents without retraining it. It has two phases: ingestion (offline) and retrieval + generation (per question).',
    sections: [
      {
        heading: 'Phase 1: Ingestion',
        paragraphs: ['Documents are prepared once so they can be searched by meaning later.'],
        diagram: { caption: 'Ingestion pipeline', nodes: ['Upload', 'Parse', 'Chunk', 'Embed', 'Index (Qdrant)'] },
        steps: [
          'Upload: the file is stored and an ingestion job is created.',
          'Parse: text is extracted from PDF, DOCX or plain text.',
          'Chunk: text is split into overlapping pieces sized to fit an embedding model well.',
          'Embed: each chunk becomes a vector (a list of numbers capturing meaning).',
          'Index: vectors and their text payloads are stored in the vector database.',
        ],
      },
      {
        heading: 'Phase 2: Retrieval and generation',
        diagram: { caption: 'Query-time flow', nodes: ['Question', 'Embed query', 'Vector search', 'Top-K chunks', 'LLM answer'] },
        steps: [
          'The question is embedded with the same model used for the chunks.',
          'The vector database returns the closest chunks by similarity.',
          'Optionally, chunks under a score threshold are dropped.',
          'The remaining chunks are placed in the prompt as evidence.',
          'The LLM writes an answer that cites those sources.',
        ],
      },
      {
        heading: 'Tuning knobs',
        bullets: [
          'Chunk size: small chunks are precise but lose context; large chunks keep context but dilute the match.',
          'Overlap: repeated text between neighbours prevents answers being cut at a boundary.',
          'Top K: more chunks add recall but also noise and tokens.',
          'Score threshold: filters weak matches so the model is not fed irrelevant evidence.',
        ],
      },
      {
        heading: 'Common failure modes',
        bullets: ['The right chunk is never retrieved (bad chunking, wrong model, threshold too high).', 'The right chunk is retrieved but the model ignores it (prompt issue).', 'Query and documents embedded with different models, so similarity is meaningless.'],
      },
    ],
    tryIt: [
      { label: 'Knowledge Bases', to: '/knowledge/bases', why: 'Create one and upload a document.' },
      { label: 'Chunk Explorer', to: '/knowledge/chunks', why: 'See the chunks and their overlap.' },
      { label: 'Retrieval Playground', to: '/knowledge/retrieval', why: 'Run a query in retrieval or RAG mode.' },
    ],
  },
  {
    slug: 'agents',
    path: '/learn/agents',
    title: 'Agent Architecture',
    intro: 'An agent is an LLM that can decide what to do next: call a tool, retrieve knowledge, or answer. A supervisor can route work between specialist agents.',
    sections: [
      {
        heading: 'Anatomy of an agent',
        bullets: ['Instructions: who the agent is and what it may do.', 'Tools: functions it can call, such as attendance lookups.', 'Knowledge: documents it can retrieve from.', 'Memory/state: the conversation and intermediate results of the current run.'],
      },
      {
        heading: 'The supervisor pattern',
        paragraphs: ['A supervisor reads the question and routes it to the right specialist. Specialists stay simple and testable, and the supervisor handles ambiguity.'],
        diagram: { caption: 'HR Supervisor routing', nodes: ['Question', 'HR Supervisor', 'Specialist agent', 'Tools / RAG', 'Final answer'] },
      },
      {
        heading: 'One execution, step by step',
        steps: ['Receive the question and pick an agent (route).', 'Optionally retrieve policy chunks from a knowledge base.', 'Optionally call tools to fetch structured HR data.', 'Ask the LLM to compose the answer from that evidence.', 'Record usage, latency and every step as an execution trace.'],
      },
      {
        heading: 'Why traces matter',
        paragraphs: ['Agents are non-deterministic. When an answer is wrong, the step timeline shows whether routing, retrieval, a tool call or the model was at fault.'],
      },
    ],
    tryIt: [
      { label: 'Agent Builder', to: '/agents/builder', why: 'View the workflow graph and execute it.' },
      { label: 'Agent Executions', to: '/agents/executions', why: 'Inspect step timelines and raw JSON.' },
      { label: 'Agent Evaluation', to: '/agents/evaluation', why: 'Measure quality with datasets.' },
    ],
  },
  {
    slug: 'embeddings',
    path: '/learn/embeddings',
    title: 'Embeddings Explained',
    intro: 'An embedding turns text into a vector so that similar meanings land near each other. This is what makes semantic search possible.',
    sections: [
      {
        heading: 'Text to vector',
        paragraphs: ['An embedding model outputs a fixed-length list of numbers (for example 1536 values). The individual numbers are not human-readable; what matters is the geometry: texts about the same idea have vectors pointing in similar directions.'],
        diagram: { caption: 'Embedding a sentence', nodes: ['Text', 'Embedding model', 'Vector [0.12, -0.04, ...]', 'Stored / compared'] },
      },
      {
        heading: 'Cosine similarity',
        paragraphs: ['Similarity is usually measured by the angle between two vectors. Cosine similarity is 1 for identical direction, around 0 for unrelated, and negative for opposite. Vector databases use this (or dot product) to rank chunks against a query.'],
      },
      {
        heading: 'Rules to remember',
        bullets: ['Use the same model for documents and queries; vectors from different models are not comparable.', 'Dimensions are fixed per model; a collection created for one size cannot hold another.', 'Changing the embedding model means re-embedding every document.', 'Demo-fallback embeddings are hash-based: similar words do not produce similar vectors, so rankings are meaningless.'],
        callout: 'The Embedding Explorer warns you whenever vectors come from the demo fallback.',
      },
    ],
    tryIt: [
      { label: 'Embedding Explorer', to: '/knowledge/embeddings', why: 'Generate a vector and compare two sentences.' },
      { label: 'Vector Explorer', to: '/knowledge/vectors', why: 'See stored points and payloads.' },
    ],
  },
  {
    slug: 'mcp',
    path: '/learn/mcp',
    title: 'MCP Explained',
    intro: 'The Model Context Protocol is an open standard for exposing tools and data to AI applications through a uniform interface.',
    sections: [
      {
        heading: 'Why a protocol?',
        paragraphs: ['Without a standard, every agent needs custom glue code for every system (HRMS, ticketing, calendars). With MCP a system is wrapped once as an MCP server, and any MCP-capable client can discover and call its tools.'],
        diagram: { caption: 'MCP topology', nodes: ['Agent (MCP client)', 'MCP protocol', 'MCP server', 'HRMS / database / API'] },
      },
      {
        heading: 'What a server exposes',
        bullets: ['Tools: callable functions with a name, description and JSON input schema.', 'Resources: readable data such as files or records.', 'Prompts: reusable prompt templates.'],
      },
      {
        heading: 'How this platform uses it',
        steps: ['Servers are registered and listed on the MCP Servers page.', 'A health check confirms each server is reachable.', 'The Tools Registry flattens every server tool into one catalog.', 'Agents call tools during an execution; each call appears as a step in the trace.'],
      },
      {
        heading: 'Safety notes',
        paragraphs: ['Tools can read or change real data. Prefer read-only tools, validate inputs against the schema, and review execution traces for unexpected calls.'],
      },
    ],
    tryIt: [
      { label: 'MCP Servers', to: '/integrations/mcp', why: 'Run a health check.' },
      { label: 'Tools Registry', to: '/integrations/tools', why: 'Browse tool schemas.' },
    ],
  },
  {
    slug: 'lifecycle',
    path: '/learn/lifecycle',
    title: 'Execution Lifecycle',
    intro: 'Follow one HR question from the browser to the final answer, and see where each step is observable on this platform.',
    sections: [
      {
        heading: 'End to end',
        diagram: { caption: 'Request lifecycle', nodes: ['Browser', 'API', 'Supervisor', 'Retrieve / tools', 'LLM', 'Answer + trace'] },
        steps: [
          'Ask: the UI posts the question to POST /api/agents/execute.',
          'Route: the supervisor chooses an agent for the question.',
          'Retrieve: the agent embeds the query and searches the vector database for policy chunks.',
          'Act: if needed, tools fetch structured data such as attendance records.',
          'Generate: the LLM composes an answer from the gathered evidence.',
          'Record: tokens, latency, mode and every step are stored as an execution.',
          'Observe: dashboards and traces read those records back.',
        ],
      },
      {
        heading: 'The knowledge lifecycle (before any question)',
        diagram: { caption: 'Knowledge lifecycle', nodes: ['Create knowledge base', 'Upload documents', 'Ingestion job', 'Chunks + vectors', 'Searchable'] },
        paragraphs: ['Answers can only be as good as what was ingested. A document that failed ingestion is invisible to retrieval, so check pipelines first when answers look incomplete.'],
      },
      {
        heading: 'Where to look when something is wrong',
        bullets: ['No sources in the answer: check retrieval in the Retrieval Playground.', 'Good sources, bad answer: check the model and mode (demo-fallback?).', 'Slow answer: use Execution Traces to find the slow step.', 'Unexpected cost: Token and Cost Analytics.'],
      },
    ],
    tryIt: [
      { label: 'Dashboard', to: '/', why: 'Ask a question and watch usage change.' },
      { label: 'Execution Traces', to: '/observability/traces', why: 'See the timing of each step.' },
      { label: 'Ingestion Pipelines', to: '/knowledge/pipelines', why: 'Verify documents were indexed.' },
    ],
  },
];

export const topicBySlug = (slug: string) => LEARN_TOPICS.find((t) => t.slug === slug);

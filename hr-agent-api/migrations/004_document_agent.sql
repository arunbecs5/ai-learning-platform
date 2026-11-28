-- General Document Agent (attach PDF/TXT → summarize / Q&A). Not HRMS-specific.

INSERT INTO agent_definitions(name, description, agent_type, system_prompt, llm_provider, model, tools, enabled)
SELECT
  'Document Agent',
  'Summarize or answer questions about an attached PDF/TXT/DOCX using local or cloud LLM. Not employee-specific.',
  'tool',
  'Answer only from the attached document excerpt. If insufficient, say so.',
  'ollama',
  'llama3.2',
  ARRAY['parse_attachment']::text[],
  true
WHERE NOT EXISTS (SELECT 1 FROM agent_definitions WHERE name = 'Document Agent');

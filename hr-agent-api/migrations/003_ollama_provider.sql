-- Register Ollama as a first-class LLM / embedding provider (local, no API key).

INSERT INTO llm_providers (name, provider_type, base_url, configured, default_chat_model, default_embedding_model, status)
SELECT 'Ollama', 'ollama', 'http://ollama:11434', true, 'llama3.2', 'nomic-embed-text', 'unknown'
WHERE NOT EXISTS (SELECT 1 FROM llm_providers WHERE name = 'Ollama');

INSERT INTO model_pricing (provider, model, input_cost_per_1m, output_cost_per_1m, embedding_cost_per_1m)
VALUES
  ('ollama', 'llama3.2', 0, 0, 0),
  ('ollama', 'nomic-embed-text', 0, 0, 0)
ON CONFLICT (provider, model) DO NOTHING;

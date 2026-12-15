-- GitHub Copilot as an AI provider (through @github/copilot-sdk), next to its use as a builder harness.
alter table ai_providers drop constraint ai_providers_kind_check;
alter table ai_providers add constraint ai_providers_kind_check check (kind in ('anthropic', 'openai', 'openai_compatible', 'copilot', 'mock'));

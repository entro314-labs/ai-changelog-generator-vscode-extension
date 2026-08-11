# Configure Your AI Provider

AI Changelog Generator supports multiple AI providers:

- **OpenAI** - GPT-5.2, GPT-5, o4, o4-mini
- **Anthropic Claude** - Claude 4.5 Opus/Sonnet/Haiku, Claude 4
- **Google Gemini** - Gemini 3 Pro/Flash, Gemini 2.5
- **Azure OpenAI** - Enterprise-grade OpenAI (GPT-5.x, v1 API)
- **AWS Bedrock** - Claude 4.5, Llama 4 via AWS
- **Ollama** - Run models locally (llama4, qwen3, deepseek-r1, etc.)
- **LM Studio** - Local model hosting

## Quick Setup

1. **Select Provider**: Click the Settings view in the AI Changelog sidebar
2. **Add API Key**: Enter your API key (stored securely in VS Code)
3. **Test Connection**: Verify your configuration works

## Storage Options

- **Secrets** (Recommended): Secure VS Code storage
- **Environment File**: Store in `.env.local`
- **Settings**: Save in workspace settings (not recommended)

Get API keys:

- [OpenAI](https://platform.openai.com/api-keys)
- [Anthropic](https://console.anthropic.com/settings/keys)
- [Google AI](https://aistudio.google.com/app/apikey)

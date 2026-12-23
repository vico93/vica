<!-- Collaboration: GPT-6.3 Astra -->
# Vica - Apenas mais um bot para o Discord

## Sobre

Vica é um bot para Discord que unifica funcionalidades de chatbot via API compatível com a OpenAI (modo IA) e comando de perguntas aleatórias de um banco local (modo banco). Desenvolvido em Node.js, roda atualmente em um VPS (gratidão @mojomast) e tem a Raspberry Pi 3B+ como alvo futuro.

---

## Pré-requisitos

* Node.js 26.x (`.nvmrc`); 24.x is also supported.
* Acesso a um bot registrado no Discord (token e client ID)
* Acesso a um provedor compatível com OpenAI Chat Completions ou Responses (`/v1`)
* Modelo principal com suporte a visão (as imagens são enviadas direto ao modelo)
* `ffmpeg` no PATH (opcional; usado para extrair o primeiro frame de vídeos)

---

## Instalação

1. Clone o repositório

```bash
git clone https://github.com/vico93/vica.git
cd vica
```

2. Instale as dependências

```bash
npm ci
```

3. Crie o arquivo `config.toml` na raiz do projeto (você pode copiar `config.example.toml`):

```toml
[discord]
token = "SEU_DISCORD_BOT_TOKEN"
client_id = "SEU_CLIENT_ID"

[ai_provider]
base_url = "https://sua.api.openai.compativel/v1"
api = "chat_completions"
# Opcional: deixe "" para provedores gratuitos que não exigem autenticação
# (nesse caso o header Authorization não é enviado)
api_key = "SUA_CHAVE_API"
model = "seu-modelo-com-visao"

[ai_settings]
send_system_prompt = true
retries = 3
initial_delay_ms = 1000
historyLimit = 8
historyMaxAge = 480
budgetTokenLimit = 8000
request_timeout_ms = 45000
max_tool_calls = 6
rate_limit_ms = 5000
maxToolTurns = 5
mcpToolTimeoutMs = 30000

[ai_tools]
enabled = true
tools_file = "data/tools.json"
```

Chat Completions é o padrão e funciona com a configuração existente. Use `api = "responses"` em `[ai_provider]` se o endpoint e o modelo oferecerem essa API. A Vica envia seu próprio contexto com `store = false`; ela não usa `previous_response_id`. A política de retenção do provedor continua valendo. Veja as opções restantes em `config.example.toml`.

4. Crie a pasta `data/` com os arquivos de conteúdo:

* `data/system_prompt.txt` - prompt de sistema (personalidade da Vica)
* `data/perguntas.txt` - banco de perguntas do `/perguntar`, uma por linha
* `data/tools.json` - definição das ferramentas e servidores MCP

A pasta `data/` é ignorada pelo git. O arquivo `data/database.db` é criado automaticamente no primeiro boot, com o schema e as migrações definidos em `src/core/database.js`.

5. Registre os comandos slash no Discord

```bash
node deploy-commands.js
```

Para registrar apenas em um servidor durante o desenvolvimento:

```bash
node deploy-commands.js --guild ID_DO_SERVIDOR
```

6. Inicie o bot

```bash
node bot.js
```

---

## Estrutura do Projeto

* `bot.js` - inicializa o cliente, carrega comandos e eventos, sobe os servidores MCP e trata o shutdown
* `src/core/` - configuração (`config.js`) e acesso ao SQLite (`database.js`)
* `src/ai/` - adaptadores de API, execução de ferramentas, cliente MCP e armazenamento de memórias
* `src/discord/` - interações, cadeia de respostas, tags, aliases, cache de auditoria e anexos
* `src/moderation/` - advertências, timeouts, kicks e bans
* `src/rank/` - XP por voz
* `src/commands/` - comandos slash
* `src/events/` - listeners de eventos do Discord
* `src/tools/` - implementações de ferramentas; a lista oferecida ao modelo está em `src/ai/tool_loader.js`
* `test/` - testes sem credenciais e sem chamadas a serviços externos (`npm test`)
* `scripts/` - scripts avulsos de manutenção
* `data/` - conteúdo e banco SQLite (não versionado)
* `config.toml` - configurações do bot e da API (não versionado)

---

## Comandos

`/canal-noticia`, `/chat_blacklist`, `/clearwarn`, `/comment`, `/deslurkar`, `/enex`, `/macro`, `/memoria`, `/mod_protect`, `/noticia`, `/perguntar`, `/rank`, `/rank_blacklist`, `/rank_profile`, `/rank_reset`, `/rank_rolexp`, `/rank_setxp`, `/reaction_emoji`, `/reaction_thread`, `/reaction_translate`, `/system_channel`, `/translate`, `/trigger`, `/up_role`, `/warn`, `/warn_config`

---

## Funcionalidades

* **Chatbot com IA:** Responde a menções e replies com contexto de conversa, function calling e visão nativa.
* **Sistema de Níveis (XP):** Ganho de XP por mensagem e por voz, com ranking, multiplicadores por cargo e mensagens de level up configuráveis.
* **Ferramentas da IA:** Consultas de agenda, ranking e embeds, mais leitura do anexo de texto selecionado se `read_text_attachment` estiver em `data/tools.json`. Moderação continua nos comandos do Discord. Criação de eventos, transcrição, OCR e geração de imagens ficam fora do chat com IA nesta versão.
* **Memórias:** Fatos sobre você são salvos por servidor com `/memoria` e podem aparecer nas respostas se você optar por compartilhá-los.
* **Configuração via Discord:** Comandos dedicados para gerenciar canais, mensagens de entrada/saída, macros, triggers e blacklists sem reiniciar o bot.
* **Blacklists:** Comandos para impedir o chatbot (`/chat_blacklist`) ou o sistema de XP (`/rank_blacklist`) de funcionar em canais específicos.

---

## MCP Integration

### O que é MCP?

O **Model Context Protocol (MCP)** é um protocolo padronizado que permite que assistentes de IA se comuniquem com serviços externos e ferramentas. O Vica suporta MCP para estender suas capacidades sem modificar o código principal.

### Servidores MCP configurados

Os servidores abaixo estão descritos em `data/tools.json` (arquivo não versionado, então esta tabela reflete a configuração local):

| Servidor | Transporte | Observação |
|----------|------------|------------|
| Rival Search | http | `https://RivalSearchMCP.fastmcp.app/mcp` — pesquisa pública, sem API key |

Para pesquisar, mande `@Vica pesquise na web sobre Factorio`. O modelo recebe o pedido sem o histórico, os anexos ou as memórias do Discord. Use esse fluxo para assuntos públicos.

### Configurando Servidores MCP

Adicione servidores em `data/tools.json`. Servidores MCP são identificados por `"type": "mcp"`. Para servidores novos, informe `allowed_tools` com os nomes exatos de ferramentas confiáveis que oferecem consultas públicas e declaram `readOnlyHint: true`. O perfil `rival` tem uma lista própria para funcionar com a configuração existente.

**Transporte stdio (servidores locais):**

```json
{
  "name": "public_docs",
  "type": "mcp",
  "transport": "stdio",
  "command": "node",
  "args": ["./public-docs-server.js"],
  "allowed_tools": ["search_docs"]
}
```

**Transporte http (servidores hospedados):**

```json
{
  "name": "example_server",
  "type": "mcp",
  "transport": "http",
  "url": "https://example.com/mcp-endpoint",
  "allowed_tools": ["search_docs"],
  "headers": {
    "X-API-Key": "SUA_CHAVE"
  }
}
```

### Variáveis de Ambiente

Use o campo `env` para as variáveis de que um servidor stdio precisa. O SDK herda um conjunto básico de variáveis do processo:

```json
"env": {
  "CUSTOM_VAR": "valor"
}
```

### Memórias

A Vica guarda as memórias no SQLite. O script antigo de migração para MCP foi desativado.

### Solução de Problemas

**Falhas na inicialização do servidor:**

Falhas de MCP não derrubam o bot: `src/ai/tool_loader.js` captura erros por servidor e continua. O efeito colateral é que a ferramenta simplesmente não existe para a IA, então confira os logs de inicialização (`[TOOL_LOADER]`).

**Diagnosing HTTP MCP startup on the VPS:** Run these from the project directory with the same Node binary, user and environment as the service. The first command uses Node's built-in `fetch`; the second sends the same `initialize` request with the core HTTP/1.1 client. Both use the configured URL, headers and timeout. They do not log in to Discord or call any MCP tools.

```bash
node scripts/diagnose_mcp.js rival
node scripts/diagnose_mcp.js rival --http1
```

Look for the Node version, IP family, negotiated TLS/ALPN, HTTP status and `Initialize OK` or an error code. The probe stops at redirects and omits URL paths, query strings, header values and response bodies from its output. If only the default probe resets, compare the same commands with Node 24 on the same VPS. A difference narrows the issue to the client or network path; by itself it does not prove HTTP/2 caused the reset.

- Verifique se o comando (`npx`, `uvx`) está disponível no PATH do sistema
- Cuidado com caminhos absolutos específicos de uma máquina (ex: `/home/vico/.local/bin/uvx`)
- Confirme que as variáveis de ambiente estão configuradas corretamente
- Certifique-se de que as dependências necessárias estão instaladas

**Compatibilidade com Windows:**

- Use um comando que o cliente MCP consiga executar diretamente, como `node` com o caminho do script.

### Adicionando um Novo Servidor MCP

1. Adicione a configuração do servidor em `data/tools.json`
2. Escolha o tipo de transporte apropriado (stdio ou http)
3. Configure as variáveis de ambiente necessárias
4. Reinicie o bot para carregar o novo servidor
5. Confirme nos logs que as ferramentas foram listadas pelo `tool_loader`

### Boas Práticas MCP

1. **Prefira transporte stdio** para servidores locais (mais confiável e fácil de debugar)
2. **Evite caminhos absolutos** amarrados a uma máquina específica
3. **Use caminhos absolutos** apenas para configurações de servidores baseados em arquivos
4. **Teste completamente** antes de implantar em produção
5. **Monitore a saúde do servidor** através dos logs

---

## Sistema de Memórias

**Conversas:** A Vica segue os links de resposta do Discord. Em tópicos, pode incluir a mensagem inicial. Ela não usa mensagens soltas do canal como contexto automático. Uma reação usa quem reagiu para autorizar a consulta e o autor da mensagem para interpretar o que foi escrito.

**Fatos salvos:** Use `/memoria lembrar chave:jogo favorito fato:Factorio`. Por padrão, só você vê esse fato em `/memoria listar`, e ele não vai para o modelo. Se escolher `visibilidade:Servidor`, a Vica pode citá-lo ao responder no mesmo servidor. Experimente `@Vica qual é meu jogo favorito?` ou mencione o membro sobre quem você quer perguntar.

Use a mesma chave em `/memoria corrigir` ou `/memoria esquecer`. Alterar ou apagar um fato compartilhado impede que respostas anteriores da Vica sejam reaproveitadas como contexto. Mensagens já publicadas continuam visíveis até serem removidas no Discord. As tabelas legadas foram preservadas e suas memórias não são recuperadas automaticamente.

Os aliases `{mention}`, `{displayname}` e outros continuam disponíveis nos templates. As tags `[meta]` e `[thread_op]` formatam o contexto. Blocos `[memory]` produzidos pelo modelo nunca gravam fatos.

---

## Próximos Passos

* Avaliar quais perguntas ainda são ambíguas e ajustar a busca por fatos com exemplos reais autorizados.
* Avaliar a continuação via `previous_response_id` depois de validar o fluxo sem armazenamento de respostas.

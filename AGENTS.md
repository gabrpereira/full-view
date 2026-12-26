# Full View

Extensão do VSCode (`full-view`) que mostra em uma só tela o estado do projeto aberto: código (Git), deploy (Vercel), migrations e tabelas (Supabase).

## Regras do projeto

- A V1 é somente leitura. Só requisições GET, com uma exceção: POST em `/v1/projects/{ref}/database/query/read-only` do Supabase.
- Tokens ficam apenas no SecretStorage do VSCode. Nunca em settings, arquivo, log, mensagem de erro ou na webview.
- A webview não acessa a internet. Toda requisição sai da extensão, que envia à tela só o resultado, por mensagens tipadas.
- A webview usa Content Security Policy restritiva, com nonce.
- A extensão fica desativada em workspaces não confiáveis.
- Nenhum serviço pago e nenhuma telemetria.
- Textos da interface em pt-BR. Cores pelas variáveis de tema do VSCode.
- Pergunte antes de mudar a arquitetura ou adicionar dependência de produção.

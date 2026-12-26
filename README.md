# Full View

Mostra em uma só tela em que fase está cada alteração do projeto aberto: sem commit, na branch, pronta ou no ar. Junta o Git, a Vercel e o Supabase, sempre em modo de leitura.

![Quadro do Full View com quatro colunas: sem commit, na branch, pronta e no ar](media/quadro.png)

*Projeto fictício, com dados de exemplo.*

## O que ela mostra

- **Alterações:** um quadro com a fase de cada alteração e o que falta para ela ir ao ar.
- **Deploys:** os deploys da Vercel, com o log do build.
- **Banco:** as migrations e as tabelas do Supabase, com as linhas em páginas.

A extensão não faz commit, deploy nem altera o banco.

## Instalação

Você precisa do VSCode 1.104 ou mais recente. Se você também usa a extensão do Claude Code, use o VSCode 1.106 ou mais recente: nas versões anteriores, ela pode impedir que o ícone do Full View apareça.

A extensão não está no Marketplace. Instale pelo arquivo da release:

1. Baixe o `full-view-0.6.1.vsix` na [página de releases](https://github.com/gabrpereira/full-view/releases/latest).
2. No VSCode, abra a aba **Extensões**, clique em **...** no topo e escolha **Instalar do VSIX...** (Install from VSIX...).
3. Selecione o arquivo baixado e recarregue a janela.

Pelo terminal, na pasta do arquivo: `code --install-extension full-view-0.6.1.vsix`.

### Alternativa: compilar o código

Você precisa também do Git e do Node.js 22 ou mais recente.

```bash
git clone https://github.com/gabrpereira/full-view.git
cd full-view
npm install
npm run build
npx @vscode/vsce package --no-dependencies
code --install-extension full-view-0.6.1.vsix
```

Depois, recarregue a janela do VSCode.

## Como usar

Clique no ícone do Full View na barra lateral. Ele abre em uma aba o quadro do projeto daquela janela, com as fases lado a lado, e a barra lateral volta ao Explorador.

O que cada projeto precisa:

- **Git:** nada.
- **Vercel:** a pasta ligada com `vercel link`. O token é salvo uma vez e vale para todos os projetos.
- **Supabase:** o ref vem do `supabase link`, se a pasta já estiver ligada. O token é salvo uma vez por projeto, em **Full View: Configurar**.

**Full View: Testar conexões** confere os acessos.

## Como cada fase é definida

| Fase | Regra |
|---|---|
| Sem commit | Arquivos alterados que ainda não têm commit |
| Na branch | Tem commit, mas falta push, preview, correção do build ou migration |
| Pronta | Falta só o merge ou o fim da publicação |
| No ar | Está na `main`, o commit em produção a contém e as migrations foram aplicadas |

- **Banco:** só um arquivo novo em `supabase/migrations` conta. A migration está aplicada quando a versão dela aparece no histórico do banco.
- **Resumo do que está sem commit:** linhas a mais e a menos e os nomes do que mudou (funções, títulos, chaves, tabelas), tirados do diff no seu computador. O conteúdo das linhas não aparece, e clicar no arquivo, no detalhe, abre o diff.
- **Provável:** a branch sugerida para o que não tem commit vem da pasta e dos arquivos que cada branch já alterou. Quando há mais de uma candidata, nenhuma é sugerida.
- **Projeto sem Vercel:** se a pasta não está ligada à Vercel, o preview e a produção não contam. A branch vai para "Pronta" depois do push e para "No ar" quando entra na `main`, com o texto "Na main".
- **Não conferido:** quando a Vercel ou o Supabase não responde, o cartão diz isso e fica em "Na branch".

O quadro mostra as branches com atividade nos últimos 30 dias e as 5 últimas em "No ar". **Ver todas as branches** mostra o restante.

## Limites

- **Merge com squash ou rebase:** o GitHub cria commits novos na `main`, e o Git local não os liga aos da branch. A branch continua aparecendo como não mesclada, em geral com "Falta: merge na main", ou com "Falta: push" se ela já foi apagada no GitHub. O Full View não tenta adivinhar. Apagar a branch local remove o cartão. O merge comum ("Create a merge commit") é detectado.
- **Branch sem commits próprios:** uma branch recém-criada aponta para um commit que já é da `main`. O Git não a diferencia de uma que entrou por avanço rápido (fast-forward), então ela pode aparecer em "No ar" com o título desse commit. Se o commit for um merge, ela não aparece.
- **Dados do último fetch:** a extensão não busca do remoto. Se o commit em produção ainda não está no seu computador, aparece "Produção não conferida".
- **Nome no remoto:** a branch local é comparada com a de mesmo nome no `origin`, ou no primeiro remoto se não houver `origin`.
- **Branch principal:** precisa se chamar `main` ou `master`.
- **Previews:** são lidos os 100 deploys mais recentes do projeto.

## Privacidade

Só há requisições para `api.vercel.com` e `api.supabase.com`, todas de leitura. Os tokens ficam no SecretStorage do VSCode. Não há telemetria. As linhas das tabelas não são gravadas em disco nem em log.

A extensão fica desativada em workspaces não confiáveis.

## Desenvolvimento

Feita em TypeScript e React, com esbuild. Para abrir uma janela de teste com a extensão, use `F5` no VSCode.

```bash
npm run build   # confere os tipos e gera dist/
npm test        # testes com dados simulados, sem acessar Vercel nem Supabase
npm run lint
```

As regras do projeto estão em [CLAUDE.md](CLAUDE.md).

## Licença

[MIT](LICENSE), de Gabriel Pereira.

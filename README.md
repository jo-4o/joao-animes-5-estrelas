# Joao Animes 5 Estrelas

Aplicação web local para consumo do catálogo de animes do AllAnime, com interface single-page, player integrado (MP4 e HLS) e persistência local de progresso de reprodução.

O projeto é uma reimplementação em Node.js puro (sem dependências de framework HTTP) da camada de extração de stream originalmente publicada no projeto [`ani-cli`](https://github.com/pystardust/ani-cli) (shell script). A lógica de GraphQL com Automatic Persisted Queries, descriptografia AES-256-CTR do payload `tobeparsed`, decodificação por tabela hexadecimal do `sourceUrl` e iteração entre provedores foi portada integralmente para JavaScript.

---

## Sumário

- [Arquitetura](#arquitetura)
- [Pré-requisitos](#pré-requisitos)
- [Instalação](#instalação)
- [Execução](#execução)
- [Endpoints HTTP](#endpoints-http)
- [Persistência de progresso](#persistência-de-progresso)
- [Solução de problemas](#solução-de-problemas)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Aviso legal](#aviso-legal)
- [Licença](#licença)

---

## Arquitetura

| Camada       | Implementação                                                                |
|--------------|------------------------------------------------------------------------------|
| Backend      | `web/server.js` — `http.createServer` nativo do Node, sem Express            |
| Catálogo     | API GraphQL `https://api.allanime.day/api` (POST e Automatic Persisted Queries) |
| Stream       | Decifração AES-256-CTR do blob `tobeparsed`, decodificação por tabela hex de `sourceUrl`, expansão de provedores (`Default`, `Yt-mp4`, `S-mp4`, `Luf-Mp4`) |
| Proxy        | `/api/proxy` faz tunelamento dos bytes do upstream com headers `Referer`/`Origin` corretos, repassa `Range` e força `Content-Type` MP4/HLS (mitiga bloqueio Opaque Response Blocking do Firefox) |
| Frontend     | SPA estática em `web/public/` (HTML + Tailwind via Play CDN + JavaScript vanilla + `hls.js`) |
| Persistência | `localStorage` no navegador (chave `jc5e:history`)                           |

Não há banco de dados, autenticação ou cache em disco. O estado de servidor (cookie e User-Agent upstream) é mantido apenas em variáveis de processo.

---

## Pré-requisitos

- Node.js >= 18 (necessário para `fetch` global, `Readable.fromWeb` e `crypto.createDecipheriv`)
- Sistema operacional: Windows, Linux ou macOS
- Navegador moderno (Chromium 90+, Firefox 100+, Safari 15+)

Verificação:

```bash
node -v
# v18.x.x ou superior
```

---

## Instalação

### Windows

1. Instalar o Node.js LTS a partir de <https://nodejs.org/>.
2. Clonar (ou baixar e extrair) o repositório.
3. Executar `install.bat`. O script:
   - Verifica a presença do `node` no `PATH`.
   - Executa `npm install --no-fund --no-audit` em `web/`.

### Linux / macOS

```bash
# Debian/Ubuntu:    sudo apt install nodejs npm
# Fedora:           sudo dnf install nodejs npm
# macOS (Homebrew): brew install node

git clone <url-do-repositorio>
cd <pasta-do-repositorio>
chmod +x install.sh start.sh
./install.sh
```

A única dependência runtime é `sql.js`, utilizada pela rotina opcional de importação automática de cookies do navegador (Windows). O servidor HTTP em si depende somente da biblioteca padrão do Node.

---

## Execução

### Windows

Executar `start.bat`. O script:

1. Valida a existência de `web/node_modules`.
2. Agenda a abertura do navegador padrão em `http://127.0.0.1:4321` após dois segundos.
3. Inicia `node server.js` no terminal corrente.

### Linux / macOS

```bash
./start.sh
```

O script tenta `xdg-open` (Linux), `open` (macOS) ou `sensible-browser`, e em seguida invoca `node server.js`.

### Execução manual

```bash
cd web
node server.js
# ani-cli web local running at http://127.0.0.1:4321
```

A porta pode ser sobrescrita pela variável de ambiente `PORT`. O bind é fixo em `127.0.0.1` (loopback).

---

## Endpoints HTTP

Todas as rotas retornam JSON, exceto `/api/proxy` (binário) e os arquivos estáticos servidos a partir de `web/public/`.

| Método | Rota                                                  | Descrição                                                                 |
|--------|-------------------------------------------------------|---------------------------------------------------------------------------|
| GET    | `/api/home?mode=sub\|dub`                              | Cinco categorias (Trending Today/Week, Popular, Discover, Hidden Gems)    |
| GET    | `/api/search?q=<termo>&mode=sub\|dub`                  | Busca por título (limite de 40 resultados)                                |
| GET    | `/api/show?id=<showId>&mode=sub\|dub`                  | Detalhes da obra e lista ordenada de episódios                            |
| GET    | `/api/episodes?id=<showId>&mode=sub\|dub`              | Apenas a lista de episódios disponíveis                                   |
| GET    | `/api/stream?id=<showId>&episode=<n>&mode=&quality=`  | Resolve a URL final do vídeo (MP4 direto ou HLS); `quality` aceita `best`, `worst` ou número (`1080`, `720`, ...) |
| GET    | `/api/proxy?url=<encoded>&ref=<encoded>`              | Proxy de bytes do upstream; suporta `Range`; força `Content-Type` MP4/HLS |
| GET    | `/api/session`                                         | Estado atual do cookie/UA upstream                                        |
| POST   | `/api/session/cookie`                                  | Define cookie e User-Agent manualmente (`{ cookie, userAgent }`)          |
| POST   | `/api/session/import`                                  | Importa cookies do navegador local (Windows; usa DPAPI + `sql.js`)        |

### Exemplo

```bash
curl "http://127.0.0.1:4321/api/stream?id=LphsNfJ95Qr3dF7Q2&episode=1&mode=sub&quality=best"
```

```json
{
  "selected": {
    "quality": "1080",
    "url": "https://tools.fast4speed.rsvp//media9/videos/.../1_xxxxx.mp4",
    "type": "direct",
    "referrer": "https://allmanga.to"
  },
  "available": [ /* todas as variantes encontradas */ ]
}
```

O frontend consome essa URL através de `/api/proxy?url=<...>` para evitar bloqueio CORS/ORB no navegador.

---

## Persistência de progresso

O frontend grava em `localStorage` (chave `jc5e:history`) um array com no máximo 24 entradas no formato:

```ts
type HistoryEntry = {
  showId: string;
  title: string;
  thumbnail: string | null;
  totalEpisodes: number;
  episode: string;
  position: number;   // segundos
  duration: number;   // segundos
  finished: boolean;  // true quando position/duration >= 0.92
  updatedAt: number;  // epoch ms
};
```

Política de gravação:

- Eventos `timeupdate` (com throttle de cinco segundos), `pause`, `ended` e `beforeunload`.
- Posições inferiores a dez segundos são descartadas.
- Episódios com mais de 92% de progresso são marcados como `finished` e a posição é zerada.

Comportamento na interface:

- A linha "Continue Watching" é renderizada na home, acima das demais categorias.
- Cliques em um card abrem a tela de detalhes e selecionam automaticamente o episódio salvo.
- Ao iniciar o player, o `currentTime` é restaurado a partir da última posição persistida.
- A entrada pode ser removida individualmente pelo botão de exclusão exibido em hover.

---

## Solução de problemas

| Sintoma                                                   | Causa provável / Ação                                                                 |
|-----------------------------------------------------------|---------------------------------------------------------------------------------------|
| `node` não é reconhecido                                  | Node.js não instalado ou ausente do `PATH`. Reinstalar a partir do site oficial.     |
| `EADDRINUSE :4321`                                        | Porta em uso. Definir `PORT=8080` (ou outra) no ambiente antes de iniciar.           |
| `No valid stream source found for this episode`           | Episódio sem provedores ativos. Tentar outro episódio ou outro título.               |
| `NEED_CAPTCHA` no log do servidor                         | Upstream exigindo captcha. Abrir <https://allmanga.to> no navegador, resolver e colar o cookie pelo painel "Session". |
| Vídeo não carrega no Firefox (`OpaqueResponseBlocking`)   | Garantir que o frontend está usando `/api/proxy?url=...` (comportamento padrão).     |
| Aviso `cdn.tailwindcss.com should not be used in production` | Mensagem informativa do Tailwind Play CDN; não afeta funcionalidade.               |

---

## Estrutura do repositório

```
.
├── install.bat / install.sh   Instalação das dependências (npm install)
├── start.bat / start.sh       Inicialização do servidor e abertura do navegador
├── LICENSE
├── README.md
├── .gitignore
└── web/
    ├── package.json
    ├── server.js              Servidor HTTP local e lógica de extração
    └── public/
        ├── index.html         Shell da SPA
        ├── app.js             Roteamento, render, player e histórico
        ├── styles.css         Customizações sobre o Tailwind
        └── logo.mp4
```

---

## Aviso legal

O projeto consome dados públicos do AllAnime exclusivamente para uso pessoal e educacional. Não há armazenamento, redistribuição ou cache de mídia: o servidor local apenas faz proxy do stream para o navegador do próprio usuário, com os mesmos headers que o navegador enviaria diretamente. O usuário é responsável pelo cumprimento das leis de direitos autorais aplicáveis em sua jurisdição. Não é recomendado expor a aplicação em rede pública.

---

## Licença

Distribuído sob a licença MIT. Consulte [LICENSE](LICENSE) para os termos completos.

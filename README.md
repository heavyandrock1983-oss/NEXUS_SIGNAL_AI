# NEXUS_SIGNAL_AI

Painel móvel de pesquisa de padrões e geração de sinais informativos para trading.

## O que contém
- Conexão WebSocket com a API pública de mercado da Deriv.
- Seleção de símbolos disponíveis (incluindo OTC quando retornados pela API).
- Recepção contínua de ticks e histórico de candles.
- Gráficos simples de candles/linha.
- Indicadores EMA 9/21 e RSI 14.
- Contagem de variações e estatísticas básicas.
- Exportação de candles para CSV.
- Interface responsiva para celular.

## Importante
Este projeto é um painel de análise e pesquisa. Não envia ordens nem executa operações automaticamente.
A disponibilidade de símbolos OTC depende do que a API da Deriv disponibilizar na sessão.
A conexão real e o comportamento dos símbolos precisam ser testados no dispositivo.

## Executar
Abra `index.html` em um navegador moderno ou hospede os arquivos como site estático (por exemplo, GitHub Pages).

## Arquivos
- `index.html`: estrutura da interface.
- `styles.css`: layout responsivo.
- `app.js`: WebSocket, dados, indicadores e exportação CSV.

# API pública (somente leitura)

Esta API alimenta o app (Tá Barato) e sites de fora. Não exige login nem token. Ela só responde a `GET`. Qualquer outra rota de `/api` continua fechada.

| Rota | O que devolve |
|---|---|
| `GET /api/publico/ofertas` | Ofertas publicadas, ou seja, com status `aprovada` ou `enviada`, que tenham link de afiliado e não sejam de exemplo. |
| `GET /api/publico/ofertas/:id` | Uma oferta e o histórico de preço dela nos últimos 90 dias. Rascunho e oferta descartada dão 404. |
| `GET /api/publico/cupons` | Cupons com status `ativo` ou `acabando`. |
| `GET /api/publico/nichos` | Categorias que o app pode usar como filtro. |

## Filtros de `/ofertas`
| Parâmetro | Exemplo | Efeito |
|---|---|---|
| `nicho` | `tech` | Filtra por categoria. Os ids vêm de `/nichos`. |
| `loja` | `shopee` | Valores aceitos: `amazon`, `mercadolivre`, `shopee`, `aliexpress`. |
| `ate` / `de` | `ate=350` | Faixa de preço. É o filtro "Cabe no bolso". |
| `q` | `fone` | Busca no título, sem diferenciar acento nem maiúscula. |
| `ordem` | `recentes` (padrão), `desconto`, `em_queda`, `menor_preco` | `em_queda` traz só as ofertas com queda real de preço e deixa de fora os descontos suspeitos. |
| `pagina`, `limite` | `limite=20` | O limite máximo é 50. A resposta traz `total` e `tem_mais`. |

## Formato de cada oferta
```json
{
  "id": "ofr_...",
  "titulo": "Fone JBL Tune 520BT",
  "loja": "amazon",
  "loja_nome": "Amazon",
  "preco": 299,
  "preco_antigo": 399,
  "desconto_pct": 25,
  "cupom": "",
  "imagem_url": "https://...",
  "nichos": ["tech"],
  "publicada_em": "2026-12-20T20:51:23.220Z",
  "link": "https://SEU-DOMINIO/ir/ofr_...",
  "selos": {
    "menor_preco_90d": true,
    "desconto_real_pct": 25,
    "desconto_suspeito": false,
    "menor_90d": 299,
    "maior_90d": 410,
    "pontos_historico": 5
  }
}
```

Como ler esses campos:
- `link` é o botão "Pegar oferta". Ele conta o clique e redireciona para o link de afiliado. O link de afiliado nunca aparece direto na resposta.
- `desconto_real_pct` compara o preço atual com a **mediana dos últimos 90 dias**. Fica `null` quando há menos de 3 registros de preço.
- `desconto_suspeito` vale `true` quando a loja anuncia 20% ou mais, mas o desconto real é menor que um terço do anunciado. Nesse caso, provavelmente o preço "de" foi inflado.

## Segurança e operação
- **CORS:** a API libera `Access-Control-Allow-Origin: *`. Isso é seguro porque os dados são públicos e não há cookie nem credencial na chamada.
- **Limite de uso:** cada IP pode fazer 120 pedidos por minuto. Para mudar, use `PEGA_PUBLICO_LIMITE_MIN`. Atrás de um proxy, configure o proxy para **sobrescrever** o cabeçalho `X-Forwarded-For`.
- **Cache:** as respostas saem com `Cache-Control: public, max-age=30`. A rota de nichos usa 1 hora.
- **Host:** a checagem de Host continua valendo. Em produção, coloque o domínio em `NEXT_PUBLIC_APP_URL`. Esse valor também é usado para montar o `link`.
- **Campos que nunca saem:** `url_original`, `url_afiliado`, `texto_original`, `marca_id`, `fonte_id`, `cliques` e `hash_dedup`.

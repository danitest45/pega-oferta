// API publica (so leitura) para o app e sites de fora: ofertas publicadas, cupons e nichos.
// Nunca expoe dados internos (link original, texto bruto, marca, fonte, cliques, tokens).
import { NextResponse } from "next/server";
import { getDb, type Oferta } from "@/lib/db";
import { getDbV3, type Cupom } from "@/lib/db-v3";
import { NOMES_LOJAS, type LojaDetectada } from "@/lib/afiliado";
import { classificarNichos } from "@/lib/nichos";

/**
 * Status que contam como "publicada": aprovada (vai para app/grupos) ou ja enviada.
 * Com PEGA_PUBLICO_INCLUIR_NOVAS=1 o app tambem mostra as novas (coletadas, ainda sem revisao),
 * para quem quer o app alimentado sozinho. Descartadas e expiradas nunca aparecem.
 */
export const STATUS_PUBLICOS: readonly string[] =
  process.env.PEGA_PUBLICO_INCLUIR_NOVAS === "1"
    ? ["nova", "aprovada", "enviada"]
    : ["aprovada", "enviada"];
export const DIAS_HISTORICO = 90;

export interface PontoPreco {
  preco: number;
  em: string;
}

export interface SelosPreco {
  /** Preco atual e o menor visto nos ultimos 90 dias (precisa de 2+ registros). */
  menor_preco_90d: boolean;
  /** Desconto contra a mediana dos ultimos 90 dias (precisa de 3+ registros); null sem historico. */
  desconto_real_pct: number | null;
  /** Loja anuncia um desconto bem maior que o real (preco "de" inflado). */
  desconto_suspeito: boolean;
  /** Menor e maior preco registrados nos 90 dias. */
  menor_90d: number | null;
  maior_90d: number | null;
  pontos_historico: number;
}

export interface OfertaPublica {
  id: string;
  titulo: string;
  loja: string;
  loja_nome: string;
  preco: number;
  preco_antigo: number | null;
  desconto_pct: number | null;
  cupom: string;
  imagem_url: string;
  nichos: string[];
  publicada_em: string;
  /** Link rastreado (conta clique e redireciona para o link de afiliado). */
  link: string;
  selos: SelosPreco;
}

export interface CupomPublico {
  id: string;
  codigo: string;
  loja: string;
  loja_nome: string;
  descricao: string;
  valor_minimo: number;
  status: "ativo" | "acabando";
  validade: string;
  criado_em: string;
}

// ---------- URL base ----------

export function urlBase(req: Request): string {
  const env = (process.env.NEXT_PUBLIC_APP_URL || "").trim().replace(/\/+$/, "");
  if (env) return env.includes("://") ? env : `https://${env}`;
  return new URL(req.url).origin;
}

// ---------- historico de preco ----------

function mediana(valores: number[]): number {
  const v = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(v.length / 2);
  return v.length % 2 ? v[meio] : (v[meio - 1] + v[meio]) / 2;
}

/** Historico dos ultimos 90 dias de varios produtos de uma vez (chave: hash_dedup). */
export function historicoPorHash(hashes: string[]): Map<string, PontoPreco[]> {
  const mapa = new Map<string, PontoPreco[]>();
  const unicos = [...new Set(hashes.filter(Boolean))];
  if (unicos.length === 0) return mapa;
  const db = getDbV3();
  const desde = new Date(Date.now() - DIAS_HISTORICO * 86_400_000).toISOString();
  // SQLite aceita no maximo ~999 parametros; os lotes daqui sao bem menores.
  for (let i = 0; i < unicos.length; i += 500) {
    const lote = unicos.slice(i, i + 500);
    const linhas = db
      .prepare(
        `SELECT hash_dedup, preco, criado_em FROM historico_precos
         WHERE criado_em >= ? AND preco > 0 AND hash_dedup IN (${lote.map(() => "?").join(",")})
         ORDER BY criado_em ASC`
      )
      .all(desde, ...lote) as Array<{ hash_dedup: string; preco: number; criado_em: string }>;
    for (const l of linhas) {
      const lista = mapa.get(l.hash_dedup) ?? [];
      lista.push({ preco: l.preco, em: l.criado_em });
      mapa.set(l.hash_dedup, lista);
    }
  }
  return mapa;
}

export function calcularSelos(
  preco: number,
  descontoAnunciado: number | null,
  historico: PontoPreco[]
): SelosPreco {
  const precos = historico.map((p) => p.preco);
  const n = precos.length;
  const menor = n ? Math.min(...precos) : null;
  const maior = n ? Math.max(...precos) : null;

  let descontoReal: number | null = null;
  if (n >= 3 && preco > 0) {
    const ref = mediana(precos);
    descontoReal = ref > 0 ? Math.max(0, Math.round(((ref - preco) / ref) * 100)) : null;
  }

  const anunciado = descontoAnunciado ?? 0;
  const suspeito =
    descontoReal !== null && anunciado >= 20 && descontoReal < Math.max(5, anunciado / 3);

  return {
    menor_preco_90d: n >= 2 && preco > 0 && menor !== null && preco <= menor,
    desconto_real_pct: descontoReal,
    desconto_suspeito: suspeito,
    menor_90d: menor,
    maior_90d: maior,
    pontos_historico: n,
  };
}

// ---------- serializacao ----------

function nomeLoja(loja: string): string {
  return NOMES_LOJAS[loja as LojaDetectada] || loja || "Loja";
}

export function serializarOferta(o: Oferta, base: string, historico: PontoPreco[]): OfertaPublica {
  return {
    id: o.id,
    titulo: o.titulo,
    loja: o.loja,
    loja_nome: nomeLoja(o.loja),
    preco: o.preco,
    preco_antigo: o.preco_antigo,
    desconto_pct: o.desconto_pct,
    cupom: o.cupom || "",
    imagem_url: /^https:\/\//i.test(o.imagem_url || "") ? o.imagem_url : "",
    nichos: classificarNichos(o.titulo),
    publicada_em: o.enviada_em || o.criado_em,
    link: `${base}/ir/${encodeURIComponent(o.id)}`,
    selos: calcularSelos(o.preco, o.desconto_pct, historico),
  };
}

export function serializarCupom(c: Cupom): CupomPublico {
  return {
    id: c.id,
    codigo: c.codigo,
    loja: c.loja,
    loja_nome: nomeLoja(c.loja),
    descricao: c.descricao,
    valor_minimo: c.valor_minimo,
    status: c.status === "acabando" ? "acabando" : "ativo",
    validade: c.validade,
    criado_em: c.criado_em,
  };
}

/** Ofertas publicadas mais recentes (com link de afiliado), sem as de exemplo. */
export function ofertasPublicadas(limite: number): Oferta[] {
  return getDb()
    .prepare(
      `SELECT * FROM ofertas
       WHERE status IN (${STATUS_PUBLICOS.map(() => "?").join(",")})
         AND exemplo = 0 AND url_afiliado != ''
       ORDER BY COALESCE(enviada_em, criado_em) DESC
       LIMIT ?`
    )
    .all(...STATUS_PUBLICOS, limite) as unknown as Oferta[];
}

export function ofertaPublicadaPorId(id: string): Oferta | undefined {
  return getDb()
    .prepare(
      `SELECT * FROM ofertas
       WHERE id = ? AND status IN (${STATUS_PUBLICOS.map(() => "?").join(",")})
         AND exemplo = 0 AND url_afiliado != ''`
    )
    .get(id, ...STATUS_PUBLICOS) as unknown as Oferta | undefined;
}

export function cuponsPublicos(limite: number): Cupom[] {
  return getDbV3()
    .prepare(
      "SELECT * FROM cupons WHERE status IN ('ativo', 'acabando') ORDER BY criado_em DESC LIMIT ?"
    )
    .all(limite) as unknown as Cupom[];
}

// ---------- limite de pedidos por IP (memoria) ----------

const JANELA_MS = 60_000;
const MAX_POR_JANELA = Number(process.env.PEGA_PUBLICO_LIMITE_MIN || 120);
const contagem = new Map<string, { inicio: number; total: number }>();

function ipDoPedido(req: Request): string {
  // Atras de proxy (Caddy/Nginx) o IP real vem no x-forwarded-for; configure o proxy para sobrescreve-lo.
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return req.headers.get("x-real-ip")?.trim() || "local";
}

export function estourouLimite(req: Request): boolean {
  const agora = Date.now();
  const ip = ipDoPedido(req);
  const atual = contagem.get(ip);
  if (!atual || agora - atual.inicio > JANELA_MS) {
    contagem.set(ip, { inicio: agora, total: 1 });
    if (contagem.size > 5000) {
      for (const [k, v] of contagem) if (agora - v.inicio > JANELA_MS) contagem.delete(k);
    }
    return false;
  }
  atual.total += 1;
  return atual.total > MAX_POR_JANELA;
}

// ---------- resposta ----------

const CABECALHOS_CORS = {
  // Dados publicos, sem cookie nem credencial: liberar qualquer origem e seguro.
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

export function respostaPublica(dados: unknown, status = 200, cacheSeg = 30) {
  return NextResponse.json(dados, {
    status,
    headers: {
      ...CABECALHOS_CORS,
      "Cache-Control": status === 200 ? `public, max-age=${cacheSeg}, s-maxage=${cacheSeg}` : "no-store",
    },
  });
}

export function respostaPreflight() {
  return new NextResponse(null, { status: 204, headers: CABECALHOS_CORS });
}

/** Checagem comum das rotas publicas: limite por IP. Retorna uma resposta de erro ou null. */
export function barrarPedido(req: Request) {
  if (estourouLimite(req)) {
    return respostaPublica({ erro: "Muitos pedidos. Tente de novo em um minuto." }, 429);
  }
  return null;
}

export function numeroParam(valor: string | null, padrao: number, min: number, max: number): number {
  if (valor === null || valor.trim() === "") return padrao;
  const n = Number(valor);
  if (!Number.isFinite(n)) return padrao;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

import {
  barrarPedido,
  historicoPorHash,
  numeroParam,
  ofertasPublicadas,
  respostaPreflight,
  respostaPublica,
  serializarOferta,
  urlBase,
  type OfertaPublica,
} from "@/lib/publico";

export const dynamic = "force-dynamic";

const ORDENS = ["recentes", "desconto", "em_queda", "menor_preco"] as const;
type Ordem = (typeof ORDENS)[number];
const JANELA = 500; // ofertas recentes consideradas nos filtros

function normalizar(t: string) {
  return t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/**
 * GET /api/publico/ofertas
 *   ?nicho=tech&loja=shopee&ate=350&de=50&q=fone&ordem=recentes|desconto|em_queda|menor_preco
 *   &pagina=1&limite=20 (max 50)
 */
export async function GET(req: Request) {
  const barrado = barrarPedido(req);
  if (barrado) return barrado;

  const p = new URL(req.url).searchParams;
  const nicho = (p.get("nicho") || "").trim();
  const loja = (p.get("loja") || "").trim().toLowerCase();
  const ate = p.has("ate") ? numeroParam(p.get("ate"), 0, 0, 1_000_000) : null;
  const de = p.has("de") ? numeroParam(p.get("de"), 0, 0, 1_000_000) : null;
  const busca = normalizar((p.get("q") || "").trim()).slice(0, 80);
  const ordemParam = (p.get("ordem") || "recentes") as Ordem;
  const ordem: Ordem = ORDENS.includes(ordemParam) ? ordemParam : "recentes";
  const pagina = numeroParam(p.get("pagina"), 1, 1, 1000);
  const limite = numeroParam(p.get("limite"), 20, 1, 50);

  const brutas = ofertasPublicadas(JANELA);
  const historico = historicoPorHash(brutas.map((o) => o.hash_dedup));
  const base = urlBase(req);

  let lista: OfertaPublica[] = brutas.map((o) =>
    serializarOferta(o, base, historico.get(o.hash_dedup) ?? [])
  );

  if (nicho) lista = lista.filter((o) => o.nichos.includes(nicho));
  if (loja) lista = lista.filter((o) => o.loja === loja);
  if (ate !== null) lista = lista.filter((o) => o.preco > 0 && o.preco <= ate);
  if (de !== null) lista = lista.filter((o) => o.preco >= de);
  if (busca) lista = lista.filter((o) => normalizar(o.titulo).includes(busca));

  if (ordem === "desconto") {
    lista.sort((a, b) => (b.desconto_pct ?? 0) - (a.desconto_pct ?? 0));
  } else if (ordem === "em_queda") {
    lista = lista.filter(
      (o) => !o.selos.desconto_suspeito && ((o.selos.desconto_real_pct ?? 0) > 0 || o.selos.menor_preco_90d)
    );
    lista.sort((a, b) => (b.selos.desconto_real_pct ?? 0) - (a.selos.desconto_real_pct ?? 0));
  } else if (ordem === "menor_preco") {
    lista.sort((a, b) => a.preco - b.preco);
  }

  const total = lista.length;
  const inicio = (pagina - 1) * limite;
  return respostaPublica({
    ofertas: lista.slice(inicio, inicio + limite),
    pagina,
    limite,
    total,
    tem_mais: inicio + limite < total,
  });
}

export function OPTIONS() {
  return respostaPreflight();
}

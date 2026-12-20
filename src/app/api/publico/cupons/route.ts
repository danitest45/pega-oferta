import {
  barrarPedido,
  cuponsPublicos,
  numeroParam,
  respostaPreflight,
  respostaPublica,
  serializarCupom,
} from "@/lib/publico";

export const dynamic = "force-dynamic";

/** GET /api/publico/cupons?loja=shopee&limite=50: cupons ativos ou acabando. */
export async function GET(req: Request) {
  const barrado = barrarPedido(req);
  if (barrado) return barrado;

  const p = new URL(req.url).searchParams;
  const loja = (p.get("loja") || "").trim().toLowerCase();
  const limite = numeroParam(p.get("limite"), 50, 1, 100);

  let cupons = cuponsPublicos(200).map(serializarCupom);
  if (loja) cupons = cupons.filter((c) => c.loja === loja);
  return respostaPublica({ cupons: cupons.slice(0, limite) });
}

export function OPTIONS() {
  return respostaPreflight();
}

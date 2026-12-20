import { NICHOS } from "@/lib/nichos";
import { barrarPedido, respostaPreflight, respostaPublica } from "@/lib/publico";

export const dynamic = "force-dynamic";

/** GET /api/publico/nichos: categorias para filtro (id e nome). */
export async function GET(req: Request) {
  const barrado = barrarPedido(req);
  if (barrado) return barrado;
  return respostaPublica({ nichos: NICHOS.map((n) => ({ id: n.id, nome: n.nome })) }, 200, 3600);
}

export function OPTIONS() {
  return respostaPreflight();
}

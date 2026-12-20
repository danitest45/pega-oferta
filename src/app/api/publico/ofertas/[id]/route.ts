import {
  barrarPedido,
  historicoPorHash,
  ofertaPublicadaPorId,
  respostaPreflight,
  respostaPublica,
  serializarOferta,
  urlBase,
} from "@/lib/publico";

export const dynamic = "force-dynamic";

/** GET /api/publico/ofertas/:id: a oferta com o historico de preco dos ultimos 90 dias. */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const barrado = barrarPedido(req);
  if (barrado) return barrado;

  const { id } = await context.params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return respostaPublica({ erro: "Oferta nao encontrada." }, 404);

  const oferta = ofertaPublicadaPorId(id);
  if (!oferta) return respostaPublica({ erro: "Oferta nao encontrada." }, 404);

  const historico = historicoPorHash([oferta.hash_dedup]).get(oferta.hash_dedup) ?? [];
  return respostaPublica({
    oferta: serializarOferta(oferta, urlBase(req), historico),
    historico,
  });
}

export function OPTIONS() {
  return respostaPreflight();
}

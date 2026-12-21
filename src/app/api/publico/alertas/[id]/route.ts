import { apagarAlerta, tokenValido } from "@/lib/alertas";
import { estourouLimite } from "@/lib/publico";
import { preflight, resposta, tokenDoCabecalho } from "../resposta";

export const dynamic = "force-dynamic";

/** DELETE /api/publico/alertas/:id (cabecalho X-Alerta-Token): apaga um alerta deste aparelho. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (estourouLimite(req)) return resposta({ erro: "Muitos pedidos. Tente de novo em um minuto." }, 429);
  const token = tokenDoCabecalho(req);
  if (!tokenValido(token)) return resposta({ erro: "Token invalido." }, 400);
  const { id } = await params;
  if (!apagarAlerta(token, id)) return resposta({ erro: "Alerta nao encontrado." }, 404);
  return resposta({ ok: true });
}

export function OPTIONS() {
  return preflight();
}

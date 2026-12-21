import {
  alertasDoToken,
  apagarToken,
  criarAlerta,
  criouDemais,
  lerNovoAlerta,
  MAX_ALERTAS_POR_TOKEN,
  serializarAlerta,
  tokenValido,
} from "@/lib/alertas";
import { estourouLimite } from "@/lib/publico";
import { preflight, resposta, tokenDoCabecalho } from "./resposta";

export const dynamic = "force-dynamic";

const MUITOS = { erro: "Muitos pedidos. Tente de novo em um minuto." };

/** GET /api/publico/alertas (cabecalho X-Alerta-Token): alertas deste aparelho. */
export async function GET(req: Request) {
  if (estourouLimite(req)) return resposta(MUITOS, 429);
  const token = tokenDoCabecalho(req);
  if (!tokenValido(token)) return resposta({ erro: "Token invalido." }, 400);
  return resposta({ alertas: alertasDoToken(token).map(serializarAlerta), limite: MAX_ALERTAS_POR_TOKEN });
}

/** POST /api/publico/alertas {token, plataforma, termo?, nicho?, loja?}: cria um alerta. */
export async function POST(req: Request) {
  if (estourouLimite(req)) return resposta(MUITOS, 429);
  const tamanho = Number(req.headers.get("content-length") || 0);
  if (tamanho > 8192) return resposta({ erro: "Pedido grande demais." }, 413);
  const corpo = await req.json().catch(() => null);
  const novo = lerNovoAlerta(corpo);
  if (typeof novo === "string") return resposta({ erro: novo }, 400);
  if (criouDemais(novo.token)) return resposta(MUITOS, 429);
  const alerta = criarAlerta(novo);
  if (alerta === "limite") return resposta({ erro: `Limite de ${MAX_ALERTAS_POR_TOKEN} alertas por aparelho.` }, 409);
  return resposta({ alerta: serializarAlerta(alerta) }, 201);
}

/** DELETE /api/publico/alertas (cabecalho X-Alerta-Token): apaga todos os alertas deste aparelho. */
export async function DELETE(req: Request) {
  if (estourouLimite(req)) return resposta(MUITOS, 429);
  const token = tokenDoCabecalho(req);
  if (!tokenValido(token)) return resposta({ erro: "Token invalido." }, 400);
  apagarToken(token);
  return resposta({ ok: true });
}

export function OPTIONS() {
  return preflight();
}

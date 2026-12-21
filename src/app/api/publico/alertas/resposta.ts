import { NextResponse } from "next/server";

// O app chama de qualquer origem (Capacitor, navegador). Sem cookie: o token do aparelho vai no cabecalho.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Alerta-Token",
  "Access-Control-Max-Age": "86400",
};

export function resposta(dados: unknown, status = 200) {
  return NextResponse.json(dados, { status, headers: { ...CORS, "Cache-Control": "no-store" } });
}

export function preflight() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export function tokenDoCabecalho(req: Request): string {
  return (req.headers.get("x-alerta-token") || "").trim();
}

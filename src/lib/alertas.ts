// Alertas de oferta do app (push pela Firebase Cloud Messaging, API HTTP v1).
//
// O aparelho se identifica so pelo token FCM. Nada de IP, nome ou e-mail: a tabela guarda o token,
// a plataforma e o que a pessoa quer acompanhar (palavra, nicho, loja).
//
// Regras de envio:
// - no maximo 1 push por oferta por aparelho;
// - no maximo PEGA_ALERTAS_TETO_DIA (5) pushes por aparelho por dia;
// - nada entre 22h e 8h (fuso PEGA_ALERTAS_FUSO, padrao America/Sao_Paulo);
// - token que a FCM diz que morreu (UNREGISTERED) e apagado com os alertas dele.
//
// A conta de servico do Firebase fica so na maquina do motor, fora do git:
// PEGA_FCM_CONTA ou GOOGLE_APPLICATION_CREDENTIALS=/caminho/conta.json (padrao: dados/firebase-conta.json).
// Sem ela, os alertas sao gravados normalmente, mas nenhum push sai.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getDb, gerarId } from "@/lib/db";
import { LOJAS_OFICIAIS, NOMES_LOJAS, type LojaDetectada } from "@/lib/afiliado";
import { classificarNichos, NICHOS_POR_ID } from "@/lib/nichos";
import { STATUS_PUBLICOS } from "@/lib/publico";

export const MAX_ALERTAS_POR_TOKEN = 20;
const TETO_DIA = Number(process.env.PEGA_ALERTAS_TETO_DIA || 5);
const FUSO = process.env.PEGA_ALERTAS_FUSO || "America/Sao_Paulo";
const HORA_SILENCIO_INICIO = 22;
const HORA_SILENCIO_FIM = 8;
/** Oferta mais velha que isso nao vira push (ex.: as que chegaram de madrugada). */
const JANELA_OFERTA_MS = 6 * 3_600_000;

export interface Alerta {
  id: string;
  token: string;
  plataforma: "android" | "ios" | "web";
  termo: string;
  nicho: string;
  loja: string;
  criado_em: string;
  ultimo_envio: string | null;
}

export interface AlertaPublico {
  id: string;
  termo: string;
  nicho: string;
  loja: string;
  criado_em: string;
}

let pronto = false;

export function getDbAlertas() {
  const db = getDb();
  if (pronto) return db;
  db.exec(`
    CREATE TABLE IF NOT EXISTS alertas (
      id TEXT PRIMARY KEY,
      token TEXT NOT NULL,
      plataforma TEXT NOT NULL,
      termo TEXT NOT NULL DEFAULT '',
      nicho TEXT NOT NULL DEFAULT '',
      loja TEXT NOT NULL DEFAULT '',
      criado_em TEXT NOT NULL,
      ultimo_envio TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_alertas_token ON alertas(token);
    CREATE TABLE IF NOT EXISTS alertas_envios (
      token TEXT NOT NULL,
      oferta_id TEXT NOT NULL,
      enviado_em TEXT NOT NULL,
      PRIMARY KEY (token, oferta_id)
    );
    CREATE INDEX IF NOT EXISTS idx_alertas_envios_em ON alertas_envios(enviado_em);
    CREATE TABLE IF NOT EXISTS alertas_estado (
      chave TEXT PRIMARY KEY,
      valor TEXT NOT NULL
    );
  `);
  pronto = true;
  return db;
}

// ---------- validacao ----------

/** Normaliza para comparar: minusculas, sem acento, so letras/numeros e espacos. */
export function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function tokenValido(token: unknown): token is string {
  return typeof token === "string" && token.length >= 20 && token.length <= 4096 && /^[A-Za-z0-9:_\-.]+$/.test(token);
}

export type NovoAlerta = { token: string; plataforma: Alerta["plataforma"]; termo: string; nicho: string; loja: string };

/** Valida o corpo do POST. Retorna o alerta limpo ou a mensagem de erro. */
export function lerNovoAlerta(corpo: unknown): NovoAlerta | string {
  if (!corpo || typeof corpo !== "object") return "Corpo invalido.";
  const c = corpo as Record<string, unknown>;
  if (!tokenValido(c.token)) return "Token invalido.";
  const plataforma = c.plataforma === "ios" || c.plataforma === "android" || c.plataforma === "web" ? c.plataforma : null;
  if (!plataforma) return "Plataforma invalida.";
  const termo = typeof c.termo === "string" ? c.termo.replace(/\s+/g, " ").trim().slice(0, 40) : "";
  const nicho = typeof c.nicho === "string" ? c.nicho.trim() : "";
  const loja = typeof c.loja === "string" ? c.loja.trim().toLowerCase() : "";
  if (termo && normalizar(termo).length < 2) return "Palavra muito curta.";
  if (nicho && !NICHOS_POR_ID.has(nicho)) return "Categoria desconhecida.";
  if (loja && !(LOJAS_OFICIAIS as readonly string[]).includes(loja)) return "Loja desconhecida.";
  if (!termo && !nicho) return "Diga uma palavra ou escolha uma categoria.";
  return { token: c.token as string, plataforma, termo, nicho, loja };
}

// ---------- CRUD ----------

export function serializarAlerta(a: Alerta): AlertaPublico {
  return { id: a.id, termo: a.termo, nicho: a.nicho, loja: a.loja, criado_em: a.criado_em };
}

export function alertasDoToken(token: string): Alerta[] {
  return getDbAlertas()
    .prepare("SELECT * FROM alertas WHERE token = ? ORDER BY criado_em DESC")
    .all(token) as unknown as Alerta[];
}

export function criarAlerta(n: NovoAlerta): Alerta | "limite" {
  const db = getDbAlertas();
  const existentes = alertasDoToken(n.token);
  const igual = existentes.find(
    (a) => normalizar(a.termo) === normalizar(n.termo) && a.nicho === n.nicho && a.loja === n.loja
  );
  if (igual) return igual;
  if (existentes.length >= MAX_ALERTAS_POR_TOKEN) return "limite";
  const alerta: Alerta = { id: gerarId("alr"), criado_em: new Date().toISOString(), ultimo_envio: null, ...n };
  db.prepare(
    "INSERT INTO alertas (id, token, plataforma, termo, nicho, loja, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run(alerta.id, alerta.token, alerta.plataforma, alerta.termo, alerta.nicho, alerta.loja, alerta.criado_em);
  // O aparelho pode ter trocado de plataforma ou reinstalado: mantem todos os alertas dele coerentes.
  db.prepare("UPDATE alertas SET plataforma = ? WHERE token = ?").run(n.plataforma, n.token);
  return alerta;
}

export function apagarAlerta(token: string, id: string): boolean {
  const r = getDbAlertas().prepare("DELETE FROM alertas WHERE token = ? AND id = ?").run(token, id);
  return Number(r.changes) > 0;
}

/** Apaga tudo de um aparelho (token morto ou pedido do usuario). */
export function apagarToken(token: string) {
  const db = getDbAlertas();
  db.prepare("DELETE FROM alertas WHERE token = ?").run(token);
  db.prepare("DELETE FROM alertas_envios WHERE token = ?").run(token);
}

// ---------- limite de criacao por token (memoria) ----------

const criacoes = new Map<string, number[]>();

/** No maximo 30 criacoes por hora por aparelho, alem do limite por IP das rotas publicas. */
export function criouDemais(token: string): boolean {
  const agora = Date.now();
  const lista = (criacoes.get(token) ?? []).filter((t) => agora - t < 3_600_000);
  lista.push(agora);
  criacoes.set(token, lista);
  if (criacoes.size > 5000) {
    for (const [k, v] of criacoes) if (!v.some((t) => agora - t < 3_600_000)) criacoes.delete(k);
  }
  return lista.length > 30;
}

// ---------- casamento oferta x alerta ----------

export function alertaCasa(a: Pick<Alerta, "termo" | "nicho" | "loja">, titulo: string, loja: string, nichos: string[]): boolean {
  if (a.loja && a.loja !== loja) return false;
  if (a.nicho && !nichos.includes(a.nicho)) return false;
  if (a.termo) {
    const t = ` ${normalizar(titulo)} `;
    const palavras = normalizar(a.termo).split(" ").filter(Boolean);
    // Todas as palavras, cada uma como comeco de palavra ("tenis" casa "tenis", nao "atenis").
    if (!palavras.every((p) => t.includes(` ${p}`))) return false;
  }
  return true;
}

function horaLocal(d = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: FUSO, hour: "numeric", hourCycle: "h23" }).format(d));
}

export function emSilencio(d = new Date()): boolean {
  const h = horaLocal(d);
  return h >= HORA_SILENCIO_INICIO || h < HORA_SILENCIO_FIM;
}

/** Inicio do dia de hoje no fuso, em ISO (para contar o teto diario). */
function inicioDoDia(d = new Date()): string {
  const partes = new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  // Diferenca do fuso em relacao a UTC, calculada para a data de hoje.
  const utc = new Date(`${partes}T00:00:00Z`);
  const local = new Date(utc.toLocaleString("en-US", { timeZone: FUSO }));
  const offset = utc.getTime() - local.getTime();
  return new Date(utc.getTime() + offset).toISOString();
}

// ---------- FCM HTTP v1 ----------

type ContaServico = { project_id: string; client_email: string; private_key: string };

let conta: ContaServico | null | undefined;
let acesso: { token: string; expira: number } | null = null;
let avisouSemConta = false;

function lerConta(): ContaServico | null {
  if (conta !== undefined) return conta;
  const dir = process.env.PEGA_DADOS_DIR || path.join(process.cwd(), "dados");
  const arquivo =
    process.env.PEGA_FCM_CONTA || process.env.GOOGLE_APPLICATION_CREDENTIALS || path.join(dir, "firebase-conta.json");
  try {
    const json = JSON.parse(fs.readFileSync(arquivo, "utf8"));
    conta = json.project_id && json.client_email && json.private_key ? json : null;
  } catch {
    conta = null;
  }
  return conta ?? null;
}

function base64url(dados: Buffer | string) {
  return Buffer.from(dados).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function tokenDeAcesso(c: ContaServico): Promise<string> {
  if (acesso && acesso.expira > Date.now() + 60_000) return acesso.token;
  const agora = Math.floor(Date.now() / 1000);
  const cabecalho = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const corpo = base64url(
    JSON.stringify({
      iss: c.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: agora,
      exp: agora + 3600,
    })
  );
  const assinatura = base64url(crypto.sign("RSA-SHA256", Buffer.from(`${cabecalho}.${corpo}`), c.private_key));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${cabecalho}.${corpo}.${assinatura}`,
    }),
  });
  if (!res.ok) throw new Error(`OAuth da FCM recusou (${res.status})`);
  const out = (await res.json()) as { access_token: string; expires_in: number };
  acesso = { token: out.access_token, expira: Date.now() + out.expires_in * 1000 };
  return acesso.token;
}

type Push = { titulo: string; corpo: string; ofertaId: string; imagem?: string };

/** Envia um push. "morto" = token nao existe mais (apagar). */
export async function enviarPush(token: string, p: Push): Promise<"ok" | "morto" | "erro"> {
  const c = lerConta();
  if (!c) return "erro";
  const acessoFcm = await tokenDeAcesso(c);
  const rota = `/oferta/?id=${encodeURIComponent(p.ofertaId)}`;
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${c.project_id}/messages:send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${acessoFcm}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        token,
        notification: { title: p.titulo, body: p.corpo, ...(p.imagem ? { image: p.imagem } : {}) },
        data: { oferta_id: p.ofertaId, rota },
        android: { priority: "high", notification: { channel_id: "alertas", color: "#E0185A" } },
        apns: { payload: { aps: { sound: "default" } } },
      },
    }),
  });
  if (res.ok) return "ok";
  const erro = (await res.json().catch(() => ({}))) as { error?: { status?: string; details?: Array<{ errorCode?: string }> } };
  const codigos = [erro.error?.status, ...(erro.error?.details ?? []).map((d) => d.errorCode)];
  if (codigos.includes("UNREGISTERED") || (res.status === 404 && codigos.includes("NOT_FOUND"))) return "morto";
  // Token malformado tambem nunca vai funcionar.
  if (codigos.includes("INVALID_ARGUMENT") && /registration token/i.test(JSON.stringify(erro))) return "morto";
  return "erro";
}

// ---------- rodada ----------

type OfertaLinha = { id: string; titulo: string; loja: string; preco: number; imagem_url: string; quando: string };

function formatarPreco(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function lerEstado(chave: string): string | null {
  const r = getDbAlertas().prepare("SELECT valor FROM alertas_estado WHERE chave = ?").get(chave) as { valor: string } | undefined;
  return r?.valor ?? null;
}

function gravarEstado(chave: string, valor: string) {
  getDbAlertas()
    .prepare("INSERT INTO alertas_estado (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor")
    .run(chave, valor);
}

let rodando = false;

/** Compara as ofertas publicadas desde a ultima rodada com os alertas e manda os pushes. */
export async function rodadaDeAlertas(agora = new Date()): Promise<{ enviados: number; mortos: number }> {
  if (rodando) return { enviados: 0, mortos: 0 };
  rodando = true;
  try {
    const db = getDbAlertas();
    if (!lerConta()) {
      if (!avisouSemConta) {
        console.log("[alertas] sem conta de servico do Firebase (PEGA_FCM_CONTA, GOOGLE_APPLICATION_CREDENTIALS ou dados/firebase-conta.json): pushes desligados");
        avisouSemConta = true;
      }
      return { enviados: 0, mortos: 0 };
    }
    // De madrugada nao manda nada, e o ponteiro fica parado ate as 8h.
    if (emSilencio(agora)) return { enviados: 0, mortos: 0 };

    const ponteiro = lerEstado("ponteiro") ?? agora.toISOString();
    const desde = new Date(Math.max(Date.parse(ponteiro), agora.getTime() - JANELA_OFERTA_MS)).toISOString();
    const ofertas = db
      .prepare(
        `SELECT id, titulo, loja, preco, imagem_url, COALESCE(enviada_em, criado_em) AS quando FROM ofertas
         WHERE status IN (${STATUS_PUBLICOS.map(() => "?").join(",")})
           AND exemplo = 0 AND url_afiliado != '' AND COALESCE(enviada_em, criado_em) > ?
         ORDER BY quando ASC LIMIT 200`
      )
      .all(...STATUS_PUBLICOS, desde) as unknown as OfertaLinha[];
    if (ofertas.length === 0) {
      gravarEstado("ponteiro", lerEstado("ponteiro") ? ponteiro : agora.toISOString());
      return { enviados: 0, mortos: 0 };
    }

    const alertas = db.prepare("SELECT * FROM alertas").all() as unknown as Alerta[];
    const hoje = inicioDoDia(agora);
    const contarHoje = db.prepare("SELECT COUNT(*) AS n FROM alertas_envios WHERE token = ? AND enviado_em >= ?");
    const jaEnviou = db.prepare("SELECT 1 FROM alertas_envios WHERE token = ? AND oferta_id = ?");
    const registrar = db.prepare("INSERT OR IGNORE INTO alertas_envios (token, oferta_id, enviado_em) VALUES (?, ?, ?)");
    const marcar = db.prepare("UPDATE alertas SET ultimo_envio = ? WHERE id = ?");
    const mortos = new Set<string>();
    let enviados = 0;

    for (const o of ofertas) {
      const nichos = classificarNichos(o.titulo);
      const porToken = new Map<string, Alerta>();
      for (const a of alertas) {
        if (mortos.has(a.token) || porToken.has(a.token)) continue;
        if (alertaCasa(a, o.titulo, o.loja, nichos)) porToken.set(a.token, a);
      }
      for (const [token, a] of porToken) {
        if (jaEnviou.get(token, o.id)) continue;
        const { n } = contarHoje.get(token, hoje) as { n: number };
        if (n >= TETO_DIA) continue;
        const nomeLoja = NOMES_LOJAS[o.loja as LojaDetectada] || "loja";
        const motivo = a.termo || NICHOS_POR_ID.get(a.nicho)?.nome || "seu alerta";
        const r = await enviarPush(token, {
          titulo: `Apareceu: ${motivo}`,
          corpo: `${o.titulo.slice(0, 90)} por ${formatarPreco(o.preco)} (${nomeLoja})`,
          ofertaId: o.id,
          imagem: /^https:\/\//i.test(o.imagem_url || "") ? o.imagem_url : undefined,
        }).catch(() => "erro" as const);
        if (r === "morto") {
          mortos.add(token);
          apagarToken(token);
        } else if (r === "ok") {
          const em = new Date(Math.max(Date.now(), agora.getTime())).toISOString();
          registrar.run(token, o.id, em);
          marcar.run(em, a.id);
          enviados += 1;
        }
      }
    }

    gravarEstado("ponteiro", ofertas[ofertas.length - 1].quando);
    // Registro de envios so precisa do dia de hoje e de alguns dias para nao repetir oferta.
    db.prepare("DELETE FROM alertas_envios WHERE enviado_em < ?").run(new Date(agora.getTime() - 30 * 86_400_000).toISOString());
    if (enviados || mortos.size) console.log(`[alertas] ${enviados} push(es), ${mortos.size} aparelho(s) removido(s)`);
    return { enviados, mortos: mortos.size };
  } finally {
    rodando = false;
  }
}

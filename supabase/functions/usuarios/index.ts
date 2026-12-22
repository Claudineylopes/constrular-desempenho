import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const DOMINIO = "@constrular.local";
const limpaUsuario = (u: string) => String(u || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9._-]/g, "");
const lePapel = (p: string) => (p === "admin" || p === "geral") ? p : "gerente";

// envia uma notificação a todos os aparelhos inscritos dos usuários informados
async function enviaPush(admin: ReturnType<typeof createClient>, ids: string[], body: string) {
  if (!ids.length) return 0;
  const { data: subs } = await admin.from("push_subs").select("endpoint, sub").in("user_id", ids);
  if (!subs?.length) return 0;
  const { data: seg } = await admin.from("app_segredos").select("valor").eq("nome", "vapid").maybeSingle();
  if (!seg) throw new Error("Chave de notificação não configurada.");
  const vapid = await webpush.importVapidKeys(JSON.parse(seg.valor as string));
  const app = await webpush.ApplicationServer.new({ contactInformation: "mailto:avisos@constrular.local", vapidKeys: vapid });
  const msg = JSON.stringify({ title: "Constrular", body });
  let enviados = 0;
  for (const s of subs) {
    try { await app.subscribe(s.sub as webpush.PushSubscription).pushTextMessage(msg, { ttl: 86400 }); enviados++; }
    catch (e) {
      if (e instanceof webpush.PushMessageError && e.isGone()) await admin.from("push_subs").delete().eq("endpoint", s.endpoint);
      else console.log("push falhou", String(e));
    }
  }
  return enviados;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const token = (req.headers.get("Authorization") || "").replace("Bearer ", "");
    const { data: quem, error: eu } = await admin.auth.getUser(token);
    if (eu || !quem?.user) return resp({ erro: "Sessão inválida. Entre de novo." }, 401);
    const { data: perfil } = await admin.from("perfis").select("papel, loja").eq("user_id", quem.user.id).maybeSingle();
    const ehAdmin = perfil?.papel === "admin", ehGerente = perfil?.papel === "gerente" && !!perfil?.loja;
    const b = await req.json();

    // ----- vendedor marcou "Ok, li": registra a leitura e avisa o(s) gerente(s) da loja -----
    if (b.acao === "lido") {
      const { data: eu2 } = await admin.from("perfis").select("nome, loja, vendedor_id").eq("user_id", quem.user.id).maybeSingle();
      if (perfil?.papel !== "vendedor" || !eu2?.vendedor_id) return resp({ erro: "Só o vendedor marca como lido." }, 403);
      const itens = (Array.isArray(b.itens) ? b.itens : []).slice(0, 50);
      const agora = new Date().toISOString();
      let notas = 0, convs = 0;
      for (const it of itens) {
        const { data: c } = await admin.from("conversas").select("id, loja, data").eq("id", String(it.id)).maybeSingle();
        const d = (c?.data || {}) as Record<string, unknown>;
        if (!c || d.vendedorId !== eu2.vendedor_id || d.privada || d.tipo === "ciente") continue;
        await admin.from("conversas").update({ data: { ...d, lidoEm: agora, lidoHash: String(it.h || "") } }).eq("id", c.id);
        if (d.tipo === "nota") notas++; else convs++;
      }
      if (notas + convs) {
        const { data: gs } = await admin.from("perfis").select("user_id").eq("papel", "gerente").eq("loja", eu2.loja);
        const o = [notas ? (notas > 1 ? notas + " anotações" : "a anotação") : "", convs ? (convs > 1 ? convs + " conversas" : "a conversa") : ""].filter(Boolean).join(" e ");
        await enviaPush(admin, (gs || []).map((g) => g.user_id), (eu2.nome || "O vendedor") + " leu " + o + ".");
      }
      return resp({ ok: true, lidoEm: agora });
    }

    // ----- notificação no celular do vendedor (conversa/anotação nova ou alterada) -----
    if (b.acao === "avisar") {
      if (!ehAdmin && !ehGerente && perfil?.papel !== "geral") return resp({ erro: "Sem permissão." }, 403);
      const { data: c } = await admin.from("conversas").select("loja, data").eq("id", b.id).maybeSingle();
      const d = (c?.data || {}) as Record<string, unknown>;
      if (!c || d.privada || d.tipo === "ciente" || !d.vendedorId) return resp({ ok: true, enviados: 0 });
      if (ehGerente && !ehAdmin && c.loja !== perfil!.loja) return resp({ erro: "Esse vendedor não é da sua loja." }, 403);
      const { data: us } = await admin.from("perfis").select("user_id").eq("vendedor_id", d.vendedorId as string);
      const ids = (us || []).map((u) => u.user_id);
      const enviados = await enviaPush(admin, ids, d.tipo === "nota" ? "Seu gerente deixou uma anotação para você." : "Seu gerente registrou uma conversa com você.");
      return resp({ ok: true, enviados });
    }

    // ----- acesso dos vendedores (admin ou gerente da loja do vendedor) -----
    if (["listarVend", "criarVend", "senhaVend", "removerVend", "testePush"].includes(b.acao)) {
      if (!ehAdmin && !ehGerente) return resp({ erro: "Só o administrador ou o gerente da loja podem mexer no acesso dos vendedores." }, 403);
      const podeLoja = (lj: string | null) => ehAdmin || (!!lj && lj === perfil!.loja);
      if (b.acao === "listarVend") {
        let q = admin.from("perfis").select("user_id, nome, usuario, loja, vendedor_id").eq("papel", "vendedor");
        if (!ehAdmin) q = q.eq("loja", perfil!.loja);
        const { data, error } = await q;
        if (error) return resp({ erro: error.message }, 400);
        const { data: ps } = await admin.from("push_subs").select("user_id").in("user_id", (data || []).map((u) => u.user_id));
        const usuarios = (data || []).map((u) => ({ ...u, push: (ps || []).filter((p) => p.user_id === u.user_id).length }));
        return resp({ usuarios });
      }
      if (b.acao === "criarVend") {
        const usuario = limpaUsuario(b.usuario);
        if (!usuario || !b.vendedor_id || !b.senha || String(b.senha).length < 6) return resp({ erro: "Preencha o usuário e uma senha de pelo menos 6 caracteres." }, 400);
        const { data: v } = await admin.from("vendedores").select("id, loja, data").eq("id", b.vendedor_id).maybeSingle();
        if (!v) return resp({ erro: "Vendedor não encontrado." }, 404);
        if (!podeLoja(v.loja)) return resp({ erro: "Você só pode criar acesso para vendedores da sua loja." }, 403);
        const { data: ja } = await admin.from("perfis").select("usuario").eq("vendedor_id", v.id).maybeSingle();
        if (ja) return resp({ erro: "Esse vendedor já tem acesso (usuário " + ja.usuario + ")." }, 400);
        const { data: novo, error } = await admin.auth.admin.createUser({ email: usuario + DOMINIO, password: b.senha, email_confirm: true });
        if (error) return resp({ erro: error.message.includes("already") ? "Esse usuário já existe. Escolha outro." : error.message }, 400);
        const nome = (v.data && (v.data as Record<string, string>).nome) || usuario;
        const { error: e2 } = await admin.from("perfis").insert({ user_id: novo.user.id, nome, usuario, papel: "vendedor", loja: v.loja, vendedor_id: v.id });
        if (e2) { await admin.auth.admin.deleteUser(novo.user.id); return resp({ erro: e2.message }, 400); }
        return resp({ ok: true, usuario, user_id: novo.user.id });
      }
      const { data: alvo } = await admin.from("perfis").select("papel, loja").eq("user_id", b.user_id).maybeSingle();
      if (!alvo || alvo.papel !== "vendedor") return resp({ erro: "Usuário de vendedor não encontrado." }, 404);
      if (!podeLoja(alvo.loja)) return resp({ erro: "Esse vendedor não é da sua loja." }, 403);
      if (b.acao === "testePush") {
        const enviados = await enviaPush(admin, [b.user_id], "Teste: as notificações da Constrular estão funcionando.");
        return resp({ ok: true, enviados });
      }
      if (b.acao === "senhaVend") {
        if (!b.senha || String(b.senha).length < 6) return resp({ erro: "A senha precisa ter pelo menos 6 caracteres." }, 400);
        const { error } = await admin.auth.admin.updateUserById(b.user_id, { password: b.senha });
        if (error) return resp({ erro: error.message }, 400);
        return resp({ ok: true });
      }
      const { error } = await admin.auth.admin.deleteUser(b.user_id);
      if (error) return resp({ erro: error.message }, 400);
      return resp({ ok: true });
    }

    // ----- usuários do sistema (só admin) -----
    if (!ehAdmin) return resp({ erro: "Só o administrador pode gerenciar usuários." }, 403);
    if (b.acao === "criar") {
      const usuario = limpaUsuario(b.usuario);
      if (!usuario || !b.nome || !b.senha || String(b.senha).length < 6) return resp({ erro: "Preencha nome, usuário e uma senha de pelo menos 6 caracteres." }, 400);
      const papel = lePapel(b.papel);
      if (papel === "gerente" && !b.loja) return resp({ erro: "Escolha a filial do gerente." }, 400);
      const { data: novo, error } = await admin.auth.admin.createUser({ email: usuario + DOMINIO, password: b.senha, email_confirm: true });
      if (error) return resp({ erro: error.message.includes("already") ? "Esse usuário já existe." : error.message }, 400);
      const { error: e2 } = await admin.from("perfis").insert({ user_id: novo.user.id, nome: b.nome, usuario, papel, loja: papel === "gerente" ? b.loja : null });
      if (e2) { await admin.auth.admin.deleteUser(novo.user.id); return resp({ erro: e2.message }, 400); }
      return resp({ ok: true, usuario });
    }
    if (b.acao === "senha") {
      if (!b.user_id || !b.senha || String(b.senha).length < 6) return resp({ erro: "A senha precisa ter pelo menos 6 caracteres." }, 400);
      const { error } = await admin.auth.admin.updateUserById(b.user_id, { password: b.senha });
      if (error) return resp({ erro: error.message }, 400);
      return resp({ ok: true });
    }
    if (b.acao === "alterar") {
      const { data: alvo } = await admin.from("perfis").select("papel").eq("user_id", b.user_id).maybeSingle();
      if (alvo?.papel === "vendedor") return resp({ erro: "O acesso de vendedor é mudado na aba Equipe." }, 400);
      const papel = lePapel(b.papel);
      if (papel === "gerente" && !b.loja) return resp({ erro: "Escolha a filial do gerente." }, 400);
      const { error } = await admin.from("perfis").update({ nome: b.nome, papel, loja: papel === "gerente" ? b.loja : null }).eq("user_id", b.user_id);
      if (error) return resp({ erro: error.message }, 400);
      return resp({ ok: true });
    }
    if (b.acao === "remover") {
      if (b.user_id === quem.user.id) return resp({ erro: "Você não pode remover o seu próprio usuário." }, 400);
      const { error } = await admin.auth.admin.deleteUser(b.user_id);
      if (error) return resp({ erro: error.message }, 400);
      return resp({ ok: true });
    }
    return resp({ erro: "Ação desconhecida." }, 400);
  } catch (e) {
    return resp({ erro: String((e as Error)?.message || e) }, 500);
  }
});
